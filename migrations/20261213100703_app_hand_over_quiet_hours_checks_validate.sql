-- Migration: app_hand_over_quiet_hours_checks_validate
-- Created: 2026-12-13T10:07:03.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE R7: validates the two CHECKs added NOT VALID by
-- 20261213100701 (app.automation_runs) and 20261213100702 (app.instagram_send_lanes) — in a file of its
-- own, so each validating scan takes only a SHARE UPDATE EXCLUSIVE lock. Every existing row passes: both
-- value lists only widen.

ALTER TABLE app.automation_runs VALIDATE CONSTRAINT chk_automation_runs_cancel_reason;
--> statement-breakpoint
ALTER TABLE app.instagram_send_lanes VALIDATE CONSTRAINT chk_instagram_send_lanes_wait_reason;
