"""Keeps from users where their requests go: channels, provider addresses and what a request costs the operator."""

from typing import Final

from fastapi import FastAPI
from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from loom_server import upstream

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

        async def without_sources(message: Message) -> None:
            if message["type"] == "http.response.start":
                kept: Final = [h for h in message.get("headers", ()) if not h[0].lower().startswith(_HIDDEN_HEADERS)]
                await send({**message, "headers": kept})
            else:
                await send(message)

        await self._app(scope, receive, without_sources)


def _names_sources(path: str) -> bool:
    return path not in _OPEN and (path.startswith(_ADMIN_ONLY) or path.endswith(_ADMIN_ONLY_SUFFIXES))


def hide_sources(app: FastAPI) -> None:
    """Startup hooks run after FastAPI has built its middleware, when add_middleware no longer works."""
    app.middleware_stack = HideSources(app.middleware_stack or app.build_middleware_stack())
