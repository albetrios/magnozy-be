# Magnozy API — final routes, sub-domain by sub-domain — fix-audience-tags-notes-and-filters-2026-12-23-rfip

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-route-schema-doc-guard`, `be-rls-tenant-isolation-guard`, `be-test-generator`, `be-tsdoc-export-guard`, the naming rules). This plan owns the contract with magnozy-fe's sibling iteration of the same name (C1–C5).

**Route review final — 2026-12-23.** Every sub-domain confirmed ([D3](decisions.md)); the website builds on C1–C5 below without waiting for this plan's approval.

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Contact (tag names) and Contact tag | `src/domains/app/sub-domains/contact/` + nested `contact-tag/` | 0 added, behaviour only | none | final (rev 1) |
| 2 | Broadcast segment (the condition tree) | `src/domains/app/sub-domains/broadcast/broadcast-segment/` | 0 added, behaviour only | none | final (rev 1) |
| 3 | Contact export | `src/domains/app/sub-domains/contact/contact-export/` + `src/shared/utils/text/csv.util.ts` | 0 added, behaviour only | none | final (rev 1) |

Domain total: 0 routes added, 0 removed. Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape, the idempotency contract, row-level security and the database-context rules stay as they are.

**The contract with the website (C1–C5):**

- **C1 (bug 10)** — the `active` condition takes one more window, `last_direct_message_within_days` (1–365, calendar days in the organization's time zone, like the others): her last DM, story reply or button tap. Exactly one window per condition, as today. `last_message_within_days` is unchanged.
- **C2 (bug 12)** — `came_in` with `via: "first_automation"` and no `value` holds everyone who came in through any automation. With a `value` it is unchanged.
- **C3 (bug 11)** — no shape change: `commented` with a `post` (or a `keyword`, or `at_least` over 1 within `days`) counts every comment kept of her — in the comment inbox or the automation comment logs, each once ([D12](decisions.md)) — answered by an automation or not.
- **C4 (bug 9)** — no shape change: a tag name is saved in composed Unicode form (NFC) and compared in it everywhere.
- **C5 (bug 14)** — the export's `tags` cell joins tags with `|`; a tag that holds `|` or `"` is written in double quotes, a quote inside doubled.

## 1. Contact (tag names) and Contact tag

Folder: `src/domains/app/sub-domains/contact/` + nested `contact-tag/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D3](decisions.md))

### 1.1 Decisions

- **TG1 (bug 9)** — the one tag-text rule (`contactTagText`) composes the name (NFC) before it squeezes spaces; the filter spellings add the composed and the decomposed form; the catalog, held-spelling and used-by comparisons fold it. Today they compare sign by sign, so two forms are two tags. ([D4](decisions.md), [D5](decisions.md))

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed. Reads and writes `app.contact_tags.name`, `app.contacts.tags`, `app.contact_tag_counts`, `app.contact_tag_count_deltas` as today.

### 1.4 Permissions

None changed.

### 1.5 Common to every route

Unchanged.

### 1.6 Objects returned

Unchanged.

### 1.7 Routes

Every tag write and filter keeps its route; names are saved composed (RC-1).

### 1.8 Request details

None.

### 1.9 Errors

None new.

### 1.10 Rules worth knowing

The length rule (1–50) is checked on the composed name. A tag route job on a name stored in the other form still selects it exactly as stored (`isContactTagLookAlike`).

### 1.11 Code changes

- `contact-tag-spelling.util.ts`, `contact.validator.ts`, `contact-tag.repository.ts`, the automation trigger-tag and tag-step comparisons that reuse the key; their unit and integration tests; the contact and contact-tag overviews (R1).

### 1.12 Nested sub-domains

Contact tag, covered above.

## 2. Broadcast segment (the condition tree)

Folder: `src/domains/app/sub-domains/broadcast/broadcast-segment/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D3](decisions.md))

### 2.1 Decisions

- **SG1 (bugs 10, 11, 12)** — `active` gains the direct-message window; `commented` on a post counts the stored comments and the comment logs, each comment once ([D12](decisions.md)); `came_in` · `first_automation` may name no automation. Today the three read any event, only answered comments, and refuse a missing id. ([D6](decisions.md), [D8](decisions.md), [D9](decisions.md))

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed. Reads `app.contact_activities.last_direct_message_received_at`, `app.instagram_comments`, `app.contacts.first_automation_id`.

### 2.4 Permissions

None changed.

### 2.5 Common to every route

Unchanged.

### 2.6 Objects returned

Unchanged.

### 2.7 Routes

The condition tree of the contacts list, the segments and the broadcasts (RC-2).

### 2.8 Request details

C1 and C2 above; everything else unchanged.

### 2.9 Errors

None new.

### 2.10 Rules worth knowing

One schema serves the list, the segments and the broadcasts, so the list, the saved group and the broadcast count agree. Each read stays inside the organization (row-level security).

### 2.11 Code changes

- `broadcast-segment-condition.dto.ts`, `.repository.ts`, `.constants.ts` (the description), the validation message, OpenAPI; unit and integration tests; the segment overview (R2, R3, R4).

### 2.12 Nested sub-domains

None.

## 3. Contact export

Folder: `src/domains/app/sub-domains/contact/contact-export/` + `src/shared/utils/text/csv.util.ts` · Status: **final (rev 1, confirmed 2026-12-23)** ([D3](decisions.md))

### 3.1 Decisions

- **EX1 (bug 14)** — an array cell quotes an item that holds the separator or a quote. Today it is joined bare and reads as two. ([D10](decisions.md))

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed.

### 3.4 Permissions

None changed.

### 3.5 Common to every route

Unchanged.

### 3.6 Objects returned

Unchanged.

### 3.7 Routes

`POST /app/contact-exports` builds the same file with whole tags (RC-3).

### 3.8 Request details

None.

### 3.9 Errors

None new.

### 3.10 Rules worth knowing

A normal item is written as today. The formula guard still runs on the whole cell.

### 3.11 Code changes

- `csv.util.ts` and its unit test, the export integration test, the export overview and the column description (R5).

### 3.12 Nested sub-domains

None.
