# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-six-edge-cases-2026-12-17-piwf

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-idempotency-guard`, `be-i18n-message-guard`, the naming rules).

**Route review final** — every sub-domain confirmed 2026-12-17 ([D13–D16](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Invite (user + membership) | `src/domains/user/` (the invited-user lookup) | 1 | none | final (rev 1) |
| 2 | Organization API key | `src/domains/tenancy/sub-domains/organization/organization-api-key/` | 1 | none | final (rev 1) |
| 3 | Translated messages (i18n) | `src/shared/middlewares/core/` | every route whose message carries a value | none | final (rev 1) |
| 4 | Automation | `src/domains/app/sub-domains/automation/` | 3 | none | final (rev 1) |
| 5 | Automation run | `src/domains/app/sub-domains/automation/automation-run/` | 0 (background work) | none | final (rev 1) |

Domain total: 0 routes added, 0 removed, 5 named routes plus every route with an interpolated message changing behaviour. Tables without routes: none touched. Rules across sub-domains: the uniform method → status policy, the error shape and the idempotency contract stay as they are.

## 1. Invite (user + membership)

Folder: `src/domains/user/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D13](decisions.md))

### 1.1 Decisions

- **INV1** — two invites of one brand-new email at the same moment converge on one user: the loser of the create race catches the email unique violation and re-reads the user the winner made ([D7](decisions.md)). Today: the unique violation becomes a 500 and that invite is lost.

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed. `users` keeps its partial unique index on the live email.

### 1.4 Permissions

None changed.

### 1.5 Common to every route

The standard error shape.

### 1.6 Objects returned

No change to success bodies.

### 1.7 Routes

- `POST /api/v1/tenancy/organization/memberships` — no 500 on a concurrent invite of one new email; two teams both hold the invite; one team answers the existing 409 `membership_already_exists` (or the many-email "already invited" result) for the second.

### 1.8 Request details

None changed.

### 1.9 Errors

No new error. The 500 goes away.

### 1.10 Rules worth knowing

The membership service (shared with Lanes 2 and 4) is not touched.

## 2. Organization API key

Folder: `src/domains/tenancy/sub-domains/organization/organization-api-key/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D14](decisions.md))

### 2.1 Decisions

- **KEY1** — `scopes` must list each scope once; a repeat answers the 400 validation error naming `scopes`, message `errors:validation.eachCodeOnce` ([D8](decisions.md)). Today: repeats are stored.

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed.

### 2.4 Permissions

None changed.

### 2.5 Common to every route

The standard error shape.

### 2.6 Objects returned

No change.

### 2.7 Routes

- `POST /api/v1/tenancy/organization/api-keys` — 400 on a repeated scope.

### 2.8 Request details

`scopes`: array, 1–50 items, each 1–100 characters, **each once** (new).

### 2.9 Errors

400 `validation_error`, `errors[0].field = "scopes"`.

### 2.10 Rules worth knowing

The same inline refine as the role and permission lists.

## 3. Translated messages (i18n)

Folder: `src/shared/middlewares/core/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D15](decisions.md))

### 3.1 Decisions

- **I18N1** — interpolated values in translated API messages are sent as written: the shared i18next options set `interpolation.escapeValue: false` ([D9](decisions.md)). Today: `image/png` becomes `image&#x2F;png`.

### 3.2 Open questions

None.

### 3.3 Tables and relations

None.

### 3.4 Permissions

None.

### 3.5 Common to every route

Every translated message with a value.

### 3.6 Objects returned

`detail` and `errors[].message` show the value as written.

### 3.7 Routes

No route added; every route with an interpolated message changes as I18N1.

### 3.8 Request details

None.

### 3.9 Errors

No new error.

### 3.10 Rules worth knowing

HTML email paths escape their own values (`escapeHtml`) and keep their per-call options.

## 4. Automation

Folder: `src/domains/app/sub-domains/automation/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D16](decisions.md))

### 4.1 Decisions

- **AUT1** — the keyword-shared warning follows the engine's order: an automation set on a target (one post, next post, posts between, from a post, next Live, one story, one shared post, one ad) answers before a broad one there; the warning names it as answering there and the broad one everywhere else (new key `errors:automationWarnings.keywordSharedOnTarget`) ([D10](decisions.md)). Today: it names the newest as the winner.
- **AUT2** — two automations on two different exact targets of the same kind get no keyword warning (filtered in the repository). Today: a warning that cannot happen.
- **AUT3** — an end date not after its start (`active_*`, `target_*`) answers 400 on the end field with `errors:automationProblems.window_order`, on every save, before any write ([D12](decisions.md)). Today: drafts reach the check constraint and answer 422 "One of the values is not allowed."

### 4.2 Open questions

None.

### 4.3 Tables and relations

None changed. The check constraints `chk_automations_active_dates` and `chk_automations_target_dates` stay as the safety net.

### 4.4 Permissions

None changed.

### 4.5 Common to every route

The standard error shape; `meta.warnings[{reason, field, detail}]` keeps its shape.

### 4.6 Objects returned

No change to success bodies; only a warning's `detail` text changes, or the warning is not sent.

### 4.7 Routes

- `POST /api/v1/app/automations` — AUT1, AUT2 (live save warnings), AUT3.
- `PATCH /api/v1/app/automations/:automation_id` — AUT1, AUT2, AUT3.
- `POST /api/v1/app/automations/:automation_id/go-live` — AUT1, AUT2 (the warnings it returns).

### 4.8 Request details

None changed.

### 4.9 Errors

400 `validation_error`, `errors[].field = "active_ends_at"` and/or `"target_ends_at"`.

### 4.10 Rules worth knowing

The warning and the engine share one helper for "set on a target", so they cannot drift.

## 5. Automation run

Folder: `src/domains/app/sub-domains/automation/automation-run/` · Status: **final (rev 1, confirmed 2026-12-17)** ([D16](decisions.md))

### 5.1 Decisions

- **RUN1** — the follow ask is sent at most `1 + AUTOMATION_RUN_ASK_MAX_COUNT` times in a run (4), like the email and phone questions; past it a "not following" check sends nothing and the run waits for her tap ([D11](decisions.md)). Today: every "not following" check sends a new ask.

### 5.2 Open questions

None.

### 5.3 Tables and relations

None changed.

### 5.4 Permissions

None.

### 5.5 Common to every route

n/a — background work only.

### 5.6 Objects returned

n/a.

### 5.7 Routes

None. The run engine (webhook-driven work) changes.

### 5.8 Request details

None.

### 5.9 Errors

None.

### 5.10 Rules worth knowing

A tap after the cap still runs the follow check, so a person who follows late still goes on.
