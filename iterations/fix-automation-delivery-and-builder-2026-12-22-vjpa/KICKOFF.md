# KICKOFF — fix-automation-delivery-and-builder-2026-12-22-vjpa

## 1. Header

| Field     | Value                                                                                                                                            |
| --------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Iteration | `fix-automation-delivery-and-builder-2026-12-22-vjpa`                                                                                            |
| Mode      | initial (Baseline none)                                                                                                                          |
| Intake    | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-22 · Intake hash `99a7112eac13` · Schema-routes — |
| Code base | `fix/automation-delivery-and-builder` at `19825ad` (= `main`)                                                                                    |
| Date      | 2026-12-22                                                                                                                                       |

## 2. Goal and scope

**Goal.** An Instagram hiccup, a pause of the DMs, an owner's edit and a person's second comment no longer leave anyone without their answer, and an automation moved off one post saves and goes live.

**In scope:** Round 3 #22 (R1), #23 (R2), #21 (R3), #15 (R4), #17 server part (R5), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website parts (magnozy-fe's sibling iteration), every other bug, the sending safety switch.

## 3. Locked decisions

- [D1](plans/decisions.md)–[D4](plans/decisions.md): commit per green row, push once, server first; fix · full · both; all ten bugs present; the owner's order plus #17 after #21.
- [D5](plans/decisions.md), [D6](plans/decisions.md): "already sent" is sent after our own unclear try, else a duplicate; the two known codes.
- [D7](plans/decisions.md): comment lanes give way only to a DM that can go now.
- [D8](plans/decisions.md)–[D10](plans/decisions.md): a removed step ends only who waited for it; people stuck earlier are freed when they come back.
- [D11](plans/decisions.md), [D12](plans/decisions.md): a second comment replaces only when the new first DM can go now, as the sending port answers.
- [D13](plans/decisions.md): contract C1 — a target the scope does not use is forgotten.
- [D14](plans/decisions.md)–[D18](plans/decisions.md): nothing to ask; the route review and the plan approved.

## 4. Features and order

No screen features (server only). Flow features:

1. [already-replied-is-sent](plans/features/already-replied-is-sent/story.md)
2. [stopped-lane-holds-nobody](plans/features/stopped-lane-holds-nobody/story.md)
3. [removed-step-ends-its-runs](plans/features/removed-step-ends-its-runs/story.md)
4. [second-comment-keeps-first-button](plans/features/second-comment-keeps-first-button/story.md)
5. [leftover-target-forgotten](plans/features/leftover-target-forgotten/story.md)

Lanes: **sending** (R1 → R2) and **runs** (R3 → R4) in parallel; **target** (R5) once R3 is done.

## 5. ROUTE

| #   | Work item                                                                                                                                               | Kind            | Depends on       | Skill/driver                     | Acceptance | Assignee | Status  |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- | ---------------- | -------------------------------- | ---------- | -------- | ------- |
| R1  | #22 — "already sent to this comment" is sent or a duplicate, never a permission problem ([routes-final § 3](plans/routes-final.md), IS1)                | background work | none             | `/be-worker-complete`            | AC1        | Claude   | done        |
| R2  | #23 — comment lanes give way only to a DM that can go now ([routes-final § 3](plans/routes-final.md), IS2)                                              | background work | R1               | `/be-worker-complete`            | AC2        | Claude   | done |
| R3  | #21 — a live edit ends the runs waiting for what it removed; a run with nothing left never blocks ([routes-final § 1](plans/routes-final.md), AR1, AR2) | background work | none             | `/be-worker-complete`            | AC3        | Claude   | done        |
| R4  | #15 — a second comment keeps the first button unless the new DM can go now ([routes-final § 1](plans/routes-final.md), AR3)                             | background work | R3               | `/be-worker-complete`            | AC4        | Claude   | done        |
| R5  | #17 (server) — a target id the scope does not use is forgotten, C1 ([routes-final § 2](plans/routes-final.md), AU1)                                     | sub-domain      | R3 (one service) | `/be-build-requirement` (CHANGE) | AC5        | Claude   | done        |
| R6  | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R5                                                                                      | flow            | R1–R5            | be-kickoff-iteration › Close     | AC1–AC5    | Claude   | in progress |

## 6. Requirements index

- [background](plans/requirements/background.md): `background.stopped-lane-holds-nobody`, `background.removed-step-ends-its-runs`, `background.second-comment-keeps-first-button`
- [integrations](plans/requirements/integrations.md): `integrations.already-replied-is-sent`
- [data](plans/requirements/data.md): `data.leftover-target-forgotten`
- [access](plans/requirements/access.md), [files](plans/requirements/files.md), [notifications](plans/requirements/notifications.md), [operations](plans/requirements/operations.md), [quality](plans/requirements/quality.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER

- [D6](plans/decisions.md): Instagram's exact code — default taken, tracked in [pending-and-deferred](plans/pending-and-deferred.md) P1.

## 8. Standing deviations

none — Baseline none.

## 9. Definition of done

Every row done with its `AS-BUILT.md` entry, each with a test that failed before the fix; the Close gates green (`pnpm ci:local --selected`, the application-role tests, SonarQube, `/be-pre-merge-review`); `plans/acceptance.md` complete; Status done, then frozen.
