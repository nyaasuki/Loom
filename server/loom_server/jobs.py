"""Background work. Every proxy worker runs the loop, and the database decides which one does a job."""

import asyncio
import logging
import os
from collections.abc import Awaitable, Callable
from datetime import timedelta
from typing import Final

from fastapi import FastAPI

from loom_server import (
    accounts,
    checks,
    following,
    notices,
    operations,
    payments,
    pricing,
    settings,
    tags,
    teams,
    upstream,
)

_log: Final = logging.getLogger("loom")
_POLL_SECONDS: Final = int(os.getenv("LOOM_JOB_SECONDS", "60"))
_running: Final[set[asyncio.Task[None]]] = set()

_CLAIM: Final = """
INSERT INTO loom.job (name, started_at) VALUES ($1, now())
ON CONFLICT (name) DO UPDATE SET started_at = now() WHERE job.started_at <= now() - make_interval(secs => $2::int)
RETURNING name
"""


def start(app: FastAPI) -> None:
    _spawn(_loop(app), "loom-jobs")


def _spawn(work: Awaitable[None], name: str) -> None:
    task: Final = asyncio.get_running_loop().create_task(work, name=name)
    _running.add(task)
    task.add_done_callback(_running.discard)


async def _loop(app: FastAPI) -> None:
    while True:
        if not upstream.database_ready():
            await asyncio.sleep(1)
            continue
        await _try("price history", _record_prices)
        await _try("markup conversion", lambda: _convert_markups(app))
        await _try("model tests", lambda: _check_models(app))
        # A provider with hundreds of new models must not hold up the other jobs.
        _spawn(_try("model updates", lambda: _update_models(app)), "loom-model-updates")
        await _try("balance notices", notices.announce)
        await _try("team clean-up", lambda: teams.clean_up(app))
        await _try("payments", payments.settle_open)
        await _try("clean-up", _clean_up)
        await asyncio.sleep(_POLL_SECONDS)


async def _try(name: str, work: Callable[[], Awaitable[None]]) -> None:
    try:
        await work()
    except Exception:
        _log.exception("Loom's %s failed, retrying in %s seconds", name, _POLL_SECONDS)


async def _due(name: str, every: timedelta) -> bool:
    """True in one worker only, once per period. Half a minute of slack keeps it from drifting."""
    return bool(await upstream.query(_CLAIM, name, max(int(every.total_seconds()) - 30, 1)))


async def _record_prices() -> None:
    await _turn_on_price_sync_once()
    changed: Final = await pricing.record_prices()
    if changed:
        _log.info("Recorded %s model price changes", changed)


async def _convert_markups(app: FastAPI) -> None:
    """Only where no price changes by it. Otherwise an administrator sees what would, and decides."""
    if await _due("markup-conversion", timedelta(minutes=1)) and await tags.convert(app, only_if_same=True):
        _log.info("Converted markups by provider into markups by tag")


async def _turn_on_price_sync_once() -> None:
    """Daily sync is on by default. Once an administrator turns it off it stays off."""
    if (await settings.read_settings()).price_sync_started:
        return
    hours: Final = int(os.getenv("LOOM_PRICE_SYNC_HOURS", "24"))
    if hours > 0:
        await upstream.schedule_price_reload(hours)
    await settings.write_setting("price_sync_started", True)


async def _check_models(app: FastAPI) -> None:
    hours: Final = (await settings.read_settings()).model_check_hours
    if hours and await _due("model-check", timedelta(hours=hours)):
        # Slow models must not hold up the other jobs.
        _spawn(_try("model tests", lambda: checks.check_all(app)), "loom-model-check")


async def _update_models(app: FastAPI) -> None:
    await following.follow_due(app)
    if await _due("official-prices", timedelta(hours=1)):
        await following.give_prices(app)


async def _clean_up() -> None:
    if await _due("clean-up", timedelta(hours=1)):
        await accounts.forget_ended_sessions()
        await operations.forget_old()
