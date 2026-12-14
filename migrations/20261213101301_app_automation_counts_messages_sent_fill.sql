-- Migration: app_automation_counts_messages_sent_fill
-- Created: 2026-12-13T10:13:01.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE R13 (routes-final.md § 12, 12-D3, 12-Q1; decision D11):
-- the one-time fill of app.automation_counts.messages_sent (added by 20261213101300) from the sent
-- automation DMs the team inbox still holds — app.instagram_conversation_messages keeps a year, so the
-- count before this release covers about the last 365 days; older DMs are already gone (12-Q1).
--
--   source   app.instagram_conversation_messages, sender_type = 'automation' (written once per Meta id by
--            the sender's result save — DMs only: public replies, hides and follow checks never reach
--            it; a broadcast's DM is sender_type = 'broadcast' and is not counted, 12-Q3)
--   join     app.automations (organization_id, id) — the message keeps a copy of the automation id with
--            no key, so a purged automation's messages are skipped (the counts' composite key needs
--            the automation); a soft-deleted one is still filled (a restore shows its count)
--   target   slot 0 of each automation (12-Q1), INSERT ... ON CONFLICT on the unique
--            (organization_id, automation_id, slot) — the slot row is made when missing, else its
--            messages_sent is set (the column is new, so 0 everywhere before this file)
--
-- The migrator is RLS-subject, so the one fill statement sits between NO FORCE and FORCE ROW LEVEL
-- SECURITY on the three FORCE RLS tables it reads or writes (the owner's own read and write; every
-- policy stays as built). NO FORCE holds ACCESS EXCLUSIVE on each until commit, taken in the order the
-- application touches them (the automation, then the conversation message, then the counts). The read
-- is one grouped scan of the year of messages; deploy off-peak.
--
-- The previous release keeps serving until the new one is rolled out and does not count, so a DM it
-- sends after this file and before the rollout is not in messages_sent (a few minutes of sends).

ALTER TABLE app.automations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.automation_counts NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
INSERT INTO app.automation_counts (organization_id, automation_id, slot, messages_sent)
SELECT
  messages.organization_id,
  messages.automation_id,
  0,
  count(*)
FROM app.instagram_conversation_messages AS messages
JOIN app.automations AS automations
  ON automations.organization_id = messages.organization_id
 AND automations.id = messages.automation_id
WHERE messages.sender_type = 'automation'
  AND messages.automation_id IS NOT NULL
GROUP BY messages.organization_id, messages.automation_id
ON CONFLICT (organization_id, automation_id, slot)
DO UPDATE SET messages_sent = EXCLUDED.messages_sent, updated_at = now();
--> statement-breakpoint
ALTER TABLE app.automation_counts FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.automations FORCE ROW LEVEL SECURITY;
