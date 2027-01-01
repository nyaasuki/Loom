"""Stripe top-ups against a running proxy. Start it with LOOM_STRIPE_URL pointing at port 4998 of this machine."""

import hashlib
import hmac
import json
import time
import uuid
from collections.abc import Iterator
from concurrent.futures import ThreadPoolExecutor
from dataclasses import dataclass, field
from urllib.parse import parse_qs

import httpx
import pytest
from conftest import Proxy
from outside import web_server
from test_console_live import eventually
from test_live import signed_in
from test_mail_live import SITE, settings

SECRET = "whsec_test"


@dataclass(slots=True)
class Stripe:
    """Remembers sessions the way Stripe does. A test plays the customer by changing one."""

    proxy: Proxy
    sessions: dict[str, dict] = field(default_factory=dict)
    forms: list[dict[str, str]] = field(default_factory=list)

    def answer(self, method: str, path: str, body: bytes) -> object:
        if method == "GET":
            return self.sessions.get(path.rsplit("/", 1)[-1], {"data": []})
        form = {name: values[0] for name, values in parse_qs(body.decode()).items()}
        self.forms.append(form)
        session = {
            "id": f"cs_test_{uuid.uuid4().hex}",
            "url": "https://checkout.stripe.com/c/pay/test",
            "status": "open",
            "payment_status": "unpaid",
            "amount_total": int(form["line_items[0][price_data][unit_amount]"]),
            "currency": form["line_items[0][price_data][currency]"],
            "payment": form["client_reference_id"],
        }
        self.sessions[session["id"]] = session
        return session

    def session(self, payment: str) -> dict:
        return next(session for session in self.sessions.values() if session["payment"] == payment)

    def send(self, payment: str, kind: str = "checkout.session.completed", secret: str = SECRET) -> int:
        event = {"type": kind, "data": {"object": self.session(payment)}}
        body = json.dumps(event).encode()
        now = str(int(time.time()))
        signature = hmac.new(secret.encode(), f"{now}.".encode() + body, hashlib.sha256).hexdigest()
        headers = {"Stripe-Signature": f"t={now},v1={signature},v0=x"}
        url = f"{self.proxy.admin.base_url}/loom/api/payments/stripe"
        return httpx.post(url, content=body, headers=headers, timeout=60).status_code


@pytest.fixture
def stripe(proxy: Proxy) -> Iterator[Stripe]:
    shop = Stripe(proxy)
    with web_server(shop.answer, 4998), settings(proxy, site_url=SITE):
        yield shop
        proxy.admin.delete("/loom/api/admin/stripe").raise_for_status()


def set_up(proxy: Proxy, **change: object) -> httpx.Response:
    form = {"secret_key": "sk_test_abcdefgh1234", "webhook_secret": SECRET, **change}
    return proxy.admin.put("/loom/api/admin/stripe", json=form)


def available(client: httpx.Client) -> float:
    return client.get("/loom/api/me").json()["balance"]["available"]


def test_top_ups_stay_hidden_until_stripe_is_set_up(proxy: Proxy, stripe: Stripe) -> None:
    with signed_in(proxy) as (_, client):
        assert client.get("/loom/api/features").json()["payments"] is None
        assert client.post("/loom/api/me/payments", json={"amount": "10"}).status_code == 409
        assert set_up(proxy, secret_key="pk_test_public").status_code == 422
        assert set_up(proxy, minimum="50", presets=["10"]).status_code == 422
        shown = set_up(proxy, currency="cny", rate="7.2", presets=["10"])
        assert shown.json()["webhook_url"] == f"{SITE}/loom/api/payments/stripe"
        assert shown.json()["key_hint"] == "sk_test_…1234"
        assert "abcdefgh" not in shown.text
        assert SECRET not in shown.text
        assert proxy.admin.post("/loom/api/admin/stripe/test").json() == {"ok": True}
        terms = client.get("/loom/api/features").json()["payments"]
        assert terms == {"currency": "cny", "rate": 7.2, "minimum": 5, "maximum": 1000, "presets": [10]}
        assert client.get("/loom/api/admin/stripe").status_code in (401, 403)


def test_a_paid_top_up_is_credited_exactly_once(proxy: Proxy, stripe: Stripe) -> None:
    set_up(proxy, currency="cny", rate="7.2").raise_for_status()
    with signed_in(proxy) as (_, client), signed_in(proxy) as (_, stranger):
        assert client.post("/loom/api/me/payments", json={"amount": "1"}).status_code == 422
        started = client.post("/loom/api/me/payments", json={"amount": "12.34"}).raise_for_status().json()
        payment = started["id"]
        assert started["url"].startswith("https://checkout.stripe.com/")
        assert stripe.forms[0]["line_items[0][price_data][unit_amount]"] == "8885"
        assert stripe.forms[0]["success_url"] == f"{SITE}/loom/ledger?payment={payment}"

        assert stripe.send(payment) == 200
        assert available(client) == 0, "a message alone is not money"
        stripe.session(payment).update(status="complete", payment_status="paid")
        assert stripe.send(payment, secret="whsec_wrong") == 400
        assert available(client) == 0
        assert stranger.post(f"/loom/api/me/payments/{payment}/refresh").status_code == 404
        with ThreadPoolExecutor(6) as pool:
            sent = [pool.submit(stripe.send, payment) for _ in range(3)]
            asked = [pool.submit(client.post, f"/loom/api/me/payments/{payment}/refresh") for _ in range(3)]
        assert {call.result() for call in sent} == {200}
        assert {call.result().json()["status"] for call in asked} == {"paid"}
        assert available(client) == 12.34
        entries = client.get("/loom/api/me/ledger", params={"kind": "payment"}).json()["items"]
        assert [entry["amount"] for entry in entries] == [12.34]
        assert client.get("/loom/api/me").json()["balance"]["full"] == 12.34
        listed = client.get("/loom/api/me/payments").json()["items"]
        assert [(item["id"], item["status"]) for item in listed] == [(payment, "paid")]
        assert stranger.get("/loom/api/me/payments").json()["items"] == []


def test_payments_settle_without_a_webhook(proxy: Proxy, stripe: Stripe) -> None:
    set_up(proxy, webhook_secret="").raise_for_status()
    with signed_in(proxy) as (_, client):
        payment = client.post("/loom/api/me/payments", json={"amount": "10"}).json()["id"]
        assert stripe.send(payment) == 404
        stripe.session(payment).update(status="complete", payment_status="paid")
        eventually(lambda: available(client) == 10, 100)


def test_unpaid_and_altered_sessions_credit_nothing(proxy: Proxy, stripe: Stripe) -> None:
    set_up(proxy).raise_for_status()
    with signed_in(proxy) as (user_id, client):

        def start() -> str:
            return client.post("/loom/api/me/payments", json={"amount": "10"}).json()["id"]

        def status(payment: str) -> str:
            return client.post(f"/loom/api/me/payments/{payment}/refresh").json().get("status")

        slow, late, altered = start(), start(), start()
        stripe.session(slow).update(status="complete")
        assert status(slow) == "processing"
        assert stripe.send(slow, "checkout.session.async_payment_failed") == 200
        stripe.session(late).update(status="expired")
        assert status(late) == "expired"
        stripe.session(altered).update(status="complete", payment_status="paid", amount_total=1)
        assert client.post(f"/loom/api/me/payments/{altered}/refresh").status_code == 409
        assert available(client) == 0
        statuses = {item["id"]: item["status"] for item in client.get("/loom/api/me/payments").json()["items"]}
        assert (statuses[slow], statuses[late], statuses[altered]) == ("failed", "expired", "open")

        unlimited = start()
        proxy.change(user_id, "unlimit")
        stripe.session(unlimited).update(status="complete", payment_status="paid")
        assert status(unlimited) == "paid"
        assert client.get("/loom/api/me").json()["balance"]["limited"] is False
        assert client.post("/loom/api/me/payments", json={"amount": "10"}).status_code == 409
