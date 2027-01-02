"""Keeps a history of model prices. LiteLLM downloads the price table, and this records what each download changed."""

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Final

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from loom_server import upstream
from loom_server.routing import Plan
from loom_server.upstream import CostMap, Row

_FIELDS: Final = {
    "input": "input_cost_per_token",
    "output": "output_cost_per_token",
    "cache_read": "cache_read_input_token_cost",
    "cache_write": "cache_creation_input_token_cost",
}

_LAST_SYNC: Final = """
SELECT source_revision, map_loaded_at, model_count, recorded_at FROM loom.price_sync
"""

# $1 prices, $2 revision, $3 when this worker downloaded them.
# Only the newest download is recorded, so a worker still on an older table cannot write old prices back.
_RECORD: Final = """
WITH claim AS (
    INSERT INTO loom.price_sync (source_revision, map_loaded_at, model_count)
    VALUES ($2, ($3::text)::timestamptz, jsonb_array_length(($1::text)::jsonb))
    ON CONFLICT (singleton) DO UPDATE
    SET source_revision = EXCLUDED.source_revision, map_loaded_at = EXCLUDED.map_loaded_at,
        model_count = EXCLUDED.model_count, recorded_at = now()
    WHERE loom.price_sync.map_loaded_at < EXCLUDED.map_loaded_at
    RETURNING true AS won
), incoming AS (
    SELECT x.* FROM claim, jsonb_to_recordset(($1::text)::jsonb)
        AS x(model text, provider text, input float8, output float8, cache_read float8, cache_write float8)
), changed AS (
    INSERT INTO loom.price_change (
        model, provider, old_input, new_input, old_output, new_output,
        old_cache_read, new_cache_read, old_cache_write, new_cache_write, source_revision
    )
    SELECT i.model, i.provider, p.input, i.input, p.output, i.output,
           p.cache_read, i.cache_read, p.cache_write, i.cache_write, $2
    FROM incoming i JOIN loom.model_price p USING (model)
    WHERE (p.input, p.output, p.cache_read, p.cache_write)
          IS DISTINCT FROM (i.input, i.output, i.cache_read, i.cache_write)
    RETURNING model
), stored AS (
    INSERT INTO loom.model_price (model, provider, input, output, cache_read, cache_write)
    SELECT model, provider, input, output, cache_read, cache_write FROM incoming
    ON CONFLICT (model) DO UPDATE
    SET provider = EXCLUDED.provider, input = EXCLUDED.input, output = EXCLUDED.output,
        cache_read = EXCLUDED.cache_read, cache_write = EXCLUDED.cache_write, updated_at = now()
    WHERE (loom.model_price.input, loom.model_price.output, loom.model_price.cache_read, loom.model_price.cache_write)
          IS DISTINCT FROM (EXCLUDED.input, EXCLUDED.output, EXCLUDED.cache_read, EXCLUDED.cache_write)
    RETURNING model
)
SELECT (SELECT count(*) FROM changed)::int AS changed, (SELECT count(*) FROM stored)::int AS stored
"""


def price_rows(models: Mapping[str, Mapping[str, object]]) -> tuple[dict[str, object], ...]:
    return tuple(
        {
            "model": name,
            "provider": str(entry.get("litellm_provider") or ""),
            **{column: _number(entry.get(field)) for column, field in _FIELDS.items()},
        }
        for name, entry in models.items()
        if name != "sample_spec"
    )


def _number(value: object) -> float | None:
    return float(value) if isinstance(value, int | float) and not isinstance(value, bool) else None


async def record_prices() -> int:
    """Stores the price table this worker serves when it is newer than the recorded one. Returns the change count."""
    current: Final = upstream.cost_map()
    if current is None or not _worth_recording(current, await last_sync()):
        return 0
    rows: Final = await upstream.query(
        _RECORD, json.dumps(price_rows(current.models)), current.revision, current.loaded_at.isoformat()
    )
    return int(rows[0]["changed"])


def _worth_recording(current: CostMap, last: Row | None) -> bool:
    """The bundled table is only a starting point. After that, a worker that failed to download must not count."""
    return last is None or (current.source == "remote" and last["source_revision"] != current.revision)


async def last_sync() -> Row | None:
    rows: Final = await upstream.query(_LAST_SYNC)
    return rows[0] if rows else None


async def price_changes(models: tuple[str, ...] | None, page: int, page_size: int) -> Row:
    rows: Final = await upstream.query(
        "SELECT *, id::int8 AS id, count(*) OVER ()::int AS total FROM loom.price_change "
        "WHERE $1::text IS NULL OR model IN (SELECT jsonb_array_elements_text(($1::text)::jsonb)) "
        "ORDER BY price_change.id DESC LIMIT $2::int OFFSET $3::int",
        None if models is None else json.dumps(models),
        page_size,
        (page - 1) * page_size,
    )
    return {"total": rows[0]["total"] if rows else 0, "items": rows}


@dataclass(frozen=True, slots=True)
class Markup:
    """A request that costs LiteLLM's price is billed at price * factor + fee."""

    factor: float
    fee: float

    def price(self, cost: float | None) -> float | None:
        return None if cost is None else cost * self.factor


class Margin(BaseModel):
    """What is added to the official price. A percentage below zero lowers it, and -1 makes it free."""

    model_config = ConfigDict(frozen=True, extra="forbid", allow_inf_nan=False)

    percentage: float = Field(default=0, ge=-1, le=10)
    fixed_amount: float = Field(default=0, ge=0)


async def save_margins(margins: Mapping[str, Margin]) -> None:
    unknown: Final = sorted(name for name in margins if not upstream.takes_margin(name))
    if unknown:
        raise HTTPException(400, f"These providers do not exist: {', '.join(unknown)}")
    await upstream.save_margins(
        {name: margin.model_dump() if margin.fixed_amount else margin.percentage for name, margin in margins.items()}
    )


def markup_for(provider: str | None) -> Markup:
    fee: Final = upstream.adjusted_cost(0.0, provider)
    return Markup(factor=round(upstream.adjusted_cost(1.0, provider) - fee, 10), fee=fee)


def offered_models(
    models: Sequence[Mapping[str, object]], configured: Sequence[Mapping[str, object]], plan: Plan, user_id: str
) -> tuple[dict[str, object], ...]:
    """What each group charges. Group null stands for models outside any channel, which have no ratio."""
    usable: Final = tuple(group for group in plan.groups.values() if plan.open_to(group, (user_id,)))
    open_channels: Final = {channel for channel, settings in plan.channels.items() if settings.enabled}

    def offers(name: object) -> tuple[dict[str, object], ...]:
        serving: Final = tuple(entry for entry in configured if entry["name"] == name and not entry["blocked"])
        outside: Final = tuple(entry for entry in serving if entry["channel"] not in plan.channels)
        grouped: Final = (
            (group, tuple(entry for entry in serving if entry["channel"] in group.channels & open_channels))
            for group in usable
        )
        return (
            *(_offer(group.id, group.ratio, group.automatic, entries) for group, entries in grouped if entries),
            *((_offer(None, 1.0, True, outside),) if outside else ()),
        )

    return tuple(
        {
            "name": model["model_group"],
            "mode": model.get("mode"),
            "max_input_tokens": model.get("max_input_tokens"),
            "offers": found,
        }
        for model in models
        if (found := offers(model["model_group"]))
    )


def _offer(
    group_id: str | None, ratio: float, automatic: bool, entries: Sequence[Mapping[str, object]]
) -> dict[str, object]:
    """Several channels can serve one name. The highest price is shown, so a request never costs more than that."""
    marked: Final = tuple((Markup(**entry["markup"]), entry) for entry in entries)

    def highest(column: str) -> float | None:
        prices: Final = (markup.price(entry[column]) for markup, entry in marked)
        return max((price * ratio for price in prices if price is not None), default=None)

    return {
        "group": group_id,
        "automatic": automatic,
        "input": highest("input"),
        "output": highest("output"),
        "fee": max(markup.fee for markup, _ in marked) * ratio,
    }


def listed_prices(info: Mapping[str, object]) -> dict[str, float | None]:
    """A model whose price rises with the length of a request is shown at its highest, as with several channels."""
    tiers: Final = tuple(tier for tier in info.get("tiered_pricing") or () if isinstance(tier, Mapping))

    def price(field: str) -> float | None:
        flat: Final = _number(info.get(field))
        steps: Final = (_number(tier.get(field)) for tier in tiers)
        return flat if flat is not None else max((step for step in steps if step is not None), default=None)

    return {column: price(field) for column, field in _FIELDS.items()}


def configured_model(entry: Mapping[str, object]) -> dict[str, object]:
    params: Final = entry.get("litellm_params") or {}
    info: Final = entry.get("model_info") or {}
    prices: Final = listed_prices(info)
    provider: Final = upstream.billing_provider(params)
    markup: Final = markup_for(provider)
    return {
        "id": info.get("id"),
        "name": entry.get("model_name"),
        "target": params.get("model"),
        "provider": provider,
        "markup": {"factor": markup.factor, "fee": markup.fee},
        "price_key": info.get("key"),
        # A model that stands for itself is how the console undoes a match, because LiteLLM cannot clear this field.
        "priced_as": base if (base := info.get("base_model")) != params.get("model") else None,
        "editable": info.get("db_model") is True,
        "mode": info.get("mode"),
        "max_input_tokens": info.get("max_input_tokens"),
        "blocked": info.get("blocked") is True,
        "paused": info.get(upstream.PAUSED) or None,
        "channel": params.get("litellm_credential_name"),
        "api_base": params.get("api_base"),
        "own_price": bool(info.get("pricing_overrides")),
        "priced": any(prices.values()),
        "tiered": info.get("input_cost_per_token") is None and bool(info.get("tiered_pricing")),
        **prices,
    }
