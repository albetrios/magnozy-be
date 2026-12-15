-- Migration: app_automation_runs_cancel_reason_cancelled_by_owner_validate
-- Created: 2026-12-14T17:01:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-instagram-flow-tests-2026-12-14-fnrk (test S-OFF-16): validates the CHECK added NOT VALID by
-- 20261214170100 (app.automation_runs) — in a file of its own, so the validating scan takes only a
-- SHARE UPDATE EXCLUSIVE lock. Every existing row passes: the value list only widens.

ALTER TABLE app.automation_runs VALIDATE CONSTRAINT chk_automation_runs_cancel_reason;
