import json
from typing import Annotated, Final, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from loom_server import upstream

Registration = Literal["closed", "code", "open"]
WebhookFormat = Literal["json", "feishu", "dingtalk", "wecom", "slack"]
Email = Annotated[str, StringConstraints(strip_whitespace=True, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")]
Url = Annotated[str, StringConstraints(strip_whitespace=True, max_length=2000, pattern=r"^(https?://\S+)?$")]


class LoomSettings(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    low_balance_threshold: float = Field(default=1.0, ge=0, le=1_000_000)
    registration: Registration = "closed"
    price_sync_started: bool = False
    # Where users open the console, for links in mail and the way back from a payment.
    site_url: Url = ""
    verify_email: bool = False
    notify_users: bool = True
    notify_emails: tuple[Email, ...] = Field(default=(), max_length=20)
    webhook_url: Url = ""
    webhook_format: WebhookFormat = "json"
    # Markdown shown on the page that explains how to connect, after the parts every gateway has.
    guide: str = Field(default="", max_length=50_000)
    # Zero turns scheduled tests of all models off.
    model_check_hours: int = Field(default=0, ge=0, le=720)
    # Passes on what a provider takes off at certain hours. Many relays do not, so it has to be turned on.
    off_peak_prices: bool = False


async def read_settings() -> LoomSettings:
    rows: Final = await upstream.query("SELECT key, value::text AS value FROM loom.setting")
    stored: Final = {str(row["key"]): json.loads(str(row["value"])) for row in rows}
    return LoomSettings.model_validate({k: v for k, v in stored.items() if k in LoomSettings.model_fields})


async def write_setting(key: str, value: object) -> None:
    await upstream.query(
        "INSERT INTO loom.setting (key, value) VALUES ($1, ($2::text)::jsonb) "
        "ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now() RETURNING key",
        key,
        json.dumps(value),
    )
