"""Rankings, announcements and the record of what administrators change, against a running proxy."""

import uuid
from datetime import UTC, datetime, timedelta

from conftest import Proxy
from test_console_live import eventually, today
from test_groups_live import NewUser, Shop, shop  # noqa: F401  # shop is a fixture
from test_live import signed_in
from test_mail_live import settings


def test_rankings_count_each_name_on_its_own(proxy: Proxy, shop: Shop, new_user: NewUser) -> None:  # noqa: F811
    """Both models have the same target, which LiteLLM's daily totals cannot tell apart."""
    user_id = new_user(None)
    channel, second = shop.channel("up"), f"loom-test-{uuid.uuid4()}"
    shop.channel("other", model=second)
    group = shop.group(2, *shop.channels)
    key = shop.key(user_id, group)
    assert [shop.answer(key), shop.answer(key), shop.answer(key, second)] == ["up", "up", "other"]
    with proxy.as_key(key) as user:

        def ranked(by: str) -> dict[str, int]:
            page = user.get("/loom/api/me/requests/ranking", params={**today(), "by": by}).raise_for_status().json()
            return {item["id"]: item["requests"] for item in page["items"]}

        eventually(lambda: ranked("model") == {shop.model: 2, second: 1})
        assert ranked("group") == {group: 3}
        assert user.get("/loom/api/me/requests/ranking", params={**today(), "by": "channel"}).status_code == 422
    query = {**today(), "user_id": user_id}
    for by, expected in {"user": user_id, "channel": channel, "provider": "openai"}.items():
        page = proxy.admin.get("/loom/api/admin/requests/ranking", params={**query, "by": by}).json()
        top = page["items"][0]
        assert (top["id"], top["spend"] > 0) == (expected, True), by


def test_announcements_show_in_their_time_and_stay_unread(proxy: Proxy) -> None:
    now = datetime.now(UTC)
    made: list[int] = []

    def announce(**form: object) -> int:
        response = proxy.admin.post("/loom/api/admin/announcements", json={"title": str(uuid.uuid4()), **form})
        made.append(response.raise_for_status().json()["id"])
        return made[-1]

    with signed_in(proxy) as (_, client):
        try:
            shown = announce(body="**维护**", pinned=True)
            announce(starts_at=(now + timedelta(hours=1)).isoformat())
            announce(starts_at=(now - timedelta(hours=2)).isoformat(), ends_at=(now - timedelta(hours=1)).isoformat())

            def mine() -> dict[int, bool]:
                items = client.get("/loom/api/me/announcements").raise_for_status().json()["items"]
                return {item["id"]: item["seen"] for item in items if item["id"] in made}

            assert mine() == {shown: False}
            client.post("/loom/api/me/announcements/seen").raise_for_status()
            assert mine() == {shown: True}
            proxy.admin.put(f"/loom/api/admin/announcements/{shown}", json={"title": "改过"}).raise_for_status()
            assert mine() == {shown: False}
            assert client.post("/loom/api/admin/announcements", json={"title": "x"}).status_code in (401, 403)
        finally:
            for announcement in made:
                proxy.admin.delete(f"/loom/api/admin/announcements/{announcement}").raise_for_status()
        assert mine() == {}
        with settings(proxy, guide="先看这里", site_url="https://loom.example.com/"):
            assert client.get("/loom/api/me/guide").json() == {
                "base_url": "https://loom.example.com",
                "text": "先看这里",
            }


def test_changes_by_administrators_are_recorded_without_secrets(proxy: Proxy, new_user: NewUser) -> None:
    user_id = new_user(0)
    secret = f"secret-{uuid.uuid4()}"
    proxy.change(user_id, "topup", "5")
    proxy.change(user_id, "deduct", "50")
    proxy.admin.post("/user/update", json={"user_id": user_id, "user_alias": "小岛", "password": secret + "A1!"})
    channel = {"name": "记录测试", "provider": "openai", "key": secret}
    created = proxy.admin.post("/loom/api/admin/channels", json=channel).raise_for_status().json()["id"]
    proxy.admin.delete(f"/loom/api/admin/channels/{created}").raise_for_status()
    with signed_in(proxy) as (own_id, client):
        client.post("/key/generate", json={"key_alias": secret}).raise_for_status()
        assert client.get("/loom/api/admin/operations").status_code in (401, 403)

    def recorded(**query: object) -> list[dict]:
        return proxy.admin.get("/loom/api/admin/operations", params=query).raise_for_status().json()["items"]

    mine = recorded(target=user_id)
    assert [item["action"] for item in mine] == ["POST /user/update", "POST /loom/api/admin/balance", "POST /user/new"][
        : len(mine)
    ]
    assert mine[0]["details"] == {"user_id": user_id, "user_alias": "小岛"}
    assert "password" in mine[0]["fields"]
    assert mine[1]["details"]["amount"] == "5"
    latest = recorded(page_size=20)
    assert secret not in str(latest)
    actions = [item["action"] for item in latest]
    assert f"DELETE /loom/api/admin/channels/{created}" in actions
    assert "POST /loom/api/admin/channels" in actions
    assert not [item for item in latest if item["action"].startswith("POST /credentials")], "only the outer request"
    assert own_id not in {item["operator_id"] for item in latest}
