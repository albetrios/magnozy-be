-- Migration: app_instagram_send_attempts_month_count_returned
-- Created: 2026-12-24T13:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- Bug R4 #10: a DM that was not sent leaves "DMs sent this month" again, in the commit of its result.
-- The previous release gave the count back only for a DM that waited again or was never tried, so one
-- Instagram refused stayed counted. The once-only recount takes those out, and must tell them from
-- the ones this release already gave back:
--
--   app.instagram_send_attempts.is_month_count_returned   + BOOLEAN — this claim's month count was
--                                             given back, written by this release in the same commit.
--
-- FALSE is right for every existing row, and for every row the previous release still writes while the
-- new one starts: neither names the column. A constant default changes the catalog only, on the parent
-- and every day part, so no row is rewritten.
ALTER TABLE app.instagram_send_attempts
  ADD COLUMN IF NOT EXISTS is_month_count_returned BOOLEAN NOT NULL DEFAULT FALSE;
