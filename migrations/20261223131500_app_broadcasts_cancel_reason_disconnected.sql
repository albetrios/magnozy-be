-- Migration: app_broadcasts_cancel_reason_disconnected
-- Created: 2026-12-23T13:15:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-broadcasts-tell-the-truth-2026-12-23-pkas (bug 19, BT4): disconnecting an account ends its
-- unfinished broadcasts with the new cancel reason `disconnected` (`BROADCAST_CANCEL_REASONS`).
--
--   app.broadcasts   chk_broadcasts_cancel_reason   + 'disconnected'
--
-- A value-list widening that every existing row passes (none removed). The drop and the add share ONE
-- ALTER TABLE, added NOT VALID, and 20261223131501 validates it in a file of its own, so the scan
-- holds only a SHARE UPDATE EXCLUSIVE lock. The previous release never writes the new value, and
-- reads a cancelled broadcast's reason as text.
ALTER TABLE app.broadcasts
  DROP CONSTRAINT IF EXISTS chk_broadcasts_cancel_reason,
  ADD CONSTRAINT chk_broadcasts_cancel_reason CHECK (
    cancel_reason IN ('owner', 'plan_feature_off', 'organization_off', 'automation_gone', 'audience_invalid', 'disconnected')
  ) NOT VALID;
