"""Tells users, team managers and administrators once when a balance runs low, and once more when it runs out."""

import logging
from collections.abc import Awaitable, Mapping
from typing import Final

import httpx
from fastapi import HTTPException

from loom_server import mail, settings, upstream
from loom_server.settings import LoomSettings, WebhookFormat
from loom_server.upstream import Row

_log: Final = logging.getLogger("loom")
_AT_ONCE: Final = 200

# Forgets users whose balance is fine again, so that the next drop is announced.
_RECOVERED: Final = """
DELETE FROM loom.balance_notice n USING "LiteLLM_UserTable" u LEFT JOIN loom.user_setting p USING (user_id)
WHERE u.user_id = n.user_id AND (u.max_budget IS NULL OR u.max_budget - u.spend
      >= GREATEST(COALESCE(p.low_balance_threshold, ($1::text)::numeric)::float8, 0.00000001))
RETURNING n.user_id
"""

# Claims each user for this worker. Accounts that never had money are not low, just new.
_CLAIM: Final = """
WITH low AS (
    SELECT u.user_id, u.user_email, u.user_alias, (u.max_budget - u.spend)::float8 AS available,
           COALESCE(p.low_balance_threshold, ($1::text)::numeric)::float8 AS threshold,
           COALESCE(p.balance_mail, true) AS balance_mail,
           CASE WHEN u.max_budget - u.spend <= 0 THEN 'empty' ELSE 'low' END AS level
    FROM "LiteLLM_UserTable" u LEFT JOIN loom.user_setting p USING (user_id)
    WHERE u.max_budget IS NOT NULL
      AND (u.max_budget > 0
           OR EXISTS (SELECT 1 FROM loom.balance_entry e WHERE e.user_id = u.user_id AND e.amount > 0))
      AND (u.max_budget - u.spend <= 0
           OR u.max_budget - u.spend < COALESCE(p.low_balance_threshold, ($1::text)::numeric)::float8)
      AND NOT EXISTS (SELECT 1 FROM loom.balance_notice n WHERE n.user_id = u.user_id
                      AND (n.level = 'empty' OR u.max_budget - u.spend > 0))
    LIMIT $2::int
), claimed AS (
    INSERT INTO loom.balance_notice (user_id, level) SELECT user_id, level FROM low
    ON CONFLICT (user_id) DO UPDATE SET level = EXCLUDED.level, sent_at = now()
    WHERE balance_notice.level <> EXCLUDED.level RETURNING user_id
)
SELECT low.* FROM low JOIN claimed USING (user_id)
"""

# Teams follow the console's own threshold.
_TEAM_RECOVERED: Final = """
DELETE FROM loom.team_balance_notice n WHERE NOT EXISTS (
    SELECT 1 FROM "LiteLLM_TeamTable" t WHERE t.team_id = n.team_id
    AND t.max_budget - t.spend < GREATEST(($1::text)::float8, 0.00000001))
RETURNING team_id
"""
_CLAIM_TEAMS: Final = """
WITH low AS (
    SELECT t.team_id, t.team_alias AS team_name, (t.max_budget - t.spend)::float8 AS available,
           ($1::text)::float8 AS threshold, CASE WHEN t.max_budget - t.spend <= 0 THEN 'empty' ELSE 'low' END AS level,
           (SELECT COALESCE(jsonb_agg(u.user_email), '[]') FROM loom.team_member m
            JOIN "LiteLLM_UserTable" u USING (user_id) LEFT JOIN loom.user_setting p USING (user_id)
            WHERE m.team_id = t.team_id AND m.role = 'manager' AND u.user_email IS NOT NULL
              AND COALESCE(p.balance_mail, true)) AS managers
    FROM "LiteLLM_TeamTable" t
    WHERE EXISTS (SELECT 1 FROM loom.team_balance_entry e WHERE e.team_id = t.team_id AND e.amount > 0)
      AND (t.max_budget - t.spend <= 0 OR t.max_budget - t.spend < ($1::text)::float8)
      AND NOT EXISTS (SELECT 1 FROM loom.team_balance_notice n WHERE n.team_id = t.team_id
                      AND (n.level = 'empty' OR t.max_budget - t.spend > 0))
    LIMIT $2::int
), claimed AS (
    INSERT INTO loom.team_balance_notice (team_id, level) SELECT team_id, level FROM low
    ON CONFLICT (team_id) DO UPDATE SET level = EXCLUDED.level, sent_at = now()
    WHERE team_balance_notice.level <> EXCLUDED.level RETURNING team_id
)
SELECT low.* FROM low JOIN claimed USING (team_id)
"""


async def announce() -> None:
    wanted: Final = await settings.read_settings()
    by_mail: Final = await mail.ready()
    if not (by_mail and (wanted.notify_users or wanted.notify_emails)) and not wanted.webhook_url:
        return
    threshold: Final = str(wanted.low_balance_threshold)
    await upstream.query(_RECOVERED, threshold)
    await upstream.query(_TEAM_RECOVERED, threshold)
    users: Final = await upstream.query(_CLAIM, threshold, _AT_ONCE)
    teams: Final = await upstream.query(_CLAIM_TEAMS, threshold, _AT_ONCE)
    if not users and not teams:
        return
    if by_mail and wanted.notify_users:
        link: Final = await mail.link("")
        for user in users:
            if user["user_email"] and user["balance_mail"]:
                await _try(mail.send(str(user["user_email"]), _subject(user), _for_user(user, link)))
        for team in teams:
            for address in upstream.parsed(team["managers"]):
                await _try(mail.send(address, f"团队{_subject(team)}", _for_manager(team, link)))
    summary: Final = "\n".join((*map(_line, users), *map(_team_line, teams)))
    if by_mail:
        counts: Final = (f"{len(users)} 位用户" if users else "", f"{len(teams)} 个团队" if teams else "")
        for address in wanted.notify_emails:
            await _try(mail.send(address, f"{'、'.join(filter(None, counts))}余额不足", f"{summary}\n"))
    if wanted.webhook_url:
        told: Final = {"users": [_public(user) for user in users], "teams": [_public_team(team) for team in teams]}
        await _try(call_webhook(wanted, "balance.low", summary, told))


async def _try(sending: Awaitable[None]) -> None:
    """One bad address must not keep the others from hearing."""
    try:
        await sending
    except (HTTPException, httpx.HTTPError) as error:
        _log.warning("Loom could not deliver a balance notice: %s", getattr(error, "detail", error))


def _public(user: Row) -> Row:
    return {name: user[name] for name in ("user_id", "user_email", "user_alias", "available", "threshold", "level")}


def _public_team(team: Row) -> Row:
    return {name: team[name] for name in ("team_id", "team_name", "available", "threshold", "level")}


def _subject(user: Row) -> str:
    return "余额已用完" if user["level"] == "empty" else "余额不足提醒"


def _for_user(user: Row, link: str) -> str:
    state: Final = (
        "你的余额已经用完，充值之前请求会被拒绝。"
        if user["level"] == "empty"
        else f"你的余额还剩 ${user['available']:.2f}，低于提醒线 ${user['threshold']:.2f}。"
    )
    return f"{state}\n\n打开控制台查看：{link}\n\n不想再收到提醒，可以在“账户”里关闭。\n"


def _for_manager(team: Row, link: str) -> str:
    state: Final = (
        "的余额已经用完，充值之前团队密钥的请求会被拒绝。"
        if team["level"] == "empty"
        else f"的余额还剩 ${team['available']:.2f}，低于提醒线 ${team['threshold']:.2f}。"
    )
    return f"团队“{team['team_name']}”{state}\n\n团队余额由管理员充值。打开控制台查看：{link}\n"


def _team_line(team: Row) -> str:
    return _line({"user_alias": f"团队“{team['team_name']}”", **team})


def _line(user: Row) -> str:
    name: Final = user["user_alias"] or user["user_email"] or user["user_id"]
    return f"{name}：已用完" if user["level"] == "empty" else f"{name}：剩余 ${user['available']:.2f}"


def _body(style: WebhookFormat, event: str, text: str, data: Mapping[str, object]) -> Mapping[str, object]:
    match style:
        case "feishu":
            return {"msg_type": "text", "content": {"text": text}}
        case "dingtalk" | "wecom":
            return {"msgtype": "text", "text": {"content": text}}
        case "slack":
            return {"text": text}
        case "json":
            return {"event": event, "text": text, **data}


async def call_webhook(wanted: LoomSettings, event: str, text: str, data: Mapping[str, object]) -> None:
    titled: Final = f"Loom 余额提醒\n{text}"
    async with httpx.AsyncClient(timeout=15) as client:
        response: Final = await client.post(wanted.webhook_url, json=_body(wanted.webhook_format, event, titled, data))
    response.raise_for_status()


async def test_webhook() -> None:
    wanted: Final = await settings.read_settings()
    if not wanted.webhook_url:
        raise HTTPException(409, "No webhook is set up")
    try:
        await call_webhook(wanted, "test", "收到这条消息，说明提醒地址已经设置好了。", {})
    except httpx.HTTPError as error:
        raise HTTPException(502, f"The webhook did not accept the message. {type(error).__name__}: {error}") from error
