# Magnozy API — final routes, sub-domain by sub-domain — fix-notification-team-scope-2026-12-20-mpgv

**Route review final — 2026-12-20.** The one sub-domain in scope is confirmed ([D13](decisions.md)).

The route review for a fix: no route, table, permission or migration is added, so the section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-read-cache-guard`, `be-idempotency-guard`, the naming rules).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Notification | `src/domains/notify/sub-domains/notification/` | 3 (behaviour only) | none | final (rev 1) |

Domain total: 0 routes added, 0 removed, 3 change what they answer. Tables without routes: none. Rules across sub-domains: the method → status policy, the error shape and the idempotency contract stay as they are. Connections: `notify.notifications` → `tenancy.organizations` (read by public id only).

## 1. Notification

Folder: `src/domains/notify/sub-domains/notification/` · Status: **final (rev 1, confirmed 2026-12-20)** ([D13](decisions.md))

### 1.1 Decisions

- **NT1** — the list, the unread count and mark-all-read take the open team from the request's principal scope (`organizationPublicId`, the signed `org` claim) and keep only rows of that team plus rows with no team ([D6](decisions.md)); with no open team, only rows with no team ([D7](decisions.md)). Today: filtered on `user_id` alone, so every team's rows.
- **NT2** — the unread-count cache keeps one key per person; its value names the team it was counted in; a read for another team is a miss ([D8](decisions.md)). Today: the value is a bare count served to every team.
- **NT3** — the single-notice routes stay as they are ([D9](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

`notify.notifications` — no change ([db-changes.md](db-changes.md)). The open team's internal id is resolved from `tenancy.organizations.public_id` inside the same statement (readable under the request's organization context).

### 1.4 Permissions

None changed — the three routes stay AUTH.

### 1.5 Common to every route

The scope is the request's user scope (`requireUserScope`), unchanged; the team is never read from the path, query or body.

### 1.6 Objects returned

No change in shape.

### 1.7 Routes

| # | Method | Path | Before | After |
| --- | --- | --- | --- | --- |
| RC-1 | GET | `/api/v1/notify/notifications` | the person's rows, every team | open team + no team |
| RC-2 | GET | `/api/v1/notify/notifications/unread-count` | every team; cached count served everywhere | open team + no team; cache per team |
| RC-3 | POST | `/api/v1/notify/notifications/mark-all-read` | marks every team | marks open team + no team |

### 1.8 Request details

No new input.

### 1.9 Errors

None new.

### 1.10 Rules worth knowing

- The stale badge still reads high, never low: every write that names a person still clears that person's one key.
- Two tabs on two teams each count once per poll after the other wrote (a miss, not a wrong number).

### 1.11 Code changes

- `notification.repository.ts` — `findByUser`, `countUnreadForUser`, `markAllReadForUser` take the open team and add the team condition.
- `notification.service.ts` — pass `scope.organizationPublicId`; the cache calls pass it too.
- `notification-unread-count.cache.ts` — the value carries the team; get returns a count only for the same team.
- `notification.routes.ts` — the three route descriptions say "for the open team" (OpenAPI).
- `notification.overview.md` — the tenant-scoped invariant and the cache invariant say what is now true.
- Tests: the notification route test (list / count / mark-all across two teams), the cache unit test.

### 1.12 Nested sub-domains

None.
