# Frontend route map — feat-launch-ui-api-remainder-2026-12-14-atct

For the frontend: what changed in the API for this iteration's design drop, each design operation's
route, every route the API has, and the design features the backend dropped.

Section 3 is generated — `pnpm iteration:frontend-map feat-launch-ui-api-remainder-2026-12-14-atct` rewrites it from `docs/routes.txt`, the
OpenAPI document and `plans/routes-final.md`. Write sections 1, 2 and 4 by hand.

## 1. What changes on every call

None across the API: no new header, no status change, no casing change, no field renamed or removed (K2) —
every change below only adds a response field, an optional query or body field, or a new route.

| Route | Change for the frontend |
| --- | --- |
| `GET /app/social/channel-connections`, `GET /app/social/channel-connections/{channel_connection_id}` | Each connection adds `business_name` (string ≤ 200, or `null` until Meta has answered it — older connections fill at their next token check) |
| `POST /app/social/channel-connections/{provider}/callback` | `channel_connection.business_name` as above; each `accounts[]` item adds `name` and `followers_count` (each `null` when Meta leaves it out). `account_type` is not served (D6). Route 151 (shared assets) keeps its shape (D32) |
| `GET /app/social/channel-connections/{channel_connection_id}/ad-accounts` | Each ad account adds `automations_count` (the organization's not-deleted `ad_comment` automations on that ad account, any status; `0` when none). Read live from Meta each call; an ad Meta no longer answers counts nowhere |
| `GET /app/social/channel-accounts` | Each row's `instagram` part adds `followers_count` (number or `null`); a non-Instagram account keeps `instagram: null` |
| `POST /app/segments`, `PATCH /app/segments/{segment_id}`, `POST /app/segments/audience-count`, `POST /app/broadcasts`, `PATCH /app/broadcasts/{broadcast_id}` (and the contacts list's `conditions`) | The `automation` condition's `automation_id` is optional — absent = any automation of the account (every state; 90-day lookback, `ran` every stored run). New condition `{ field: 'username', match: 'contains' \| 'is', value }` — `value` 1–30 after trimming and dropping a leading `@`, any case |
| `GET /app/contacts` | New optional query `username` (handle contains, any case, leading `@` dropped, 1–30 → else `400` at `querystring.username`) and `in_any_automation` (`true` \| `false`: had a run of any automation, ever — unlike `is_in_automation`, an open run now). The bulk actions' `filter` takes both |
| `GET /app/automations` | Each row adds `summary: { keywords: string[], first_message: string \| null, first_button_title: string \| null, message_count: number }` |
| `GET /app/onboarding/checklist` | **New.** `{ account_connected, first_automation_live, first_inbox_reply, first_broadcast_sent }` (booleans). Gate `automation:read`; a personal organization answers `404 team_organization_required` (not `422`) |
| `GET /uploads/{upload_id}` | Adds `download_url` — a signed read valid 15 minutes for a confirmed upload of the active organization; `null` for a pending upload, a personal upload or a signing failure. Another organization's upload is `404` |
| `POST /app/ai/suggestions` | **New.** Body `{ target*, trigger_type*, context? }` → `{ suggestions: string[] }` (3–5 for `keywords` / `replies` / `tags`, one for `hello` / `follow` / `message`). No `X-Idempotency-Key`. `404 ai_writer_disabled` when the writer is off — hide the AI buttons |
| `POST /app/ai/broadcast-message` | **New.** Body `{ channel_account_id*, broadcast_name?, current_text? }` → `{ text }` (≤ 1,000 characters). No `X-Idempotency-Key`. `404 ai_writer_disabled` when off; `404 channel_account_not_found` for an account not the organization's |

Order of the AI routes' answers (D54): `401` → `404 ai_writer_disabled` → `400` → `403` (`automation:update`) →
`422` (personal organization) → `404 channel_account_not_found` (broadcast only).

## 2. Each design operation → its route

Intake mode `brief`: the operations are the brief's nine `REPLACE_WITH_API` spots (`intake-files/BRIEF.md`
§ What changes), grouped by the screen that shows them.

### Settings › connected accounts

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Show each account's followers in the list | `GET /app/social/channel-accounts` | `instagram.followers_count`; `null` → show a dash |
| Show the Meta business a connection belongs to | `GET /app/social/channel-connections` (and `/{channel_connection_id}`) | `business_name`; `null` until known |
| Show how many automations use each ad account | `GET /app/social/channel-connections/{channel_connection_id}/ad-accounts` | `automations_count`; `0` when none |

### Connect Instagram › result

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Show the connected business and each account's name and followers | `POST /app/social/channel-connections/meta/callback` | `X-Idempotency-Key` required (unchanged); `channel_connection.business_name`, `accounts[].name`, `accounts[].followers_count`. No `account_type` |
| Connect finished in another browser | — (frontend only) | Keeps "sign in first" (D3, B54 out of scope) |

### Audience

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Filter contacts by handle | `GET /app/contacts?username=…` | Contains, any case; or the `username` condition in `conditions` (`contains` \| `is`) |
| Filter contacts who were in any automation | `GET /app/contacts?in_any_automation=true\|false` | Or the `automation` condition without `automation_id` |
| Save a segment with the new conditions | `POST /app/segments`, `PATCH /app/segments/{segment_id}` | `X-Idempotency-Key` required on the POST (unchanged) |
| Count a segment's audience | `POST /app/segments/audience-count` | `X-Idempotency-Key` required (unchanged) |

### Automations home

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Show each automation's keywords, first message, first button and message count | `GET /app/automations` | `summary`; built in the list's one query |
| Getting-started checklist | `GET /app/onboarding/checklist` | Four booleans; no cache — re-read after the user finishes a step |

### Automation builder

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| "Write with AI" for keywords, replies, tags, hello, follow, message | `POST /app/ai/suggestions` | `target` + `trigger_type` (+ `context`); same input → same answer with the `local` writer |
| "Also start from" | `PATCH /app/automations/{automation_id}` (`also_start_from`) | Frontend only — the existing `also_start_from` field (D55) |

### Broadcasts editor

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Pick an audience with the new conditions | `POST /app/broadcasts`, `PATCH /app/broadcasts/{broadcast_id}` | The segment tree takes the new shapes |
| Write the broadcast text with AI | `POST /app/ai/broadcast-message` | `channel_account_id` the organization's Instagram account |
| Reopen a draft and show its picture | `GET /uploads/{upload_id}` | `download_url` (15 minutes); re-read the upload when it expires |
| Attach a picture | `POST /uploads` (purpose `message-media`) | Frontend only — existing route |

### Settings › billing

| Design operation | Route(s) today | Notes |
| --- | --- | --- |
| Preview a plan change | `GET /billing/subscriptions/{subscription_id}/change-plan/preview` | Frontend only — existing route; the proration "credit for unused time" line stays hidden (out of scope) |

## 3. Every available route

<!-- GENERATED:START -->

286 routes, from `docs/routes.txt`.
Paths drop `/api/v1`; the health and operations routes in the last module sit outside it.
**Gate**: a permission code, `signed in`, `public`, `platform admin` or a token. **Idem** `req`:
`X-Idempotency-Key` required. **Team** `team`: team organizations only (`422` on a personal one).
**#**: the route review number (blank where the review does not name the route). Success is `200`,
or `204` for a `DELETE`. **What it does** is the OpenAPI summary.

| Module | Routes |
| --- | --- |
| [App (the product)](#app-the-product) | 129 |
| [Session and account](#session-and-account) | 59 |
| [Organization and team](#organization-and-team) | 44 |
| [Files](#files) | 4 |
| [Notifications and webhooks](#notifications-and-webhooks) | 14 |
| [Subscription billing (the platform)](#subscription-billing-the-platform) | 21 |
| [Platform administration and operations](#platform-administration-and-operations) | 15 |

### App (the product)

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/app/ai/broadcast-message` | `automation:update` |  | team | 8.16 | Write a broadcast message |
| POST | `/app/ai/suggestions` | `automation:update` |  | team | 8.15 | Suggest automation text |
| GET | `/app/analytics/automations/:automation_id` | `instagram-account:read` |  | team |  | Get automation analytics |
| GET | `/app/analytics/broadcasts/:broadcast_id` | `instagram-account:read` |  | team |  | Get broadcast analytics |
| GET | `/app/analytics/channel-accounts/:channel_account_id` | `instagram-account:read` |  | team |  | Get Instagram account analytics |
| GET | `/app/automations` | `automation:read` |  | team | 5.12 | List automations |
| POST | `/app/automations` | `automation:create` | req | team |  | Save an automation draft |
| GET | `/app/automations/:automation_id` | `automation:read` |  | team |  | Get an automation |
| PATCH | `/app/automations/:automation_id` | `automation:update` |  | team |  | Save automation content |
| DELETE | `/app/automations/:automation_id` | `automation:delete` |  | team |  | Delete an automation |
| POST | `/app/automations/:automation_id/backfills` | `automation:update` | req | team |  | Answer past comments |
| GET | `/app/automations/:automation_id/backfills/:automation_backfill_id` | `automation:read` |  | team |  | Get a past-comments read |
| POST | `/app/automations/:automation_id/duplicate` | `automation:create` | req | team |  | Duplicate an automation |
| POST | `/app/automations/:automation_id/failed-messages/retry` | `automation:update` | req | team |  | Retry an automation's failed messages |
| GET | `/app/automations/:automation_id/failed-messages/summary` | `automation:read` |  | team |  | Count an automation's failed messages |
| POST | `/app/automations/:automation_id/go-live` | `automation:update` |  | team |  | Go live |
| GET | `/app/automations/:automation_id/health` | `automation:read` |  | team |  | Get an automation's health |
| POST | `/app/automations/:automation_id/keyword-test` | `automation:read` |  | team |  | Test an automation |
| POST | `/app/automations/:automation_id/pause` | `automation:update` |  | team |  | Pause an automation |
| POST | `/app/automations/:automation_id/restore` | `automation:delete` | req | team |  | Restore a deleted automation |
| POST | `/app/automations/keyword-test` | `automation:read` |  | team |  | Test a draft automation |
| GET | `/app/automations/suggestions` | `automation:read` |  | team |  | List automation suggestions |
| GET | `/app/broadcasts` | `automation:read` |  | team |  | List broadcasts |
| POST | `/app/broadcasts` | `automation:create` | req | team | 3.9 | Create a broadcast draft |
| GET | `/app/broadcasts/:broadcast_id` | `automation:read` |  | team |  | Get a broadcast |
| PATCH | `/app/broadcasts/:broadcast_id` | `automation:update` |  | team | 3.10 | Update a broadcast draft |
| DELETE | `/app/broadcasts/:broadcast_id` | `automation:delete` |  | team |  | Delete a broadcast |
| POST | `/app/broadcasts/:broadcast_id/cancel` | `automation:update` | req | team |  | Cancel a broadcast |
| POST | `/app/broadcasts/:broadcast_id/duplicate` | `automation:create` | req | team |  | Duplicate a broadcast |
| GET | `/app/broadcasts/:broadcast_id/recipients` | `automation:read` |  | team |  | List a broadcast's recipients |
| POST | `/app/broadcasts/:broadcast_id/send` | `automation:update` | req | team |  | Send a broadcast |
| POST | `/app/contact-exports` | `contact:export` | req | team |  | Start a contact export |
| GET | `/app/contact-exports/:contact_export_id` | `contact:export` |  | team |  | Get a contact export |
| GET | `/app/contact-properties` | `contact:read` |  | team |  | List contact properties |
| POST | `/app/contact-properties` | `contact:update` | req | team |  | Create a contact property |
| GET | `/app/contact-properties/:contact_property_id` | `contact:read` |  | team |  | Get a contact property |
| PATCH | `/app/contact-properties/:contact_property_id` | `contact:update` |  | team |  | Update a contact property |
| DELETE | `/app/contact-properties/:contact_property_id` | `contact:update` |  | team |  | Delete a contact property |
| GET | `/app/contact-tags` | `contact:read` |  | team |  | List contact tags |
| POST | `/app/contact-tags` | `contact:update` | req | team |  | Create a contact tag |
| PATCH | `/app/contact-tags/:contact_tag_id` | `contact:update` |  | team |  | Update a contact tag |
| DELETE | `/app/contact-tags/:contact_tag_id` | `contact:update` |  | team |  | Delete a contact tag |
| POST | `/app/contact-tags/merge` | `contact:update` | req | team |  | Merge contact tags |
| GET | `/app/contacts` | `contact:read` |  | team | 4.11 | List contacts |
| GET | `/app/contacts/:contact_id` | `contact:read` |  | team |  | Get a contact |
| PATCH | `/app/contacts/:contact_id` | `contact:update` |  | team |  | Update a contact |
| DELETE | `/app/contacts/:contact_id` | `contact:delete` |  | team |  | Delete a contact |
| GET | `/app/contacts/:contact_id/activity` | `contact:read` |  | team |  | List a contact's activity |
| GET | `/app/contacts/:contact_id/automation-outcomes` | `contact:read` |  | team |  | Show why a contact did or didn't get each automation's DM |
| POST | `/app/contacts/:contact_id/failed-messages/retry` | `contact:update` | req | team |  | Retry a contact's failed messages |
| GET | `/app/contacts/:contact_id/failed-messages/summary` | `contact:read` |  | team |  | Count a contact's failed messages |
| GET | `/app/contacts/:contact_id/trace` | `contact:read` |  | team |  | Trace why a contact's comments and messages did or didn't get through |
| POST | `/app/contacts/bulk-actions` | `contact:update` | req | team |  | Run a bulk action on contacts |
| POST | `/app/contacts/bulk-deletions` | `contact:delete` | req | team |  | Delete contacts in bulk |
| POST | `/app/contacts/bulk-deletions/:contact_bulk_deletion_id/restore` | `contact:delete` | req | team |  | Undo a bulk contact deletion |
| GET | `/app/health/problems` | `automation:read` |  | team |  | List the organization's health problems |
| GET | `/app/onboarding/checklist` | `automation:read` |  | team | 6.13 | Get the onboarding checklist |
| GET | `/app/saved-replies` | `contact:read` |  | team |  | List saved replies |
| POST | `/app/saved-replies` | `contact:update` | req | team |  | Create a saved reply |
| GET | `/app/saved-replies/:saved_reply_id` | `contact:read` |  | team |  | Get a saved reply |
| PATCH | `/app/saved-replies/:saved_reply_id` | `contact:update` |  | team |  | Update a saved reply |
| DELETE | `/app/saved-replies/:saved_reply_id` | `contact:update` |  | team |  | Delete a saved reply |
| GET | `/app/segments` | `contact:read` |  | team |  | List segments |
| POST | `/app/segments` | `contact:update` | req | team | 3.6 | Create a segment |
| GET | `/app/segments/:segment_id` | `contact:read` |  | team |  | Get a segment |
| PATCH | `/app/segments/:segment_id` | `contact:update` |  | team | 3.7 | Update a segment |
| DELETE | `/app/segments/:segment_id` | `contact:update` |  | team |  | Delete a segment |
| POST | `/app/segments/audience-count` | `contact:read` | req | team | 3.8 | Count a segment audience |
| GET | `/app/social/channel-accounts` | `channel-account:read` |  | team | 2.5 | List channel accounts |
| GET | `/app/social/channel-accounts/:channel_account_id` | `channel-account:read` |  | team |  | Get a channel account |
| DELETE | `/app/social/channel-accounts/:channel_account_id` | `channel-account:manage` |  | team |  | Disconnect a channel account |
| GET | `/app/social/channel-accounts/:channel_account_id/capabilities` | `channel-account:read` |  | team |  | List what a channel account can do |
| POST | `/app/social/channel-accounts/:channel_account_id/pause` | `channel-account:manage` |  | team |  | Pause a channel account |
| POST | `/app/social/channel-accounts/:channel_account_id/resume` | `channel-account:manage` |  | team |  | Resume a channel account |
| GET | `/app/social/channel-connections` | `channel-account:read` |  | team | 1.1 | List channel connections |
| GET | `/app/social/channel-connections/:channel_connection_id` | `channel-account:read` |  | team | 1.2 | Get a channel connection |
| DELETE | `/app/social/channel-connections/:channel_connection_id` | `channel-account:manage` |  | team |  | Disconnect a business |
| POST | `/app/social/channel-connections/:channel_connection_id/accounts` | `channel-account:manage` | req | team |  | Connect picked channel accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ad-accounts` | `channel-account:read` |  | team | 1.4 | List a channel connection's ad accounts |
| GET | `/app/social/channel-connections/:channel_connection_id/ads` | `channel-account:read` |  | team |  | List one ad account's ads |
| POST | `/app/social/channel-connections/:channel_connection_id/reconnect` | `channel-account:manage` |  | team |  | Start a reconnect of a channel connection |
| GET | `/app/social/channel-connections/:channel_connection_id/shared-assets` | `channel-account:read` |  | team |  | List a channel connection's shared assets |
| POST | `/app/social/channel-connections/:provider/callback` | `channel-account:manage` | req | team | 1.3 | Finish a channel connection |
| GET | `/app/social/channel-connections/:provider/connect-options` | `channel-account:read` |  | team |  | Read the connect options |
| POST | `/app/social/channel-connections/:provider/data-deletion` | public |  |  |  | Meta: delete the person's data (data deletion) |
| POST | `/app/social/channel-connections/:provider/deauthorize` | public |  |  |  | Meta: the app was removed (deauthorize) |
| POST | `/app/social/channel-connections/:provider/start` | `channel-account:manage` |  | team |  | Start a channel connection |
| GET | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | Verify the Instagram webhook subscription |
| POST | `/app/social/channel-connections/meta/webhooks/instagram` | public |  |  |  | Receive an Instagram webhook delivery |
| GET | `/app/social/instagram/accounts/:channel_account_id/collaborative-media` | `instagram-account:read` |  | team |  | List collab posts other creators own |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments` | `instagram-account:read` |  | team |  | List an Instagram account’s comments |
| DELETE | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id` | `instagram-comment:manage` |  | team |  | Delete an Instagram comment |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/automation-outcomes` | `instagram-account:read` |  | team |  | Show why automations did or didn't answer a comment |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/hide` | `instagram-comment:manage` |  | team |  | Hide an Instagram comment |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/replies` | `instagram-comment:manage` | req | team |  | Reply to an Instagram comment |
| GET | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/trace` | `instagram-account:read` |  | team |  | Trace why a comment did or didn't get a DM |
| POST | `/app/social/instagram/accounts/:channel_account_id/comments/:instagram_comment_id/unhide` | `instagram-comment:manage` |  | team |  | Unhide an Instagram comment |
| GET | `/app/social/instagram/accounts/:channel_account_id/diagnostics` | `instagram-account:read` |  | team |  | Get an Instagram account's support diagnostics |
| GET | `/app/social/instagram/accounts/:channel_account_id/health` | `instagram-account:read` |  | team |  | Get an Instagram account's health |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights` | `instagram-account:read` |  | team |  | Get Instagram account insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/media` | `instagram-account:read` |  | team |  | List Instagram media insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/media/:instagram_media_id` | `instagram-account:read` |  | team |  | Get Instagram media insight |
| GET | `/app/social/instagram/accounts/:channel_account_id/insights/stories` | `instagram-account:read` |  | team |  | List Instagram story insights |
| GET | `/app/social/instagram/accounts/:channel_account_id/media` | `instagram-account:read` |  | team |  | List Instagram posts and reels |
| GET | `/app/social/instagram/accounts/:channel_account_id/mentions` | `instagram-account:read` |  | team |  | List Instagram mentions |
| POST | `/app/social/instagram/accounts/:channel_account_id/message-access-checks` | `instagram-account:manage` |  | team |  | Check message access now |
| GET | `/app/social/instagram/accounts/:channel_account_id/sending-status` | `instagram-account:read` |  | team |  | Get an Instagram account sending status |
| PATCH | `/app/social/instagram/accounts/:channel_account_id/settings` | `instagram-account:manage` |  | team |  | Change an Instagram account settings |
| GET | `/app/social/instagram/accounts/:channel_account_id/stories` | `instagram-account:read` |  | team |  | List live Instagram stories |
| GET | `/app/social/instagram/accounts/:channel_account_id/tagged-media` | `instagram-account:read` |  | team |  | List Instagram tagged media |
| GET | `/app/social/instagram/conversations` | `contact:read` |  | team |  | List Instagram conversations |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id` | `contact:read` |  | team |  | Get an Instagram conversation |
| PATCH | `/app/social/instagram/conversations/:instagram_conversation_id` | `contact:update` |  | team |  | Update an Instagram conversation |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id/messages` | `contact:read` |  | team |  | List an Instagram conversation’s messages |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/messages` | `contact:update` | req | team |  | Reply in an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/reactions` | `contact:update` |  | team |  | React to an Instagram message |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/retry` | `contact:update` | req | team |  | Retry a failed team reply in an Instagram conversation |
| GET | `/app/social/instagram/conversations/:instagram_conversation_id/notes` | `contact:read` |  | team |  | List an Instagram conversation’s notes |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/notes` | `contact:update` | req | team |  | Add a note to an Instagram conversation |
| DELETE | `/app/social/instagram/conversations/:instagram_conversation_id/notes/:instagram_conversation_note_id` | `contact:update` |  | team |  | Remove a note from an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/read` | `contact:read` |  | team |  | Mark an Instagram conversation read |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/release` | `contact:update` |  | team |  | Release an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/take` | `contact:update` |  | team |  | Take an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/typing` | `contact:update` |  | team |  | Send the typing indicator in an Instagram conversation |
| POST | `/app/social/instagram/conversations/:instagram_conversation_id/unread` | `contact:read` |  | team |  | Mark an Instagram conversation unread |
| GET | `/app/social/instagram/conversations/changes` | `contact:read` |  | team |  | Poll Instagram conversation changes |
| GET | `/app/social/instagram/conversations/counts` | `contact:read` |  | team |  | Count Instagram conversations |
| GET | `/app/social/instagram/webhook-events` | `instagram-webhook-event:read` |  | team |  | List received Instagram webhook events |
| GET | `/app/usage` | `organization:read` |  | team |  | Get the organization usage |

### Session and account

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/auth/email/confirm` | public |  |  |  | Confirm the email with the emailed link |
| POST | `/auth/email/login` | public |  |  |  | Log in with an email verification code |
| POST | `/auth/email/send-code` | public |  |  |  | Send email sign-in code |
| POST | `/auth/logout` | token (access-token) |  |  |  | Logout current session |
| GET | `/auth/me/auth-methods` | signed in |  |  |  | List my auth methods |
| POST | `/auth/me/auth-methods` | signed in |  |  |  | Add auth method |
| DELETE | `/auth/me/auth-methods/:auth_method_id` | signed in |  |  |  | Remove auth method |
| GET | `/auth/me/context` | signed in |  |  |  | Get my session context |
| POST | `/auth/me/email-change` | signed in |  |  |  | Ask to change my email |
| DELETE | `/auth/me/email-change` | signed in |  |  |  | Cancel my email change |
| POST | `/auth/me/email-change/confirm` | signed in |  |  |  | Confirm my email change |
| GET | `/auth/me/mfa` | signed in |  |  |  | List enrolled MFA methods |
| DELETE | `/auth/me/mfa/:mfa_method_id` | signed in |  |  |  | Remove MFA method |
| POST | `/auth/me/mfa/enroll` | signed in |  |  |  | Begin MFA enrollment (phase 1 of 2) |
| POST | `/auth/me/mfa/enroll/confirm` | signed in |  |  |  | Confirm MFA enrollment (phase 2 of 2) |
| POST | `/auth/me/mfa/recovery-codes` | signed in |  |  |  | Replace my 2FA recovery codes |
| POST | `/auth/me/mfa/verify` | signed in |  |  |  | Verify MFA code |
| GET | `/auth/me/sessions` | signed in |  |  |  | List my active sessions |
| DELETE | `/auth/me/sessions` | signed in |  |  |  | Revoke all sessions |
| DELETE | `/auth/me/sessions/:session_id` | signed in |  |  |  | Revoke a specific session |
| GET | `/auth/me/trusted-devices` | signed in |  |  |  | List my trusted devices |
| DELETE | `/auth/me/trusted-devices` | signed in |  |  |  | Revoke all my trusted devices |
| DELETE | `/auth/me/trusted-devices/:trusted_device_id` | signed in |  |  |  | Revoke a trusted device |
| GET | `/auth/me/webauthn/credentials` | signed in |  |  |  | List registered passkeys |
| PATCH | `/auth/me/webauthn/credentials/:credential_id` | signed in |  |  |  | Rename a passkey |
| DELETE | `/auth/me/webauthn/credentials/:credential_id` | signed in |  |  |  | Revoke a passkey |
| POST | `/auth/me/webauthn/register/options` | signed in |  |  |  | Begin passkey registration |
| POST | `/auth/me/webauthn/register/verify` | signed in |  |  |  | Complete passkey registration |
| POST | `/auth/me/webauthn/step-up/options` | signed in |  |  |  | Begin a passkey re-sign-in |
| POST | `/auth/me/webauthn/step-up/verify` | signed in |  |  |  | Finish a passkey re-sign-in |
| GET | `/auth/mfa/challenge` | token (mfa-challenge-cookie) |  |  |  | Read the pending two-factor step |
| POST | `/auth/mfa/login` | public |  |  |  | Complete MFA during login |
| GET | `/auth/oauth/:provider` | public |  |  |  | Initiate OAuth flow |
| GET | `/auth/oauth/:provider/callback` | public |  |  |  | OAuth callback |
| POST | `/auth/oauth/apple/callback` | public |  |  |  | Apple's sign-in form callback |
| GET | `/auth/oauth/providers` | public |  |  |  | List available OAuth providers |
| POST | `/auth/refresh` | token (session-cookie) |  |  |  | Refresh access token |
| POST | `/auth/step-up` | signed in |  |  |  | Step-up (re-authenticate) |
| POST | `/auth/switch-to-organization` | signed in |  |  |  | Switch active organization |
| POST | `/auth/switch-to-personal` | signed in |  |  |  | Switch to personal organization |
| POST | `/auth/webauthn/authenticate/options` | public |  |  |  | Begin passkey authentication |
| POST | `/auth/webauthn/authenticate/verify` | public |  |  |  | Complete passkey authentication |
| GET | `/users/me` | signed in |  |  |  | Get current user profile |
| PATCH | `/users/me` | signed in |  |  |  | Update current user profile |
| DELETE | `/users/me` | signed in |  |  |  | Delete my account |
| PUT | `/users/me/avatar` | signed in |  |  |  | Upload avatar |
| DELETE | `/users/me/avatar` | signed in |  |  |  | Remove avatar |
| POST | `/users/me/bug-reports` | signed in |  |  |  | Report a bug |
| POST | `/users/me/data-export` | signed in |  |  |  | Request GDPR data export |
| GET | `/users/me/data-export/:data_export_id` | signed in |  |  |  | Get GDPR data export status |
| POST | `/users/me/email-confirmation` | signed in |  |  |  | Email me a confirm link |
| GET | `/users/me/membership-invitations` | signed in |  |  |  | List my invitations |
| GET | `/users/me/notification-preferences` | signed in |  |  |  | Get my notification preferences |
| PUT | `/users/me/notification-preferences` | signed in |  |  |  | Save notification preferences |
| POST | `/users/me/onboarding/complete` | signed in |  |  |  | Mark onboarding complete |
| GET | `/users/me/organizations` | signed in |  |  |  | List my organizations |
| PUT | `/users/me/presence` | signed in |  |  |  | Set my presence |
| GET | `/users/me/settings` | signed in |  |  |  | Get my settings |
| PATCH | `/users/me/settings` | signed in |  |  |  | Update my settings |

### Organization and team

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/accept` | signed in | req |  |  | Accept invitation |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/decline` | signed in | req |  |  | Decline invitation |
| POST | `/tenancy/membership-invitations/:membership_invitation_id/preview` | public |  |  |  | Preview invitation |
| GET | `/tenancy/organization` | signed in |  |  |  | Get active organization |
| PATCH | `/tenancy/organization` | `organization:update` |  |  |  | Update organization |
| DELETE | `/tenancy/organization` | `organization:delete` |  | team |  | Delete organization |
| GET | `/tenancy/organization/api-keys` | `api-key:read` |  |  |  | List API keys |
| POST | `/tenancy/organization/api-keys` | `api-key:manage` | req |  |  | Create API key |
| GET | `/tenancy/organization/api-keys/:api_key_id` | `api-key:read` |  |  |  | Get API key |
| PATCH | `/tenancy/organization/api-keys/:api_key_id` | `api-key:manage` |  |  |  | Update API key |
| DELETE | `/tenancy/organization/api-keys/:api_key_id` | `api-key:manage` |  |  |  | Delete API key |
| POST | `/tenancy/organization/api-keys/:api_key_id/rotate` | `api-key:manage` |  |  |  | Rotate API key |
| GET | `/tenancy/organization/audit-logs` | `audit-log:read` |  |  |  | List organization audit logs |
| POST | `/tenancy/organization/leave` | signed in |  |  |  | Leave organization |
| PUT | `/tenancy/organization/logo` | `organization:update` |  |  |  | Upload organization logo |
| DELETE | `/tenancy/organization/logo` | `organization:update` |  |  |  | Remove organization logo |
| GET | `/tenancy/organization/memberships` | `membership:read` |  |  |  | List memberships |
| POST | `/tenancy/organization/memberships` | `membership:create` | req | team |  | Invite members by email |
| GET | `/tenancy/organization/memberships/:membership_id` | `membership:read` |  |  |  | Get membership |
| PATCH | `/tenancy/organization/memberships/:membership_id` | `membership:update` |  |  |  | Update membership |
| DELETE | `/tenancy/organization/memberships/:membership_id` | `membership:delete` |  |  |  | Remove membership |
| DELETE | `/tenancy/organization/memberships/:membership_id/invitation` | `membership:delete` |  |  |  | Revoke invitation |
| POST | `/tenancy/organization/memberships/:membership_id/invitation/resend` | `membership:update` | req |  |  | Resend invitation |
| GET | `/tenancy/organization/memberships/:membership_id/permissions` | `membership:read` |  |  |  | Get membership permissions |
| POST | `/tenancy/organization/memberships/:membership_id/restore` | `membership:delete` | req | team |  | Restore membership |
| GET | `/tenancy/organization/notification-policies` | `notification-policy:read` |  |  |  | List notification policies |
| POST | `/tenancy/organization/notification-policies` | `notification-policy:manage` | req |  |  | Create notification policy |
| GET | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:read` |  |  |  | Get notification policy |
| PATCH | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:manage` |  |  |  | Update notification policy |
| DELETE | `/tenancy/organization/notification-policies/:notification_policy_id` | `notification-policy:manage` |  |  |  | Delete notification policy |
| GET | `/tenancy/organization/roles` | `role:read` |  |  |  | List roles |
| POST | `/tenancy/organization/roles` | `role:create` | req | team |  | Create role |
| GET | `/tenancy/organization/roles/:role_id` | `role:read` |  |  |  | Get role |
| PATCH | `/tenancy/organization/roles/:role_id` | `role:update` |  |  |  | Update role |
| DELETE | `/tenancy/organization/roles/:role_id` | `role:delete` |  |  |  | Delete role |
| GET | `/tenancy/organization/roles/:role_id/permissions` | `role:read` |  |  |  | List role permissions |
| PUT | `/tenancy/organization/roles/:role_id/permissions` | `role:update` |  |  |  | Replace role permissions |
| POST | `/tenancy/organization/roles/:role_id/restore` | `role:delete` | req |  |  | Restore role |
| GET | `/tenancy/organization/settings` | `organization:read` |  |  |  | Get organization settings |
| PATCH | `/tenancy/organization/settings` | `organization:update` |  |  |  | Update organization settings |
| POST | `/tenancy/organization/transfer-ownership` | signed in | req | team |  | Transfer organization ownership |
| POST | `/tenancy/organizations` | signed in | req |  |  | Create organization |
| GET | `/tenancy/organizations/by-slug/:slug` | signed in |  |  |  | Get organization by slug |
| GET | `/tenancy/permissions` | signed in |  |  |  | List all permissions |

### Files

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| POST | `/uploads` | signed in | req |  |  | Request pre-signed upload URL |
| GET | `/uploads/:upload_id` | signed in |  |  | 7.14 | Get upload metadata |
| DELETE | `/uploads/:upload_id` | signed in |  |  |  | Delete upload |
| POST | `/uploads/:upload_id/confirm` | signed in |  |  |  | Confirm uploaded object |

### Notifications and webhooks

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/notify/notifications` | signed in |  |  |  | List my notifications |
| GET | `/notify/notifications/:notification_id` | signed in |  |  |  | Get notification |
| DELETE | `/notify/notifications/:notification_id` | signed in |  |  |  | Delete notification |
| PATCH | `/notify/notifications/:notification_id/read` | signed in |  |  |  | Mark notification as read |
| POST | `/notify/notifications/mark-all-read` | signed in |  |  |  | Mark all notifications as read |
| GET | `/notify/notifications/unread-count` | signed in |  |  |  | Get unread notification count |
| GET | `/notify/webhook-events` | `webhook:read` |  |  |  | List dispatchable webhook event types |
| GET | `/notify/webhooks` | `webhook:read` |  |  |  | List webhooks |
| POST | `/notify/webhooks` | `webhook:manage` | req |  |  | Create webhook |
| GET | `/notify/webhooks/:webhook_id` | `webhook:read` |  |  |  | Get webhook |
| PATCH | `/notify/webhooks/:webhook_id` | `webhook:manage` |  |  |  | Update webhook |
| DELETE | `/notify/webhooks/:webhook_id` | `webhook:manage` |  |  |  | Delete webhook |
| GET | `/notify/webhooks/:webhook_id/delivery-attempts` | `webhook:read` |  |  |  | List webhook delivery attempts |
| POST | `/notify/webhooks/:webhook_id/test` | `webhook:manage` |  |  |  | Send test webhook |

### Subscription billing (the platform)

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/billing/entitlement-overrides` | platform admin |  |  |  | List an organization entitlement overrides (admin) |
| POST | `/billing/entitlement-overrides` | platform admin |  |  |  | Set an organization entitlement override (admin) |
| DELETE | `/billing/entitlement-overrides/:entitlement_override_id` | platform admin |  |  |  | Remove an organization entitlement override (admin) |
| GET | `/billing/entitlements` | `subscription:read` |  |  |  | Get the organization entitlements |
| GET | `/billing/invoices` | `subscription:read` |  |  |  | List billing invoices |
| GET | `/billing/payment-methods` | `subscription:read` |  |  |  | List payment methods |
| DELETE | `/billing/payment-methods/:payment_method_id` | `subscription:manage` |  | team |  | Remove payment method |
| POST | `/billing/payment-methods/:payment_method_id/default` | `subscription:manage` | req | team |  | Set default payment method |
| POST | `/billing/payment-methods/setup` | `subscription:manage` | req | team |  | Create payment method setup |
| GET | `/billing/plans` | public |  |  |  | List available plans |
| GET | `/billing/plans/:plan_id` | public |  |  |  | Get plan details |
| GET | `/billing/subscriptions` | `subscription:read` |  |  |  | List subscriptions |
| POST | `/billing/subscriptions` | `subscription:manage` | req | team |  | Create subscription |
| GET | `/billing/subscriptions/:subscription_id` | `subscription:read` |  |  |  | Get subscription |
| POST | `/billing/subscriptions/:subscription_id/cancel` | `subscription:manage` | req | team |  | Cancel subscription |
| POST | `/billing/subscriptions/:subscription_id/change-plan` | `subscription:manage` | req | team |  | Change subscription plan |
| GET | `/billing/subscriptions/:subscription_id/change-plan/preview` | `subscription:manage` |  | team |  | Preview a plan or interval change |
| GET | `/billing/subscriptions/:subscription_id/payment-setup` | `subscription:read` |  |  |  | Get payment setup for incomplete subscription |
| POST | `/billing/subscriptions/:subscription_id/resume` | `subscription:manage` | req | team |  | Resume cancelled subscription |
| POST | `/billing/subscriptions/:subscription_id/retry-payment` | `subscription:manage` | req | team |  | Retry a failed subscription payment |
| POST | `/billing/webhook` | public |  |  |  | Stripe webhook receiver |

### Platform administration and operations

| Method | Path | Gate | Idem | Team | # | What it does |
| --- | --- | --- | --- | --- | --- | --- |
| GET | `/audit/logs` | platform admin |  |  |  | List audit logs (admin) |
| GET | `/mcp` | platform admin |  |  |  | MCP streamable HTTP (GET) |
| POST | `/mcp` | platform admin |  |  |  | MCP streamable HTTP (POST) |
| GET | `/users` | platform admin |  |  |  | List all users (admin) |
| GET | `/users/:user_id` | platform admin |  |  |  | Get user by ID (admin) |
| PATCH | `/users/:user_id` | platform admin |  |  |  | Update user (admin) |
| DELETE | `/users/:user_id` | platform admin |  |  |  | Delete user (admin) |
| POST | `/users/:user_id/suspend` | platform admin |  |  |  | Suspend user (admin) |
| POST | `/users/:user_id/unsuspend` | platform admin |  |  |  | Unsuspend user (admin) |
| GET | `/internal/ops/circuit-breakers` | token (metrics) |  |  |  | List the outbound circuit breakers (operations only) |
| POST | `/internal/ops/circuit-breakers/:circuit_name/reset` | token (ops-admin) |  |  |  | Reset one circuit breaker (operations only) |
| GET | `/l/:tracked_link_code` | public |  |  |  | GET /l/:tracked_link_code |
| GET | `/livez` | public |  |  |  | Liveness probe |
| GET | `/readyz` | public |  |  |  | Readiness probe |
| GET | `/metrics` | token (metrics) |  |  |  | Prometheus metrics (operations only) |

<!-- GENERATED:END -->

## 4. In the design, dropped — remove from the frontend

| # | Design feature | Where in the design | Decision | In the frontend |
| --- | --- | --- | --- | --- |
| 1 | Meta `account_type` on the connect result's accounts | Connect Instagram › result | D6 — Meta does not serve it for this login | Remove the account-type label |
| 2 | Proration "credit for unused time" line | Settings › billing › change plan | Out of scope (`BRIEF.md` › Out of scope) | Keep it hidden |
| 3 | A real AI model | Builder and broadcasts' AI buttons | D4 — only the deterministic `local` writer; production defaults to `off` | Hide the AI buttons on `404 ai_writer_disabled` |
| 4 | Sessionless Meta connect from another browser | Connect Instagram | D3 — B54 out of scope | Keep "sign in first" |
