-- Migration: app_contact_tags_one_spelling
-- Created: 2026-12-24T12:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- Round 5 bug 9: a tag typed two ways ("café" with one sign for é, or e and an accent) is one tag. A
-- typed tag is saved composed (Unicode NFC) since fix-audience-tags-notes-and-filters TG1; this joins
-- the pairs saved before that (its D5 left them), and writes a tag saved only in another form composed.
--
--   app.fn_contact_tag_key            the form every spelling of a tag shares: composed, lower case
--                                     (`foldedName` in contact-tag.repository.ts)
--   app.fn_respell_tag_conditions     an audience condition tree naming a tag by its kept spelling
--   app.fn_merge_contact_tag_spellings   joins one organization's spellings, account by account
--
-- One tag = one channel account and one key, and only a key with a name that is not composed: two
-- composed names that differ in case ("Sale", "SALE") are another matter (DS-2) and stay, unless a
-- spelling of the same word is not composed, and so do names that differ in spaces.
--   kept row        the account's oldest app.contact_tags row: its id, colour and capitals, as a new
--                   add takes them (`findSpellings`); with no row, the spelling most people hold
--   kept spelling   that name composed; as it is when composing takes it past 50 characters
--   app.contacts    the kept spelling in the first one's place, held once, the other tags in order
--   counts          the live contacts who hold it; every pending delta of the tag goes, being counted
--   segments, broadcasts   their `tags` conditions name the kept spelling, so capitals that changed
--                   find the same people and the website ticks the tag
--   left alone      app.contact_tag_events (8 days of history, read by key), automations (their tags
--                   are matched by key, and an add takes the account's spelling), contacts.updated_at.
--                   No tag event is written: a merge must not start an automation (CG1)
-- A tag a rename, merge or delete job is changing now (CG7's 10 minutes) is left for the next run.
--
-- The previous release may save another such spelling until it is gone, so the every-minute tag-count
-- fold (contact-tag-count-fold.processor.ts) calls the function again for each organization whose
-- tags just changed. It is SECURITY INVOKER: there it sees its own organization only. Safe to run
-- again: nothing left to join, nothing written.
--
-- The migrator is RLS-subject, so the run sits between NO FORCE and FORCE ROW LEVEL SECURITY; the file
-- is one transaction, so a failure restores FORCE too. NO FORCE takes ACCESS EXCLUSIVE until commit:
-- app.contacts is taken last, so nobody waits for it while this file waits for another table, and each
-- wait ends after 2 seconds (the runner then tries the file again). From there the inbox waits for the
-- merge itself: three small tables read, then only the contacts who hold such a tag
-- (idx_contacts_tags_gin): 2 s for 20,000 holders of one tag locally, 14 s for 100,000, nothing to
-- merge = milliseconds. It gives up after 20 seconds, which stops the deploy with nothing changed.
-- Before the release, time it on a copy of production: docs/reference/data/migrations.md, "Long-held
-- locks in the release after v9.9.0".

SET LOCAL statement_timeout = '20s';
SET LOCAL lock_timeout = '2s';

CREATE OR REPLACE FUNCTION app.fn_contact_tag_key (name_param TEXT) RETURNS TEXT
LANGUAGE sql
IMMUTABLE
STRICT
PARALLEL SAFE
AS $$
  SELECT normalize(lower(normalize(name_param, NFC)), NFC);
$$;

CREATE OR REPLACE FUNCTION app.fn_respell_tag_conditions (
  node_param JSONB,
  tag_key_param TEXT,
  spelling_param TEXT
) RETURNS JSONB
LANGUAGE plpgsql
IMMUTABLE
SET search_path = app, pg_temp
AS $$
BEGIN
  IF jsonb_typeof(node_param -> 'items') = 'array' THEN
    RETURN jsonb_set(node_param, '{items}', (
      SELECT coalesce(
        jsonb_agg(
          app.fn_respell_tag_conditions(item.value, tag_key_param, spelling_param)
          ORDER BY item.position
        ),
        '[]'::jsonb
      )
      FROM jsonb_array_elements(node_param -> 'items') WITH ORDINALITY AS item (value, position)
    ));
  END IF;
  IF node_param ->> 'field' = 'tags' AND jsonb_typeof(node_param -> 'values') = 'array' THEN
    RETURN jsonb_set(node_param, '{values}', (
      SELECT coalesce(
        jsonb_agg(
          CASE WHEN named.is_this_tag THEN to_jsonb(spelling_param) ELSE named.value END
          ORDER BY named.position
        ) FILTER (WHERE NOT named.is_this_tag OR named.occurrence = 1),
        '[]'::jsonb
      )
      FROM (
        SELECT keyed.*,
          row_number() OVER (PARTITION BY keyed.is_this_tag ORDER BY keyed.position) AS occurrence
        FROM (
          SELECT listed.value, listed.position,
            app.fn_contact_tag_key(btrim(listed.value #>> '{}'))
              IS NOT DISTINCT FROM tag_key_param AS is_this_tag
          FROM jsonb_array_elements(node_param -> 'values')
            WITH ORDINALITY AS listed (value, position)
        ) AS keyed
      ) AS named
    ));
  END IF;
  RETURN node_param;
END;
$$;

CREATE OR REPLACE FUNCTION app.fn_merge_contact_tag_spellings (organization_id_param BIGINT)
RETURNS INTEGER
LANGUAGE plpgsql
SET search_path = app, pg_temp
AS $$
DECLARE
  tag_group RECORD;
  kept_spelling TEXT;
  replaced_names TEXT[];
  merged_count INTEGER := 0;
BEGIN
  FOR tag_group IN
    WITH named AS (
      SELECT tag.channel_account_id, tag.name::text AS name, tag.id AS contact_tag_id, 0 AS held
      FROM app.contact_tags AS tag
      WHERE tag.organization_id = organization_id_param
      UNION ALL
      SELECT counts.channel_account_id, counts.tag::text, NULL, counts.contact_count
      FROM app.contact_tag_counts AS counts
      WHERE counts.organization_id = organization_id_param
      UNION ALL
      SELECT deltas.channel_account_id, deltas.tag::text, NULL, deltas.change
      FROM app.contact_tag_count_deltas AS deltas
      WHERE deltas.organization_id = organization_id_param
    ),
    spelled AS (
      SELECT named.channel_account_id, named.name,
        min(named.contact_tag_id) AS contact_tag_id, sum(named.held) AS held
      FROM named
      GROUP BY named.channel_account_id, named.name
    )
    SELECT spelled.channel_account_id,
      app.fn_contact_tag_key(spelled.name) AS tag_key,
      min(spelled.contact_tag_id) AS kept_tag_id,
      (array_agg(
        spelled.name
        ORDER BY spelled.contact_tag_id NULLS LAST, spelled.held DESC, spelled.name
      ))[1] AS kept_name,
      array_agg(spelled.name) AS names
    FROM spelled
    GROUP BY spelled.channel_account_id, app.fn_contact_tag_key(spelled.name)
    HAVING bool_or(spelled.name IS NOT NFC NORMALIZED)
    ORDER BY spelled.channel_account_id, tag_key
  LOOP
    kept_spelling := normalize(tag_group.kept_name, NFC);
    IF char_length(kept_spelling) > 50 THEN
      kept_spelling := tag_group.kept_name;
    END IF;
    IF tag_group.names = ARRAY[kept_spelling] THEN
      CONTINUE;
    END IF;
    IF EXISTS (
      SELECT 1 FROM app.contact_bulk_actions AS action
      WHERE action.organization_id = organization_id_param
        AND action.channel_account_id = tag_group.channel_account_id
        AND action.status = 'running'
        AND action.action IN ('rename_tag', 'remove_tag')
        AND action.last_piece_at > now() - interval '10 minutes'
        AND tag_group.tag_key IN (
          app.fn_contact_tag_key(action.tag), app.fn_contact_tag_key(action.target_tag)
        )
    ) THEN
      CONTINUE;
    END IF;
    replaced_names := array_remove(tag_group.names, kept_spelling);

    -- In id order, as a bulk piece locks them, before any count.
    PERFORM contact.id
    FROM app.contacts AS contact
    WHERE contact.organization_id = organization_id_param
      AND contact.channel_account_id = tag_group.channel_account_id
      AND contact.deleted_at IS NULL
      AND contact.tags && replaced_names
    ORDER BY contact.id
    FOR NO KEY UPDATE;

    UPDATE app.contacts AS contact
    SET tags = (
      SELECT array_agg(
        CASE WHEN held.is_this_tag THEN kept_spelling ELSE held.tag END ORDER BY held.position
      ) FILTER (WHERE NOT held.is_this_tag OR held.occurrence = 1)
      FROM (
        SELECT keyed.*,
          row_number() OVER (PARTITION BY keyed.is_this_tag ORDER BY keyed.position) AS occurrence
        FROM (
          SELECT listed.tag, listed.position,
            app.fn_contact_tag_key(listed.tag) = tag_group.tag_key AS is_this_tag
          FROM unnest(contact.tags) WITH ORDINALITY AS listed (tag, position)
        ) AS keyed
      ) AS held
    )
    WHERE contact.organization_id = organization_id_param
      AND contact.channel_account_id = tag_group.channel_account_id
      AND contact.deleted_at IS NULL
      AND contact.tags && replaced_names;

    DELETE FROM app.contact_tags AS tag
    WHERE tag.organization_id = organization_id_param
      AND tag.channel_account_id = tag_group.channel_account_id
      AND tag.name = ANY (tag_group.names)
      AND tag.id <> tag_group.kept_tag_id;

    UPDATE app.contact_tags AS tag
    SET name = kept_spelling, updated_at = now()
    WHERE tag.id = tag_group.kept_tag_id
      AND tag.organization_id = organization_id_param
      AND tag.name <> kept_spelling;

    -- One statement, so one snapshot: a tag change counted here has its delta deleted here, and one
    -- committed later is in neither.
    WITH counted_deltas AS (
      DELETE FROM app.contact_tag_count_deltas AS deltas
      WHERE deltas.organization_id = organization_id_param
        AND deltas.channel_account_id = tag_group.channel_account_id
        AND app.fn_contact_tag_key(deltas.tag) = tag_group.tag_key
    ),
    replaced_counts AS (
      DELETE FROM app.contact_tag_counts AS counts
      WHERE counts.organization_id = organization_id_param
        AND counts.channel_account_id = tag_group.channel_account_id
        AND counts.tag = ANY (replaced_names)
    )
    INSERT INTO app.contact_tag_counts AS counts
      (organization_id, channel_account_id, tag, contact_count)
    SELECT organization_id_param, tag_group.channel_account_id, kept_spelling, count(*)::int
    FROM app.contacts AS contact
    WHERE contact.organization_id = organization_id_param
      AND contact.channel_account_id = tag_group.channel_account_id
      AND contact.deleted_at IS NULL
      AND contact.tags @> ARRAY[kept_spelling]
    ON CONFLICT (organization_id, channel_account_id, tag)
    DO UPDATE SET contact_count = excluded.contact_count;

    DELETE FROM app.contact_tag_counts AS counts
    WHERE counts.organization_id = organization_id_param
      AND counts.channel_account_id = tag_group.channel_account_id
      AND counts.tag = kept_spelling
      AND counts.contact_count = 0;

    UPDATE app.segments AS segment
    SET conditions = respelled.conditions
    FROM (
      SELECT named.id,
        app.fn_respell_tag_conditions(named.conditions, tag_group.tag_key, kept_spelling)
          AS conditions
      FROM app.segments AS named
      WHERE named.organization_id = organization_id_param
        AND named.channel_account_id = tag_group.channel_account_id
        AND named.deleted_at IS NULL
    ) AS respelled
    WHERE segment.id = respelled.id
      AND segment.conditions <> respelled.conditions;

    UPDATE app.broadcasts AS broadcast
    SET conditions = respelled.conditions
    FROM (
      SELECT named.id,
        app.fn_respell_tag_conditions(named.conditions, tag_group.tag_key, kept_spelling)
          AS conditions
      FROM app.broadcasts AS named
      WHERE named.organization_id = organization_id_param
        AND named.channel_account_id = tag_group.channel_account_id
        AND named.deleted_at IS NULL
        AND named.conditions IS NOT NULL
    ) AS respelled
    WHERE broadcast.id = respelled.id
      AND broadcast.conditions <> respelled.conditions;

    merged_count := merged_count + 1;
  END LOOP;
  RETURN merged_count;
END;
$$;

REVOKE EXECUTE ON FUNCTION app.fn_contact_tag_key (TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.fn_respell_tag_conditions (JSONB, TEXT, TEXT) FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION app.fn_merge_contact_tag_spellings (BIGINT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app.fn_contact_tag_key (TEXT) TO magnozy_be_app;
GRANT EXECUTE ON FUNCTION app.fn_respell_tag_conditions (JSONB, TEXT, TEXT) TO magnozy_be_app;
GRANT EXECUTE ON FUNCTION app.fn_merge_contact_tag_spellings (BIGINT) TO magnozy_be_app;

ALTER TABLE app.contact_tags NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app.contact_tag_counts NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app.contact_tag_count_deltas NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app.contact_bulk_actions NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app.segments NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app.broadcasts NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app.contacts NO FORCE ROW LEVEL SECURITY;

DO $$
DECLARE
  affected RECORD;
BEGIN
  FOR affected IN
    SELECT tag.organization_id FROM app.contact_tags AS tag WHERE tag.name IS NOT NFC NORMALIZED
    UNION
    SELECT counts.organization_id FROM app.contact_tag_counts AS counts
    WHERE counts.tag IS NOT NFC NORMALIZED
    UNION
    SELECT deltas.organization_id FROM app.contact_tag_count_deltas AS deltas
    WHERE deltas.tag IS NOT NFC NORMALIZED
  LOOP
    PERFORM app.fn_merge_contact_tag_spellings(affected.organization_id);
  END LOOP;
END;
$$;

ALTER TABLE app.contacts FORCE ROW LEVEL SECURITY;
ALTER TABLE app.broadcasts FORCE ROW LEVEL SECURITY;
ALTER TABLE app.segments FORCE ROW LEVEL SECURITY;
ALTER TABLE app.contact_bulk_actions FORCE ROW LEVEL SECURITY;
ALTER TABLE app.contact_tag_count_deltas FORCE ROW LEVEL SECURITY;
ALTER TABLE app.contact_tag_counts FORCE ROW LEVEL SECURITY;
ALTER TABLE app.contact_tags FORCE ROW LEVEL SECURITY;
