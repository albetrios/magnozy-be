-- Migration: app_instagram_outgoing_messages_removed_numbers
-- Created: 2026-12-24T10:00:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- fix-lane-thirteen-edge-cases #2 (bug 2, removing one message of a live automation): a list message
-- the owner removed keeps its row, for the history, under a number above the 10 a list can have. With
-- the old limit no number was free once ten were taken, so whoever waited for the last message lost it.
--
--   app.instagram_outgoing_messages   chk_instagram_outgoing_messages_numbers
--       message_number   1 to 10 (a broadcast's 1 to 3)   ->   1 or more (a broadcast's still 1 to 3)
--
-- A widening that every existing row passes. The drop and the add share ONE ALTER TABLE, added
-- NOT VALID on the parent and every week part, and 20261224100001 validates it in a file of its own,
-- so the scan holds only a SHARE UPDATE EXCLUSIVE lock. The previous release writes 1 to 10 only, and
-- a number above 10 names no message of its list: it sends nothing for such a row.
ALTER TABLE app.instagram_outgoing_messages
  DROP CONSTRAINT IF EXISTS chk_instagram_outgoing_messages_numbers,
  ADD CONSTRAINT chk_instagram_outgoing_messages_numbers CHECK (
    (message_number IS NOT NULL) = (message_type IN ('message', 'broadcast'))
    AND message_number >= 1
    AND (message_type <> 'broadcast' OR message_number <= 3)
    AND version_number BETWEEN 1 AND 3
    AND wording_number BETWEEN 1 AND 10
    AND text_number BETWEEN 1 AND 10
  ) NOT VALID;
