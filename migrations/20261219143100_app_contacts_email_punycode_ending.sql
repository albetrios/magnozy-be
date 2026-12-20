-- Migration: app_contacts_email_punycode_ending
-- Created: 2026-12-19T14:31:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-lane-seven-edge-cases-2026-12-19-lsvq (Round 1 bug #46, D9): the contact email check now takes a
-- punycode ending (`xn--…`, e.g. `.xn--p1ai`) beside a letters-only one, so an address the code accepts
-- (`normalizeContactEmail`, the full rule) is never refused by the database (`CONTACT_EMAIL_PATTERN`).
--
--   app.contacts   chk_contacts_email   ending: [a-z]{2,}  →  [a-z]{2,} | xn--[a-z0-9-]+
--
-- A widening that every existing row passes (nothing it accepted before is refused now). The drop and
-- the add share ONE ALTER TABLE, added NOT VALID, and 20261219143101 validates it in a file of its
-- own, so the validating scan holds only a SHARE UPDATE EXCLUSIVE lock. The previous release never
-- writes a punycode ending.

ALTER TABLE app.contacts
  DROP CONSTRAINT IF EXISTS chk_contacts_email,
  ADD CONSTRAINT chk_contacts_email CHECK (
    char_length(email) <= 254 AND email ~ '^[a-z0-9._%+-]+@[a-z0-9.-]+\.([a-z]{2,}|xn--[a-z0-9-]+)$'
  ) NOT VALID;
