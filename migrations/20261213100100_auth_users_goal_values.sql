-- Migration: auth_users_goal_values
-- Created: 2026-12-13T10:01:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE R1 (routes-final.md § 1, 1-D1–1-D3; decision D7):
-- onboarding's goal takes the launch UI's four answers (B3).
--
--   auth.users.goal   comments · email · sell · support, or NULL (skipped) — was capture_leads ·
--                     drive_sales · grow_community. Stored answers are mapped, not cleared (D7):
--                     capture_leads → email, drive_sales → sell, grow_community → comments; NULL rows
--                     are untouched, and updated_at is left as it is (a data move, not the person's
--                     edit — no trigger moves it). The column stays varchar(20), nullable, no default,
--                     no index (the row is read by its key).
--
-- Expand / contract (docs/reference/data/migrations.md): the previous release keeps writing the three
-- old values while this file applies and after a rollback, so a BEFORE INSERT / UPDATE OF goal
-- trigger maps a written old value to its new one before the CHECK sees it — no write fails and no
-- old value is stored. The release after this one, which writes only the four new values, may drop
-- the trigger and the function (contract).
--
-- The fill reads and writes a FORCE RLS table (the owner-only policy on auth.users), so it sits
-- between NO FORCE and FORCE ROW LEVEL SECURITY (lint rule
-- force_rls_data_migration_without_owner_bracket): one UPDATE. The new CHECK is added NOT VALID, then
-- validated once every row holds a new value or NULL. No policy, index or column change.

ALTER TABLE auth.users NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE auth.users DROP CONSTRAINT IF EXISTS chk_users_goal;
--> statement-breakpoint
UPDATE auth.users
SET goal = CASE goal
  WHEN 'capture_leads' THEN 'email'
  WHEN 'drive_sales' THEN 'sell'
  WHEN 'grow_community' THEN 'comments'
END
WHERE goal IN ('capture_leads', 'drive_sales', 'grow_community');
--> statement-breakpoint
-- The expand-phase mapping: an old value the previous release writes is stored as its new one.
CREATE OR REPLACE FUNCTION auth.fn_users_goal_values() RETURNS trigger
LANGUAGE plpgsql
SET search_path = pg_catalog
AS $$
BEGIN
  NEW.goal := CASE NEW.goal
    WHEN 'capture_leads' THEN 'email'
    WHEN 'drive_sales' THEN 'sell'
    WHEN 'grow_community' THEN 'comments'
    ELSE NEW.goal
  END;
  RETURN NEW;
END;
$$;
--> statement-breakpoint
-- Not PUBLIC-executable (20261010135529 default privileges); the runtime roles write auth.users.
REVOKE EXECUTE ON FUNCTION auth.fn_users_goal_values() FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth.fn_users_goal_values() TO magnozy_be_app, magnozy_be_maintenance;
--> statement-breakpoint
DROP TRIGGER IF EXISTS trg_users_goal_values ON auth.users;
--> statement-breakpoint
CREATE TRIGGER trg_users_goal_values
BEFORE INSERT OR UPDATE OF goal ON auth.users
FOR EACH ROW EXECUTE FUNCTION auth.fn_users_goal_values();
--> statement-breakpoint
ALTER TABLE auth.users
  ADD CONSTRAINT chk_users_goal
  CHECK (goal IN ('comments', 'email', 'sell', 'support'))
  NOT VALID;
--> statement-breakpoint
ALTER TABLE auth.users
  VALIDATE CONSTRAINT chk_users_goal;
--> statement-breakpoint
ALTER TABLE auth.users FORCE ROW LEVEL SECURITY;
