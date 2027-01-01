-- The password is encrypted with LiteLLM's salt key.
CREATE TABLE loom.mail_server (
    singleton    boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    host         text NOT NULL,
    port         integer NOT NULL,
    security     text NOT NULL CHECK (security IN ('tls', 'starttls', 'none')),
    username     text NOT NULL DEFAULT '',
    password     text NOT NULL DEFAULT '',
    sender       text NOT NULL,
    sender_name  text NOT NULL DEFAULT '',
    failed_at    timestamptz,
    failure      text,
    updated_at   timestamptz NOT NULL DEFAULT now()
);

-- Proves that whoever registers can read mail at the address. Only a hash of the code is kept.
CREATE TABLE loom.email_code (
    email      text PRIMARY KEY,
    code_hash  text NOT NULL,
    attempts   integer NOT NULL DEFAULT 0,
    sent_at    timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);

CREATE TABLE loom.password_reset (
    user_id    text PRIMARY KEY,
    token_hash text NOT NULL UNIQUE,
    sent_at    timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL
);

-- One row while a user's balance is low, so each drop is announced once. level says what was announced.
CREATE TABLE loom.balance_notice (
    user_id text PRIMARY KEY,
    level   text NOT NULL CHECK (level IN ('low', 'empty')),
    sent_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE loom.user_setting ADD COLUMN balance_mail boolean NOT NULL DEFAULT true;
