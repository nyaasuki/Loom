"""Decides which group and channel answer a request, and what it costs.

LiteLLM's router asks again for every retry and every backup model, so those obey the same rules. LiteLLM has a
priority of its own (`order`), but it is one fixed order for everyone. The ordering happens here so that a key can
have its own.
"""

import asyncio
import json
import re
import time
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Final

from pydantic import BaseModel, ConfigDict, Field, ValidationError

from loom_server import upstream
from loom_server.upstream import Asked, Attempt, Candidate, Charge, Row, Served, Step

# Every worker rereads the tables after this long, so a change reaches all of them within it.
_FRESH_SECONDS: Final = 5.0
_refreshing: Final = asyncio.Lock()

_READ_GROUPS: Final = """
SELECT id, name, icon, note, ratio::float8 AS ratio, enabled, selectable, automatic,
       to_jsonb(channels)::text AS channels, to_jsonb(together)::text AS together
FROM loom.channel_group ORDER BY position, created_at, id
"""
_READ_CHANNELS: Final = """
SELECT credential_name AS id, (credential_info #>> '{loom_channel,enabled}')::bool AS enabled
FROM "LiteLLM_CredentialsTable" WHERE credential_info ? 'loom_channel'
"""
_READ_TAGS: Final = """
SELECT name, icon, to_jsonb(keywords)::text AS keywords, percentage, fixed_amount
FROM loom.group_tag ORDER BY position, created_at, name
"""
_READ_SETTINGS: Final = """
SELECT key, value::text AS value FROM loom.setting WHERE key IN ('other_markup', 'off_peak_prices')
"""
_READ_ACCESS: Final = "SELECT user_id, group_id, allowed FROM loom.group_access"
_READ_ADMINS: Final = """SELECT user_id FROM "LiteLLM_UserTable" WHERE user_role = 'proxy_admin'"""

# Stands in the place of a tag's name for models that no tag covers.
OTHER: Final = ""
# A keyword this short only counts at the start of a word. Otherwise o3 would cover pro3 too.
_SHORT: Final = 2


class Choice(BaseModel):
    """What a key says about its groups, best first. tags holds the order for the models of one tag.

    groups is one order for everything, as keys had before each tag got its own. It says nothing about a tag that none
    of its groups has. Whatever no order covers follows the administrator's.
    """

    model_config = ConfigDict(frozen=True, extra="forbid")

    groups: tuple[str, ...] | None = Field(default=None, max_length=50)
    tags: dict[str, tuple[str, ...]] = Field(default_factory=dict, max_length=200)

    def named(self) -> frozenset[str]:
        """Every group it mentions."""
        return frozenset((*(self.groups or ()), *(group for order in self.tags.values() for group in order)))


@dataclass(frozen=True, slots=True)
class Group:
    """channels tells how late each one's turn comes. Those with the same number share requests by weight."""

    id: str
    name: str
    ratio: float = 1.0
    channels: Mapping[str, int] = field(default_factory=dict)
    note: str = ""
    enabled: bool = True
    selectable: bool = True
    automatic: bool = True
    icon: str = ""


@dataclass(frozen=True, slots=True)
class Markup:
    """A request that costs the official price is billed at price * factor + fee, before the group's ratio."""

    factor: float = 1.0
    fee: float = 0.0


@dataclass(frozen=True, slots=True)
class Tag:
    """Without a markup of its own it follows the one for all other models."""

    name: str
    keywords: tuple[str, ...]
    icon: str = ""
    markup: Markup | None = None

    def covers(self, model: str) -> bool:
        return any(_found(word.lower(), model.lower()) for word in self.keywords)


def _found(word: str, model: str) -> bool:
    return bool(re.search(rf"(?<![a-z0-9]){re.escape(word)}", model)) if len(word) <= _SHORT else word in model


@dataclass(frozen=True, slots=True)
class Plan:
    """groups and tags are in the administrator's order.

    offers names the models each channel has, and live those of them that are switched on.
    """

    groups: Mapping[str, Group] = field(default_factory=dict)
    channels: Mapping[str, bool] = field(default_factory=dict)
    tags: tuple[Tag, ...] = ()
    other: Markup = Markup()
    # Whether users get what a provider takes off at certain hours.
    off_peak: bool = False
    access: Mapping[tuple[str, str], bool] = field(default_factory=dict)
    admins: frozenset[str] = frozenset()
    offers: Mapping[str | None, frozenset[str]] = field(default_factory=dict)
    live: Mapping[str | None, frozenset[str]] = field(default_factory=dict)
    # Worked out once, since every request asks several times. A plan only lasts for seconds.
    _tags: dict[str, Tag | None] = field(default_factory=dict, compare=False, repr=False)
    _kinds: dict[str, tuple[str, ...]] = field(default_factory=dict, compare=False, repr=False)

    def tag_of(self, model: str) -> Tag | None:
        """The first that covers it, so a model has one tag and one markup."""
        if model not in self._tags:
            self._tags[model] = next((tag for tag in self.tags if tag.covers(model)), None)
        return self._tags[model]

    def kind_of(self, model: str) -> str:
        tag: Final = self.tag_of(model)
        return tag.name if tag else OTHER

    def markup(self, model: str) -> Markup:
        tag: Final = self.tag_of(model)
        return tag.markup if tag and tag.markup else self.other

    def kinds(self, group: Group) -> tuple[str, ...]:
        """The tags of the models it has, also while they are switched off, in the administrator's order."""
        if group.id not in self._kinds:
            found: Final = {self.kind_of(model) for channel in group.channels for model in self.offers.get(channel, ())}
            self._kinds[group.id] = tuple(name for name in (*(tag.name for tag in self.tags), OTHER) if name in found)
        return self._kinds[group.id]

    def sources(self, group: Group, kind: str) -> frozenset[str]:
        """The channels that can answer for it right now."""
        return frozenset(
            channel
            for channel in group.channels
            if self._serves(group, channel) and any(self.kind_of(m) == kind for m in self.live.get(channel, ()))
        )

    def open_to(self, group: Group, users: Sequence[str]) -> bool:
        """Administrators may use groups that are closed to users, unless someone barred them by name."""
        return group.enabled and all(
            self.access.get((user, group.id), group.selectable or user in self.admins) for user in users
        )

    def order(self, asked: Asked, model: str) -> tuple[Group | None, ...]:
        """None stands for models outside any channel, which only requests without an order can use, as a last resort.

        With two choices, only what both allow is used.
        """
        kind: Final = self.kind_of(model)
        first, *others = [self._ordered(choice, kind) for choice in _choices(asked)]
        return tuple(
            group
            for group in first
            if all(group in other for other in others) and (group is None or self.open_to(group, asked.users))
        )

    def _ordered(self, choice: Choice, kind: str) -> tuple[Group | None, ...]:
        """A group the caller may not use any more still counts here. Losing one must not move a key to a dearer one."""
        chosen: Final = choice.tags.get(kind, choice.groups if self._speaks_of(choice, kind) else None)
        if chosen is None:
            return (*(group for group in self.groups.values() if group.automatic), None)
        return tuple(group for i in dict.fromkeys(chosen) if (group := self.groups.get(i)))

    def _speaks_of(self, choice: Choice, kind: str) -> bool:
        if not choice.groups:
            return choice.groups is not None
        return any(kind in self.kinds(group) for i in choice.groups if (group := self.groups.get(i)))

    def group_for(self, asked: Asked, model: str, channel: str | None) -> Group | None:
        """Raises LookupError when no group of the caller serves the channel.

        pick leaves a group only once all its channels failed, so the group that answers is always the first one that
        holds the channel. That lets billing find it again from the deployment alone.
        """
        for group in self.order(asked, model):
            if self._holds(group, channel):
                return group
        raise LookupError(channel)

    def _holds(self, group: Group | None, channel: str | None) -> bool:
        return channel not in self.channels if group is None else self._serves(group, channel)

    def _serves(self, group: Group, channel: str | None) -> bool:
        return channel in group.channels and self.channels.get(channel or "", False)

    def pick(self, asked: Asked, model: str, candidates: Sequence[Candidate]) -> frozenset[str]:
        """The best channel not tried yet. LiteLLM then spreads requests over its deployments by weight."""
        order: Final = self.order(asked, model)
        ranks: Final = {c.id: rank for c in candidates if (rank := self._rank(order, c.channel)) is not None}
        untried: Final = {i: rank for i, rank in ranks.items() if i not in asked.tried} or ranks
        best: Final = min(untried.values(), default=None)
        return frozenset(i for i, rank in untried.items() if rank == best)

    def _rank(self, order: Sequence[Group | None], channel: str | None) -> tuple[int, int] | None:
        """The place of the first group that holds the channel, and the channel's own in there.

        So a channel gets one turn, and a later group that shares it only adds its other channels.
        """
        for place, group in enumerate(order):
            if self._holds(group, channel):
                return place, group.channels[str(channel)] if group else 0
        return None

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

    def highest(self, asked: Asked, model: str, channels: Sequence[str | None]) -> float:
        """What multiplies the official price at most. Holds back enough balance before a group has answered."""
        ratios: Final = (
            group.ratio if group else 1.0
            for group in self.order(asked, model)
            if any(self._holds(group, channel) for channel in channels)
        )
        return max(ratios, default=1.0) * self.markup(model).factor


def _choices(asked: Asked) -> tuple[Choice, ...]:
    """A choice that can't be read allows nothing."""
    try:
        return tuple(Choice.model_validate({} if raw is None else raw) for raw in asked.choices) or (Choice(),)
    except ValidationError:
        return (Choice(groups=()),)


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
    settings: Final = {str(row["key"]): json.loads(str(row["value"])) for row in await upstream.query(_READ_SETTINGS)}
    access: Final = await upstream.query(_READ_ACCESS)
    admins: Final = await upstream.query(_READ_ADMINS)
    held: Final = upstream.models_by_channel()
    _latest = Plan(
        groups={str(row["id"]): _group_from(row) for row in groups},
        channels={str(row["id"]): bool(row["enabled"]) for row in channels},
        tags=tuple(
            Tag(
                str(row["name"]),
                tuple(json.loads(str(row["keywords"]))),
                str(row["icon"]),
                None if row["percentage"] is None else added(row["percentage"], row["fixed_amount"]),
            )
            for row in tags
        ),
        other=added(**settings.get("other_markup", {"percentage": 0, "fixed_amount": 0})),
        off_peak=settings.get("off_peak_prices") is True,
        access={(str(row["user_id"]), str(row["group_id"])): bool(row["allowed"]) for row in access},
        admins=frozenset(str(row["user_id"]) for row in admins),
        offers={channel: frozenset(names) for channel, names in held.items()},
        live={channel: frozenset(name for name, on in names.items() if on) for channel, names in held.items()},
    )
    _read_at = started


def added(percentage: object, fixed_amount: object) -> Markup:
    return Markup(round(1 + float(str(percentage)), 10), float(str(fixed_amount)))


def _group_from(row: Row) -> Group:
    together: Final = set(json.loads(str(row["together"])))
    turns: Final[dict[str, int]] = {}
    for channel in json.loads(str(row["channels"])):
        last = max(turns.values(), default=0)
        turns[channel] = last if channel in together and turns else last + 1
    return Group(**{**{name: value for name, value in row.items() if name != "together"}, "channels": turns})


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


def added_to(model: str) -> tuple[float, float]:
    markup: Final = _latest.markup(model)
    return markup.factor, markup.fee


def off_peak() -> bool:
    return _latest.off_peak


def highest(asked: Asked, model: str, channels: Sequence[str | None]) -> float:
    return _latest.highest(asked, model, channels)
