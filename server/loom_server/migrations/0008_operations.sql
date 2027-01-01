CREATE TABLE loom.announcement (
    id         bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    title      text NOT NULL,
    body       text NOT NULL DEFAULT '',
    level      text NOT NULL DEFAULT 'info' CHECK (level IN ('info', 'warning')),
    pinned     boolean NOT NULL DEFAULT false,
    starts_at  timestamptz NOT NULL DEFAULT now(),
    ends_at    timestamptz,
    created_by text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(),
    updated_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE loom.user_setting ADD COLUMN announcements_seen_at timestamptz;

-- What administrators changed. details holds only fields known to be free of secrets.
CREATE TABLE loom.operation (
    id          bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    operator_id text NOT NULL,
    action      text NOT NULL,
    target      text NOT NULL DEFAULT '',
    fields      jsonb NOT NULL DEFAULT '[]',
    details     jsonb NOT NULL DEFAULT '{}',
    address     text NOT NULL DEFAULT '',
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX operation_operator_idx ON loom.operation (operator_id, id DESC);
CREATE INDEX operation_time_idx ON loom.operation (created_at);
