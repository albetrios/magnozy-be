-- Migration: app_automation_counts_values_check_validate
-- Created: 2026-12-13T10:13:02.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE R13 (routes-final.md § 12, 12-C1): validates
-- chk_automation_counts_values, re-added NOT VALID by 20261213101300 — in a file of its own, so the
-- validating scan takes only a SHARE UPDATE EXCLUSIVE lock. Every existing row passes: the two new
-- totals are 0 or the fill's count (20261213101301), and the three old counters keep their old check.

ALTER TABLE app.automation_counts VALIDATE CONSTRAINT chk_automation_counts_values;
