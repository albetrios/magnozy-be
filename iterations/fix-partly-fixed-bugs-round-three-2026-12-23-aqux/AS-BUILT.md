# fix-partly-fixed-bugs-round-three-2026-12-23-aqux — as built

Baseline: none · lite, planned from the owner's prompts of 2026-12-23, which are the go ([D1, D2](plans/decisions.md)) ·
branch `fix/r3-partly-bugs`

## Rows

| # | Planned | Actually built | Difference | Decision | Reviewed |
| --- | --- | --- | --- | --- | --- |
| R1 | Bug 22 | `isTestPassed` in `instagram-send-core.service.ts`: "already sent" ends an `instagram_down` stop at its first test, whatever its message ended as; every other stop keeps its rule | none | D3, D5 | at Close |
| R2 | Close | See the gates | — | — | — |

## Close gates

| Gate | Result |
| --- | --- |
| Static steps of `pnpm ci:local` (35: lint, types, contract tests, docs, build, …) | all pass |
| Unit, property and global tests, every file | 10,706 passed, 3 skipped |
| Database unit tests the change can reach (45 files) | 757 passed |
| Route (e2e) tests the change can reach (25 files) | 174 passed |
| Application-role tests (`test:rls-role:changed`, 78 files) | 1,409 passed, 2 timed out while a second database run shared the machine (1,200 tagged contacts; 14,000 held runs); both passed when run alone, and the push gate runs the whole set again |
| Integration as the elevated role, security and performance tests | not run to the end here; the pull request's CI runs every file |
| SonarQube | 0 issues |

## Follow-ups (not built)

- Meta's codes for "already sent" are still unverified against the live service (D6 of
  `fix-automation-delivery-and-builder-2026-12-22-vjpa`).

## Standing deviations

none
