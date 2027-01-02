"""A user's own spend by day, without the channel, provider or address that LiteLLM's version includes."""

from datetime import date
from typing import Final

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field

from loom_server import upstream
from loom_server.upstream import Row

_METRICS: Final = ("spend", "total_tokens", "api_requests", "failed_requests")


class Span(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    start_date: date
    end_date: date
    timezone: int = Field(default=0, ge=-840, le=840)


async def own_activity(app: FastAPI, user_id: str, wanted: Span) -> Row:
    query: Final = {**wanted.model_dump(mode="json"), "user_id": user_id}
    days: Final = (await upstream.daily_activity(app, query))["results"]
    return {
        "results": [
            {
                "date": day["date"],
                "metrics": _counts(day["metrics"]),
                "breakdown": {
                    "model_groups": {
                        name: {"metrics": _counts(entry["metrics"])}
                        for name, entry in (day["breakdown"].get("model_groups") or {}).items()
                    }
                },
            }
            for day in days
        ]
    }


def _counts(metrics: Row) -> Row:
    return {name: metrics[name] for name in _METRICS}
