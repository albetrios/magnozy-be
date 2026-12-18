# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-idempotency-guard`, `be-i18n-message-guard`, `be-route-schema-doc-guard`, the naming rules). Allowed statuses only (`docs/reference/api/response-codes.md`): no 414.

**Route review final** — every sub-domain confirmed 2026-12-17 ([D20–D26](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | HTTP framework errors | `src/shared/utils/http/`, `src/shared/middlewares/core/` | behaviour of every route (router errors) | Lane 1's error handler | final (rev 2) |
| 2 | Automation | `src/domains/app/sub-domains/automation/` | 3 + keyword matching in the run worker | none | final (rev 2) |
| 3 | Instagram conversation message and saved reply | `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/`, `.../saved-reply/` | 3 | Lane 1's `isBlankText` | final (rev 1) |
| 4 | Contact and contact tag | `src/domains/app/sub-domains/contact/` | 5 | Lane 1's `isBlankText` | final (rev 1) |
| 5 | Auth MFA and email change | `src/domains/auth/`, `src/domains/user/` | 3 | none | final (rev 1) |
| 6 | Upload | `src/domains/upload/` | 1 | Lane 1's upload row lock | final (rev 1) |
| 7 | Tracked link | `src/domains/app/sub-domains/tracked-link/` | 1 | § 1 | final (rev 1) |

Domain total: 0 routes added, 0 removed, 16 named routes plus every route's router errors changing behaviour. Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape and the idempotency contract stay as they are.

## 1. HTTP framework errors

Folder: `src/shared/utils/http/` · Status: **final (rev 2, 2026-12-18 — the router's answers set their own headers, [D33](decisions.md); rev 1 confirmed 2026-12-17)** ([D20](decisions.md))

### 1.1 Decisions

- **FE1** — an error the router raises before a route runs (`FST_ERR_*` from Fastify's `frameworkErrors` path: too-long parameter, bad URL) goes through the app's own error handler: the standard problem body, a translated message and the request id. Today: Fastify's raw body (`{"statusCode":414,"code":"FST_ERR_MAX_PARAM_LENGTH",…}`) with no request id ([D7](decisions.md)).
- **FE2** — a too-long path parameter answers **404 `not_found`** (no id that long can exist); a malformed URL answers **400**. 414 is not an allowed status.

### 1.2 Open questions

None.

### 1.3 Tables and relations

None.

### 1.4 Permissions

None changed; the router error is answered before authentication, as today.

### 1.5 Common to every route

The standard error shape, `X-Request-Id` echoed.

### 1.6 Objects returned

No change to success bodies.

### 1.7 Routes

No route added; every route's router errors change as FE1–FE2.

### 1.8 Request details

None changed.

### 1.9 Errors

404 `not_found` for a too-long path parameter; 400 `invalid_request` for a malformed URL. No hook runs on these answers, so `replyWithFrameworkError` sets the request id, `Content-Language`, `X-Content-Type-Options: nosniff` and, for an `Origin` in `ALLOWED_ORIGINS`, the CORS headers itself; if building the answer throws, a fixed 500 `internal_error` ([D33](decisions.md)).

### 1.10 Rules worth knowing

Routes keep their own parameter checks; the router error is only the outer guard.

### 1.11 Background work

None.

### 1.12 Notes

`#28` (§ 7) relies on FE2 for codes past the router's limit.

## 2. Automation

Folder: `src/domains/app/sub-domains/automation/` · Status: **final (rev 2, 2026-12-17 — go-live lists the new problems in its 409, [D29](decisions.md); ❤ and ❤️ one keyword in every mode, [D35](decisions.md); rev 1 confirmed 2026-12-17)** ([D21](decisions.md))

### 2.1 Decisions

- **AU1** — go-live refuses a card whose button name is over 20 characters with 400 naming the button (`errors[].field` the step's button path), as a normal button is. Today: the card button skips the length check and Instagram drops the card later (#14).
- **AU2** — exact keyword matching strips only punctuation and spaces around words; emoji and other symbols are kept, and a keyword that cleaning leaves empty is compared as typed (trimmed) — never silently skipped (#49, [D8](decisions.md)).
- **AU3** — keyword and comment text are put in Unicode NFC before every match mode (contains, exact, similar) and in the keyword-test routes (#50, [D9](decisions.md)).
- **AU4** — the pause route's `keep` text says: waiting messages wait while paused and go once the automation is live again; people in the middle continue then. Text only (#48, [D15](decisions.md)).
- **AU5** — go-live refuses a public reply made only of invisible characters (`isBlankText`) and a card button that has a name and no link, each with 400 naming the step (#52, [D18](decisions.md), [D19](decisions.md)).

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed; stored keywords and steps are not rewritten.

### 2.4 Permissions

None changed (`automation:update` / `automation:read`).

### 2.5 Common to every route

The standard error shape.

### 2.6 Objects returned

No change.

### 2.7 Routes

| Method | Path | Change |
| --- | --- | --- |
| POST | `/api/v1/app/automations/:automation_id/go-live` | AU1, AU5: more content refused — `409 automation_not_ready` listing it (rev 2, D29); a live or paused save `400` |
| POST | `/api/v1/app/automations/:automation_id/pause` | AU4: description text |
| POST | `/api/v1/app/automations/:automation_id/keyword-test`, `/api/v1/app/automations/keyword-test` | AU2, AU3: match results |

### 2.8 Request details

None changed.

### 2.9 Errors

400 `validation_error` naming the step / button for AU1 and AU5.

**Rev 2 (D29, at build — row R2):** go-live already reports every content problem as `409 automation_not_ready` with `errors[]` (field + reason), so AU1 and AU5 join that list there — the field names the step / button, for example `steps.messages.0.cards.1.button_title: text_invalid`. Saving a live or paused automation answers `400 validation_error` through the same problem list. Exact matching (AU2) follows D28.

### 2.10 Rules worth knowing

The go-live checks stay in `automation.validator.ts`; #53 (Lane 6) changes the same file, so the change stays inside the card-button and public-reply checks.

### 2.11 Background work

The run matcher (`automation-run-matching.util.ts`) applies AU2 and AU3 for every incoming comment and message.

### 2.12 Notes

None.

## 3. Instagram conversation message and saved reply

Folder: `src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D22](decisions.md))

### 3.1 Decisions

- **IM1** — a team reply whose text is empty (blank) answers 400 with a new "write a message first" key; a too-long one keeps the byte message (#40, [D10](decisions.md)).
- **IM2** — a team reply and a saved reply text made only of invisible characters are blank (`isBlankText`) and answer IM1's 400 / the saved reply's blank message (#39, [D18](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed.

### 3.4 Permissions

None changed (`contact:update`).

### 3.5 Common to every route

The standard error shape; the idempotency contract unchanged. An empty `text` is refused by the route schema before any key is stored; a text of only spaces or invisible characters, or a saved reply whose filled text is blank, is refused after the key is claimed, and that 400 releases the key — the same key may be sent again (corrected at Close, idempotency review).

### 3.6 Objects returned

No change.

### 3.7 Routes

| Method | Path | Change |
| --- | --- | --- |
| POST | `/api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages` | IM1, IM2 |
| POST | `/api/v1/app/saved-replies` | IM2 |
| PATCH | `/api/v1/app/saved-replies/:saved_reply_id` | IM2 |

### 3.8 Request details

None changed.

### 3.9 Errors

400 `validation_error` on `text` with the empty or the too-long message.

### 3.10 Rules worth knowing

The stored text is never rewritten by a check.

### 3.11 Background work

None.

### 3.12 Notes

magnozy-fe's reply box mirrors the two messages (its F3 row).

## 4. Contact and contact tag

Folder: `src/domains/app/sub-domains/contact/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D23](decisions.md))

### 4.1 Decisions

- **CT1** — new tag names are matched ignoring case within one save (first spelling wins) and the add takes the account's tag lock that tag create already uses, re-reading the catalog's spelling under it, so two saves at once leave one spelling on the contact and in the catalog; counts and filters see every contact (#36, [D11](decisions.md)). No migration.
- **CT2** — removing a tag matches it ignoring capitals, single and bulk, through the same spelling step add uses (#37, [D12](decisions.md)).
- **CT3** — a tag name over 50 characters is refused with 400 "1 to 50 characters", checked before any cut, on create, rename and add-to-contact (#38, [D17](decisions.md)).
- **CT4** — a tag name made only of invisible characters is blank (`isBlankText`) and refused (#39, [D18](decisions.md)).

### 4.2 Open questions

None.

### 4.3 Tables and relations

None changed. Uniqueness ignoring case stays held in code under the account lock; the `lower(name)` index waits for the planned contract migration (DS-2, `contact-tag.schema.ts`).

### 4.4 Permissions

None changed (`contact:update`).

### 4.5 Common to every route

The standard error shape; the idempotency contract unchanged.

### 4.6 Objects returned

No change; a tag keeps the spelling the account already has.

### 4.7 Routes

| Method | Path | Change |
| --- | --- | --- |
| PATCH | `/api/v1/app/contacts/:contact_id` | CT1–CT4 (tags add / remove) |
| POST | `/api/v1/app/contacts/bulk-actions` | CT1–CT4 (bulk add / remove tag) |
| POST | `/api/v1/app/contact-tags` | CT3, CT4 |
| PATCH | `/api/v1/app/contact-tags/:contact_tag_id` | CT3, CT4 |
| PATCH | `/api/v1/app/social/instagram/conversations/:instagram_conversation_id` | CT1–CT4 where it tags the contact |

### 4.8 Request details

None changed.

### 4.9 Errors

400 `validation_error` on the tag field for CT3 and CT4.

### 4.10 Rules worth knowing

Row-level security and the database-context rules stay as they are; the lock is the one tag create takes.

### 4.11 Background work

None.

### 4.12 Notes

None.

## 5. Auth MFA and email change

Folder: `src/domains/auth/`, `src/domains/user/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D24](decisions.md))

### 5.1 Decisions

- **AM1** — while signed in, a wrong or expired code on MFA enrol confirm and on email-change confirm answers **400** with its reason code; removing a 2FA method that is gone answers **404**. Never 401, which the website reads as "signed out" (#5, [D13](decisions.md)). The signed-out MFA sign-in challenge keeps its 401.
- **AM2** — one wrong email-change code costs one try (no double count).

### 5.2 Open questions

None.

### 5.3 Tables and relations

None changed.

### 5.4 Permissions

None changed (`AUTH`).

### 5.5 Common to every route

The standard error shape.

### 5.6 Objects returned

No change.

### 5.7 Routes

| Method | Path | Change |
| --- | --- | --- |
| POST | `/api/v1/auth/me/mfa/enroll/confirm` | 401 → 400 for a wrong / expired code |
| DELETE | `/api/v1/auth/me/mfa/:mfa_method_id` | 401 → 404 for a method that is gone; 400 for a wrong code |
| POST | `/api/v1/auth/me/email-change/confirm` | 401 → 400 for a wrong code; one try per wrong code |

### 5.8 Request details

None changed.

### 5.9 Errors

400 with the code's reason; 404 `not_found` for the method.

### 5.10 Rules worth knowing

The attempt limits stay; only the status of the answer changes.

### 5.11 Background work

None.

### 5.12 Notes

magnozy-fe's F1 row shows "That code didn't match" and keeps the person signed in.

## 6. Upload

Folder: `src/domains/upload/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D25](decisions.md))

### 6.1 Decisions

- **UP1** — deleting an upload whose file key is the team's logo (`organizations.logo_url`) or a profile photo (`users.avatar_url`) is refused with **409 `upload_in_use`** naming what uses it, checked under the row lock Lane 1 added (#12, [D14](decisions.md)).

### 6.2 Open questions

None.

### 6.3 Tables and relations

None changed; the check reads the logo and avatar keys through the organization and user services.

### 6.4 Permissions

None changed.

### 6.5 Common to every route

The standard error shape.

### 6.6 Objects returned

No change.

### 6.7 Routes

| Method | Path | Change |
| --- | --- | --- |
| DELETE | `/api/v1/uploads/:upload_id` | 409 while a logo or profile photo uses it |

### 6.8 Request details

None changed.

### 6.9 Errors

409 `conflict` (`upload_in_use`).

### 6.10 Rules worth knowing

Cross-domain reads go through the other domain's service, never its repository.

### 6.11 Background work

None.

### 6.12 Notes

None.

## 7. Tracked link

Folder: `src/domains/app/sub-domains/tracked-link/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D26](decisions.md))

### 7.1 Decisions

- **TL1** — any code that cannot exist (wrong length or shape, 65+ letters) answers **404 "link not found"** before the lookup, like an unknown code; past the router's limit § 1's FE2 answers 404 (#28, [D16](decisions.md)).

### 7.2 Open questions

None.

### 7.3 Tables and relations

None.

### 7.4 Permissions

None changed (`PUBLIC`).

### 7.5 Common to every route

The tracked-link redirect keeps its 302 for a real code.

### 7.6 Objects returned

No change.

### 7.7 Routes

| Method | Path | Change |
| --- | --- | --- |
| GET / HEAD | `/l/:tracked_link_code` | 400 → 404 for an impossible code |

### 7.8 Request details

None changed.

### 7.9 Errors

404 `not_found`.

### 7.10 Rules worth knowing

None.

### 7.11 Background work

None.

### 7.12 Notes

None.
