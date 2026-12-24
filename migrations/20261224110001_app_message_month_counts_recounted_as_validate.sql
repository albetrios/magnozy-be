-- Migration: app_message_month_counts_recounted_as_validate
-- Created: 2026-12-24T11:00:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- Bug R4 #10: validates the CHECK added NOT VALID by 20261224110000 — in a file of its own, so the
-- scan takes only a SHARE UPDATE EXCLUSIVE lock. Every existing row passes: the column is new and NULL.
ALTER TABLE app.message_month_counts
  VALIDATE CONSTRAINT chk_message_month_counts_recounted_as;
