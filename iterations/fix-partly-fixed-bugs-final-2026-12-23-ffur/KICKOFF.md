# KICKOFF — fix-partly-fixed-bugs-final-2026-12-23-ffur

## 1. Header

Iteration `fix-partly-fixed-bugs-final-2026-12-23-ffur` · Process **lite** · Both repositories · Baseline `none` · no drop
placed (planned from the owner's prompt of 2026-12-23) · Branch `fix/r2-partly-final` from `main` `789b9e7` · 2026-12-23.

## 2. Goal and scope

A live QA re-test found the cases that five "partly fixed" bugs still miss. Every case is fixed here; a bug is done only
when all its checks in [`plans/acceptance.md`](plans/acceptance.md) pass.

- **In scope, this repository:** 35 (hidden hello), 46 (welcome), 30 (three emails without a button), 51 (export headers).
- **In scope, magnozy-fe (sibling iteration):** 30 (old short links), 62 (Inbox list on return), 35 (checks), and round 3
  bug 5 (phone media view).
- **Out of scope:** anything outside these bugs; a pull request and a merge (D2).

## 3. Locked decisions

The owner overrides D5, D6, D7, D9 and D14 of `fix-partly-fixed-bugs-2026-12-22-gsei` and its follow-up P4 for these bugs
only ([D1](plans/decisions.md)). The hello rule is an allow list ([D3](plans/decisions.md)); the welcome is one new fact on
her activity row ([D6](plans/decisions.md)); the export header is the name the app shows ([D9](plans/decisions.md)).

## 4. ROUTE

| # | Work item | Kind | Depends on | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| R1 | Bug 35 — hello only where the builder shows the step; writes store it off; data fix with counts | flow + migration | — | AC-35.1–35.5 | see AS-BUILT |
| R2 | Bug 46 — `welcome_closed_at` on `app.contact_activities`, back-fill, intake and run engine | table + flow | — | AC-46.1–46.4 | see AS-BUILT |
| R3 | Bug 30 — the three member emails carry a full link and a button | flow | — | AC-30.2, 30.3 | see AS-BUILT |
| R4 | Bug 51 — property names as export headers | flow | — | AC-51.1, 51.2 | see AS-BUILT |
| R5 | Close — every test, lint, type check, review, freeze, push | flow | R1–R4 | all | see AS-BUILT |

Rows R1–R4 touch separate files and run in parallel lanes.

## 5. Data changes

- `app.automations`: `steps.hello.on` → `false` on every row whose start shows no hello step (count before and after raised
  as notices). No column changes.
- `app.contact_activities.welcome_closed_at` (new, nullable): when the welcome was settled for her. Back-filled so nobody
  the account already talks with gets a late welcome.
- No route is added, renamed or removed.

## 6. Verification

Each row: its own tests, failing before and passing after. Close: every test, lint and type check in both repositories and
the website build.
