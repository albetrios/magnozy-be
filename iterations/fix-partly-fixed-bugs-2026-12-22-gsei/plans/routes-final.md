# Magnozy API — final routes, sub-domain by sub-domain — fix-partly-fixed-bugs-2026-12-22-gsei

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-route-schema-doc-guard`, `be-route-catalog`, `be-workers-events`, `be-test-generator`, `be-tsdoc-export-guard`, the naming rules). This plan owns the contract with magnozy-fe's sibling iteration of the same name (C1–C3).

**Route review final — 2026-12-22.** Every sub-domain confirmed ([D15](decisions.md)); the website builds on C1–C3 below without waiting for this plan's approval.

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Automation (the list row) | `src/domains/app/sub-domains/automation/` | 1 | none | final (rev 1) |
| 2 | Automation run (the first message) | `src/domains/app/sub-domains/automation/automation-run/` | 0 (background work) | none | final (rev 1) |
| 3 | Instagram conversation (the search) | `src/domains/app/sub-domains/instagram-conversation/` (+ the contacts search, checked) | 1 | none | final (rev 1) |

Domain total: 0 routes added, 0 removed; two routes change what they answer; one piece of background work changes. Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape, the idempotency contract, row-level security and the database-context rules stay as they are.

**The contract with the website (C1–C3):**

- **C1 (bug 20)** — each `GET /app/automations` row adds `target_scope` (`any` · `specific` · `next` · `between` · `from_post` · `any_live` · `next_live`), `target_starts_at` and `target_ends_at` (ISO 8601 or `null`), the values the one-automation read answers. Additive; every other field unchanged.
- **C2 (bug 35)** — no contract change: a link, conversation-starter or story automation never sends its stored hello. The one-automation read still answers the stored `steps.hello` as it is (the website turns it off at the next save).
- **C3 (bug 65)** — `GET /app/social/instagram/conversations?q=` checks 2–64 characters on the typed text once; a leading `@` and its spaces are dropped after that (`@q` searches `q`); `@` alone still answers 400.

## 1. Automation (the list row)

Folder: `src/domains/app/sub-domains/automation/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D15](decisions.md))

### 1.1 Decisions

- **AL1 (bug 20)** — every list row answers `target_scope`, `target_starts_at`, `target_ends_at`, read and shaped exactly as the one-automation read shapes them ([D11](decisions.md)). Today: only `target_instagram_media_id`.

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed. Reads `app.automations.target_scope`, `target_starts_at`, `target_ends_at`.

### 1.4 Permissions

None changed (team · automation:read).

### 1.5 Common to every route

Cursor list, filters and sort unchanged.

### 1.6 Objects returned

The Automation list row gains `target_scope: string`, `target_starts_at: string | null`, `target_ends_at: string | null`.

### 1.7 Routes

`GET /api/v1/app/automations` — CHANGED (RC-1).

### 1.8 Request details

None.

### 1.9 Errors

None new.

### 1.10 Rules worth knowing

The one-automation read's mapping (`storedAutomationTargetScopeOf`: a Live comment's stored `any` reads `any_live`) is reused, never copied.

### 1.11 Code changes

- **ALC1** — the list's read selects the three columns (if not already); `AutomationListRowOutput` and `serializeAutomationListRow` add them; the route's description names them; the serializer unit test and the list integration test (R1).

### 1.12 Nested sub-domains

None.

## 2. Automation run (the first message)

Folder: `src/domains/app/sub-domains/automation/automation-run/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D15](decisions.md))

### 2.1 Decisions

- **AR1 (bug 35)** — the run engine reads the hello through one rule: a link, conversation-starter or story automation has no hello, whatever `steps.hello.on` says ([D5](decisions.md), [D6](decisions.md)), decided by the automation's own way to start ([D8](decisions.md)). A run already waiting on its hello goes on ([D9](decisions.md)).

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed (`app.automations.steps`, `app.automation_runs` read and written as today).

### 2.4 Permissions

None (background work).

### 2.5 Common to every route

No route.

### 2.6 Objects returned

None.

### 2.7 Routes

None — background work WC-1.

### 2.8 Request details

None.

### 2.9 Errors

None new.

### 2.10 Rules worth knowing

Only the hello is skipped: the follow ask, email, phone and the message list run as today, from the next stage. The version pick draws no hello version for those starts (nothing counted against a step that never runs).

### 2.11 Code changes

- **ARC1** — one list of the ways to start without a hello step (the D6 five) beside the trigger-type constants; `helloStepOf` takes the way to start and answers `null` for those; its callers pass the automation's `trigger_type`; unit tests of the rule and a run-engine test (a link automation with a stored hello sends its first list message; a comment one still sends its hello) (R2).

### 2.12 Nested sub-domains

None.

## 3. Instagram conversation (the search)

Folder: `src/domains/app/sub-domains/instagram-conversation/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D15](decisions.md))

### 3.1 Decisions

- **IC1 (bug 65)** — `q` is checked once on the typed text and its leading `@` dropped once, after the check — the contacts search's pattern ([D12](decisions.md)).
- **IC2** — the contacts search is checked and left as it is; a test pins `@ab` ([D13](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed.

### 3.4 Permissions

None changed (team · contact:read).

### 3.5 Common to every route

None.

### 3.6 Objects returned

Unchanged.

### 3.7 Routes

`GET /api/v1/app/social/instagram/conversations` — CHANGED (RC-2).

### 3.8 Request details

`q`: 2–64 characters as typed (trimmed); one leading `@` and the spaces after it are dropped before the search (not when another `@` follows).

### 3.9 Errors

None new; `q` of `@q` no longer answers 400.

### 3.10 Rules worth knowing

The route's schema and the controller's validator both parse the query; the schema no longer rewrites `q`, so both read the same text.

### 3.11 Code changes

- **ICC1** — the dto's `q` loses its `.overwrite`; `validateListInstagramConversationsQuery` drops the `@` with `dropLeadingAtAndSpaces`; the dto's and the route's description; a validator unit test and an integration test for `?q=@q`; a contacts integration test for `@ab` (R3).

### 3.12 Nested sub-domains

None.
