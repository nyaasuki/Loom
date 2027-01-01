"""Mail, password resets and balance notices against a running proxy, which sends them to this process."""

import json
import os
import re
import time
import uuid
from collections.abc import Iterator
from contextlib import contextmanager
from email.message import EmailMessage

import httpx
import psycopg
import pytest
from conftest import Proxy
from outside import HOST, mail_server, web_server
from test_console_live import eventually
from test_live import registration, signed_in

from loom_server.migrate import libpq_url

SITE = "https://loom.example.com"


@pytest.fixture
def inbox(proxy: Proxy) -> Iterator[list[EmailMessage]]:
    with mail_server() as (port, received), settings(proxy, site_url=SITE):
        server = {"host": HOST, "port": port, "security": "none", "sender": "loom@example.com", "sender_name": "织布机"}
        proxy.admin.put("/loom/api/admin/mail", json=server).raise_for_status()
        try:
            yield received
        finally:
            proxy.admin.delete("/loom/api/admin/mail").raise_for_status()


@contextmanager
def settings(proxy: Proxy, **changed: object) -> Iterator[None]:
    before = proxy.admin.get("/loom/api/admin/settings").raise_for_status().json()
    proxy.admin.put("/loom/api/admin/settings", json=changed).raise_for_status()
    try:
        yield
    finally:
        restored = {name: before[name] for name in changed}
        proxy.admin.put("/loom/api/admin/settings", json=restored).raise_for_status()


def mail_to(inbox: list[EmailMessage], address: str) -> EmailMessage:
    return eventually(lambda: next((m for m in inbox if m["To"] == address), None), 30)


def address_of(proxy: Proxy, user_id: str) -> str:
    users = proxy.admin.get("/loom/api/admin/users", params={"search": user_id}).json()["items"]
    return users[0]["user_email"]


def test_the_mail_server_keeps_its_password(proxy: Proxy, inbox: list[EmailMessage]) -> None:
    proxy.admin.post("/loom/api/admin/mail/test", json={"to": "me@example.com"}).raise_for_status()
    assert mail_to(inbox, "me@example.com")["From"] == "织布机 <loom@example.com>"
    server = proxy.admin.get("/loom/api/admin/mail").json()
    form = {name: server[name] for name in ("host", "port", "security", "username", "sender", "sender_name")}

    def save(**change: object) -> httpx.Response:
        return proxy.admin.put("/loom/api/admin/mail", json={**form, **change})

    assert save(password="mail-secret").json()["has_password"] is True
    assert "mail-secret" not in proxy.admin.get("/loom/api/admin/mail").text
    with psycopg.connect(libpq_url(os.environ["DATABASE_URL"])) as db:
        assert db.execute("SELECT password FROM loom.mail_server").fetchone()[0] not in ("", "mail-secret")
    assert save().json()["has_password"] is True
    assert save(host="elsewhere.example.com").status_code == 422
    assert save(sender_name="a\r\nBcc: all@example.com").status_code == 422
    assert save(port=1, password="").status_code == 200
    assert proxy.admin.post("/loom/api/admin/mail/test", json={"to": "me@example.com"}).status_code == 502
    assert "refused" in proxy.admin.get("/loom/api/admin/mail").json()["failure"]


def test_a_forgotten_password_is_reset_once(proxy: Proxy, inbox: list[EmailMessage]) -> None:
    with signed_in(proxy) as (user_id, client), httpx.Client(base_url=proxy.admin.base_url, timeout=60) as visitor:
        email = address_of(proxy, user_id)
        assert visitor.get("/loom/api/features").json()["password_reset"] is True

        def forgot(address: str) -> tuple[int, str]:
            response = visitor.post("/loom/api/password/forgot", json={"email": address})
            return response.status_code, response.text

        nobody = f"{uuid.uuid4()}@example.com"
        assert forgot(nobody) == forgot(email.upper()) == forgot(email)
        text = mail_to(inbox, email).get_content()
        token = re.search(rf"{SITE}/loom/reset-password#(\S+)", text)[1]
        time.sleep(1)
        assert [m["To"] for m in inbox].count(email) == 1, "asking twice within a minute sends one mail"
        assert not [m for m in inbox if m["To"] == nobody]

        def reset(password: str, used: str = token) -> int:
            return visitor.post("/loom/api/password/reset", json={"token": used, "password": password}).status_code

        password = f"Reset-{uuid.uuid4()}"
        assert reset("short") == 400
        assert reset(password, "made-up") == 410
        assert reset(password) == 200
        assert reset(password) == 410
        assert client.get("/loom/api/me").status_code == 401, "other sessions end"
        assert visitor.post("/v2/login", json={"username": email, "password": password}).status_code == 200


def test_registration_can_require_a_code_sent_by_mail(proxy: Proxy, inbox: list[EmailMessage]) -> None:
    email = f"loom-test-{uuid.uuid4()}@example.com"
    with settings(proxy, verify_email=True), registration(proxy, "open") as visitor:
        assert visitor.get("/loom/api/features").json()["email_code"] is True

        def register(code: str) -> httpx.Response:
            account = {"email": email, "password": f"Own-{uuid.uuid4()}", "email_code": code}
            return visitor.post("/loom/api/register", json=account)

        def ask(address: str = email) -> int:
            return visitor.post("/loom/api/register/email-code", json={"email": address}).status_code

        assert register("").status_code == 403
        assert ask() == 200
        assert ask() == 429
        code = re.search(r"\d{6}", mail_to(inbox, email).get_content())[0]
        wrong = f"{(int(code) + 1) % 1_000_000:06}"
        for _ in range(4):
            assert register(wrong).status_code == 403
        created = register(code)
        assert created.status_code == 200
        try:
            assert register(code).status_code == 403, "a code works once"
        finally:
            proxy.admin.post("/user/delete", json={"user_ids": [created.json()["user_id"]]}).raise_for_status()


def test_a_low_balance_is_announced_once_per_drop(proxy: Proxy, inbox: list[EmailMessage]) -> None:
    with signed_in(proxy) as (user_id, _), web_server() as (url, hooks):
        email = address_of(proxy, user_id)
        with settings(proxy, low_balance_threshold=5, notify_emails=["boss@example.com"], webhook_url=f"{url}/hook"):
            proxy.admin.post("/loom/api/admin/webhook/test").raise_for_status()

            def told() -> list[str]:
                return [m["Subject"] for m in inbox if m["To"] == email]

            def hooked() -> list[str]:
                users = (user for hook in hooks for user in json.loads(hook["body"]).get("users", ()))
                return [user["level"] for user in users if user["user_id"] == user_id]

            time.sleep(5)
            assert told() == [], "a new account without money is not low"
            proxy.change(user_id, "topup", "4")
            eventually(lambda: told() == ["余额不足提醒"] and hooked() == ["low"], 90)
            proxy.change(user_id, "clear")
            eventually(lambda: told() == ["余额不足提醒", "余额已用完"] and hooked() == ["low", "empty"], 90)
            digests = [m.get_content() for m in inbox if m["To"] == "boss@example.com"]
            assert any(email in digest and "4.00" in digest for digest in digests)
            time.sleep(5)
            assert len(told()) == 2
