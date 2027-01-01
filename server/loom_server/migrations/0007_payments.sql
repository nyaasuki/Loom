ALTER TABLE loom.balance_entry DROP CONSTRAINT balance_entry_kind_check;
ALTER TABLE loom.balance_entry ADD CONSTRAINT balance_entry_kind_check
    CHECK (kind IN ('topup', 'deduct', 'clear', 'limit', 'unlimit', 'redeem', 'payment'));

-- Keys are encrypted with LiteLLM's salt key. rate is how much of the currency one dollar of balance costs.
CREATE TABLE loom.stripe_account (
    singleton      boolean PRIMARY KEY DEFAULT true CHECK (singleton),
    secret_key     text NOT NULL,
    key_hint       text NOT NULL,
    webhook_secret text NOT NULL DEFAULT '',
    currency       text NOT NULL,
    rate           numeric(20, 8) NOT NULL CHECK (rate > 0),
    minimum        numeric(20, 8) NOT NULL CHECK (minimum > 0),
    maximum        numeric(20, 8) NOT NULL,
    presets        jsonb NOT NULL DEFAULT '[]',
    updated_at     timestamptz NOT NULL DEFAULT now()
);

-- credit is in dollars, charged in the smallest unit of the currency. credited_at stays null if the user is gone.
CREATE TABLE loom.payment (
    id          text PRIMARY KEY,
    user_id     text NOT NULL,
    credit      numeric(20, 8) NOT NULL CHECK (credit > 0),
    charged     bigint NOT NULL CHECK (charged > 0),
    currency    text NOT NULL,
    status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'processing', 'paid', 'failed', 'expired')),
    session_id  text UNIQUE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    checked_at  timestamptz NOT NULL DEFAULT now(),
    credited_at timestamptz
);
CREATE INDEX payment_user_idx ON loom.payment (user_id, created_at DESC);
CREATE INDEX payment_unsettled_idx ON loom.payment (checked_at) WHERE status IN ('open', 'processing');
