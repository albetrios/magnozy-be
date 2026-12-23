# KICKOFF — fix-lane-fifteen-edge-cases-2026-12-23-ayen

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-fifteen-edge-cases-2026-12-23-ayen` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-23 · Intake hash `39ab05597146` · Schema-routes — |
| Code base | `fix/lane-fifteen-edge-cases` at `9bd38f8` (= `main`) |
| Date | 2026-12-23 |

## 2. Goal and scope

**Goal.** An automation is called stopped when it is stopped, never because of one person, and its problem says why.

**In scope:** Round 3 #28 (R1), #25 server part (R2), #29 server part (R3), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website parts (magnozy-fe's sibling iteration), every other bug, a count of people on the row ([D6](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md)–[D3](plans/decisions.md): commit per green row, push after the freeze, server first; fix · full · both; all three present.
- [D4](plans/decisions.md), [D5](plans/decisions.md): endings about the person are left out; three runs.
- [D7](plans/decisions.md)–[D9](plans/decisions.md): the stop is read into the health served; no second problem; not counted as live.
- [D10](plans/decisions.md), [D11](plans/decisions.md): reasons in the detail; the notice opens the automation.
- [D12](plans/decisions.md): the route review and the plan approved.

## 4. Features and order

No screen features (server only). Flow features: [person-never-stops](plans/features/person-never-stops/story.md), [stop-reads-as-stopped](plans/features/stop-reads-as-stopped/story.md), [problem-says-why](plans/features/problem-says-why/story.md).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | #28 — endings about the person are left out; three runs before "stopped" ([routes-final § 1](plans/routes-final.md), HP-A) | background work | none | `/be-worker-complete` | AC1 | Claude | done |
| R2 | #25 — a refused-text stop reads as stopped everywhere and opens no second problem ([routes-final](plans/routes-final.md), HP-B, AU-A, AU-B) | sub-domain | R1 (one evaluation) | `/be-build-requirement` (CHANGE) | AC2 | Claude | done |
| R3 | #29 — reasons in the detail; the notice opens the automation ([routes-final § 1](plans/routes-final.md), HP-C, HP-D) | sub-domain | R1 (one fact read) | `/be-build-requirement` (CHANGE) | AC3 | Claude | done |
| R4 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R3 | flow | R1–R3 | be-kickoff-iteration › Close | AC1–AC3 | Claude | open |

## 6. Requirements index

- [background](plans/requirements/background.md): `background.person-never-stops`
- [operations](plans/requirements/operations.md): `operations.stop-reads-as-stopped`
- [notifications](plans/requirements/notifications.md): `notifications.problem-says-why`
- [access](plans/requirements/access.md), [data](plans/requirements/data.md), [files](plans/requirements/files.md), [integrations](plans/requirements/integrations.md), [quality](plans/requirements/quality.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER

none.

## 8. Standing deviations

none — Baseline none.

## 9. Definition of done

Every row done with its `AS-BUILT.md` entry, each with a test that failed before the fix; the Close gates green (`pnpm ci:local --selected`, the application-role tests, SonarQube, `/be-pre-merge-review`); `plans/acceptance.md` complete; Status done, then frozen.

## 10. Verification

`pnpm test:select --run` per row and at Close; no file on the escalation list is planned, so the selection stays narrow.
