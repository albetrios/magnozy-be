-- Migration: app_automation_runs_cancel_reason_cancelled_by_owner
-- Created: 2026-12-14T17:01:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-instagram-flow-tests-2026-12-14-fnrk (test S-OFF-16): an automation paused with mode `cancel`
-- now ends its open runs too, with the new cancel reason `cancelled_by_owner`
-- (`AUTOMATION_RUN_CANCEL_REASONS`), so a later start is not blocked by an open key.
--
--   app.automation_runs   chk_automation_runs_cancel_reason   + 'cancelled_by_owner'
--
-- A value-list widening that every existing row passes (none removed). The drop and the add share ONE
-- ALTER TABLE, added NOT VALID (a partitioned table takes a NOT VALID CHECK — docs/reference/data/
-- migrations.md › Partitioned tables), and 20261214170101 validates it in a file of its own, so the
-- validating scan holds only a SHARE UPDATE EXCLUSIVE lock. The previous release never writes the new
-- value, and reads a cancelled run's reason as text.

ALTER TABLE app.automation_runs
  DROP CONSTRAINT IF EXISTS chk_automation_runs_cancel_reason,
  ADD CONSTRAINT chk_automation_runs_cancel_reason CHECK (
    cancel_reason IN ('automation_deleted', 'wait_expired', 'contact_deleted', 'contact_excluded', 'opted_out', 'expired', 'window_closed', 'replaced', 'unsent', 'hand_over', 'cancelled_by_owner')
  ) NOT VALID;
