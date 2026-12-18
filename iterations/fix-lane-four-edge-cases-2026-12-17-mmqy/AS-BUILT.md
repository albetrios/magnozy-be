# fix-lane-four-edge-cases-2026-12-17-mmqy — as built

Baseline: none · KICKOFF.md approved 2026-12-17

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Membership: the Owner role refused on a role change (MBC1–MBC2) | `assertNotOwnerRole({ organization, roleIds, messageKey })` in `membership.service.ts`; the invite passes `errors:validation.inviteOwnerRole`, the update calls it after `assertOwnerKeepsMainRole` for a member who is not the owner with the new `errors:validation.ownerRoleByRoleChange` (en, es). Unit: "update — the Owner role (bug #9)" (main role / extra role → 400, a non-owner role still works). Integration: 400 on `role_ids`, one Owner holder remains, the owner's own update works | none | — | D6 | `4cf0d42` | 2026-12-18 · owner (D4) · standing go; review agents at Close |
| R2 | Notification policy: `updated_at` never before `created_at` (NPC1–NPC2) | The three writes (upsert, update, soft delete) use `databaseUpdatedAtTimestamp(organization_notification_policies.created_at)`. New `organization-notification-policy.repository.db.unit.test.ts`: a transaction opened before the row's insert commits runs create, update and delete | NPC2 named four concurrent saves over HTTP; the test forces the race in one deterministic database test instead | Concurrent HTTP saves reproduce the race only sometimes; the forced race fails on today's code every time (`23514 chk_org_notif_updated`) and passes on the fix | D7 | `d57f7e9` | 2026-12-18 · owner (D4) · standing go; review agents at Close |
| R3 | "My teams": the page marker tied to its list (OGC1–OGC2) | `findAllForUser` computes `computeListFilterFingerprint({ q, sort, order, filters: { list: 'my_organizations' } })`, uses a parsed marker only when its `filter_fingerprint` matches, and ends with `finishKeysetPage({ rows, args: { limit, filterFingerprint } })`. Integration (`tenancy.integration.test.ts`): a foreign marker and a marker with no fingerprint both return all 3 teams; its own markers page through them | The route is `GET /api/v1/users/me/organizations`, not `/tenancy/organizations` as the plan first named it (corrected in routes-final §3.7 and route-changes.md) | A naming slip in the plan; the code and test target the real route | D8 | `3c24145` | 2026-12-18 · owner (D4) · standing go; review agents at Close |
| R4 | Webhook URL checks: allow list before DNS, its own message (WHC1–WHC2) | `assertWebhookUrlSafe({ url, assertHostAllowed? })` in `webhook-url.util.ts`: parse → scheme, user info, port → blocked host → private literal → `assertHostAllowed` → DNS → private resolved address. `resolveAndPinWebhookUrl` passes `assertWebhookHostAllowed`, which throws `errors:webhookUrlNotOnAllowlist` (en, es). Unit: an off-list host is refused with no lookup; `localhost`, `10.0.0.5`, `[::1]` over https keep their message. `docs/reference/runtime/workers-and-events.md` sentence updated | The allow list runs after the private-literal check, not first; `validateWebhookUrl` takes one options object | A private literal keeps its own message even off the list (WH1's second half); the options object is the be-object-params rule (`object-params.global.test.ts` failed on two positional params) | D9 | `5e368dd`, `380394b` | 2026-12-18 · owner (D4) · standing go; review agents at Close |
| R5 | Card setup: 422 `billing_account_missing` (BLC1–BLC2) | `createPaymentMethodSetup` throws `UnprocessableEntityError('errors:billingAccountMissing').withReason('billing_account_missing')` (en, es), TSDoc `@remarks`. The route description names the 422; `pnpm docs:all` regenerated. Unit (`subscription.service.account-reads.unit.test.ts`) + integration (`subscription-payment-method.integration.test.ts`) | none | — | D10 | `b68b540` | 2026-12-18 · owner (D4) · standing go; review agents at Close |
| R6 | Not-found names: two translations + the guard test (TRC1–TRC2) | "Tracked link" and "Contact tag" in `errors.resources` (en, es). Guard: `findUntranslatedNotFoundResources()` in `src/scripts/validators/locale/locale-key-usage.util.ts`, tested in `locale-hardcoded-fallbacks.policy.unit.test.ts` (fails without the names). `error-handler.middleware.ts` `translateDetail` now treats both the full key and the key without its namespace as untranslated (`isTranslated`). Integration: tracked-link en/es detail, contact-tag detail | Built, not planned: the error-handler fallback fix | i18next answers a missing key without its namespace, so the old check missed it and the 404 read "resources.X not found"; now an unlisted noun shows as given. A unit test of the fallback fails on today's code | D11 | `c506bed` | 2026-12-18 · owner (D4) · standing go; review agents at Close |
| R7 | Broadcast: its own content message (BCC1–BCC2) | `assertNoContentProblems({ problems, messageKey = 'errors:automationContentInvalid' })`; `broadcast.validator.ts` passes `errors:broadcastContentInvalid` (en, es). Unit: broadcast create with empty text and update with 5000 characters → the broadcast message, field `body.messages.0.text`; the automation test pins its own message | The helper takes one options object | be-object-params rule | D12 | `928bd32` | 2026-12-18 · owner (D4) · standing go; review agents at Close |
| R8 | Contact email shape + the email step's report (CEC1–CEC3) | `normalizeContactEmail` refuses two dots in a row anywhere and a dot at either end of the name part; the constant and `chk_contacts_email` unchanged. `saveQuestionAnswer` in `automation-run.service.ts` returns the value the contact saved, so the comment report records `jordan.lee+shop@example.com` for " Jordan.Lee+Shop@Example.COM ". Unit: 4 stray-dot cases + the trim/lower case; the run-service end-to-end test answers `a..b@example.com` (asked again) then the mixed-case email and reads the report | The phone answer's report also keeps the saved (separator-free) form — CE2 named the email only; after the verifier's review a dot right after the `@` (`a@.example.com`) is refused too | The email and the phone go through the same return; one rule for both keeps the report equal to the contact | D13 | `74ab5df` | 2026-12-18 · owner (D4) · standing go; review agents at Close |
| R9 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R8 | Acceptance AC1–AC8 `met` with evidence. Reviews: RLS — no findings; idempotency — no findings, 1 nit (the 422 wording for a team whose plan ended) fixed; production hardening — 1 minor (no test that a listed host resolving to a private or metadata address is still refused) + 1 nit (the workers-and-events line) fixed; verifier — PASS on AC1–AC8, 3 minors fixed (a dot right after `@`; the phone report value pinned; the PATCH description and the membership overview name the 400) + 1 nit fixed (`billing_account_missing` in the response-codes reason list). AC2 gained a route test of four saves at once. SonarQube: 0 issues / 0 hotspots. Frontend route map generated (286 routes) | Not taken: the verifier's nit that the not-found guard misses a noun passed as a constant (`MEMBERSHIP_INVITATION_RESOURCE`, translated today) — a follow-up | A nit with nothing broken today | D14 | `29d38f5`, the close commit | 2026-12-18 · owner (D4) · standing go |

## Test runs

| Run | What | Result |
| --- | --- | --- |
| R1 | membership folder (unit + integration) | 366 passed |
| R2 | notification-policy folder; the new race test on today's code | 72 passed; red on today's code (`23514`) |
| R3 | tenancy integration + related suites; the new test on today's code | 303 passed; red on today's code |
| R4 | webhook, SSRF security and object-params suites | 460 passed |
| R5 | subscription folder | 445 passed |
| R6 | locale policy, error handler, tracked-link, contact-tag; the guard and the fallback test on today's code | 424 passed; both red on today's code |
| R7 | broadcast + automation folders | 660 passed |
| R8 | contact + automation-run folders; the 5 new tests on today's code | 948 passed; 5 red on today's code |
| Close | `pnpm test:global` | 40 files, 177 passed |
| Close | `pnpm test:rls-role --project e2e --project integration` over the touched folders (membership, tenancy integration, organization, webhook, subscription, broadcast, contact, automation-run, tracked-link) | 42 files, 635 passed |
| Review fixes | the notification-policy route file + the webhook fetch unit file; the same notification-policy folder as the application role | 46 passed; 26 passed |
| Review fixes | the stray-dot cases (+ `a@.example.com`) and the new phone-report test; the phone test on the pre-lane service | 7 passed; red on the pre-lane code (`+44 20 7946 0958` kept raw) |
| After the `main` merge (`33e7888`, Lane 1 #63 + #65) | error handler, i18n middleware, validators, automation, contact, tracked-link, broadcast folders; `pnpm test:global`; `pnpm typecheck` | 117 files, 1,922 passed; 40 files, 177 passed; clean |
| Close gates | `pnpm validate`, `pnpm tsdoc:check`, `pnpm validate:domain`, `pnpm routes:catalog:check`, `pnpm docs:check` | all green |
| Test report | `pnpm iteration:test-report` — selection **all** (locales on the escalation list); the full suite is PR CI's ([D16](plans/decisions.md)) | written |

## Revisions to upcoming rows

none

## Summary

- Planned, not built (deferred — user OK): —
- Built, not planned: the error-handler fallback fix (R6); the phone report keeps its saved form (R8).
- Follow-ups for the next iteration: other lists (notifications, webhooks, membership invitations, audit) still accept a page marker without checking its fingerprint — the same kind of bug as #24; the not-found guard should also resolve a noun passed as a constant; a test of card setup on a team whose subscription ended (no `CANCELED` option in the test factory today); a magnozy-be change that clears `updated_by_user_id` on system writes would let the website tell a system update from the person's own save (website D19).

## Standing deviations

The complete list of where the code differs from the brief — Baseline none, so these are this iteration's own.

none
