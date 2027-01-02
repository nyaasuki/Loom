"""Channels: one provider account with a name, an icon and routing rules, shared by the models added to it.

A channel is a LiteLLM credential, and its settings live in that credential's info. Which channel goes first is up to
each group, and routing skips disabled ones. LiteLLM reads the rules from each model, so saving a channel copies them to
its models.
"""

import json
import uuid
from collections.abc import Mapping, Sequence
from typing import Annotated, Final

from fastapi import HTTPException, Path, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from loom_server import groups, official, pricing, routing, upstream
from loom_server.icons import Icon
from loom_server.upstream import Row, call_as

_INFO: Final = "loom_channel"

ChannelId = Annotated[str, Path(pattern=r"^loom-[0-9a-f]{12}$")]

_CHANNELS: Final = """
SELECT credential_name AS id, display_name AS name, credential_info::text AS info
FROM "LiteLLM_CredentialsTable" WHERE credential_info ? 'loom_channel' ORDER BY created_at, credential_name
"""


class Rules(BaseModel):
    """Weight shares requests among channels whose turn comes at the same time."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    weight: int = Field(default=1, ge=1, le=1000)
    rpm: int | None = Field(default=None, ge=1, le=1_000_000_000)
    tpm: int | None = Field(default=None, ge=1, le=1_000_000_000)
    timeout: float | None = Field(default=None, gt=0, le=86_400)
    cooldown: float | None = Field(default=None, ge=0, le=86_400)

    def as_patch(self) -> dict[str, object]:
        """LiteLLM ignores a null for these, so an emptied rule has to be removed by name."""
        params: Final = {
            "weight": self.weight,
            "rpm": self.rpm,
            "tpm": self.tpm,
            "timeout": self.timeout,
            "cooldown_time": self.cooldown,
        }
        return {
            "litellm_params": {name: value for name, value in params.items() if value is not None},
            "litellm_params_to_remove": [name for name, value in params.items() if value is None],
        }


class Settings(BaseModel):
    model_config = ConfigDict(frozen=True, extra="ignore")

    provider: str
    icon: str = ""
    enabled: bool = True
    rules: Rules = Rules()

    def new_model(self, channel_id: str, name: str, target: str, priced_as: str | None, price: Row | None) -> Row:
        """priced_as is the row of the price table to bill by, where LiteLLM would not find it.

        price is what an administrator set for this name.
        """
        params: Final = {
            "model": f"{self.provider}/{target}",
            "litellm_credential_name": channel_id,
            **self.rules.as_patch()["litellm_params"],
            **(price or {}),
        }
        return {"model_name": name, "litellm_params": params, "model_info": upstream.info_of(priced_as)}


class ChannelForm(BaseModel):
    """LiteLLM refuses any request with a field named api_base, so the address and key have names of their own."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    name: str = Field(min_length=1, max_length=60)
    icon: Icon = ""
    key: str | None = Field(default=None, min_length=1, max_length=10_000)
    address: str | None = Field(default=None, min_length=1, max_length=2_000, pattern=r"^https?://")
    rules: Rules = Rules()


class NewChannel(ChannelForm):
    provider: str = Field(min_length=1, max_length=60)

    @model_validator(mode="after")
    def _reachable(self) -> "NewChannel":
        if self.key is None and self.address is None:
            raise ValueError("Set key or address")
        return self

    @field_validator("provider")
    @classmethod
    def _known(cls, provider: str) -> str:
        if provider not in upstream.providers():
            raise ValueError(f"LiteLLM has no provider named {provider}")
        return provider


class ChannelSwitch(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    enabled: bool


class ChannelModel(BaseModel):
    """name is what users call, target is the provider's own name for it."""

    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)

    name: str = Field(min_length=1, max_length=200)
    target: str = Field(min_length=1, max_length=200)


class ChannelModels(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    models: tuple[ChannelModel, ...] = Field(min_length=1, max_length=200)


async def _stored() -> Mapping[str, tuple[str, Settings]]:
    rows: Final = await upstream.query(_CHANNELS)
    return {
        str(row["id"]): (str(row["name"]), Settings.model_validate(json.loads(str(row["info"]))[_INFO])) for row in rows
    }


async def names() -> Mapping[str, str]:
    return {channel_id: name for channel_id, (name, _) in (await _stored()).items()}


async def find(channel_id: str) -> tuple[str, Settings]:
    found: Final = (await _stored()).get(channel_id)
    if found is None:
        raise HTTPException(404, "This channel does not exist")
    return found


async def listed(request: Request, models: Sequence[Row], follows: Mapping[str, Row]) -> tuple[Row, ...]:
    credentials: Final = (await call_as(request, "GET", "/credentials")).json()["credentials"]
    values: Final = {item["credential_name"]: item["credential_values"] for item in credentials}
    return tuple(
        {
            "id": channel_id,
            "name": name,
            **settings.model_dump(),
            "address": values.get(channel_id, {}).get("api_base"),
            "key_hint": values.get(channel_id, {}).get("api_key"),
            "follow": follows.get(channel_id),
            "models": [model for model in models if model["channel"] == channel_id],
        }
        for channel_id, (name, settings) in (await _stored()).items()
    )


async def create(request: Request, form: NewChannel) -> Row:
    channel_id: Final = f"loom-{uuid.uuid4().hex[:12]}"
    settings: Final = Settings(provider=form.provider, icon=form.icon, rules=form.rules)
    values: Final = {"api_key": form.key, "api_base": form.address}
    await call_as(
        request,
        "POST",
        "/credentials",
        json={
            "credential_name": channel_id,
            "display_name": form.name,
            "credential_info": {_INFO: settings.model_dump()},
            "credential_values": {name: value for name, value in values.items() if value is not None},
        },
    )
    await routing.reread()
    return {"id": channel_id}


async def update(request: Request, channel_id: str, form: ChannelForm, models: Sequence[Row]) -> None:
    """Without a key the stored one stays. Saving again repairs models that an earlier failure left behind."""
    _, before = await find(channel_id)
    settings: Final = before.model_copy(update={"icon": form.icon, "rules": form.rules})
    values: Final = {"api_key": form.key, "api_base": form.address}
    await call_as(
        request,
        "PATCH",
        f"/credentials/{channel_id}",
        json={
            "display_name": form.name,
            "credential_info": {_INFO: settings.model_dump()},
            "credential_values": {name: value for name, value in values.items() if value is not None},
            "credential_values_to_delete": [] if form.address else ["api_base"],
        },
    )
    await routing.reread()
    for model in _editable(channel_id, models):
        await _patch_model(request, model, settings.rules.as_patch())


async def switch(request: Request, channel_id: str, enabled: bool) -> None:
    name, before = await find(channel_id)
    settings: Final = before.model_copy(update={"enabled": enabled})
    await call_as(
        request,
        "PATCH",
        f"/credentials/{channel_id}",
        json={"display_name": name, "credential_info": {_INFO: settings.model_dump()}},
    )
    await routing.reread()


async def delete(request: Request, channel_id: str, models: Sequence[Row]) -> None:
    await find(channel_id)
    for model in _editable(channel_id, models):
        await call_as(request, "POST", "/model/delete", json={"id": model["id"]})
    await call_as(request, "DELETE", f"/credentials/{channel_id}")
    await groups.forget_channel(channel_id)


async def add_models(request: Request, channel_id: str, wanted: ChannelModels, models: Sequence[Row]) -> int:
    """Skips what the channel already has, so a request that stopped halfway can be sent again."""
    _, settings = await find(channel_id)
    present: Final = {(model["name"], model["target"]) for model in models if model["channel"] == channel_id}
    added: Final = dict.fromkeys(
        (item.name, item.target)
        for item in wanted.models
        if (item.name, f"{settings.provider}/{item.target}") not in present
    )
    _, rows = await official.prices(settings.provider, tuple(target for _, target in added))
    own: Final = pricing.own_prices(models)
    for name, target in added:
        model = settings.new_model(channel_id, name, target, rows.get(target), own.get(name))
        await call_as(request, "POST", "/model/new", json=model)
    await routing.reread()
    return len(added)


async def move_model(request: Request, model: Row, channel_id: str) -> None:
    """Hands a model over to a channel. Its own key and address go, because they would win over the channel's."""
    _, settings = await find(channel_id)
    if model["provider"] != settings.provider:
        raise HTTPException(400, f"The channel is for {settings.provider}, and this model is for {model['provider']}")
    patch: Final = settings.rules.as_patch()
    await _patch_model(
        request,
        model,
        {
            "litellm_params": {**patch["litellm_params"], "litellm_credential_name": channel_id},
            "litellm_params_to_remove": [*patch["litellm_params_to_remove"], "api_key", "api_base", "order"],
        },
    )


async def check_exist(channel_ids: Sequence[str]) -> None:
    unknown: Final = set(channel_ids) - set(await _stored())
    if unknown:
        raise HTTPException(400, f"These channels do not exist: {', '.join(sorted(unknown))}")


def _editable(channel_id: str, models: Sequence[Row]) -> tuple[Row, ...]:
    return tuple(model for model in models if model["channel"] == channel_id and model["editable"])


async def _patch_model(request: Request, model: Row, change: Row) -> None:
    await call_as(request, "PATCH", f"/model/{model['id']}/update", json=change)
