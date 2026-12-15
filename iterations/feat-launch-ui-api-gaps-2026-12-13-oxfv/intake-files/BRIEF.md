# Brief — Close the magnozy-fe launch UI's backend gaps (B1–B19)

Source: magnozy-fe launch build `launch-2026-12-12-ntwn`, "Magnozy launch UI — backend API requirements"
(`2026-12-13_backend-api-requirements_v1.md`, 2026-12-13), items B1–B19 and confirmations Q1–Q4, read against
magnozy-be `main` `72f4263`. Owner answers 2026-12-13 are in `plans/decisions.md` (D-numbers below). Where the
request and the API contract differ, the contract wins (D18): POST success is `200`, the list cursor is `after`,
the idempotency header is `X-Idempotency-Key`, validation errors carry `errors[].field`.
Items marked **pending** follow the recommended option the owner has not confirmed yet.

## What changes

### P0

1. **B1 — Meta callback at `/callback/meta`.** The Instagram connect OAuth round trip returns to
   `<FRONTEND_URL>/callback/meta`, built from `FRONTEND_URL` like the Google and Apple callbacks; the separate
   `META_REDIRECT_URI` setting retires (D5, **pending**). No API shape change. The owner registers the new URI in
   the Meta app and the hosted environments; the build changes only the repository.

### P1

2. **B2 — Invitation email link.** The invitation email links to `/invite/{invitation_public_id}?token=<token>`
   (today `/accept-invite/…`). Id and token unchanged; old links keep working because the app redirects them.
3. **B3 — Onboarding goals.** `PATCH /users/me` `goal` accepts `comments | email | sell | support` or `null`
   (today `capture_leads | drive_sales | grow_community`). Stored answers map `capture_leads → email`,
   `drive_sales → sell`, `grow_community → comments` (D7, **pending**).
4. **B4 — Create a contact tag.** `POST /app/contact-tags` `{ channel_account_id, name, color }` returns the tag in
   the list's shape (`id`, `tag`, `name`, `color`, `contact_count` 0, `updated_at`, `used_by`). Tags stay per
   Instagram account; names keep the 50-character limit and become unique ignoring case; the tag list also shows
   tags with no contacts, so a new tag appears at once (D8, **pending**). A duplicate name is a conflict on `name`;
   an unknown colour is a validation error.
5. **B5 — Duplicate a broadcast.** `POST /app/broadcasts/{broadcast_id}/duplicate` `{ name? }` returns the full
   broadcast as a `draft`: no schedule, zeroed numbers, same account, audience, messages and
   `skip_in_automation`. The default name adds the same " (copy)" suffix automations use (D19).
6. **B6 — Per-recipient broadcast report.** `GET /app/broadcasts/{broadcast_id}/recipients?status=&after=&limit=`
   lists one row per recipient: `id`, `contact_id`, `username`, `full_name`, `profile_picture_url`, `status`
   (`waiting | sent | skipped | failed`), `reason` (when skipped or failed: `recent_broadcast | owner_chat |
   window_closed | opted_out | contact_excluded | broadcast_cancelled | plan_feature_off | contact_deleted |
   in_automation`), `replied`, `tapped`, `sent_at`, `conversation_id`. The `status` filter also takes `replied`
   and `tapped`. Newest `sent_at` first, `waiting` last. `tapped` = the recipient tapped a broadcast button or
   clicked a broadcast link; stored states outside the four statuses map onto them (D20).
7. **B7 — Retry a failed payment.** `POST /billing/subscriptions/{subscription_id}/retry-payment` (no body) charges
   the open past-due invoice with the default payment method and returns `{ status: paid | failed |
   requires_action, invoice_id, next_action_url, failure_message? }`. `next_action_url` is Stripe's hosted
   invoice page when 3-D Secure is needed. Allowed while the subscription is past due or unpaid (D21).
8. **B8 — Hand-over and quiet hours per Instagram account.** `PATCH
   /app/social/instagram/accounts/{channel_account_id}/settings` takes `is_hand_over_enabled` (default on) and
   `is_quiet_hours_enabled` (default off); the settings object returns both.
   - Hand-over (D9): on = today's take-over when a team member replies in the Inbox, plus the contact's open
     automation run stops and the conversation is marked as waiting on the team; off = a team reply does not
     take the conversation or pause the automation.
   - Quiet hours (D10, **pending**): when on, opening messages and private replies due between 22:00 and 08:00
     in the organization's time zone wait and go out at 08:00; replies inside an open chat are not held.

### P2

9. **B9 — Counts on automation rows.** Each `GET /app/automations` row gains `followers_count` (runs where the
   automation's follow check went from not following to following, counted from this release on) and
   `messages_count` (DMs the automation sent, excluding public comment replies and follow checks, all time) (D11).
10. **B10 — Media library for builder pickers.** Already served: `GET …/accounts/{channel_account_id}/media`
    (`kind=post|reel|ad_post`, `after`, `limit` 1–50) and `GET …/stories`. No backend change; the frontend
    route map tells the frontend how to call them (D22).
11. **B11 — Mark a conversation unread.** `POST /app/social/instagram/conversations/{instagram_conversation_id}/unread`
    marks it unread (the unread count becomes at least 1); the counts route reflects it; nothing is sent to Meta
    (D23).
12. **B12 — Account filter on conversation counts.** `GET /app/social/instagram/conversations/counts` takes an
    optional `channel_account_id`; without it, the whole workspace as today.
13. **B13 — Revoke all trusted devices.** `DELETE /auth/me/trusted-devices` revokes every trusted device of the
    caller, the current browser's included, behind the same step-up as a single revoke (D24).
14. **B14 — Workspace slug in the invitation preview.** The preview's `organization` gains `slug` (`null` for
    a personal workspace).

### P3

15. **B15 — Ads access per connection.** `POST /app/social/channel-connections/{provider}/start` (and reconnect)
    accept `with_ads: true`, which uses a separate Meta login configuration that adds `ads_read`; `DELETE
    …/channel-connections/{channel_connection_id}/ads` gives the permission back to Meta and clears it from the
    connection (D13, **pending**).
16. **B16 — Read the pending two-factor challenge.** The first sign-in step also sets an httpOnly, SameSite=Strict
    cookie scoped to the MFA routes; `GET /auth/mfa/challenge` reads it without consuming it and returns
    `{ methods, expires_at }`, or not-found when there is none (D14).
17. **B17 — Restore bulk-deleted contacts.** A bulk delete waits 10 seconds before it starts and returns its id;
    `POST /app/contacts/bulk-deletions/{…}/restore` inside that window cancels it so nothing is erased; after the
    window it is refused as a conflict (D12).
18. **B18 — New-follower trigger.** Deferred: Meta sends no follow event (D15, **pending**).
19. **B19 — Automation suggestions.** `GET /app/automations/suggestions?channel_account_id=` returns
    `{ data: [{ trigger_type, reason: "unused" }] }` — the trigger types with no live automation on that
    account (D25).

### Confirmations (answers only, no build)

- **Q1** — one `automation_problem` notification kind stays; stopped and error move together (D17).
- **Q2** — `limits.direct_messages.used` counts the billing period when billing-period counters are on, else the
  calendar month in UTC (D26).
- **Q3** — delaying `DELETE /contacts/{contact_id}` 7 seconds on the client for Undo is fine (D27).
- **Q4** — the backend's plan price is the source of truth; the seed keeps ₹6,799 / ₹64,788 and the frontend
  shows what the API returns (D16).
- **Test environment** — the backend's own CI already runs with a rate limit of 1000; the frontend E2E
  environment's value is set on the frontend side (D28).

## Why

The magnozy-fe launch UI ships stand-ins (`REPLACE_WITH_API`) or hidden controls for every item above; Instagram
connect cannot finish at all until B1 lands. Each item replaces a stand-in with a real backend answer so the
launch screens are honest.

## Affected screens, entities and routes

- Screens (magnozy-fe): Instagram connect callback, invite accept, onboarding goals, Audience tags, Broadcasts
  (duplicate, report), Settings › Billing (retry payment), Settings › Connected accounts (replies, ads), automation
  list and builder pickers, Inbox (unread, nav badge), Settings › Security (trusted devices), two-factor sign-in,
  Audience bulk delete Undo, new-automation templates.
- Entities: user (goal), membership invitation (preview), contact tag, broadcast, broadcast recipient,
  subscription / invoice, Instagram account settings, conversation, automation (counts), contact bulk action,
  channel connection (ads permission), trusted device, MFA challenge.
- Routes: `PATCH /users/me`; `POST /tenancy/membership-invitations/{membership_invitation_id}/preview`;
  `POST /app/contact-tags`; `GET /app/contact-tags`; `POST /app/broadcasts/{broadcast_id}/duplicate`;
  `GET /app/broadcasts/{broadcast_id}/recipients`; `POST /billing/subscriptions/{subscription_id}/retry-payment`;
  `PATCH /app/social/instagram/accounts/{channel_account_id}/settings`; `GET /app/automations`;
  `GET /app/automations/suggestions`; `POST /app/social/instagram/conversations/{instagram_conversation_id}/unread`;
  `GET /app/social/instagram/conversations/counts`; `DELETE /auth/me/trusted-devices`; `GET /auth/mfa/challenge`;
  `POST /app/social/channel-connections/{provider}/start`; `DELETE
  /app/social/channel-connections/{channel_connection_id}/ads`; `POST /app/contacts/bulk-deletions`; `POST
  /app/contacts/bulk-deletions/{contact_bulk_deletion_id}/restore`.

## Rules

- Every route keeps today's access model: the same permission family as its neighbours (tags and contacts as the
  contact routes, broadcasts as the broadcast routes (the automation permissions), billing as `subscription:manage` for writes), team-only where
  its neighbours are, and the active organization from the signed token.
- New writes that create something (tag, broadcast copy, retry payment) take `X-Idempotency-Key` like their
  neighbours; the retry forwards it to Stripe.
- Responses only gain fields; every new query or body field is optional except where a route is new.
- Every new user-facing message is a translation key (`en` first).
- Nothing new erases data that cannot be got back except after the bulk-delete grace window ends.
- Quiet hours and hand-over never drop a message: a held message waits, it is not skipped.

## Acceptance criteria

- [ ] B1 — the Meta login URL and the code exchange both use `<FRONTEND_URL>/callback/meta`; `META_REDIRECT_URI`
      is gone from `.env.example` and the env schema.
- [ ] B2 — the invitation email's link is `<FRONTEND_URL>/invite/<invitation_public_id>?token=<token>`.
- [ ] B3 — `PATCH /users/me` accepts each of `comments`, `email`, `sell`, `support`, `null`, rejects
      `capture_leads`; stored old values are mapped.
- [ ] B4 — creating a tag returns it with `contact_count` 0 and it is in the tag list at once; a second tag whose
      name differs only in case is refused on `name`; an unknown colour is refused.
- [ ] B5 — duplicating a sent broadcast returns a draft with no schedule, zero numbers and the same account,
      audience, messages and `skip_in_automation`; the name ends " (copy)" unless one is given.
- [ ] B6 — the recipients list returns one row per recipient with the listed fields, filters by each status
      value, pages with `after`, orders newest `sent_at` first and `waiting` last.
- [ ] B7 — retrying a past-due subscription with a working card returns `paid`; a declined card returns
      `failed` with `failure_message`; a card needing 3-D Secure returns `requires_action` with
      `next_action_url`; an active subscription is refused.
- [ ] B8 — both switches save and read back with their defaults; with hand-over off a team reply leaves the
      automation running; with quiet hours on, an opening message due at 23:00 organization time goes out at
      08:00.
- [ ] B9 — automation rows carry `followers_count` and `messages_count` that grow with a follow flip and a sent DM.
- [ ] B11 — marking a conversation unread makes it unread in the list and in the counts.
- [ ] B12 — counts with `channel_account_id` count only that account.
- [ ] B13 — revoke-all leaves the caller with no trusted device and needs the step-up.
- [ ] B14 — the invitation preview carries `organization.slug`.
- [ ] B15 — start with `with_ads: true` builds the login URL with the ads configuration; deleting ads access
      removes `ads_read` from the connection and `has_ads_access` turns false.
- [ ] B16 — after the first sign-in step, `GET /auth/mfa/challenge` returns the methods and `expires_at`, and the
      challenge still completes afterwards; with no cookie it answers not found.
- [ ] B17 — a restore within 10 seconds leaves every contact in place; a restore after the bulk delete started
      is refused as a conflict.
- [ ] B19 — suggestions list exactly the trigger types with no live automation on the account.

## Out of scope

- B18 `new_follower` trigger (D15, pending) — revisit if Meta adds a follow event.
- B10 media picker changes (D22) — already served.
- Splitting the `automation_problem` notification kind (D17); changing the Studio price (D16).
- Registering the redirect URI or the ads login configuration in the Meta app, and changing hosted environment
  values — owner actions after the build.
- magnozy-fe changes — the frontend swaps its stand-ins using `plans/frontend-route-map.md`.
