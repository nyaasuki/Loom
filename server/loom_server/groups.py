"""Groups: what users choose for a key. Each has channels behind it, a price ratio and tags."""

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

_SAVE: Final = """
WITH added_tags AS (
    INSERT INTO loom.group_tag (name, keywords)
    SELECT tag, ARRAY[tag] FROM jsonb_array_elements_text(($6::text)::jsonb) AS tag
    ON CONFLICT (name) DO NOTHING
)
INSERT INTO loom.channel_group (id, name, note, ratio, channels, tags, enabled, selectable, automatic, icon, position)
VALUES ($1, $2, $3, ($4::text)::numeric, ARRAY(SELECT jsonb_array_elements_text(($5::text)::jsonb)),
        ARRAY(SELECT jsonb_array_elements_text(($6::text)::jsonb)), $7, $8, $9, $10,
        (SELECT COALESCE(max(position), 0) + 1 FROM loom.channel_group))
ON CONFLICT (id) DO UPDATE
SET name = EXCLUDED.name, note = EXCLUDED.note, ratio = EXCLUDED.ratio, channels = EXCLUDED.channels,
    tags = EXCLUDED.tags, enabled = EXCLUDED.enabled, selectable = EXCLUDED.selectable, automatic = EXCLUDED.automatic,
    icon = EXCLUDED.icon
RETURNING id
"""
_NAME_TAKEN: Final = "SELECT 1 AS found FROM loom.channel_group WHERE name = $1 AND id <> $2"
_REORDER: Final = """
UPDATE loom.channel_group g SET position = wanted.place::int
FROM jsonb_array_elements_text(($1::text)::jsonb) WITH ORDINALITY AS wanted (id, place)
WHERE g.id = wanted.id RETURNING g.id
"""
_SAVE_TAG: Final = """
INSERT INTO loom.group_tag (name, keywords)
VALUES ($1, ARRAY(SELECT jsonb_array_elements_text(($2::text)::jsonb)))
ON CONFLICT (name) DO UPDATE SET keywords = EXCLUDED.keywords RETURNING name
"""
_DELETE_TAG: Final = """
WITH untagged AS (UPDATE loom.channel_group SET tags = array_remove(tags, $1) WHERE $1 = ANY(tags))
DELETE FROM loom.group_tag WHERE name = $1 RETURNING name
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
    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)

    name: Name
    icon: Icon = ""
    note: str = Field(default="", max_length=300)
    ratio: float = Field(default=1, ge=0, le=1000, allow_inf_nan=False)
    channels: tuple[str, ...] = Field(default=(), max_length=500)
    tags: tuple[Name, ...] = Field(default=(), max_length=20)
    enabled: bool = True
    selectable: bool = True
    automatic: bool = False


class GroupOrder(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    groups: tuple[str, ...] = Field(min_length=1, max_length=1000)


class TagForm(BaseModel):
    """A tag covers every model whose name contains one of its keywords."""

    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)

    name: Name
    keywords: tuple[Name, ...] = Field(min_length=1, max_length=50)


class UserAccess(BaseModel):
    """Exceptions for one user. Groups left out follow their own setting."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    user_id: str = Field(min_length=1)
    groups: dict[str, bool] = Field(max_length=1000)


async def listed() -> Row:
    plan: Final = await routing.plan()
    return {
        "items": [
            {
                "id": group.id,
                "name": group.name,
                "icon": group.icon,
                "note": group.note,
                "ratio": group.ratio,
                "channels": sorted(group.channels),
                "tags": group.tags,
                "enabled": group.enabled,
                "selectable": group.selectable,
                "automatic": group.automatic,
            }
            for group in plan.groups.values()
        ],
        "tags": _tags(plan),
    }


async def offered(user_id: str) -> Row:
    """What a user may know. Channels are left out."""
    plan: Final = await routing.plan()
    return {
        "items": [
            {
                "id": group.id,
                "name": group.name,
                "icon": group.icon,
                "note": group.note,
                "ratio": group.ratio,
                "tags": group.tags,
                "automatic": group.automatic,
            }
            for group in plan.groups.values()
            if plan.open_to(group, (user_id,))
        ],
        "tags": _tags(plan),
    }


def _tags(plan: routing.Plan) -> list[Row]:
    return [{"name": name, "keywords": keywords} for name, keywords in plan.tags.items()]


async def save(form: GroupForm, group_id: str | None = None) -> str:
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
        json.dumps(sorted(set(form.channels))),
        json.dumps(list(dict.fromkeys(form.tags))),
        form.enabled,
        form.selectable,
        form.automatic,
        form.icon,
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


async def save_tag(tag: TagForm) -> None:
    await upstream.query(_SAVE_TAG, tag.name, json.dumps(list(dict.fromkeys(tag.keywords))))
    await routing.reread()


async def delete_tag(name: str) -> None:
    await upstream.query(_DELETE_TAG, name)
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
