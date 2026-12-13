-- Migration: app_broadcast_recipients_public_id_tapped_at
-- Created: 2026-12-13T10:12:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow set_not_null_on_existing_column reason="public_id is added and filled in this same transaction, under the ACCESS EXCLUSIVE lock its ADD COLUMN takes, and keeps a database default from then on — no row can be without one when NOT NULL is set; one scan of a table whose rows go 90 days after they were made (98 days after their week with scaled sweeps)"
-- migration-safety: allow create_index_without_concurrently reason="app.broadcast_recipients is split by week and a partitioned index cannot be built CONCURRENTLY; the parts hold about 15 weeks of recipients at most, and the table is already locked by the column adds and the fill of this same transaction"
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE row R12 (routes-final § 11.B — 11.B-D2, 11.B-D3,
-- 11.B-D7, 11.B-C1; decision D20): the broadcast recipients get the report
-- `GET /app/broadcasts/{broadcast_id}/recipients`.
--
--   app.broadcast_recipients.public_id   + VARCHAR(28) NOT NULL, DEFAULT 'brr_' + 21 random
--                                          characters — the report's `id` (entity
--                                          broadcastRecipient, never a path parameter). The
--                                          application writes generatePublicId('broadcastRecipient');
--                                          the default fills a row the previous release (or any other
--                                          writer) inserts without one.
--   app.broadcast_recipients.tapped_at   + TIMESTAMPTZ — her first tap on a button of the broadcast
--                                          or her first counted click on one of its tracked links
--                                          (D20); set once (`WHERE tapped_at IS NULL`), never cleared.
--   idx_broadcast_recipients_public_id   unique (public_id, broadcast_started_at) — a split table's
--                                          unique key carries the split column
--   idx_broadcast_recipients_report      the report's order (11.B-D7): waiting last, then
--                                          coalesce(sent_at, updated_at) newest first, then the
--                                          public id, per broadcast
--
-- The fill (11.B-D2, 11.B-Q1): one UPDATE over the split parent, which Postgres runs part by part —
-- every existing row gets its public id (21 hex characters of a random UUID, a subset of the
-- [a-z0-9] alphabet, so the public-id format holds) and, when the contact opened one of the
-- broadcast's tracked links, `tapped_at` = her earliest counted click (`app.tracked_links
-- .first_clicked_at`, read through `idx_tracked_links_contact_clicked`). Button taps made before
-- this release were never recorded per person, so they cannot be filled (`tapped` stays false).
-- Both tables are FORCE RLS, so the fill sits between NO FORCE and FORCE ROW LEVEL SECURITY (the
-- owner's own read and write; every policy stays as built). The UPDATE changes no key column, so
-- no foreign key is checked.
--
-- The previous release keeps inserting recipients while this file waits for its lock and after a
-- rollback: it names neither column, so its rows take the default public id and a NULL tapped_at.
-- RLS unchanged (organization arm + retention arm in USING, organization arm in WITH CHECK).

ALTER TABLE app.broadcast_recipients ADD COLUMN IF NOT EXISTS public_id VARCHAR(28);
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients ADD COLUMN IF NOT EXISTS tapped_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients
  ALTER COLUMN public_id SET DEFAULT ('brr_' || left(replace(gen_random_uuid()::text, '-', ''), 21));
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.tracked_links NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE app.broadcast_recipients AS recipient
SET
  public_id = 'brr_' || left(replace(gen_random_uuid()::text, '-', ''), 21),
  tapped_at = (
    SELECT min(link.first_clicked_at)
    FROM app.tracked_links AS link
    WHERE link.organization_id = recipient.organization_id
      AND link.contact_id = recipient.contact_id
      AND link.broadcast_id = recipient.broadcast_id
      AND link.first_clicked_at IS NOT NULL
  )
WHERE recipient.public_id IS NULL;
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.tracked_links FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients ALTER COLUMN public_id SET NOT NULL;
--> statement-breakpoint
-- The external id, unique with the split column (11.B-D2).
CREATE UNIQUE INDEX IF NOT EXISTS idx_broadcast_recipients_public_id ON app.broadcast_recipients USING btree (public_id, broadcast_started_at);
--> statement-breakpoint
-- The report's keyset (11.B-D7): one broadcast's rows, waiting last, newest first, then the public id.
CREATE INDEX IF NOT EXISTS idx_broadcast_recipients_report ON app.broadcast_recipients USING btree (organization_id, broadcast_id, (status = 'waiting'), (COALESCE(sent_at, updated_at)) DESC, public_id DESC);
