-- Migration: app_contacts_email_punycode_ending_validate
-- Created: 2026-12-19T14:31:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-lane-seven-edge-cases-2026-12-19-lsvq (Round 1 bug #46, D9): validates the CHECK added NOT VALID
-- by 20261219143100 (app.contacts) — in a file of its own, so the validating scan takes only a
-- SHARE UPDATE EXCLUSIVE lock. Every existing row passes: the pattern only widens.

ALTER TABLE app.contacts VALIDATE CONSTRAINT chk_contacts_email;
