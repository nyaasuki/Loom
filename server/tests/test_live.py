import os
import time
import uuid
from collections.abc import Callable, Iterator
from concurrent.futures import ThreadPoolExecutor
from contextlib import contextmanager
from datetime import datetime, timedelta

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
