# AS-BUILT — fix-lane-fifteen-edge-cases-2026-12-23-ayen

What was actually built, row by row, against [KICKOFF.md](KICKOFF.md). Started 2026-12-23.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | #28: endings about the person are left out; three runs before "stopped" | `INSTAGRAM_MESSAGE_PERSON_REASONS`, from a record that decides every message reason; `readAutomationFacts` leaves such a run out unless another of its messages failed; `HEALTH_DELIVERY_STOPPED_MIN_RUNS` = 3. A stop made by the old rule resolves at the next check | The runs are gathered over up to seven days since the last sent message; another app that owns the chats and an over-late Live reply count as the automation's | Review: a quiet shop would never be told, and a real outage would read as healthy | D4, D5, D15 | `51b1534`, review fixes `8b3c602`, `1aee0aa` | full review, 2026-12-23; every finding fixed |
| R2 | #25: a refused-text stop reads as stopped everywhere and opens no second problem | `servedAutomationHealthOf` (`automation-health.util.ts`) and its SQL twin in the repository, used by the list, the detail, route 4, the `health_status` filter, the totals and the live count; `deliveryProblems` passes a stopped automation by | Also: refusals from before the last save count nowhere, and editing the public replies clears the stop. A second stop is told again, after five new refusals. The workspaces page's count, by `20261223071528_app_member_organization_counts_stopped_automations.sql` | Without them the owner's edit would not bring the automation back, or a second stop would be silent | D7, D8, D9, D13, D14, D16, D17, D18 | `51b1534`, review fixes `8b3c602`, `1aee0aa` | full review, 2026-12-23; every finding fixed |
| R3 | #29: reasons in the detail; the notice opens the automation | `readDeliveryReasons`, read only for an automation that has a delivery problem; the notice links to `/automations/<id>` and carries `automation_id`; the copy in `en` and `es` | An unclear send reads as `no_answer`, a chat another app owns as `conversation_owned_elsewhere` | Review: "nothing has ended yet" would be untrue | D10, D11 | `51b1534`, review fixes `8b3c602`, `1aee0aa` | full review, 2026-12-23; every finding fixed |

The three rows change the same fact read, so they landed in one commit.

## Revisions to upcoming rows

none.

## Summary

- **Planned, not built:** none.
- **Built, not planned:** what the review found, each in its row above; the one migration it needed ([D17](plans/decisions.md)).
- **Follow-ups:** [pending-and-deferred.md](plans/pending-and-deferred.md).
- **Close gates:** the full suite green in parts, the application-role tests 80 files / 1,387 tests, `pnpm sonar:scan` 0 issues / 0 hotspots ([test-report.md](plans/test-report.md)); the review: no critical, 4 major and 5 minor findings, all fixed.

## Standing deviations

none: a brief with no design drop. The build differs from `BRIEF.md` in one point: it has a migration ([D17](plans/decisions.md)).
