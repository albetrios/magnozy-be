# fix-account-disconnect-readd-2026-12-21-srty — as built

Baseline: none · KICKOFF.md approved 2026-12-21

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug 10 — a revoke pauses the account's live automations (CAC1–CAC4) | `AutomationRepository.pauseLiveOfChannelAccount` (one bulk update: live → paused, health cleared, lock stamp + updated_at set, editor and `cancelled_before_at` kept), called by the private `revokeAccount` that both disconnect paths share; route 8 description, overview Rules bullet. Before: new `channel-account-disconnect-automations.integration.test.ts` 3 failed on the old code; after: 3 passed. The existing business-disconnect test (`channel-connection.integration.test.ts`, AC-1.10/MC8) asserted automations unchanged — updated to expect `paused` with the rest of the row kept (the intended change, D7). Narrow set + `src/tests/global`: 41/179 green; `pnpm validate`, `pnpm tsdoc:check` clean | the existing AC-1.10 test's expectation moved with the behaviour | bug 10 changes that rule on purpose | [D3](plans/decisions.md), [D7](plans/decisions.md) | 553ded6 | 2026-12-21 · owner (D5) · 553ded6 |
| R2 | Bug 7 — `reconnected` only for a live business (CCC1–CCC3) | `finishLogin` reads `isBusinessConnected` once before the commit, passes it to the now-synchronous `assertLoginAcceptable`, and answers `reconnected` / `is_reconnect: true` only when the revoked row is reused *and* the business was live; callback + business-disconnect route descriptions, types TSDoc, overview bullets DC1–DC2. Before: new `channel-connection-disconnect-readd.integration.test.ts` failed "expected 'reconnected' to be 'connected'"; after: 2 passed. Narrow set (channel-connection, channel-account, `src/tests/global`): 70 files / 555 tests green | the spec's `connect(...)` is named `finishLogin` in code | naming only | [D4](plans/decisions.md), [D11](plans/decisions.md), [D14](plans/decisions.md) | 0c75acc | 2026-12-21 · owner (D5) · 0c75acc |
| R3 | Bugs 7 and 10 — acceptance and Close | `plans/acceptance.md` AC1–AC6 Met with evidence; Close gates: `pnpm ci:local --selected` green (535 selected files; two runs failed first — stale generated docs, then two launch e2e tests pinned the old rule ([D15](plans/decisions.md)); one security-lane rate-limit flake passed alone 268/268 and on the one allowed rerun), `pnpm test:rls-role:changed` 77 files / 1268 tests green, `pnpm sonar:scan` 0 issues / 0 hotspots; `/be-pre-merge-review`: no critical or major, 1 minor fixed ([D16](plans/decisions.md)), 2 nits reported; `plans/test-report.md` written | none | — | [D15](plans/decisions.md), [D16](plans/decisions.md) | e7b6c57 + this commit | 2026-12-21 · owner (D5) · e7b6c57 |

## Revisions to upcoming rows

None.

## Summary

- Planned, not built (deferred — user OK): none.
- Built, not planned: three existing tests that pinned "a disconnect leaves automations live" now expect the live automation `paused`, with everything else unchanged — `channel-connection.integration.test.ts` (AC-1.10/MC8), `instagram-acceptance-gaps.e2e.test.ts` (launch AC-2.15/D24, route-4 case; the Meta deauthorize case unchanged) and `instagram-data-deletion-erase-flow.e2e.test.ts` (AC-26.6) — the behaviour bug 10 changes on purpose ([D7](plans/decisions.md), [D15](plans/decisions.md)).
- Follow-ups for the next iteration: when the account is removed from Meta's side (deauthorize, data deletion, a confirmed-invalid connection), the account's live automations still stay live — those paths revoke through the Instagram account's Meta disconnect, not the account revoke this fix changed. Not in the bug report or the brief; the owner chose to log it as a follow-up ([D16](plans/decisions.md), [pending-and-deferred](plans/pending-and-deferred.md)).

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

None — this iteration adds no deviation from the brief.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
