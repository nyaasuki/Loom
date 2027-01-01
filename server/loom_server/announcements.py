"""Messages from administrators to everyone who signs in."""

from typing import Final, Literal

from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field, model_validator

from loom_server import upstream
from loom_server.upstream import Row

_COLUMNS: Final = "id::int8 AS id, title, body, level, pinned, starts_at, ends_at, created_at, updated_at"

# An announcement edited after it was read counts as new again. $1 user
_CURRENT: Final = f"""
SELECT {_COLUMNS}, GREATEST(starts_at, updated_at) <= COALESCE(
    (SELECT announcements_seen_at FROM loom.user_setting WHERE user_id = $1), '-infinity') AS seen
FROM loom.announcement WHERE starts_at <= now() AND (ends_at IS NULL OR ends_at > now())
ORDER BY pinned DESC, starts_at DESC, id DESC LIMIT 50
"""
_SEEN: Final = """
INSERT INTO loom.user_setting (user_id, announcements_seen_at) VALUES ($1, now())
ON CONFLICT (user_id) DO UPDATE SET announcements_seen_at = now() RETURNING user_id
"""
_ALL: Final = f"""
SELECT {_COLUMNS}, created_by, count(*) OVER ()::int AS total
FROM loom.announcement ORDER BY pinned DESC, starts_at DESC, id DESC LIMIT $1::int OFFSET $2::int
"""
_ADD: Final = """
INSERT INTO loom.announcement (title, body, level, pinned, starts_at, ends_at, created_by)
VALUES ($1, $2, $3, $4, COALESCE(($5::text)::timestamptz, now()), ($6::text)::timestamptz, $7) RETURNING id::int8 AS id
"""
_CHANGE: Final = """
UPDATE loom.announcement SET title = $1, body = $2, level = $3, pinned = $4,
    starts_at = COALESCE(($5::text)::timestamptz, starts_at), ends_at = ($6::text)::timestamptz, updated_at = now()
WHERE id = $7::int8 RETURNING id::int8 AS id
"""


class Announcement(BaseModel):
    """body is Markdown. Without starts_at a new one shows at once."""

    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)

    title: str = Field(min_length=1, max_length=200)
    body: str = Field(default="", max_length=20_000)
    level: Literal["info", "warning"] = "info"
    pinned: bool = False
    starts_at: AwareDatetime | None = None
    ends_at: AwareDatetime | None = None

    @model_validator(mode="after")
    def _in_order(self) -> "Announcement":
        if self.starts_at and self.ends_at and self.ends_at <= self.starts_at:
            raise ValueError("ends_at must be after starts_at")
        return self

    def values(self) -> tuple[object, ...]:
        times: Final = (time.isoformat() if time else None for time in (self.starts_at, self.ends_at))
        return (self.title, self.body, self.level, self.pinned, *times)


async def current(user_id: str) -> Row:
    return {"items": await upstream.query(_CURRENT, user_id)}


async def mark_seen(user_id: str) -> None:
    await upstream.query(_SEEN, user_id)


async def listed(page: int, page_size: int) -> Row:
    return upstream.page_of(await upstream.query(_ALL, page_size, (page - 1) * page_size))


async def add(wanted: Announcement, operator_id: str) -> Row:
    return (await upstream.query(_ADD, *wanted.values(), operator_id))[0]


async def change(announcement_id: int, wanted: Announcement) -> Row:
    return _found(await upstream.query(_CHANGE, *wanted.values(), announcement_id))


async def delete(announcement_id: int) -> Row:
    return _found(
        await upstream.query(
            "DELETE FROM loom.announcement WHERE id = $1::int8 RETURNING id::int8 AS id", announcement_id
        )
    )


def _found(rows: object) -> Row:
    if not rows:
        raise HTTPException(404, "This announcement does not exist")
    return rows[0]
