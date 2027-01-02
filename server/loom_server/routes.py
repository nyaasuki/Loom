from dataclasses import asdict
from typing import Annotated, Final, Literal

from fastapi import APIRouter, Depends, Header, HTTPException, Query, Request
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from loom_server import (
    accounts,
    announcements,
    balance,
    channels,
    checks,
    following,
    groups,
    keys,
    mail,
    notices,
    operations,
    passwords,
    payments,
    pricing,
    redeem,
    registration,
    requests,
    routing,
    settings,
    tags,
    teams,
    upstream,
    usage,
)
from loom_server.upstream import Row, call_as, require_admin

router: Final = APIRouter(prefix="/loom/api", tags=["loom"])

Page = Annotated[int, Query(ge=1)]
PageSize = Annotated[int, Query(ge=1, le=200)]
Admin = Annotated[str, Depends(require_admin)]

_USERS: Final = f"""
WITH matching AS (
    SELECT u.user_id, u.user_email, u.user_alias, u.user_role, u.created_at, u.spend, u.max_budget,
           u.models, u.rpm_limit::int8 AS rpm_limit, u.tpm_limit::int8 AS tpm_limit,
           u.max_budget - u.spend AS available,
           COALESCE((SELECT jsonb_object_agg(a.group_id, a.allowed) FROM loom.group_access a
                     WHERE a.user_id = u.user_id), '{{}}') AS groups,
           {balance.full_of(balance.USERS)} AS "full", p.low_balance_threshold::float8 AS low_balance_threshold
    FROM "LiteLLM_UserTable" u LEFT JOIN loom.user_setting p ON p.user_id = u.user_id
    WHERE ($1::text = '' OR u.user_id ILIKE '%' || $1 || '%' OR u.user_email ILIKE '%' || $1 || '%'
           OR u.user_alias ILIKE '%' || $1 || '%')
      AND ($2::text = 'all' OR ($2 = 'unlimited' AND u.max_budget IS NULL)
           OR ($2 = 'low' AND u.max_budget - u.spend < COALESCE(p.low_balance_threshold, ($3::text)::numeric)::float8))
)
SELECT m.*, count(*) OVER ()::int AS total,
       (SELECT count(*)::int FROM "LiteLLM_VerificationToken" k
        WHERE k.user_id = m.user_id AND k.team_id IS DISTINCT FROM 'litellm-dashboard') AS key_count
FROM matching m
ORDER BY CASE WHEN $2 = 'low' THEN m.available END ASC NULLS LAST, m.created_at DESC, m.user_id
LIMIT $4::int OFFSET $5::int
"""

_TOTALS: Final = """
SELECT count(*)::int AS users,
       count(*) FILTER (WHERE max_budget IS NULL)::int AS unlimited_users,
       count(*) FILTER (
           WHERE max_budget - spend < COALESCE(low_balance_threshold, ($1::text)::numeric)::float8
       )::int AS low_balance_users,
       COALESCE(sum(GREATEST(max_budget - spend, 0)), 0)::float8 AS available,
       COALESCE(sum(spend), 0)::float8 AS spend
FROM "LiteLLM_UserTable" LEFT JOIN loom.user_setting USING (user_id)
"""

_OWNERLESS_KEYS: Final = """
SELECT count(*)::int AS keys FROM "LiteLLM_VerificationToken"
WHERE user_id IS NULL AND team_id IS NULL AND blocked IS NOT TRUE
"""


class SettingsChange(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    low_balance_threshold: float | None = Field(default=None, ge=0, le=1_000_000)
    registration: settings.Registration | None = None
    site_url: settings.Url | None = None
    verify_email: bool | None = None
    notify_users: bool | None = None
    notify_emails: tuple[settings.Email, ...] | None = Field(default=None, max_length=20)
    webhook_url: settings.Url | None = None
    webhook_format: settings.WebhookFormat | None = None
    guide: str | None = Field(default=None, max_length=50_000)
    model_check_hours: int | None = Field(default=None, ge=0, le=720)
    off_peak_prices: bool | None = None


class Code(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    code: str = Field(min_length=1, max_length=100)


class ModelChannel(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    channel: str = Field(min_length=1, max_length=100)


class KeyGroups(BaseModel):
    """Null returns to the administrator's order."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    groups: routing.Choice | None


class PriceSchedule(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    hours: int | None = Field(ge=1, le=720)


async def current_user(request: Request) -> Row:
    """LiteLLM closes unknown routes to non-admins, so identity comes from its own self-service endpoint."""
    return (await call_as(request, "GET", "/v2/user/info")).json()


Caller = Annotated[Row, Depends(current_user)]


@router.get("/me")
async def me(request: Request, caller: Caller) -> Row:
    user_id: Final = str(caller["user_id"])
    await accounts.note_session(request)
    return {
        "user_id": user_id,
        "email": caller["user_email"],
        "alias": caller["user_alias"],
        "role": caller["user_role"],
        "models": caller["models"],
        **await accounts.reminder(user_id),
        "balance": asdict(await balance.read_balance(user_id)),
    }


@router.patch("/me")
async def change_me(request: Request, caller: Caller, change: accounts.OwnSettings) -> Row:
    await accounts.change_own(request, str(caller["user_id"]), change)
    return {"user_id": caller["user_id"]}


@router.get("/me/sessions")
async def my_sessions(request: Request, caller: Caller) -> Row:
    return await accounts.sessions(request, str(caller["user_id"]))


@router.delete("/me/sessions")
async def end_my_other_sessions(request: Request, caller: Caller) -> Row:
    return {"ended": await accounts.end_other_sessions(request, str(caller["user_id"]))}


@router.delete("/me/sessions/{session}")
async def end_my_session(caller: Caller, session: str) -> Row:
    await accounts.end_session(str(caller["user_id"]), session)
    return {"ended": 1}


@router.get("/me/ledger")
async def my_ledger(
    caller: Caller,
    kind: balance.EntryKind | None = None,
    since: AwareDatetime | None = None,
    until: AwareDatetime | None = None,
    page: Page = 1,
    page_size: PageSize = 20,
) -> Row:
    wanted: Final = balance.LedgerFilter(user_id=str(caller["user_id"]), kind=kind, since=since, until=until)
    return _without_operator(await balance.ledger(wanted, page, page_size))


@router.post("/me/redeem")
async def redeem_code(caller: Caller, body: Code) -> Row:
    entry: Final = await redeem.redeem(str(caller["user_id"]), body.code)
    return {"amount": entry["amount"], "balance_after": entry["balance_after"]}


@router.get("/me/payments")
async def my_payments(caller: Caller, page: Page = 1, page_size: PageSize = 20) -> Row:
    return await payments.listed(str(caller["user_id"]), None, page, page_size)


@router.post("/me/payments")
async def start_payment(caller: Caller, wanted: payments.TopUp) -> Row:
    return await payments.start(caller, wanted)


@router.post("/me/payments/{payment}/refresh")
async def refresh_my_payment(caller: Caller, payment: str) -> Row:
    return await payments.refresh(payment, str(caller["user_id"]))


@router.get("/me/models")
async def my_models(request: Request, caller: Caller) -> Row:
    """What each group charges for a model. LiteLLM's own list shows what it costs the operator."""
    offers: Final = (await call_as(request, "GET", "/model_group/info")).json()["data"]
    plan: Final = await routing.plan()
    configured: Final = tuple(
        pricing.sold(pricing.configured_model(entry), plan) for entry in await upstream.deployments(request.app)
    )
    return {"items": pricing.offered_models(offers, configured, plan, str(caller["user_id"]))}


@router.get("/me/groups")
async def my_groups(caller: Caller) -> Row:
    return await groups.offered(str(caller["user_id"]))


@router.get("/me/requests")
async def my_requests(caller: Caller, wanted: Annotated[requests.OwnPage, Query()]) -> Row:
    return await requests.listed(wanted, wanted.scope(str(caller["user_id"])), view="user")


@router.get("/me/requests/latest")
async def my_latest_requests(caller: Caller, wanted: Annotated[requests.Newer, Query()]) -> Row:
    return await requests.latest(wanted, requests.Scope(person=str(caller["user_id"])), view="user")


@router.get("/me/requests/over-time")
async def my_requests_over_time(caller: Caller, wanted: Annotated[requests.OwnParts, Query()]) -> Row:
    return await requests.over_time(wanted, wanted.scope(str(caller["user_id"])))


@router.get("/me/requests/ranking")
async def my_ranking(caller: Caller, wanted: Annotated[requests.OwnRanking, Query()]) -> Row:
    return await requests.ranking(wanted, wanted.scope(str(caller["user_id"])))


@router.get("/me/announcements")
async def my_announcements(caller: Caller) -> Row:
    return await announcements.current(str(caller["user_id"]))


@router.post("/me/announcements/seen")
async def see_announcements(caller: Caller) -> Row:
    await announcements.mark_seen(str(caller["user_id"]))
    return {"seen": True}


@router.get("/me/guide")
async def guide(_: Caller) -> Row:
    """base_url is null until an administrator enters the site's address. The page then uses its own."""
    current: Final = await settings.read_settings()
    return {"base_url": current.site_url.rstrip("/") or None, "text": current.guide}


@router.get("/me/requests/by-group")
async def my_requests_by_group(caller: Caller, key: str | None = None) -> Row:
    return await requests.by_group(str(caller["user_id"]), key)


@router.get("/me/activity")
async def my_activity(request: Request, caller: Caller, wanted: Annotated[usage.Span, Query()]) -> Row:
    return await usage.own_activity(request.app, str(caller["user_id"]), wanted)


@router.patch("/me/keys/{token}")
async def change_my_key(request: Request, caller: Caller, token: str, change: keys.KeyChange) -> Row:
    await keys.change_own_key(request, str(caller["user_id"]), token, change)
    return {"token": token}


@router.get("/me/teams")
async def my_teams(caller: Caller) -> Row:
    return await teams.mine(str(caller["user_id"]))


async def _seat(request: Request, caller: Caller, team_id: str) -> teams.Seat:
    return await teams.seat(request, caller, team_id)


async def _seat_to_change(request: Request, caller: Caller, team_id: str) -> teams.Seat:
    return await teams.seat_to_change(request, caller, team_id)


Seat = Annotated[teams.Seat, Depends(_seat)]
SeatToChange = Annotated[teams.Seat, Depends(_seat_to_change)]


@router.get("/teams/{team_id}")
async def team(seat: Seat) -> Row:
    return await teams.shown(seat)


@router.post("/teams/{team_id}/members")
async def add_team_member(seat: SeatToChange, member: teams.NewMember) -> Row:
    return await teams.add_member(seat, member)


@router.put("/teams/{team_id}/members/{user_id}")
async def set_team_role(seat: SeatToChange, user_id: str, wanted: teams.RoleChange) -> Row:
    await teams.set_role(seat, user_id, wanted)
    return {"user_id": user_id}


@router.delete("/teams/{team_id}/members/{user_id}")
async def remove_team_member(request: Request, seat: SeatToChange, user_id: str) -> Row:
    await teams.remove_member(request.app, seat, user_id)
    return {"user_id": user_id}


@router.get("/teams/{team_id}/keys")
async def team_keys(seat: Seat) -> Row:
    return await teams.team_keys(seat)


@router.post("/teams/{team_id}/keys")
async def create_team_key(request: Request, seat: SeatToChange, form: teams.NewKey) -> Row:
    return await teams.create_key(request, seat, form)


@router.patch("/teams/{team_id}/keys/{token}")
async def change_team_key(request: Request, seat: SeatToChange, token: str, change: keys.KeyChange) -> Row:
    await teams.change_key(request, seat, token, change)
    return {"token": token}


@router.delete("/teams/{team_id}/keys/{token}")
async def delete_team_key(request: Request, seat: SeatToChange, token: str) -> Row:
    await teams.delete_key(request.app, seat, token)
    return {"token": token}


@router.get("/teams/{team_id}/ledger")
async def team_ledger(seat: Seat, page: Page = 1, page_size: PageSize = 20) -> Row:
    return _without_operator(await balance.team_ledger(seat.team_id, page, page_size))


@router.get("/teams/{team_id}/requests")
async def team_requests(seat: Seat, wanted: Annotated[requests.WantedPage, Query()]) -> Row:
    return await requests.listed(wanted, seat.scope(), view="team")


@router.get("/teams/{team_id}/requests/latest")
async def latest_team_requests(seat: Seat, wanted: Annotated[requests.Newer, Query()]) -> Row:
    return await requests.latest(wanted, seat.scope(), view="team")


@router.get("/teams/{team_id}/requests/over-time")
async def team_requests_over_time(seat: Seat, wanted: Annotated[requests.WantedParts, Query()]) -> Row:
    return await requests.over_time(wanted, seat.scope())


@router.get("/teams/{team_id}/requests/ranking")
async def team_ranking(seat: Seat, wanted: Annotated[requests.TeamRanking, Query()]) -> Row:
    return await requests.ranking(wanted, seat.scope())


@router.get("/registration")
async def registration_mode() -> Row:
    return {"mode": (await settings.read_settings()).registration}


@router.get("/features")
async def features() -> Row:
    """What the sign-in pages should offer. Open to visitors."""
    return {
        "registration": (await settings.read_settings()).registration,
        "email_code": await registration.must_verify_email(),
        "password_reset": await mail.ready(),
        "payments": await payments.offered(),
    }


@router.post("/register/email-code")
async def send_email_code(request: Request, asked: registration.CodeRequest) -> Row:
    await registration.send_email_code(request, asked)
    return {"sent": True}


@router.post("/password/forgot")
async def forgot_password(request: Request, asked: passwords.Forgotten) -> Row:
    await passwords.forgot(request, asked)
    return {"sent": True}


@router.post("/password/reset")
async def reset_password(wanted: passwords.NewPassword) -> Row:
    await passwords.reset(wanted)
    return {"changed": True}


@router.post("/payments/stripe", include_in_schema=False)
async def stripe_webhook(request: Request, stripe_signature: Annotated[str, Header()] = "") -> Row:
    await payments.receive(await request.body(), stripe_signature)
    return {"received": True}


@router.post("/register")
async def register(request: Request, account: registration.NewAccount) -> Row:
    return await registration.register(request, account)


def _without_operator(page: Row) -> Row:
    hidden: Final = {"operator_id", "idempotency_key", "total"}
    return {**page, "items": [{k: v for k, v in item.items() if k not in hidden} for item in page["items"]]}


@router.get("/admin/overview")
async def overview(request: Request, _: Admin) -> Row:
    threshold: Final = (await settings.read_settings()).low_balance_threshold
    totals: Final = (await upstream.query(_TOTALS, str(threshold)))[0]
    ownerless: Final = (await upstream.query(_OWNERLESS_KEYS))[0]
    models: Final = await _configured_models(request)
    return {
        **totals,
        "low_balance_threshold": threshold,
        "gaps": {
            "team_keys_skip_balance": not upstream.team_keys_use_balance(),
            "ownerless_keys": ownerless["keys"],
            "unpriced_models_refused": upstream.unpriced_models_refused(),
            "unpriced_models": sorted({str(model["name"]) for model in models if not model["priced"]}),
        },
    }


@router.get("/admin/requests")
async def all_requests(_: Admin, wanted: Annotated[requests.AdminPage, Query()]) -> Row:
    return await requests.listed(wanted, wanted.scope(), view="admin")


@router.get("/admin/requests/latest")
async def all_latest_requests(_: Admin, wanted: Annotated[requests.Newer, Query()]) -> Row:
    return await requests.latest(wanted, requests.Scope(), view="admin")


@router.get("/admin/requests/over-time")
async def all_requests_over_time(_: Admin, wanted: Annotated[requests.AdminParts, Query()]) -> Row:
    return await requests.over_time(wanted, wanted.scope())


@router.get("/admin/requests/ranking")
async def ranking(_: Admin, wanted: Annotated[requests.AdminRanking, Query()]) -> Row:
    return await requests.ranking(wanted, wanted.scope())


@router.get("/admin/announcements")
async def all_announcements(_: Admin, page: Page = 1, page_size: PageSize = 20) -> Row:
    return await announcements.listed(page, page_size)


@router.post("/admin/announcements")
async def announce(operator: Admin, wanted: announcements.Announcement) -> Row:
    return await announcements.add(wanted, operator)


@router.put("/admin/announcements/{announcement_id}")
async def change_announcement(_: Admin, announcement_id: int, wanted: announcements.Announcement) -> Row:
    return await announcements.change(announcement_id, wanted)


@router.delete("/admin/announcements/{announcement_id}")
async def delete_announcement(_: Admin, announcement_id: int) -> Row:
    return await announcements.delete(announcement_id)


@router.get("/admin/operations")
async def all_operations(
    _: Admin,
    operator_id: str | None = None,
    target: str | None = None,
    since: AwareDatetime | None = None,
    until: AwareDatetime | None = None,
    page: Page = 1,
    page_size: PageSize = 50,
) -> Row:
    return await operations.listed(operator_id, target, since, until, page, page_size)


@router.get("/admin/requests/by-group")
async def all_requests_by_group(_: Admin, key: str | None = None) -> Row:
    return await requests.by_group(key=key)


@router.get("/admin/traffic")
async def traffic(_: Admin, since: AwareDatetime, limit: Annotated[int, Query(ge=1, le=10_000)] = 2_000) -> Row:
    return await requests.traffic(since, limit)


@router.get("/admin/users")
async def users(
    _: Admin,
    search: str = "",
    show: Literal["all", "low", "unlimited"] = "all",
    page: Page = 1,
    page_size: PageSize = 20,
) -> Row:
    threshold: Final = (await settings.read_settings()).low_balance_threshold
    rows: Final = await upstream.query(_USERS, search, show, str(threshold), page_size, (page - 1) * page_size)
    return {"total": rows[0]["total"] if rows else 0, "items": rows}


@router.get("/admin/balance")
async def user_balance(_: Admin, user_id: str) -> Row:
    return asdict(await balance.read_balance(user_id))


@router.post("/admin/balance")
async def change_balance(
    operator: Admin,
    change: balance.BalanceChange,
    idempotency_key: Annotated[str, Header(min_length=8, max_length=200)],
) -> Row:
    return await balance.change_balance(change, operator, idempotency_key)


@router.get("/admin/ledger")
async def ledger(
    _: Admin,
    user_id: str | None = None,
    kind: balance.EntryKind | None = None,
    since: AwareDatetime | None = None,
    until: AwareDatetime | None = None,
    page: Page = 1,
    page_size: PageSize = 20,
) -> Row:
    wanted: Final = balance.LedgerFilter(user_id=user_id or None, kind=kind, since=since, until=until)
    return await balance.ledger(wanted, page, page_size)


@router.get("/admin/teams")
async def all_teams(_: Admin, search: str = "", page: Page = 1, page_size: PageSize = 20) -> Row:
    return await teams.listed(search, page, page_size)


@router.post("/admin/teams")
async def create_team(request: Request, _: Admin, form: teams.NewTeam) -> Row:
    return {"id": await teams.create(request.app, form)}


@router.patch("/admin/teams/{team_id}")
async def change_team(request: Request, _: Admin, team_id: str, change: teams.TeamChange) -> Row:
    await teams.update(request.app, team_id, change)
    return {"id": team_id}


@router.delete("/admin/teams/{team_id}")
async def delete_team(request: Request, _: Admin, team_id: str) -> Row:
    await teams.delete(request.app, team_id)
    return {"id": team_id}


@router.post("/admin/teams/{team_id}/balance")
async def change_team_balance(
    operator: Admin,
    team_id: str,
    change: balance.Change,
    idempotency_key: Annotated[str, Header(min_length=8, max_length=200)],
) -> Row:
    return await teams.change_balance(team_id, change, operator, idempotency_key)


@router.get("/admin/codes/batches")
async def code_batches(_: Admin, page: Page = 1, page_size: PageSize = 20) -> Row:
    return await redeem.batches(page, page_size)


@router.post("/admin/codes/batches")
async def create_code_batch(operator: Admin, batch: redeem.NewBatch) -> Row:
    return await redeem.create_batch(batch, operator)


@router.get("/admin/codes")
async def codes(
    _: Admin, batch_id: int, status: redeem.Status = "all", page: Page = 1, page_size: PageSize = 20
) -> Row:
    return await redeem.codes_in(batch_id, status, page, page_size)


@router.post("/admin/codes/disable")
async def disable_codes(_: Admin, wanted: redeem.Disabled) -> Row:
    return await redeem.disable(wanted)


@router.get("/admin/settings")
async def read_settings(_: Admin) -> Row:
    return (await settings.read_settings()).model_dump(exclude={"price_sync_started"})


@router.get("/admin/mail")
async def mail_server(_: Admin) -> Row:
    return await mail.shown()


@router.put("/admin/mail")
async def set_mail_server(_: Admin, form: mail.MailForm) -> Row:
    await mail.save(form)
    return await mail.shown()


@router.delete("/admin/mail")
async def remove_mail_server(_: Admin) -> Row:
    await mail.forget()
    return {"configured": False}


@router.post("/admin/mail/test")
async def test_mail_server(_: Admin, wanted: mail.MailTest) -> Row:
    await mail.send(wanted.to, "测试邮件", "收到这封邮件，说明发信邮箱已经设置好了。\n")
    return {"sent": True}


@router.get("/admin/stripe")
async def stripe_account(_: Admin) -> Row:
    return await payments.shown()


@router.put("/admin/stripe")
async def set_stripe_account(_: Admin, form: payments.AccountForm) -> Row:
    await payments.save(form)
    return await payments.shown()


@router.delete("/admin/stripe")
async def remove_stripe_account(_: Admin) -> Row:
    await payments.forget()
    return await payments.shown()


@router.post("/admin/stripe/test")
async def test_stripe_account(_: Admin) -> Row:
    return await payments.check_key()


@router.get("/admin/payments")
async def all_payments(
    _: Admin,
    user_id: str | None = None,
    status: payments.Status | None = None,
    page: Page = 1,
    page_size: PageSize = 20,
) -> Row:
    return await payments.listed(user_id, status, page, page_size)


@router.post("/admin/payments/{payment}/refresh")
async def refresh_payment(_: Admin, payment: str) -> Row:
    return await payments.refresh(payment)


@router.post("/admin/webhook/test")
async def test_webhook(_: Admin) -> Row:
    await notices.test_webhook()
    return {"sent": True}


@router.put("/admin/settings")
async def update_settings(_: Admin, change: SettingsChange) -> Row:
    changed: Final = change.model_dump(exclude_none=True)
    for key, value in changed.items():
        await settings.write_setting(key, value)
    if "off_peak_prices" in changed:
        await routing.reread()
    return changed


@router.get("/admin/models")
async def models(request: Request, _: Admin) -> Row:
    return {"items": await _configured_models(request)}


@router.put("/admin/models/price")
async def set_price(request: Request, _: Admin, wanted: pricing.NamePrice) -> Row:
    await pricing.set_price(request.app, wanted)
    return {}


@router.get("/admin/models/health")
async def model_health(_: Admin, days: Annotated[int, Query(ge=1, le=30)] = 7) -> Row:
    return {**await checks.history(days), "every_hours": (await settings.read_settings()).model_check_hours}


@router.post("/admin/models/{model_id}/check")
async def check_model(request: Request, _: Admin, model_id: str) -> Row:
    return await checks.check(request.app, model_id)


@router.put("/admin/models/{model_id}/channel")
async def move_model(request: Request, _: Admin, model_id: str, wanted: ModelChannel) -> Row:
    model: Final = next((m for m in await _configured_models(request) if m["id"] == model_id), None)
    if model is None or not model["editable"]:
        raise HTTPException(404, "This model does not exist or comes from the configuration file")
    await channels.move_model(request, model, wanted.channel)
    return {"id": model_id}


@router.get("/admin/channels")
async def all_channels(request: Request, _: Admin) -> Row:
    models: Final = await _configured_models(request)
    return {"items": await channels.listed(request, models, await following.states())}


@router.post("/admin/channels")
async def create_channel(request: Request, _: Admin, form: channels.NewChannel) -> Row:
    return await channels.create(request, form)


@router.put("/admin/channels/{channel_id}")
async def update_channel(request: Request, _: Admin, channel_id: channels.ChannelId, form: channels.ChannelForm) -> Row:
    await channels.update(request, channel_id, form, await _configured_models(request))
    return {"id": channel_id}


@router.put("/admin/channels/{channel_id}/enabled")
async def switch_channel(
    request: Request, _: Admin, channel_id: channels.ChannelId, wanted: channels.ChannelSwitch
) -> Row:
    await channels.switch(request, channel_id, wanted.enabled)
    return {"id": channel_id}


@router.delete("/admin/channels/{channel_id}")
async def delete_channel(request: Request, _: Admin, channel_id: channels.ChannelId) -> Row:
    await channels.delete(request, channel_id, await _configured_models(request))
    await following.forget(channel_id)
    return {"id": channel_id}


@router.post("/admin/channels/{channel_id}/models")
async def add_channel_models(
    request: Request, _: Admin, channel_id: channels.ChannelId, wanted: channels.ChannelModels
) -> Row:
    return {"added": await channels.add_models(request, channel_id, wanted, await _configured_models(request))}


@router.get("/admin/channels/{channel_id}/offered-models")
async def offered_channel_models(_: Admin, channel_id: channels.ChannelId) -> Row:
    return {"items": await following.offered(channel_id)}


@router.put("/admin/channels/{channel_id}/follow")
async def follow_provider(
    request: Request, _: Admin, channel_id: channels.ChannelId, wanted: channels.ChannelSwitch
) -> Row:
    return await following.switch(request.app, channel_id, wanted.enabled)


@router.get("/admin/groups")
async def all_groups(_: Admin) -> Row:
    return await groups.listed()


@router.post("/admin/groups")
async def create_group(operator: Admin, form: groups.GroupForm) -> Row:
    await channels.check_exist(form.channels)
    return {"id": await groups.save(form, operator)}


@router.put("/admin/groups/order")
async def order_groups(_: Admin, wanted: groups.GroupOrder) -> Row:
    await groups.reorder(wanted)
    return {"groups": wanted.groups}


@router.put("/admin/groups/{group_id}")
async def update_group(operator: Admin, group_id: groups.GroupId, form: groups.GroupForm) -> Row:
    await channels.check_exist(form.channels)
    return {"id": await groups.save(form, operator, group_id)}


@router.delete("/admin/groups/{group_id}")
async def delete_group(_: Admin, group_id: groups.GroupId) -> Row:
    await groups.delete(group_id)
    return {"id": group_id}


@router.get("/admin/tags")
async def all_tags(request: Request, _: Admin) -> Row:
    return await tags.listed(request.app)


@router.put("/admin/tags")
async def save_tags(_: Admin, form: tags.TagsForm) -> Row:
    await tags.save(form)
    return {}


@router.post("/admin/tags/convert")
async def convert_markups(request: Request, _: Admin) -> Row:
    """Puts markups by tag in the place of those by provider that earlier versions of Loom saved."""
    return {"converted": await tags.convert(request.app)}


@router.post("/admin/session/uncap")
async def uncap_session(request: Request, _: Admin) -> Row:
    await keys.lift_session_cap(request)
    return {"capped": False}


@router.put("/admin/keys/{token}/groups")
async def set_key_groups(request: Request, _: Admin, token: str, wanted: KeyGroups) -> Row:
    await keys.set_groups(request, token, wanted.groups)
    return {"token": token}


@router.put("/admin/users/low-balance")
async def set_user_threshold(_: Admin, wanted: accounts.UserThreshold) -> Row:
    await accounts.set_threshold(wanted.user_id, wanted.low_balance_threshold)
    return {"user_id": wanted.user_id}


@router.put("/admin/users/groups")
async def set_user_groups(operator: Admin, wanted: groups.UserAccess) -> Row:
    await groups.set_access(wanted, operator)
    return {"user_id": wanted.user_id}


async def _configured_models(request: Request) -> tuple[dict[str, object], ...]:
    response: Final = await call_as(request, "GET", "/v1/model/info")
    plan: Final = await routing.plan()
    return tuple(pricing.sold(pricing.configured_model(entry), plan) for entry in response.json()["data"])


@router.get("/admin/prices/status")
async def price_status(request: Request, _: Admin) -> Row:
    source: Final = (await call_as(request, "GET", "/model/cost_map/source")).json()
    schedule: Final = (await call_as(request, "GET", "/schedule/model_cost_map_reload/status")).json()
    return {"source": source, "schedule": schedule, "recorded": await pricing.last_sync()}


@router.post("/admin/prices/sync")
async def sync_prices(request: Request, _: Admin) -> Row:
    result: Final = (await call_as(request, "POST", "/reload/model_cost_map")).json()
    return {"changed": await pricing.record_prices(), "models": result["models_count"]}


@router.post("/admin/prices/official/refresh")
async def match_official_prices(request: Request, _: Admin) -> Row:
    return {"changed": await following.give_prices(request.app)}


@router.put("/admin/prices/schedule")
async def schedule_prices(request: Request, _: Admin, schedule: PriceSchedule) -> Row:
    if schedule.hours is None:
        return (await call_as(request, "DELETE", "/schedule/model_cost_map_reload")).json()
    return (await call_as(request, "POST", "/schedule/model_cost_map_reload", params={"hours": schedule.hours})).json()


@router.get("/admin/prices/changes")
async def price_changes(
    request: Request, _: Admin, scope: Literal["mine", "all"] = "mine", page: Page = 1, page_size: PageSize = 20
) -> Row:
    if scope == "all":
        return await pricing.price_changes(None, page, page_size)
    keys: Final = {str(model["price_key"]) for model in await _configured_models(request) if model["price_key"]}
    return await pricing.price_changes(tuple(sorted(keys)), page, page_size)


@router.api_route("/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH"], include_in_schema=False)
async def unknown(path: str) -> None:
    raise HTTPException(404, f"No Loom endpoint at {path}")
