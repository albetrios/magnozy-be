# Pending and deferred — feat-launch-ui-api-remainder-2026-12-14-atct

What this iteration leaves open at Close (2026-12-14): deferred work, the owner's open questions, the deploy steps and
the sibling repository's work. "Unverified" means not confirmed against a real Meta login.

## 1. Deferred work

| # | What | Why deferred | Closes when |
| --- | --- | --- | --- |
| DF-1 | A real AI model provider behind `AI_WRITER_PROVIDER` (a new value beside `off` \| `local`, an implementation of `AiWriterPort`) | Out of scope ([D4](decisions.md), `BRIEF.md` › Out of scope); only the deterministic `local` writer exists | The owner picks a provider (OQ-3) and a follow-up iteration adds it, its Secret and its production `.refine` if it needs a key |
| DF-2 | The proration "credit for unused time" line on the plan-change preview | Out of scope ([D5](decisions.md)); the frontend keeps it hidden | A billing iteration |
| DF-3 | A sessionless Meta grant callback (connect finished in another browser, B54) | Out of scope ([D3](decisions.md)); "sign in first" stays | A later Meta-connect iteration |
| DF-4 | Meta `account_type` on the connect callback's accounts | Meta does not serve it for this login ([D6](decisions.md)) | Meta serves it |
| DF-5 | Route 151 (`GET …/{channel_connection_id}/shared-assets`) gaining `name` / `followers_count` | Not in the plan's four routes ([D32](decisions.md)) | The frontend asks for it |
| DF-6 | `download_url` on `POST /uploads/{upload_id}/confirm` | The plan changes the GET only (R9) | The frontend asks for it |

## 2. Open owner questions

| # | Question | Why it matters | Default until answered |
| --- | --- | --- | --- |
| OQ-1 | **Real-Meta check of the portfolio-name read** `GET /{client_business_id}?fields=name` with a business-integration system-user token (1-Q1, [D10](decisions.md)) | Unverified: if Meta refuses it, `business_name` stays `null` (logged `app.channel_connection.business_name_unread` / `…token_check.business_name_unread`); nothing fails | Read best-effort; a refusal keeps the stored name |
| OQ-2 | **Real-Meta check of the ads' account read** `GET /?ids={ad ids}&fields=account_id` (1-Q2, [D9](decisions.md), [D34](decisions.md)) | Unverified: if Meta refuses it, every `automations_count` reads `0` (logged `meta_graph.ad_accounts_of_ads_unread`) | Batched ≤ 50, a refused batch bisected, the route never fails |
| OQ-3 | **Which AI provider for production**, and whether production turns the writer on at all | Production defaults to `AI_WRITER_PROVIDER=off` (both AI routes `404 ai_writer_disabled`, the frontend hides the buttons); `local` is a template writer, not a model | `off` in production |
| OQ-4 | Is `422` the right answer for the AI routes on a personal organization (the checklist answers `404 team_organization_required`) ([D53](decisions.md)) | The two team-only shapes differ by route | As built |

## 3. Deploy steps (development, then production)

1. **Migration `migrations/20261214091937_app_channel_connections_business_name.sql`** — expand-only
   (`ADD COLUMN IF NOT EXISTS business_name VARCHAR(200)`, nullable, no default, no index): a catalog-only change, safe
   before the new code and with the previous release still running. Runs through the deploy's `db-prepare` step as
   usual. Older connections fill at their next token check.
2. **`AI_WRITER_PROVIDER`** — a GitHub Environment **Variable** (not a Secret), values `off` \| `local`, schema default
   `off`. Production: leave unset (or `off`) until OQ-3 is answered. Development: set `local` if the frontend's AI
   buttons should work there. Documented in `docs/reference/env-catalog.md` and
   `docs/deployment/runbooks/environment-variables.md`.
3. No new Secret, queue, worker or cron. The token-check worker gains one Meta read per connection per check (the
   portfolio name); the ad-accounts route gains one batched Meta read per page when the organization has ad-comment
   automations.
4. After deploy: watch the two `business_name_unread` warnings and `meta_graph.ad_accounts_of_ads_unread` — a steady
   stream answers OQ-1 / OQ-2 as "refused".

## 4. Sibling repository (magnozy-fe)

| # | Work | Contract |
| --- | --- | --- |
| FE-1 | Replace the nine `REPLACE_WITH_API` stand-ins with the routes in [`frontend-route-map.md`](frontend-route-map.md) § 1–2 | additive fields only |
| FE-2 | Hide the AI buttons on `404 ai_writer_disabled` | 8-D3 |
| FE-3 | "Also start from" saves the automation's existing `also_start_from` ([D55](decisions.md)) | no backend change |
| FE-4 | Plan-change preview wired to `GET …/change-plan/preview`; `profile_synced_at` as last sync; inbox attachments and broadcast pictures via `POST /uploads` purpose `message-media` | existing routes |
| FE-5 | Remove the dropped features ([`frontend-route-map.md`](frontend-route-map.md) § 4) | — |
| FE-6 | magnozy-fe's full E2E suite (316 tests) against this branch — acceptance A-11 | see `acceptance.md` |
