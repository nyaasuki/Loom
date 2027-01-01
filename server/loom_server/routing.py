"""Decides which group and channel answer a request, and what the group charges.

LiteLLM's router asks again for every retry and every backup model, so those obey the same rules. LiteLLM has a
priority of its own (`order`), but it is one fixed order for everyone. The ordering happens here so that a key can
have its own.
"""

import asyncio
import json
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Final

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from loom_server import upstream
from loom_server.upstream import Asked, Attempt, Candidate, Charge, Served, Step

# Every worker rereads the tables after this long, so a change reaches all of them within it.
_FRESH_SECONDS: Final = 5.0
_refreshing: Final = asyncio.Lock()

_READ_GROUPS: Final = """
SELECT id, name, icon, note, ratio::float8 AS ratio, enabled, selectable, automatic,
       to_jsonb(channels)::text AS channels, to_jsonb(tags)::text AS tags
FROM loom.channel_group ORDER BY position, created_at, id
"""
_READ_CHANNELS: Final = """
SELECT credential_name AS id, (credential_info #>> '{loom_channel,rules,priority}')::int AS priority,
       (credential_info #>> '{loom_channel,enabled}')::bool AS enabled
FROM "LiteLLM_CredentialsTable" WHERE credential_info ? 'loom_channel'
"""
_READ_TAGS: Final = "SELECT name, to_jsonb(keywords)::text AS keywords FROM loom.group_tag ORDER BY created_at, name"
_READ_ACCESS: Final = "SELECT user_id, group_id, allowed FROM loom.group_access"
_READ_ADMINS: Final = """SELECT user_id FROM "LiteLLM_UserTable" WHERE user_role = 'proxy_admin'"""


class Choice(BaseModel):
    """A key's own groups, best first. tags holds another order for the models a tag covers."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    groups: tuple[str, ...] = Field(max_length=50)
    tags: dict[str, tuple[str, ...]] = Field(default_factory=dict, max_length=50)


@dataclass(frozen=True, slots=True)
class Group:
    id: str
    name: str
    ratio: float = 1.0
    channels: frozenset[str] = frozenset()
    tags: tuple[str, ...] = ()
    note: str = ""
    enabled: bool = True
    selectable: bool = True
    automatic: bool = False
    icon: str = ""


@dataclass(frozen=True, slots=True)
class Channel:
    priority: int = 1
    enabled: bool = True


@dataclass(frozen=True, slots=True)
class Plan:
    """groups and tags are in the administrator's order."""

    groups: Mapping[str, Group] = field(default_factory=dict)
    channels: Mapping[str, Channel] = field(default_factory=dict)
    tags: Mapping[str, tuple[str, ...]] = field(default_factory=dict)
    access: Mapping[tuple[str, str], bool] = field(default_factory=dict)
    admins: frozenset[str] = frozenset()

    def open_to(self, group: Group, users: Sequence[str]) -> bool:
        """Administrators may use groups that are closed to users, unless someone barred them by name."""
        return group.enabled and all(
            self.access.get((user, group.id), group.selectable or user in self.admins) for user in users
        )

    def order(self, asked: Asked, model: str) -> tuple[Group | None, ...]:
        """None stands for models outside any channel, which only keys without a choice can use, as a last resort."""
        choice: Final = _choice(asked)
        if choice is None:
            return (*(g for g in self.groups.values() if g.automatic and self.open_to(g, asked.users)), None)
        first: Final = next(
            (choice.tags[tag] for tag, words in self.tags.items() if tag in choice.tags and _covers(words, model)), ()
        )
        ids: Final = dict.fromkeys((*(i for i in first if i in choice.groups), *choice.groups))
        return tuple(g for i in ids if (g := self.groups.get(i)) and self.open_to(g, asked.users))

    def group_for(self, asked: Asked, model: str, channel: str | None) -> Group | None:
        """Raises LookupError when no group of the caller serves the channel.

        pick leaves a group only once all its channels failed, so the group that answers is always the first one that
        holds the channel. That lets billing find it again from the deployment alone.
        """
        for group in self.order(asked, model):
            if channel not in self.channels if group is None else self._serves(group, channel):
                return group
        raise LookupError(channel)

    def _serves(self, group: Group, channel: str | None) -> bool:
        return channel in group.channels and channel in self.channels and self.channels[channel].enabled

    def pick(self, asked: Asked, model: str, candidates: Sequence[Candidate]) -> frozenset[str]:
        """The best channel not tried yet. LiteLLM then spreads requests over its deployments by weight."""
        order: Final = self.order(asked, model)
        ranks: Final = {
            c.id: (place, self.channels[c.channel].priority if c.channel in self.channels else 0)
            for c in candidates
            if (place := self._place(order, c.channel)) is not None
        }
        untried: Final = {i: rank for i, rank in ranks.items() if i not in asked.tried} or ranks
        best: Final = min(untried.values(), default=None)
        return frozenset(i for i, rank in untried.items() if rank == best)

    def _place(self, order: Sequence[Group | None], channel: str | None) -> int | None:
        serving: Final = (
            place
            for place, group in enumerate(order)
            if (channel not in self.channels if group is None else self._serves(group, channel))
        )
        return next(serving, None)

    def charge(self, asked: Asked, model: str, channel: str | None) -> Charge | None:
        try:
            group: Final = self.group_for(asked, model, channel)
        except LookupError:
            return None
        return None if group is None else Charge(group=group.id, name=group.name, ratio=group.ratio)

    def trail(
        self,
        asked: Asked,
        attempts: Sequence[Attempt],
        model: str,
        channels: Sequence[str | None],
        answered: Served | None,
    ) -> tuple[Step, ...]:
        """Every stop so far, in order. channels are those that offer the model asked for last.

        A group of theirs that nothing was sent to was paused or at its limit when its turn came.
        """

        def failed(attempt: Attempt, group: Group | None) -> Step:
            return Step(
                attempt.model,
                group.id if group else None,
                group.name if group else None,
                "failed",
                attempt.deployment,
                attempt.kind,
                attempt.code,
                attempt.seconds,
                attempt.channel,
            )

        stops: Final = tuple((a, self._group(asked, a.model, a.channel)) for a in attempts)
        steps: list[Step] = [failed(a, found[0]) for a, found in stops if found and a.model != model]
        answering: Final = self._group(asked, model, answered.channel) if answered else None
        for group in self.order(asked, model):
            if all(self._group(asked, model, channel) != (group,) for channel in channels):
                continue
            name: Final = (group.id, group.name) if group else (None, None)
            failures = tuple(failed(a, group) for a, found in stops if found == (group,) and a.model == model)
            steps.extend(failures)
            if answered and answering == (group,):
                return (*steps, Step(model, *name, "answered", answered.deployment, channel=answered.channel))
            if not failures:
                steps.append(Step(model, *name, "skipped"))
        return tuple(steps)

    def _group(self, asked: Asked, model: str, channel: str | None) -> tuple[Group | None] | None:
        """Wrapped, because None is also an answer: a model outside any channel."""
        try:
            return (self.group_for(asked, model, channel),)
        except LookupError:
            return None

    def highest_ratio(self, asked: Asked) -> float:
        """For holding back enough balance before anyone knows which group will answer."""
        choice: Final = _choice(asked)
        chosen: Final = (g for g in self.groups.values() if (g.automatic if choice is None else g.id in choice.groups))
        ratios: Final = tuple(g.ratio for g in chosen if self.open_to(g, asked.users))
        return max(ratios, default=1.0) if choice is not None else max((1.0, *ratios))


def _covers(keywords: Sequence[str], model: str) -> bool:
    return any(word.lower() in model.lower() for word in keywords)


def _choice(asked: Asked) -> Choice | None:
    """A choice that can't be read allows nothing. With two of them, only what both contain is used."""
    if not asked.choices:
        return None
    try:
        first, *others = (Choice.model_validate(raw) for raw in asked.choices)
    except ValidationError:
        return Choice(groups=())
    return first.model_copy(update={"groups": tuple(g for g in first.groups if all(g in o.groups for o in others))})


_latest: Plan = Plan()
_read_at: float = float("-inf")


async def plan() -> Plan:
    if time.monotonic() - _read_at < _FRESH_SECONDS:
        return _latest
    async with _refreshing:
        if time.monotonic() - _read_at >= _FRESH_SECONDS:
            await reread()
        return _latest


async def reread() -> None:
    global _latest, _read_at
    started: Final = time.monotonic()
    groups: Final = await upstream.query(_READ_GROUPS)
    channels: Final = await upstream.query(_READ_CHANNELS)
    tags: Final = await upstream.query(_READ_TAGS)
    access: Final = await upstream.query(_READ_ACCESS)
    admins: Final = await upstream.query(_READ_ADMINS)
    _latest = Plan(
        groups={
            str(row["id"]): Group(
                **{
                    **row,
                    "channels": frozenset(json.loads(str(row["channels"]))),
                    "tags": tuple(json.loads(str(row["tags"]))),
                }
            )
            for row in groups
        },
        channels={str(row["id"]): Channel(int(str(row["priority"])), bool(row["enabled"])) for row in channels},
        tags={str(row["name"]): tuple(json.loads(str(row["keywords"]))) for row in tags},
        access={(str(row["user_id"]), str(row["group_id"])): bool(row["allowed"]) for row in access},
        admins=frozenset(str(row["user_id"]) for row in admins),
    )
    _read_at = started


async def pick(asked: Asked, model: str, candidates: Sequence[Candidate]) -> frozenset[str]:
    return (await plan()).pick(asked, model, candidates)


async def permits(asked: Asked, model: str, channel: str | None) -> bool:
    try:
        (await plan()).group_for(asked, model, channel)
    except LookupError:
        return False
    return True


def charge(asked: Asked, model: str, channel: str | None) -> Charge | None:
    """Costs are computed outside the event loop too, so this uses what routing read moments ago."""
    return _latest.charge(asked, model, channel)


def trail(
    asked: Asked,
    attempts: Sequence[Attempt],
    model: str,
    channels: Sequence[str | None],
    answered: Served | None,
) -> tuple[Step, ...]:
    return _latest.trail(asked, attempts, model, channels, answered)


def highest_ratio(asked: Asked) -> float:
    return _latest.highest_ratio(asked)
