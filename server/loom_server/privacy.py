"""Keeps from users where their requests go: channels, providers, addresses and what a request costs the operator."""

import hashlib
import json
import re
from typing import Final

from fastapi import FastAPI
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from loom_server import failures, upstream
from loom_server.failures import Told

_HIDDEN_HEADERS: Final = (
    b"x-litellm-model-id",
    b"x-litellm-model-api-base",
    b"x-litellm-model-name",
    b"x-litellm-model-region",
    b"x-litellm-recovered-provider-errors",
    b"x-litellm-response-cost-",
    b"llm_provider-",
)
# LiteLLM lets any user read these. They name providers, addresses and deployments. Loom has its own versions.
_ADMIN_ONLY: Final = ("/spend/", "/user/daily/activity", "/model_group/info", "/health")
_ADMIN_ONLY_SUFFIXES: Final = ("/model/info",)
_OPEN: Final = ("/health/liveliness", "/health/liveness", "/health/readiness")


class HideSources:
    def __init__(self, app: ASGIApp) -> None:
        self._app: Final = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http" or upstream.called_by_loom():
            await self._app(scope, receive, send)
            return
        if _names_sources(scope["path"]) and not await upstream.may_see_sources(scope):
            await JSONResponse({"error": "Administrator access required"}, 403)(scope, receive, send)
            return

        await self._app(scope, receive, _Filter(send, failures.listen(), scope["path"].endswith("/messages")))


# "resp_" and the Base64 of "litellm:custom_llm_provider:openai;model_id:…". Found in answers of /v1/messages.
_TELLING_ID: Final = re.compile(rb"(?<=resp_)bGl0ZWxsbT[A-Za-z0-9+/=_-]+")


def opaque_ids(text: bytes) -> bytes:
    """Keeps the length, because the response has already announced it."""
    return _TELLING_ID.sub(
        lambda found: hashlib.shake_256(found[0]).hexdigest(len(found[0]))[: len(found[0])].encode(), text
    )


_EVENT: Final = re.compile(rb"^(data: ?)(\{.*\})(?=\r?$)", re.MULTILINE)


class _Filter:
    """Drops headers, and puts Loom's words in place of a provider's error message.

    Many LiteLLM routes build their error bodies on their own, so this is the one place that sees all of them.
    """

    def __init__(self, send: Send, told: Told, telling_ids: bool) -> None:
        self._send: Final = send
        self._told: Final = told
        # Only here, because callers of /v1/responses send ids back to continue a conversation.
        self._telling_ids: Final = telling_ids
        self._failed: Message | None = None
        self._body: bytes = b""

    async def __call__(self, message: Message) -> None:
        if message["type"] == "http.response.start":
            kept: Final = [h for h in message.get("headers", ()) if not h[0].lower().startswith(_HIDDEN_HEADERS)]
            start: Final = {**message, "headers": kept}
            if message["status"] < 400:
                await self._send(start)
            else:
                self._failed = start
        elif message["type"] != "http.response.body":
            await self._send(message)
        elif self._failed is None:
            body: Final = self._reworded_events(message.get("body", b""))
            await self._send({**message, "body": opaque_ids(body) if self._telling_ids else body})
        else:
            self._body += message.get("body", b"")
            if not message.get("more_body"):
                await self._send_error(self._failed)

    async def _send_error(self, start: Message) -> None:
        body: Final = self._reworded(self._body)
        headers: Final = [h for h in start["headers"] if h[0].lower() != b"content-length"]
        await self._send({**start, "headers": [*headers, (b"content-length", str(len(body)).encode())]})
        await self._send({"type": "http.response.body", "body": body})

    def _reworded_events(self, chunk: bytes) -> bytes:
        """A stream that fails halfway ends with an event that holds the error."""
        if self._told.message is None or b"error" not in chunk:
            return chunk
        return _EVENT.sub(lambda event: event[1] + self._reworded(event[2]), chunk)

    def _reworded(self, body: bytes) -> bytes:
        if self._told.message is None:
            return body
        try:
            return json.dumps(_reword(json.loads(body), self._told.message), ensure_ascii=False).encode()
        except ValueError:
            return body


def _reword(body: object, words: str) -> object:
    """Covers the error shapes of the OpenAI, Anthropic and Responses APIs."""
    if not isinstance(body, dict):
        return body
    changed: dict[str, object] = {name: value for name, value in body.items() if name != "provider_specific_fields"}
    error: Final = body.get("error")
    if isinstance(error, dict):
        kept: Final = {name: error[name] for name in ("type", "param", "code") if name in error}
        changed["error"] = {"message": words, **kept}
    elif isinstance(error, str):
        changed["error"] = words
    if "detail" in body:
        changed["detail"] = words
    if body.get("type") == "error" and "message" in body:
        changed["message"] = words
    if isinstance(body.get("response"), dict):
        changed["response"] = _reword(body["response"], words)
    return changed


def _names_sources(path: str) -> bool:
    return path not in _OPEN and (path.startswith(_ADMIN_ONLY) or path.endswith(_ADMIN_ONLY_SUFFIXES))


def hide_sources(app: FastAPI) -> None:
    """Startup hooks run after FastAPI has built its middleware, when add_middleware no longer works."""
    app.middleware_stack = HideSources(app.middleware_stack or app.build_middleware_stack())
