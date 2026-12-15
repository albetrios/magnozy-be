# Brief — Close the launch UI's remaining API gaps (the magnozy-fe REPLACE_WITH_API spots)

## What changes

magnozy-fe's launch UI (`launch-2026-12-12-ntwn`, branch `feat/launch-ui-redesign`) still runs 16 spots on
stand-ins marked `REPLACE_WITH_API`. A read-only audit (2026-12-14) found 3 already served, 4 partial and
9 missing. This iteration makes magnozy-be serve the missing and partial ones:

1. **Connected accounts list** — `GET /app/social/channel-accounts` rows carry `instagram.followers_count`
   (already stored for the detail answer).
2. **Ad accounts** — `GET /app/social/channel-connections/{channel_connection_id}/ad-accounts` rows carry
   `automations_count`: the organization's `ad_comment` automations for that ad account (0 when none).
3. **Meta business name** — `app.channel_connections.business_name` (nullable text), read from the Graph
   API at connect and at each token check, served on channel connections and on the connect callback's
   `channel_connection`. Older connections stay `null` until their next token check.
4. **Connect callback accounts** — `POST …/meta/callback` `accounts[]` carry `name` and
   `followers_count` (the assigned-accounts Graph read asks for them). `account_type` is not served by
   Meta for this login and stays out.
5. **Contact conditions** — the segment `automation` condition takes an optional `automation_id`
   (absent = any automation); a new `username` condition (`contains` · `is`); the contacts list takes
   `username` and `in_any_automation` filters.
6. **Automation list summary** — each `GET /app/automations` row carries
   `summary: { keywords, first_message, first_button_title, message_count }`, built from the row's
   `keywords` and `steps` (no N+1).
7. **Getting-started checklist** — `GET /app/onboarding/checklist` →
   `{ account_connected, first_automation_live, first_inbox_reply, first_broadcast_sent }` booleans for
   the active organization.
8. **Upload preview URL** — a confirmed upload the organization owns can be read back:
   `GET /uploads/{upload_id}` answers a short-lived `download_url` (so a reopened broadcast draft shows
   its picture).
9. **AI writing** — `POST /app/ai/suggestions` `{ target, trigger_type, context }` → `{ suggestions:
   string[] }` and `POST /app/ai/broadcast-message` `{ channel_account_id, broadcast_name, current_text }`
   → `{ text }`, behind one env flag `AI_WRITER_PROVIDER` (`off` default in production · `local` a
   deterministic template writer for local/dev/test). A real model provider is a later change.

Frontend-only (no backend work, recorded for the sibling): plan-change preview wiring to the existing
`…/change-plan/preview`; `profile_synced_at` as last sync; inbox attachments and broadcast pictures via
`POST /uploads` purpose `message-media`; "Also start from" as linked sibling automations (duplicate +
trigger change); the other-browser connect keeps "sign in first".

## Why

The launch UI shows dashes, local-only state or made-up numbers in these places. Closing them makes the
whole app work end to end against the real backend with seeded data and no Instagram connection.

## Affected screens, entities and routes

- Screens: automations home, automation builder, audience, broadcasts editor, settings › connected
  accounts, connect Instagram result, settings › billing (frontend only)
- Entities: channel_connection (business_name), automation (list summary), contact / broadcast segment
  condition, upload, onboarding checklist (read model)
- Routes: `GET /app/social/channel-accounts` · `GET /app/social/channel-connections` ·
  `GET /app/social/channel-connections/{channel_connection_id}/ad-accounts` ·
  `POST /app/social/channel-connections/meta/callback` · `GET /app/contacts` · segment condition DTO ·
  `GET /app/automations` · NEW `GET /app/onboarding/checklist` · NEW `GET /uploads/{upload_id}` ·
  NEW `POST /app/ai/suggestions` · NEW `POST /app/ai/broadcast-message`

## Rules

- Every read is organization-scoped through the signed `org` claim and RLS; no organization in the path.
- New routes follow the API contract: snake_case bodies, 200 on success, the existing error envelope,
  `X-Idempotency-Key` on the AI POSTs is not required (no side effect).
- AI routes need `automation:manage` (suggestions) and `broadcast:manage` (broadcast text); with
  `AI_WRITER_PROVIDER=off` they answer 404 `ai_writer_disabled`; the frontend hides the AI buttons.
- `download_url` is only for a confirmed upload owned by the caller's organization; a short expiry.
- Additive only: no field removed or renamed; existing clients keep working.

## Acceptance criteria

- [ ] Channel-account list rows carry `instagram.followers_count` (number or null).
- [ ] Ad-account rows carry `automations_count`.
- [ ] Channel connections and the connect callback carry `business_name` (null until known).
- [ ] Connect callback accounts carry `name` and `followers_count`.
- [ ] A segment `automation` condition without `automation_id` matches contacts in any automation; a
      `username` condition filters by handle; the contacts list honours `username` and `in_any_automation`.
- [ ] Automation list rows carry `summary` with keywords, first message, first button title and message count.
- [ ] `GET /app/onboarding/checklist` answers the four booleans.
- [ ] `GET /uploads/{upload_id}` answers a `download_url` for a confirmed upload of the organization; 404 otherwise.
- [ ] Both AI routes answer with `AI_WRITER_PROVIDER=local`, and 404 with `off`.
- [ ] Route catalog, OpenAPI, permission matrix, RLS and docs updated; the selected tests, application-role
      tests and SonarQube green.
- [ ] magnozy-fe's full E2E suite (316 tests) passes against this branch.

## Out of scope

The proration "credit for unused time" line (deferred, hidden in the UI); a real AI model provider; a
sessionless Meta grant callback (B54 — "sign in first" stays); multi-trigger automations in the schema
(handled as sibling automations in the frontend); Meta `account_type` (not served by Meta).
