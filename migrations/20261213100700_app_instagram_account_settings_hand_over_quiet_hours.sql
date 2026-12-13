-- Migration: app_instagram_account_settings_hand_over_quiet_hours
-- Created: 2026-12-13T10:07:00.000Z
-- Reference: docs/reference/data/migrations.md
--
-- feat-launch-ui-api-gaps-2026-12-13-oxfv, ROUTE R7 (routes-final.md § 7, 7-D1; decisions D9, D10):
-- the Instagram account's two new switches (B8).
--
--   app.instagram_account_settings.is_hand_over_enabled     on by default; a team reply in the Inbox
--                                                            takes the conversation and stops her open
--                                                            automation runs (`hand_over`); off, it
--                                                            takes nothing and stops nothing
--   app.instagram_account_settings.is_quiet_hours_enabled   off by default; when on, the slow lane holds
--                                                            private replies between 22:00 and 08:00 in
--                                                            the organization's time zone
--
-- NOT NULL columns with constant defaults are a catalog-only change (no table rewrite), and the defaults
-- are today's behaviour (hand-over on, quiet hours off), so existing accounts read as before. The
-- previous release, which knows neither column, keeps inserting and gets the defaults. Indexes and the
-- organization policy (organization arm + retention arm) are unchanged.

ALTER TABLE app.instagram_account_settings
  ADD COLUMN IF NOT EXISTS is_hand_over_enabled BOOLEAN NOT NULL DEFAULT TRUE;
--> statement-breakpoint
ALTER TABLE app.instagram_account_settings
  ADD COLUMN IF NOT EXISTS is_quiet_hours_enabled BOOLEAN NOT NULL DEFAULT FALSE;
