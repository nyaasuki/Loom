"""Requests as the console shows them: a list that can be polled, counts over time, and how each group is doing.

Reads LiteLLM's request log, which it writes every ten seconds or so. Anything about a channel, deployment or the
provider's own words is added for administrators only.
"""

import base64
import hashlib
import json
from collections import Counter
from collections.abc import Mapping, Sequence
from dataclasses import asdict, dataclass
from datetime import UTC, datetime, timedelta
from typing import Annotated, Final, Literal

from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from loom_server import channels, failures, routing, upstream
from loom_server.privacy import opaque_ids
from loom_server.upstream import CHARGED, LOG_NOTES, MEMBER, TRAIL, Row, Step

_DAYS: Final = 7
# A request shows up in the log only after it ends, so one that started this long before the cursor can still be new.
_LONGEST: Final = timedelta(hours=1)
_DOWN_WINDOW: Final = timedelta(minutes=30)
_DOWN_AFTER: Final = 3
_TRAFFIC_LIMIT: Final = 10_000
_WHO: Final = ("user_id", "user_email", "user_alias")

View = Literal["user", "team", "admin"]

# Steps through groups. Requests from before Loom kept them have none.
_STEPS: Final = f"""
CASE WHEN jsonb_typeof(l.metadata #> '{{{LOG_NOTES},{TRAIL}}}') = 'array'
     THEN l.metadata #> '{{{LOG_NOTES},{TRAIL}}}' ELSE '[]' END
"""
_MOVED: Final = f"""
(SELECT count(DISTINCT (s->>'group', s->>'model')) > 1 FROM jsonb_array_elements({_STEPS}) s)
"""
_FAILED: Final = "l.status IS NOT DISTINCT FROM 'failure'"

# A team's key has no user of its own, so the log names the member who made it.
_MADE_BY: Final = f"l.metadata #>> '{{{LOG_NOTES},{MEMBER}}}'"
_PERSON: Final = f"""COALESCE(NULLIF(l."user", ''), {_MADE_BY})"""

# $1 a Scope as JSON
_IN_SCOPE: Final = f"""
(($1::text)::jsonb->>'user_id' IS NULL OR l."user" = ($1::text)::jsonb->>'user_id')
AND (($1::text)::jsonb->>'person' IS NULL OR {_PERSON} = ($1::text)::jsonb->>'person')
AND (($1::text)::jsonb->>'team_id' IS NULL OR l.team_id = ($1::text)::jsonb->>'team_id')
AND (($1::text)::jsonb->>'made_by' IS NULL OR {_MADE_BY} = ($1::text)::jsonb->>'made_by')
"""

# $1 scope, $2 since, $3 until, $4 model, $5 stored key, $6 failed or answered, $7 moved
_MATCHING: Final = f"""
{_IN_SCOPE}
AND l."startTime" >= ($2::text)::timestamptz AT TIME ZONE 'UTC'
AND l."startTime" < ($3::text)::timestamptz AT TIME ZONE 'UTC'
AND ($4::text IS NULL OR l.model_group = $4)
AND ($5::text IS NULL OR l.api_key = $5)
AND ($6::text IS NULL OR ({_FAILED}) = ($6 = 'failed'))
AND ($7::bool IS NOT TRUE OR {_MOVED})
"""

_ROW: Final = f"""
l.request_id, l."startTime" AT TIME ZONE 'UTC' AS at, l.created_at AT TIME ZONE 'UTC' AS written_at,
EXTRACT(EPOCH FROM l."endTime" - l."startTime")::float8 AS seconds, l.model_group AS model, l.spend,
l.prompt_tokens, l.completion_tokens, {_FAILED} AS failed, {_MOVED} AS moved, l.api_key AS key,
COALESCE(l.metadata->>'user_api_key_alias', k.key_alias) AS key_alias,
l.metadata #> '{{{LOG_NOTES},{CHARGED}}}' AS charge, {_STEPS} AS steps,
l.metadata #>> '{{error_information,error_class}}' AS error_class,
l.metadata #>> '{{error_information,error_code}}' AS error_code,
l.metadata #>> '{{error_information,error_message}}' AS error_message,
{_PERSON} AS user_id, u.user_email, u.user_alias, NULLIF(l.team_id, '') AS team_id, t.team_alias AS team_name
"""
_FROM: Final = f"""
FROM "LiteLLM_SpendLogs" l
LEFT JOIN "LiteLLM_VerificationToken" k ON k.token = l.api_key
LEFT JOIN "LiteLLM_UserTable" u ON u.user_id = {_PERSON}
LEFT JOIN "LiteLLM_TeamTable" t ON t.team_id = l.team_id
"""

_COUNT: Final = f'SELECT count(*)::int AS total FROM "LiteLLM_SpendLogs" l WHERE {_MATCHING}'
_PAGE: Final = f"""
SELECT {_ROW} {_FROM} WHERE {_MATCHING}
ORDER BY l."startTime" DESC, l.request_id DESC LIMIT $8::int OFFSET $9::int
"""

# Rows written in the last moments wait for the next poll, because another worker may still be adding earlier ones.
# $1 scope, $2 cursor time, $3 hash of the cursor's request id, $4 earliest start, $5 limit
_NEWER: Final = f"""
SELECT {_ROW} {_FROM}
WHERE {_IN_SCOPE}
  AND l."startTime" >= ($4::text)::timestamptz AT TIME ZONE 'UTC'
  AND (l.created_at, md5(l.request_id)) > (($2::text)::timestamptz AT TIME ZONE 'UTC', $3::text)
  AND l.created_at <= now() AT TIME ZONE 'UTC' - interval '2 seconds'
ORDER BY l.created_at, md5(l.request_id) LIMIT $5::int
"""
_LATEST: Final = f"""
SELECT {_ROW} {_FROM}
WHERE {_IN_SCOPE} AND l."startTime" >= ($2::text)::timestamptz AT TIME ZONE 'UTC'
  AND l.created_at <= now() AT TIME ZONE 'UTC' - interval '2 seconds'
ORDER BY l.created_at DESC, md5(l.request_id) DESC LIMIT $3::int
"""

_BUCKETS: Final = f"""
SELECT floor(EXTRACT(EPOCH FROM l."startTime" - (($2::text)::timestamptz AT TIME ZONE 'UTC'))
             / ($8::text)::float8)::int AS part,
       count(*)::int AS requests, count(*) FILTER (WHERE {_FAILED})::int AS failed,
       count(*) FILTER (WHERE {_MOVED})::int AS moved, COALESCE(sum(l.spend), 0)::float8 AS spend
FROM "LiteLLM_SpendLogs" l WHERE {_MATCHING} GROUP BY 1
"""

# $1 scope, $2 stored key, $3 since
_BY_GROUP: Final = f"""
SELECT s->>'group' AS "group", s->>'model' AS model, s->>'result' AS result, count(*)::int AS requests
FROM (
    SELECT DISTINCT l.request_id, jsonb_build_object('group', s->'group', 'model', s->'model', 'result', s->'result') s
    FROM "LiteLLM_SpendLogs" l, jsonb_array_elements({_STEPS}) s
    WHERE {_IN_SCOPE} AND ($2::text IS NULL OR l.api_key = $2)
      AND l."startTime" >= ($3::text)::timestamptz AT TIME ZONE 'UTC'
) step
WHERE s->>'group' IS NOT NULL GROUP BY 1, 2, 3
"""

# $1 since, $2 how many
_LAST_RESULTS: Final = f"""
SELECT "group", bool_and(failed) AND count(*) >= $2::int AS down FROM (
    SELECT s->>'group' AS "group", s->>'result' = 'failed' AS failed,
           row_number() OVER (PARTITION BY s->>'group' ORDER BY l."startTime" DESC, l.request_id, i DESC) AS age
    FROM "LiteLLM_SpendLogs" l, jsonb_array_elements({_STEPS}) WITH ORDINALITY AS steps (s, i)
    WHERE l."startTime" >= ($1::text)::timestamptz AT TIME ZONE 'UTC' AND s->>'result' <> 'skipped'
) recent WHERE age <= $2::int AND "group" IS NOT NULL GROUP BY 1
"""

_TRAFFIC: Final = f"""
SELECT u.user_id, u.user_email, u.user_alias, count(*)::int AS requests, sum(l.spend)::float8 AS spend,
       (u.max_budget - u.spend)::float8 AS available,
       count(*) OVER ()::int AS all_users, (sum(count(*)) OVER ())::int AS all_requests,
       (sum(sum(l.spend)) OVER ())::float8 AS all_spend
FROM "LiteLLM_SpendLogs" l JOIN "LiteLLM_UserTable" u ON u.user_id = {_PERSON}
WHERE l."startTime" >= ($1::text)::timestamptz AT TIME ZONE 'UTC'
GROUP BY u.user_id, u.user_email, u.user_alias, u.max_budget, u.spend
ORDER BY spend DESC, requests DESC, user_id LIMIT $2::int
"""

_RANKED: Final[Mapping[str, str]] = {
    "model": "l.model_group",
    "key": "l.api_key",
    "user": _PERSON,
    "team": "l.team_id",
    "provider": "l.custom_llm_provider",
    "group": f"l.metadata #>> '{{{LOG_NOTES},{CHARGED},group}}'",
    "channel": f"(SELECT s->>'channel' FROM jsonb_array_elements({_STEPS}) s WHERE s->>'result' = 'answered' LIMIT 1)",
}


def _ranking(by: str) -> str:
    # $1 to $7 as above, $8 how many
    return f"""
    WITH ranked AS (
        SELECT NULLIF({_RANKED[by]}, '') AS id, count(*)::int AS requests,
               count(*) FILTER (WHERE {_FAILED})::int AS failed, COALESCE(sum(l.spend), 0)::float8 AS spend,
               COALESCE(sum(l.prompt_tokens), 0)::int8 AS prompt_tokens,
               COALESCE(sum(l.completion_tokens), 0)::int8 AS completion_tokens,
               max(l.metadata->>'user_api_key_alias') AS key_alias, count(*) OVER ()::int AS total
        FROM "LiteLLM_SpendLogs" l WHERE {_MATCHING} GROUP BY 1
    )
    SELECT r.*, u.user_email, u.user_alias, g.name AS group_name, t.team_alias AS team_name
    FROM ranked r LEFT JOIN "LiteLLM_UserTable" u ON u.user_id = r.id LEFT JOIN loom.channel_group g ON g.id = r.id
    LEFT JOIN "LiteLLM_TeamTable" t ON t.team_id = r.id
    ORDER BY r.spend DESC, r.requests DESC, r.id LIMIT $8::int
    """


@dataclass(frozen=True, slots=True)
class Scope:
    """Whose requests. user_id covers only requests the user's own balance paid for, person also those of team keys."""

    user_id: str | None = None
    person: str | None = None
    team_id: str | None = None
    made_by: str | None = None

    def as_json(self) -> str:
        return json.dumps(asdict(self))


class Wanted(BaseModel):
    """key is the stored token that LiteLLM's key list calls token."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    since: AwareDatetime
    until: AwareDatetime
    model: str | None = None
    key: str | None = None
    result: Literal["answered", "failed"] | None = None
    moved: bool = False

    @model_validator(mode="after")
    def _in_order(self) -> "Wanted":
        if not timedelta(0) < self.until - self.since <= timedelta(days=366):
            raise ValueError("until must be after since, by a year at most")
        return self


class _Own(Wanted):
    """Includes what the user's team keys did, unless own_balance asks for what they paid for themselves."""

    own_balance: bool = False

    def scope(self, user_id: str) -> Scope:
        return Scope(user_id=user_id) if self.own_balance else Scope(person=user_id)


class WantedPage(Wanted):
    page: int = Field(default=1, ge=1)
    page_size: int = Field(default=20, ge=1, le=100)


class WantedParts(Wanted):
    parts: int = Field(default=24, ge=1, le=100)


class OwnPage(WantedPage, _Own):
    pass


class OwnParts(WantedParts, _Own):
    pass


class OwnRanking(_Own):
    by: Literal["model", "key", "group"] = "model"
    limit: int = Field(default=20, ge=1, le=200)


class TeamRanking(Wanted):
    by: Literal["model", "key", "group", "user"] = "model"
    limit: int = Field(default=20, ge=1, le=200)


class _Anyone(Wanted):
    user_id: str | None = None
    team_id: str | None = None

    def scope(self) -> Scope:
        return Scope(person=self.user_id, team_id=self.team_id)


class AdminRanking(_Anyone):
    by: Literal["model", "key", "group", "user", "team", "channel", "provider"] = "model"
    limit: int = Field(default=20, ge=1, le=200)


class AdminPage(WantedPage, _Anyone):
    pass


class AdminParts(WantedParts, _Anyone):
    pass


class Newer(BaseModel):
    """Without after, the latest requests. With it, those written since, oldest first."""

    model_config = ConfigDict(frozen=True, extra="forbid")

    after: Annotated[str, Field(max_length=500)] | None = None
    limit: int = Field(default=50, ge=1, le=200)


async def listed(wanted: WantedPage, scope: Scope, *, view: View) -> Row:
    conditions: Final = _conditions(wanted, scope)
    total: Final = (await upstream.query(_COUNT, *conditions))[0]["total"]
    rows: Final = await upstream.query(_PAGE, *conditions, wanted.page_size, (wanted.page - 1) * wanted.page_size)
    return {"total": total, "items": await _shown(rows, view)}


async def latest(wanted: Newer, scope: Scope, *, view: View) -> Row:
    if wanted.after is None:
        day_ago: Final = datetime.now(UTC) - timedelta(days=1)
        newest_first: Final = await upstream.query(_LATEST, scope.as_json(), day_ago.isoformat(), wanted.limit)
        rows = tuple(reversed(newest_first))
        cursor = _cursor(rows[-1]) if rows else _pack(datetime.now(UTC).isoformat(), "")
    else:
        written_at, hashed_id = _unpack(wanted.after)
        earliest: Final = datetime.fromisoformat(written_at) - _LONGEST
        rows = tuple(
            await upstream.query(_NEWER, scope.as_json(), written_at, hashed_id, earliest.isoformat(), wanted.limit)
        )
        cursor = _cursor(rows[-1]) if rows else wanted.after
    return {"cursor": cursor, "items": await _shown(rows, view)}


async def over_time(wanted: WantedParts, scope: Scope) -> Row:
    width: Final = (wanted.until - wanted.since) / wanted.parts
    rows: Final = await upstream.query(_BUCKETS, *_conditions(wanted, scope), str(width.total_seconds()))
    counted: Final = {row["part"]: row for row in rows}
    empty: Final = {"requests": 0, "failed": 0, "moved": 0, "spend": 0.0}
    return {
        "items": [
            {
                "at": wanted.since + width * part,
                **empty,
                **{k: v for k, v in counted.get(part, {}).items() if k in empty},
            }
            for part in range(wanted.parts)
        ]
    }


async def ranking(wanted: OwnRanking | TeamRanking | AdminRanking, scope: Scope) -> Row:
    """Who or what used the most. id is null for requests that have none, such as those outside any group."""
    found: Final = upstream.page_of(
        await upstream.query(_ranking(wanted.by), *_conditions(wanted, scope), wanted.limit)
    )
    names: Final = await channels.names() if wanted.by == "channel" else {}
    return {"total": found["total"], "items": [_ranked(row, wanted.by, names) for row in found["items"]]}


def _ranked(row: Row, by: str, channel_names: Mapping[str, str]) -> Row:
    name: Final = {
        "user": row["user_alias"] or row["user_email"],
        "key": row["key_alias"],
        "group": row["group_name"],
        "team": row["team_name"],
        "channel": channel_names.get(str(row["id"])),
    }.get(by, row["id"])
    counts: Final = ("requests", "failed", "spend", "prompt_tokens", "completion_tokens")
    return {"id": row["id"], "name": name, **{count: row[count] for count in counts}}


async def by_group(user_id: str | None = None, key: str | None = None) -> Row:
    """How often each group answered, failed or was skipped in the last week, and for which models."""
    since: Final = datetime.now(UTC) - timedelta(days=_DAYS)
    rows: Final = await upstream.query(_BY_GROUP, Scope(person=user_id).as_json(), key, since.isoformat())
    plan: Final = await routing.plan()
    down: Final = await groups_down()
    return {
        "days": _DAYS,
        "items": [
            _group_week(group.id, [row for row in rows if row["group"] == group.id], group.id in down)
            for group in plan.groups.values()
            if user_id is None or plan.open_to(group, (user_id,))
        ],
    }


def _group_week(group: str, rows: Sequence[Row], down: bool) -> Row:
    models: Final = sorted({str(row["model"]) for row in rows})
    return {
        "group": group,
        "down": down,
        **_results(rows),
        "models": [{"model": name, **_results([row for row in rows if row["model"] == name])} for name in models],
    }


async def groups_down() -> frozenset[str]:
    """Groups whose last few requests all failed, within half an hour. One answer clears it."""
    since: Final = datetime.now(UTC) - _DOWN_WINDOW
    rows: Final = await upstream.query(_LAST_RESULTS, since.isoformat(), _DOWN_AFTER)
    return frozenset(str(row["group"]) for row in rows if row["down"])


async def traffic(since: datetime, limit: int) -> Row:
    rows: Final = await upstream.query(_TRAFFIC, since.isoformat(), min(limit, _TRAFFIC_LIMIT))
    totals: Final = rows[0] if rows else {"all_users": 0, "all_requests": 0, "all_spend": 0.0}
    return {
        "users": totals["all_users"],
        "requests": totals["all_requests"],
        "spend": totals["all_spend"],
        "items": [{k: v for k, v in row.items() if not k.startswith("all_")} for row in rows],
    }


def _results(rows: Sequence[Row]) -> Mapping[str, int]:
    counts: Final[Counter[str]] = Counter()
    for row in rows:
        counts[str(row["result"])] += int(str(row["requests"]))
    return {result: counts[result] for result in ("answered", "failed", "skipped")}


def _conditions(wanted: Wanted, scope: Scope) -> tuple[object, ...]:
    return (
        scope.as_json(),
        wanted.since.isoformat(),
        wanted.until.isoformat(),
        wanted.model,
        wanted.key,
        wanted.result,
        wanted.moved,
    )


async def _shown(rows: Sequence[Row], view: View) -> list[Row]:
    if view == "user":
        return [_for_user(row) for row in rows]
    if view == "team":
        return [{**_for_user(row), **{name: row[name] for name in _WHO}} for row in rows]
    names: Final = await channels.names()
    return [_for_admin(row, names) for row in rows]


def _common(row: Row) -> dict[str, object]:
    return {
        name: row[name]
        for name in (
            "at",
            "seconds",
            "model",
            "spend",
            "prompt_tokens",
            "completion_tokens",
            "failed",
            "moved",
            "key",
            "key_alias",
        )
    } | {"charge": upstream.parsed(row["charge"])}


def _for_user(row: Row) -> Row:
    steps: Final = [Step(**step) for step in upstream.parsed(row["steps"]) or ()]
    kind: Final = failures.known_kind(str(row["error_class"])) if row["error_class"] else None
    return {
        "id": opaque_ids(str(row["request_id"]).encode()).decode(),
        "team_id": row["team_id"],
        "team_name": row["team_name"],
        **_common(row),
        "steps": [_step(step) for step in steps],
        "error": kind
        and {
            "kind": kind,
            "code": row["error_code"],
            "message": row["error_message"] if failures.is_own(kind) else failures.advice(kind, steps),
        },
    }


def _for_admin(row: Row, names: Mapping[str, str]) -> Row:
    steps: Final = [Step(**step) for step in upstream.parsed(row["steps"]) or ()]
    return {
        "id": row["request_id"],
        **_common(row),
        "steps": [
            {
                **_step(step),
                "deployment": step.deployment,
                "channel": step.channel,
                "channel_name": names.get(step.channel or ""),
            }
            for step in steps
        ],
        "error": row["error_class"]
        and {"kind": row["error_class"], "code": row["error_code"], "message": row["error_message"]},
        **{name: row[name] for name in (*_WHO, "team_id", "team_name")},
    }


def _step(step: Step) -> Row:
    return {name: getattr(step, name) for name in ("model", "group", "name", "result", "kind", "code", "seconds")}


def _cursor(row: Row) -> str:
    # An id can name the provider, so only its hash goes to the browser.
    return _pack(
        str(row["written_at"]), hashlib.md5(str(row["request_id"]).encode(), usedforsecurity=False).hexdigest()
    )


def _pack(written_at: str, hashed_id: str) -> str:
    return base64.urlsafe_b64encode(json.dumps([written_at, hashed_id]).encode()).decode()


def _unpack(cursor: str) -> tuple[str, str]:
    try:
        written_at, hashed_id = json.loads(base64.urlsafe_b64decode(cursor))
        datetime.fromisoformat(written_at)
        return written_at, str(hashed_id)
    except (ValueError, TypeError) as error:
        raise HTTPException(422, "This cursor did not come from Loom") from error
