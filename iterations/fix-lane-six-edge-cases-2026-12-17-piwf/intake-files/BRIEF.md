# Brief — Lane 6 of the edge-case bug run: a concurrent invite lands, an API key lists each scope once, messages show slashes as typed, the keyword warning names the real winner, the follow ask stops, and a reversed date gets a clear 400

Source: the "Magnozy Edge-Case Bugs" page, an edge-case test run against the test copy on 16 Dec 2026 (55 bugs). Lane 6 holds six backend bugs that depend on no other lane: #10 (TEAM-5), #21 (TEAM-7), #32 (BUN-10), #45 (AUTO-3), #47 (AUTO-5) and #53 (AUTO-11). Bugs #3, #4 and #18 were dropped by the owner as not bugs.

## What changes

1. **Two invites of one new email at once (#10).** When two invites for the same brand-new email arrive at the same moment, in one team or in two, neither answers 500. Both land on the one user that is created: in two teams each team holds the invite; in one team the second invite gets the normal "already a member" answer.
2. **An API key lists each scope once (#21).** Creating an API key with the same scope listed twice answers the normal 400 validation error naming `scopes`, as the role and permission lists already do. Nothing is saved.
3. **Messages show values as written (#32).** A translated API message that carries a value, such as the allowed file types, shows it as written (`image/png`), not HTML-escaped (`image&#x2F;png`). Emails keep escaping their own values.
4. **The keyword warning names the automation that really answers (#45).** When two live automations share a keyword and one is set on a post, story, ad or Live while the other listens everywhere, the warning says the one set on a target answers there and the other answers everywhere else. Two automations set on two different single posts (or stories, or ads) never take the same comment, so they get no warning. Every other clash keeps today's warning.
5. **The follow ask stops (#47).** The "follow us first" message is sent at most four times in one run (the first ask plus three asks again), like the email and phone questions. After that, a tap on "I'm following" still checks, and a person who follows later still goes on, but no new ask is sent.
6. **A reversed date gets a clear 400 (#53).** Saving an automation, draft or live, whose end date is not after its start date (the active window, or the "posts between" window) answers 400 naming the end field (`active_ends_at` or `target_ends_at`) with "The end must come after the start.", instead of 422 "One of the values is not allowed." Nothing is saved.

## Why

Each of these was seen on the test copy. A 500 on a double invite loses an invite; a doubled scope clutters the key; an escaped slash reads like a bug; a warning that names the wrong winner sends the team to fix the wrong automation; an unlimited follow ask spams the customer and spends the month's messages; and a vague 422 with no field leaves the builder guessing which date is wrong.

## Affected screens, entities and routes

- Screens: none. The website keeps working as it is (checked read-only: it sends each scope once, does not show the keyword warnings, renders messages as plain text and checks the dates itself).
- Entities: user, membership (invite), organization API key, automation, automation run.
- Routes: no route is added, removed or renamed. Changed answers: `POST /api/v1/tenancy/organization/memberships` (the member invite, one email or many), `POST /api/v1/tenancy/organization/api-keys`, `POST /api/v1/app/automations`, `PATCH /api/v1/app/automations/:automation_id` and `POST /api/v1/app/automations/:automation_id/go-live` (the keyword warnings their live saves return), and every route whose error message carries a value.

## Rules

- The 400 uses the standard validation error shape: snake_case `errors[].field`, translated messages through i18next keys (English first, then Spanish).
- Reuse the helpers already there: the converge-on-unique-violation pattern of the email login, the "each once" refine of the role lists, the existing `window_order` message, the existing ask cap `AUTOMATION_RUN_ASK_MAX_COUNT`, and the engine's own matching order.
- The warning must agree with the engine: the order the engine uses to pick an automation is the order the warning names.
- Row-level security, the idempotency contract and the database-context rules stay as they are. No table, column or migration changes.

## Acceptance criteria

- [ ] Two invites of one new email into two teams at the same moment both answer 200, and both teams hold the invite for the same user (#10).
- [ ] Two invites of one new email into one team at the same moment answer no 500: one invite lands, the other gets the "already a member" answer (#10).
- [ ] Creating an API key with a scope listed twice answers 400 naming `scopes`, and no key is created; distinct scopes still work (#21).
- [ ] An error message that names allowed file types shows `image/png`, never `&#x2F;` (#32).
- [ ] Email templates still escape the values they put into HTML (#32).
- [ ] With A set on one post (went live first) and B on any post (went live last) sharing a keyword, the warning names A as the one that answers on its post and B as the one that answers everywhere else (#45).
- [ ] Two live automations on two different single posts with the same keyword get no keyword warning (#45).
- [ ] Two "any post" automations sharing a keyword keep today's warning (#45).
- [ ] After the first follow ask and three asks again, a further "not following" check sends no new ask; a later tap still checks, and following then lets the run go on (#47).
- [ ] Saving an automation (draft or live, create or update) whose active end is not after its start answers 400 naming `active_ends_at`; the same for `target_ends_at` in a "posts between" window; nothing is saved (#53).

## Out of scope

- Every other bug of the run: Lanes 1 to 5, each its own iteration (in particular #8 and #9 in the invite code, and #52 in the automation card checks).
- Frontend changes: none needed (see Affected screens).
- Bugs #3, #4 and #18, dropped by the owner.
