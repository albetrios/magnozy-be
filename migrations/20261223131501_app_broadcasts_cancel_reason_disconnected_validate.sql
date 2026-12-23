-- Migration: app_broadcasts_cancel_reason_disconnected_validate
-- Created: 2026-12-23T13:15:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-broadcasts-tell-the-truth-2026-12-23-pkas (bug 19, BT4): validates the CHECK added NOT VALID by
-- 20261223131500 — in a file of its own, so the scan takes only a SHARE UPDATE EXCLUSIVE lock. Every
-- existing row passes: the value list only widens.
ALTER TABLE app.broadcasts VALIDATE CONSTRAINT chk_broadcasts_cancel_reason;
