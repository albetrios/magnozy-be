-- Migration: app_automation_runs_cancel_reason_hand_over
-- Created: 2026-12-13T10:07:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE R7 (routes-final.md § 7, 7-D2, 7-C5; decision D9): a
-- team reply in the Inbox, with the account's hand-over on, stops her open automation runs with the
-- new cancel reason `hand_over` (`AUTOMATION_RUN_CANCEL_REASONS`).
--
--   app.automation_runs   chk_automation_runs_cancel_reason   + 'hand_over'
--
-- A value-list widening that every existing row passes (none removed). The drop and the add share ONE
-- ALTER TABLE, added NOT VALID (a partitioned table takes a NOT VALID CHECK — docs/reference/data/
-- migrations.md › Partitioned tables), and 20261213100703 validates it in a file of its own, so the
-- validating scan holds only a SHARE UPDATE EXCLUSIVE lock. A table on the send path, in its own file
-- so its lock is never held through another table's change. The previous release never writes the new
-- value, and reads a cancelled run's reason as text.

ALTER TABLE app.automation_runs
  DROP CONSTRAINT IF EXISTS chk_automation_runs_cancel_reason,
  ADD CONSTRAINT chk_automation_runs_cancel_reason CHECK (
    cancel_reason IN ('automation_deleted', 'wait_expired', 'contact_deleted', 'contact_excluded', 'opted_out', 'expired', 'window_closed', 'replaced', 'unsent', 'hand_over')
  ) NOT VALID;
