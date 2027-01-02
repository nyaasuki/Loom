-- Channels that take over what their provider offers. A channel without a row never did.
CREATE TABLE loom.channel_follow (
    channel_id text PRIMARY KEY,
    automatic  boolean NOT NULL,
    -- Every model the provider has listed so far. A model in here is never added again, so one an administrator
    -- removed or left out stays out.
    known      jsonb NOT NULL DEFAULT '[]',
    checked_at timestamptz NOT NULL DEFAULT now(),
    error      text NOT NULL DEFAULT '',
    -- The latest check that changed something: {"added": [...], "paused": [...], "resumed": [...]}
    changes    jsonb,
    changed_at timestamptz
);
