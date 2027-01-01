"""Teams: people who share one balance. Each key a member makes for the team spends the team's money, not their own.

LiteLLM keeps the team and refuses requests once its budget is used up. Who belongs to it and who manages it is kept
here, because LiteLLM gives team managers only with a license.
"""

import uuid
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from typing import Annotated, Final, Literal

from fastapi import FastAPI, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, StringConstraints

from loom_server import balance, keys, upstream
from loom_server.requests import Scope
from loom_server.routing import Choice
from loom_server.upstream import KEY_GROUPS, KEY_MEMBER, Row

Role = Literal["manager", "member"]
Name = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=60)]
Limit = Annotated[int, Field(ge=1, le=1_000_000_000)]

_TEAM: Final = f"""
u.team_id AS id, u.team_alias AS name, u.models, u.rpm_limit::int8 AS rpm_limit, u.tpm_limit::int8 AS tpm_limit,
u.blocked, u.created_at AT TIME ZONE 'UTC' AS created_at, u.spend, u.max_budget, u.max_budget - u.spend AS available,
{balance.full_of(balance.TEAMS)} AS "full",
(SELECT count(*)::int FROM loom.team_member m WHERE m.team_id = u.team_id) AS member_count,
(SELECT count(*)::int FROM "LiteLLM_VerificationToken" k WHERE k.team_id = u.team_id) AS key_count
"""
_LIST: Final = f"""
SELECT {_TEAM}, count(*) OVER ()::int AS total FROM "LiteLLM_TeamTable" u
WHERE u.team_id <> $2 AND ($1::text = '' OR u.team_id = $1 OR u.team_alias ILIKE '%' || $1 || '%')
ORDER BY u.created_at DESC, u.team_id LIMIT $3::int OFFSET $4::int
"""
_MINE: Final = f"""
SELECT {_TEAM}, mine.role FROM "LiteLLM_TeamTable" u JOIN loom.team_member mine ON mine.team_id = u.team_id
WHERE mine.user_id = $1 ORDER BY u.team_alias, u.team_id
"""
_ONE: Final = f"""
SELECT {_TEAM}, (SELECT role FROM loom.team_member m WHERE m.team_id = u.team_id AND m.user_id = $2) AS role
FROM "LiteLLM_TeamTable" u WHERE u.team_id = $1 AND u.team_id <> $3
"""
_MEMBERS: Final = """
SELECT m.user_id, u.user_email, u.user_alias, m.role, m.created_at,
       count(k.token)::int AS key_count, COALESCE(sum(k.spend), 0)::float8 AS spend
FROM loom.team_member m JOIN "LiteLLM_UserTable" u ON u.user_id = m.user_id
LEFT JOIN "LiteLLM_VerificationToken" k ON k.team_id = m.team_id AND k.metadata->>'loom_member' = m.user_id
WHERE m.team_id = $1 GROUP BY m.user_id, m.role, m.created_at, u.user_email, u.user_alias
ORDER BY m.role, m.created_at, m.user_id
"""
_ADD_MEMBER: Final = """
INSERT INTO loom.team_member (team_id, user_id, role)
SELECT $1, user_id, $3 FROM "LiteLLM_UserTable" WHERE lower(user_email) = lower($2)
ON CONFLICT (team_id, user_id) DO NOTHING RETURNING user_id
"""

# $1 team, $2 only keys this member made, $3 only this key
_KEYS: Final = """
SELECT k.token, k.key_name, k.key_alias, k.spend, k.max_budget, k.models, k.blocked,
       k.expires AT TIME ZONE 'UTC' AS expires, k.created_at AT TIME ZONE 'UTC' AS created_at,
       k.last_active AT TIME ZONE 'UTC' AS last_active, k.metadata->'loom_groups' AS groups,
       k.metadata->>'loom_member' AS user_id, u.user_email, u.user_alias
FROM "LiteLLM_VerificationToken" k LEFT JOIN "LiteLLM_UserTable" u ON u.user_id = k.metadata->>'loom_member'
WHERE k.team_id = $1 AND ($2::text IS NULL OR k.metadata->>'loom_member' = $2) AND ($3::text IS NULL OR k.token = $3)
ORDER BY k.created_at DESC, k.token LIMIT 1000
"""
_ORPHANS: Final = """
SELECT k.token FROM "LiteLLM_VerificationToken" k
WHERE k.metadata->>'loom_member' IS NOT NULL AND k.team_id IS NOT NULL
  AND NOT EXISTS (
      SELECT 1 FROM "LiteLLM_UserTable" u WHERE u.user_id = k.metadata->>'loom_member' AND (
          u.user_role = 'proxy_admin' OR EXISTS (
              SELECT 1 FROM loom.team_member m WHERE m.team_id = k.team_id AND m.user_id = u.user_id)))
LIMIT 500
"""
_FORGET_MEMBERS: Final = """
DELETE FROM loom.team_member m
WHERE NOT EXISTS (SELECT 1 FROM "LiteLLM_UserTable" u WHERE u.user_id = m.user_id)
   OR NOT EXISTS (SELECT 1 FROM "LiteLLM_TeamTable" t WHERE t.team_id = m.team_id)
RETURNING team_id
"""


class _Form(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")


class NewTeam(_Form):
    """A new team starts without money. No models means all of them."""

    name: Name
    models: tuple[str, ...] = Field(default=(), max_length=1000)
    rpm_limit: Limit | None = None
    tpm_limit: Limit | None = None


class TeamChange(_Form):
    """Fields left out stay as they are."""

    name: Name | None = None
    models: tuple[str, ...] | None = Field(default=None, max_length=1000)
    rpm_limit: Limit | None = None
    tpm_limit: Limit | None = None
    blocked: bool | None = None


class NewMember(_Form):
    email: str = Field(min_length=3, max_length=320)
    role: Role = "member"


class RoleChange(_Form):
    role: Role


class NewKey(_Form):
    key_alias: Name
    models: tuple[str, ...] = Field(default=(), max_length=1000)
    max_budget: float | None = Field(default=None, ge=0, allow_inf_nan=False)
    duration: str | None = Field(default=None, pattern=r"^[1-9][0-9]{0,3}d$")
    groups: Choice | None = None


@dataclass(frozen=True, slots=True)
class Seat:
    """One person's place in one team."""

    team: Row
    user_id: str
    manager: bool

    @property
    def team_id(self) -> str:
        return str(self.team["id"])

    def scope(self) -> Scope:
        """Managers see what the whole team did, and members what their own keys did."""
        return Scope(team_id=self.team_id, made_by=None if self.manager else self.user_id)

    def must_manage(self) -> None:
        if not self.manager:
            raise HTTPException(403, "Only managers of this team can do this")


async def seat(request: Request, caller: Row, team_id: str) -> Seat:
    """Administrators manage every team without belonging to it."""
    user_id: Final = str(caller["user_id"])
    rows: Final = await upstream.query(_ONE, team_id, user_id, upstream.CONSOLE_TEAM)
    # The stored user is no help here: the master key is an administrator even before its user has a row.
    admin: Final = await upstream.administrator(request.scope) is not None
    if not rows or not (admin or rows[0]["role"]):
        raise HTTPException(404, "You have no such team")
    return Seat(rows[0], user_id, admin or rows[0]["role"] == "manager")


async def seat_to_change(request: Request, caller: Row, team_id: str) -> Seat:
    """A key that an application holds must not be able to make more keys or let people in."""
    signed_in: Final = await upstream.console_session(request) is not None
    if not signed_in and await upstream.administrator(request.scope) is None:
        raise HTTPException(403, "Sign in to the console to change a team")
    return await seat(request, caller, team_id)


async def listed(search: str, page: int, page_size: int) -> Row:
    return upstream.page_of(
        await upstream.query(_LIST, search, upstream.CONSOLE_TEAM, page_size, (page - 1) * page_size)
    )


async def mine(user_id: str) -> Row:
    return {"items": await upstream.query(_MINE, user_id)}


async def shown(place: Seat) -> Row:
    return {
        **place.team,
        "manager": place.manager,
        "balance": asdict(await balance.read_balance(place.team_id, balance.TEAMS)),
        "members": await upstream.query(_MEMBERS, place.team_id),
    }


async def create(app: FastAPI, form: NewTeam) -> str:
    team_id: Final = f"team-{uuid.uuid4().hex[:12]}"
    await upstream.create_team(app, team_id, _for_litellm(form.model_dump(mode="json", exclude_none=True)))
    return team_id


async def update(app: FastAPI, team_id: str, change: TeamChange) -> None:
    await _check_exists(team_id)
    await upstream.update_team(app, team_id, _for_litellm(change.model_dump(mode="json", exclude_unset=True)))


async def delete(app: FastAPI, team_id: str) -> None:
    """Takes the team's keys along. The ledger stays."""
    await _check_exists(team_id)
    await upstream.delete_team(app, team_id)
    await upstream.query("DELETE FROM loom.team_member WHERE team_id = $1 RETURNING user_id", team_id)


async def _check_exists(team_id: str) -> None:
    if not await upstream.query(_ONE, team_id, "", upstream.CONSOLE_TEAM):
        raise HTTPException(404, "This team does not exist")


def _for_litellm(form: Row) -> Row:
    return {("team_alias" if name == "name" else name): value for name, value in form.items()}


async def change_balance(team_id: str, change: balance.Change, operator_id: str, idempotency_key: str) -> Row:
    await _check_exists(team_id)
    return await balance.change_in(balance.TEAMS, team_id, change, operator_id, idempotency_key)


async def add_member(place: Seat, member: NewMember) -> Row:
    place.must_manage()
    added: Final = await upstream.query(_ADD_MEMBER, place.team_id, member.email.strip(), member.role)
    if added:
        return added[0]
    known: Final = await upstream.query(
        'SELECT 1 AS found FROM "LiteLLM_UserTable" WHERE lower(user_email) = lower($1)', member.email.strip()
    )
    raise HTTPException(409, "They are in this team already") if known else HTTPException(404, "No such account")


async def set_role(place: Seat, user_id: str, wanted: RoleChange) -> None:
    place.must_manage()
    changed: Final = await upstream.query(
        "UPDATE loom.team_member SET role = $3 WHERE team_id = $1 AND user_id = $2 RETURNING user_id",
        place.team_id,
        user_id,
        wanted.role,
    )
    if not changed:
        raise HTTPException(404, "They are not in this team")


async def remove_member(app: FastAPI, place: Seat, user_id: str) -> None:
    """Also deletes the keys they made, which they may have kept a copy of. Anyone may leave."""
    if user_id != place.user_id:
        place.must_manage()
    removed: Final = await upstream.query(
        "DELETE FROM loom.team_member WHERE team_id = $1 AND user_id = $2 RETURNING user_id", place.team_id, user_id
    )
    if not removed:
        raise HTTPException(404, "They are not in this team")
    theirs: Final = await upstream.query(_KEYS, place.team_id, user_id, None)
    await upstream.delete_keys(app, [str(key["token"]) for key in theirs])


async def team_keys(place: Seat) -> Row:
    rows: Final = await upstream.query(_KEYS, place.team_id, None if place.manager else place.user_id, None)
    return {"items": [{**row, "groups": upstream.parsed(row["groups"])} for row in rows]}


async def create_key(request: Request, place: Seat, form: NewKey) -> Row:
    """The only time the whole key is shown."""
    if form.groups is not None:
        await keys.check_open(place.user_id, form.groups, {})
    chosen: Final[Mapping[str, object]] = (
        {KEY_GROUPS: form.groups.model_dump(mode="json")} if form.groups is not None else {}
    )
    fields: Final = form.model_dump(mode="json", exclude_none=True, exclude={"groups"})
    created: Final = await upstream.create_key(
        request.app, {**fields, "team_id": place.team_id, "metadata": {KEY_MEMBER: place.user_id, **chosen}}
    )
    return {"key": created["key"], "token": created["token"]}


async def change_key(request: Request, place: Seat, token: str, change: keys.KeyChange) -> None:
    key: Final = await _key(place, token)
    granted: Final = place.team["max_budget"]
    await keys.apply(
        request, token, change, str(key["user_id"] or place.user_id), None if granted is None else float(str(granted))
    )


async def delete_key(app: FastAPI, place: Seat, token: str) -> None:
    await _key(place, token)
    await upstream.delete_keys(app, [token])


async def _key(place: Seat, token: str) -> Row:
    rows: Final[Sequence[Row]] = await upstream.query(
        _KEYS, place.team_id, None if place.manager else place.user_id, token
    )
    if not rows:
        raise HTTPException(404, "You have no such key in this team")
    return rows[0]


async def clean_up(app: FastAPI) -> None:
    """LiteLLM deletes a user's own keys with the account, but does not know who made a team's key.

    Also catches a key made in the moment its owner was removed from the team.
    """
    await upstream.query(_FORGET_MEMBERS)
    await upstream.delete_keys(app, [str(row["token"]) for row in await upstream.query(_ORPHANS)])
