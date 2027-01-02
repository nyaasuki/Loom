"""Groups: what users choose for a key. Each is a set of channels at one price ratio."""

import itertools
import json
import uuid
from collections.abc import Sequence
from typing import Annotated, Final

from fastapi import HTTPException, Path
from pydantic import BaseModel, ConfigDict, Field

from loom_server import routing, upstream
from loom_server.icons import Icon
from loom_server.upstream import Row

GroupId = Annotated[str, Path(pattern=r"^group-[0-9a-f]{12}$")]
Name = Annotated[str, Field(min_length=1, max_length=60)]

# $12 names the users who may use the group although it is closed. Users barred by name stay barred.
_SAVE: Final = """
WITH saved AS (
    INSERT INTO loom.channel_group
        (id, name, note, ratio, channels, together, enabled, selectable, automatic, icon, position)
    VALUES ($1, $2, $3, ($4::text)::numeric, ARRAY(SELECT jsonb_array_elements_text(($5::text)::jsonb)),
            ARRAY(SELECT jsonb_array_elements_text(($6::text)::jsonb)), $7, $8, $9, $10,
            (SELECT COALESCE(max(position), 0) + 1 FROM loom.channel_group))
    ON CONFLICT (id) DO UPDATE
    SET name = EXCLUDED.name, note = EXCLUDED.note, ratio = EXCLUDED.ratio, channels = EXCLUDED.channels,
        together = EXCLUDED.together, enabled = EXCLUDED.enabled, selectable = EXCLUDED.selectable,
        automatic = EXCLUDED.automatic, icon = EXCLUDED.icon
    RETURNING id
), members AS (
    SELECT jsonb_array_elements_text(($12::text)::jsonb) AS user_id
), removed AS (
    DELETE FROM loom.group_access
    WHERE $12::text IS NOT NULL AND group_id = $1 AND allowed AND user_id NOT IN (SELECT user_id FROM members)
), added AS (
    INSERT INTO loom.group_access (user_id, group_id, allowed, updated_by)
    SELECT user_id, $1, true, $11 FROM members
    ON CONFLICT (user_id, group_id) DO UPDATE
    SET allowed = true, updated_by = EXCLUDED.updated_by, updated_at = now() WHERE NOT group_access.allowed
)
SELECT id FROM saved
"""
_NAME_TAKEN: Final = "SELECT 1 AS found FROM loom.channel_group WHERE name = $1 AND id <> $2"
_REORDER: Final = """
UPDATE loom.channel_group g SET position = wanted.place::int
FROM jsonb_array_elements_text(($1::text)::jsonb) WITH ORDINALITY AS wanted (id, place)
WHERE g.id = wanted.id RETURNING g.id
"""
_SET_ACCESS: Final = """
WITH wanted AS (
    SELECT key AS group_id, value::bool AS allowed FROM jsonb_each_text(($2::text)::jsonb)
), dropped AS (
    DELETE FROM loom.group_access WHERE user_id = $1 AND group_id NOT IN (SELECT group_id FROM wanted)
)
INSERT INTO loom.group_access (user_id, group_id, allowed, updated_by)
SELECT $1, group_id, allowed, $3 FROM wanted
ON CONFLICT (user_id, group_id) DO UPDATE
SET allowed = EXCLUDED.allowed, updated_by = EXCLUDED.updated_by, updated_at = now()
RETURNING group_id
"""


class GroupForm(BaseModel):
    """channels are in the order in which they are tried. Those in together share requests with the one before them.

    members may use the group although it is not selectable. Without them, they stay as they are.
    """

    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)

    name: Name
    icon: Icon = ""
    note: str = Field(default="", max_length=300)
    ratio: float = Field(default=1, ge=0, le=1000, allow_inf_nan=False)
    channels: tuple[str, ...] = Field(default=(), max_length=500)
    together: tuple[str, ...] = Field(default=(), max_length=500)
    enabled: bool = True
    selectable: bool = True
    automatic: bool = True
    members: tuple[str, ...] | None = Field(default=None, max_length=10_000)


class GroupOrder(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    groups: tuple[str, ...] = Field(min_length=1, max_length=1000)


class UserAccess(BaseModel):
    """Exceptions for one user. Groups left out follow their own setting."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    user_id: str = Field(min_length=1)
    groups: dict[str, bool] = Field(max_length=1000)


async def listed() -> Row:
    await routing.reread()
    plan: Final = await routing.plan()
    groups: Final = tuple(plan.groups.values())
    return {
        "items": [
            {
                **shown,
                "channels": list(group.channels),
                "together": _together(group),
                "enabled": group.enabled,
                "selectable": group.selectable,
                "members": sorted(user for (user, held), may in plan.access.items() if held == group.id and may),
            }
            for group, shown in zip(groups, _shown(plan, groups), strict=True)
        ],
        "tags": _tags(plan, groups),
    }


async def offered(user_id: str) -> Row:
    """What a user may know. Channels are left out."""
    plan: Final = await routing.plan()
    usable: Final = tuple(group for group in plan.groups.values() if plan.open_to(group, (user_id,)))
    return {"items": _shown(plan, usable), "tags": _tags(plan, usable)}


def _shown(plan: routing.Plan, groups: Sequence[routing.Group]) -> list[Row]:
    """sources numbers what can answer for each tag right now.

    Groups with the same number depend on the same channel, so one is no backup for the other. The numbers mean nothing
    outside this answer.
    """
    numbers: Final[dict[str, int]] = {}

    def sources(group: routing.Group, kind: str) -> list[int]:
        return [numbers.setdefault(channel, len(numbers)) for channel in sorted(plan.sources(group, kind))]

    return [
        {
            "id": group.id,
            "name": group.name,
            "icon": group.icon,
            "note": group.note,
            "ratio": group.ratio,
            "tags": plan.kinds(group),
            "automatic": group.automatic,
            "sources": {kind: sources(group, kind) for kind in plan.kinds(group)},
        }
        for group in groups
    ]


def _together(group: routing.Group) -> list[str]:
    turns: Final = list(group.channels.items())
    return [channel for (_, before), (channel, turn) in itertools.pairwise(turns) if before == turn]


def _tags(plan: routing.Plan, groups: Sequence[routing.Group]) -> list[Row]:
    """Only tags that one of the groups has. The one without a name stands for models no tag covers."""
    icons: Final = {tag.name: tag.icon for tag in plan.tags}
    held: Final = {kind for group in groups for kind in plan.kinds(group)}
    return [{"name": name, "icon": icons.get(name, "")} for name in (*icons, routing.OTHER) if name in held]


async def save(form: GroupForm, operator_id: str, group_id: str | None = None) -> str:
    saved_id: Final = group_id or f"group-{uuid.uuid4().hex[:12]}"
    if group_id is not None:
        await check_exist((group_id,))
    if await upstream.query(_NAME_TAKEN, form.name, saved_id):
        raise HTTPException(409, "Another group has this name")
    await upstream.query(
        _SAVE,
        saved_id,
        form.name,
        form.note,
        str(form.ratio),
        json.dumps(list(dict.fromkeys(form.channels))),
        json.dumps(list(dict.fromkeys(form.together))),
        form.enabled,
        form.selectable,
        form.automatic,
        form.icon,
        operator_id,
        None if form.members is None else json.dumps(list(dict.fromkeys(form.members))),
    )
    await routing.reread()
    return saved_id


async def delete(group_id: str) -> None:
    await check_exist((group_id,))
    await upstream.query("DELETE FROM loom.channel_group WHERE id = $1 RETURNING id", group_id)
    await routing.reread()


async def reorder(wanted: GroupOrder) -> None:
    await upstream.query(_REORDER, json.dumps(wanted.groups))
    await routing.reread()


async def set_access(wanted: UserAccess, operator_id: str) -> None:
    await check_exist(tuple(wanted.groups))
    if not await upstream.query('SELECT 1 AS found FROM "LiteLLM_UserTable" WHERE user_id = $1', wanted.user_id):
        raise HTTPException(404, f"User {wanted.user_id} does not exist")
    await upstream.query(_SET_ACCESS, wanted.user_id, json.dumps(wanted.groups), operator_id)
    await routing.reread()


async def forget_channel(channel: str) -> None:
    await upstream.query(
        "UPDATE loom.channel_group SET channels = array_remove(channels, $1) WHERE $1 = ANY(channels) RETURNING id",
        channel,
    )
    await routing.reread()


async def check_exist(group_ids: Sequence[str]) -> None:
    await routing.reread()
    unknown: Final = set(group_ids) - set((await routing.plan()).groups)
    if unknown:
        raise HTTPException(404, f"These groups do not exist: {', '.join(sorted(unknown))}")
