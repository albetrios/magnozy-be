# Requirements — Notifications

- `notifications.team-page-links` — every notice's link (bell and email button) opens the website page of the notice's team, per contract C1 ([D12](../decisions.md), [D13](../decisions.md)).

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.team-page-links` | `FRONTEND_URL` + bare path (`/health`, `/instagram`, …) — "Page not found" | `FRONTEND_URL/organization/<slug>/<page>` | D12, D13 |
