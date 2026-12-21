-- Migration: dead_letter_jobs_admin_alerted_at
-- Created: 2026-12-21T13:03:58.118Z
-- Reference: docs/reference/data/migrations.md
--
-- A job that reached the dead-letter ledger told no one: the row sat in `audit.dead_letter_jobs`
-- until someone opened Bull Board or the ledger. The `dlq-auto-retry` tick now emails the platform
-- admins (`GLOBAL_ADMIN_EMAILS`) one digest of the rows not yet alerted, and stamps
-- `admin_alerted_at` on each row once the email was handed to the mail outbox — the next tick
-- never sends a row twice.
--
-- Additive and nullable, no default: a metadata-only change, no table rewrite. The previous
-- release neither reads nor writes the column. No backfill: rows already in the ledger are
-- alerted once on the first tick — wanted, nobody was told about them.
--
-- No new index: the alert reads `auto_retry_resolved_at IS NULL AND admin_alerted_at IS NULL`,
-- which `idx_dead_letter_jobs_unresolved_source_failed_at` (partial on the first predicate)
-- already narrows; the ledger stays small under `audit-retention`.

ALTER TABLE audit.dead_letter_jobs
  ADD COLUMN IF NOT EXISTS admin_alerted_at TIMESTAMPTZ;
