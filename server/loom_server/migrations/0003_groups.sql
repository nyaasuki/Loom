-- What administrators sell: a set of channels at a price. Users never see the channels themselves.
CREATE TABLE loom.channel_group (
    id text PRIMARY KEY,
    name text NOT NULL UNIQUE,
    note text NOT NULL DEFAULT '',
    ratio numeric NOT NULL DEFAULT 1 CHECK (ratio >= 0),
    channels text[] NOT NULL DEFAULT '{}',
    tags text[] NOT NULL DEFAULT '{}',
    enabled boolean NOT NULL DEFAULT true,
    -- Whether users may choose it, unless loom.group_access says otherwise for one user.
    selectable boolean NOT NULL DEFAULT true,
    -- Whether keys without a choice of their own use it, in the order of position.
    automatic boolean NOT NULL DEFAULT false,
    position integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now()
);

-- A tag's keywords say which models its order of groups applies to.
CREATE TABLE loom.group_tag (
    name text PRIMARY KEY,
    keywords text[] NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE loom.group_access (
    user_id text NOT NULL,
    group_id text NOT NULL REFERENCES loom.channel_group (id) ON DELETE CASCADE,
    allowed boolean NOT NULL,
    updated_by text NOT NULL,
    updated_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (user_id, group_id)
);
