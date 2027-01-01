"""Channels and groups against a running proxy. Every provider answer is mocked."""

import time
import uuid
from collections.abc import Callable, Iterator
from dataclasses import dataclass, field

import httpx
import pytest
from conftest import Proxy
from test_live import signed_in

NewUser = Callable[..., str]
DOWN = "litellm.InternalServerError"


@dataclass(slots=True)
class Shop:
    """Creates channels and groups, and removes them afterwards."""

    proxy: Proxy
    model: str = field(default_factory=lambda: f"loom-test-{uuid.uuid4()}")
    channels: list[str] = field(default_factory=list)
    groups: list[str] = field(default_factory=list)
    tags: list[str] = field(default_factory=list)

    def send(self, method: str, path: str, body: object = None) -> dict:
        response = self.proxy.admin.request(method, f"/loom/api/admin/{path}", json=body)
        assert response.is_success, response.text
        return response.json()

    def channel(self, answer: str = "pong", model: str | None = None, **rules: object) -> str:
        form = {"name": f"secret-{answer}", "icon": "S", "provider": "openai", "key": "none", "rules": rules}
        channel = self.send("POST", "channels", form)["id"]
        self.channels.append(channel)
        self.send("POST", f"channels/{channel}/models", {"models": [{"name": model or self.model, "target": "gpt-4o"}]})
        self.proxy.admin.patch(
            f"/model/{self.served_by(channel)['id']}/update", json={"litellm_params": {"mock_response": answer}}
        ).raise_for_status()
        return channel

    def served_by(self, channel: str) -> dict:
        channels = self.send("GET", "channels")["items"]
        return next(item for item in channels if item["id"] == channel)["models"][0]

    def group(self, ratio: float, *channels: str, **options: object) -> str:
        form = {"name": f"loom-test-{uuid.uuid4()}", "ratio": ratio, "channels": channels, **options}
        self.groups.append(self.send("POST", "groups", form)["id"])
        self.tags.extend(options.get("tags", ()))
        return self.groups[-1]

    def key(self, user_id: str, *groups: str, **tags: list[str]) -> str:
        body = {"user_id": user_id, "metadata": {"loom_groups": {"groups": groups, "tags": tags}}}
        return self.proxy.admin.post("/key/generate", json=body).raise_for_status().json()["key"]

    def ask(self, key: str, model: str | None = None) -> httpx.Response:
        with self.proxy.as_key(key) as client:
            body = {"model": model or self.model, "messages": [{"role": "user", "content": "ping"}]}
            return client.post("/v1/chat/completions", json=body)

    def answer(self, key: str, model: str | None = None) -> str | int:
        response = self.ask(key, model)
        return response.json()["choices"][0]["message"]["content"] if response.is_success else response.status_code


@pytest.fixture
def shop(proxy: Proxy) -> Iterator[Shop]:
    opened = Shop(proxy)
    yield opened
    for group in opened.groups:
        opened.send("DELETE", f"groups/{group}")
    for channel in opened.channels:
        opened.send("DELETE", f"channels/{channel}")
    for tag in opened.tags:
        opened.send("DELETE", f"tags?name={tag}")


def test_the_group_that_answers_sets_the_price(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:
    user_id = new_user(None)
    down, up = shop.channel(DOWN), shop.channel("up")
    plain, cheap, dear = shop.group(1, up), shop.group(0.5, down), shop.group(3, up)

    def cost(*groups: str) -> float:
        before = proxy.balance(user_id)["spend"]
        assert shop.answer(shop.key(user_id, *groups)) == "up"
        time.sleep(0.5)
        return proxy.balance(user_id)["spend"] - before

    base = cost(plain)
    assert base > 0
    assert cost(cheap, dear) == pytest.approx(base * 3)
    assert cost(plain, dear) == pytest.approx(base)
    assert shop.answer(shop.key(user_id, cheap)) == 500


def test_users_see_groups_but_not_channels(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:
    user_id = new_user(None)
    channel = shop.channel("up")
    group = shop.group(2, channel)
    key = shop.key(user_id, group)
    response = shop.ask(key)
    assert response.headers["x-litellm-response-cost"]
    deployment = shop.served_by(channel)["id"]
    shown = [str(response.headers), response.text]
    with proxy.as_key(key) as user:
        for path in ("/model/info", "/v1/model/info", "/v2/model/info", "/model_group/info", "/health"):
            assert user.get(path).status_code == 403
            assert path == "/health" or proxy.admin.get(path).status_code == 200
        assert user.get("/spend/logs/v2").status_code == 403
        assert user.get("/health/liveliness").status_code == 200
        today = time.strftime("%Y-%m-%d", time.gmtime())
        span = {"start_date": f"{today}T00:00:00Z", "end_date": f"{today}T23:59:59Z"}
        deadline = time.time() + 30
        while not (logs := user.get("/loom/api/me/logs", params=span).raise_for_status().json())["total"]:
            assert time.time() < deadline, "the request never reached the log"
            time.sleep(1)
        charge = logs["data"][0]["metadata"]["spend_logs_metadata"]["loom_charge"]
        assert (charge["group"], charge["ratio"]) == (group, 2)
        models = user.get("/loom/api/me/models").json()["items"]
        offers = next(model for model in models if model["name"] == shop.model)["offers"]
        assert [offer["group"] for offer in offers] == [group]
        groups = user.get("/loom/api/me/groups").json()["items"]
        assert group in {item["id"] for item in groups}
        shown += [str(logs), str(models), str(groups)]
        shown.append(user.get("/loom/api/me/activity", params={"start_date": today, "end_date": today}).text)
    for secret in (channel, deployment, "secret-"):
        assert not [text for text in shown if secret in text]


def test_users_see_which_groups_failed_but_not_why(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:
    user_id = new_user(None)
    down, up = shop.channel(DOWN), shop.channel("up")
    first, second = shop.group(1, down, icon="brand:azure"), shop.group(2, up, icon="二")
    with proxy.as_key(shop.key(user_id, first, second)) as user:
        icons = {group["id"]: group["icon"] for group in user.get("/loom/api/me/groups").json()["items"]}
        assert (icons[first], icons[second]) == ("brand:azure", "二")
    assert shop.answer(shop.key(user_id, first, second)) == "up"
    refused = shop.ask(shop.key(user_id, first))
    assert refused.status_code == 500
    assert "litellm" not in refused.text.lower()
    assert "Groups: loom-test-" in refused.json()["error"]["message"]

    today = time.strftime("%Y-%m-%d", time.gmtime())
    span = {"start_date": f"{today}T00:00:00Z", "end_date": f"{today}T23:59:59Z"}
    with proxy.as_key(shop.key(user_id, first)) as user:
        deadline = time.time() + 30
        while (logs := user.get("/loom/api/me/logs", params=span).raise_for_status().json())["total"] < 2:
            assert time.time() < deadline, "the requests never reached the log"
            time.sleep(1)
    trails = {row["status"]: row["metadata"]["spend_logs_metadata"]["loom_trail"] for row in logs["data"]}
    assert [(step["group"], step["result"]) for step in trails["success"]] == [(first, "failed"), (second, "answered")]
    assert {(step["group"], step["code"]) for step in trails["failure"]} == {(first, 500)}
    for secret in (down, up, "secret-", "litellm.", shop.served_by(down)["id"], "deployment"):
        assert secret not in str(logs)

    span = {"start_date": f"{today} 00:00:00", "end_date": f"{today} 23:59:59", "user_id": user_id}
    rows = proxy.admin.get("/spend/logs/v2", params=span).raise_for_status().json()["data"]
    answered = next(row for row in rows if row["status"] == "success")["metadata"]["spend_logs_metadata"]["loom_trail"]
    assert [step["deployment"] for step in answered] == [shop.served_by(c)["id"] for c in (down, up)]


def test_a_closed_group_is_refused_everywhere(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:
    channel = shop.channel("up")
    closed, free = shop.group(1, channel, selectable=False), shop.group(1, channel)
    with signed_in(proxy) as (user_id, client):
        assert proxy.change(user_id, "topup", "1").status_code == 200
        key = client.post("/key/generate", json={"key_alias": f"loom-{uuid.uuid4()}"}).json()
        outsider = new_user(None)

        def choose(*groups: str) -> int:
            return client.patch(f"/loom/api/me/keys/{key['token']}", json={"groups": {"groups": groups}}).status_code

        def allow(**groups: bool) -> None:
            shop.send("PUT", "users/groups", {"user_id": user_id, "groups": groups})

        assert choose(closed) == 403
        assert shop.answer(shop.key(outsider, closed)) == 429
        assert choose(free) == 200
        assert shop.answer(key["key"]) == "up"
        allow(**{closed: True, free: False})
        assert shop.answer(key["key"]) == 429
        assert shop.answer(key["key"], shop.served_by(channel)["id"]) == 403
        assert choose(closed) == 200
        assert shop.answer(key["key"]) == "up"
        allow()
        assert shop.answer(key["key"]) == 429
        assert client.patch(f"/loom/api/me/keys/{key['token']}", json={"groups": None}).status_code == 200
        assert shop.answer(key["key"]) == 429, "neither group is automatic"


def test_administrators_use_closed_groups_without_limits(proxy: Proxy, shop: Shop) -> None:
    channel = shop.channel("up")
    closed = shop.group(2, channel, selectable=False)
    with signed_in(proxy) as (user_id, client):
        assert client.post("/loom/api/admin/session/uncap").status_code in (401, 403)
        proxy.admin.post("/user/update", json={"user_id": user_id, "user_role": "proxy_admin"}).raise_for_status()
        assert proxy.change(user_id, "unlimit").status_code == 200
        time.sleep(5.5)  # How long a worker may keep what it read about groups and administrators.
        offered = client.get("/loom/api/me/groups").raise_for_status().json()["items"]
        assert closed in {group["id"] for group in offered}
        made = {"key_alias": f"loom-{uuid.uuid4()}", "user_id": user_id}
        key = client.post("/key/generate", json=made).raise_for_status().json()
        body = {"groups": {"groups": [closed]}}
        assert client.patch(f"/loom/api/me/keys/{key['token']}", json=body).status_code == 200
        assert shop.answer(key["key"]) == "up"

        session = client.headers["Authorization"].removeprefix("Bearer ")
        cap = lambda: proxy.admin.get("/key/info", params={"key": session}).json()["info"]["max_budget"]  # noqa: E731
        assert cap() is not None
        assert client.post("/loom/api/admin/session/uncap").status_code == 200
        assert cap() is None
        body = {"model": shop.model, "messages": [{"role": "user", "content": "ping"}]}
        asked = client.post("/v1/chat/completions", json={**body, "metadata": {"loom_groups": {"groups": [closed]}}})
        assert asked.status_code == 200
        time.sleep(0.5)
        balance = client.get("/loom/api/me").json()["balance"]
        assert balance["limited"] is False
        assert balance["spend"] > 0


def test_a_tag_has_its_own_order(shop: Shop, new_user: NewUser) -> None:
    user_id = new_user(None)
    tag = f"tag{uuid.uuid4().hex[:8]}"
    tagged = f"loom-{tag.upper()}-model"
    first, second = shop.channel("first"), shop.channel("second")
    for channel, answer in ((first, "first"), (second, "second")):
        shop.send("POST", f"channels/{channel}/models", {"models": [{"name": tagged, "target": "gpt-4o"}]})
        models = next(c for c in shop.send("GET", "channels")["items"] if c["id"] == channel)["models"]
        model = next(m for m in models if m["name"] == tagged)
        change = {"litellm_params": {"mock_response": answer}}
        shop.proxy.admin.patch(f"/model/{model['id']}/update", json=change).raise_for_status()
    one, two = shop.group(1, first, tags=[tag]), shop.group(1, second, tags=[tag])
    key = shop.key(user_id, one, two, **{tag: [two, one]})
    assert shop.answer(key) == "first"
    assert shop.answer(key, tagged) == "second"


def test_keys_without_a_choice_use_automatic_groups(shop: Shop, new_user: NewUser) -> None:
    user_id = new_user(None)
    key = shop.proxy.key_for(user_id)
    later, sooner = shop.channel("later", priority=2), shop.channel("sooner", priority=1)
    assert shop.answer(key) == 429
    group = shop.group(1, later, sooner, automatic=True)
    assert shop.answer(key) == "sooner"
    shop.send("PUT", f"channels/{sooner}/enabled", {"enabled": False})
    assert shop.answer(key) == "later"
    shop.send("DELETE", f"channels/{later}")
    shop.channels.remove(later)
    items = shop.send("GET", "groups")["items"]
    assert next(item for item in items if item["id"] == group)["channels"] == [sooner]
    assert shop.answer(key) in (403, 429)
