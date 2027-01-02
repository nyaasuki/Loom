"""What the console's pages read and change, against a running proxy. Every provider answer is mocked."""

import time
from collections.abc import Callable
from datetime import UTC, datetime, timedelta

import httpx
from conftest import Proxy
from test_groups_live import DOWN, NewUser, Shop, shop  # noqa: F401  # shop is a fixture
from test_live import signed_in


def eventually(read: Callable[[], object], seconds: float = 40) -> object:
    """LiteLLM writes its request log in batches, so what was just sent shows up after a while."""
    deadline = time.time() + seconds
    while not (found := read()):
        assert time.time() < deadline, "it never showed up"
        time.sleep(1)
    return found


def today() -> dict[str, str]:
    now = datetime.now(UTC)
    return {"since": (now - timedelta(hours=1)).isoformat(), "until": (now + timedelta(hours=1)).isoformat()}


def test_requests_can_be_followed_counted_and_filtered(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:  # noqa: F811
    user_id, other = new_user(None), new_user(None)
    down, up = shop.channel(DOWN), shop.channel("up")
    first, second = shop.group(1, down), shop.group(2, up)
    key, broken = shop.key(user_id, first, second), shop.key(user_id, first)
    with proxy.as_key(key) as user, proxy.as_key(shop.key(other, second)) as stranger:
        start = user.get("/loom/api/me/requests/latest").raise_for_status().json()
        assert start["items"] == []
        assert shop.answer(key) == "up"
        assert shop.answer(broken) == 500

        seen: dict[str, dict] = {}
        cursor = [start["cursor"]]

        def poll() -> bool:
            page = user.get("/loom/api/me/requests/latest", params={"after": cursor[0], "limit": 1}).json()
            assert not seen.keys() & {item["id"] for item in page["items"]}, "nothing arrives twice"
            seen.update({item["id"]: item for item in page["items"]})
            cursor[0] = page["cursor"]
            return len(seen) == 2

        eventually(poll)
        moved = next(item for item in seen.values() if item["moved"])
        assert [(step["group"], step["result"]) for step in moved["steps"]] == [(first, "failed"), (second, "answered")]
        assert (moved["failed"], moved["charge"]["ratio"], moved["spend"] > 0) == (False, 2, True)
        assert next(item for item in seen.values() if item["failed"])["error"]["code"] == "500"

        def listed(client: httpx.Client, path: str = "me", **more: object) -> dict:
            return client.get(f"/loom/api/{path}/requests", params={**today(), **more}).raise_for_status().json()

        assert listed(user)["total"] == 2
        assert [item["id"] for item in listed(user, moved=True)["items"]] == [moved["id"]]
        assert listed(user, result="failed")["total"] == 1
        assert listed(user, key=moved["key"])["total"] == 1
        assert listed(user, model="other")["total"] == 0
        assert listed(stranger)["total"] == 0
        parts = user.get("/loom/api/me/requests/over-time", params={**today(), "parts": 2}).json()["items"]
        assert [sum(part[name] for part in parts) for name in ("requests", "failed", "moved")] == [2, 1, 1]

        week = user.get("/loom/api/me/requests/by-group", params={"key": moved["key"]}).json()["items"]
        counts = {entry["group"]: (entry["answered"], entry["failed"]) for entry in week}
        assert (counts[first], counts[second]) == ((0, 1), (1, 0))
        assert next(entry for entry in week if entry["group"] == second)["models"][0]["model"] == shop.model

        shown = str((seen, listed(user), week, cursor))
        for secret in (down, up, "secret-", "litellm", shop.served_by(up)["id"], "deployment", "channel"):
            assert secret not in shown

        rows = listed(proxy.admin, "admin", user_id=user_id, moved=True)["items"]
        assert [step["channel_name"] for step in rows[0]["steps"]] == [f"secret-{DOWN}", "secret-up"]
        assert rows[0]["user_id"] == user_id
        everyone = proxy.admin.get("/loom/api/admin/traffic", params={"since": today()["since"]}).json()
        assert next(item for item in everyone["items"] if item["user_id"] == user_id)["requests"] == 2
        assert user.get("/loom/api/admin/requests", params=today()).status_code in (401, 403)


def test_a_group_counts_as_down_until_it_answers(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:  # noqa: F811
    channel = shop.channel(DOWN)
    group = shop.group(1, channel)
    key = shop.key(new_user(None), group)
    for _ in range(3):
        assert shop.answer(key) in (429, 500)

    def down() -> bool:
        items = proxy.admin.get("/loom/api/admin/requests/by-group").raise_for_status().json()["items"]
        return next(item for item in items if item["group"] == group)["down"]

    eventually(down)
    proxy.admin.patch(
        f"/model/{shop.served_by(channel)['id']}/update", json={"litellm_params": {"mock_response": "up"}}
    ).raise_for_status()
    eventually(lambda: shop.answer(key) == "up", 90)
    eventually(lambda: not down())


def test_people_set_their_own_name_and_reminder(proxy: Proxy) -> None:
    with signed_in(proxy) as (user_id, client):
        proxy.change(user_id, "topup", "5")
        proxy.change(user_id, "deduct", "2")
        before = client.get("/loom/api/me").json()
        assert (before["balance"]["full"], before["balance"]["available"]) == (5, 3)
        assert before["own_low_balance_threshold"] is False
        assert client.patch("/loom/api/me", json={"alias": " 小岛 ", "low_balance_threshold": "4"}).status_code == 200
        after = client.get("/loom/api/me").json()
        assert (after["alias"], after["low_balance_threshold"], after["own_low_balance_threshold"]) == ("小岛", 4, True)

        def row(show: str) -> dict | None:
            query = {"search": user_id, "show": show}
            return next(iter(proxy.admin.get("/loom/api/admin/users", params=query).json()["items"]), None)

        assert row("low")["low_balance_threshold"] == 4
        assert row("all")["full"] == 5
        change = {"user_id": user_id, "low_balance_threshold": None}
        assert proxy.admin.put("/loom/api/admin/users/low-balance", json=change).status_code == 200
        assert row("low") is None
        assert client.patch("/loom/api/me", json={"user_role": "proxy_admin"}).status_code == 422


def test_people_see_and_end_their_sessions(proxy: Proxy) -> None:
    with signed_in(proxy) as (user_id, client), signed_in(proxy) as (_, stranger):
        client.get("/loom/api/me", headers={"User-Agent": "Loom test"}).raise_for_status()
        mine = client.get("/loom/api/me/sessions").raise_for_status().json()["items"]
        assert [(item["current"], item["agent"]) for item in mine] == [(True, "Loom test")]
        application = client.post("/key/generate", json={}).json()["token"]
        assert client.delete(f"/loom/api/me/sessions/{application}").status_code == 404
        assert stranger.delete(f"/loom/api/me/sessions/{mine[0]['id']}").status_code == 404
        assert client.delete("/loom/api/me/sessions").json() == {"ended": 0}, "the current one stays"
        assert client.delete(f"/loom/api/me/sessions/{mine[0]['id']}").status_code == 200
        assert client.get("/loom/api/me").status_code == 401
        assert proxy.admin.get("/key/info", params={"key": application}).json()["info"]["user_id"] == user_id


def test_models_are_tested_and_remembered(proxy: Proxy, shop: Shop) -> None:  # noqa: F811
    good, bad = (shop.served_by(shop.channel(answer))["id"] for answer in ("up", DOWN))

    def check(model: str) -> httpx.Response:
        return proxy.admin.post(f"/loom/api/admin/models/{model}/check")

    assert check(good).json()["ok"] is True
    failed = check(bad).json()
    assert failed["ok"] is False
    assert "mock internal server error" in failed["error"]
    assert check("none").status_code == 404

    def remembered() -> dict[str, dict]:
        items = proxy.admin.get("/loom/api/admin/models/health").raise_for_status().json()["items"]
        return {item["model_id"]: item for item in items}

    # LiteLLM writes a result only after it has answered.
    deadline = time.time() + 15
    while not {good, bad} <= (found := remembered()).keys():
        assert time.time() < deadline, "the results were never written"
        time.sleep(0.2)
    assert (found[good]["checks"], found[good]["passed"], found[good]["points"][0]["ok"]) == (1, 1, True)
    assert (found[bad]["passed"], bool(found[bad]["points"][0]["error"])) == (0, True)
