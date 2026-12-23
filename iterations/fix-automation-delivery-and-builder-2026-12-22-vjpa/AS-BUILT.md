# AS-BUILT — fix-automation-delivery-and-builder-2026-12-22-vjpa

What was actually built, row by row, against [KICKOFF.md](KICKOFF.md). Started 2026-12-22.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | #22: "already sent to this comment" is sent or a duplicate | 10 / 2534023, 100 / 2534023 and 10900 read as `already_sent_first`; `sent` when an earlier call of ours was unclear, else `skipped` · `duplicate`; never counted toward a stop; the echo of a delivered first try settles the waiting retry as `sent` | The earlier try is read from the message's attempts, not from `tries`; the echo is matched by payload fingerprint, now kept with the fence off too | A refused file uses a try too, and an owner's retry sets it back to 0; without the match the echo read as a text the owner typed | D5, D6, D30, D32, D33, D48 | `e88c15a`, `d3bda23`, `e36838e`, `955acfa` | full review, 2026-12-22; findings fixed and the fixes reviewed |
| R2 | #23: the comment lanes give way only to a DM that can go now | `hasLiveFastMessageDue` counts a message only when the fast lane, the account, her chat and its automation let it go | It also leaves out a paused or suspended account and a taken chat | The same wait for nothing | D7, D31 | `e9131a9` | full review, 2026-12-22 |
| R3 | #21: a live edit ends the runs waiting for what it removed | `cancelRunsOfRemovedSteps` in the save's own commit; `isRunStuck` frees an already stuck run at her next start | A follow, email or phone step turned off is also passed over when she answers or an unclear result is sent again | The same dead end from the other side | D8, D9, D10, D40, D41, D42, D45, D49, D51 | `2f4bbe9`, `48843bb`, `d3208f4`, `b7efe69`, `70f3a62` | full review, 2026-12-22; findings fixed and the fixes reviewed |
| R4 | #15: a second comment keeps the first button unless the new DM can go now | The run engine asks the sending port `canOpeningMessageGoNow` before it replaces a run; a "no" holds the comment as `run_in_progress` and the first run stays | An opening DM a lane is claiming or sending right now also answers "no"; e2e case AC-19.6, which asserted the old replacement, now expects the hold, then the replacement after 25 hours | That send starts the 24 hours; the old case described the bug itself | D11, D12, D34, D43, D44, D46, D47 | `80a6bd9`, `add3911`, `030980f`, `014cea1` | full review, 2026-12-22; findings fixed and the fixes reviewed |
| R5 | #17 (server): a target id the scope does not use is forgotten | `effectiveAutomationTargetIds`, one rule used by create, save, duplicate, go-live and the reads | Also: a leftover id no longer stops a "next post" from linking to that post, nor matches in the keyword test | The same leftover id gave a wrong result there too | D13, D50 | `ff4d624` | full review, 2026-12-22 |

## Revisions to upcoming rows

none.

## Summary

- **Planned, not built:** none.
- **Built, not planned:** what the reviews found, each in its row above: a run that is already stuck is freed at her next start (R3), an opening of a paused, stopped or deleted automation holds nobody (R4), and ending very many runs binds one array per column (R3). Also pnpm 12.10.1 and hono 4.13.27 (`fb7913e`, [D52](plans/decisions.md)), without which the required production audit fails.
- **Follow-ups:** [pending-and-deferred.md](plans/pending-and-deferred.md).
- **Close gates:** `pnpm ci:local --selected`: every step passed, 17,334 tests; `pnpm test:rls-role:changed`: 204 files, 2,568 tests passed; `pnpm sonar:scan`: 0 issues, 0 hotspots; `/be-pre-merge-review`: no critical or major finding left. An earlier selected run had 16 tests of `auth-enforcement.security.test.ts` answer 429 instead of 401; they passed alone and in the full run above, and the change does not reach them.

## Standing deviations

none: a brief with no design drop, and the build matches `BRIEF.md`.
