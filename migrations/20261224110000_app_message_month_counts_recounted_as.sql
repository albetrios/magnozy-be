-- Migration: app_message_month_counts_recounted_as
-- Created: 2026-12-24T11:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- Bug R4 #10: "DMs sent this month" stayed short for a team whose number had stopped. The sending
-- repair's `repair-counts` duty recounts each organization's current month once, from the DMs really
-- sent, and leaves its done record on one of the organization's own count rows:
--
--   app.message_month_counts.recounted_as   + VARCHAR(14) — the way of counting the recount was done
--                                             for (`calendar_month` or `quota_period`,
--                                             BILLING_PERIOD_COUNTERS_ENABLED). At most one row of an
--                                             organization carries it; NULL everywhere = still due.
--
-- No fill: NULL is right for every existing row. The recount is the new release's worker's, not this
-- file's: the previous release keeps counting after this file applies, with billing periods on into
-- the row Billing does not read. The previous release never reads or writes the column.
--
-- The CHECK is added NOT VALID, its drop and add in ONE ALTER TABLE, and 20261224110001 validates it
-- in a file of its own, so the scan holds only a SHARE UPDATE EXCLUSIVE lock.

ALTER TABLE app.message_month_counts ADD COLUMN IF NOT EXISTS recounted_as VARCHAR(14);
--> statement-breakpoint
ALTER TABLE app.message_month_counts
  DROP CONSTRAINT IF EXISTS chk_message_month_counts_recounted_as,
  ADD CONSTRAINT chk_message_month_counts_recounted_as
  CHECK (recounted_as IN ('calendar_month', 'quota_period')) NOT VALID;
