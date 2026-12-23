-- Migration: app_instagram_conversations_unsent_edited_preview
-- Created: 2026-12-23T07:23:29.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-inbox-truth-and-handover (bug #2): a conversation keeps a copy of its newest message's first
-- words for the chat list. Until now an unsend or an edit changed the message and left the copy, so
-- the list still showed what the contact took back. The intake now changes both; this corrects the
-- copies saved before that.
--
--   app.instagram_conversations   newest message unsent   ->   last_message_preview NULL
--                                 newest message edited   ->   the first 200 characters of its text
--
-- The newest message is the row the list reads: sent_at = last_message_at, the highest id. Every
-- other conversation is left as it is, and so is updated_at (nothing new happened in the chat).
-- Data only: the previous release reads a NULL preview as it reads a file's.
--
-- The migrator is RLS-subject, so the statement sits between NO FORCE and FORCE ROW LEVEL SECURITY
-- on both tables; the migration runs in one transaction, so a failure restores FORCE too.
-- It holds both tables' locks for that one statement, one index probe per conversation, and gives up
-- after 20 seconds rather than hold up the inbox: before the release, time it on a copy of
-- production, as for every migration on the inbox tables. An edit the
-- previous release takes in after it keeps the old words until the chat's next message; an unsend
-- does not (the object reads it from the message).

SET LOCAL statement_timeout = '20s';

ALTER TABLE app.instagram_conversations NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app.instagram_conversation_messages NO FORCE ROW LEVEL SECURITY;

UPDATE app.instagram_conversations AS conversation
SET last_message_preview = changed.preview
FROM (
  SELECT holder.id,
    CASE WHEN newest.is_unsent THEN NULL ELSE NULLIF(left(newest.text, 200), '') END AS preview
  FROM app.instagram_conversations AS holder
  CROSS JOIN LATERAL (
    SELECT message.is_unsent, message.is_edited, message.text
    FROM app.instagram_conversation_messages AS message
    WHERE message.instagram_conversation_id = holder.id
      AND message.sent_at = holder.last_message_at
    ORDER BY message.id DESC
    LIMIT 1
  ) AS newest
  WHERE newest.is_unsent OR newest.is_edited
) AS changed
WHERE changed.id = conversation.id
  AND conversation.last_message_preview IS DISTINCT FROM changed.preview;

ALTER TABLE app.instagram_conversation_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE app.instagram_conversations FORCE ROW LEVEL SECURITY;
