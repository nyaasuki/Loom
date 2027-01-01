-- What a user chose for themselves. Null follows the console's own setting.
CREATE TABLE loom.user_setting (
    user_id               text PRIMARY KEY,
    low_balance_threshold numeric(20, 8) CHECK (low_balance_threshold >= 0),
    updated_at            timestamptz NOT NULL DEFAULT now()
);

-- Where a console session is used from. LiteLLM keeps the session itself as a key.
CREATE TABLE loom.console_session (
    token   text PRIMARY KEY,
    agent   text NOT NULL DEFAULT '',
    address text NOT NULL DEFAULT '',
    seen_at timestamptz NOT NULL DEFAULT now()
);

-- Whichever worker moves started_at forward runs the job.
CREATE TABLE loom.job (
    name       text PRIMARY KEY,
    started_at timestamptz NOT NULL
);
