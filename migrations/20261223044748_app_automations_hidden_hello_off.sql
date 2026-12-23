-- Migration: app_automations_hidden_hello_off
-- Created: 2026-12-23T04:47:48.862Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-partly-fixed-bugs-final-2026-12-23-ffur, bug 35: automations saved before 22 Dec 2026 hold
-- steps.hello.on = true on ways to start whose builder shows no "Say hello first" step, so nobody
-- sees it or can switch it off. This one-time data fix switches it off.
--
--   rows     every app.automations row — draft, live, paused and soft-deleted (a restore brings the
--            row back) — whose trigger_type is outside the five starts with the step: comment,
--            live_comment, ad_comment, mention, dm_keyword (AUTOMATION_HELLO_TRIGGER_TYPES in
--            automation.constants.ts, HELLO_TRIGGERS on the website). Those five are never touched.
--   change   steps.hello.on only; the hello's versions and every other step stay. `false` is one byte
--            longer than `true`: a row it would push past chk_automations_steps (65,536 bytes) drops
--            the unseen hello instead, so one full row can never stop a deploy.
--   not      updated_at and updated_by_user_id — this is no edit of the owner's, and an open builder's
--            expected_updated_at must still save. The table has no trigger that would move them.
--
-- A run whose hello was already sent goes on at her tap: the engine reads the kept versions, never
-- `on`, once the hello is out. Idempotent: a second run finds no row. The counts before and after are
-- raised as NOTICEs.
--
-- The previous release may still store such a hello until the new one is rolled out; the new release
-- never sends one and stores it off at the next save or go-live.
--
-- The migrator is RLS-subject, so the statement sits between NO FORCE and FORCE ROW LEVEL SECURITY.

ALTER TABLE app.automations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
DO $$
DECLARE
  hidden_before bigint;
  hidden_after bigint;
BEGIN
  SELECT count(*) INTO hidden_before
  FROM app.automations
  WHERE trigger_type NOT IN ('comment', 'live_comment', 'ad_comment', 'mention', 'dm_keyword')
    AND steps -> 'hello' -> 'on' = 'true'::jsonb;
  RAISE NOTICE 'app.automations with a hidden hello on, before: %', hidden_before;

  UPDATE app.automations
  SET steps = CASE
      WHEN octet_length(jsonb_set(steps, '{hello,on}', 'false'::jsonb)::text) <= 65536
        THEN jsonb_set(steps, '{hello,on}', 'false'::jsonb)
      ELSE steps - 'hello'
    END
  WHERE trigger_type NOT IN ('comment', 'live_comment', 'ad_comment', 'mention', 'dm_keyword')
    AND steps -> 'hello' -> 'on' = 'true'::jsonb;

  SELECT count(*) INTO hidden_after
  FROM app.automations
  WHERE trigger_type NOT IN ('comment', 'live_comment', 'ad_comment', 'mention', 'dm_keyword')
    AND steps -> 'hello' -> 'on' = 'true'::jsonb;
  RAISE NOTICE 'app.automations with a hidden hello on, after: %', hidden_after;
END
$$;
--> statement-breakpoint
ALTER TABLE app.automations FORCE ROW LEVEL SECURITY;
