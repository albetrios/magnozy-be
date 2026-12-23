-- Migration: app_contact_activities_welcome_closed_at
-- Created: 2026-12-23T04:46:11.254Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-partly-fixed-bugs-final, bug 46: the welcome ("first message") automation answers a person's
-- first typed DM, even when another automation answered her before it (a story reply, a mention, a
-- tag, a tap). first_message_at cannot say so — a story reply sets it too — so the activity row
-- gains one fact:
--
--   app.contact_activities.welcome_closed_at   + TIMESTAMPTZ — when the welcome was settled for her:
--                                                her first typed DM, or a welcome run started on
--                                                another start. NULL = the welcome is still due.
--
-- Back-fill: everyone who already wrote (first_message_at set) is settled at that time, so nobody
-- the account already talks with gets a welcome now — except a person whose stored messages prove
-- she never typed one: her oldest stored message is as old as first_message_at (nothing was purged),
-- each of them is a story reply, mention, shared post, tap or reaction, and no welcome run exists for
-- her. A stored referral is a DM she typed: a link's or an ad's referral without one stores no row. She stays NULL and gets the welcome on her first typed DM. A person with no
-- first_message_at (she only commented, was mentioned or tagged) stays NULL, as today.
--
-- The three tables read and the one written are FORCE RLS, so the write sits between NO FORCE and
-- FORCE ROW LEVEL SECURITY (the owner's own write; every policy stays as built). No trigger stamps
-- updated_at.
--
-- The previous release never reads or writes the new column, so a person whose first DM it takes in
-- between this file and the roll-out keeps it NULL. Her next typed DM then settles it: if she already
-- got the welcome, the once key `first` holds a second one back and that one DM is logged ignored (no
-- catch-all answers it); if another automation answered her, she gets the welcome then. Once per
-- person, for the minutes of a roll-out.
--
-- Apply off-peak: NO FORCE holds an ACCESS EXCLUSIVE lock on the four tables until this file commits,
-- and the back-fill probes every month part of the message table once per person who ever wrote. The
-- locks are taken in the application's order (contact, runs, conversation, messages).
--> statement-breakpoint
ALTER TABLE app.contact_activities ADD COLUMN IF NOT EXISTS welcome_closed_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.contact_activities NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.automation_runs NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_conversations NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages NO FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
UPDATE app.contact_activities AS activity
SET welcome_closed_at = activity.first_message_at
WHERE activity.first_message_at IS NOT NULL
  AND activity.welcome_closed_at IS NULL
  AND (
    EXISTS (
      SELECT 1 FROM app.automation_runs AS run
      WHERE run.organization_id = activity.organization_id
        AND run.contact_id = activity.contact_id
        AND run.trigger_type = 'first_message'
    )
    OR NOT EXISTS (
      SELECT 1
      FROM app.instagram_conversations AS conversation
      JOIN app.instagram_conversation_messages AS message
        ON message.organization_id = conversation.organization_id
       AND message.instagram_conversation_id = conversation.id
      WHERE conversation.organization_id = activity.organization_id
        AND conversation.contact_id = activity.contact_id
        AND message.sender_type = 'contact'
      HAVING count(*) > 0
         AND min(message.sent_at) <= activity.first_message_at
         AND count(*) FILTER (
               WHERE message.kind IN ('text', 'image', 'video', 'audio', 'file', 'referral')
                 AND message.tap_payload IS NULL
             ) = 0
    )
  );
--> statement-breakpoint
ALTER TABLE app.automation_runs FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_conversation_messages FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.instagram_conversations FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE app.contact_activities FORCE ROW LEVEL SECURITY;
