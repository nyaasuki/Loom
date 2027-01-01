"""What people manage about their own account: name, balance reminder, and the devices they are signed in on."""

from decimal import Decimal
from typing import Annotated, Final

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from loom_server import settings, upstream
from loom_server.upstream import Row

Threshold = Annotated[Decimal, Field(ge=0, le=1_000_000, decimal_places=8)]

_SET_THRESHOLD: Final = """
INSERT INTO loom.user_setting (user_id, low_balance_threshold) VALUES ($1, ($2::text)::numeric)
ON CONFLICT (user_id) DO UPDATE SET low_balance_threshold = EXCLUDED.low_balance_threshold, updated_at = now()
RETURNING user_id
"""

_SET_MAIL: Final = """
INSERT INTO loom.user_setting (user_id, balance_mail) VALUES ($1, $2)
ON CONFLICT (user_id) DO UPDATE SET balance_mail = EXCLUDED.balance_mail, updated_at = now() RETURNING user_id
"""

# $1 stored token, $2 user agent, $3 address
_SEEN: Final = """
INSERT INTO loom.console_session (token, agent, address) VALUES ($1, $2, $3)
ON CONFLICT (token) DO UPDATE SET agent = EXCLUDED.agent, address = EXCLUDED.address, seen_at = now()
WHERE console_session.seen_at < now() - interval '1 minute' RETURNING token
"""

_SESSIONS: Final = """
SELECT k.token AS id, k.created_at AT TIME ZONE 'UTC' AS created_at, k.expires AT TIME ZONE 'UTC' AS expires_at,
       s.agent, s.address, GREATEST(s.seen_at, k.last_active AT TIME ZONE 'UTC') AS seen_at
FROM "LiteLLM_VerificationToken" k LEFT JOIN loom.console_session s ON s.token = k.token
WHERE k.user_id = $1 AND k.team_id = $2 AND k.expires > now() AT TIME ZONE 'UTC'
ORDER BY seen_at DESC NULLS LAST, k.created_at DESC LIMIT 100
"""

# $1 user, $2 console team, $3 the one session to end, $4 the session to keep
_END: Final = """
DELETE FROM "LiteLLM_VerificationToken"
WHERE user_id = $1 AND team_id = $2 AND ($3::text IS NULL OR token = $3) AND ($4::text IS NULL OR token <> $4)
RETURNING token
"""


class OwnSettings(BaseModel):
    """Fields left out stay as they are. A null threshold follows the console's own setting."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    alias: Annotated[str, StringConstraints(strip_whitespace=True, max_length=60)] | None = None
    low_balance_threshold: Threshold | None = None
    balance_mail: bool | None = None


class UserThreshold(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    user_id: str = Field(min_length=1)
    low_balance_threshold: Threshold | None


async def reminder(user_id: str) -> Row:
    """The amount below which a balance counts as low, whether that is the user's own, and if they want mail."""
    rows: Final = await upstream.query(
        "SELECT low_balance_threshold::float8 AS own, balance_mail FROM loom.user_setting WHERE user_id = $1", user_id
    )
    own: Final = rows[0]["own"] if rows else None
    return {
        "low_balance_threshold": (await settings.read_settings()).low_balance_threshold if own is None else own,
        "own_low_balance_threshold": own is not None,
        "balance_mail": rows[0]["balance_mail"] if rows else True,
    }


async def set_threshold(user_id: str, threshold: Decimal | None) -> None:
    if not await upstream.query('SELECT 1 AS found FROM "LiteLLM_UserTable" WHERE user_id = $1', user_id):
        raise HTTPException(404, f"User {user_id} does not exist")
    await upstream.query(_SET_THRESHOLD, user_id, None if threshold is None else f"{threshold:f}")


async def change_own(request: Request, user_id: str, change: OwnSettings) -> None:
    if change.alias is not None:
        await upstream.rename_user(request.app, user_id, change.alias)
    if "low_balance_threshold" in change.model_fields_set:
        await set_threshold(user_id, change.low_balance_threshold)
    if change.balance_mail is not None:
        await upstream.query(_SET_MAIL, user_id, change.balance_mail)


async def note_session(request: Request) -> None:
    session: Final = await upstream.console_session(request)
    if session is not None:
        agent: Final = request.headers.get("user-agent", "")[:300]
        await upstream.query(_SEEN, session, agent, upstream.client_address(request))


async def sessions(request: Request, user_id: str) -> Row:
    current: Final = await upstream.console_session(request)
    rows: Final = await upstream.query(_SESSIONS, user_id, upstream.CONSOLE_TEAM)
    return {"items": [{**row, "current": row["id"] == current} for row in rows]}


async def end_session(user_id: str, session: str) -> None:
    if not await _end(user_id, session, None):
        raise HTTPException(404, "You have no such session")


async def end_other_sessions(request: Request, user_id: str) -> int:
    """Without a console session of its own, such as with the master key, the caller ends them all."""
    return await _end(user_id, None, await upstream.console_session(request))


async def end_all_sessions(user_id: str) -> int:
    return await _end(user_id, None, None)


async def _end(user_id: str, session: str | None, kept: str | None) -> int:
    ended: Final = await upstream.query(_END, user_id, upstream.CONSOLE_TEAM, session, kept)
    for row in ended:
        await upstream.forget_cached(str(row["token"]))
    return len(ended)


async def forget_ended_sessions() -> None:
    await upstream.query(
        "DELETE FROM loom.console_session s WHERE NOT EXISTS "
        '(SELECT 1 FROM "LiteLLM_VerificationToken" k WHERE k.token = s.token) RETURNING token'
    )
