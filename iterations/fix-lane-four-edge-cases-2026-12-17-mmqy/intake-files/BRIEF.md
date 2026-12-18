# Brief — Lane 4 of the edge-case bug run: the server side of eight small bugs

Source: the "Magnozy Edge-Case Bugs" page, an edge-case test run against the test copy on 16 Dec 2026 (55 bugs). Lane 4 holds ten bugs that depend on no other bug: #9, #15, #16, #20, #24, #25, #26, #27, #44 and #46. This brief is the server side: #9, #20, #24, #25, #26, #27, #44 and #46. #16 is a website bug and #15 needs only its website-side fix; both are the sibling magnozy-fe iteration of the same name. Bugs #3, #4 and #18 were dropped by the owner as not bugs.

## What changes

1. **The Owner role moves only by transfer (#9).** Changing a member's roles refuses the team's Owner role with a 400 on `role_ids`, the same check an invite already makes. The owner's own membership keeps its Owner role as today.
2. **A repeated save of a team notification rule succeeds (#20).** Saving the same notification rule several times at the same moment answers OK every time; none fails with 422 "One of the values is not allowed". The stored rule is the same as before.
3. **"My teams" ignores another list's page marker (#24).** A next-page marker minted by any other list is ignored by the "my teams" list, which then starts at page 1, like the other lists do. Its own markers keep working.
4. **Webhook address: allow list first, then DNS, each with its own message (#25).** Where an allow list is configured, an address whose host is not on it is refused with "This address is not on the webhook allow list", before any DNS lookup. An address that points to localhost or a private network keeps its own message.
5. **"Add a card" on a team that never paid (#26).** Asking to set up a card on a team with no billing account answers a clear 422 — "Choose a plan first: a card can be added once the team has a billing account" — with its own reason code `billing_account_missing`, instead of "This subscription is in a terminal state".
6. **A broken short link and a missing contact tag read as plain sentences (#27).** Their 404 says "Tracked link not found" and "Contact tag not found" (and the Spanish ones), never "resources.Tracked link not found". A test keeps every not-found resource name translated in every locale.
7. **Broadcast errors say "broadcast" (#44).** A broadcast whose message is empty or too long answers "This broadcast cannot be saved — fix the problems listed."; the field errors stay as they are.
8. **An email with two dots in a row is not saved (#46).** An email answer such as "a..b@example.com", or one whose name part starts or ends with a dot, is refused like "abc@" (the email question asks again). The comment report keeps the email as it was saved (trimmed, lower case), not the raw answer.

## Why

Each was seen on the test copy. #9 gives a team two Owners and leaves admins unable to manage that member. #20 and #26 answer wrong or scary errors for good requests. #24 silently drops a team from a list. #25 tells admins something untrue and looks names up on the internet before the cheaper local check. #27 and #44 show program text or the wrong word. #46 saves an email no mail can reach.

## Affected screens, entities and routes

- Screens: none in this repository (the website's side is its own iteration).
- Entities: membership, organization notification policy, organization (the chooser list), webhook, subscription / billing (card setup), tracked link, contact tag, broadcast, contact (email), automation run / comment log.
- Routes: no route is added, removed or renamed, and no success status changes. Behaviour changes on: `PATCH /api/v1/tenancy/organization/memberships/:membership_id` (role change), `POST /api/v1/tenancy/organization/notification-policies` (the upsert), `GET /api/v1/tenancy/organizations` (my teams), `POST /api/v1/notify/webhooks` and the webhook update and test routes, `POST /api/v1/billing/payment-methods/setup`, `GET /l/:tracked_link_code`, the contact-tag routes' 404, `POST /api/v1/app/broadcasts` and the broadcast update route, and the automation email step (no route).

## Rules

- Errors keep the standard shape: snake_case `errors[].field`, `error.reason` where one is set, messages through i18next keys (English first, then Spanish).
- Reuse before create: the invite's Owner-role check, the shared `databaseUpdatedAtTimestamp` helper, the shared list-cursor fingerprint, the existing allow-list and DNS checks, the existing content-check helper, the existing email normaliser. No second helper beside an existing one.
- No table, column, constraint or migration changes. The contacts email check constraint stays as it is; the stricter shape is checked in the application.
- Row-level security, the database-context rules and the idempotency contract stay as they are.
- Any text field added or changed uses the shared string helpers (`storableString` / `trimmedString`), never a bare `z.string()`.

## Acceptance criteria

- [ ] Changing a member's roles to include the Owner role answers 400 on `role_ids`; the team still has one Owner; the owner's own role update keeps working (#9).
- [ ] Four saves of the same notification rule at the same moment all answer 200, and one rule is stored (#20).
- [ ] The "my teams" list given another list's next-page marker returns its first page, with no team missing; its own markers still page correctly (#24).
- [ ] With an allow list configured, a public address not on it is refused with the "not on the allow list" message and no DNS lookup is made; a private address keeps "must not point to localhost or private networks" (#25).
- [ ] Card setup on a team with no billing account answers 422 with reason `billing_account_missing` and the "choose a plan first" message (#26).
- [ ] `GET /l/<unknown code>` answers 404 "Tracked link not found"; a missing contact tag answers "Contact tag not found"; a test fails when a not-found resource name has no translation in a locale (#27).
- [ ] A broadcast saved with an empty or too-long message answers 400 "This broadcast cannot be saved — fix the problems listed." with the same field errors (#44).
- [ ] "a..b@example.com", ".a@example.com" and "a.@example.com" are refused as an email answer; " A.B+Tag@Example.COM " is saved as "a.b+tag@example.com", and the comment report shows the saved form (#46).

## Out of scope

- Every other bug of the run: Lanes 1, 2, 3, 5 and 6, each its own iteration.
- The website: #16 and the website side of #15 are the sibling magnozy-fe iteration `fix-lane-four-edge-cases-2026-12-17-mmqy`. #15 needs no server change: the automation detail already names who last changed it.
- Bugs #3, #4 and #18, dropped by the owner.
