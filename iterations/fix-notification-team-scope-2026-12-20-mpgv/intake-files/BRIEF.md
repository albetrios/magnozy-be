# Brief — The bell shows, counts and clears only the open team's notices

## What changes

Bug 31 of the QA round 2 list (INS-3, 19 Dec 2026): "Bell shows other teams' notices, with no team name".

The notification bell is read through three routes. Each answers only for the team the person has
open — the signed `org` claim of the access token — plus the notices that belong to no team:

- `GET /api/v1/notify/notifications` (the bell list) lists the person's notices of the open team and
  the notices with no team, never another team's.
- `GET /api/v1/notify/notifications/unread-count` (the red badge) counts the same set — the cached
  count is kept for the team it was counted in, so a count from one team is never served in another.
- `POST /api/v1/notify/notifications/mark-all-read` marks only that same set read, and its
  `updated_count` counts only those rows.

No screen changes: magnozy-fe already keys the bell list and the badge by the open team
(`useNotifications.ts`), so it shows the right notices once the server answers per team.

## Why

A person in two or more teams (agencies, freelancers, owners of several brands) opens Team B and the
bell lists Team A's "Reconnect Instagram @lane4.shop" with a red badge — the notices carry no team
name, so they may fix the wrong team or think Team B is broken. "Mark all read" in Team B also
silently clears Team A's real problems, and a person removed from a team keeps seeing that team's
old notices. The notification overview already says notices belong to a `(user, organization)` pair;
the repository filters on the user alone (`findByUser`, `countUnreadForUser`,
`markAllReadForUser`), and the owner RLS policy lets a person read their rows in every team.

Reproduced on main `434fe7c`: Team B bell → 3 rows titled "(Team A)", badge 3; Mark all read in
Team B → `updated_count` 3 and Team A's badge drops to 0.

## Affected screens, entities and routes

- Screens: none (the frontend bell already asks per team)
- Entities: notification (`notify.notifications`) — read and update filters only; no column, index,
  migration or RLS policy change
- Routes: `GET /api/v1/notify/notifications`, `GET /api/v1/notify/notifications/unread-count`,
  `POST /api/v1/notify/notifications/mark-all-read`

## Rules

- The open team is the signed `org` claim (`request.principalScope.organizationPublicId`) — never a
  path or query value; no route gains a parameter.
- A notice with no team (`organization_id IS NULL`, an account-level notice) belongs to the person, so
  it shows, counts and is marked read in every team.
- A scope with no open team sees only the notices with no team.
- The unread-count cache (`notify:unread-count:<user public id>`, 60 s) must never serve a count
  taken in one team to another team; every existing invalidation (mark-read, mark-all-read, delete,
  the fan-outs, the enqueue-rollback delete) keeps clearing it by the user's public id; the stale
  direction stays "high, never low".
- Response shapes, statuses, permissions and idempotency do not change; the routes stay AUTH-only.

## Acceptance criteria

- [ ] In Team B, `GET /notify/notifications` lists none of the person's Team A notices, and still lists their Team B notices and their no-team notices.
- [ ] In Team B, `GET /notify/notifications/unread-count` counts only Team B's and no-team unread notices.
- [ ] A count cached while Team A was open is not returned when the same person asks in Team B.
- [ ] In Team B, `POST /notify/notifications/mark-all-read` leaves every Team A notice unread, and `updated_count` counts only the rows it marked.
- [ ] A test of these three routes fails on main and passes with the fix.
- [ ] The repro against the running API (BEFORE on main) shows Team B with 0 notices and badge 0 after the fix, and Team A's notices still unread after Mark all read in Team B.

## Out of scope

- Showing the team name on each notice (the serializer still drops `organization_id`) — not needed once each team sees only its own.
- The single-notice routes (`GET`, `PATCH …/read`, `DELETE` by id) — unchanged, still owner-scoped by user.
- Notification links (bug 30, INS-1), the bell click (bug 32, INS-2) and every other bug in the list.
- Any frontend change, RLS policy change or migration.
