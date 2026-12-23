# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-fifteen-edge-cases-2026-12-23-ayen

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-workers-events`, `be-rls-tenant-isolation-guard`, `be-i18n-message-guard`): nothing here conflicts.

**Route review final — 2026-12-23.** Every sub-domain confirmed ([D12](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Health problem (the check, its detail, its notice) | `src/domains/app/sub-domains/health-problem/` | 2 (values) | none | final (rev 1, confirmed 2026-12-23) |
| 2 | Automation (the health it serves) | `src/domains/app/sub-domains/automation/` | 2 (values) | none | final (rev 1, confirmed 2026-12-23) |

Domain total: 0 routes added, 0 removed.

## 1. Health problem

### 1.1 Decisions

- **HP-A** (#28) — `delivery_stopped` opens when at least three runs since the last sent message, over up to seven days and one in the last 24 hours, reached nobody ([D15](decisions.md)). A run is left out when what it wanted to send was held back because of the person or her comment. Today: one run is enough, whatever the cause ([D4](decisions.md), [D5](decisions.md)).
- **HP-B** (#25) — an automation with an automatic stop opens no delivery problem ([D8](decisions.md)).
- **HP-C** (#29, **C1**) — the detail of `delivery_stopped` and `delivery_failing` also holds `reasons`: `[{ "reason": "wrong_permission", "count": 3 }]`, the endings that reached nobody in the window, most frequent first, at most five, `[]` when nothing has ended yet ([D10](decisions.md)).
- **HP-D** (#29) — the notice of a problem about one automation links to `/automations/<automation id>`; the text no longer names a health page ([D11](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed.

### 1.4 Permissions

None changed.

### 1.5–1.8 Routes, objects, requests

`GET /health/problems`: `detail.reasons` as HP-C; `meta.totals` by the rule of AU-A. `GET /automations/{automation_id}/health`: `status` by AU-A.

### 1.9 Errors

None new.

### 1.10 Rules worth knowing

- A reason is a value of the message's own reason list; the website words it and shows a general line for one it does not know.
- No personal data in the detail: reasons and counts only.

## 2. Automation

### 2.1 Decisions

- **AU-A** (#25, **C1**) — the health served for a live automation with an automatic stop is `{ status: "stopped", reason: <the stop's reason>, since: <the stop's time> }`, in the list, the detail, the `health_status` filter and the totals. Today: the stored health, `healthy` or `degraded` ([D7](decisions.md)).
- **AU-B** (#25, **C1**) — `meta.totals.live_count` counts live automations that are not stopped, by AU-A or by their health ([D9](decisions.md)); the organization chooser's `live_automations_count` agrees ([D17](decisions.md)).

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed.

### 2.4 Permissions

None changed.

### 2.5–2.8 Routes, objects, requests

`GET /automations`, `GET /automations/{automation_id}` and the writes that answer an automation: values as AU-A and AU-B.

### 2.9 Errors

None new.

### 2.10 Rules worth knowing

- `status` stays `live`: a stop is not a pause. `stopped_reason` and `stopped_at` are served as before. Editing the steps clears the stop, and the health with it.
