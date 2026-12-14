-- Migration: app_instagram_send_lanes_wait_reason_quiet_hours
-- Created: 2026-12-13T10:07:02.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE R7 (routes-final.md § 7, 7-D7, 7-C6; decision D10): the
-- slow lane, with the account's quiet hours on, sleeps until the next 08:00 in the organization's time
-- zone with the new wait reason `quiet_hours` (11 characters — fits varchar(12);
-- `INSTAGRAM_SEND_WAIT_REASONS`). Route 63 (`GET …/sending-status`) shows it.
--
--   app.instagram_send_lanes   chk_instagram_send_lanes_wait_reason   + 'quiet_hours'
--
-- A value-list widening that every existing row passes (none removed). The drop and the add share ONE
-- ALTER TABLE, added NOT VALID, and 20261213100703 validates it in a file of its own, so the validating
-- scan holds only a SHARE UPDATE EXCLUSIVE lock. The previous release never writes the new value; a
-- lane it reads asleep on `quiet_hours` is a lane asleep until its next run (its idle rules leave it to
-- its own ticket or the late-lane repair).

ALTER TABLE app.instagram_send_lanes
  DROP CONSTRAINT IF EXISTS chk_instagram_send_lanes_wait_reason,
  ADD CONSTRAINT chk_instagram_send_lanes_wait_reason CHECK (
    wait_reason IS NULL OR wait_reason IN ('box', 'gap', 'hour_limit', 'day_limit', 'not_before', 'stop', 'test', 'quiet_hours')
  ) NOT VALID;
