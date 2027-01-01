ALTER TABLE loom.balance_entry DROP CONSTRAINT balance_entry_kind_check;
ALTER TABLE loom.balance_entry ADD CONSTRAINT balance_entry_kind_check
    CHECK (kind IN ('topup', 'deduct', 'clear', 'limit', 'unlimit', 'redeem'));

CREATE TABLE loom.redeem_batch (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    amount     numeric(20, 8) NOT NULL CHECK (amount > 0),
    note       text NOT NULL DEFAULT '',
    expires_at timestamptz,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- Only a hash of each code is kept. hint is its last four characters, to tell codes apart.
CREATE TABLE loom.redeem_code (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    batch_id    bigint NOT NULL REFERENCES loom.redeem_batch (id),
    code_hash   text NOT NULL UNIQUE,
    hint        text NOT NULL,
    used_by     text,
    used_at     timestamptz,
    disabled_at timestamptz
);
CREATE INDEX redeem_code_batch_idx ON loom.redeem_code (batch_id, id);
