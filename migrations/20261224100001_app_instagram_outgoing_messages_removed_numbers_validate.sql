-- Migration: app_instagram_outgoing_messages_removed_numbers_validate
-- Created: 2026-12-24T10:00:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-lane-thirteen-edge-cases #2: validates the CHECK added NOT VALID by 20261224100000 — in a file
-- of its own, so the scan takes only a SHARE UPDATE EXCLUSIVE lock. Every existing row passes: the
-- numbers only widen.
ALTER TABLE app.instagram_outgoing_messages
  VALIDATE CONSTRAINT chk_instagram_outgoing_messages_numbers;
