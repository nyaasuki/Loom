"""Tags: kinds of models, told apart by name. Each can have a markup on the official price.

Earlier versions of Loom added a markup by provider instead. LiteLLM keeps applying those until they are converted.
"""

import json
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Annotated, Final

from fastapi import FastAPI
from pydantic import BaseModel, ConfigDict, Field, model_validator

from loom_server import pricing, routing, upstream
from loom_server.icons import Icon
from loom_server.routing import Markup, Plan, Tag
from loom_server.upstream import Row

Name = Annotated[str, Field(min_length=1, max_length=60)]

_SAVE: Final = """
WITH wanted AS (
    SELECT * FROM jsonb_to_recordset(($1::text)::jsonb)
        AS x(name text, icon text, keywords jsonb, position int, percentage float8, fixed_amount float8)
), gone AS (
    DELETE FROM loom.group_tag WHERE name NOT IN (SELECT name FROM wanted)
), other AS (
    INSERT INTO loom.setting (key, value) VALUES ('other_markup', ($2::text)::jsonb)
    ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
)
INSERT INTO loom.group_tag (name, icon, keywords, position, percentage, fixed_amount)
SELECT name, icon, ARRAY(SELECT jsonb_array_elements_text(keywords)), position, percentage, COALESCE(fixed_amount, 0)
FROM wanted
ON CONFLICT (name) DO UPDATE
SET icon = EXCLUDED.icon, keywords = EXCLUDED.keywords, position = EXCLUDED.position,
    percentage = EXCLUDED.percentage, fixed_amount = EXCLUDED.fixed_amount
RETURNING name
"""
# Keys keep the order of their groups under the tag's name.
_RENAME: Final = """
UPDATE "LiteLLM_VerificationToken" k
SET metadata = jsonb_set(k.metadata, '{loom_groups,tags}', (
    SELECT jsonb_object_agg(COALESCE(($1::text)::jsonb ->> key, key), value)
    FROM jsonb_each(k.metadata #> '{loom_groups,tags}')
))
WHERE jsonb_typeof(k.metadata #> '{loom_groups,tags}') = 'object'
  AND EXISTS (SELECT 1 FROM jsonb_object_keys(k.metadata #> '{loom_groups,tags}') AS held
              WHERE ($1::text)::jsonb ? held)
RETURNING k.token
"""
_STORED_MODELS: Final = 'SELECT model_id FROM "LiteLLM_ProxyModelTable"'

# A name as each maker gives its models, to find the tag for a provider that has no models yet.
_SAMPLES: Final[Mapping[str, str]] = {
    "anthropic": "claude-",
    "openai": "gpt-",
    "azure": "gpt-",
    "gemini": "gemini-",
    "deepseek": "deepseek-",
    "dashscope": "qwen",
    "zai": "glm-",
    "moonshot": "kimi-",
    "xai": "grok-",
    "volcengine": "doubao-",
    "minimax": "minimax-",
    "xiaomi_mimo": "mimo-",
    "mistral": "mistral-",
    "tencent": "hunyuan-",
}


class TagForm(BaseModel):
    """Covers every model whose name contains a keyword, unless an earlier tag does. Without a markup it follows other.

    was is the name it had before, so that keys keep their order for it.
    """

    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)

    name: Name
    icon: Icon = ""
    keywords: tuple[Name, ...] = Field(min_length=1, max_length=50)
    markup: pricing.Margin | None = None
    was: str | None = Field(default=None, max_length=60)


class TagsForm(BaseModel):
    """All tags, in the order in which they are tried. other is the markup of everything else."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    items: tuple[TagForm, ...] = Field(max_length=200)
    other: pricing.Margin = pricing.Margin()

    @model_validator(mode="after")
    def _distinct(self) -> "TagsForm":
        if len({tag.name.lower() for tag in self.items}) < len(self.items):
            raise ValueError("Two tags have the same name")
        return self


@dataclass(frozen=True, slots=True)
class Converted:
    """Markups by tag that stand in for those by provider, and the models whose price would change."""

    tags: tuple[Tag, ...]
    other: Markup
    changes: tuple[Row, ...]


async def listed(app: FastAPI) -> Row:
    await routing.reread()
    plan: Final = await routing.plan()
    names: Final = sorted({name for held in plan.offers.values() for name in held})
    waiting: Final = await _conversion(app)
    return {
        "items": [
            {
                "name": tag.name,
                "icon": tag.icon,
                "keywords": tag.keywords,
                "markup": _margin(tag.markup) if tag.markup else None,
                "models": [name for name in names if plan.tag_of(name) == tag],
            }
            for tag in plan.tags
        ],
        "other": _margin(plan.other),
        "changes": waiting.changes if waiting else [],
    }


def _margin(markup: Markup) -> Row:
    return {"percentage": round(markup.factor - 1, 10), "fixed_amount": markup.fee}


def _form(markup: Markup) -> pricing.Margin:
    return pricing.Margin(percentage=min(round(markup.factor - 1, 10), pricing.HIGHEST), fixed_amount=markup.fee)


async def save(form: TagsForm) -> None:
    renamed: Final = {tag.was: tag.name for tag in form.items if tag.was and tag.was != tag.name}
    rows: Final = [
        {
            **tag.model_dump(include={"name", "icon"}),
            "keywords": list(dict.fromkeys(tag.keywords)),
            "position": place,
            **(tag.markup.model_dump() if tag.markup else {}),
        }
        for place, tag in enumerate(form.items, start=1)
    ]
    await upstream.query(_SAVE, json.dumps(rows), form.other.model_dump_json())
    if renamed:
        for key in await upstream.query(_RENAME, json.dumps(renamed)):
            await upstream.forget_cached(str(key["token"]))
    await routing.reread()


async def convert(app: FastAPI, only_if_same: bool = False) -> bool:
    """Replaces markups by provider. Takes those out first, so that for a moment users pay less, and never twice."""
    found: Final = await _conversion(app)
    if found is None or (only_if_same and found.changes):
        return False
    await upstream.drop_provider_margins()
    await save(
        TagsForm(
            items=tuple(
                TagForm(
                    name=tag.name,
                    icon=tag.icon,
                    keywords=tag.keywords,
                    markup=_form(tag.markup) if tag.markup else None,
                )
                for tag in found.tags
            ),
            other=_form(found.other),
        )
    )
    return True


async def _conversion(app: FastAPI) -> Converted | None:
    """None when nothing is left to convert, or while LiteLLM has not read all models from the database yet."""
    margins: Final = await upstream.provider_margins()
    if not margins:
        return None
    models: Final = tuple(pricing.configured_model(entry) for entry in await upstream.deployments(app))
    stored: Final = {str(row["model_id"]) for row in await upstream.query(_STORED_MODELS)}
    if stored - {str(model["id"]) for model in models}:
        return None
    return converted(await routing.plan(), margins, models)


def converted(
    plan: Plan, margins: Mapping[str, float | Mapping[str, float]], models: Sequence[Mapping[str, object]]
) -> Converted:
    """A tag takes the highest markup that one of its models has, so that nothing is sold for less than before."""

    def by_provider(provider: str) -> Markup:
        margin: Final = margins.get(provider, margins.get("global", 0.0))
        if isinstance(margin, Mapping):
            return routing.added(margin.get("percentage") or 0, margin.get("fixed_amount") or 0)
        return routing.added(margin, 0)

    def both(provider: str, markup: Markup) -> Markup:
        first: Final = by_provider(provider)
        return Markup(round(first.factor * markup.factor, 10), first.fee * markup.factor + markup.fee)

    makers: Final = {
        kind: provider
        for provider, name in reversed(_SAMPLES.items())
        if provider in margins and (kind := plan.kind_of(name)) != routing.OTHER
    }

    def taken(kind: str, markup: Markup) -> Markup:
        sold: Final = {str(model["provider"]) for model in models if plan.kind_of(str(model["name"])) == kind}
        providers: Final = sold or {makers.get(kind, "global")}
        found: Final = [both(provider, markup) for provider in providers]
        return Markup(max(item.factor for item in found), max(item.fee for item in found))

    other: Final = taken(routing.OTHER, plan.other)
    markups: Final = {tag.name: taken(tag.name, tag.markup or plan.other) for tag in plan.tags}
    billed: Final = dict.fromkeys(
        (name, both(str(model["provider"]), plan.markup(name)), markups.get(plan.kind_of(name), other))
        for model in models
        for name in (str(model["name"]),)
    )
    return Converted(
        tags=tuple(
            Tag(tag.name, tag.keywords, tag.icon, None if markups[tag.name] == other else markups[tag.name])
            for tag in plan.tags
        ),
        other=other,
        changes=tuple(
            {"model": name, "before": _margin(before), "after": _margin(after)}
            for name, before, after in billed
            if before != after
        ),
    )
