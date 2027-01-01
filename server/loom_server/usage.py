"""A user's own requests and spend, without the channel, provider or address that LiteLLM's versions include."""

from collections.abc import Sequence
from datetime import date, datetime
from typing import Final, Literal

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field

from loom_server import upstream
from loom_server.upstream import CHARGED, LOG_NOTES, Row

_LOG_FIELDS: Final = (
    "request_id",
    "spend",
    "prompt_tokens",
    "completion_tokens",
    "startTime",
    "endTime",
    "model_group",
    "status",
)
_LOG_METADATA: Final = ("user_api_key_alias", "status")
_ERROR: Final = ("error_code", "error_class", "error_message")
_METRICS: Final = ("spend", "total_tokens", "api_requests", "failed_requests")


class LogFilter(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    start_date: datetime
    end_date: datetime
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=20, ge=1, le=100)
    model_group: str | None = None
    key_alias: str | None = None
    status_filter: Literal["success", "failure"] | None = None


class Span(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    start_date: date
    end_date: date
    timezone: int = Field(default=0, ge=-840, le=840)


async def own_logs(app: FastAPI, user_id: str, wanted: LogFilter) -> Row:
    times: Final = {name: getattr(wanted, name).strftime("%Y-%m-%d %H:%M:%S") for name in ("start_date", "end_date")}
    others: Final = wanted.model_dump(exclude_none=True, exclude={"start_date", "end_date"})
    page: Final = await upstream.request_logs(app, {**others, **times, "user_id": user_id})
    return {"total": page["total"], "data": [_visible(row) for row in page["data"]]}


def _visible(row: Row) -> Row:
    metadata: Final = row.get("metadata") or {}
    return {
        **_only(_LOG_FIELDS, row),
        "metadata": {
            **_only(_LOG_METADATA, metadata),
            "error_information": _only(_ERROR, metadata.get("error_information")),
            LOG_NOTES: _only((CHARGED,), metadata.get(LOG_NOTES)),
        },
    }


def _only(names: Sequence[str], row: Row | None) -> Row:
    return {name: (row or {}).get(name) for name in names}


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
