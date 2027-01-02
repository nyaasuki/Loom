"""Keeps a record of what administrators change, whether through Loom's endpoints or LiteLLM's."""

import json
import logging
import re
from collections.abc import Mapping
from datetime import datetime
from typing import Final

from fastapi import FastAPI, Request
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from loom_server import upstream
from loom_server.upstream import Row

_log: Final = logging.getLogger("loom")
_KEPT_DAYS: Final = 180
_LONGEST_BODY: Final = 256_000
_LONGEST_TEXT: Final = 200

_RECORDED: Final = (
    "/loom/api/admin/",
    "/loom/api/teams/",
    "/user/",
    "/key/",
    "/model/",
    "/team/",
    "/credentials",
    "/config",
    "/fallback",
    "/router/",
    "/budget/",
)
# Not changes: lookups sent as POST, tests, and what administrators do for themselves.
_SKIPPED: Final = (
    "/loom/api/admin/session/",
    "/loom/api/admin/mail/test",
    "/loom/api/admin/webhook/test",
    "/loom/api/admin/stripe/test",
    "/user/password/",
    "/user/info",
    "/key/info",
    "/model/info",
)
_SKIPPED_ENDINGS: Final = ("/check", "/refresh")
_TARGETS: Final = ("user_id", "user_ids", "team_id", "id", "model_id", "name", "model_name", "title")
# Elsewhere a field named key holds a provider's secret.
_KEY_TARGETS: Final = ("key", "keys")
# Anything else is listed by name only, because it may be a provider's key, a password or a private address.
_SAFE: Final = frozenset(
    {
        "user_id",
        "user_email",
        "user_alias",
        "user_role",
        "max_budget",
        "models",
        "rpm_limit",
        "tpm_limit",
        "key_alias",
        "duration",
        "blocked",
        "kind",
        "amount",
        "note",
        "count",
        "expires_at",
        "name",
        "title",
        "level",
        "pinned",
        "provider",
        "enabled",
        "selectable",
        "automatic",
        "ratio",
        "channels",
        "channel",
        "groups",
        "together",
        "members",
        "hours",
        "registration",
        "verify_email",
        "low_balance_threshold",
        "model_check_hours",
        "off_peak_prices",
        "notify_users",
        "model_name",
        "batch_id",
        "code_id",
        "currency",
        "rate",
        "minimum",
        "maximum",
        "team_alias",
        "role",
        "email",
        "price",
        "other",
        "model",
        "fallback_models",
    }
)

# LiteLLM has routes with a key in their path.
_KEY: Final = re.compile(r"sk-[^/]+")

_ADD: Final = """
INSERT INTO loom.operation (operator_id, action, target, fields, details, address)
VALUES ($1, $2, $3, ($4::text)::jsonb, ($5::text)::jsonb, $6) RETURNING id::int8 AS id
"""
_LIST: Final = """
SELECT o.id::int8 AS id, o.operator_id, u.user_email AS operator_email, u.user_alias AS operator_alias, o.action,
       o.target, t.user_email AS target_email, o.fields, o.details, o.address, o.created_at,
       count(*) OVER ()::int AS total
FROM loom.operation o
LEFT JOIN "LiteLLM_UserTable" u ON u.user_id = o.operator_id
LEFT JOIN "LiteLLM_UserTable" t ON t.user_id = o.target
WHERE ($1::text IS NULL OR o.operator_id = $1) AND ($2::text IS NULL OR o.target = $2)
  AND ($3::text IS NULL OR o.created_at >= ($3::text)::timestamptz)
  AND ($4::text IS NULL OR o.created_at < ($4::text)::timestamptz)
ORDER BY o.id DESC LIMIT $5::int OFFSET $6::int
"""


class RecordOperations:
    def __init__(self, app: ASGIApp) -> None:
        self._app: Final = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or upstream.called_by_loom() or not is_change(scope["method"], scope["path"]):
            await self._app(scope, receive, send)
            return
        body: Final = bytearray()
        status: Final[list[int]] = []

        async def listen() -> Message:
            message: Final = await receive()
            if len(body) < _LONGEST_BODY:
                body.extend(message.get("body", b""))
            return message

        async def watch(message: Message) -> None:
            if message["type"] == "http.response.start":
                status.append(message["status"])
            await send(message)

        await self._app(scope, listen, watch)
        if status and status[0] < 400:
            await _record(scope, bytes(body))


def is_change(method: str, path: str) -> bool:
    return (
        method not in ("GET", "HEAD", "OPTIONS")
        and path.startswith(_RECORDED)
        and not path.startswith(_SKIPPED)
        and not path.endswith(_SKIPPED_ENDINGS)
    )


async def _record(scope: Scope, body: bytes) -> None:
    """The change is already made, so a failure here must not turn into an error for the administrator."""
    try:
        operator: Final = await upstream.administrator(scope)
        if operator is None:
            return
        request: Final = Request(scope)
        sent: Final = {**dict(request.query_params), **read_body(body)}
        await upstream.query(
            _ADD,
            operator,
            _KEY.sub("sk-…", f"{scope['method']} {scope['path']}")[:_LONGEST_TEXT],
            target_of(scope["path"], sent),
            json.dumps(sorted(map(str, sent))[:50]),
            json.dumps(details_of(sent), ensure_ascii=False),
            upstream.client_address(request),
        )
    except Exception:
        _log.exception("Loom could not record an administrator's change")


def read_body(body: bytes) -> Mapping[str, object]:
    try:
        parsed: Final = json.loads(body or b"{}")
    except ValueError:
        return {}
    return parsed if isinstance(parsed, dict) else {}


def target_of(path: str, sent: Mapping[str, object]) -> str:
    """The console names keys by their stored hash. One in the clear is left out."""
    names: Final = (*_KEY_TARGETS, *_TARGETS) if path.startswith("/key/") else _TARGETS
    value: Final = next((sent[name] for name in names if sent.get(name)), "")
    text: Final = ", ".join(map(str, value)) if isinstance(value, list) else str(value)
    return "" if "sk-" in text else text[:_LONGEST_TEXT]


def details_of(sent: Mapping[str, object]) -> Row:
    return {name: _short(value) for name, value in sent.items() if name in _SAFE and value is not None}


def _short(value: object) -> object:
    if isinstance(value, bool | int | float):
        return value
    text: Final = value if isinstance(value, str) else json.dumps(value, ensure_ascii=False)
    return text if len(text) <= _LONGEST_TEXT else f"{text[:_LONGEST_TEXT]}…"


async def listed(
    operator_id: str | None,
    target: str | None,
    since: datetime | None,
    until: datetime | None,
    page: int,
    page_size: int,
) -> Row:
    times: Final = (time.isoformat() if time else None for time in (since, until))
    found: Final = upstream.page_of(
        await upstream.query(_LIST, operator_id, target, *times, page_size, (page - 1) * page_size)
    )
    read: Final = ("fields", "details")
    return {**found, "items": [{**row, **{n: upstream.parsed(row[n]) for n in read}} for row in found["items"]]}


async def forget_old() -> None:
    await upstream.query(
        "DELETE FROM loom.operation WHERE created_at < now() - make_interval(days => $1::int) RETURNING id::int8 AS id",
        _KEPT_DAYS,
    )


def record(app: FastAPI) -> None:
    """Goes outside privacy's filter, which has already built the stack."""
    app.middleware_stack = RecordOperations(app.middleware_stack or app.build_middleware_stack())
