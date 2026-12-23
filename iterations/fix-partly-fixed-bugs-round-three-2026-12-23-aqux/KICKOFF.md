# KICKOFF — fix-partly-fixed-bugs-round-three-2026-12-23-aqux

## 1. Header

Iteration `fix-partly-fixed-bugs-round-three-2026-12-23-aqux` · Process **lite** · Both repositories · Baseline `none` · no drop
placed (planned from the owner's prompts of 2026-12-23) · Branch `fix/r3-partly-bugs` from `main` `41a9968` · 2026-12-23.

## 2. Goal and scope

The live re-test of QA round 3 left five bugs only partly fixed. A bug is done only when its checks in
[`plans/acceptance.md`](plans/acceptance.md) pass.

- **In scope, this repository:** 22 (a short hiccup lengthens the "Instagram down" pause).
- **In scope, magnozy-fe (sibling iteration):** 16 and 24 (one hole), 29, 31.
- **Out of scope:** the leftovers and side finds of the re-test; the owner picks from a list afterwards.

## 3. Locked decisions

"Already sent" passes the test of an "Instagram down" stop, overriding D30 of
`fix-automation-delivery-and-builder-2026-12-22-vjpa` for that stop only ([D3](plans/decisions.md)). The link check stays on
the website ([D4](plans/decisions.md)).

## 4. ROUTE

| # | Work item | Kind | Depends on | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| R1 | Bug 22 — "already sent" ends the down stop at its first test | flow | — | AC-22.1–22.3 | see AS-BUILT |
| R2 | Close — every test, lint, type check, review, freeze, pull request | flow | R1 | all | see AS-BUILT |

## 5. Data changes

None: no table, route or job is added, renamed or removed.

## 6. Verification

R1: its own tests, failing before and passing after. Close: every test, lint and type check in both repositories.
