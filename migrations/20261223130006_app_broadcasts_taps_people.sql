-- Migration: app_broadcasts_taps_people
-- Created: 2026-12-23T13:00:06.024Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-broadcasts-tell-the-truth-2026-12-23-pkas, ROUTE R5 (bug 23, D15, D16): app.broadcasts.taps
-- counted every button tap and no link opening, so the "Tapped" share could pass 100 % and never met
-- the report's Tapped filter. It now counts people: each person once, at her first button tap or
-- counted link opening — the moment her recipient row takes `tapped_at`. No column changes; the number
-- is recounted once:
--
--   who tapped is known          taps = her broadcast's recipients with `tapped_at`
--   it was never stored per      taps = the larger of that count and LEAST(taps, sent): the old number
--   person, or is gone           stays, and no share passes 100 %
--
-- `tapped_at` holds button taps only since the release that brought 20261213101200 (link openings were
-- filled in then). When that was is this database's own fact, so it is read from `schema_migrations`,
-- plus a day for the roll-out. So the second line is a broadcast started before that, one whose recipients are past their 90 days, and
-- one with taps but nobody who tapped: its count of people would drop taps that did happen, for good
-- (D22). Runs after the file that added the not confirmed to `sent`. updated_at does not move: this is no edit of the
-- owner's, and it is the edit guard (`expected_updated_at`). Idempotent: a second run changes no row.
--
-- The migrator is RLS-subject, so the write sits between NO FORCE and FORCE ROW LEVEL SECURITY on the
-- table read and the one written, locked in the application's order (recipient, then broadcast); both
-- hold an ACCESS EXCLUSIVE lock until this file commits, and the recount reads the recipients once.
--
-- The previous release still adds one per button tap until the new one is rolled out — for the minutes
-- of a roll-out.

ALTER TABLE app.broadcast_recipients NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcasts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE app.broadcasts AS broadcast
SET taps = recount.people
FROM (
  SELECT
    counted.id,
    CASE
      WHEN count(recipient.tapped_at) = 0
        OR counted.started_at < (
          SELECT applied.applied_at + interval '1 day'
          FROM public.schema_migrations AS applied
          WHERE applied.filename = '20261213101200_app_broadcast_recipients_public_id_tapped_at.sql'
        )
      THEN GREATEST(count(recipient.tapped_at)::int, LEAST(counted.taps, counted.sent))
      ELSE count(recipient.tapped_at)::int
    END AS people
  FROM app.broadcasts AS counted
  LEFT JOIN app.broadcast_recipients AS recipient
    ON recipient.organization_id = counted.organization_id
   AND recipient.broadcast_id = counted.id
  GROUP BY counted.id
) AS recount
WHERE broadcast.id = recount.id
  AND broadcast.taps <> recount.people;
--> statement-breakpoint
ALTER TABLE app.broadcasts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.broadcast_recipients FORCE ROW LEVEL SECURITY;
