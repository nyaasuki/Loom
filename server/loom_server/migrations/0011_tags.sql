-- A tag is a kind of model. The first tag, by position, with a keyword in a model's name covers it, and sets what is
-- added to its official price. Without a markup of its own, a tag follows the one for all other models.
ALTER TABLE loom.group_tag
    ADD COLUMN icon text NOT NULL DEFAULT '',
    ADD COLUMN position integer NOT NULL DEFAULT 0,
    ADD COLUMN percentage float8,
    ADD COLUMN fixed_amount float8 NOT NULL DEFAULT 0;

-- Tags that administrators made themselves go first, since they are usually narrower than the common ones.
WITH common (name, icon, keywords, place) AS (VALUES
    ('Claude', 'brand:claude', ARRAY['claude'], 1),
    ('GPT', 'brand:openai', ARRAY['gpt', 'codex', 'o1', 'o3', 'o4'], 2),
    ('Gemini', 'brand:gemini', ARRAY['gemini', 'gemma'], 3),
    ('DeepSeek', 'brand:deepseek', ARRAY['deepseek'], 4),
    ('Qwen', 'brand:qwen', ARRAY['qwen', 'qwq', 'qvq'], 5),
    ('GLM', 'brand:zhipu', ARRAY['glm'], 6),
    ('Kimi', 'brand:kimi', ARRAY['kimi', 'moonshot'], 7),
    ('Grok', 'brand:grok', ARRAY['grok'], 8),
    ('豆包', 'brand:doubao', ARRAY['doubao'], 9),
    ('MiniMax', 'brand:minimax', ARRAY['minimax'], 10),
    ('MiMo', 'brand:xiaomimimo', ARRAY['mimo'], 11),
    ('Mistral', 'brand:mistral', ARRAY['mistral', 'ministral', 'magistral', 'codestral', 'devstral', 'pixtral'], 12),
    ('混元', 'brand:hunyuan', ARRAY['hunyuan'], 13)
), own AS (
    UPDATE loom.group_tag t
    SET position = placed.place
    FROM (
        SELECT g.name, row_number() OVER (ORDER BY g.created_at, g.name) AS place
        FROM loom.group_tag g WHERE lower(g.name) NOT IN (SELECT lower(c.name) FROM common c)
    ) placed
    WHERE t.name = placed.name
), merged AS (
    -- The name stays as it was written, because keys refer to it.
    UPDATE loom.group_tag t
    SET icon = c.icon, position = 1000 + c.place,
        keywords = c.keywords || ARRAY(
            SELECT word FROM unnest(t.keywords) AS word
            WHERE NOT EXISTS (SELECT 1 FROM unnest(c.keywords) AS held WHERE lower(word) LIKE '%' || held || '%')
        )
    FROM common c WHERE lower(t.name) = lower(c.name)
)
INSERT INTO loom.group_tag (name, icon, keywords, position)
SELECT c.name, c.icon, c.keywords, 1000 + c.place FROM common c
WHERE NOT EXISTS (SELECT 1 FROM loom.group_tag t WHERE lower(t.name) = lower(c.name));

-- A group's tags now follow from the models in its channels. A new group is used by every key that has no order of
-- its own, and channels takes their order from the array. Channels in together share requests with the one before them.
ALTER TABLE loom.channel_group
    DROP COLUMN tags,
    ALTER COLUMN automatic SET DEFAULT true,
    ADD COLUMN together text[] NOT NULL DEFAULT '{}';

-- The order used to be a number on each channel. LiteLLM makes its table before this runs, but not in every setup.
DO $$
BEGIN
    IF to_regclass('"LiteLLM_CredentialsTable"') IS NULL THEN
        RETURN;
    END IF;
    WITH held AS (
        SELECT g.id, item.channel, item.place,
               COALESCE((c.credential_info #>> '{loom_channel,rules,priority}')::int, 1) AS priority
        FROM loom.channel_group g CROSS JOIN unnest(g.channels) WITH ORDINALITY AS item (channel, place)
        LEFT JOIN "LiteLLM_CredentialsTable" c ON c.credential_name = item.channel
    ), compared AS (
        SELECT *, lag(priority) OVER (PARTITION BY id ORDER BY priority, place) = priority AS same FROM held
    ), ordered AS (
        SELECT id, array_agg(channel ORDER BY priority, place) AS channels,
               COALESCE(array_agg(channel) FILTER (WHERE same), '{}') AS together
        FROM compared GROUP BY id
    )
    UPDATE loom.channel_group g SET channels = o.channels, together = o.together FROM ordered o WHERE g.id = o.id;
    UPDATE "LiteLLM_CredentialsTable" SET credential_info = credential_info #- '{loom_channel,rules,priority}'
    WHERE credential_info #> '{loom_channel,rules,priority}' IS NOT NULL;
END $$;
