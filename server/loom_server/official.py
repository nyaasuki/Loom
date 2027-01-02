"""Finds the official price of a model that is sold through a relay.

LiteLLM looks prices up by provider, and to it a relay that speaks OpenAI's language is OpenAI, which has no Claude. The
official price is what the maker of the model charges. Other hosts of the same model charge what they like, so a name is
only matched with a row of its maker, and only when the two agree completely.
"""

import re
from collections.abc import Mapping, Sequence
from typing import Final

from loom_server import pricing, upstream

# Providers that pass on models of many makers.
RELAYS: Final = frozenset({"openai", "openrouter", "litellm_proxy"})

# How each maker's models are called, by LiteLLM's name for the maker.
_FAMILIES: Final[Mapping[str, str]] = {
    "anthropic": r"claude-",
    "openai": r"gpt-|chatgpt-|codex-|o\d|text-embedding-",
    "gemini": r"gemini-|gemma-",
    "deepseek": r"deepseek-",
    "xai": r"grok-",
    "mistral": r"(mistral|ministral|magistral|codestral|devstral|pixtral|voxtral)-",
    "moonshot": r"kimi-|moonshot-",
    "zai": r"glm-",
    "dashscope": r"qwen|qwq-|qvq-",
    "minimax": r"minimax-",
    "xiaomi_mimo": r"mimo-",
    "volcengine": r"doubao-",
    "tencent": r"hunyuan-|hy\d",
}
# What relays put in front of a name, where it is not LiteLLM's name for the maker.
_ALSO: Final[Mapping[str, str]] = {
    "google": "gemini",
    "deepseek-ai": "deepseek",
    "x-ai": "xai",
    "mistralai": "mistral",
    "moonshotai": "moonshot",
    "z-ai": "zai",
    "zhipu": "zai",
    "qwen": "dashscope",
    "alibaba": "dashscope",
    "xiaomi": "xiaomi_mimo",
}


async def prices(provider: str, targets: Sequence[str]) -> tuple[frozenset[str], Mapping[str, str]]:
    """Which targets have a price, and the row of the price table for those that need one named."""
    priced: Final = await _with_price(provider, targets, {})
    if provider not in RELAYS:
        return priced, {}
    found: Final = match([target for target in targets if target not in priced], upstream.price_table())
    usable: Final = await _with_price(provider, tuple(found), found)
    return priced | usable, {target: row for target, row in found.items() if target in usable}


async def _with_price(provider: str, targets: Sequence[str], bases: Mapping[str, str]) -> frozenset[str]:
    known: Final = await upstream.info_before_adding(provider, targets, bases)
    return frozenset(target for target, info in known.items() if any(pricing.listed_prices(info).values()))


def match(targets: Sequence[str], table: Mapping[str, Mapping[str, object]]) -> Mapping[str, str]:
    rows: Final[dict[tuple[str, str], str]] = {}
    for key, row in table.items():
        maker = str(row.get("litellm_provider"))
        name = key.removeprefix(f"{maker}/")
        # Some models are in the table twice. The row with the maker in front is the one LiteLLM uses for the maker.
        if maker in _FAMILIES and (name != key or (maker, name.lower()) not in rows):
            rows[maker, name.lower()] = key
    return {target: row for target in targets if (row := _row(target, rows)) is not None}


def _row(target: str, rows: Mapping[tuple[str, str], str]) -> str | None:
    vendor, _, name = target.lower().rpartition("/")
    maker: Final = next((maker for maker, family in _FAMILIES.items() if re.match(family, name)), None)
    if maker is None or (vendor and _ALSO.get(vendor, vendor) != maker):
        return None
    if maker != "anthropic":
        return rows.get((maker, name))
    # Claude 4.5 is written with a dot by some. Thinking is a setting, which some relays offer as a model of its own.
    plain: Final = name.replace(".", "-")
    return rows.get((maker, plain)) or rows.get((maker, plain.removesuffix("-thinking")))
