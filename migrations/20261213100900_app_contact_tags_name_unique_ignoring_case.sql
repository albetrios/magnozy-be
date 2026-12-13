-- migration-safety: allow create_index_without_concurrently reason="app.contact_tags holds one small row per tag of an account; the build must run in the transaction of the clash check before it, so a clash stops the file before any index exists"
-- Migration: app_contact_tags_name_unique_ignoring_case
-- Created: 2026-12-13T10:09:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE row R9 (routes-final § 9, 9-D2, D8): a tag name is unique
-- per channel account IGNORING CASE — "VIP" and "vip" are one tag. Names keep the case they were given
-- (L-D42); only the uniqueness changes.
--
--   app.contact_tags  + idx_contact_tags_account_name_lower UNIQUE (organization_id, channel_account_id, lower(name))
--                     the create route's conflict (409 contact_tag_name_taken), the on-demand insert's
--                     ON CONFLICT DO NOTHING (no target) and the rename's clash check.
--                     idx_contact_tags_account_name (case-sensitive) STAYS for now: the previous release's
--                     on-demand insert names it as its ON CONFLICT target while this file applies and after a
--                     rollback (expand / contract, docs/reference/data/migrations.md). A later contract
--                     migration drops it once no running release names it.
--
-- The clash check first: the file STOPS (RAISE EXCEPTION, nothing changed) when one account holds two names
-- equal ignoring case — in its tag rows (app.contact_tags) or among the names its contacts hold now
-- (app.contact_tag_counts plus the pending app.contact_tag_count_deltas, a total above 0, as the tag list
-- reads them). The message names each account (internal organization and channel account ids) and its
-- clashing names. The owner merges each set (POST /api/v1/app/contact-tags/merge) or renames one, then the
-- migration runs again. The three tables are read between NO FORCE and FORCE (the migrator is RLS-subject:
-- under FORCE it would read zero rows and find no clash); one statement reads them all.

ALTER TABLE app.contact_tags NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_tag_counts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_tag_count_deltas NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE
  clash_list text;
BEGIN
  WITH pending AS (
    SELECT deltas.organization_id, deltas.channel_account_id, deltas.tag, sum(deltas.change) AS change
    FROM app.contact_tag_count_deltas AS deltas
    GROUP BY deltas.organization_id, deltas.channel_account_id, deltas.tag
  ),
  held AS (
    SELECT
      coalesce(folded.organization_id, pending.organization_id) AS organization_id,
      coalesce(folded.channel_account_id, pending.channel_account_id) AS channel_account_id,
      coalesce(folded.tag, pending.tag) AS name
    FROM app.contact_tag_counts AS folded
    FULL JOIN pending
      ON pending.organization_id = folded.organization_id
      AND pending.channel_account_id = folded.channel_account_id
      AND pending.tag = folded.tag
    WHERE coalesce(folded.contact_count, 0) + coalesce(pending.change, 0) > 0
  ),
  named AS (
    SELECT tags.organization_id, tags.channel_account_id, tags.name FROM app.contact_tags AS tags
    UNION
    SELECT held.organization_id, held.channel_account_id, held.name FROM held
  ),
  clashes AS (
    SELECT
      named.organization_id,
      named.channel_account_id,
      lower(named.name) AS folded_name,
      string_agg(quote_literal(named.name), ', ' ORDER BY named.name) AS names
    FROM named
    GROUP BY named.organization_id, named.channel_account_id, lower(named.name)
    HAVING count(*) > 1
  )
  SELECT string_agg(
    format('organization_id %s, channel_account_id %s: %s', clashes.organization_id, clashes.channel_account_id, clashes.names),
    '; ' ORDER BY clashes.organization_id, clashes.channel_account_id, clashes.folded_name
  )
  INTO clash_list
  FROM clashes;
  IF clash_list IS NOT NULL THEN
    RAISE EXCEPTION USING
      ERRCODE = 'unique_violation',
      MESSAGE = 'app.contact_tags: tag names equal ignoring case on one channel account — ' || clash_list,
      HINT = 'Merge each set (POST /api/v1/app/contact-tags/merge) or rename one of them, then run the migration again.';
  END IF;
END
$$;
--> statement-breakpoint
ALTER TABLE app.contact_tag_count_deltas FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_tag_counts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_tags FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- One tag per account and name in any case (9-D2).
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_tags_account_name_lower ON app.contact_tags USING btree (organization_id, channel_account_id, lower(name));
