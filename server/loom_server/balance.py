"""Prepaid balance, kept as LiteLLM's own user or team budget so LiteLLM itself refuses requests once it runs out.

available = max_budget - spend. Crediting an owner raises max_budget. A NULL max_budget means the owner is not
limited. Every change goes through one SQL statement that also writes the ledger row, so the
two cannot disagree, and a repeated idempotency key rolls the whole statement back.
"""

from dataclasses import dataclass, replace
from datetime import datetime
from decimal import Decimal
from typing import Annotated, Final, Literal

from fastapi import HTTPException
from pydantic import BaseModel, ConfigDict, Field

from loom_server import upstream
from loom_server.upstream import Row

Kind = Literal["topup", "deduct", "clear", "limit", "unlimit"]
EntryKind = Literal[Kind, "redeem", "payment"]
Amount = Annotated[Decimal, Field(ge=0, le=1_000_000, decimal_places=8)]


@dataclass(frozen=True, slots=True)
class Book:
    """Where the balances of one sort of owner are, and the ledger that explains them."""

    owners: str
    id: str
    entries: str
    noun: str


USERS: Final = Book('"LiteLLM_UserTable"', "user_id", "loom.balance_entry", "user")
TEAMS: Final = Book('"LiteLLM_TeamTable"', "team_id", "loom.team_balance_entry", "team")

_FIELDS: Final = (
    "id::int8 AS id, kind, amount::float8 AS amount, balance_after::float8 AS balance_after, "
    "note, operator_id, created_at"
)
ENTRY: Final = f"user_id, {_FIELDS}"


def full_of(book: Book) -> str:
    """For a query that calls the table of owners u."""
    return f"""
    (SELECT CASE WHEN u.max_budget IS NOT NULL THEN e.balance_after::float8 END FROM {book.entries} e
     WHERE e.{book.id} = u.{book.id} AND e.kind IN ('topup', 'redeem', 'payment') ORDER BY e.id DESC LIMIT 1)
    """


def _credit(book: Book) -> str:
    # $1 owner, $2 signed amount, $3 kind, $4 note, $5 operator, $6 idempotency key
    return f"""
    WITH updated AS (
        UPDATE {book.owners}
        SET max_budget = COALESCE(max_budget, spend) + ($2::text)::float8,
            budget_duration = NULL,
            budget_reset_at = NULL,
            updated_at = now()
        WHERE {book.id} = $1
          AND (($2::text)::float8 >= 0 OR COALESCE(max_budget, spend) + ($2::text)::float8 >= spend)
        RETURNING {book.id}, max_budget - spend AS balance
    )
    INSERT INTO {book.entries} ({book.id}, kind, amount, balance_after, note, operator_id, idempotency_key)
    SELECT {book.id}, $3, ($2::text)::numeric, balance::numeric, $4, $5, $6 FROM updated
    RETURNING {book.id}, {_FIELDS}
    """


def _unlimit(book: Book) -> str:
    # $1 owner, $2 note, $3 operator, $4 idempotency key
    return f"""
    WITH updated AS (
        UPDATE {book.owners}
        SET max_budget = NULL, budget_duration = NULL, budget_reset_at = NULL, updated_at = now()
        WHERE {book.id} = $1
        RETURNING {book.id}
    )
    INSERT INTO {book.entries} ({book.id}, kind, amount, balance_after, note, operator_id, idempotency_key)
    SELECT {book.id}, 'unlimit', 0, NULL, $2, $3, $4 FROM updated
    RETURNING {book.id}, {_FIELDS}
    """


def _clear(book: Book) -> str:
    # $1 owner, $2 live spend, $3 note, $4 operator, $5 idempotency key
    return f"""
    WITH before AS (
        SELECT {book.id}, max_budget FROM {book.owners}
        WHERE {book.id} = $1 AND max_budget > ($2::text)::float8 FOR UPDATE
    ), updated AS (
        UPDATE {book.owners} u
        SET max_budget = ($2::text)::float8, budget_duration = NULL, budget_reset_at = NULL, updated_at = now()
        FROM before WHERE u.{book.id} = before.{book.id}
        RETURNING u.{book.id}, u.max_budget - before.max_budget AS amount
    )
    INSERT INTO {book.entries} ({book.id}, kind, amount, balance_after, note, operator_id, idempotency_key)
    SELECT {book.id}, 'clear', amount::numeric, 0, $3, $4, $5 FROM updated
    RETURNING {book.id}, {_FIELDS}
    """


class Change(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    kind: Kind
    amount: Amount = Decimal(0)
    note: str = Field(default="", max_length=500)


class BalanceChange(Change):
    user_id: str = Field(min_length=1)


@dataclass(frozen=True, slots=True)
class Balance:
    limited: bool
    granted: float | None
    spend: float
    available: float | None
    # What was available right after money was last added. Null when unlimited or never topped up.
    full: float | None = None


def balance_of(granted: float | None, spend: float) -> Balance:
    return Balance(
        limited=granted is not None,
        granted=granted,
        spend=spend,
        available=None if granted is None else granted - spend,
    )


def signed_amount(change: Change) -> Decimal:
    match change.kind:
        case "topup" | "deduct" if change.amount == 0:
            raise HTTPException(422, "Amount must be greater than zero")
        case "topup":
            return change.amount
        case "deduct":
            return -change.amount
        case "clear" | "limit" | "unlimit":
            return Decimal(0)


async def read_balance(owner_id: str, book: Book = USERS) -> Balance:
    rows: Final = await upstream.query(
        f'SELECT max_budget, spend, {full_of(book)} AS "full" FROM {book.owners} u WHERE {book.id} = $1', owner_id
    )
    if not rows:
        raise HTTPException(404, f"{book.noun.capitalize()} {owner_id} does not exist")
    granted: Final = _float_or_none(rows[0]["max_budget"])
    live: Final = upstream.live_team_spend if book is TEAMS else upstream.live_spend
    spend: Final = await live(owner_id, float(rows[0]["spend"]), granted)
    return replace(balance_of(granted, spend), full=_float_or_none(rows[0]["full"]))


async def change_balance(change: BalanceChange, operator_id: str, idempotency_key: str) -> Row:
    return await change_in(USERS, change.user_id, change, operator_id, idempotency_key)


async def change_in(book: Book, owner_id: str, change: Change, operator_id: str, idempotency_key: str) -> Row:
    amount: Final = signed_amount(change)
    earlier: Final = await _entry_for(book, idempotency_key)
    if earlier is not None:
        return _same_change(book, earlier, owner_id, change, amount)
    current: Final = await read_balance(owner_id, book)
    if change.kind == "limit" and current.limited:
        raise HTTPException(409, f"This {book.noun} is already limited by balance")
    if change.kind == "deduct" and (current.available is None or current.available < change.amount):
        raise HTTPException(409, f"The {book.noun}'s balance is lower than the amount to deduct")
    if change.kind == "clear" and (current.available is None or current.available <= 0):
        raise HTTPException(409, f"This {book.noun} has no balance to clear")
    rows: Final = await _write(book, owner_id, change, amount, current.spend, operator_id, idempotency_key)
    await (upstream.forget_cached_team if book is TEAMS else upstream.forget_cached)(owner_id)
    if rows:
        return rows[0]
    raced: Final = await _entry_for(book, idempotency_key)
    if raced is None:
        raise HTTPException(409, "The balance changed while this request ran. Check it and try again.")
    return _same_change(book, raced, owner_id, change, amount)


async def _write(
    book: Book,
    owner_id: str,
    change: Change,
    amount: Decimal,
    spend: float,
    operator_id: str,
    idempotency_key: str,
) -> tuple[Row, ...]:
    signed: Final = (change.note, operator_id, idempotency_key)
    try:
        match change.kind:
            case "clear":
                return tuple(await upstream.query(_clear(book), owner_id, repr(spend), *signed))
            case "unlimit":
                return tuple(await upstream.query(_unlimit(book), owner_id, *signed))
            case _:
                return tuple(await upstream.query(_credit(book), owner_id, f"{amount:f}", change.kind, *signed))
    except Exception:
        # A failed statement rolls back whole. If the key exists now, a parallel request with it won the race.
        if await _entry_for(book, idempotency_key) is None:
            raise
        return ()


async def _entry_for(book: Book, idempotency_key: str) -> Row | None:
    rows: Final = await upstream.query(
        f"SELECT {book.id}, {_FIELDS} FROM {book.entries} WHERE idempotency_key = $1", idempotency_key
    )
    return rows[0] if rows else None


def _same_change(book: Book, entry: Row, owner_id: str, change: Change, amount: Decimal) -> Row:
    same_amount: Final = change.kind == "clear" or float(entry["amount"]) == float(amount)
    if (entry[book.id], entry["kind"]) != (owner_id, change.kind) or not same_amount:
        raise HTTPException(409, "This idempotency key was already used for a different change")
    return entry


@dataclass(frozen=True, slots=True)
class LedgerFilter:
    user_id: str | None = None
    kind: EntryKind | None = None
    since: datetime | None = None
    until: datetime | None = None


async def ledger(wanted: LedgerFilter, page: int, page_size: int) -> Row:
    rows: Final = await upstream.query(
        f"SELECT entry.*, u.user_email FROM (SELECT {ENTRY}, count(*) OVER ()::int AS total FROM loom.balance_entry "
        "WHERE ($1::text IS NULL OR user_id = $1) AND ($2::text IS NULL OR kind = $2) "
        "AND ($3::text IS NULL OR created_at >= ($3::text)::timestamptz) "
        "AND ($4::text IS NULL OR created_at < ($4::text)::timestamptz) "
        "ORDER BY balance_entry.id DESC LIMIT $5::int OFFSET $6::int) entry "
        'LEFT JOIN "LiteLLM_UserTable" u ON u.user_id = entry.user_id ORDER BY entry.id DESC',
        wanted.user_id,
        wanted.kind,
        wanted.since.isoformat() if wanted.since else None,
        wanted.until.isoformat() if wanted.until else None,
        page_size,
        (page - 1) * page_size,
    )
    return {"total": rows[0]["total"] if rows else 0, "items": rows}


async def team_ledger(team_id: str, page: int, page_size: int) -> Row:
    return upstream.page_of(
        await upstream.query(
            f"SELECT {_FIELDS}, count(*) OVER ()::int AS total FROM {TEAMS.entries} e WHERE team_id = $1 "
            "ORDER BY e.id DESC LIMIT $2::int OFFSET $3::int",
            team_id,
            page_size,
            (page - 1) * page_size,
        )
    )


def _float_or_none(value: object) -> float | None:
    return None if value is None else float(value)
