"""Sends mail through the administrator's SMTP server. Everything that needs mail stays hidden until one is set."""

import asyncio
import smtplib
import ssl
from dataclasses import dataclass, field
from email.headerregistry import Address
from email.message import EmailMessage
from email.utils import formatdate, make_msgid
from typing import Final, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from loom_server import settings, upstream
from loom_server.settings import Email
from loom_server.upstream import Row

_TIMEOUT: Final = 20
_ONE_LINE: Final = r"^[^\r\n]*$"

Security = Literal["tls", "starttls", "none"]

_SAVE: Final = """
INSERT INTO loom.mail_server (host, port, security, username, password, sender, sender_name)
VALUES ($1, $2::int, $3, $4, $5, $6, $7)
ON CONFLICT (singleton) DO UPDATE
SET host = EXCLUDED.host, port = EXCLUDED.port, security = EXCLUDED.security, username = EXCLUDED.username,
    password = EXCLUDED.password, sender = EXCLUDED.sender, sender_name = EXCLUDED.sender_name,
    failed_at = NULL, failure = NULL, updated_at = now()
RETURNING host
"""


class MailForm(BaseModel):
    """A null password keeps the stored one, as long as the server and account stay the same."""

    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)

    host: str = Field(min_length=1, max_length=253, pattern=r"^[A-Za-z0-9.:_-]+$")
    port: int = Field(ge=1, le=65535)
    security: Security = "tls"
    username: str = Field(default="", max_length=320)
    password: str | None = Field(default=None, max_length=1000, repr=False)
    sender: Email
    sender_name: str = Field(default="", max_length=100, pattern=_ONE_LINE)


class MailTest(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    to: Email


@dataclass(frozen=True, slots=True)
class Server:
    host: str
    port: int
    security: Security
    username: str
    password: str = field(repr=False)
    sender: str
    sender_name: str


async def _stored() -> Row | None:
    rows: Final = await upstream.query(
        "SELECT host, port, security, username, password, sender, sender_name, failed_at, failure FROM loom.mail_server"
    )
    return rows[0] if rows else None


async def shown() -> Row:
    """What the settings page may see. The password never leaves the server."""
    stored: Final = await _stored()
    if stored is None:
        return {"configured": False}
    return {
        "configured": True,
        **{k: v for k, v in stored.items() if k != "password"},
        "has_password": bool(stored["password"]),
    }


async def save(form: MailForm) -> None:
    before: Final = await _stored()
    if form.password is not None:
        password = upstream.encrypted(form.password) if form.password else ""
    else:
        # Otherwise someone could have the stored password sent to a server of their own.
        same: Final = before is not None and (before["host"], before["username"]) == (form.host, form.username)
        if before is not None and before["password"] and not same:
            raise HTTPException(422, "Enter the password again when you change the server or the account")
        password = str(before["password"]) if before is not None else ""
    await upstream.query(
        _SAVE, form.host, form.port, form.security, form.username, password, form.sender, form.sender_name
    )


async def forget() -> None:
    await upstream.query("DELETE FROM loom.mail_server RETURNING host")


async def ready() -> bool:
    """Links in mail need the site's address. It can't come from the request, whose Host header anyone can forge."""
    return bool((await settings.read_settings()).site_url) and await _stored() is not None


async def link(path: str) -> str:
    return f"{(await settings.read_settings()).site_url.rstrip('/')}/loom/{path}"


async def send(to: str, subject: str, text: str) -> None:
    stored: Final = await _stored()
    if stored is None:
        raise HTTPException(409, "No mail server is set up")
    server: Final = Server(
        host=str(stored["host"]),
        port=int(str(stored["port"])),
        security=stored["security"],
        username=str(stored["username"]),
        password=upstream.decrypted(str(stored["password"])) if stored["password"] else "",
        sender=str(stored["sender"]),
        sender_name=str(stored["sender_name"]),
    )
    try:
        await asyncio.to_thread(deliver, server, compose(server, to, subject, text))
    except (OSError, smtplib.SMTPException) as error:
        reason: Final = f"{type(error).__name__}: {error}"[:500]
        await upstream.query("UPDATE loom.mail_server SET failed_at = now(), failure = $1 RETURNING host", reason)
        raise HTTPException(502, f"The mail server did not accept the message. {reason}") from error
    if stored["failure"]:
        await upstream.query("UPDATE loom.mail_server SET failed_at = NULL, failure = NULL RETURNING host")


def compose(server: Server, to: str, subject: str, text: str) -> EmailMessage:
    message: Final = EmailMessage()
    message["From"] = Address(server.sender_name, addr_spec=server.sender)
    message["To"] = Address(addr_spec=to)
    message["Subject"] = subject
    message["Date"] = formatdate()
    message["Message-ID"] = make_msgid(domain=server.sender.rpartition("@")[2])
    message["Auto-Submitted"] = "auto-generated"
    message.set_content(text)
    return message


def deliver(server: Server, message: EmailMessage) -> None:
    context: Final = ssl.create_default_context()
    connect: Final = (
        smtplib.SMTP_SSL(server.host, server.port, timeout=_TIMEOUT, context=context)
        if server.security == "tls"
        else smtplib.SMTP(server.host, server.port, timeout=_TIMEOUT)
    )
    with connect as smtp:
        if server.security == "starttls":
            smtp.starttls(context=context)
        if server.username:
            smtp.login(server.username, server.password)
        smtp.send_message(message)
