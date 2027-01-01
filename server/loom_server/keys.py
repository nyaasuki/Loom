"""Lets users change their own keys, which LiteLLM leaves to administrators."""

from typing import Final

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from loom_server import balance, upstream

# Keys of a team follow the team's limits, and console sessions are keys of the team "litellm-dashboard".
_OWN_KEY: Final = """
SELECT token FROM "LiteLLM_VerificationToken" WHERE token = $1 AND user_id = $2 AND team_id IS NULL
"""


class KeyChange(BaseModel):
    """Absent fields stay as they are. Rate limits and the owner are for administrators."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    key_alias: str | None = Field(default=None, min_length=1, max_length=200)
    models: tuple[str, ...] | None = Field(default=None, max_length=1000)
    max_budget: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    duration: str | None = Field(default=None, pattern=r"^(-1|[1-9][0-9]{0,3}d)$")


async def change_own_key(request: Request, user_id: str, token: str, change: KeyChange) -> None:
    if not await upstream.from_console(request):
        raise HTTPException(403, "Sign in to the console to change a key")
    if not await upstream.query(_OWN_KEY, token, user_id):
        raise HTTPException(404, "You have no such key")
    granted: Final = (await balance.read_balance(user_id)).granted
    if change.max_budget is not None and granted is not None and change.max_budget > granted:
        raise HTTPException(400, f"max_budget ({change.max_budget}) cannot exceed the caller's own max_budget")
    await upstream.update_key(request.app, token, change.model_dump(mode="json", exclude_unset=True))
