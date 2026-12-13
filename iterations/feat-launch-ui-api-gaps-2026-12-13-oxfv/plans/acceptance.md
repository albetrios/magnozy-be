# Acceptance — feat-launch-ui-api-gaps-2026-12-13-oxfv

One row per `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| A-1 — B1 — the Meta login URL and the code exchange both use `<FRONTEND_URL>/callback/meta`; `META_REDIRECT_URI` is gone from `.env.example` and the env schema. | `intake-files/BRIEF.md:139` |  |  |
| A-2 — B2 — the invitation email's link is `<FRONTEND_URL>/invite/<invitation_public_id>?token=<token>`. | `intake-files/BRIEF.md:141` |  |  |
| A-3 — B3 — `PATCH /users/me` accepts each of `comments`, `email`, `sell`, `support`, `null`, rejects `capture_leads`; stored old values are mapped. | `intake-files/BRIEF.md:142` |  |  |
| A-4 — B4 — creating a tag returns it with `contact_count` 0 and it is in the tag list at once; a second tag whose name differs only in case is refused on `name`; an unknown colour is refused. | `intake-files/BRIEF.md:144` |  |  |
| A-5 — B5 — duplicating a sent broadcast returns a draft with no schedule, zero numbers and the same account, audience, messages and `skip_in_automation`; the name ends " (copy)" unless one is given. | `intake-files/BRIEF.md:146` |  |  |
| A-6 — B6 — the recipients list returns one row per recipient with the listed fields, filters by each status value, pages with `after`, orders newest `sent_at` first and `waiting` last. | `intake-files/BRIEF.md:148` |  |  |
| A-7 — B7 — retrying a past-due subscription with a working card returns `paid`; a declined card returns `failed` with `failure_message`; a card needing 3-D Secure returns `requires_action` with `next_action_url`; an active subscription is refused. | `intake-files/BRIEF.md:150` |  |  |
| A-8 — B8 — both switches save and read back with their defaults; with hand-over off a team reply leaves the automation running; with quiet hours on, an opening message due at 23:00 organization time goes out at 08:00. | `intake-files/BRIEF.md:153` |  |  |
| A-9 — B9 — automation rows carry `followers_count` and `messages_count` that grow with a follow flip and a sent DM. | `intake-files/BRIEF.md:156` |  |  |
| A-10 — B11 — marking a conversation unread makes it unread in the list and in the counts. | `intake-files/BRIEF.md:157` |  |  |
| A-11 — B12 — counts with `channel_account_id` count only that account. | `intake-files/BRIEF.md:158` |  |  |
| A-12 — B13 — revoke-all leaves the caller with no trusted device and needs the step-up. | `intake-files/BRIEF.md:159` |  |  |
| A-13 — B14 — the invitation preview carries `organization.slug`. | `intake-files/BRIEF.md:160` |  |  |
| ~~A-14~~ — **out of scope ([D43](decisions.md))** — B15 — start with `with_ads: true` builds the login URL with the ads configuration; deleting ads access removes `ads_read` from the connection and `has_ads_access` turns false. | `intake-files/BRIEF.md:161` |  |  |
| A-15 — B16 — after the first sign-in step, `GET /auth/mfa/challenge` returns the methods and `expires_at`, and the challenge still completes afterwards; with no cookie it answers not found. | `intake-files/BRIEF.md:163` |  |  |
| A-16 — B17 — a restore within 10 seconds leaves every contact in place; a restore after the bulk delete started is refused as a conflict. | `intake-files/BRIEF.md:165` |  |  |
| A-17 — B19 — suggestions list exactly the trigger types with no live automation on the account. | `intake-files/BRIEF.md:167` |  |  |
