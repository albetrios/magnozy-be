-- Migration: app_instagram_conversation_messages_contact_reactions
-- Created: 2026-12-22T10:46:05.127Z
-- Reference: docs/reference/data/migrations.md
-- migration-safety: allow create_index_without_concurrently reason="app.instagram_conversation_messages is split by month and a partitioned index cannot be built CONCURRENTLY; the partial index reads each part once and holds only her reaction rows, and the webhook receiver keeps saving events meanwhile (its own table) — apply off-peak, as the broadcast recipients' report index was"
--
-- fix-lane-twelve-edge-cases-2026-12-22-jhbw, ROUTE row R2's review (routes-final § 2, RE2; decision
-- D32): the message page (route 164) and the reaction answer (route 166) read her newest reaction to
-- each message shown. That read now walks her reactions only — by conversation, newest first, from
-- the page's oldest message (less the settle lag) on — instead of every message of the conversation
-- since then on the thread index.
--
--   idx_instagram_conversation_messages_contact_reactions   (instagram_conversation_id, sent_at DESC)
--                                                            WHERE kind = 'reaction'
--                                                              AND sender_type = 'contact'
--
-- No column, constraint, row or policy changes; RLS unchanged (organization arm + retention arm in
-- USING, organization arm in WITH CHECK). The previous release reads as before while this file
-- applies; writes to the table are blocked by the build (see the check below) and work as before
-- after a rollback (the index is unused).
--
-- RELEASE-TIME CHECK (fix-lane-twelve-edge-cases decision D36): this is the first non-concurrent index
-- build on the live message table — the build holds a SHARE lock on every month part. Writes do not
-- simply wait: an HTTP write gives up after DATABASE_LOCK_TIMEOUT_MS (3 s), so every team reply and
-- retry answers 409 resource_busy while the build runs past 3 s, and each webhook intake attempt holds
-- a worker slot until its own lock wait ends and then retries; the runner's 5-minute statement_timeout
-- fails the deploy if the build runs longer. Before the production release, measure
-- app.instagram_conversation_messages (rows and size per part); if the build would take more than
-- about 2 seconds, replace this file with CREATE INDEX ON ONLY + per-part CREATE INDEX CONCURRENTLY +
-- ATTACH PARTITION in a non-transactional migration (docs/reference/data/migrations.md ›
-- Non-transactional migrations); apply off-peak either way.

CREATE INDEX IF NOT EXISTS idx_instagram_conversation_messages_contact_reactions
  ON app.instagram_conversation_messages USING btree (instagram_conversation_id, sent_at DESC)
  WHERE kind = 'reaction' AND sender_type = 'contact';
