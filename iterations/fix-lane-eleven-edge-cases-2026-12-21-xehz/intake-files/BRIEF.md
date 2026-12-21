# Brief — Lane 11 of the Round 2 bug run (server side): a data export that names the role, an old invite link that says the membership ended, a sessions list without idle-dead devices, and a plan refusal that names the feature in words

Source: the "Magnozy QA · Round 2 · New Bugs on Latest Code (19 Dec 2026)" page (https://claude.ai/artifact/BjpmwxrdZz5uVqGpwaqVir), a test run against the latest code. This brief covers the server side of Lane 11: #33 (INS-4), #80 (ACCT-5), #83 (ACCT-8) and the server part of #39 (DMAUTO-5). The website side is magnozy-fe's sibling iteration of the same name, which builds #23 (TIM-2), #81 (ACCT-6) and the website part of #39. Every bug was checked against `main` (`52610bf`) before planning: all four server bugs are still present.

## What changes

1. **The data export names the role (#33).** In the "download my data" file, each team's `role` holds the person's role name in that team (`Owner`, `Admin`, `Editor`, `Viewer` or a custom role's name), not the membership status. The membership status moves to its own `status` field beside it.
2. **An old invite link after leaving says the membership ended (#80).** The public invite preview answers `revoked` when the membership the invitation made has ended (the person left or was removed), even though the invitation was accepted. `accepted` stays for a membership that is still there. The website already shows the `revoked` copy for that state.
3. **The sessions list shows only devices that are still signed in (#83).** "List my active sessions" leaves out a session that can no longer refresh: idle longer than the idle limit (`AUTH_SESSION_IDLE_TIMEOUT_SECONDS`, default 30 minutes) or past its absolute end (`expires_at`). The session's own refresh refusal (`idle_timeout`) is unchanged.
4. **The plan refusal names the feature in words (#39, server part).** The go-live / save problem `plan_lacks_feature` reads "Ask for their email needs a higher plan." (the feature's name as the builder shows it), never the raw key (`"email_ask" needs a higher plan.`). The `errors[]` item keeps its `field` and `reason`.

## Why

Each was seen on the latest code: the export calls every team role "active"; an old invite email says "You've already joined" and its button lands on "Page not found" after the person left; the Sessions list shows devices that the idle limit already signed out (up to 12 hours); and the go-live refusal shows a code word instead of the feature's name.

## Affected screens, entities and routes

- Screens: none on the server. The website reads the same answers.
- Entities: user data export (organizations), membership invitation (preview state), auth session (the list), automation (go-live problems).
- Routes: no route is added, removed or renamed. Changed answers: `POST /users/me/data-export` (the export file's `organizations[].role` and new `organizations[].status`), `POST /tenancy/membership-invitations/{membership_invitation_id}/preview` (state `revoked` for an ended membership), `GET /auth/me/sessions` (idle / expired sessions left out), `POST /app/automations/{automation_id}/go-live` and the live save (the `plan_lacks_feature` message text).

## Rules

- Reuse before create: the one invite preview function (a new migration replaces it), the session lifetime rule in `session-lifetime.ts` (the same idle and absolute limits the refresh applies), `serverNow()` for the clock, the existing role summary of the membership repository, the existing `errors:automationProblems.*` messages and i18next. Improve them in place, never a second one.
- New or changed messages through i18next keys (English first, then every other server locale).
- Row-level security, the idempotency contract and the database-context rules stay as they are.
- Never fix a website bug here.

## Acceptance criteria

- [ ] The export of a person who is Owner of one team and Viewer of another has `role: "Owner"` and `role: "Viewer"` for those teams, and `status: "active"` beside each (#33).
- [ ] The invite preview of an accepted invitation whose membership was left or removed answers state `revoked`; an accepted invitation whose membership is still there answers `accepted` (#80).
- [ ] `GET /auth/me/sessions` leaves out a session idle longer than the idle limit and a session past `expires_at`; a session used within the limit is listed (#83).
- [ ] Go-live of an automation with "Ask for their email" on a plan without it answers 409 with the `features.email_ask` problem, reason `plan_lacks_feature`, message "Ask for their email needs a higher plan." — no raw key in any feature's message (#39).

## Out of scope

- The website parts of Lane 11: #23, #81 and the website part of #39 — magnozy-fe's iteration.
- Revoking idle sessions in the cleanup worker (the list filter is enough for the bug; the refresh already refuses them).
- Every other bug of the run (other lanes).
