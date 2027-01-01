"""Single-use codes that credit the balance of whoever redeems them.

Claiming the code, crediting the user and writing the ledger row are one SQL statement, so a code is never used up
without a credit and never credits twice.
"""

import hashlib
import secrets
from decimal import Decimal
from typing import Annotated, Final, Literal

from fastapi import HTTPException
from pydantic import AwareDatetime, BaseModel, ConfigDict, Field

from loom_server import upstream
from loom_server.balance import ENTRY
from loom_server.upstream import Row

# Letters and digits that are hard to confuse. 16 of them carry 80 bits, far beyond guessing.
_ALPHABET: Final = "0123456789ABCDEFGHJKMNPQRSTVWXYZ"
_LENGTH: Final = 16
_LOOKALIKES: Final = str.maketrans({"O": "0", "I": "1", "L": "1"})

Status = Literal["all", "unused", "used", "expired", "disabled"]

_STATUS: Final = (
    "CASE WHEN c.used_at IS NOT NULL THEN 'used' WHEN c.disabled_at IS NOT NULL THEN 'disabled' "
    "WHEN b.expires_at <= now() THEN 'expired' ELSE 'unused' END"
)

# $1 user, $2 code hash
_REDEEM: Final = f"""
WITH claimed AS (
    UPDATE loom.redeem_code c
    SET used_by = $1, used_at = now()
    FROM loom.redeem_batch b
    WHERE b.id = c.batch_id AND c.code_hash = $2 AND {_STATUS} = 'unused'
      AND EXISTS (SELECT 1 FROM "LiteLLM_UserTable" WHERE user_id = $1 AND max_budget IS NOT NULL)
    RETURNING c.id, c.hint, b.amount
), updated AS (
    UPDATE "LiteLLM_UserTable" u
    SET max_budget = COALESCE(u.max_budget, u.spend) + claimed.amount::float8,
        budget_duration = NULL, budget_reset_at = NULL, updated_at = now()
    FROM claimed WHERE u.user_id = $1
    RETURNING u.user_id, u.max_budget - u.spend AS balance
)
INSERT INTO loom.balance_entry (user_id, kind, amount, balance_after, note, operator_id, idempotency_key)
SELECT updated.user_id, 'redeem', claimed.amount, updated.balance::numeric, '兑换码尾号 ' || claimed.hint,
       updated.user_id, 'redeem:' || claimed.id
FROM updated, claimed
RETURNING {ENTRY}
"""

_FIND: Final = f"""
SELECT c.id::int8 AS id, c.used_by, {_STATUS} AS status
FROM loom.redeem_code c JOIN loom.redeem_batch b ON b.id = c.batch_id WHERE c.code_hash = $1
"""

_CREATE: Final = """
WITH batch AS (
    INSERT INTO loom.redeem_batch (amount, note, expires_at, created_by)
    VALUES (($1::text)::numeric, $2, ($3::text)::timestamptz, $4) RETURNING id
), codes AS (
    INSERT INTO loom.redeem_code (batch_id, code_hash, hint)
    SELECT batch.id, made.hash, made.hint FROM batch, unnest($5::text[], $6::text[]) AS made (hash, hint)
)
SELECT id::int8 AS id FROM batch
"""

_BATCHES: Final = f"""
SELECT b.id::int8 AS id, b.amount::float8 AS amount, b.note, b.expires_at, b.created_by, b.created_at,
       count(c.id)::int AS codes,
       count(*) FILTER (WHERE {_STATUS} = 'used')::int AS used,
       count(*) FILTER (WHERE {_STATUS} = 'unused')::int AS unused,
       count(*) OVER ()::int AS total
FROM loom.redeem_batch b JOIN loom.redeem_code c ON c.batch_id = b.id
GROUP BY b.id ORDER BY b.id DESC LIMIT $1::int OFFSET $2::int
"""

_CODES: Final = f"""
SELECT c.id::int8 AS id, c.hint, {_STATUS} AS status, c.used_by, u.user_email AS used_by_email, c.used_at,
       count(*) OVER ()::int AS total
FROM loom.redeem_code c JOIN loom.redeem_batch b ON b.id = c.batch_id
LEFT JOIN "LiteLLM_UserTable" u ON u.user_id = c.used_by
WHERE c.batch_id = $1::int8 AND ($2::text = 'all' OR {_STATUS} = $2)
ORDER BY c.used_at DESC NULLS LAST, c.id LIMIT $3::int OFFSET $4::int
"""

_DISABLE: Final = """
UPDATE loom.redeem_code SET disabled_at = now()
WHERE batch_id = $1::int8 AND ($2::int8 IS NULL OR id = $2::int8) AND used_at IS NULL AND disabled_at IS NULL
RETURNING id::int8 AS id
"""


class NewBatch(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    amount: Annotated[Decimal, Field(gt=0, le=1_000_000, decimal_places=8)]
    count: int = Field(ge=1, le=1000)
    expires_at: AwareDatetime | None = None
    note: str = Field(default="", max_length=500)


class Disabled(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid")

    batch_id: int
    code_id: int | None = None


def new_code() -> str:
    letters: Final = "".join(secrets.choice(_ALPHABET) for _ in range(_LENGTH))
    return "-".join(letters[start : start + 4] for start in range(0, _LENGTH, 4))


def code_hash(code: str) -> str:
    """Case, spaces, dashes and look-alike letters do not matter when a code is typed in."""
    plain: Final = "".join(letter for letter in code.upper() if letter.isalnum()).translate(_LOOKALIKES)
    return hashlib.sha256(plain.encode()).hexdigest()


async def create_batch(batch: NewBatch, operator_id: str) -> Row:
    codes: Final = tuple(new_code() for _ in range(batch.count))
    rows: Final = await upstream.query(
        _CREATE,
        f"{batch.amount:f}",
        batch.note,
        batch.expires_at.isoformat() if batch.expires_at else None,
        operator_id,
        [code_hash(code) for code in codes],
        [code[-4:] for code in codes],
    )
    return {"id": rows[0]["id"], "codes": codes}


async def batches(page: int, page_size: int) -> Row:
    rows: Final = await upstream.query(_BATCHES, page_size, (page - 1) * page_size)
    return {"total": rows[0]["total"] if rows else 0, "items": rows}


async def codes_in(batch_id: int, status: Status, page: int, page_size: int) -> Row:
    rows: Final = await upstream.query(_CODES, batch_id, status, page_size, (page - 1) * page_size)
    return {"total": rows[0]["total"] if rows else 0, "items": rows}


async def disable(wanted: Disabled) -> Row:
    return {"disabled": len(await upstream.query(_DISABLE, wanted.batch_id, wanted.code_id))}


async def require_usable(code: str) -> None:
    found: Final = await _find(code)
    if found["status"] != "unused":
        raise HTTPException(409, f"This code is {found['status']}")


async def redeem(user_id: str, code: str) -> Row:
    rows: Final = await upstream.query(_REDEEM, user_id, code_hash(code))
    if rows:
        await upstream.forget_cached_user(user_id)
        return rows[0]
    found: Final = await _find(code)
    if found["used_by"] == user_id:
        # The response to the first attempt was lost. Answer with the credit it made.
        earlier: Final = await upstream.query(
            f"SELECT {ENTRY} FROM loom.balance_entry WHERE idempotency_key = $1", f"redeem:{found['id']}"
        )
        return earlier[0]
    if found["status"] != "unused":
        raise HTTPException(409, f"This code is {found['status']}")
    raise HTTPException(409, "This account has no spending limit, so it does not need a code")


async def _find(code: str) -> Row:
    rows: Final = await upstream.query(_FIND, code_hash(code))
    if not rows:
        raise HTTPException(404, "This code does not exist")
    return rows[0]
