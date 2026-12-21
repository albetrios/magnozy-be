-- Migration: tenancy_api_keys_deleted_status_revoked
-- Created: 2026-12-21T09:30:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- A revoked (soft-deleted) API key kept `status = 'ACTIVE'`: the revoke and the departed-member
-- revoke set only `deleted_at`. Authentication already refused it (the resolver reads
-- `deleted_at IS NULL`), but the row read as active. Those writes now set `status = 'REVOKED'` too;
-- this brings the rows revoked before that in line.
--
--   tenancy.api_keys   deleted_at IS NOT NULL AND status = 'ACTIVE'   →   status = 'REVOKED'
--
-- Data only, on deleted rows no reader treats as live, so the previous release is unaffected.
-- `updated_at` is left as it was: it records the revoke.
--
-- The migrator is RLS-subject, so the one statement sits between NO FORCE and FORCE ROW LEVEL
-- SECURITY on the table; the migration runs in one transaction, so a failure restores FORCE too.

ALTER TABLE tenancy.api_keys NO FORCE ROW LEVEL SECURITY;

UPDATE tenancy.api_keys
SET status = 'REVOKED'
WHERE deleted_at IS NOT NULL
  AND status = 'ACTIVE';

ALTER TABLE tenancy.api_keys FORCE ROW LEVEL SECURITY;
