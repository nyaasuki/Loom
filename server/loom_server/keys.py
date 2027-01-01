"""Lets users change their own keys, which LiteLLM leaves to administrators."""

import json
from collections.abc import Mapping
from typing import Final

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from loom_server import balance, groups, upstream
from loom_server.routing import Choice
from loom_server.upstream import Row

# Keys of a team follow the team's limits, and console sessions are keys of the team "litellm-dashboard".
_OWN_KEY: Final = """
SELECT token FROM "LiteLLM_VerificationToken" WHERE token = $1 AND user_id = $2 AND team_id IS NULL
"""

_METADATA: Final = 'SELECT metadata::text AS metadata FROM "LiteLLM_VerificationToken" WHERE token = $1'


class KeyChange(BaseModel):
    """Absent fields stay as they are. Rate limits and the owner are for administrators."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    key_alias: str | None = Field(default=None, min_length=1, max_length=200)
    models: tuple[str, ...] | None = Field(default=None, max_length=1000)
    max_budget: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    duration: str | None = Field(default=None, pattern=r"^(-1|[1-9][0-9]{0,3}d)$")
    groups: Choice | None = None


async def change_own_key(request: Request, user_id: str, token: str, change: KeyChange) -> None:
    if await upstream.console_session(request) is None:
        raise HTTPException(403, "Sign in to the console to change a key")
    if not await upstream.query(_OWN_KEY, token, user_id):
        raise HTTPException(404, "You have no such key")
    await apply(request, token, change, user_id, (await balance.read_balance(user_id)).granted)


async def apply(request: Request, token: str, change: KeyChange, user_id: str, granted: float | None) -> None:
    """user_id decides which groups are open, and granted is what the key's owner has been given in all."""
    if change.max_budget is not None and granted is not None and change.max_budget > granted:
        raise HTTPException(400, f"max_budget ({change.max_budget}) cannot exceed the caller's own max_budget")
    fields: Final = change.model_dump(mode="json", exclude_unset=True, exclude={"groups"})
    if "groups" in change.model_fields_set:
        metadata: Final = await _stored_metadata(token)
        if change.groups is not None:
            await check_open(user_id, change.groups, metadata)
        fields["metadata"] = _with_groups(metadata, change.groups)
    await upstream.update_key(request.app, token, fields)


async def lift_session_cap(request: Request) -> None:
    """LiteLLM lets a console session spend $1. Administrators are not limited, so their sessions are not either."""
    session: Final = await upstream.console_session(request)
    if session is None:
        raise HTTPException(403, "Sign in to the console first")
    await upstream.lift_session_cap(session)


async def set_groups(request: Request, token: str, wanted: Choice | None) -> None:
    await groups.check_exist(wanted.groups if wanted else ())
    await upstream.update_key(request.app, token, {"metadata": _with_groups(await _stored_metadata(token), wanted)})


async def check_open(user_id: str, wanted: Choice, metadata: Row) -> None:
    """Groups the key already has may stay. The router refuses them while the user may not use them."""
    stored: Final = metadata.get(upstream.KEY_GROUPS)
    kept: Final = stored.get("groups") if isinstance(stored, Mapping) else None
    usable: Final = {item["id"] for item in (await groups.offered(user_id))["items"]}
    if set(wanted.groups) - usable - set(kept or ()):
        raise HTTPException(403, "You cannot use some of these groups")


async def _stored_metadata(token: str) -> Row:
    rows: Final = await upstream.query(_METADATA, token)
    if not rows:
        raise HTTPException(404, "There is no such key")
    return json.loads(str(rows[0]["metadata"])) or {}


def _with_groups(metadata: Row, wanted: Choice | None) -> Row:
    """Without a choice, the key uses the groups the administrator marked as automatic."""
    others: Final = {name: value for name, value in metadata.items() if name != upstream.KEY_GROUPS}
    return others if wanted is None else {**others, upstream.KEY_GROUPS: wanted.model_dump(mode="json")}
