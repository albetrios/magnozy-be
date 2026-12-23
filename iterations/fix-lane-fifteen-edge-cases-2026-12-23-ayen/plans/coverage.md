# Coverage — fix-lane-fifteen-edge-cases-2026-12-23-ayen

## Coverage

| Source | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| intake-files/BRIEF.md › What changes 1 | #28 people who cannot get messages stop nothing | `background.person-never-stops` | person-never-stops | AC1 | covered |
| intake-files/BRIEF.md › What changes 2 | #25 a refused-text stop reads as stopped (C1) | `operations.stop-reads-as-stopped` | stop-reads-as-stopped | AC2 | covered |
| intake-files/BRIEF.md › What changes 3 | #29 a problem says why (C1) | `notifications.problem-says-why` | problem-says-why | AC3 | covered |
| intake-files/BRIEF.md › Out of scope | the website parts, other bugs, a count on the row | — | — | — | out-of-scope ([D2](decisions.md), [D6](decisions.md)) |

## Reconciliation

n/a — a brief has no `PRD.md` or `schema-routes.md`; it was checked against the code on `main` ([D3](decisions.md)).

## Delta

n/a — Baseline none (MODE initial).
