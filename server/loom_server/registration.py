"""Lets people create their own account. Administrators choose whether that is closed, needs a code, or is open."""

import hashlib
import secrets
import time
import uuid
from typing import Final

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from loom_server import mail, redeem, settings, upstream
from loom_server.limits import Limit
from loom_server.settings import Email
from loom_server.upstream import Row

_CODE_MINUTES: Final = 10
_GUESSES: Final = 5
# Without a redeem code nothing else slows down someone creating accounts in bulk.
_accounts_per_address: Final = Limit(20, 3600)
_codes_per_address: Final = Limit(20, 3600)

_ISSUE: Final = """
INSERT INTO loom.email_code (email, code_hash, expires_at) VALUES ($1, $2, now() + make_interval(mins => $3::int))
ON CONFLICT (email) DO UPDATE
SET code_hash = EXCLUDED.code_hash, expires_at = EXCLUDED.expires_at, attempts = 0, sent_at = now()
WHERE email_code.sent_at < now() - interval '1 minute' RETURNING email
"""
_TRY: Final = """
UPDATE loom.email_code SET attempts = attempts + 1
WHERE email = $1 AND expires_at > now() AND attempts < $2::int RETURNING code_hash
"""
_TAKEN: Final = 'SELECT 1 AS found FROM "LiteLLM_UserTable" WHERE lower(user_email) = lower($1)'


class NewAccount(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    email: Email
    password: str = Field(min_length=1, max_length=200, repr=False)
    code: str = Field(default="", max_length=100)
    email_code: str = Field(default="", max_length=20)


class CodeRequest(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    email: Email


def _hash(email: str, code: str) -> str:
    return hashlib.sha256(f"{email.lower()}:{code}".encode()).hexdigest()


async def must_verify_email() -> bool:
    return (await settings.read_settings()).verify_email and await mail.ready()


async def send_email_code(request: Request, asked: CodeRequest) -> None:
    if (await settings.read_settings()).registration == "closed":
        raise HTTPException(403, "Registration is closed")
    if not await must_verify_email():
        raise HTTPException(409, "No code is needed to register")
    if not _codes_per_address.allows(upstream.client_address(request), time.time()):
        raise HTTPException(429, "Too many requests from this address")
    code: Final = f"{secrets.randbelow(1_000_000):06}"
    issued: Final = await upstream.query(_ISSUE, asked.email.lower(), _hash(asked.email, code), _CODE_MINUTES)
    if not issued:
        raise HTTPException(429, "A code was sent less than a minute ago")
    # The page says the same either way. Only the owner of the address learns that it has an account.
    if await upstream.query(_TAKEN, asked.email):
        text = f"这个邮箱已经注册过了。直接登录就行，忘记密码可以在登录页重设：\n\n{await mail.link('login')}\n"
        await mail.send(asked.email, "你已经有账号了", text)
    else:
        text = f"注册验证码：{code}\n\n{_CODE_MINUTES} 分钟内有效。如果不是你本人操作，忽略这封邮件就行。\n"
        await mail.send(asked.email, f"注册验证码 {code}", text)


async def _check_email_code(email: str, code: str) -> None:
    """Every try counts before it is compared, so parallel guesses can't get more than their share."""
    rows: Final = await upstream.query(_TRY, email.lower(), _GUESSES)
    if not rows or not secrets.compare_digest(str(rows[0]["code_hash"]), _hash(email, code.strip())):
        raise HTTPException(403, "The email code is wrong or has expired")


async def register(request: Request, account: NewAccount) -> Row:
    mode: Final = (await settings.read_settings()).registration
    if mode == "closed":
        raise HTTPException(403, "Registration is closed")
    await upstream.check_password(account.password)
    if account.code.strip():
        await redeem.require_usable(account.code)
    elif mode == "code":
        raise HTTPException(422, "A code is required to register")
    elif not _accounts_per_address.allows(upstream.client_address(request), time.time()):
        raise HTTPException(429, "Too many accounts were created from this address")
    if await must_verify_email():
        await _check_email_code(account.email, account.email_code)

    user_id: Final = str(uuid.uuid4())
    await upstream.create_user(request.app, user_id, account.email)
    try:
        await upstream.set_own_password(user_id, account.password)
        if account.code.strip():
            await redeem.redeem(user_id, account.code)
    except Exception:
        # Someone else may have used the code in the meantime. The account would be an empty one nobody can use.
        await upstream.delete_user(request.app, user_id)
        raise
    await upstream.query("DELETE FROM loom.email_code WHERE email = $1 RETURNING email", account.email.lower())
    return {"user_id": user_id}
