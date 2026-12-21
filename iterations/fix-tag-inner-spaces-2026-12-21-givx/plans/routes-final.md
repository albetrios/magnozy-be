# Magnozy API — final routes, sub-domain by sub-domain — fix-tag-inner-spaces-2026-12-21-givx

**Route review final — 2026-12-21.** Every sub-domain in scope is confirmed ([D10](decisions.md)); magnozy-fe's iteration of the same name may build against these routes now.

The route review for a fix: no route, table, permission or status is added or removed, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-i18n-message-guard`, `be-test-generator`, `be-tsdoc-export-guard`, the naming rules).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Contact (with its nested contact-tag) | `src/domains/app/sub-domains/contact/` | 4 (input only) + the automation tag step | none | final (rev 1, confirmed 2026-12-21) |

Domain total: 0 routes added, 0 removed, 4 routes changing how a typed tag name is tidied. Code layout: unchanged. Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape and the idempotency contract stay as they are. Connections: a channel account holds contacts and names the account's tags; nothing changes between them.

## 1. Contact

Folder: `src/domains/app/sub-domains/contact/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D10](decisions.md))

### 1.1 Decisions

- **TS1** — a typed tag name squeezes every run of whitespace inside it to one space: comma → space, squeeze, trim the ends, then the 1–50 length check on the result (refused, never cut). Today: `contactTagNameSchema` turns a comma into a space and trims the ends only, so "Sale, 2026" is saved as "Sale  2026" and is a second tag beside "Sale 2026" ([BRIEF](../intake-files/BRIEF.md)). Other option: squeeze plain spaces only — not taken ([D7](decisions.md)).
- **TS2** — the stored-name rule an automation's tag step and the contact's own add / remove go through (`normalizeContactTag`) squeezes the same way, so every way a name is written agrees with TS1. Today: comma → space, trim, cut to 50.
- **TS3** — on one contact, two names that differ only in case or inner whitespace are one tag (`contactTagKey` folds inner whitespace as well as case), your call ([D6](decisions.md)). Today: it folds case only, so the × on an old "Sale  2026" chip would ask to remove "Sale 2026" (after TS1) and match nothing.
- **TS4** — names already saved are not rewritten, and the tag list's filter and the catalog's case-insensitive spelling lookup keep matching names as saved ([D5](decisions.md), [D8](decisions.md), [D9](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed (`app.contacts`, `app.contact_tags` keep their columns, indexes and policies).

### 1.4 Permissions

None changed (`contact:update` on the four routes, as today).

### 1.5 Common to every route

The standard error shape: snake_case `errors[].field`, translated messages; `X-Idempotency-Key` where the routes take it today.

### 1.6 Objects returned

No change to success bodies; a tag name in them is the squeezed name for anything written from now on.

### 1.7 Routes

| # | Route | Change |
| --- | --- | --- |
| RC-1 | `PATCH /api/v1/app/contacts/{contact_id}` | `add_tags[]` / `remove_tags[]` squeezed (TS1); compare on the contact per TS3 |
| RC-2 | `POST /api/v1/app/contacts/bulk-actions` | `tag` squeezed (TS1); compare per TS3 |
| RC-3 | `POST /api/v1/app/contact-tags` (nested contact-tag) | `name` squeezed (TS1) |
| RC-4 | `PATCH /api/v1/app/contact-tags/{contact_tag_id}` (nested contact-tag) | `name` squeezed (TS1) |

### 1.8 Request details

The OpenAPI description of a tag name says "a comma read as a space, every run of spaces squeezed to one, the ends trimmed".

### 1.9 Errors

Unchanged: 400 `validation_error` on the tag name field when nothing is left or the squeezed name is over 50 characters; a rename onto a name the account already has keeps its existing refusal.

### 1.10 Rules worth knowing

The length check runs on the squeezed name, so a name long only because of inner spaces is now accepted. An automation's tag step never fails on its tags (as today).

### 1.11 Code changes

- **TSC1** (TS1): `contactTagNameSchema` in `contact.dto.ts` — the squeeze in its transform; the meta description.
- **TSC2** (TS2, TS3): `normalizeContactTag` and `contactTagKey` in `contact.validator.ts`, one shared squeeze; TSDoc updated.
- **TSC3**: unit tests for the schema and the helpers; an integration test for add / remove / bulk / create / rename with inner spaces and an old double-space tag on a contact; the overview docs that describe the rule.

### 1.12 Nested sub-domains

**1.A contact-tag** (`contact/contact-tag/`) — routes RC-3, RC-4 take `contactTagNameSchema` from the parent's DTO, so TSC1 covers them; no change of its own beyond the tests in TSC3. Its sections 1.A.1–1.A.11 are those of 1.1–1.11 above: no table, permission, object, error or code of its own changes.
