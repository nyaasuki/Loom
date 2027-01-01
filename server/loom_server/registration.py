"""Lets people create their own account. Administrators choose whether that is closed, needs a code, or is open."""

import time
import uuid
from collections import deque
from typing import Annotated, Final

from fastapi import HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from loom_server import redeem, settings, upstream
from loom_server.upstream import Row

_HOUR: Final = 3600
_OPEN_PER_HOUR: Final = 20
_recent: Final[dict[str, deque[float]]] = {}

Email = Annotated[str, StringConstraints(strip_whitespace=True, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]


class NewAccount(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    email: Email
    password: str = Field(min_length=1, max_length=200, repr=False)
    code: str = Field(default="", max_length=100)


def allow_open_registration(address: str, now: float) -> bool:
    """Without a code nothing else slows down someone creating accounts in bulk. Counted per worker process."""
    for known in [known for known, times in _recent.items() if times[-1] <= now - _HOUR]:
        del _recent[known]
    times: Final = _recent.setdefault(address, deque(maxlen=_OPEN_PER_HOUR))
    if len(times) == _OPEN_PER_HOUR and times[0] > now - _HOUR:
        return False
    times.append(now)
    return True


async def register(request: Request, account: NewAccount) -> Row:
    mode: Final = (await settings.read_settings()).registration
    if mode == "closed":
        raise HTTPException(403, "Registration is closed")
    await upstream.check_password(account.password)
    if account.code.strip():
        await redeem.require_usable(account.code)
    elif mode == "code":
        raise HTTPException(422, "A code is required to register")
    elif not allow_open_registration(upstream.client_address(request), time.time()):
        raise HTTPException(429, "Too many accounts were created from this address")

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
    return {"user_id": user_id}
