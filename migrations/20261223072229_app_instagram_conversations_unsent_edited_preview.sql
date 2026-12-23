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
-- It holds both tables' locks for that one statement (one index probe per conversation): before the
-- release, time it on a copy of production, as for every migration on the inbox tables. An edit the
-- previous release takes in after it keeps the old words until the chat's next message; an unsend
-- does not (the object reads it from the message).

ALTER TABLE app.instagram_conversations NO FORCE ROW LEVEL SECURITY;
ALTER TABLE app.instagram_conversation_messages NO FORCE ROW LEVEL SECURITY;

UPDATE app.instagram_conversations AS conversation
SET last_message_preview = CASE WHEN newest.is_unsent THEN NULL ELSE NULLIF(left(newest.text, 200), '') END
FROM (
  SELECT DISTINCT ON (message.instagram_conversation_id)
    message.instagram_conversation_id, message.is_unsent, message.is_edited, message.text
  FROM app.instagram_conversation_messages AS message
  INNER JOIN app.instagram_conversations AS holder
    ON holder.id = message.instagram_conversation_id AND holder.last_message_at = message.sent_at
  ORDER BY message.instagram_conversation_id, message.id DESC
) AS newest
WHERE newest.instagram_conversation_id = conversation.id
  AND (newest.is_unsent OR newest.is_edited)
  AND conversation.last_message_preview IS DISTINCT FROM
    CASE WHEN newest.is_unsent THEN NULL ELSE NULLIF(left(newest.text, 200), '') END;

ALTER TABLE app.instagram_conversation_messages FORCE ROW LEVEL SECURITY;
ALTER TABLE app.instagram_conversations FORCE ROW LEVEL SECURITY;
