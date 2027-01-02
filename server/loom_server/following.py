"""Reads which models a channel's provider offers, and keeps channels up to date with it when asked to.

A channel that follows its provider gets every model the provider adds later. A model the provider drops is switched off
instead of deleted, and comes back by itself. A model without a price is added switched off, because using it would be
free. What an administrator removed, left out, or switched on again stays that way.
"""

import json
import logging
from collections.abc import Awaitable, Mapping, Sequence
from dataclasses import asdict, dataclass
from typing import Final, Literal
from urllib.parse import urlsplit

import httpx
from fastapi import FastAPI, HTTPException
from pydantic import BaseModel, ValidationError

from loom_server import channels, official, pricing, upstream
from loom_server.upstream import Row

_log: Final = logging.getLogger("loom")
_TIMEOUT: Final = 20
_LONGEST_NAME: Final = 200
_LONGEST_ERROR: Final = 500
_PAGES: Final = 20

# LiteLLM sends these to an address of its own that its public functions do not tell.
_ADDRESSES: Final[Mapping[str, str]] = {
    "minimax": "https://api.minimax.io/v1",
    "openrouter": "https://openrouter.ai/api/v1",
}
# These have no list in OpenAI's form.
_LISTED_BY_LITELLM: Final = frozenset({"anthropic", "bedrock"})
_WITHOUT_LIST: Final = frozenset({"azure", "azure_ai", "vertex_ai"})

Reason = Literal["gone", "unpriced"]

_STATES: Final = """
SELECT channel_id, automatic, checked_at, error, changes::text AS changes, changed_at FROM loom.channel_follow
"""
_START: Final = """
INSERT INTO loom.channel_follow (channel_id, automatic, known) VALUES ($1, true, ($2::text)::jsonb)
ON CONFLICT (channel_id) DO UPDATE SET automatic = true, known = EXCLUDED.known, checked_at = now(), error = ''
RETURNING channel_id
"""
_STOP: Final = "UPDATE loom.channel_follow SET automatic = false, error = '' WHERE channel_id = $1 RETURNING channel_id"
# Claims each channel for one worker. One that failed is tried again sooner.
_CLAIM: Final = """
UPDATE loom.channel_follow SET checked_at = now()
WHERE automatic AND checked_at <= now() - CASE WHEN error = '' THEN interval '6 hours' ELSE interval '1 hour' END
RETURNING channel_id, known::text AS known
"""
_DONE: Final = """
UPDATE loom.channel_follow SET known = ($2::text)::jsonb, error = $3,
    changes = COALESCE(($4::text)::jsonb, changes),
    changed_at = CASE WHEN $4::text IS NULL THEN changed_at ELSE now() END
WHERE channel_id = $1 RETURNING channel_id
"""
_FAILED: Final = "UPDATE loom.channel_follow SET error = $2 WHERE channel_id = $1 RETURNING channel_id"


class _Model(BaseModel):
    id: str


class _List(BaseModel):
    data: tuple[_Model, ...]


class _GeminiModel(BaseModel):
    name: str


class _GeminiList(BaseModel):
    models: tuple[_GeminiModel, ...] = ()
    nextPageToken: str | None = None  # noqa: N815


@dataclass(frozen=True, slots=True)
class Held:
    """A model the channel already has. target is the provider's own name for it."""

    id: str
    name: str
    target: str
    blocked: bool
    paused: str | None
    editable: bool
    priced: bool


@dataclass(frozen=True, slots=True)
class Plan:
    add: tuple[str, ...] = ()
    pause: tuple[Held, ...] = ()
    resume: tuple[Held, ...] = ()
    # Switched on by an administrator although it was paused. Forgetting the reason makes it an ordinary model again.
    settle: tuple[Held, ...] = ()


@dataclass(frozen=True, slots=True)
class Changes:
    """Names as users call them. unpriced is the part of added that is switched off for want of a price."""

    added: tuple[str, ...] = ()
    unpriced: tuple[str, ...] = ()
    paused: tuple[str, ...] = ()
    resumed: tuple[str, ...] = ()


def compare(offered: Sequence[str], known: frozenset[str], held: Sequence[Held]) -> Plan:
    """A model missing from the list is only gone if it was in there before. Some providers never list all they have."""
    now: Final = frozenset(offered)
    present: Final = {model.target for model in held}
    ours: Final = tuple(model for model in held if model.editable)
    return Plan(
        add=tuple(name for name in offered if name not in known and name not in present),
        pause=tuple(m for m in ours if not m.blocked and not m.paused and m.target in known and m.target not in now),
        resume=tuple(
            m for m in ours if m.blocked and m.paused and m.target in now and (m.paused == "gone" or m.priced)
        ),
        settle=tuple(m for m in ours if not m.blocked and m.paused and (m.paused == "unpriced" or m.target in now)),
    )


async def offered(channel_id: str) -> tuple[Row, ...]:
    _, settings = await channels.find(channel_id)
    names: Final = await _ask(settings.provider, await upstream.channel_credential(channel_id))
    priced, _ = await official.prices(settings.provider, names)
    return tuple({"target": name, "priced": name in priced} for name in names)


async def states() -> Mapping[str, Row]:
    return {
        str(row["channel_id"]): {
            **{name: row[name] for name in ("automatic", "checked_at", "error", "changed_at")},
            "changes": upstream.parsed(row["changes"]),
        }
        for row in await upstream.query(_STATES)
    }


async def switch(app: FastAPI, channel_id: str, automatic: bool) -> Row:
    """An empty channel takes all its provider offers. One with models keeps that choice and gets only new ones."""
    _, settings = await channels.find(channel_id)
    if not automatic:
        await upstream.query(_STOP, channel_id)
        return asdict(Changes())
    names: Final = await _ask(settings.provider, await upstream.channel_credential(channel_id))
    known: Final = frozenset(names) if await _held(app, channel_id, settings) else frozenset()
    await upstream.query(_START, channel_id, json.dumps(sorted(known)))
    return asdict(await _apply(app, channel_id, settings, names, known))


async def follow_due(app: FastAPI) -> None:
    for row in await upstream.query(_CLAIM):
        channel_id = str(row["channel_id"])
        try:
            _, settings = await channels.find(channel_id)
            names = await _ask(settings.provider, await upstream.channel_credential(channel_id))
            await _apply(app, channel_id, settings, names, frozenset(upstream.parsed(row["known"])))
        except HTTPException as failed:
            await upstream.query(_FAILED, channel_id, str(failed.detail)[:_LONGEST_ERROR])
        except Exception:
            _log.exception("Loom could not update the models of channel %s", channel_id)
            await upstream.query(_FAILED, channel_id, "Something went wrong in Loom. The server's log has the details.")


async def give_prices(app: FastAPI) -> int:
    """Gives models without a price the official one once there is one, and switches on those that waited for a price.

    A price an administrator set stays, also when it is zero.
    """
    bare: Final = tuple(
        model
        for model in await _editable(app)
        if not (model["priced"] or model["own_price"] or model["priced_as"]) and model["provider"] in official.RELAYS
    )
    matched = 0
    for provider in official.RELAYS:
        targets = {
            str(model["id"]): str(model["target"]).removeprefix(f"{provider}/")
            for model in bare
            if model["provider"] == provider
        }
        _, rows = await official.prices(provider, tuple(targets.values()))
        for model_id in (model_id for model_id, target in targets.items() if target in rows):
            await upstream.update_model(app, model_id, {"model_info": upstream.info_of(rows[targets[model_id]])})
            matched += 1
    for model in await _editable(app):
        if model["blocked"] and model["paused"] == "unpriced" and model["priced"]:
            await upstream.update_model(app, str(model["id"]), paused(None))
    return matched


async def _editable(app: FastAPI) -> tuple[Row, ...]:
    models: Final = map(pricing.configured_model, await upstream.deployments(app))
    return tuple(model for model in models if model["editable"])


def paused(reason: Reason | None) -> Row:
    return {"blocked": reason is not None, "model_info": {upstream.PAUSED: reason or ""}}


async def forget(channel_id: str) -> None:
    await upstream.query("DELETE FROM loom.channel_follow WHERE channel_id = $1 RETURNING channel_id", channel_id)


async def _held(app: FastAPI, channel_id: str, settings: channels.Settings) -> tuple[Held, ...]:
    models: Final = (pricing.configured_model(entry) for entry in await upstream.deployments(app))
    return tuple(
        Held(
            id=str(model["id"]),
            name=str(model["name"]),
            target=str(model["target"]).removeprefix(f"{settings.provider}/"),
            blocked=bool(model["blocked"]),
            paused=model["paused"],
            editable=bool(model["editable"]),
            priced=bool(model["priced"]),
        )
        for model in models
        if model["channel"] == channel_id
    )


async def _apply(
    app: FastAPI, channel_id: str, settings: channels.Settings, names: Sequence[str], known: frozenset[str]
) -> Changes:
    """What could not be changed is left for the next check, which finds it in the same way."""
    plan: Final = compare(names, known, await _held(app, channel_id, settings))
    priced, rows = await official.prices(settings.provider, plan.add)
    own: Final = pricing.own_prices([pricing.configured_model(entry) for entry in await upstream.deployments(app)])
    unpriced: Final = frozenset(plan.add) - priced - frozenset(own)
    problems: Final[dict[str, str]] = {}

    async def attempt(name: str, work: Awaitable[None]) -> bool:
        try:
            await work
        except HTTPException as refused:
            problems[name] = f"{name}: {refused.detail}"
            return False
        return True

    def new(name: str) -> Row:
        model: Final = settings.new_model(channel_id, name, name, rows.get(name), own.get(name))
        # Without a price there is no row of the price table to keep either.
        return {**model, **paused("unpriced")} if name in unpriced else model

    async def mark(models: Sequence[Held], reason: Reason | None) -> tuple[str, ...]:
        change: Final = paused(reason)
        return tuple([m.name for m in models if await attempt(m.name, upstream.update_model(app, m.id, change))])

    added: Final = tuple([name for name in plan.add if await attempt(name, upstream.add_model(app, new(name)))])
    await mark(plan.settle, None)
    changes: Final = Changes(
        added=added,
        unpriced=tuple(name for name in added if name in unpriced),
        paused=await mark(plan.pause, "gone"),
        resumed=await mark(plan.resume, None),
    )
    await upstream.query(
        _DONE,
        channel_id,
        json.dumps(sorted((known | frozenset(names)) - (frozenset(plan.add) - frozenset(added)))),
        next(iter(problems.values()), "")[:_LONGEST_ERROR],
        json.dumps(asdict(changes), ensure_ascii=False) if any(asdict(changes).values()) else None,
    )
    return changes


async def _ask(provider: str, credential: Mapping[str, str]) -> tuple[str, ...]:
    """An empty answer counts as a failure, or a channel would lose all its models over it."""
    if provider in _WITHOUT_LIST:
        raise HTTPException(400, "This provider has no list of models")
    try:
        names: Final = await _names(provider, credential)
    except httpx.HTTPStatusError as refused:
        raise HTTPException(502, f"The provider refused the request: {reason(refused.response)}") from refused
    except (httpx.HTTPError, httpx.InvalidURL) as failed:
        raise HTTPException(502, f"The provider could not be reached: {failed or type(failed).__name__}") from failed
    except ValidationError as unread:
        raise HTTPException(502, "The provider's answer is not a list of models. The address may be wrong") from unread
    except HTTPException:
        raise
    except Exception as failed:
        raise HTTPException(502, str(failed)[:_LONGEST_ERROR]) from failed
    # A star would make LiteLLM take the name as a pattern for any model.
    usable: Final = tuple(dict.fromkeys(name for name in names if 0 < len(name) <= _LONGEST_NAME and "*" not in name))
    if not usable:
        raise HTTPException(502, "The provider's list of models is empty")
    return usable


def reason(response: httpx.Response) -> str:
    """The status and the provider's own words, without the JSON around them."""
    try:
        body: Final = response.json()
    except ValueError:
        return f"{response.status_code} {response.text}"[:_LONGEST_ERROR].strip()
    error: Final = (body.get("error") or body) if isinstance(body, dict) else body
    words: Final = (error.get("message") or error.get("detail") or error) if isinstance(error, dict) else error
    return f"{response.status_code} {words}"[:_LONGEST_ERROR]


async def _names(provider: str, credential: Mapping[str, str]) -> tuple[str, ...]:
    if provider in _LISTED_BY_LITELLM:
        return await upstream.models_by_litellm(provider, credential)
    key: Final = credential.get("api_key")
    async with httpx.AsyncClient(timeout=_TIMEOUT) as client:
        if provider == "gemini":
            return await _gemini_names(client, credential.get("api_base"), key)
        address: Final = upstream.openai_address(provider, credential.get("api_base")) or _ADDRESSES.get(provider)
        if address is None:
            raise HTTPException(400, "This provider has no list of models")
        headers: Final = {"Authorization": f"Bearer {key}"} if key else {}
        response: Final = await client.get(list_url(provider, address), headers=headers)
        return tuple(model.id for model in _List.model_validate_json(response.raise_for_status().content).data)


def list_url(provider: str, address: str) -> str:
    base: Final = address.strip().rstrip("/").removesuffix("/chat/completions")
    if provider == "deepseek":
        # LiteLLM uses the address for beta features, which has no list.
        return f"{base.removesuffix('/beta')}/models"
    # Ollama's own address, or one written without a path.
    return f"{base}/models" if urlsplit(base).path else f"{base}/v1/models"


async def _gemini_names(client: httpx.AsyncClient, address: str | None, key: str | None) -> tuple[str, ...]:
    """LiteLLM reads only the first 50."""
    base: Final = (address or "https://generativelanguage.googleapis.com").rstrip("/").removesuffix("/v1beta")
    names: Final[list[str]] = []
    token = None
    for _ in range(_PAGES):
        response = await client.get(
            f"{base}/v1beta/models",
            params={"pageSize": 1000, **({"pageToken": token} if token else {})},
            headers={"x-goog-api-key": key} if key else {},
        )
        page = _GeminiList.model_validate_json(response.raise_for_status().content)
        names.extend(model.name.removeprefix("models/") for model in page.models)
        token = page.nextPageToken
        if not token:
            break
    return tuple(names)
