# Coverage — fix-automation-delivery-and-builder-2026-12-22-vjpa

## Coverage

| Source                                 | Item                                                     | Requirement                                    | Feature                           | Acceptance | Status                            |
| -------------------------------------- | -------------------------------------------------------- | ---------------------------------------------- | --------------------------------- | ---------- | --------------------------------- |
| intake-files/BRIEF.md › What changes 1 | #22 "already replied" is already sent                    | `integrations.already-replied-is-sent`         | already-replied-is-sent           | AC1        | covered                           |
| intake-files/BRIEF.md › What changes 2 | #23 a stopped DM lane holds nobody back                  | `background.stopped-lane-holds-nobody`         | stopped-lane-holds-nobody         | AC2        | covered                           |
| intake-files/BRIEF.md › What changes 3 | #21 a removed step ends who waited for it                | `background.removed-step-ends-its-runs`        | removed-step-ends-its-runs        | AC3        | covered                           |
| intake-files/BRIEF.md › What changes 4 | #15 a second comment keeps the first button alive        | `background.second-comment-keeps-first-button` | second-comment-keeps-first-button | AC4        | covered                           |
| intake-files/BRIEF.md › What changes 5 | #17 a leftover target is forgotten (C1)                  | `data.leftover-target-forgotten`               | leftover-target-forgotten         | AC5        | covered                           |
| intake-files/BRIEF.md › Out of scope   | the website parts, other bugs, the sending safety switch | —                                              | —                                 | —          | out-of-scope ([D2](decisions.md)) |

## Reconciliation

n/a — a brief has no `PRD.md` or `schema-routes.md`; the brief was checked against the running app on `main` ([D3](decisions.md)).

## Delta

n/a — Baseline none (MODE initial).
