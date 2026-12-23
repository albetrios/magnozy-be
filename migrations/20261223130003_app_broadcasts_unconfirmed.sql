-- Migration: app_broadcasts_unconfirmed
-- Created: 2026-12-23T13:00:03.723Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-broadcasts-tell-the-truth-2026-12-23-pkas, ROUTE R4 (bug 22, D14, D15): a person whose message
-- Instagram took without a clear answer (`unknown`) was in none of a broadcast's numbers. She now
-- counts in `sent`, and a new number says how many of `sent` she and the others like her are:
--
--   app.broadcasts.unconfirmed   + INTEGER NOT NULL DEFAULT 0 — how many of `sent` Instagram never
--                                  confirmed; never below 0, never above `sent`
--                                  (chk_broadcasts_unconfirmed)
--
-- Recounted once: each broadcast that still has `unknown` recipients (they are kept 90 days) gets
-- their count added to `sent` and written to `unconfirmed`. An older broadcast's cannot be counted any
-- more and stays. updated_at does not move: this is no edit of the owner's, and it is the edit guard
-- (`expected_updated_at`). The table has no trigger that would move it.
--
-- The migrator is RLS-subject, so the write sits between NO FORCE and FORCE ROW LEVEL SECURITY on the
-- table read and the one written, locked in the application's order (recipient, then broadcast). NO
-- FORCE holds an ACCESS EXCLUSIVE lock on both until this file commits; the recount reads the
-- recipients once. The check is added NOT VALID after the recount and validated here: the lock is held
-- already and the table is one row per broadcast.
--
-- The previous release keeps every check: it never writes `unconfirmed` and only ever adds to `sent`.
-- An `unknown` result it saves between this file and the roll-out is in no number, and a late proof it
-- saves adds one to `sent` again — for the minutes of a roll-out; the new release never takes
-- `unconfirmed` below 0 for such a person.

ALTER TABLE app.broadcast_recipients NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcasts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcasts ADD COLUMN IF NOT EXISTS unconfirmed INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
UPDATE app.broadcasts AS broadcast
SET sent = broadcast.sent + recount.people,
    unconfirmed = recount.people
FROM (
  SELECT recipient.organization_id, recipient.broadcast_id, count(*)::int AS people
  FROM app.broadcast_recipients AS recipient
  WHERE recipient.status = 'unknown'
  GROUP BY recipient.organization_id, recipient.broadcast_id
) AS recount
WHERE broadcast.organization_id = recount.organization_id
  AND broadcast.id = recount.broadcast_id;
--> statement-breakpoint
ALTER TABLE app.broadcasts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcasts
  ADD CONSTRAINT chk_broadcasts_unconfirmed CHECK (unconfirmed >= 0 AND unconfirmed <= sent) NOT VALID;
--> statement-breakpoint
ALTER TABLE app.broadcasts VALIDATE CONSTRAINT chk_broadcasts_unconfirmed;
