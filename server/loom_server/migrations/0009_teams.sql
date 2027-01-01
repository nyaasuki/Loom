-- The team itself is LiteLLM's. Its members are kept here, because LiteLLM gives team managers only with a license.
CREATE TABLE loom.team_member (
    team_id    text NOT NULL,
    user_id    text NOT NULL,
    role       text NOT NULL CHECK (role IN ('manager', 'member')),
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (team_id, user_id)
);
CREATE INDEX team_member_user_idx ON loom.team_member (user_id);

CREATE TABLE loom.team_balance_entry (
    id              bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    team_id         text NOT NULL,
    kind            text NOT NULL CHECK (kind IN ('topup', 'deduct', 'clear', 'limit', 'unlimit')),
    amount          numeric(20, 8) NOT NULL,
    balance_after   numeric(20, 8),
    note            text NOT NULL DEFAULT '',
    operator_id     text NOT NULL,
    idempotency_key text NOT NULL UNIQUE,
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX team_balance_entry_team_idx ON loom.team_balance_entry (team_id, id DESC);

CREATE TABLE loom.team_balance_notice (
    team_id text PRIMARY KEY,
    level   text NOT NULL CHECK (level IN ('low', 'empty')),
    sent_at timestamptz NOT NULL DEFAULT now()
);
