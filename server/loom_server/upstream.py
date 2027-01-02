"""The only module that imports LiteLLM internals. When an upstream upgrade breaks Loom, fix it here."""

import asyncio
import json
import time
from collections.abc import Awaitable, Callable, Mapping, Sequence
from contextvars import ContextVar
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from functools import lru_cache
from types import MappingProxyType
from typing import Final, Literal
from weakref import WeakKeyDictionary

import httpx
from fastapi import Depends, FastAPI, HTTPException, Request
from litellm.proxy._types import LitellmUserRoles, UserAPIKeyAuth
from litellm.proxy.auth.user_api_key_auth import user_api_key_auth
from starlette.types import Message, Scope

Row = Mapping[str, object]

_inside_loom: Final[ContextVar[bool]] = ContextVar("loom_inside", default=False)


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


def parsed(value: object) -> object:
    """JSON columns arrive as text or already read, depending on LiteLLM's database driver."""
    return json.loads(value) if isinstance(value, str) else value


def encrypted(secret: str) -> str:
    from litellm.proxy.common_utils.encrypt_decrypt_utils import encrypt_value_helper

    return encrypt_value_helper(secret)


def decrypted(stored: str) -> str:
    from litellm.proxy.common_utils.encrypt_decrypt_utils import decrypt_value_helper

    secret: Final = decrypt_value_helper(stored, key="loom")
    if secret is None:
        raise HTTPException(500, "A stored secret cannot be read. LITELLM_SALT_KEY may have changed.")
    return secret


def page_of(rows: Sequence[Row]) -> Row:
    """For queries that count all matches in a column named total."""
    items: Final = [{name: value for name, value in row.items() if name != "total"} for row in rows]
    return {"total": rows[0]["total"] if rows else 0, "items": items}


async def live_spend(user_id: str, recorded: float, granted: float | None) -> float:
    """Spend as the budget check sees it, which runs ahead of the batched writes to the user row."""
    from litellm.proxy.proxy_server import get_current_spend
    from litellm.redis.stores.spend_counters import user_counter

    return await get_current_spend(counter_key=user_counter(user_id), fallback_spend=recorded, max_budget=granted)


async def live_team_spend(team_id: str, recorded: float, granted: float | None) -> float:
    from litellm.proxy.proxy_server import get_current_spend
    from litellm.redis.stores.spend_counters import team_counter

    return await get_current_spend(counter_key=team_counter(team_id), fallback_spend=recorded, max_budget=granted)


async def forget_cached_team(team_id: str) -> None:
    await forget_cached(f"team_id:{team_id}")


async def forget_cached(key: str) -> None:
    """Makes every worker read this user id or stored token from the database again."""
    from litellm.proxy.common_utils.cache_invalidation_pubsub import evict_and_broadcast
    from litellm.proxy.proxy_server import user_api_key_cache

    await evict_and_broadcast(cache_keys=(key,), user_api_key_cache=user_api_key_cache)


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


def providers() -> frozenset[str]:
    import litellm

    return frozenset(str(getattr(name, "value", name)) for name in litellm.provider_list)


def info_of(base: str | None) -> Row:
    """Model info that makes LiteLLM bill by another row of the price table. The markup stays the provider's own."""
    return {} if base is None else {"base_model": base}


def price_table() -> Mapping[str, Mapping[str, object]]:
    import litellm

    return litellm.model_cost


async def info_before_adding(
    provider: str, targets: Sequence[str], bases: Mapping[str, str] = MappingProxyType({})
) -> Mapping[str, Row]:
    """What LiteLLM will say about these, prices included, once they are models of this provider.

    bases names the row of the price table for targets that LiteLLM would not find one for by itself.
    """
    if provider == "ollama":
        # LiteLLM would ask an Ollama server about each, and none of them has a price.
        return {}
    from litellm.proxy.proxy_server import _enrich_model_info_with_litellm_data

    def info(target: str) -> Row:
        params: Final = {"model": f"{provider}/{target}"}
        return _enrich_model_info_with_litellm_data(
            {"model_name": target, "litellm_params": params, "model_info": info_of(bases.get(target))}
        )["model_info"]

    return await asyncio.to_thread(lambda: {target: info(target) for target in targets})


async def channel_credential(channel_id: str) -> Mapping[str, str]:
    """The stored key and address in the clear. Read from the database, so a change in another worker counts."""
    rows: Final = await query(
        'SELECT credential_values::text AS values FROM "LiteLLM_CredentialsTable" WHERE credential_name = $1',
        channel_id,
    )
    stored: Final = parsed(rows[0]["values"]) if rows else {}
    return {name: decrypted(value) for name, value in stored.items() if isinstance(value, str) and value}


def openai_address(provider: str, address: str | None) -> str | None:
    """Where LiteLLM sends this provider's requests. None when it has no single address in OpenAI's form."""
    import litellm

    if provider == "openai":
        return litellm.OpenAIGPTConfig.get_api_base(address)
    try:
        return litellm.get_llm_provider(model=f"{provider}/any", custom_llm_provider=provider, api_base=address)[3]
    except litellm.BadRequestError:
        return address


async def models_by_litellm(provider: str, credential: Mapping[str, str]) -> tuple[str, ...]:
    """For providers with a model list of their own form. LiteLLM puts the provider in front of each name."""
    from litellm.types.utils import LlmProviders
    from litellm.utils import ProviderConfigManager

    config: Final = ProviderConfigManager.get_provider_model_info(model=None, provider=LlmProviders(provider))
    listed: Final = await asyncio.to_thread(config.discover_models, litellm_params=dict(credential))
    return tuple(name.removeprefix(f"{provider}/") for name in listed)


@dataclass(frozen=True, slots=True)
class Candidate:
    """A deployment the router could use. channel is None for a model outside any channel."""

    id: str
    channel: str | None


@dataclass(frozen=True, slots=True)
class Asked:
    """Who asks. choices holds what the key says about its groups, and tried what failed for this request.

    member is who made a team's key. LiteLLM knows no user for such a key, or it would charge that user's balance too.
    """

    users: tuple[str, ...] = ()
    choices: tuple[object, ...] = ()
    tried: frozenset[str] = frozenset()
    member: str | None = None


@dataclass(frozen=True, slots=True)
class Charge:
    group: str
    name: str
    ratio: float


@dataclass(frozen=True, slots=True)
class Attempt:
    """One deployment that failed. model is the name users call it by."""

    deployment: str
    model: str
    channel: str | None
    kind: str
    code: int | None
    seconds: float | None


@dataclass(frozen=True, slots=True)
class Served:
    deployment: str
    model: str
    channel: str | None


@dataclass(frozen=True, slots=True)
class Step:
    """One stop on a request's way. group is null outside any channel. Deployment and channel are for administrators."""

    model: str
    group: str | None
    name: str | None
    result: Literal["answered", "failed", "skipped"]
    deployment: str | None = None
    kind: str | None = None
    code: int | None = None
    seconds: float | None = None
    channel: str | None = None


@dataclass(slots=True)
class _Progress:
    """LiteLLM reports one failure once per layer it passes, so only the first report after a pick counts."""

    attempts: tuple[Attempt, ...] = ()
    picked_at: float | None = None
    deployment: str | None = None


# Keyed by LiteLLM's logging object, which one request keeps through all its retries.
_progress: Final[WeakKeyDictionary[object, _Progress]] = WeakKeyDictionary()

# Why a channel that follows its provider switched a model off. Kept in the model's info.
PAUSED: Final = "loom_paused"
KEY_GROUPS: Final = "loom_groups"
KEY_MEMBER: Final = "loom_member"
CONSOLE_TEAM: Final = "litellm-dashboard"
# LiteLLM saves what this part of the metadata holds with the request.
LOG_NOTES: Final = "spend_logs_metadata"
CHARGED: Final = "loom_charge"
# LiteLLM prices these streams in its pass-through code first, without the ratio or a price of the model's own.
_PRICED_ELSEWHERE: Final = frozenset({"generate_content_stream", "agenerate_content_stream"})
TRAIL: Final = "loom_trail"
MEMBER: Final = "loom_member"


_NO_GROUP: Final = "None of your groups offers this model"


def _asked(request: Row) -> Asked:
    # LiteLLM keeps the caller in one of two places, and the other can hold what the caller wrote themselves.
    # Every user and choice named in either must agree, so a made-up one can only narrow access.
    places: Final = _places(request)
    keys: Final = tuple(place.get("user_api_key_metadata") for place in places)
    failed: Final = (attempt for place in places for attempt in place.get("previous_models") or ())
    return Asked(
        users=tuple(
            str(user)
            for user in (
                *(place.get("user_api_key_user_id") for place in places),
                *(key.get(KEY_MEMBER) for key in keys if isinstance(key, Mapping)),
            )
            if user
        ),
        member=next((str(key[KEY_MEMBER]) for key in keys if isinstance(key, Mapping) and key.get(KEY_MEMBER)), None),
        choices=(
            *(key[KEY_GROUPS] for key in keys if isinstance(key, Mapping) and KEY_GROUPS in key),
            # Console sessions have no settings of their own, so the page names the group with each request.
            *(place[KEY_GROUPS] for place in places if KEY_GROUPS in place and _is_console(place)),
        ),
        tried=frozenset(
            (
                *(str(attempt.get("deployment_id")) for attempt in failed if isinstance(attempt, Mapping)),
                *(request.get("_excluded_deployment_ids") or ()),
                *(request.get("_retry_skipped_deployment_ids") or ()),
            )
        ),
    )


def _is_console(place: Row) -> bool:
    return place.get("user_api_key_team_id") == CONSOLE_TEAM


def _places(request: Row) -> tuple[Row, ...]:
    return tuple(place for name in ("metadata", "litellm_metadata") if isinstance(place := request.get(name), Mapping))


def route_by_group(
    pick: Callable[[Asked, str, Sequence[Candidate]], Awaitable[frozenset[str]]],
    permits: Callable[[Asked, str, str | None], Awaitable[bool]],
    trail: Callable[[Asked, Sequence[Attempt], str, Sequence[str | None], Served | None], tuple[Step, ...]],
    kind_of: Callable[[type[BaseException]], str],
    tell: Callable[[str, Sequence[Step]], None],
) -> None:
    """Hooks for picking a deployment, keeping track of failures, and telling users about them."""
    import litellm
    from litellm.integrations.custom_logger import CustomLogger

    class GroupRouting(CustomLogger):
        async def async_filter_deployments(  # type: ignore[override]
            self, model, healthy_deployments, messages, request_kwargs=None, parent_otel_span=None
        ):
            log: Final = (request_kwargs or {}).get("litellm_logging_obj")
            if log is not None:
                _progress.setdefault(log, _Progress()).picked_at = time.monotonic()
            candidates: Final = tuple(
                Candidate(str(d["model_info"]["id"]), d["litellm_params"].get("litellm_credential_name"))
                for d in healthy_deployments
            )
            asked: Final = _asked(request_kwargs or {})
            name: Final = _offered_name(healthy_deployments, model)
            chosen: Final = await pick(asked, name, candidates)
            # LiteLLM would say that the limit is reached, and to try again. A group that is only paused still permits.
            if not chosen and not [c for c in set(_channels_offering(name)) if await permits(asked, name, c)]:
                raise HTTPException(403, _NO_GROUP)
            return [d for d, candidate in zip(healthy_deployments, candidates, strict=True) if candidate.id in chosen]

        async def async_pre_call_deployment_hook(self, kwargs, call_type):  # type: ignore[override]
            """A request that names a deployment by its id skips the filter, and arrives only here."""
            served: Final = _served((kwargs.get("model_info") or {}).get("id"))
            log: Final = kwargs.get("litellm_logging_obj")
            if log is not None and served is not None:
                _progress.setdefault(log, _Progress()).deployment = served.deployment
            if served is not None and not await permits(_asked(kwargs), served.model, served.channel):
                raise HTTPException(403, _NO_GROUP)

        async def async_post_call_failure_deployment_hook(self, request_data, exception, call_type):  # type: ignore[override]
            log: Final = request_data.get("litellm_logging_obj")
            served: Final = _served((request_data.get("model_info") or {}).get("id"))
            progress: Final = None if log is None else _progress.get(log)
            if served is None or progress is None or progress.picked_at is None:
                return
            seconds: Final = round(time.monotonic() - progress.picked_at, 3)
            progress.picked_at = None
            code: Final = getattr(exception, "status_code", None)
            progress.attempts = (
                *progress.attempts,
                Attempt(
                    served.deployment,
                    served.model,
                    served.channel,
                    kind_of(type(exception)),
                    code if isinstance(code, int) else None,
                    seconds,
                ),
            )
            asked: Final = _asked(request_data)
            steps: Final = trail(asked, progress.attempts, served.model, _channels_offering(served.model), None)
            _note((*_places(request_data), *_places(log.litellm_params or {})), _way(asked, steps))

        async def async_post_call_failure_hook(  # type: ignore[override]
            self, request_data, original_exception, user_api_key_dict, traceback_str=None
        ):
            notes: Final = (place.get(LOG_NOTES) or {} for place in _places(request_data))
            known: Final = next((note[TRAIL] for note in notes if TRAIL in note), None)
            model: Final = str(request_data.get("model"))
            asked: Final = _asked(request_data)
            # When nothing was tried, every group was paused, at its limit, or out of the caller's reach.
            steps: Final = (
                trail(asked, (), model, _channels_offering(model), None)
                if known is None
                else tuple(Step(**step) for step in known)
            )
            # LiteLLM logs a failure from this place alone, and some routes keep everything in the other one.
            if not isinstance(request_data.get("metadata"), dict):
                request_data["metadata"] = {}
            _note(_places(request_data), _way(asked, steps))
            if not _is_admin(user_api_key_dict):
                tell(kind_of(type(original_exception)), steps)

    litellm.logging_callback_manager.add_litellm_callback(GroupRouting())


def _offered_name(deployments: Sequence[Row], model: str) -> str:
    return str(deployments[0].get("model_name") or model) if deployments else model


def _way(asked: Asked, steps: Sequence[Step]) -> Row:
    return {TRAIL: [asdict(step) for step in steps], **({MEMBER: asked.member} if asked.member else {})}


def _note(places: Sequence[Row], notes: Row) -> None:
    for place in places:
        place[LOG_NOTES] = {**(place.get(LOG_NOTES) or {}), **notes}


def _is_admin(auth: UserAPIKeyAuth) -> bool:
    return auth.user_role in (LitellmUserRoles.PROXY_ADMIN, LitellmUserRoles.PROXY_ADMIN_VIEW_ONLY)


def _channels_offering(model: str) -> tuple[str | None, ...]:
    from litellm.proxy.proxy_server import llm_router

    deployments: Final = (llm_router.get_model_list(model_name=model) if llm_router else None) or ()
    return tuple(deployment["litellm_params"].get("litellm_credential_name") for deployment in deployments)


def models_by_channel() -> Mapping[str | None, Mapping[str, bool]]:
    """The names users call, by channel, and whether each is switched on. Models outside any channel are under None."""
    from litellm.proxy.proxy_server import llm_router

    found: Final[dict[str | None, dict[str, bool]]] = {}
    for deployment in (llm_router.model_list if llm_router else None) or ():
        names = found.setdefault(deployment["litellm_params"].get("litellm_credential_name"), {})
        name = str(deployment["model_name"])
        names[name] = names.get(name, False) or (deployment.get("model_info") or {}).get("blocked") is not True
    return found


def _served(deployment_id: str | None) -> Served | None:
    from litellm.proxy.proxy_server import llm_router

    deployment: Final = llm_router.get_deployment(deployment_id) if llm_router and deployment_id else None
    if deployment is None:
        return None
    return Served(str(deployment_id), deployment.model_name, deployment.litellm_params.litellm_credential_name)


def charge_by_group(
    charge: Callable[[Asked, str, str | None], Charge | None],
    trail: Callable[[Asked, Sequence[Attempt], str, Sequence[str | None], Served | None], tuple[Step, ...]],
    added_to: Callable[[str], tuple[float, float]],
    highest: Callable[[Asked, str, Sequence[str | None]], float],
) -> None:
    """Adds the markup of the model's tag to each request's cost, and multiplies it by the ratio of the group.

    added_to tells what multiplies the cost of a model, and what each request costs on top.

    LiteLLM has no hook for this. Every cost it bills, logs or puts in a header comes from this one method, which runs
    once for each attempt with the deployment that attempt used.
    """
    from litellm.litellm_core_utils.litellm_logging import Logging
    from litellm.proxy.spend_tracking import budget_reservation

    computed: Final = Logging.response_cost_calculator
    margin_to_hold: Final = budget_reservation.key_customer_cost_margin
    read_model: Final = budget_reservation.get_model_from_request
    asked_model: Final[ContextVar[tuple[str, ...]]] = ContextVar("loom_asked_model", default=())

    def response_cost_calculator(self, result, *args, **kwargs):
        if self.call_type in _PRICED_ELSEWHERE:
            kwargs["ignore_stamped_cost"] = True
        # A cost stamped on the result came out of this method earlier, so its ratio is already in it.
        stamped: Final = (getattr(result, "_hidden_params", None) or {}).get("response_cost") is not None
        known: Final = self.cost_breakdown
        self.cost_breakdown = None
        cost: Final = computed(self, result, *args, **kwargs)
        # LiteLLM leaves this empty when it did not look for a price, as for an answer from its cache.
        priced: Final = self.cost_breakdown is not None
        self.cost_breakdown = self.cost_breakdown or known
        if cost is None or (stamped and not kwargs.get("ignore_stamped_cost")):
            return cost
        params: Final = self.litellm_params or {}
        progress: Final = _progress.get(self) or _Progress()
        # Google's own format and decisions leave the deployment out here. Their metadata names it, but next to what
        # the caller wrote, and a caller must not choose what they pay.
        served: Final = _served((params.get("model_info") or {}).get("id") or progress.deployment)
        factor, fee = added_to(served.model if served else str(self.model))
        marked: Final = cost * factor + (fee if priced else 0)
        charged: Charge | None = None
        if served is not None:
            asked: Final = _asked(params)
            steps: Final = trail(asked, progress.attempts, served.model, _channels_offering(served.model), served)
            charged = charge(asked, served.model, served.channel)
            _note(_places(params), {**_way(asked, steps), **({CHARGED: asdict(charged)} if charged else {})})
        total: Final = marked * charged.ratio if charged else marked
        self.cost_breakdown = {**(self.cost_breakdown or {}), "total_cost": total}
        return total

    def get_model_from_request(*args, **kwargs):
        model: Final = read_model(*args, **kwargs)
        asked_model.set((model,) if isinstance(model, str) else tuple(model or ()))
        return model

    def key_customer_cost_margin(valid_token, hierarchy):
        """The balance to hold back while a request runs is LiteLLM's estimate plus this share of it."""
        metadata: Final = {
            "user_api_key_user_id": valid_token.user_id,
            "user_api_key_metadata": valid_token.metadata or {},
        }
        margin: Final = margin_to_hold(valid_token, hierarchy) or 0.0
        asked: Final = _asked({"metadata": metadata})
        highest_of_all: Final = max(
            (highest(asked, model, _channels_offering(model)) for model in asked_model.get()), default=1.0
        )
        return (1 + margin) * highest_of_all - 1

    Logging.response_cost_calculator = response_cost_calculator
    Logging._response_cost_calculator = response_cost_calculator
    budget_reservation.get_model_from_request = get_model_from_request
    budget_reservation.key_customer_cost_margin = key_customer_cost_margin


# LiteLLM's name for the lower prices some providers have at certain hours. A planned price change has another one.
OFF_PEAK: Final = "off_peak_pricing"


def charge_off_peak(allowed: Callable[[], bool]) -> None:
    """LiteLLM passes on what a provider such as DeepSeek takes off at certain hours. Loom does only when allowed."""
    from litellm.constants import DEFAULT_MAX_LRU_CACHE_SIZE
    from litellm.cost.shared import billed_usage

    discounted: Final = billed_usage._prices_at

    @lru_cache(maxsize=DEFAULT_MAX_LRU_CACHE_SIZE)
    def at_full_price(version, row, provider):
        return billed_usage.RustPrices({key: value for key, value in row.row.items() if key != OFF_PEAK}, provider)

    def prices_at(version, row, provider):
        full: Final = bool(row.row.get(OFF_PEAK)) and not allowed()
        return (at_full_price if full else discounted)(version, row, provider)

    billed_usage._prices_at = prices_at


def off_peak_hours(pricing: Mapping[str, object]) -> tuple[int, ...]:
    """The hours of the week at which LiteLLM takes the lower price, counted in UTC from Monday at midnight."""
    times: Final = {key: pricing[key] for key in ("hours_utc", "windows", "weekday_timezone") if key in pricing}
    return _hours_within(json.dumps(times, sort_keys=True))


@lru_cache(maxsize=256)
def _hours_within(times: str) -> tuple[int, ...]:
    from litellm.cost.shared import billed_usage

    cost: Final = "input_cost_per_token"
    prices: Final = billed_usage.RustPrices({cost: 1.0, OFF_PEAK: {**json.loads(times), cost: 0.0}}, None)
    monday: Final = datetime(2024, 1, 1, tzinfo=UTC)

    def lower(hour: int) -> bool:
        moment: Final = billed_usage.call_context(None, None, None, monday + timedelta(hours=hour))
        return prices.quote(0, moment).input == 0

    return tuple(hour for hour in range(7 * 24) if lower(hour))


def refuse_used_up_teams() -> None:
    """LiteLLM refuses a team only once it spent more than its budget, so one without any money could still start.

    Users and keys are refused when they spent exactly their budget. This makes teams the same.
    """
    from litellm.proxy.auth import auth_checks

    decide: Final = auth_checks._native_budget_decision

    def native_budget_decision(check: Row):
        used_up: Final = check["check"] == "team_max" and check["spend"] == check["max_budget"]
        return decide({**check, "spend": check["spend"] + 1e-9} if used_up else check)

    auth_checks._native_budget_decision = native_budget_decision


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


async def provider_margins() -> Mapping[str, float | Mapping[str, float]]:
    """What earlier versions of Loom added by provider. LiteLLM still does, until it is taken out."""
    from litellm.proxy import proxy_server
    from litellm.proxy.spend_tracking.customer_cost_margin import CUSTOMER_MARGIN_KEY

    config: Final = await proxy_server.proxy_config.get_config()
    saved: Final = (config.get("litellm_settings") or {}).get("cost_margin_config") or {}
    return {name: value for name, value in saved.items() if name != CUSTOMER_MARGIN_KEY}


async def drop_provider_margins() -> None:
    """The surcharge for LiteLLM's customer feature is kept in the same map, and stays as it is."""
    import litellm
    from litellm.proxy import proxy_server
    from litellm.proxy.spend_tracking.customer_cost_margin import CUSTOMER_MARGIN_KEY

    async with proxy_server.DB_RECONCILE_LOCK:
        config: Final = await proxy_server.proxy_config.get_config()
        saved: Final = config.setdefault("litellm_settings", {})
        before: Final = saved.get("cost_margin_config") or {}
        saved["cost_margin_config"] = {name: value for name, value in before.items() if name == CUSTOMER_MARGIN_KEY}
        await proxy_server.proxy_config.save_config(new_config=config)
        litellm.cost_margin_config = saved["cost_margin_config"]


async def call_as(request: Request, method: str, path: str, **kwargs: object) -> httpx.Response:
    """Calls a LiteLLM endpoint in-process with the caller's own credential, so LiteLLM authorizes it."""
    names: Final = ("authorization", "x-litellm-api-key", "x-goog-api-key")
    credential: Final = {name: value for name in names if (value := request.headers.get(name))}
    return await _call(request.app, method, path, credential, **kwargs)


async def _call_as_proxy(app: FastAPI, method: str, path: str, **kwargs: object) -> httpx.Response:
    """For work nobody is signed in for. Never pass on a path or a field that the visitor chose freely."""
    from litellm.proxy.proxy_server import master_key

    return await _call(app, method, path, {"authorization": f"Bearer {master_key}"}, **kwargs)


async def _call(app: FastAPI, method: str, path: str, headers: Mapping[str, str], **kwargs: object) -> httpx.Response:
    transport: Final = httpx.ASGITransport(app=app)
    marked: Final = _inside_loom.set(True)
    try:
        async with httpx.AsyncClient(transport=transport, base_url="http://loom.internal", timeout=60) as client:
            response: Final = await client.request(method, path, headers=headers, **kwargs)
    finally:
        _inside_loom.reset(marked)
    if response.is_error:
        raise HTTPException(response.status_code, _error_detail(response))
    return response


async def create_user(app: FastAPI, user_id: str, email: str) -> None:
    user: Final = {"user_id": user_id, "user_email": email, "user_role": "internal_user", "max_budget": 0}
    await _call_as_proxy(app, "POST", "/user/new", json={**user, "auto_create_key": False})


async def delete_user(app: FastAPI, user_id: str) -> None:
    await _call_as_proxy(app, "POST", "/user/delete", json={"user_ids": [user_id]})


async def deployments(app: FastAPI) -> Sequence[Row]:
    return (await _call_as_proxy(app, "GET", "/v1/model/info")).json()["data"]


async def add_model(app: FastAPI, model: Row) -> None:
    await _call_as_proxy(app, "POST", "/model/new", json=model)


async def update_model(app: FastAPI, model_id: str, change: Row) -> None:
    await _call_as_proxy(app, "PATCH", f"/model/{model_id}/update", json=change)


async def check_model(app: FastAPI, model_id: str) -> str | None:
    """Sends the model a small request. Returns the provider's error, or None when it answered."""
    try:
        result: Final = (await _call_as_proxy(app, "GET", "/health", params={"model_id": model_id})).json()
    except HTTPException as refused:
        # LiteLLM answers 503 when the model failed, with the same body.
        if refused.status_code != 503 or not isinstance(refused.detail, dict):
            raise
        endpoints: Final = refused.detail.get("unhealthy_endpoints") or ({},)
        return str(endpoints[0].get("error") or "The model did not answer")
    return None if result["healthy_count"] else "The model did not answer"


async def rename_user(app: FastAPI, user_id: str, alias: str) -> None:
    await _call_as_proxy(app, "POST", "/user/update", json={"user_id": user_id, "user_alias": alias})


async def daily_activity(app: FastAPI, query: Row) -> Row:
    return (await _call_as_proxy(app, "GET", "/user/daily/activity/aggregated", params=query)).json()


def called_by_loom() -> bool:
    return _inside_loom.get()


async def may_see_sources(scope: Scope) -> bool:
    """Requests LiteLLM turns away count as allowed, so that it answers them in its own way."""
    try:
        return _is_admin(await _authenticated(scope))
    except Exception:
        return True


async def administrator(scope: Scope) -> str | None:
    """Who sent this request, if that is an administrator."""
    try:
        auth: Final = await _authenticated(scope)
    except Exception:
        return None
    return (auth.user_id or "admin") if auth.user_role == LitellmUserRoles.PROXY_ADMIN else None


async def _authenticated(scope: Scope) -> UserAPIKeyAuth:
    async def no_body() -> Message:
        return {"type": "http.request", "body": b"", "more_body": False}

    request: Final = Request(scope, no_body)
    credential: Final = request.headers.get("x-litellm-api-key") or request.headers.get("authorization") or ""
    return await user_api_key_auth(request, api_key=credential)


async def create_key(app: FastAPI, form: Row) -> Row:
    return (await _call_as_proxy(app, "POST", "/key/generate", json=form)).json()


async def delete_keys(app: FastAPI, tokens: Sequence[str]) -> None:
    if tokens:
        await _call_as_proxy(app, "POST", "/key/delete", json={"keys": list(tokens)})


async def create_team(app: FastAPI, team_id: str, form: Row) -> None:
    await _call_as_proxy(app, "POST", "/team/new", json={**form, "team_id": team_id, "max_budget": 0})


async def update_team(app: FastAPI, team_id: str, change: Row) -> None:
    await _call_as_proxy(app, "POST", "/team/update", json={**change, "team_id": team_id})


async def delete_team(app: FastAPI, team_id: str) -> None:
    await _call_as_proxy(app, "POST", "/team/delete", json={"team_ids": [team_id]})


async def update_key(app: FastAPI, token: str, change: Row) -> None:
    await _call_as_proxy(app, "POST", "/key/update", json={"key": token, **change})


async def console_session(request: Request) -> str | None:
    """The stored token of the caller's console session. None for keys that an application holds."""
    from litellm.proxy.utils import hash_token

    credential: Final = request.headers.get("authorization", "").removeprefix("Bearer ").strip()
    rows: Final = await query(
        'SELECT token FROM "LiteLLM_VerificationToken" WHERE token = $1 AND team_id = $2',
        hash_token(credential),
        CONSOLE_TEAM,
    )
    return str(rows[0]["token"]) if rows else None


async def lift_session_cap(token: str) -> None:
    """LiteLLM's own endpoint cannot change a console session, whose team exists only in name."""
    await query('UPDATE "LiteLLM_VerificationToken" SET max_budget = NULL WHERE token = $1 RETURNING token', token)
    await forget_cached(token)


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
