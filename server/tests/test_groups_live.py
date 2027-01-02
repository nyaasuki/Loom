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
    tags_before: dict | None = None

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
        form = {
            "name": f"loom-test-{uuid.uuid4()}",
            "ratio": ratio,
            "channels": channels,
            "automatic": False,
            **options,
        }
        self.groups.append(self.send("POST", "groups", form)["id"])
        return self.groups[-1]

    def tag(self, name: str, keyword: str, markup: dict | None = None, was: str | None = None) -> None:
        """Puts a tag in front of the others, or in the place of the one it was before."""
        listed = self.send("GET", "tags")
        plain = [{field: tag[field] for field in ("name", "icon", "keywords", "markup")} for tag in listed["items"]]
        if self.tags_before is None:
            self.tags_before = {"items": plain, "other": listed["other"]}
        made = {"name": name, "keywords": [keyword], "markup": markup, "was": was}
        kept = [tag for tag in plain if tag["name"] not in (name, was)]
        self.send("PUT", "tags", {"items": [made, *kept], "other": listed["other"]})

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
    if opened.tags_before is not None:
        opened.send("PUT", "tags", opened.tags_before)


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
        span = {"since": f"{today}T00:00:00Z", "until": f"{today}T23:59:59Z"}
        deadline = time.time() + 30
        while not (logs := user.get("/loom/api/me/requests", params=span).raise_for_status().json())["total"]:
            assert time.time() < deadline, "the request never reached the log"
            time.sleep(1)
        charge = logs["items"][0]["charge"]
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
    span = {"since": f"{today}T00:00:00Z", "until": f"{today}T23:59:59Z"}
    with proxy.as_key(shop.key(user_id, first)) as user:
        deadline = time.time() + 30
        while (logs := user.get("/loom/api/me/requests", params=span).raise_for_status().json())["total"] < 2:
            assert time.time() < deadline, "the requests never reached the log"
            time.sleep(1)
    trails = {"failure" if row["failed"] else "success": row["steps"] for row in logs["items"]}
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
        assert shop.answer(shop.key(outsider, closed)) == 403
        assert choose(free) == 200
        assert shop.answer(key["key"]) == "up"
        allow(**{closed: True, free: False})
        assert shop.answer(key["key"]) == 403
        assert shop.answer(key["key"], shop.served_by(channel)["id"]) == 403
        assert choose(closed) == 200
        assert shop.answer(key["key"]) == "up"
        allow()
        assert shop.answer(key["key"]) == 403
        assert client.patch(f"/loom/api/me/keys/{key['token']}", json={"groups": None}).status_code == 200
        refused = shop.ask(key["key"])
        assert refused.status_code == 403, "neither group is automatic"
        assert "None of your groups offers this model" in refused.text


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


def test_each_tag_has_its_own_order_and_markup(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:
    user_id = new_user(None)
    tag = f"Tag{uuid.uuid4().hex[:8]}"
    tagged = f"loom-{tag.lower()}-model"
    first, second = shop.channel("first"), shop.channel("second")
    for channel, answer in ((first, "first"), (second, "second")):
        shop.send("POST", f"channels/{channel}/models", {"models": [{"name": tagged, "target": "gpt-4o"}]})
        models = next(c for c in shop.send("GET", "channels")["items"] if c["id"] == channel)["models"]
        model = next(m for m in models if m["name"] == tagged)
        change = {"litellm_params": {"mock_response": answer}}
        shop.proxy.admin.patch(f"/model/{model['id']}/update", json=change).raise_for_status()
    one, two = shop.group(1, first), shop.group(3, second)

    def cost(key: str, model: str, answer: str) -> float:
        before = proxy.balance(user_id)["spend"]
        assert shop.answer(key, model) == answer
        time.sleep(0.5)
        return proxy.balance(user_id)["spend"] - before

    plain = cost(shop.key(user_id, one), tagged, "first")
    shop.tag(tag, tag.lower(), {"percentage": 0.5, "fixed_amount": 0.001})
    groups = shop.send("GET", "groups")
    assert {"name": tag, "icon": ""} in groups["tags"]
    assert next(item for item in groups["items"] if item["id"] == one)["tags"] == [tag, ""]

    key = shop.key(user_id, one, two, **{tag: [two, one]})
    assert cost(key, shop.model, "first") == pytest.approx(plain)
    assert cost(key, tagged, "second") == pytest.approx((plain * 1.5 + 0.001) * 3)
    with proxy.as_key(key) as user:
        shown = next(m for m in user.get("/loom/api/me/models").json()["items"] if m["name"] == tagged)
        offers = {offer["group"]: offer for offer in shown["offers"]}
        assert shown["tag"] == tag
        assert offers[two]["fee"] == pytest.approx(0.003)
        assert offers[two]["input"] == pytest.approx(offers[one]["input"] * 3)

    shop.tag(f"{tag}-new", tag.lower(), was=tag)
    assert cost(key, tagged, "second") == pytest.approx(plain * 3), "the key keeps its order under the new name"


def test_an_order_for_everything_leaves_out_tags_it_has_no_group_for(shop: Shop, new_user: NewUser) -> None:
    user_id = new_user(None)
    word = f"kind{uuid.uuid4().hex[:8]}"
    shop.tag(word, word)
    old, new = shop.channel("old"), shop.channel("new", model=f"{word}-model")
    chosen = shop.group(1, old)
    key = shop.key(user_id, chosen)
    assert shop.answer(key) == "old"
    assert shop.answer(key, f"{word}-model") == 403
    shop.group(1, new, automatic=True)
    assert shop.answer(key, f"{word}-model") == "new"
    assert shop.answer(shop.key(user_id, chosen, **{word: [chosen]}), f"{word}-model") == 403


def test_a_shared_channel_gets_one_turn(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:
    user_id = new_user(None)
    down, up = shop.channel(DOWN), shop.channel("up")
    cheap, same, more = shop.group(1, down), shop.group(5, down), shop.group(2, down, up)
    key = shop.key(user_id, cheap, same, more)
    with proxy.as_key(key) as user:
        items = {item["id"]: item for item in user.get("/loom/api/me/groups").json()["items"]}
        for secret in (down, up, "secret-"):
            assert secret not in str(items)
    sources = {group: set(items[group]["sources"][""]) for group in (cheap, same, more)}
    assert sources[cheap] == sources[same]
    assert len(sources[more] - sources[cheap]) == 1
    assert shop.answer(key) == "up"
    deadline = time.time() + 30
    today = time.strftime("%Y-%m-%d", time.gmtime())
    span = {"since": f"{today}T00:00:00Z", "until": f"{today}T23:59:59Z"}
    with proxy.as_key(key) as user:
        while not (logs := user.get("/loom/api/me/requests", params=span).raise_for_status().json())["total"]:
            assert time.time() < deadline, "the request never reached the log"
            time.sleep(1)
    steps = logs["items"][0]["steps"]
    assert [(step["group"], step["result"]) for step in steps] == [(cheap, "failed"), (more, "answered")]
    assert logs["items"][0]["charge"]["ratio"] == 2


def test_new_groups_are_used_by_keys_without_a_choice(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:
    user_id = new_user(None)
    key = shop.proxy.key_for(user_id)
    later, sooner = shop.channel("later"), shop.channel("sooner")
    assert shop.answer(key) == 403
    form = {"name": f"loom-test-{uuid.uuid4()}", "channels": [sooner, later]}
    group = shop.send("POST", "groups", form)["id"]
    shop.groups.append(group)
    assert shop.answer(key) == "sooner"
    shop.send("PUT", f"groups/{group}", {**form, "channels": [later, sooner]})
    assert shop.answer(key) == "later"
    shop.send("PUT", f"groups/{group}", {**form, "together": [later]})
    assert {shop.answer(key) for _ in range(20)} == {"sooner", "later"}
    shop.send("PUT", f"channels/{sooner}/enabled", {"enabled": False})
    assert shop.answer(key) == "later"
    shop.send("DELETE", f"channels/{later}")
    shop.channels.remove(later)
    listed = next(item for item in shop.send("GET", "groups")["items"] if item["id"] == group)
    assert (listed["channels"], listed["automatic"]) == ([sooner], True)
    assert shop.answer(key) in (400, 403)


def test_a_closed_group_names_who_may_use_it(shop: Shop, new_user: NewUser) -> None:
    member, outsider, barred = new_user(None), new_user(None), new_user(None)
    form = {"name": f"loom-test-{uuid.uuid4()}", "channels": [shop.channel("up")], "selectable": False}
    group = shop.send("POST", "groups", {**form, "members": [member]})["id"]
    shop.groups.append(group)
    shop.send("PUT", "users/groups", {"user_id": barred, "groups": {group: False}})
    answers = lambda: [shop.answer(shop.key(user, group)) for user in (member, outsider, barred)]  # noqa: E731
    assert answers() == ["up", 403, 403]
    shop.send("PUT", f"groups/{group}", form)
    assert answers() == ["up", 403, 403], "without members they stay as they are"
    shop.send("PUT", f"groups/{group}", {**form, "members": [outsider]})
    assert answers() == [403, "up", 403]
    assert next(g for g in shop.send("GET", "groups")["items"] if g["id"] == group)["members"] == [outsider]


def test_one_price_holds_for_a_name_in_every_channel(proxy: Proxy, shop: Shop) -> None:
    channels = [shop.channel("one"), shop.channel("two")]
    official = shop.served_by(channels[0])["input"]
    price = {"input": 1e-6, "output": 2e-6}
    shop.send("PUT", "models/price", {"name": shop.model, "price": price})
    channels.append(shop.channel("three"))
    for channel in channels:
        model = shop.served_by(channel)
        assert (model["own_price"], model["input"], model["output"]) == (True, 1e-6, 2e-6)
    shop.send("PUT", "models/price", {"name": shop.model, "price": None})
    assert [(m["own_price"], m["input"]) for m in map(shop.served_by, channels)] == [(False, official)] * 3
    refused = proxy.admin.put("/loom/api/admin/models/price", json={"name": "no-such-model", "price": price})
    assert refused.status_code == 404


def test_markups_by_provider_are_converted(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:
    """The model is OpenAI's, next to one of another provider under the same tag, so its price would change."""
    user_id, word = new_user(None), f"kind{uuid.uuid4().hex[:8]}"
    shop.tag(word, word)
    channel = shop.channel("up", model=f"{word}-a")
    other = {"name": "secret-other", "provider": "groq", "key": "none"}
    shop.channels.append(shop.send("POST", "channels", other)["id"])
    shop.send("POST", f"channels/{shop.channels[-1]}/models", {"models": [{"name": f"{word}-b", "target": "x"}]})
    key = shop.key(user_id, shop.group(1, channel))

    def cost() -> float:
        before = proxy.balance(user_id)["spend"]
        assert shop.answer(key, f"{word}-a") == "up"
        time.sleep(0.5)
        return proxy.balance(user_id)["spend"] - before

    plain = cost()
    margins = {"openai": 0.5, "groq": 1.0}
    proxy.admin.patch("/config/cost_margin_config", json=margins).raise_for_status()
    time.sleep(5)
    mine = [change for change in shop.send("GET", "tags")["changes"] if change["model"].startswith(word)]
    assert [(c["before"]["percentage"], c["after"]["percentage"]) for c in mine] == [(0.5, 1)]
    assert cost() == pytest.approx(plain * 1.5), "what was set before holds until an administrator agrees"
    assert shop.send("POST", "tags/convert") == {"converted": True}
    assert cost() == pytest.approx(plain * 2)
    assert shop.send("GET", "tags")["changes"] == []
    assert shop.send("POST", "tags/convert") == {"converted": False}
