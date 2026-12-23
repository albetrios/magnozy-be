# fix-partly-fixed-bugs-round-three-2026-12-23-aqux — as built

Baseline: none · lite, planned from the owner's prompts of 2026-12-23, which are the go ([D1, D2](plans/decisions.md)) ·
branch `fix/r3-partly-bugs`

## Rows

| # | Planned | Actually built | Difference | Decision | Reviewed |
| --- | --- | --- | --- | --- | --- |
| R1 | Bug 22 | `isTestPassed` in `instagram-send-core.service.ts`: "already sent" ends an `instagram_down` stop at its first test, whatever its message ended as; every other stop keeps its rule | none | D3, D5 | at Close |
| R2 | Close | See the gates | — | — | — |

## Close gates

Filled at the freeze.

## Follow-ups (not built)

- Meta's codes for "already sent" are still unverified against the live service (D6 of
  `fix-automation-delivery-and-builder-2026-12-22-vjpa`).

## Standing deviations

none
