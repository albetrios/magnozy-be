-- Migration: app_contact_bulk_actions_public_id_cancelled
-- Created: 2026-12-13T10:10:00.000Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="app.contact_bulk_actions keeps one small row per bulk action for 90 days after it finishes, and the table is already held by this same transaction's ADD COLUMN (ACCESS EXCLUSIVE, a rewrite for its volatile default) — a CONCURRENTLY build cannot run inside it and would buy nothing"
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE row R10 (routes-final § 10, 10-D1, 10-D2, 10-D5;
-- decision D12): a bulk delete waits 10 seconds (CONTACT_BULK_DELETE_GRACE_SECONDS) before its first
-- piece may erase anyone, and `POST /api/v1/app/contacts/bulk-deletions/{contact_bulk_deletion_id}/restore`
-- cancels it inside that window.
--
--   app.contact_bulk_actions.public_id       + VARCHAR(28) NOT NULL, DEFAULT 'cbac_' + 21 random
--                                              characters — the start answer's `id` and the restore
--                                              route's {contact_bulk_deletion_id} (entity
--                                              contactBulkAction). The application writes
--                                              generatePublicId('contactBulkAction'); the default
--                                              fills every existing row (the ADD COLUMN rewrite
--                                              computes it per row) and a row the previous release
--                                              inserts without one.
--   chk_contact_bulk_actions_public_id       + public_id ~ '^cbac_[a-z0-9]{21}$' (21 hex characters of a
--                                              random UUID are a subset of [a-z0-9])
--   idx_contact_bulk_actions_public_id       + UNIQUE (public_id) — the restore route's lookup
--   chk_contact_bulk_actions_status          + 'cancelled' — a bulk delete restored inside its grace
--                                              window, before any piece ran; it gets its finished_at,
--                                              so chk_contact_bulk_actions_finished holds unchanged
--
-- `restore_until` (started_at + 10 seconds) is computed, never stored (10-D2). The status list only
-- widens, so every existing row passes; both CHECKs are added NOT VALID and validated in this same
-- transaction, which already holds the table under the ADD COLUMN's lock (a small table: rows are
-- deleted 90 days after they finish). DDL only — no data statement, so no NO FORCE bracket.
--
-- The previous release keeps inserting bulk actions while this file waits for its lock and after a
-- rollback: it names no public_id, so its rows take the default, and it never writes `cancelled`.
-- It reads a `cancelled` row (after a rollback) as not running: its pieces stop, erasing nobody, and
-- its resume duty skips it. RLS unchanged (organization arm + retention arm in USING, organization
-- arm in WITH CHECK).

ALTER TABLE app.contact_bulk_actions
  ADD COLUMN IF NOT EXISTS public_id VARCHAR(28) NOT NULL
  DEFAULT ('cbac_' || left(replace(gen_random_uuid()::text, '-', ''), 21));
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions
  DROP CONSTRAINT IF EXISTS chk_contact_bulk_actions_public_id,
  ADD CONSTRAINT chk_contact_bulk_actions_public_id CHECK (public_id ~ '^cbac_[a-z0-9]{21}$') NOT VALID;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions VALIDATE CONSTRAINT chk_contact_bulk_actions_public_id;
--> statement-breakpoint
-- The external id (10-D1): the restore route reads a bulk delete by it.
CREATE UNIQUE INDEX IF NOT EXISTS idx_contact_bulk_actions_public_id ON app.contact_bulk_actions USING btree (public_id);
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions
  DROP CONSTRAINT IF EXISTS chk_contact_bulk_actions_status,
  ADD CONSTRAINT chk_contact_bulk_actions_status CHECK (
    status IN ('running', 'done', 'failed', 'cancelled')
  ) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.contact_bulk_actions VALIDATE CONSTRAINT chk_contact_bulk_actions_status;
