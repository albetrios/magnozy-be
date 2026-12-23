# AS-BUILT — fix-lane-fifteen-edge-cases-2026-12-23-ayen

What was actually built, row by row, against [KICKOFF.md](KICKOFF.md). Started 2026-12-23.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | #28: endings about the person are left out; three runs before "stopped" | `INSTAGRAM_MESSAGE_PERSON_REASONS`, from a record that decides every message reason; `readAutomationFacts` leaves such a run out unless another of its messages failed; `HEALTH_DELIVERY_STOPPED_MIN_RUNS` = 3. A stop made by the old rule resolves at the next check | none | — | D4, D5 | ROWS | — |
| R2 | #25: a refused-text stop reads as stopped everywhere and opens no second problem | `servedAutomationHealthOf` (`automation-health.util.ts`) and its SQL twin in the repository, used by the list, the detail, route 4, the `health_status` filter, the totals and the live count; `deliveryProblems` passes a stopped automation by | Also: refusals from before the last save count nowhere, and editing the public replies clears the stop | Without them the owner's edit would not bring the automation back | D7, D8, D9, D13, D14 | ROWS | — |
| R3 | #29: reasons in the detail; the notice opens the automation | `readDeliveryReasons`, read only for an automation that has a delivery problem; the notice links to `/automations/<id>` and carries `automation_id`; the copy in `en` and `es` | none | — | D10, D11 | ROWS | — |

The three rows change the same fact read, so they landed in one commit.

## Revisions to upcoming rows

none.
