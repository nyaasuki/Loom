import base64
import json
import os
import time
import uuid
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timedelta

import httpx
import psycopg
import pytest
from conftest import Proxy

from loom_server.migrate import libpq_url

NewUser = Callable[..., str]


def test_no_balance_means_no_requests(proxy: Proxy, new_user: NewUser) -> None:
    user_id = new_user(0)
    key = proxy.key_for(user_id)
    assert proxy.chat(key) >= 400
    assert proxy.change(user_id, "topup", "1").status_code == 200
    assert proxy.chat(key) == 200
    assert 0 < proxy.balance(user_id)["available"] < 1
    assert proxy.change(user_id, "clear").status_code == 200
    assert proxy.balance(user_id)["available"] == pytest.approx(0, abs=1e-9)
    assert proxy.chat(key) >= 400


def test_parallel_requests_overdraw_by_at_most_one(proxy: Proxy, new_user: NewUser) -> None:
    probe = new_user(0)
    proxy.change(probe, "topup", "1")
    assert proxy.chat(proxy.key_for(probe)) == 200
    time.sleep(1)  # until the amount held back gives way to what it really cost
    cost = proxy.balance(probe)["spend"]
    user_id = new_user(0)
    proxy.change(user_id, "topup", f"{cost * 4.5:.8f}")
    key = proxy.key_for(user_id)
    with ThreadPoolExecutor(30) as pool:
        statuses = tuple(pool.map(lambda _: proxy.chat(key), range(30)))
    assert 1 <= statuses.count(200) <= 5
    time.sleep(1)
    assert proxy.balance(user_id)["available"] >= -cost


def test_a_repeated_request_credits_once(proxy: Proxy, new_user: NewUser) -> None:
    user_id = new_user(0)
    key = str(uuid.uuid4())
    with ThreadPoolExecutor(10) as pool:
        responses = tuple(pool.map(lambda _: proxy.change(user_id, "topup", "3", key), range(10)))
    assert {r.status_code for r in responses} == {200}
    assert len({r.json()["id"] for r in responses}) == 1
    assert proxy.balance(user_id)["available"] == 3
    assert proxy.change(user_id, "topup", "4", key).status_code == 409


def test_deducting_more_than_the_balance_is_refused(proxy: Proxy, new_user: NewUser) -> None:
    user_id = new_user(0)
    proxy.change(user_id, "topup", "2")
    assert proxy.change(user_id, "deduct", "2.01").status_code == 409
    with ThreadPoolExecutor(5) as pool:
        statuses = sorted(pool.map(lambda _: proxy.change(user_id, "deduct", "1.5").status_code, range(5)))
    assert statuses == [200, 409, 409, 409, 409]
    assert proxy.balance(user_id)["available"] == 0.5


def test_switching_between_limited_and_unlimited(proxy: Proxy, new_user: NewUser) -> None:
    user_id = new_user(None)
    key = proxy.key_for(user_id)
    assert proxy.balance(user_id)["limited"] is False
    assert proxy.chat(key) == 200
    assert proxy.change(user_id, "limit").status_code == 200
    assert proxy.chat(key) >= 400
    assert proxy.change(user_id, "limit").status_code == 409
    assert proxy.change(user_id, "unlimit").status_code == 200
    assert proxy.chat(key) == 200
    ledger = proxy.admin.get("/loom/api/admin/ledger", params={"user_id": user_id}).json()
    assert [entry["kind"] for entry in ledger["items"]] == ["unlimit", "limit"]


def test_a_user_reads_only_their_own_balance(proxy: Proxy, new_user: NewUser) -> None:
    mine, other = new_user(0), new_user(0)
    proxy.change(mine, "topup", "1")
    proxy.change(other, "topup", "2")
    with proxy.as_key(proxy.key_for(mine)) as client:
        assert client.get("/loom/api/me").json()["balance"]["granted"] == 1
        assert {entry["user_id"] for entry in client.get("/loom/api/me/ledger").json()["items"]} == {mine}
        for path in ("overview", "users", "ledger", "models", "prices/status", "prices/changes"):
            assert client.get(f"/loom/api/admin/{path}").status_code in (401, 403), path
        credit = client.post(
            "/loom/api/admin/balance",
            headers={"Idempotency-Key": str(uuid.uuid4())},
            json={"user_id": mine, "kind": "topup", "amount": "9"},
        )
        assert credit.status_code in (401, 403)
    with proxy.as_key("not-a-key") as client:
        assert client.get("/loom/api/me").status_code == 401


def test_a_price_change_is_recorded(proxy: Proxy) -> None:
    proxy.admin.post("/loom/api/admin/prices/sync").raise_for_status()
    priced = next(m for m in proxy.admin.get("/loom/api/admin/models").json()["items"] if m["name"] == proxy.model)
    with psycopg.connect(libpq_url(os.environ["DATABASE_URL"]), autocommit=True) as database:
        stored = database.execute(
            "UPDATE loom.model_price SET input = input * 2 WHERE model = %s RETURNING input", (priced["price_key"],)
        ).fetchone()
        database.execute("UPDATE loom.price_sync SET source_revision = 'older', map_loaded_at = '2020-01-01'")
    assert stored is not None
    proxy.admin.post("/loom/api/admin/prices/sync").raise_for_status()
    changes = proxy.admin.get("/loom/api/admin/prices/changes").json()["items"]
    change = next(change for change in changes if change["model"] == priced["price_key"])
    assert change["old_input"] == stored[0]
    assert change["new_input"] == pytest.approx(stored[0] / 2)


def test_the_sync_schedule_can_be_changed_and_turned_off(proxy: Proxy) -> None:
    def schedule() -> dict[str, object]:
        return proxy.admin.get("/loom/api/admin/prices/status").json()["schedule"]

    def save(hours: int | None) -> int:
        return proxy.admin.put("/loom/api/admin/prices/schedule", json={"hours": hours}).status_code

    before = schedule()["interval_hours"]
    assert save(6) == 200
    assert schedule()["interval_hours"] == 6
    assert save(None) == 200
    assert schedule()["scheduled"] is False
    assert save(before) == 200


def test_the_console_replaces_the_upstream_dashboard(proxy: Proxy) -> None:
    page = proxy.admin.get("/loom/admin/users")
    assert page.status_code == 200
    assert page.headers["cache-control"] == "no-cache"
    assert proxy.admin.get("/ui/").headers["location"] == "/loom/"
    script = page.text.split('src="/loom/assets/')[1].split('"')[0]
    asset = proxy.admin.get(f"/loom/assets/{script}")
    assert asset.headers["content-encoding"] == "gzip"
    assert asset.headers["content-type"].startswith("text/javascript")
    assert "immutable" in asset.headers["cache-control"]
    assert proxy.admin.get("/loom/assets/missing.js").status_code == 404


def test_a_user_cannot_get_around_their_balance(proxy: Proxy, new_user: NewUser) -> None:
    user_id, other = new_user(0), new_user(0)
    key = proxy.key_for(user_id)
    with proxy.as_key(key) as client:
        for change in ({"max_budget": 999}, {"user_role": "proxy_admin"}, {"spend": -999}):
            assert client.post("/user/update", json={"user_id": user_id, **change}).status_code in (401, 403), change
        assert client.post("/key/generate", json={"user_id": other}).status_code == 403
        assert client.post("/key/update", json={"key": key, "user_id": other}).status_code == 403
        ownerless = client.post("/key/generate", json={"user_id": None})
    if ownerless.is_success:
        assert ownerless.json()["user_id"] == user_id
        assert proxy.chat(ownerless.json()["key"]) >= 400
    assert proxy.balance(user_id)["available"] == 0


def test_the_ledger_is_filtered_by_kind_and_time(proxy: Proxy, new_user: NewUser) -> None:
    user_id = new_user(0)
    proxy.change(user_id, "topup", "2")
    proxy.change(user_id, "deduct", "1")

    def kinds(**filters: str) -> list[str]:
        response = proxy.admin.get("/loom/api/admin/ledger", params={"user_id": user_id, **filters})
        return [entry["kind"] for entry in response.raise_for_status().json()["items"]]

    newest = proxy.admin.get("/loom/api/admin/ledger", params={"user_id": user_id}).json()["items"][0]["created_at"]
    at = datetime.fromisoformat(newest)
    assert kinds(kind="topup") == ["topup"]
    assert kinds(since=at.isoformat()) == ["deduct"]
    assert kinds(until=at.isoformat()) == ["topup"]
    assert kinds(since=(at + timedelta(hours=1)).isoformat()) == []
    with proxy.as_key(proxy.key_for(user_id)) as client:
        mine = client.get("/loom/api/me/ledger", params={"kind": "deduct"}).json()
    assert [entry["kind"] for entry in mine["items"]] == ["deduct"]


@contextmanager
def temporary_model(proxy: Proxy, target: str) -> Iterator[tuple[str, Proxy]]:
    name = f"loom-test-{uuid.uuid4()}"
    created = proxy.admin.post(
        "/model/new",
        json={"model_name": name, "litellm_params": {"model": target, "mock_response": "ok"}, "model_info": {}},
    ).raise_for_status()
    model_id = created.json()["model_id"]
    try:
        yield model_id, Proxy(admin=proxy.admin, model=name)
    finally:
        proxy.admin.post("/model/delete", json={"id": model_id}).raise_for_status()


def listed_model(proxy: Proxy, model_id: str) -> dict[str, object]:
    models = proxy.admin.get("/loom/api/admin/models").raise_for_status().json()["items"]
    return next(model for model in models if model["id"] == model_id)


def test_models_without_a_price_can_be_refused(proxy: Proxy, new_user: NewUser) -> None:
    setting = "/config/block_requests_for_models_without_pricing"
    before = proxy.admin.get(setting).raise_for_status().json()["enabled"]
    user_id = new_user(0)
    proxy.change(user_id, "topup", "1")
    key = proxy.key_for(user_id)
    with temporary_model(proxy, f"openai/unpriced-{uuid.uuid4()}") as (_, unpriced):
        try:
            for enabled, accepted in ((False, True), (True, False)):
                proxy.admin.patch(setting, json={"enabled": enabled}).raise_for_status()
                gaps = proxy.admin.get("/loom/api/admin/overview").json()["gaps"]
                assert gaps["unpriced_models_refused"] is enabled
                assert (unpriced.chat(key) == 200) is accepted
            assert proxy.chat(key) == 200
        finally:
            proxy.admin.patch(setting, json={"enabled": before}).raise_for_status()


def test_a_model_returns_to_the_synced_price(proxy: Proxy, new_user: NewUser) -> None:
    key = proxy.key_for(new_user(None))
    with temporary_model(proxy, "openai/gpt-4o") as (model_id, temporary):
        synced = listed_model(proxy, model_id)
        assert synced["own_price"] is False

        def update(change: dict[str, object]) -> dict[str, object]:
            proxy.admin.patch(f"/model/{model_id}/update", json=change).raise_for_status()
            return listed_model(proxy, model_id)

        own = update({"litellm_params": {"input_cost_per_token": 0.5, "output_cost_per_token": 0.5}})
        assert (own["own_price"], own["input"]) == (True, 0.5)
        restored = update({"litellm_params": {"input_cost_per_token": None, "output_cost_per_token": None}})
        assert (restored["own_price"], restored["input"]) == (False, synced["input"])
        assert update({"blocked": True})["blocked"] is True
        assert temporary.chat(key) >= 400
        assert update({"blocked": False})["blocked"] is False
        assert temporary.chat(key) == 200


def test_a_user_can_be_barred_from_every_model(proxy: Proxy, new_user: NewUser) -> None:
    user_id = new_user(None)
    key = proxy.key_for(user_id)
    for models, accepted in (
        (["no-default-models"], False),
        (["all-proxy-models"], True),
        (["another-model"], False),
        ([proxy.model], True),
    ):
        proxy.admin.post("/user/update", json={"user_id": user_id, "models": models}).raise_for_status()
        assert (proxy.chat(key) == 200) is accepted, models


def test_an_ownerless_key_can_be_bound_to_a_user(proxy: Proxy, new_user: NewUser) -> None:
    user_id = new_user(0)
    created = proxy.admin.post("/key/generate", json={"key_alias": f"loom-test-{uuid.uuid4()}"}).json()
    with psycopg.connect(libpq_url(os.environ["DATABASE_URL"]), autocommit=True) as database:
        database.execute('UPDATE "LiteLLM_VerificationToken" SET user_id = NULL WHERE token = %s', (created["token"],))
    change = {"key": created["token"], "user_id": user_id, "max_budget": None, "duration": "-1", "models": []}
    proxy.admin.post("/key/update", json=change).raise_for_status()
    assert proxy.chat(created["key"]) >= 400
    proxy.change(user_id, "topup", "1")
    assert proxy.chat(created["key"]) == 200
    assert proxy.balance(user_id)["available"] < 1


def make_codes(proxy: Proxy, amount: str = "2", count: int = 1, **options: object) -> tuple[int, list[str]]:
    batch = {"amount": amount, "count": count, **options}
    made = proxy.admin.post("/loom/api/admin/codes/batches", json=batch).raise_for_status().json()
    return made["id"], made["codes"]


def test_a_code_credits_one_user_once(proxy: Proxy, new_user: NewUser) -> None:
    batch_id, (code, spare) = make_codes(proxy, count=2)
    winner_keys = {user_id: proxy.key_for(user_id) for user_id in (new_user(0), new_user(0), new_user(0))}

    def redeem(key: str, text: str = code) -> int:
        with proxy.as_key(key) as client:
            return client.post("/loom/api/me/redeem", json={"code": text}).status_code

    with ThreadPoolExecutor(9) as pool:
        statuses = tuple(pool.map(redeem, [*winner_keys.values()] * 3))
    balances = {user_id: proxy.balance(user_id)["available"] for user_id in winner_keys}
    assert sorted(balances.values()) == [0, 0, 2]
    assert set(statuses) == {200, 409}
    winner = max(balances, key=lambda user_id: balances[user_id])
    assert redeem(winner_keys[winner], code.lower().replace("-", " ")) == 200, "a repeat is answered, not credited"
    assert proxy.balance(winner)["available"] == 2
    assert proxy.chat(winner_keys[winner]) == 200
    assert redeem(winner_keys[winner], "0000-0000-0000-0000") == 404
    entry = proxy.admin.get("/loom/api/admin/ledger", params={"user_id": winner, "kind": "redeem"}).json()["items"]
    assert [(item["amount"], item["balance_after"]) for item in entry] == [(2, 2)]

    assert proxy.admin.post("/loom/api/admin/codes/disable", json={"batch_id": batch_id}).json() == {"disabled": 1}
    assert redeem(winner_keys[winner], spare) == 409
    listed = proxy.admin.get("/loom/api/admin/codes", params={"batch_id": batch_id}).json()["items"]
    assert {(item["status"], item["used_by"]) for item in listed} == {("used", winner), ("disabled", None)}


def test_codes_that_cannot_be_redeemed(proxy: Proxy, new_user: NewUser) -> None:
    _, (expired,) = make_codes(proxy, expires_at="2020-01-01T00:00:00Z")
    _, (valid,) = make_codes(proxy)
    with proxy.as_key(proxy.key_for(new_user(0))) as client:
        assert client.post("/loom/api/me/redeem", json={"code": expired}).status_code == 409
        assert client.get("/loom/api/admin/codes/batches").status_code in (401, 403)
        assert client.post("/loom/api/admin/codes/batches", json={"amount": "9", "count": 1}).status_code in (401, 403)
    with proxy.as_key(proxy.key_for(new_user(None))) as client:
        assert client.post("/loom/api/me/redeem", json={"code": valid}).status_code == 409
    with proxy.as_key(proxy.key_for(new_user(0))) as client:
        assert client.post("/loom/api/me/redeem", json={"code": valid}).status_code == 200


@contextmanager
def registration(proxy: Proxy, mode: str) -> Iterator[httpx.Client]:
    before = proxy.admin.get("/loom/api/registration").json()["mode"]
    proxy.admin.put("/loom/api/admin/settings", json={"registration": mode}).raise_for_status()
    try:
        with httpx.Client(base_url=proxy.admin.base_url, timeout=60) as visitor:
            assert visitor.get("/loom/api/registration").json() == {"mode": mode}
            yield visitor
    finally:
        proxy.admin.put("/loom/api/admin/settings", json={"registration": before}).raise_for_status()


def test_registration_needs_what_the_administrator_chose(proxy: Proxy) -> None:
    _, (code,) = make_codes(proxy, amount="3")
    account = {"email": f"loom-test-{uuid.uuid4()}@example.com", "password": f"Own-{uuid.uuid4()}"}
    created = []

    def register(visitor: httpx.Client, **change: object) -> int:
        response = visitor.post("/loom/api/register", json={**account, **change})
        if response.is_success:
            created.append(response.json()["user_id"])
        return response.status_code

    try:
        with registration(proxy, "closed") as visitor:
            assert register(visitor, code=code) == 403
        with registration(proxy, "code") as visitor:
            assert register(visitor) == 422
            assert register(visitor, code="0000-0000-0000-0000") == 404
            assert register(visitor, code=code, password="short") == 400
            assert register(visitor, code=code, user_role="proxy_admin") == 422
            assert register(visitor, code=code) == 200
            assert proxy.balance(created[0])["available"] == 3
            assert register(visitor, code=code, email=f"loom-test-{uuid.uuid4()}@example.com") == 409
            login = visitor.post("/v2/login", json={"username": account["email"], "password": account["password"]})
            assert login.status_code == 200
        with registration(proxy, "open") as visitor:
            assert register(visitor, email=account["email"].upper()) in (400, 409)
            assert register(visitor, email=f"loom-test-{uuid.uuid4()}@example.com") == 200
            assert proxy.balance(created[1])["available"] == 0
            assert proxy.chat(proxy.key_for(created[1])) >= 400
        users = [
            proxy.admin.get("/loom/api/admin/users", params={"search": user_id}).json()["items"][0]
            for user_id in created
        ]
        assert {user["user_role"] for user in users} == {"internal_user"}
    finally:
        if created:
            proxy.admin.post("/user/delete", json={"user_ids": created}).raise_for_status()


@contextmanager
def signed_in(proxy: Proxy) -> Iterator[tuple[str, httpx.Client]]:
    """A new user with an open console session. Does not register, because only 20 may do that in an hour."""
    email, first, own = (f"loom-test-{uuid.uuid4()}@example.com", f"First-{uuid.uuid4()}", f"Own-{uuid.uuid4()}")
    user = {"user_email": email, "user_role": "internal_user", "max_budget": 0, "auto_create_key": False}
    user_id = proxy.admin.post("/user/new", json=user).raise_for_status().json()["user_id"]

    def session(password: str) -> str:
        with httpx.Client(base_url=proxy.admin.base_url, timeout=60) as visitor:
            login = visitor.post("/v2/login", json={"username": email, "password": password})
        token = login.raise_for_status().json()["token"]
        return json.loads(base64.urlsafe_b64decode(token.split(".")[1] + "=="))["key"]

    try:
        proxy.admin.post("/user/update", json={"user_id": user_id, "password": first}).raise_for_status()
        with proxy.as_key(session(first)) as client:
            change = {"current_password": first, "new_password": own}
            client.post("/user/password/change", json=change).raise_for_status()
        with proxy.as_key(session(own)) as client:
            client.delete("/loom/api/me/sessions").raise_for_status()
            yield user_id, client
    finally:
        proxy.admin.post("/user/delete", json={"user_ids": [user_id]}).raise_for_status()


def test_a_user_changes_only_their_own_keys(proxy: Proxy, new_user: NewUser) -> None:
    other = proxy.admin.post("/key/generate", json={"user_id": new_user(0)}).json()
    with signed_in(proxy) as (user_id, client):
        proxy.change(user_id, "topup", "5")
        mine = client.post("/key/generate", json={"key_alias": f"loom-test-{uuid.uuid4()}", "max_budget": 1}).json()

        def change(token: str, body: dict[str, object], caller: httpx.Client = client) -> int:
            return caller.patch(f"/loom/api/me/keys/{token}", json=body).status_code

        def stored() -> dict[str, object]:
            return proxy.admin.get("/key/info", params={"key": mine["token"]}).raise_for_status().json()["info"]

        name = f"loom-test-{uuid.uuid4()}"
        assert change(mine["token"], {"key_alias": name, "max_budget": 2, "duration": "30d"}) == 200
        assert (stored()["key_alias"], stored()["max_budget"], stored()["models"]) == (name, 2, [])
        assert stored()["expires"] is not None
        assert change(mine["token"], {"models": ["another-model"], "max_budget": None, "duration": "-1"}) == 200
        assert (stored()["key_alias"], stored()["max_budget"], stored()["expires"]) == (name, None, None)
        assert proxy.chat(mine["key"]) >= 400
        assert change(mine["token"], {"models": [proxy.model]}) == 200
        assert proxy.chat(mine["key"]) == 200

        proxy.admin.post("/key/block", json={"key": mine["token"]}).raise_for_status()
        assert change(mine["token"], {"models": []}) == 200
        assert proxy.chat(mine["key"]) >= 400, "a key an administrator stopped stays stopped"
        proxy.admin.post("/key/unblock", json={"key": mine["token"]}).raise_for_status()

        assert change(other["token"], {"key_alias": "taken"}) == 404
        assert change(mine["token"], {"max_budget": 6}) == 400
        for field in ({"user_id": other["user_id"]}, {"rpm_limit": 1}, {"spend": 0}, {"duration": "forever"}):
            assert change(mine["token"], field) == 422, field
        with proxy.as_key(mine["key"]) as application:
            assert change(mine["token"], {"max_budget": None}, application) == 403


def test_cheaper_hours_count_only_when_turned_on(proxy: Proxy, new_user: NewUser) -> None:
    setting = "/loom/api/admin/settings"
    before = proxy.admin.get(setting).raise_for_status().json()["off_peak_prices"]
    lower = {"hours_utc": "00:00-00:00", "input_cost_per_token": 1e-6, "output_cost_per_token": 2e-6}
    name = f"loom-test-{uuid.uuid4()}"
    made = proxy.admin.post(
        "/model/new",
        json={
            "model_name": name,
            "litellm_params": {"model": "openai/gpt-4o", "api_key": "none", "mock_response": "pong"},
            "model_info": {"off_peak_pricing": lower},
        },
    )
    model_id = made.raise_for_status().json()["model_id"]
    proxied = Proxy(admin=proxy.admin, model=name)
    user_id = new_user(None)
    key = proxy.key_for(user_id)

    def billed(enabled: bool) -> tuple[dict[str, object], float]:
        proxy.admin.put(setting, json={"off_peak_prices": enabled}).raise_for_status()
        spent = proxy.balance(user_id)["spend"]
        assert proxied.chat(key) == 200
        time.sleep(0.5)
        with proxy.as_key(key) as client:
            models = client.get("/loom/api/me/models").raise_for_status().json()["items"]
        (shown,) = next(model for model in models if model["name"] == name)["offers"]
        return shown, proxy.balance(user_id)["spend"] - spent

    try:
        full, cost = billed(False)
        assert full["off_peak"] is None
        cheap, less = billed(True)
        assert cheap["input"] == full["input"]
        assert cheap["off_peak"] == {"input": 1e-6, "output": 2e-6, "hours": list(range(168))}
        # The price of gpt-4o is 2.5 and 10, so what is saved depends on both counts.
        assert 0 < less < cost / 2
        assert billed(False)[1] == pytest.approx(cost)
    finally:
        proxy.admin.put(setting, json={"off_peak_prices": before}).raise_for_status()
        proxy.admin.post("/model/delete", json={"id": model_id}).raise_for_status()


def test_users_see_the_price_they_are_billed(proxy: Proxy, new_user: NewUser) -> None:
    """Every kind of markup on a model of the test's own tag, and on all others."""
    setting = "/loom/api/admin/tags"
    listed = proxy.admin.get(setting).raise_for_status().json()
    fields = ("name", "icon", "keywords", "markup")
    before = [{field: tag[field] for field in fields} for tag in listed["items"]]
    name = f"test{uuid.uuid4().hex[:8]}"
    user_id = new_user(None)
    key = proxy.key_for(user_id)

    def save(own: dict[str, float] | None, other: dict[str, float]) -> httpx.Response:
        mine = {"name": name, "keywords": [proxy.model], "markup": own}
        return proxy.admin.put(setting, json={"items": [mine, *before], "other": other})

    def with_markup(own: dict[str, float] | None, other: dict[str, float]) -> tuple[dict[str, object], float]:
        save(own, other).raise_for_status()
        spent = proxy.balance(user_id)["spend"]
        assert proxy.chat(key) == 200
        time.sleep(0.5)
        with proxy.as_key(key) as client:
            models = client.get("/loom/api/me/models").raise_for_status().json()["items"]
        shown = next(model for model in models if model["name"] == proxy.model)["offers"][-1]
        assert shown["group"] is None
        return shown, proxy.balance(user_id)["spend"] - spent

    try:
        plain, cost = with_markup(None, {})
        assert plain["fee"] == 0
        for own, other, factor, fee in (
            (None, {"percentage": 1}, 2, 0),
            ({"percentage": 0.5}, {"percentage": 1}, 1.5, 0),
            ({"percentage": 0.5, "fixed_amount": 0.001}, {}, 1.5, 0.001),
            (None, {"percentage": -0.25}, 0.75, 0),
            ({"percentage": -0.5, "fixed_amount": 0.001}, {"percentage": 1}, 0.5, 0.001),
            ({"percentage": -1, "fixed_amount": 0.001}, {}, 0, 0.001),
            (None, {"percentage": -1}, 0, 0),
        ):
            shown, billed = with_markup(own, other)
            assert shown["input"] == pytest.approx(plain["input"] * factor)
            assert shown["output"] == pytest.approx(plain["output"] * factor)
            assert shown["fee"] == pytest.approx(fee)
            assert billed == pytest.approx(cost * factor + fee, rel=1e-3)
            models = proxy.admin.get("/loom/api/admin/models").json()["items"]
            row = next(model for model in models if model["name"] == proxy.model)
            assert (row["input"], row["markup"]["factor"]) == (pytest.approx(plain["input"]), factor)
            assert row["tag"] == name
        for refused in ({"percentage": -1.01}, {"percentage": 10.01}, {"fixed_amount": -1}, {"rate": 1}):
            assert save(refused, {}).status_code == 422, refused
        twice = {"items": [{"name": name.upper(), "keywords": ["x"]}, {"name": name, "keywords": ["x"]}]}
        assert proxy.admin.put(setting, json=twice).status_code == 422
        with proxy.as_key(key) as client:
            assert client.put(setting, json={"items": []}).status_code in (401, 403)
    finally:
        proxy.admin.put(setting, json={"items": before, "other": listed["other"]}).raise_for_status()


def test_a_failing_model_is_answered_by_its_backup(proxy: Proxy, new_user: NewUser) -> None:
    user_id = new_user(None)
    key = proxy.key_for(user_id)
    assert proxy.chat(key) == 200
    time.sleep(0.5)
    cost = proxy.balance(user_id)["spend"]
    name = f"loom-test-{uuid.uuid4()}"
    params = {"model": "openai/gpt-4o", "api_key": "none", "mock_response": "litellm.InternalServerError"}
    created = proxy.admin.post(
        "/model/new", json={"model_name": name, "litellm_params": params, "model_info": {}}
    ).raise_for_status()
    failing = Proxy(admin=proxy.admin, model=name)
    try:
        assert failing.chat(key) >= 500
        rule = {"model": name, "fallback_models": [proxy.model], "fallback_type": "general"}
        proxy.admin.post("/fallback", json=rule).raise_for_status()
        rules = proxy.admin.get("/router/settings").json()["current_values"]["fallbacks"]
        assert {name: [proxy.model]} in rules
        assert failing.chat(key) == 200
        time.sleep(0.5)
        assert proxy.balance(user_id)["spend"] == pytest.approx(cost * 2), "the model that answered sets the price"
        proxy.admin.delete(f"/fallback/{name}", params={"fallback_type": "general"}).raise_for_status()
        assert failing.chat(key) >= 500
    finally:
        proxy.admin.post("/model/delete", json={"id": created.json()["model_id"]}).raise_for_status()
