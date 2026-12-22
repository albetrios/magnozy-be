# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-nine-edge-cases-2026-12-21-xshh

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-idempotency-guard`, `be-i18n-message-guard`, `be-workers-events`, `be-route-schema-doc-guard`, the naming rules). This plan owns the contract with magnozy-fe's sibling iteration (C1–C5, [D6](decisions.md)).

**Route review final** — every sub-domain confirmed 2026-12-21 ([D21–D24](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Contact (search and tag names) | `src/domains/app/sub-domains/contact/` (nested `contact-tag/`) | 5 | none | final (rev 1) |
| 2 | Broadcast segment (the `automation` condition) | `src/domains/app/sub-domains/broadcast/broadcast-segment/` | 5 (+ the contacts list's `conditions`, § 1) | § 1 (the shared helper) | final (rev 1) |
| 3 | Instagram conversation (release, search, changes poll) | `src/domains/app/sub-domains/instagram-conversation/` | 2 (+ the release, called by § 4) | § 1 (the shared helper) | final (rev 1) |
| 4 | Membership (the ending's leave step) | `src/domains/tenancy/sub-domains/membership/` | 6 + the invitation expiry | § 3 | final (rev 1) |

Domain total: 0 routes added, 0 removed, 0 renamed; 18 routes change what they answer or do. Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape (`reason` is the stable field), the idempotency contract, row-level security and the database-context rules stay as they are. Contract: C1 § 2 · C2 § 1 and § 3 · C3 § 3 · C4 § 1 · C5 § 3 and § 4.

Connections: § 1 adds the shared `dropLeadingAt` that § 2 and § 3 use; § 4 calls § 3's release through its leave-step port, wired in the two composition roots.

## 1. Contact (search and tag names)

Folder: `src/domains/app/sub-domains/contact/` (nested `contact-tag/`) · Status: **final (rev 1, confirmed 2026-12-21)** ([D21](decisions.md))

### 1.1 Decisions

- **CS1 (C2, #57)** — the contacts list's `q` drops one leading `@` after its length check (3–200 characters of the typed text) ([D15](decisions.md)). Today: `@ana_shop` is searched as typed and finds nobody.
- **CS2** — one `dropLeadingAt` in the shared validation utilities; the `username` filter uses it (dropped first, then 1–30, as today), and so does every other hand-written leading-`@` strip in `src/` ([D16](decisions.md)).
- **CT1 (C4, #56)** — a tag name collapses every run of white space to one space, after a comma becomes a space and before the trim and the 1–50 check, in the tag-name schema, `normalizeContactTag` and `contactTagKey` ([D12](decisions.md)). Today: `sale  2026` is saved beside `sale 2026` as another tag.
- **CT2** — no data migration ([D13](decisions.md)); the tag filter and the `tags` condition values stay as typed ([D14](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed. `app.contacts.tags` and `app.contact_tags.name` keep their checks; new names are written single-spaced.

### 1.4 Permissions

None changed.

### 1.5 Common to every route

Team organizations only, as today. A tag name everywhere the team types one goes through the one schema; everywhere the server writes one (the run's tag step) through `normalizeContactTag`.

### 1.6 Objects returned

No shape change. A tag name in any answer is the single-spaced form for anything written after the fix; a legacy look-alike is answered as saved.

### 1.7 Routes

- `GET /api/v1/app/contacts` — CS1 on `q` (description: "a leading @ is dropped").
- `PATCH /api/v1/app/contacts/{contact_id}` — CT1 on `add_tags` / `remove_tags`; removing `sale 2026` also removes a legacy `sale  2026`; adding it to a contact holding the legacy one leaves one chip.
- `POST /api/v1/app/contacts/bulk-actions` — CT1 on `tag`.
- `POST /api/v1/app/contact-tags` (nested `contact-tag`) — CT1 on `name`; a name that collapses to an existing one answers 409 `contact_tag_name_taken`, as any taken name does.
- `PATCH /api/v1/app/contact-tags/{contact_tag_id}` (nested `contact-tag`) — CT1 on `name`.

### 1.8 Request details

- `q`: 3–200 characters as typed, then one leading `@` dropped.
- A tag name: at most 200 raw characters (unchanged), a comma becomes a space, every run of white space becomes one space, the ends are trimmed, then 1–50 characters with case kept.

### 1.9 Errors

None new. `q` shorter than 3 characters as typed answers 400 as today; a tag name that is empty after the collapse answers 400 at the field as today.

### 1.10 Rules worth knowing

Only ONE leading `@` is dropped; an `@` inside the text (an email) is searched as typed. The route descriptions of the four tag-name routes say "a run of spaces becomes one".

### 1.11 Code changes

- **CSC1** — `dropLeadingAt` in `src/shared/utils/validation/validation.util.ts` (with its unit test); `contactSearchSchema` in `contact.dto.ts` gains `.overwrite(dropLeadingAt)` after `.min().max()`; `usernameFilterSchema` and the seven other strips use it (CS1, CS2 — R1).
- **CTC1** — `contactTagNameSchema` (`contact.dto.ts`), `normalizeContactTag` and `contactTagKey` (`contact.validator.ts`) collapse white space; the four tag-name route descriptions; validator, DTO and integration tests (CT1 — R2).

### 1.12 Nested sub-domains

`contact-tag`: its two name routes (§ 1.7) take the contact's tag-name schema, so CT1 reaches them with no code of their own; their route descriptions and integration tests change (CTC1).

**Confirmed** — rev 1, 2026-12-21 ([D21](decisions.md)).

## 2. Broadcast segment (the `automation` condition)

Folder: `src/domains/app/sub-domains/broadcast/broadcast-segment/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D22](decisions.md))

### 2.1 Decisions

- **SA1 (C1, #52)** — the `automation` condition takes an optional `days` (1–365, the conditions' `daysSchema`); `ran` + `days` = a run of that automation (any of the account's without `automation_id`) started within `days`; `ran` alone = every stored run, as today ([D9](decisions.md)). Today: no `days`; `ran` always reads every stored run.
- **SA2 (C1, #52)** — a new state `gave_details` in `SEGMENT_AUTOMATION_STATES`: she gave an email or phone through a run of that automation (or any) — an `automation_run_events` row `email_received` / `phone_received` of that run, created within `days` when given ([D9](decisions.md), [D11](decisions.md)). Today: no such state; the website sent "had an email or phone" instead.
- **SA3** — `days` with any other state answers 400 at `days`, `errors:validation.segmentAutomationDays` ([D10](decisions.md)).
- **SA4** — saved rules without `days` keep their meaning; nothing is rewritten ([D9](decisions.md)).

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed. Reads: `app.automation_runs` (`started_at`, the automation, the contact), `app.automation_run_events` (`event_type`, `created_at`, keyed to the run by organization, run id and run start), through the existing run-events index.

### 2.4 Permissions

None changed: `contact:read` on the reads and the count, `contact:update` on segment writes, `automation:create` / `automation:update` on broadcast writes, as today.

### 2.5 Common to every route

One condition tree for every route that takes one: the contacts list's `conditions` (§ 1), segments, the audience count and broadcasts. The shared `CONDITIONS_DESCRIPTION` names `days` and `gave_details`, so every one of those route descriptions says it at once; the OpenAPI document is regenerated.

### 2.6 Objects returned

A segment or broadcast answers its `conditions` as saved, `days` and `gave_details` included. Counts and lists apply the new rule.

### 2.7 Routes

- `POST /api/v1/app/segments`, `PATCH /api/v1/app/segments/{segment_id}` — SA1–SA3 on `conditions`.
- `POST /api/v1/app/segments/audience-count` — SA1–SA3.
- `POST /api/v1/app/broadcasts`, `PATCH /api/v1/app/broadcasts/{broadcast_id}` — SA1–SA3 on `conditions`.
- (`GET /api/v1/app/contacts` `conditions` — the same rule, listed in § 1.)

### 2.8 Request details

`{ "field": "automation", "state": "ran" | "gave_details" | <the six>, "automation_id"?: "aut_…", "days"?: 1–365, "message_number"?: 1–20 (with got_message only) }`.

### 2.9 Errors

- 400 at `days` — `errors:validation.segmentAutomationDays` (en: "Send days only with ran or gave_details"; es too), when `days` comes with another state.
- 400 at `days` outside 1–365 (the existing range message).
- An automation id of another account: 400, as today.

### 2.10 Rules worth knowing

`gave_details` counts only what she gave through an automation's question (the run's events), not an email or phone saved another way; `days` bounds when she gave it, not when the run started. Runs and their events are kept about 90 days after a run ends, so "every stored run" means what is still kept.

### 2.11 Code changes

- **SAC1** — `broadcast-segment-condition.dto.ts`: `days: daysSchema.optional()` and the SA3 refine on the `automation` condition; `broadcast-segment-condition.constants.ts`: `gave_details` in `SEGMENT_AUTOMATION_STATES` and the `CONDITIONS_DESCRIPTION` text; the new error key in `src/shared/locales/en|es/errors.json` (R3).
- **SAC2** — `broadcast-segment-condition.repository.ts` `automationCondition`: the run read takes a `since` (`ran` + `days`), and `gave_details` reads the run's email / phone events (within `days` when given); DTO unit and repository database tests; `pnpm docs:all` for the OpenAPI document (R3).

### 2.12 Nested sub-domains

None.

**Confirmed** — rev 1, 2026-12-21 ([D22](decisions.md)).

## 3. Instagram conversation (release, search, changes poll)

Folder: `src/domains/app/sub-domains/instagram-conversation/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D23](decisions.md))

### 3.1 Decisions

- **IC1 (C5, #58)** — a new service step `releaseEndedMembership({ scope, organizationId, membershipId })`, called through the membership's leave-step port (§ 4) inside the ending's transaction: every conversation that membership holds is released (`taken_by`, `taken_by_membership_id`, `taken_at` → null; its change time moved), and each released conversation's held automation messages are woken after the commit ([D17](decisions.md)). Today: nothing releases them; they stay taken by a person who is gone.
- **IC2 (C2, #65)** — the conversations list's `q` drops one leading `@` after its length check (2–64 characters of the typed text) ([D15](decisions.md)). Today: `@ana` finds nobody.
- **IC3 (C3, #64)** — a `since` later than the server's now answers `is_full_reload_needed: true`, no items and `next_since` at the server's now minus the settle window ([D20](decisions.md)). Today: it is handed back as given and the poll stays empty until the server's clock passes it.
- **IC4** — `take` is unchanged; no data migration ([D18](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed. `app.instagram_conversations`: the release writes the three holder columns and the change time; the existing index on the holder membership serves it.

### 3.4 Permissions

None changed: `contact:read` on the list and the changes poll. The release has no route; it runs in the ending's unit of work under the ending organization's scope.

### 3.5 Common to every route

Team organizations only, as today.

### 3.6 Objects returned

No shape change. A released conversation answers `taken_by: null`, `taken_by_member_id: null`, is listed under `assignee=none` and counted as unassigned, and comes back on the next changes poll.

### 3.7 Routes

- `GET /api/v1/app/social/instagram/conversations` — IC2 (description: "a leading @ is dropped").
- `GET /api/v1/app/social/instagram/conversations/changes` — IC3 (description: "a since later than the server's time answers is_full_reload_needed true too").
- The release (IC1) has no route: `DELETE /api/v1/tenancy/organization/memberships/{membership_id}` and the other endings (§ 4) reach it.

### 3.8 Request details

`q`: 2–64 characters as typed, then one leading `@` dropped. `since`: unchanged format (the last `meta.next_since`, or an ISO 8601 time).

### 3.9 Errors

None new. `q=@` answers 400 (shorter than 2 as typed), as today; a `since` that is neither a cursor nor a time answers 400 `invalid_field`, as today.

### 3.10 Rules worth knowing

The release wakes nothing when the ending rolls back (the wake is an after-commit task). Conversations taken by the Instagram app (someone answered there), or by another member, are not touched. A small device clock skew costs one extra reload: the website then polls with the server's cursor.

### 3.11 Code changes

- **ICC1** — `instagram-conversation.repository.ts` (or the upkeep repository beside `releaseIdle`): `releaseHeldByMembership({ organizationId, membershipId })`, one UPDATE … RETURNING the released keys in the `releaseIdle` shape; `instagram-conversation.service.ts`: `releaseEndedMembership` in `withAppDatabaseContext({ scope })` (the same organization joins the outer unit) and `wakeHeldMessagesAfterCommit` widened to the four keys it reads; the schema comment and the overview (IC1 — R4).
- **ICC2** — `instagram-conversation.dto.ts`: `q` gains `.overwrite(dropLeadingAt)` after `.min().max()`; the list route's description; the validator unit test and an integration case (IC2 — R5).
- **ICC3** — `instagram-conversation.service.ts` `listChanges`: the "too old" branch also takes a `since` after the server's now; the changes route's description; a service unit test (IC3 — R6).

### 3.12 Nested sub-domains

None.

**Confirmed** — rev 1, 2026-12-21 ([D23](decisions.md)).

## 4. Membership (the ending's leave step)

Folder: `src/domains/tenancy/sub-domains/membership/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D24](decisions.md))

### 4.1 Decisions

- **MS1 (C5, #58)** — the leave-step port (`MembershipLeavePort.releaseEndedMembership`) is wired in both composition roots to § 3's release, and carries the scope of the ending's unit (an organization scope for the ending organization) beside `organizationId` and `membershipId` ([D17](decisions.md)). Today: the port is called inside the ending's transaction, but only tests wire it, so in the API and the worker "only the membership ends".
- **MS2** — a suspended member's holds are deferred ([D19](decisions.md)).

### 4.2 Open questions

None.

### 4.3 Tables and relations

None changed. The ending writes `tenancy.memberships` (unchanged) and, through the port, `app.instagram_conversations` (§ 3.3).

### 4.4 Permissions

None changed: `membership:delete` on the removal and the invitation cancel, any signed-in member on leave, the invitee on decline, the person on `DELETE /users/me`, a super-admin on `DELETE /users/{user_id}`.

### 4.5 Common to every route

Every ending goes through the one leave step (`endMembershipInContext`): the soft delete, the departed member's API keys revoked, the port, then `membership.deleted`. An error in the port rolls the whole ending back, as the port's contract already says.

### 4.6 Objects returned

No change.

### 4.7 Routes

- `DELETE /api/v1/tenancy/organization/memberships/{membership_id}` — MS1.
- `DELETE /api/v1/tenancy/organization/memberships/{membership_id}/invitation` — MS1 (an invited membership holds nothing; the release changes no row).
- `POST /api/v1/tenancy/organization/leave` — MS1.
- `POST /api/v1/tenancy/membership-invitations/{membership_invitation_id}/decline` — MS1 (holds nothing).
- `DELETE /api/v1/users/me`, `DELETE /api/v1/users/{user_id}` — MS1 through the account deletion's departure step.
- The invitation expiry (background work) — MS1 (holds nothing).

### 4.8 Request details

None changed.

### 4.9 Errors

None new.

### 4.10 Rules worth knowing

Tenancy still imports no product domain: the port is late-wired, like the account deletion's departure step. The VERIFIED scope is minted where `membership.service.ts` is already on the VERIFIED allow-list.

### 4.11 Code changes

- **MSC1** — `membership.service.ts`: the port's signature takes `scope`; `endMembershipInContext` mints it from the ending organization; the port's TSDoc no longer says "today … only the membership ends" (R4).
- **MSC2** — `src/domains/domain-containers.plugin.ts` and `src/worker-containers.ts`: `membershipService.wireLeaveStep({ releaseEndedMembership: (input) => appDomain.instagramConversationService.releaseEndedMembership(input) })`; the composition-root boot test asserts the wiring; the membership unit tests expect the scope; an integration case — a member who holds a conversation is removed, the conversation is unassigned and its held messages are woken (R4).

### 4.12 Nested sub-domains

`membership-invitation`: its expiry worker and decline route reach MS1 through the same leave step; no code of its own changes.

**Confirmed** — rev 1, 2026-12-21 ([D24](decisions.md)).
