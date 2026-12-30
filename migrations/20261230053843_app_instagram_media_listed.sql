-- Migration: app_instagram_media_listed
-- Created: 2026-12-30T05:38:43.000Z
-- Reference: docs/reference/data/migrations.md
--
-- The post list (GET …/media) is answered from the stored posts instead of a live Instagram read, so the
-- database has to know which stored posts Instagram's own list holds, and how far that list was read:
--
--   app.instagram_media      + listed_at             when Instagram's post list last held the post; NULL = the
--                                                    list never did (an ad's post, a Live, a story) or no longer does
--   app.instagram_accounts   + media_synced_at       when the newest posts were last read; NULL = never
--                            + media_synced_back_to  the oldest publish time read so far; NULL = to the end
--
-- Three NULL columns, no rewrite and no backfill: an account whose list was never read reads it once, by
-- itself, the next time its posts are opened.

ALTER TABLE app.instagram_media
  ADD COLUMN IF NOT EXISTS listed_at TIMESTAMPTZ;
--> statement-breakpoint
ALTER TABLE app.instagram_accounts
  ADD COLUMN IF NOT EXISTS media_synced_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS media_synced_back_to TIMESTAMPTZ;
