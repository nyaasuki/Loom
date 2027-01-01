"""The only module that imports LiteLLM internals. When an upstream upgrade breaks Loom, fix it here."""

import asyncio
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Final

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request
from litellm.proxy._types import LitellmUserRoles, UserAPIKeyAuth
from litellm.proxy.auth.user_api_key_auth import user_api_key_auth

Row = Mapping[str, object]


@dataclass(frozen=True, slots=True)
class CostMap:
    models: Mapping[str, Mapping[str, object]]
    source: str
    revision: str
    loaded_at: datetime


def proxy_app() -> FastAPI:
    from litellm.proxy.proxy_server import app

    return app


def database_ready() -> bool:
    from litellm.proxy import proxy_server

    return proxy_server.prisma_client is not None


async def query(sql: str, *args: object) -> Sequence[Row]:
    from litellm.proxy import proxy_server

    if proxy_server.prisma_client is None:
        raise HTTPException(503, "Loom needs a database. Set DATABASE_URL.")
    return await proxy_server.prisma_client.db.query_raw(sql, *args)


async def live_spend(user_id: str, recorded: float, granted: float | None) -> float:
    """Spend as the budget check sees it, which runs ahead of the batched writes to the user row."""
    from litellm.proxy.proxy_server import get_current_spend
    from litellm.redis.stores.spend_counters import user_counter

    return await get_current_spend(counter_key=user_counter(user_id), fallback_spend=recorded, max_budget=granted)


async def forget_cached_user(user_id: str) -> None:
    from litellm.proxy.common_utils.cache_invalidation_pubsub import evict_and_broadcast
    from litellm.proxy.proxy_server import user_api_key_cache

    await evict_and_broadcast(cache_keys=(user_id,), user_api_key_cache=user_api_key_cache)


def team_keys_use_balance() -> bool:
    from litellm.proxy.proxy_server import general_settings

    return general_settings.get("apply_user_budget_to_team_keys") is True


def unpriced_models_refused() -> bool:
    import litellm

    return litellm.block_requests_for_models_without_pricing is True


def adjusted_cost(cost: float, provider: str | None) -> float:
    """What a request of this cost is billed after LiteLLM's own discount and margin for the provider."""
    from litellm.cost.shared.pricing_bridge import adjusted_cost as adjust

    return adjust(cost, provider).cost


def billing_provider(params: Row) -> str | None:
    """The provider LiteLLM looks a margin up by. The price table's provider can be a finer one."""
    import litellm

    try:
        return litellm.get_llm_provider(
            model=str(params.get("model") or ""),
            custom_llm_provider=params.get("custom_llm_provider"),
            api_base=params.get("api_base"),
        )[1]
    except litellm.BadRequestError:
        return None


def cost_map() -> CostMap | None:
    import litellm
    from litellm.litellm_core_utils.get_model_cost_map import (
        get_model_cost_map_loaded_at,
        get_model_cost_map_source_info,
    )

    info: Final = get_model_cost_map_source_info()
    loaded_at: Final = get_model_cost_map_loaded_at()
    if loaded_at is None:
        return None
    return CostMap(
        models=litellm.model_cost,
        source=str(info["source"]),
        revision=str(info.get("source_revision") or ""),
        loaded_at=loaded_at,
    )


async def schedule_price_reload(hours: int) -> None:
    from litellm.proxy import proxy_server
    from litellm.proxy.common_utils.periodic_reload_schedule import (
        MODEL_COST_MAP_RELOAD_PARAM_NAME,
        write_reload_interval,
    )

    await write_reload_interval(proxy_server.prisma_client, MODEL_COST_MAP_RELOAD_PARAM_NAME, hours)


async def call_as(request: Request, method: str, path: str, **kwargs: object) -> httpx.Response:
    """Calls a LiteLLM endpoint in-process with the caller's own credential, so LiteLLM authorizes it."""
    credential: Final = {
        name: value for name in ("authorization", "x-litellm-api-key") if (value := request.headers.get(name))
    }
    return await _call(request.app, method, path, credential, **kwargs)


async def _call_as_proxy(app: FastAPI, method: str, path: str, **kwargs: object) -> httpx.Response:
    """For work nobody is signed in for. Never pass on a path or a field that the visitor chose freely."""
    from litellm.proxy.proxy_server import master_key

    return await _call(app, method, path, {"authorization": f"Bearer {master_key}"}, **kwargs)


async def _call(app: FastAPI, method: str, path: str, headers: Mapping[str, str], **kwargs: object) -> httpx.Response:
    transport: Final = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://loom.internal", timeout=60) as client:
        response: Final = await client.request(method, path, headers=headers, **kwargs)
    if response.is_error:
        raise HTTPException(response.status_code, _error_detail(response))
    return response


async def create_user(app: FastAPI, user_id: str, email: str) -> None:
    user: Final = {"user_id": user_id, "user_email": email, "user_role": "internal_user", "max_budget": 0}
    await _call_as_proxy(app, "POST", "/user/new", json={**user, "auto_create_key": False})


async def delete_user(app: FastAPI, user_id: str) -> None:
    await _call_as_proxy(app, "POST", "/user/delete", json={"user_ids": [user_id]})


async def update_key(app: FastAPI, token: str, change: Row) -> None:
    await _call_as_proxy(app, "POST", "/key/update", json={"key": token, **change})


async def from_console(request: Request) -> bool:
    """Whether the caller signed in, as opposed to using a key that an application holds."""
    from litellm.proxy.utils import hash_token

    credential: Final = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    rows: Final = await query(
        'SELECT 1 AS found FROM "LiteLLM_VerificationToken" WHERE token = $1 AND team_id = $2',
        hash_token(credential),
        "litellm-dashboard",
    )
    return bool(rows)


async def check_password(password: str) -> None:
    from litellm.proxy.auth.password_policy import validate_password_not_breached, validate_password_policy
    from litellm.proxy.proxy_server import general_settings

    validate_password_policy(password, general_settings)
    await validate_password_not_breached(password, general_settings)


async def set_own_password(user_id: str, password: str) -> None:
    """LiteLLM's endpoint treats a password as set by an administrator and forces a change at the next login."""
    from litellm.proxy.utils import hash_password

    await query(
        'UPDATE "LiteLLM_UserTable" SET password = $2, password_reset_required = false WHERE user_id = $1 '
        "RETURNING user_id",
        user_id,
        await asyncio.to_thread(hash_password, password),
    )


def client_address(request: Request) -> str:
    """Trusts X-Forwarded-For only when LiteLLM's use_x_forwarded_for setting says so."""
    from litellm.proxy.auth.auth_utils import get_request_ip_address
    from litellm.proxy.proxy_server import general_settings

    forwarded: Final = general_settings.get("use_x_forwarded_for") is True
    return get_request_ip_address(request, use_x_forwarded_for=forwarded) or "unknown"


def _error_detail(response: httpx.Response) -> object:
    try:
        body: Final = response.json()
    except ValueError:
        return response.text
    return body.get("detail") or body.get("error") or body if isinstance(body, dict) else body


async def require_admin(auth: UserAPIKeyAuth = Depends(user_api_key_auth)) -> str:
    if auth.user_role != LitellmUserRoles.PROXY_ADMIN:
        raise HTTPException(403, "Administrator access required")
    return auth.user_id or "admin"
