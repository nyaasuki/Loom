"""Lets people who forgot their password set a new one through a link in their mail."""

import asyncio
import hashlib
import logging
import secrets
import time
from typing import Final

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from loom_server import accounts, mail, upstream
from loom_server.limits import Limit
from loom_server.settings import Email

_log: Final = logging.getLogger("loom")
_MINUTES: Final = 30
_per_address: Final = Limit(20, 3600)
_sending: Final[set[asyncio.Task[None]]] = set()

# $1 address. Two accounts with one address would make the link ambiguous, so it goes to the one that can sign in.
_ACCOUNT: Final = """
SELECT user_id, user_email FROM "LiteLLM_UserTable" WHERE lower(user_email) = lower($1)
ORDER BY password IS NULL, created_at LIMIT 1
"""

# A second request within a minute finds the row too new and sends nothing.
_ISSUE: Final = """
INSERT INTO loom.password_reset (user_id, token_hash, expires_at)
VALUES ($1, $2, now() + make_interval(mins => $3::int))
ON CONFLICT (user_id) DO UPDATE SET token_hash = EXCLUDED.token_hash, expires_at = EXCLUDED.expires_at, sent_at = now()
WHERE password_reset.sent_at < now() - interval '1 minute' RETURNING user_id
"""
_USE: Final = "DELETE FROM loom.password_reset WHERE token_hash = $1 AND expires_at > now() RETURNING user_id"


class Forgotten(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    email: Email


class NewPassword(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    token: str = Field(min_length=1, max_length=200, repr=False)
    password: str = Field(min_length=1, max_length=200, repr=False)


async def forgot(request: Request, asked: Forgotten) -> None:
    """Answers the same, and as fast, whether or not the address has an account."""
    if not await mail.ready():
        raise HTTPException(409, "No mail server is set up")
    if not _per_address.allows(upstream.client_address(request), time.time()):
        raise HTTPException(429, "Too many requests from this address")
    task: Final = asyncio.get_running_loop().create_task(_send_link(asked.email))
    _sending.add(task)
    task.add_done_callback(_sending.discard)


async def _send_link(email: str) -> None:
    try:
        found: Final = await upstream.query(_ACCOUNT, email)
        if not found:
            return
        token: Final = secrets.token_urlsafe(32)
        if not await upstream.query(_ISSUE, str(found[0]["user_id"]), _hash(token), _MINUTES):
            return
        # After a "#" the token stays out of server logs and Referer headers.
        link: Final = await mail.link(f"reset-password#{token}")
        await mail.send(
            str(found[0]["user_email"]),
            "重设密码",
            f"有人为这个邮箱申请了重设密码。请在 {_MINUTES} 分钟内打开下面的链接设置新密码：\n\n{link}\n\n"
            "如果不是你本人操作，忽略这封邮件就行，密码不会改变。\n",
        )
    except Exception:
        _log.exception("Loom could not send a password reset mail")


async def reset(wanted: NewPassword) -> None:
    await upstream.check_password(wanted.password)
    rows: Final = await upstream.query(_USE, _hash(wanted.token))
    if not rows:
        raise HTTPException(410, "This link has expired or was already used")
    user_id: Final = str(rows[0]["user_id"])
    await upstream.set_own_password(user_id, wanted.password)
    await accounts.end_all_sessions(user_id)


def _hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()
