"""Top-ups paid through Stripe Checkout. Hidden until an administrator enters a key.

Stripe itself is asked about every payment before it is credited. Its webhook, the page users come back to and a
background job only say when to ask, so a missed or forged message can neither lose nor invent money.
"""

import hashlib
import hmac
import json
import logging
import os
import time
import uuid
from collections.abc import Mapping
from dataclasses import dataclass, field
from decimal import ROUND_HALF_UP, Decimal
from typing import Annotated, Final, Literal

import httpx
from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field, model_validator

from loom_server import mail, settings, upstream
from loom_server.balance import ENTRY
from loom_server.upstream import Row

_log: Final = logging.getLogger("loom")
_API: Final = os.getenv("LOOM_STRIPE_URL", "https://api.stripe.com")
_VERSION: Final = "2026-12-16.endive"
_TOLERANCE: Final = 300
_OPEN_MINUTES: Final = 60
_WITHOUT_CENTS: Final = frozenset({"jpy"})

Currency = Literal["usd", "eur", "gbp", "cny", "hkd", "jpy", "sgd", "aud", "cad"]
Status = Literal["open", "processing", "paid", "failed", "expired"]
Dollars = Annotated[Decimal, Field(gt=0, le=1_000_000, decimal_places=2)]

_SAVE: Final = """
INSERT INTO loom.stripe_account (secret_key, key_hint, webhook_secret, currency, rate, minimum, maximum, presets)
VALUES ($1, $2, $3, $4, ($5::text)::numeric, ($6::text)::numeric, ($7::text)::numeric, ($8::text)::jsonb)
ON CONFLICT (singleton) DO UPDATE
SET secret_key = EXCLUDED.secret_key, key_hint = EXCLUDED.key_hint, webhook_secret = EXCLUDED.webhook_secret,
    currency = EXCLUDED.currency, rate = EXCLUDED.rate, minimum = EXCLUDED.minimum, maximum = EXCLUDED.maximum,
    presets = EXCLUDED.presets, updated_at = now()
RETURNING currency
"""

# Money for a user who is no longer limited is recorded without bringing the limit back.
# $1 payment
_CREDIT: Final = f"""
WITH settled AS (
    UPDATE loom.payment SET status = 'paid', checked_at = now(),
        credited_at = CASE WHEN EXISTS (SELECT 1 FROM "LiteLLM_UserTable" u WHERE u.user_id = payment.user_id)
                           THEN now() END
    WHERE id = $1 AND status <> 'paid' RETURNING id, user_id, credit
), updated AS (
    UPDATE "LiteLLM_UserTable" u
    SET max_budget = u.max_budget + settled.credit::float8, budget_duration = NULL, budget_reset_at = NULL,
        updated_at = now()
    FROM settled WHERE u.user_id = settled.user_id
    RETURNING u.user_id, u.max_budget - u.spend AS balance
)
INSERT INTO loom.balance_entry (user_id, kind, amount, balance_after, note, operator_id, idempotency_key)
SELECT updated.user_id, 'payment', settled.credit, updated.balance::numeric, '在线充值', updated.user_id,
       'payment:' || settled.id
FROM updated, settled
RETURNING {ENTRY}
"""

_ROW: Final = """
p.id, p.user_id, p.credit::float8 AS credit, p.charged::int8 AS charged, p.currency, p.status, p.created_at,
p.credited_at
"""
_LIST: Final = f"""
SELECT {_ROW}, u.user_email, u.user_alias, count(*) OVER ()::int AS total
FROM loom.payment p LEFT JOIN "LiteLLM_UserTable" u ON u.user_id = p.user_id
WHERE ($1::text IS NULL OR p.user_id = $1) AND ($2::text IS NULL OR p.status = $2)
ORDER BY p.created_at DESC, p.id LIMIT $3::int OFFSET $4::int
"""

# Asks less often about older payments. Bank transfers can take days.
_UNSETTLED: Final = """
UPDATE loom.payment SET checked_at = now() WHERE id IN (
    SELECT id FROM loom.payment
    WHERE status IN ('open', 'processing') AND session_id IS NOT NULL AND created_at > now() - interval '30 days'
      AND checked_at < now() - LEAST(GREATEST((now() - created_at) / 10, interval '1 minute'), interval '6 hours')
    ORDER BY checked_at LIMIT 20 FOR UPDATE SKIP LOCKED
) RETURNING id
"""


class AccountForm(BaseModel):
    """Null keeps a stored key. An empty webhook_secret removes it."""

    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)

    secret_key: str | None = Field(default=None, pattern=r"^(sk|rk)_(test|live)_\w+$", max_length=500, repr=False)
    webhook_secret: str | None = Field(default=None, pattern=r"^(whsec_\S+)?$", max_length=500, repr=False)
    currency: Currency = "usd"
    rate: Annotated[Decimal, Field(gt=0, le=100_000, decimal_places=8)] = Decimal(1)
    minimum: Dollars = Decimal(5)
    maximum: Dollars = Decimal(1000)
    presets: tuple[Dollars, ...] = Field(default=(Decimal(10), Decimal(50), Decimal(100)), max_length=8)

    @model_validator(mode="after")
    def _in_range(self) -> "AccountForm":
        if not all(self.minimum <= amount <= self.maximum for amount in (self.maximum, *self.presets)):
            raise ValueError("Keep minimum, presets and maximum in order")
        return self


class TopUp(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    amount: Dollars


@dataclass(frozen=True, slots=True)
class Account:
    secret_key: str = field(repr=False)
    key_hint: str
    webhook_secret: str = field(repr=False)
    currency: Currency
    rate: Decimal
    minimum: Decimal
    maximum: Decimal
    presets: tuple[Decimal, ...]


async def _account() -> Account | None:
    rows: Final = await upstream.query(
        "SELECT secret_key, key_hint, webhook_secret, currency, rate::text AS rate, minimum::text AS minimum, "
        "maximum::text AS maximum, presets::text AS presets FROM loom.stripe_account"
    )
    if not rows:
        return None
    row: Final = rows[0]
    return Account(
        secret_key=str(row["secret_key"]),
        key_hint=str(row["key_hint"]),
        webhook_secret=str(row["webhook_secret"]),
        currency=row["currency"],
        rate=Decimal(str(row["rate"])),
        minimum=Decimal(str(row["minimum"])),
        maximum=Decimal(str(row["maximum"])),
        presets=tuple(map(Decimal, json.loads(str(row["presets"])))),
    )


async def save(form: AccountForm) -> None:
    before: Final = await _account()
    if form.secret_key is None and before is None:
        raise HTTPException(422, "Enter the secret key")
    secret_key: Final = upstream.encrypted(form.secret_key) if form.secret_key else before.secret_key
    hint: Final = f"{form.secret_key[:8]}…{form.secret_key[-4:]}" if form.secret_key else before.key_hint
    if form.webhook_secret is None:
        webhook_secret = before.webhook_secret if before else ""
    else:
        webhook_secret = upstream.encrypted(form.webhook_secret) if form.webhook_secret else ""
    await upstream.query(
        _SAVE,
        secret_key,
        hint,
        webhook_secret,
        form.currency,
        f"{form.rate:f}",
        f"{form.minimum:f}",
        f"{form.maximum:f}",
        json.dumps([f"{amount:f}" for amount in form.presets]),
    )


async def forget() -> None:
    """Payments already made can no longer be looked up, so open ones must be settled by hand."""
    await upstream.query("DELETE FROM loom.stripe_account RETURNING currency")


def _terms(account: Account) -> Row:
    return {
        "currency": account.currency,
        "rate": float(account.rate),
        "minimum": float(account.minimum),
        "maximum": float(account.maximum),
        "presets": [float(amount) for amount in account.presets],
    }


async def shown() -> Row:
    account: Final = await _account()
    site: Final = (await settings.read_settings()).site_url
    webhook_url: Final = await mail.link("api/payments/stripe") if site else None
    if account is None:
        return {"configured": False, "enabled": False, "webhook_url": webhook_url}
    return {
        "configured": True,
        "enabled": bool(site),
        "key_hint": account.key_hint,
        "has_webhook_secret": bool(account.webhook_secret),
        "webhook_url": webhook_url,
        **_terms(account),
    }


async def offered() -> Row | None:
    """What users need to know to pay. None hides top-ups."""
    account: Final = await _account()
    return _terms(account) if account and (await settings.read_settings()).site_url else None


def smallest_unit(dollars: Decimal, rate: Decimal, currency: str) -> int:
    factor: Final = 1 if currency in _WITHOUT_CENTS else 100
    return int((dollars * rate * factor).quantize(Decimal(1), rounding=ROUND_HALF_UP))


async def start(user: Row, wanted: TopUp) -> Row:
    account: Final = await _account()
    if account is None or await offered() is None:
        raise HTTPException(409, "Online payment is not set up")
    if not account.minimum <= wanted.amount <= account.maximum:
        raise HTTPException(422, f"Choose between {account.minimum:f} and {account.maximum:f} dollars")
    user_id: Final = str(user["user_id"])
    if not await upstream.query(
        'SELECT 1 AS found FROM "LiteLLM_UserTable" WHERE user_id = $1 AND max_budget IS NOT NULL', user_id
    ):
        raise HTTPException(409, "This account has no spending limit, so it does not need a top-up")
    payment: Final = f"pay-{uuid.uuid4().hex}"
    charged: Final = smallest_unit(wanted.amount, account.rate, account.currency)
    await upstream.query(
        "INSERT INTO loom.payment (id, user_id, credit, charged, currency) "
        "VALUES ($1, $2, ($3::text)::numeric, $4::int8, $5) RETURNING id",
        payment,
        user_id,
        f"{wanted.amount:f}",
        charged,
        account.currency,
    )
    back: Final = await mail.link(f"ledger?payment={payment}")
    session: Final = await _for_user(
        account,
        "POST",
        "checkout/sessions",
        {
            "mode": "payment",
            "client_reference_id": payment,
            "metadata[loom_payment]": payment,
            "payment_intent_data[metadata][loom_payment]": payment,
            "line_items[0][quantity]": "1",
            "line_items[0][price_data][currency]": account.currency,
            "line_items[0][price_data][unit_amount]": str(charged),
            "line_items[0][price_data][product_data][name]": f"账户充值 ${wanted.amount:.2f}",
            "success_url": back,
            "cancel_url": f"{back}&cancelled=1",
            "expires_at": str(int(time.time()) + _OPEN_MINUTES * 60),
            **({"customer_email": str(user["user_email"])} if user.get("user_email") else {}),
        },
        idempotency_key=payment,
    )
    await upstream.query("UPDATE loom.payment SET session_id = $2 WHERE id = $1 RETURNING id", payment, session["id"])
    return {"id": payment, "url": session["url"]}


async def refresh(payment: str, user_id: str | None = None) -> Row:
    """Asks Stripe how a payment stands, and credits it once it is paid."""
    found: Final = await upstream.query(
        f"SELECT {_ROW}, p.session_id FROM loom.payment p WHERE p.id = $1 AND ($2::text IS NULL OR p.user_id = $2)",
        payment,
        user_id,
    )
    if not found:
        raise HTTPException(404, "This payment does not exist")
    stored: Final = {name: value for name, value in found[0].items() if name != "session_id"}
    account: Final = await _account()
    if stored["status"] == "paid" or not found[0]["session_id"] or account is None:
        return stored
    session: Final = await _for_user(account, "GET", f"checkout/sessions/{found[0]['session_id']}")
    status: Final = status_of(session)
    if status == "paid":
        if (session["amount_total"], session["currency"]) != (stored["charged"], stored["currency"]):
            raise HTTPException(409, "Stripe charged a different amount than this payment asked for")
        await upstream.query(_CREDIT, payment)
        await upstream.forget_cached(str(stored["user_id"]))
    else:
        await upstream.query(
            "UPDATE loom.payment SET status = $2, checked_at = now() WHERE id = $1 AND status <> 'paid' RETURNING id",
            payment,
            status,
        )
    return {**stored, "status": status}


def status_of(session: Mapping[str, object]) -> Status:
    if session["payment_status"] == "paid":
        return "paid"
    match session["status"]:
        case "expired":
            return "expired"
        case "complete":
            # The customer is done, but a bank transfer or similar is still on its way.
            return "processing"
        case _:
            return "open"


async def settle_open() -> None:
    if await _account() is None:
        return
    for row in await upstream.query(_UNSETTLED):
        try:
            await refresh(str(row["id"]))
        except HTTPException as refused:
            _log.warning("Loom could not settle payment %s: %s", row["id"], refused.detail)


async def receive(body: bytes, signature: str) -> None:
    """Stripe retries on any error, so messages about payments of another system on the same account are accepted."""
    account: Final = await _account()
    if account is None or not account.webhook_secret:
        raise HTTPException(404, "No webhook is set up")
    if not is_signed(body, signature, upstream.decrypted(account.webhook_secret), time.time()):
        raise HTTPException(400, "The signature does not match")
    event: Final = json.loads(body)
    if not str(event.get("type")).startswith("checkout.session."):
        return
    session: Final = event["data"]["object"]
    rows: Final = await upstream.query("SELECT id FROM loom.payment WHERE session_id = $1", str(session["id"]))
    if not rows:
        return
    payment: Final = str(rows[0]["id"])
    await refresh(payment)
    if event["type"] == "checkout.session.async_payment_failed":
        await upstream.query(
            "UPDATE loom.payment SET status = 'failed' WHERE id = $1 AND status <> 'paid' RETURNING id", payment
        )


def is_signed(body: bytes, header: str, secret: str, now: float) -> bool:
    parts: Final = tuple(part.split("=", 1) for part in header.split(",") if "=" in part)
    sent_at: Final = next((value for name, value in parts if name.strip() == "t"), "")
    if not sent_at.isdigit() or abs(now - int(sent_at)) > _TOLERANCE:
        return False
    expected: Final = hmac.new(secret.encode(), sent_at.encode() + b"." + body, hashlib.sha256).hexdigest()
    return any(hmac.compare_digest(value.encode(), expected.encode()) for name, value in parts if name.strip() == "v1")


async def listed(user_id: str | None, status: Status | None, page: int, page_size: int) -> Row:
    rows: Final = await upstream.query(_LIST, user_id, status, page_size, (page - 1) * page_size)
    return {
        "total": rows[0]["total"] if rows else 0,
        "items": [{name: value for name, value in row.items() if name != "total"} for row in rows],
    }


async def check_key() -> Row:
    """Finds a wrong key before the first customer does."""
    account: Final = await _account()
    if account is None:
        raise HTTPException(409, "Online payment is not set up")
    await _stripe(account, "GET", "checkout/sessions", {"limit": "1"})
    return {"ok": True}


async def _for_user(
    account: Account, method: str, path: str, fields: Mapping[str, str] | None = None, idempotency_key: str = ""
) -> Mapping[str, object]:
    """Stripe's own words describe the operator's account, so they go to the log."""
    try:
        return await _stripe(account, method, path, fields, idempotency_key)
    except HTTPException as refused:
        _log.warning("Loom's request to Stripe failed: %s", refused.detail)
        raise HTTPException(502, "Online payment is not available right now") from refused


async def _stripe(
    account: Account, method: str, path: str, fields: Mapping[str, str] | None = None, idempotency_key: str = ""
) -> Mapping[str, object]:
    headers: Final = {
        "Authorization": f"Bearer {upstream.decrypted(account.secret_key)}",
        "Stripe-Version": _VERSION,
        **({"Idempotency-Key": idempotency_key} if idempotency_key else {}),
    }
    sent: Final = {"data" if method == "POST" else "params": fields or {}}
    try:
        async with httpx.AsyncClient(base_url=_API, timeout=30) as client:
            response: Final = await client.request(method, f"/v1/{path}", headers=headers, **sent)
            answer: Final = response.json()
    except (httpx.HTTPError, ValueError) as error:
        raise HTTPException(502, "Stripe could not be reached. Try again shortly.") from error
    if response.is_error:
        reason: Final = (answer.get("error") or {}).get("message") or f"status {response.status_code}"
        raise HTTPException(502, f"Stripe refused the request: {reason}")
    return answer
