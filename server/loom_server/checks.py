"""Tests whether models answer, on demand and on a schedule. LiteLLM keeps the results.

A test is a real request to the provider, so the schedule is off until an administrator turns it on.
"""

import asyncio
from typing import Final

from fastapi import FastAPI, HTTPException

from loom_server import routing, upstream
from loom_server.upstream import Row

_AT_ONCE: Final = 5
_KEPT_DAYS: Final = 30
_POINTS: Final = 48

# $1 days, $2 points per model
_HISTORY: Final = """
SELECT model_id, count(*)::int AS checks, count(*) FILTER (WHERE status = 'healthy')::int AS passed,
       jsonb_agg(jsonb_build_object('at', checked_at AT TIME ZONE 'UTC', 'ok', status = 'healthy',
                                    'ms', round(response_time_ms), 'error', error_message)
                 ORDER BY checked_at) FILTER (WHERE age <= $2::int) AS points
FROM (
    SELECT *, row_number() OVER (PARTITION BY model_id ORDER BY checked_at DESC) AS age
    FROM "LiteLLM_HealthCheckTable"
    WHERE model_id IS NOT NULL AND checked_at > now() AT TIME ZONE 'UTC' - make_interval(days => $1::int)
) checks GROUP BY model_id
"""


async def check(app: FastAPI, model_id: str) -> Row:
    """The latest result as LiteLLM recorded it, with the provider's own error. For administrators."""
    if all(str(entry["model_info"]["id"]) != model_id for entry in await upstream.deployments(app)):
        raise HTTPException(404, "This model does not exist")
    started: Final = asyncio.get_running_loop().time()
    error: Final = await upstream.check_model(app, model_id)
    return {"ok": error is None, "ms": round((asyncio.get_running_loop().time() - started) * 1000), "error": error}


async def history(days: int) -> Row:
    rows: Final = await upstream.query(_HISTORY, min(days, _KEPT_DAYS), _POINTS)
    return {"days": days, "items": [{**row, "points": upstream.parsed(row["points"]) or []} for row in rows]}


async def check_all(app: FastAPI) -> None:
    slots: Final = asyncio.Semaphore(_AT_ONCE)

    async def one(model_id: str) -> None:
        async with slots:
            await upstream.check_model(app, model_id)

    channels: Final = (await routing.plan()).channels
    off: Final = {channel for channel, settings in channels.items() if not settings.enabled}
    in_use: Final = (
        str(model["model_info"]["id"])
        for model in await upstream.deployments(app)
        if not model["model_info"].get("blocked") and model["litellm_params"].get("litellm_credential_name") not in off
    )
    await asyncio.gather(*map(one, in_use), return_exceptions=True)
    await upstream.query(
        'DELETE FROM "LiteLLM_HealthCheckTable" '
        "WHERE checked_at < now() AT TIME ZONE 'UTC' - make_interval(days => $1::int) RETURNING health_check_id",
        _KEPT_DAYS,
    )
