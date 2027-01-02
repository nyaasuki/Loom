"""Teams against a running proxy: one balance, its members, and keys that spend it."""

import json
import uuid
from collections.abc import Callable, Iterator

import httpx
import pytest
from conftest import Proxy
from outside import web_server
from test_console_live import eventually, today
from test_groups_live import NewUser, Shop, shop  # noqa: F401  # shop is a fixture
from test_live import signed_in
from test_mail_live import settings

Change = Callable[..., httpx.Response]


@pytest.fixture
def team(proxy: Proxy) -> Iterator[str]:
    created = proxy.admin.post("/loom/api/admin/teams", json={"name": f"loom-test-{uuid.uuid4()}"})
    team_id = created.raise_for_status().json()["id"]
    yield team_id
    proxy.admin.delete(f"/loom/api/admin/teams/{team_id}")


@pytest.fixture
def change(proxy: Proxy, team: str) -> Change:
    def send(kind: str, amount: str = "0", key: str | None = None) -> httpx.Response:
        headers = {"Idempotency-Key": key or str(uuid.uuid4())}
        body = {"kind": kind, "amount": amount}
        return proxy.admin.post(f"/loom/api/admin/teams/{team}/balance", headers=headers, json=body)

    return send


def join(proxy: Proxy, team: str, client: httpx.Client, role: str = "member") -> None:
    email = client.get("/loom/api/me").json()["email"]
    added = proxy.admin.post(f"/loom/api/teams/{team}/members", json={"email": email.upper(), "role": role})
    assert added.status_code == 200, added.text


def new_key(client: httpx.Client, team: str, **form: object) -> dict[str, str]:
    response = client.post(f"/loom/api/teams/{team}/keys", json={"key_alias": f"loom-{uuid.uuid4()}", **form})
    assert response.status_code == 200, response.text
    return response.json()


def test_a_team_key_spends_only_the_teams_balance(
    proxy: Proxy,
    shop: Shop,  # noqa: F811
    team: str,
    change: Change,
) -> None:
    group = shop.group(3, shop.channel("up"))
    with signed_in(proxy) as (user_id, client):
        assert client.get(f"/loom/api/teams/{team}").status_code == 404
        join(proxy, team, client)
        key = new_key(client, team, groups={"groups": [group]})
        assert shop.answer(key["key"]) == 422, "a new team has no money"
        repeated = str(uuid.uuid4())
        assert [change("topup", "2", repeated).status_code, change("topup", "2", repeated).status_code] == [200, 200]
        assert shop.answer(key["key"]) == "up"

        def spent() -> float:
            return client.get(f"/loom/api/teams/{team}").json()["balance"]["spend"]

        eventually(lambda: spent() > 0)
        assert proxy.balance(user_id)["spend"] == 0
        assert client.get(f"/loom/api/teams/{team}").json()["balance"]["full"] == 2

        query = {**today(), "team_id": team}
        eventually(
            lambda: (
                proxy.admin.get("/loom/api/admin/requests", params={**query, "result": "answered"}).json()["total"] == 1
            )
        )
        row = proxy.admin.get("/loom/api/admin/requests", params={**query, "result": "answered"}).json()["items"][0]
        assert (row["user_id"], row["team_id"], row["charge"]["ratio"]) == (user_id, team, 3)
        assert row["spend"] == pytest.approx(spent())
        mine = client.get("/loom/api/me/requests", params={**today(), "result": "answered"}).json()["items"]
        assert [item["team_id"] for item in mine] == [team]
        own = client.get("/loom/api/me/requests", params={**today(), "own_balance": True}).json()
        assert own["total"] == 0, "the team paid"
        top = client.get(f"/loom/api/teams/{team}/requests/ranking", params={**today(), "by": "user"}).json()["items"]
        assert [item["id"] for item in top] == [user_id]
        ranked = proxy.admin.get("/loom/api/admin/requests/ranking", params={**query, "by": "team"}).json()["items"]
        assert ranked[0]["id"] == team
        assert ranked[0]["name"].startswith("loom-test-")

        assert change("clear").json()["balance_after"] == 0
        assert shop.answer(key["key"]) == 422
        assert change("unlimit").status_code == 200
        assert shop.answer(key["key"]) == "up"
        assert change("limit").status_code == 200
        kinds = [item["kind"] for item in client.get(f"/loom/api/teams/{team}/ledger").json()["items"]]
        assert kinds == ["limit", "unlimit", "clear", "topup"]
        proxy.admin.patch(f"/loom/api/admin/teams/{team}", json={"blocked": True}).raise_for_status()
        assert shop.answer(key["key"]) in (401, 403)


def test_members_manage_their_own_keys_and_managers_everyones(
    proxy: Proxy,
    shop: Shop,  # noqa: F811
    team: str,
    change: Change,
) -> None:
    channel = shop.channel("up")
    free, closed = shop.group(1, channel), shop.group(1, channel, selectable=False)
    assert change("topup", "5").status_code == 200
    with signed_in(proxy) as (member_id, member), signed_in(proxy) as (manager_id, manager):
        join(proxy, team, member)
        join(proxy, team, manager, "manager")
        theirs, own = new_key(member, team, groups={"groups": [free]}), new_key(manager, team)

        def tokens(client: httpx.Client) -> set[str]:
            return {key["token"] for key in client.get(f"/loom/api/teams/{team}/keys").json()["items"]}

        assert tokens(member) == {theirs["token"]}
        assert tokens(manager) == {theirs["token"], own["token"]}
        path = f"/loom/api/teams/{team}"
        assert member.delete(f"{path}/keys/{own['token']}").status_code == 404
        assert member.patch(f"{path}/keys/{theirs['token']}", json={"key_alias": "新名字"}).status_code == 200
        assert manager.patch(f"{path}/keys/{theirs['token']}", json={"max_budget": 1}).status_code == 200
        assert manager.patch(f"{path}/keys/{theirs['token']}", json={"max_budget": 9}).status_code == 400
        changed = next(k for k in member.get(f"{path}/keys").json()["items"])
        assert (changed["key_alias"], changed["max_budget"], changed["user_id"]) == ("新名字", 1, member_id)
        assert changed["groups"]["groups"] == [free], "the other settings stay"

        refused = {"key_alias": "closed", "groups": {"groups": [closed]}}
        assert member.post(f"{path}/keys", json=refused).status_code == 403
        sneaky = shop.proxy.admin.post(
            "/key/generate",
            json={"team_id": team, "metadata": {"loom_member": member_id, "loom_groups": {"groups": [closed]}}},
        ).json()["key"]
        assert shop.answer(sneaky) == 403, "a closed group stays closed for a team's key"

        assert member.post(f"{path}/members", json={"email": "a@example.com"}).status_code == 403
        assert manager.post(f"{path}/members", json={"email": "nobody@example.com"}).status_code == 404
        assert member.put(f"{path}/members/{member_id}", json={"role": "manager"}).status_code == 403
        assert member.post(f"/loom/api/admin/teams/{team}/balance", json={}).status_code in (401, 403)
        assert member.post("/key/generate", json={"team_id": team}).status_code in (400, 401, 403)
        assert member.get("/loom/api/me/teams").json()["items"][0]["role"] == "member"

        with proxy.as_key(theirs["key"]) as application:
            for hidden in ("/model/info", f"{path}/keys", "/loom/api/me/teams"):
                assert application.get(hidden).is_error, hidden
        mine = member.post("/key/generate", json={"key_alias": f"loom-{uuid.uuid4()}"}).json()["key"]
        with proxy.as_key(mine) as application:
            assert application.post(f"{path}/keys", json={"key_alias": "x"}).status_code == 403

        assert shop.answer(theirs["key"]) == "up"
        assert manager.delete(f"{path}/members/{member_id}").status_code == 200
        assert shop.answer(theirs["key"]) == 401
        assert member.get(path).status_code == 404
        assert manager.delete(f"{path}/members/{manager_id}").status_code == 200, "anyone may leave"


def test_deleting_an_account_or_team_ends_its_team_keys(
    proxy: Proxy,
    shop: Shop,  # noqa: F811
    team: str,
    change: Change,
    new_user: NewUser,
) -> None:
    shop.group(1, shop.channel("up"), automatic=True)
    assert change("topup", "5").status_code == 200
    with signed_in(proxy) as (_, staying):
        with signed_in(proxy) as (_, leaving):
            join(proxy, team, leaving)
            orphan = new_key(leaving, team)["key"]
            assert shop.answer(orphan) == "up"
        join(proxy, team, staying)
        kept = new_key(staying, team)["key"]
        eventually(lambda: shop.answer(orphan) == 401)
        assert shop.answer(kept) == "up"
        assert proxy.admin.delete(f"/loom/api/admin/teams/{team}").status_code == 200
        assert shop.answer(kept) == 401
        assert staying.get("/loom/api/me/teams").json()["items"] == []


def test_a_teams_low_balance_is_announced(proxy: Proxy, team: str, change: Change) -> None:
    with web_server() as (url, hooks), settings(proxy, low_balance_threshold=5, webhook_url=f"{url}/hook"):

        def levels() -> list[str]:
            teams = (told for hook in hooks for told in json.loads(hook["body"]).get("teams", ()))
            return [told["level"] for told in teams if told["team_id"] == team]

        change("topup", "4")
        eventually(lambda: levels() == ["low"], 90)
        change("clear")
        eventually(lambda: levels() == ["low", "empty"], 90)
