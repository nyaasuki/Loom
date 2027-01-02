"""Channels that take over their provider's models, against a running proxy. The provider is a small server in here."""

import json
import os
import threading
import time
from collections.abc import Iterator
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import psycopg
import pytest
from conftest import Proxy

from loom_server.migrate import libpq_url

HOST = os.getenv("LOOM_TEST_HOST", "127.0.0.1")


class Provider:
    """Lists models to whoever brings the right key."""

    def __init__(self) -> None:
        self.models: list[str] = []
        provider = self

        class Answers(BaseHTTPRequestHandler):
            def do_GET(self) -> None:  # noqa: N802
                right = self.headers["Authorization"] == "Bearer right" and self.path == "/v1/models"
                listed = {"object": "list", "data": [{"id": name, "object": "model"} for name in provider.models]}
                body = json.dumps(listed if right else {"error": {"message": "Incorrect API key"}}).encode()
                self.send_response(200 if right else 401)
                self.send_header("Content-Length", str(len(body)))
                self.end_headers()
                self.wfile.write(body)

            def log_message(self, *_: object) -> None:
                pass

        self.server = ThreadingHTTPServer(("0.0.0.0", 0), Answers)
        threading.Thread(target=self.server.serve_forever, daemon=True).start()
        self.address = f"http://{HOST}:{self.server.server_port}/v1"


class Channel:
    def __init__(self, proxy: Proxy, provider: Provider, key: str = "right") -> None:
        self.proxy = proxy
        form = {"name": "loom-test-following", "provider": "openai", "key": key, "address": provider.address}
        self.id = proxy.admin.post("/loom/api/admin/channels", json=form).raise_for_status().json()["id"]

    def read(self) -> dict:
        items = self.proxy.admin.get("/loom/api/admin/channels").raise_for_status().json()["items"]
        return next(item for item in items if item["id"] == self.id)

    def models(self) -> dict[str, str | None]:
        """What each model is switched off for. "on" when it is not."""
        return {m["name"]: m["paused"] or "off" if m["blocked"] else "on" for m in self.read()["models"]}

    def model(self, name: str) -> dict:
        return next(model for model in self.read()["models"] if model["name"] == name)

    def add(self, *names: str) -> None:
        body = {"models": [{"name": name, "target": name} for name in names]}
        self.proxy.admin.post(f"/loom/api/admin/channels/{self.id}/models", json=body).raise_for_status()

    def follow(self, automatic: bool = True) -> dict:
        path = f"/loom/api/admin/channels/{self.id}/follow"
        return self.proxy.admin.put(path, json={"enabled": automatic}).raise_for_status().json()

    def becomes(self, expected: dict[str, str]) -> None:
        """Makes the channel due, and waits until the proxy's background work has brought it here."""
        with psycopg.connect(libpq_url(os.environ["DATABASE_URL"]), autocommit=True) as database:
            change = "UPDATE loom.channel_follow SET checked_at = now() - interval '7 hours' WHERE channel_id = %s"
            database.execute(change, (self.id,))
        deadline = time.time() + 30
        while (found := self.models()) != expected:
            assert time.time() < deadline, f"{found} never became {expected}"
            time.sleep(0.5)


@pytest.fixture
def provider() -> Iterator[Provider]:
    opened = Provider()
    yield opened
    opened.server.shutdown()


@pytest.fixture
def channel(proxy: Proxy, provider: Provider) -> Iterator[Channel]:
    opened = Channel(proxy, provider)
    yield opened
    proxy.admin.delete(f"/loom/api/admin/channels/{opened.id}").raise_for_status()


def test_reads_what_the_provider_offers(proxy: Proxy, provider: Provider, channel: Channel) -> None:
    provider.models = ["gpt-4o", "own-model", "gpt-*"]
    path = f"/loom/api/admin/channels/{channel.id}/offered-models"
    items = proxy.admin.get(path).raise_for_status().json()["items"]
    assert items == [{"target": "gpt-4o", "priced": True}, {"target": "own-model", "priced": False}]
    assert channel.models() == {}
    provider.models = []
    assert proxy.admin.get(path).status_code == 502


def test_a_refusal_is_told_and_does_not_turn_following_on(proxy: Proxy, provider: Provider) -> None:
    channel = Channel(proxy, provider, key="wrong")
    path = f"/loom/api/admin/channels/{channel.id}"
    for refused in (
        proxy.admin.get(f"{path}/offered-models"),
        proxy.admin.put(f"{path}/follow", json={"enabled": True}),
    ):
        assert refused.status_code == 502
        assert "Incorrect API key" in refused.json()["detail"]
    assert channel.read()["follow"] is None
    proxy.admin.delete(path).raise_for_status()


def test_an_empty_channel_takes_everything_and_then_keeps_up(
    proxy: Proxy, provider: Provider, channel: Channel
) -> None:
    provider.models = ["gpt-4o", "gpt-4o-mini", "own-model"]
    made = channel.follow()
    assert made == {"added": provider.models, "unpriced": ["own-model"], "paused": [], "resumed": []}
    assert channel.models() == {"gpt-4o": "on", "gpt-4o-mini": "on", "own-model": "unpriced"}

    # One is dropped, one is new, and one that an administrator removed stays away.
    proxy.admin.post("/model/delete", json={"id": channel.model("gpt-4o-mini")["id"]}).raise_for_status()
    provider.models = ["gpt-4o-mini", "gpt-4.1", "own-model"]
    channel.becomes({"gpt-4o": "gone", "own-model": "unpriced", "gpt-4.1": "on"})
    follow = channel.read()["follow"]
    assert (follow["automatic"], follow["error"]) == (True, "")
    assert follow["changes"] == {"added": ["gpt-4.1"], "unpriced": [], "paused": ["gpt-4o"], "resumed": []}

    # An administrator sets a price, and the dropped one returns.
    price = {"litellm_params": {"input_cost_per_token": 1e-6, "output_cost_per_token": 2e-6}}
    proxy.admin.patch(f"/model/{channel.model('own-model')['id']}/update", json=price).raise_for_status()
    provider.models = ["gpt-4o", "gpt-4.1", "own-model"]
    channel.becomes({"gpt-4o": "on", "own-model": "on", "gpt-4.1": "on"})

    # An empty list is a fault of the provider, not a reason to switch everything off.
    provider.models = []
    channel.becomes({"gpt-4o": "on", "own-model": "on", "gpt-4.1": "on"})
    deadline = time.time() + 30
    while not channel.read()["follow"]["error"]:
        assert time.time() < deadline, "the failure was never told"
        time.sleep(0.5)
    assert set(channel.models().values()) == {"on"}


def test_a_channel_with_models_keeps_its_choice(proxy: Proxy, provider: Provider, channel: Channel) -> None:
    channel.add("gpt-4o", "not-in-the-list")
    provider.models = ["gpt-4o", "gpt-4o-mini"]
    assert channel.follow()["added"] == []
    assert channel.models() == {"gpt-4o": "on", "not-in-the-list": "on"}
    provider.models = ["gpt-4.1"]
    channel.becomes({"gpt-4o": "gone", "not-in-the-list": "on", "gpt-4.1": "on"})

    # Switched on again by an administrator, it stays on although the provider does not list it.
    proxy.admin.patch(f"/model/{channel.model('gpt-4o')['id']}/update", json={"blocked": False}).raise_for_status()
    provider.models = ["gpt-4.1", "gpt-4.1-mini"]
    channel.becomes({"gpt-4o": "on", "not-in-the-list": "on", "gpt-4.1": "on", "gpt-4.1-mini": "on"})

    channel.follow(False)
    assert channel.read()["follow"]["automatic"] is False
