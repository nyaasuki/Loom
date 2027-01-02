"""Lets Google's own libraries connect without extra settings. LiteLLM answers their requests only under /v1beta.

Google's libraries ask under /v1, where OpenAI's list of models lives too. Who asks for that list shows in where the
key is.
"""

import re
from typing import Final
from urllib.parse import parse_qs

from fastapi import APIRouter, FastAPI, HTTPException, Request
from starlette.types import ASGIApp, Receive, Scope, Send

from loom_server.upstream import Row, call_as

router: Final = APIRouter(prefix="/v1beta/models", tags=["loom"])

_KEY: Final = b"x-goog-api-key"
_ACTIONS: Final = ("generateContent", "streamGenerateContent", "countTokens")
_CALL: Final = re.compile(rf"/v1/models/.+:({'|'.join(_ACTIONS)})")
_LIST: Final = re.compile(r"/v1(beta)?/models(/.+)?")
# Embeddings, images and decisions have no endpoint in Google's form here.
_TALKS: Final = frozenset({None, "chat", "responses"})


class AcceptGoogle:
    def __init__(self, app: ASGIApp) -> None:
        self._app: Final = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        await self._app(as_litellm_expects(scope) if scope["type"] == "http" else scope, receive, send)


def as_litellm_expects(scope: Scope) -> Scope:
    path: Final[str] = scope["path"]
    if scope["method"] == "POST" and _CALL.fullmatch(path):
        return _moved(scope)
    if scope["method"] != "GET" or not _LIST.fullmatch(path):
        return scope
    names: Final = {name.lower() for name, _ in scope["headers"]}
    if _KEY in names:
        return _moved(scope)
    key: Final = parse_qs(scope["query_string"].decode("latin-1")).get("key")
    if key is None or b"authorization" in names:
        return scope
    return {**_moved(scope), "headers": [*scope["headers"], (_KEY, key[0].encode())]}


def _moved(scope: Scope) -> Scope:
    path: Final[str] = scope["path"]
    if not path.startswith("/v1/"):
        return scope
    raw: Final[bytes] = scope.get("raw_path") or b""
    return {**scope, "path": path.replace("/v1/", "/v1beta/", 1), "raw_path": raw.replace(b"/v1/", b"/v1beta/", 1)}


@router.get("")
async def models(request: Request) -> Row:
    offered: Final = (await call_as(request, "GET", "/model_group/info")).json()["data"]
    return {"models": [_described(model) for model in offered if model.get("mode") in _TALKS]}


@router.get("/{name:path}")
async def model(request: Request, name: str) -> Row:
    for known in (await models(request))["models"]:
        if known["name"] == f"models/{name}":
            return known
    raise HTTPException(404, "This model does not exist")


def _described(model: Row) -> Row:
    limits: Final = {
        "inputTokenLimit": model.get("max_input_tokens"),
        "outputTokenLimit": model.get("max_output_tokens"),
    }
    return {
        "name": f"models/{model['model_group']}",
        "displayName": model["model_group"],
        **{name: int(limit) for name, limit in limits.items() if limit},
        "supportedGenerationMethods": list(_ACTIONS),
    }


def accept(app: FastAPI) -> None:
    """Goes outside everything else, so that the rest sees only the paths LiteLLM knows."""
    app.include_router(router)
    app.middleware_stack = AcceptGoogle(app.middleware_stack or app.build_middleware_stack())
