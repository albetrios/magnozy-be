-- Migration: app_automation_counts_followers_messages
-- Created: 2026-12-13T10:13:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE R13 (routes-final.md § 12, 12-D1, 12-C1; decision D11):
-- two all-time totals per automation, written with the 16 slot rows like runs_started (no per-version
-- split, 12-Q2), summed onto every row of GET /app/automations as followers_count and messages_count.
--
--   app.automation_counts.followers_gained   runs whose follow check went not following -> following
--                                             after the run asked her to follow; counted by the run
--                                             engine from this release on (no fill — D11)
--   app.automation_counts.messages_sent      the DMs the automation sent, once per Meta id (never a public
--                                             reply, a hide or a follow check; a broadcast's DM is the
--                                             broadcast's — 12-Q3); counted by the conversation's
--                                             sent-DM save, filled once by 20261213101301
--   chk_automation_counts_values             + both new totals >= 0
--
-- NOT NULL columns with a constant default are a catalog-only change (no table rewrite); every existing
-- row reads 0. The previous release, which knows neither column, keeps upserting its three counters and
-- the new columns keep their default, which the widened check accepts. The drop and the add of the check
-- share ONE ALTER TABLE with the columns, added NOT VALID, and 20261213101302 validates it in a file of
-- its own (a SHARE UPDATE EXCLUSIVE scan). Indexes, keys and the organization policy are unchanged.

ALTER TABLE app.automation_counts
  ADD COLUMN IF NOT EXISTS followers_gained BIGINT NOT NULL DEFAULT 0,
  ADD COLUMN IF NOT EXISTS messages_sent BIGINT NOT NULL DEFAULT 0,
  DROP CONSTRAINT IF EXISTS chk_automation_counts_values,
  ADD CONSTRAINT chk_automation_counts_values CHECK (
    runs_started >= 0 AND taps >= 0 AND typed_answers >= 0 AND followers_gained >= 0 AND messages_sent >= 0
  ) NOT VALID;
