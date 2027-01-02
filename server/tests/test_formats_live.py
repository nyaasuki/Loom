"""Requests in Google's format and to decision models, against a running proxy and a stand-in for the providers.

LiteLLM keeps less about these requests than about a chat, so what they pay and what the log says is tested apart.
"""

import json
import time
import uuid
from collections.abc import Callable, Iterator

import httpx
import pytest
from conftest import Proxy
from outside import web_server
from test_groups_live import Shop, shop  # noqa: F401

NewUser = Callable[..., str]
TALK = {"contents": [{"role": "user", "parts": [{"text": "ping"}]}]}
STATE = {"state": "ping", "questions": {"ok": {"type": "noul", "instructions": "ok?"}}}
INPUT = {"input": "ping", "questions": [{"type": "predicate", "name": "ok", "instructions": "ok?"}]}


def provider(_: str, path: str, __: bytes) -> object:
    if "GenerateContent" not in path and "generateContent" not in path:
        usage = {"input_tokens": 1_000_000, "output_tokens": 0}
        return {"model": "d1", "answers": {"ok": {"type": "noul", "noul": 0.9}}, "usage": usage}
    talk = {
        "candidates": [{"content": {"parts": [{"text": "pong"}], "role": "model"}, "finishReason": "STOP", "index": 0}],
        "usageMetadata": {"promptTokenCount": 1000, "candidatesTokenCount": 500, "totalTokenCount": 1500},
        "modelVersion": "gemini-3.5-flash",
        "responseId": uuid.uuid4().hex,
    }
    return f"data: {json.dumps(talk)}\r\n\r\n".encode() if "stream" in path else talk


@pytest.fixture
def address() -> Iterator[str]:
    with web_server(provider) as (url, _):
        yield url


def channel(shop: Shop, address: str, code: str, target: str) -> None:  # noqa: F811
    form = {"name": "secret", "icon": "S", "provider": code, "key": "none", "address": address, "rules": {}}
    shop.channels.append(shop.send("POST", "channels", form)["id"])
    shop.send("POST", f"channels/{shop.channels[-1]}/models", {"models": [{"name": shop.model, "target": target}]})
    # A price of its own, so that the test does not depend on the table.
    model = shop.served_by(shop.channels[-1])["id"]
    price = {"litellm_params": {"input_cost_per_token": 1e-6, "output_cost_per_token": 2e-6}}
    shop.proxy.admin.patch(f"/model/{model}/update", json=price).raise_for_status()


def logged(user: httpx.Client) -> dict:
    today = time.strftime("%Y-%m-%d", time.gmtime())
    span = {"since": f"{today}T00:00:00Z", "until": f"{today}T23:59:59Z"}
    deadline = time.time() + 30
    while not (found := user.get("/loom/api/me/requests", params=span).raise_for_status().json())["items"]:
        assert time.time() < deadline, "the request never reached the log"
        time.sleep(1)
    return found["items"][0]


@pytest.mark.parametrize(
    ("code", "target", "path", "body", "price"),
    [
        ("gemini", "gemini-3.5-flash", "/v1beta/models/{}:generateContent", TALK, 0.002),
        ("gemini", "gemini-3.5-flash", "/v1/models/{}:streamGenerateContent?alt=sse", TALK, 0.002),
        ("typesafe", "d1", "/v1/systemone", STATE, 1),
        ("typesafe", "d1", "/v1/decisions", INPUT, 1),
    ],
)
def test_the_group_sets_the_price_in_every_format(
    shop: Shop,  # noqa: F811
    new_user: NewUser,
    address: str,
    code: str,
    target: str,
    path: str,
    body: dict,
    price: float,
) -> None:
    channel(shop, address, code, target)
    group = shop.group(3, shop.channels[0])
    with shop.proxy.as_key(shop.key(new_user(None), group)) as user:
        response = user.post(path.format(shop.model), json={"model": shop.model, **body})
        assert response.is_success, response.text
        row = logged(user)
    assert row["spend"] == pytest.approx(price * 3)
    assert (row["charge"]["group"], row["charge"]["ratio"]) == (group, 3)
    assert [(step["group"], step["result"]) for step in row["steps"]] == [(group, "answered")]


@pytest.mark.parametrize(
    ("code", "target", "path", "body"),
    [
        ("openai", "gpt-4o", "/v1/messages", {"max_tokens": 9, "messages": [{"role": "user", "content": "ping"}]}),
        ("openai", "gpt-4o", "/v1/responses", {"input": "ping"}),
        ("typesafe", "d1", "/v1/systemone", STATE),
    ],
)
def test_a_failure_names_its_group_in_every_format(
    shop: Shop,  # noqa: F811
    new_user: NewUser,
    code: str,
    target: str,
    path: str,
    body: dict,
) -> None:
    channel(shop, "http://127.0.0.1:9", code, target)  # where nothing listens
    group = shop.group(1, shop.channels[0])
    with shop.proxy.as_key(shop.key(new_user(None), group)) as user:
        assert user.post(path, json={"model": shop.model, **body}).status_code >= 400
        steps = logged(user)["steps"]
    assert {(step["group"], step["result"]) for step in steps} == {(group, "failed")}


def test_google_libraries_find_the_models(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:  # noqa: F811
    key = shop.key(new_user(None), shop.group(1, shop.channel("up")))
    name = f"models/{shop.model}"
    with httpx.Client(base_url=proxy.admin.base_url, timeout=60) as anyone:
        held = {"headers": {"x-goog-api-key": key}}
        for path, sent in (
            ("/v1/models", held),
            ("/v1beta/models", held),
            ("/v1beta/models", {"params": {"key": key}}),
        ):
            models = anyone.get(path, **sent).raise_for_status().json()["models"]
            assert name in {model["name"] for model in models}
        assert anyone.get(f"/v1/{name}", **held).json()["name"] == name
        assert anyone.get("/v1/models/unknown", **held).status_code == 404
        assert anyone.get("/v1beta/models").status_code == 401
        assert anyone.get("/v1/models", headers={"Authorization": f"Bearer {key}"}).json()["object"] == "list"
