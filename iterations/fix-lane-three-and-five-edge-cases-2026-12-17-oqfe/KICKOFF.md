# KICKOFF — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-three-and-five-edge-cases-2026-12-17-oqfe` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-17 · Intake hash `f3361aea97b8` · Schema-routes — |
| Code base | `claude/affectionate-cori-hbxeie` at `2b74e80` (`main` `f8545ab` + Lane 1, albetrios/magnozy-be#63 at `6da2086`) |
| Date | 2026-12-17 |

## 2. Goal and scope

**Goal.** Lanes 3 and 5 of the 16 Dec edge-case bug run are fixed on the server: framework errors and impossible short-link codes get the normal error, automations go live only with content that can be sent and their keywords match emoji and accents, an empty or invisible team reply gets its own 400, tags ignore capitals on add and remove and refuse over-long names, a wrong code while signed in never answers 401, a file a logo or profile photo uses can't be deleted, and the pause text says waiting messages wait.

**In scope:** Lane 3 — #22 (R1), #14 #49 #50 (R2), #40 (R3), #36 #37 (R4), #5 (R5), #12 (R6), #48 (R7); Lane 5 — #28 (R8), #38 #39 (R9), #52 (R10); as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): Lanes 1, 2, 4 and 6 (each its own iteration; #53 of Lane 6 shares `automation.validator.ts` with R2 and R10), #3 #4 #18 (dropped by the owner), the website side of #5 #48 and all of #54 #55 (magnozy-fe's sibling iteration, [D2](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every merged row; before every push merge `origin/main` and Lane 1's branch; a draft PR that carries Lane 1 until #63 merges; merge into `main` only after #63, on all green.
- [D2](plans/decisions.md): fix · full · both · `claude/affectionate-cori-hbxeie` · Baseline none · brief.
- [D3](plans/decisions.md): parallel lanes, at most 3 workers; a Lane 5 row starts the moment its Lane 3 parents are merged into the iteration branch.
- [D4](plans/decisions.md): the recommended option is taken at every decision, without stops.
- [D6](plans/decisions.md): the Lane 5 → Lane 3 map — R8 ← R1 · R9 ← R3 + R4 · R10 ← R2 (and magnozy-fe's reply-box row ← R3).
- [D7–D19](plans/decisions.md): router errors 404 / 400 in the normal shape · emoji keywords match · NFC everywhere · two team-reply messages · tag spellings under the account lock, no migration · remove ignores capitals · 400 / 404 for codes, never 401 · 409 for a file in use · pause text only · 404 for impossible link codes · 400 for long tag names · `isBlankText` reused · a linkless card button refused.
- [D20–D26](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features on this side. Flow features; the order is the ROUTE's dependency order:

1. [clear-error-answers](plans/features/clear-error-answers/story.md): framework errors and impossible link codes get the normal error (R1, R8).
2. [automation-go-live-and-matching](plans/features/automation-go-live-and-matching/story.md): only sendable content goes live; keywords match emoji and accents (R2, R7, R10).
3. [inbox-text-checks](plans/features/inbox-text-checks/story.md): empty and invisible team replies and saved replies get a clear 400 (R3, R9).
4. [contact-tag-spellings](plans/features/contact-tag-spellings/story.md): one tag per spelling, remove ignores capitals, names over 50 refused (R4, R9).
5. [signed-in-code-errors](plans/features/signed-in-code-errors/story.md): a wrong code while signed in never answers 401 (R5).
6. [upload-in-use](plans/features/upload-in-use/story.md): a file a logo or profile photo uses can't be deleted (R6).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Lane 3 #22 — router (framework) errors in the normal shape with a request id; too-long path parameter 404 ([routes-final § 1](plans/routes-final.md), FE1–FE2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC1 | lane `framework-errors` | done |
| R2 | Lane 3 #14 #49 #50 — card button name length at go-live; emoji / symbol exact keywords match; NFC matching ([routes-final § 2](plans/routes-final.md), AU1–AU3) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC2–AC4 | lane `automation` | done |
| R3 | Lane 3 #40 — empty team reply: its own "write a message first" 400 ([routes-final § 3](plans/routes-final.md), IM1) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC5 | lane `inbox-text` | done |
| R4 | Lane 3 #36 #37 — tag spellings: one spelling per save and across concurrent saves (account tag lock), remove ignores capitals, single and bulk ([routes-final § 4](plans/routes-final.md), CT1–CT2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC6–AC7 | lane `contact-tags` | done |
| R5 | Lane 3 #5 — signed-in MFA enrol confirm / method remove and email-change confirm: 400 wrong code, 404 method gone, never 401; one try per wrong email-change code ([routes-final § 5](plans/routes-final.md), AM1–AM2) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC8 | lane `auth-codes` | done |
| R6 | Lane 3 #12 — upload delete refused 409 while a team logo or profile photo uses it ([routes-final § 6](plans/routes-final.md), UP1) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC9 | lane `upload-in-use` | done |
| R7 | Lane 3 #48 — pause "keep" route text: waiting messages wait until live again ([routes-final § 2](plans/routes-final.md), AU4) | sub-domain | none | `/be-build-requirement` (CHANGE) + `pnpm docs:all` | AC10 | lane `automation` | done |
| R8 | Lane 5 #28 — every impossible short-link code answers 404 "link not found" ([routes-final § 7](plans/routes-final.md), TL1) | sub-domain | R1 | `/be-build-requirement` (CHANGE) | AC11 | lane `framework-errors` | done |
| R9 | Lane 5 #38 #39 — tag name over 50 refused (no cut); team reply, saved reply and tag of invisible characters refused with `isBlankText` ([routes-final § 3–4](plans/routes-final.md), IM2, CT3–CT4) | sub-domain | R3, R4 | `/be-build-requirement` (CHANGE) | AC12–AC13 | lane `contact-tags` | done |
| R10 | Lane 5 #52 — go-live refuses an invisible-only public reply (`isBlankText`) and a card button with a name and no link ([routes-final § 2](plans/routes-final.md), AU5) | sub-domain | R2 | `/be-build-requirement` (CHANGE) | AC14 | lane `automation` | done |
| R11 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R10 | flow | R1–R10 | be-kickoff-iteration › Close | AC1–AC14 | lane A | done |

## 6. Requirements index

- [operations](plans/requirements/operations.md): `operations.error-shape-everywhere`, `operations.team-reply-empty-message`, `operations.invisible-text-is-blank`, `operations.tag-name-length-refused`, `operations.tag-remove-ignores-capitals`, `operations.signed-in-code-never-signs-out`, `operations.pause-text-matches-behaviour`
- [data](plans/requirements/data.md): `data.one-tag-per-spelling`
- [background](plans/requirements/background.md): `background.keywords-match-emoji-and-accents`
- [integrations](plans/requirements/integrations.md): `integrations.go-live-content-sendable`
- [files](plans/requirements/files.md): `files.in-use-not-deletable`
- [quality](plans/requirements/quality.md): `quality.impossible-ids-are-not-found`
- [access](plans/requirements/access.md), [notifications](plans/requirements/notifications.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None. [D5](plans/decisions.md) (database tests on the main checkout after each merge) is the owner's rule.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched. Lane 1's iteration (`fix-lane-one-edge-cases-2026-12-17-rksc`) is carried on this branch until albetrios/magnozy-be#63 merges; it is not edited here.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; the iteration frozen.

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen). R1 touches `src/shared/` (on the escalation list), so the selection would run everything; per the owner ([D3](plans/decisions.md)) the local run is the narrow set each row reaches — its sub-domain's unit, integration and e2e tests, `src/tests/global`, and `pnpm test:rls-role <paths>` for the touched domains — and the pull request's CI runs the full suite. Route descriptions change (R5, R6, R7, R3), so `pnpm docs:all` runs before the Close. The Close writes the test report (`pnpm iteration:test-report`).
