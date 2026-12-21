# KICKOFF — fix-lane-eight-edge-cases-2026-12-21-vkzv

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-eight-edge-cases-2026-12-21-vkzv` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-21 · Intake hash `26af3073c2f1` · Schema-routes — |
| Code base | `fix/lane-eight-edge-cases` at `6d0df65` (= `main`) |
| Date | 2026-12-21 |

## 2. Goal and scope

**Goal.** The server side of Lane 8 of the Round 2 bug run is fixed: a paused automation leaves her next DM to the live ones, a story reply, story mention or shared post nothing else takes reaches the welcome and the catch-all, each story mention and repost gets its own thank-you, a tap on an automation's quick reply is a tap, and every notification link opens the team's own website page.

**In scope:** Round 2 #36 (R1), #46 + #47 (R2), #45 (R3), #41 (R4), #30 server (R5), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website parts of Lane 8 (magnozy-fe's sibling iteration, [D6](plans/decisions.md)); #31 and other lanes; links of notices stored before this change ([D14](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every green row; push once after the freeze; merge on all-green CI.
- [D2](plans/decisions.md): fix · full · both · `fix/lane-eight-edge-cases` · Baseline none · brief · id `vkzv`.
- [D3](plans/decisions.md), [D5](plans/decisions.md): rows in dependency order, one Vitest run at a time on this checkout.
- [D4](plans/decisions.md): the recommended option is taken at every decision, without stops.
- [D6](plans/decisions.md): the website side is magnozy-fe's sibling iteration; this plan owns contract C1.
- [D7](plans/decisions.md): all six server bugs present on `main`; none skipped.
- [D8–D11](plans/decisions.md): skip a paused automation's waiting run · story kinds reach levels 4 and 5 · once key per event with no story id · an automation quick reply is a tap.
- [D12–D14](plans/decisions.md): the server builds team links; contract C1; stored notices unchanged.
- [D15–D18](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)); the plan approved.

## 4. Features and order

No screen features (server only). Flow features:

1. [paused-run-leaves-dm](plans/features/paused-run-leaves-dm/story.md): a paused automation leaves her DM alone.
2. [story-events-fall-through](plans/features/story-events-fall-through/story.md): story kinds reach the welcome and the catch-all.
3. [story-once-key](plans/features/story-once-key/story.md): each story mention / repost gets its own thank-you.
4. [quick-reply-tap](plans/features/quick-reply-tap/story.md): an automation's quick-reply tap is a tap.
5. [team-notification-links](plans/features/team-notification-links/story.md): every notice link opens the team's page (C1).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Automation run: a paused automation's waiting run passes her DM on ([routes-final § 1](plans/routes-final.md), AR1) | background work | none | `/be-worker-complete` | AC1 | Claude | done |
| R2 | Automation run: story reply / mention / shared post reach levels 4 and 5 ([routes-final § 1](plans/routes-final.md), AR2) | background work | none | `/be-worker-complete` | AC2 | Claude | done |
| R3 | Automation run: once key per event when no story id ([routes-final § 1](plans/routes-final.md), AR3) | background work | none | `/be-worker-complete` | AC3 | Claude | done |
| R4 | Instagram webhook: an automation quick-reply payload is a button tap ([routes-final § 2](plans/routes-final.md), WH1) | background work | R1 (same run-engine tests) | `/be-worker-complete` | AC4 | Claude | done |
| R5 | Notification links: team-scoped `action_url` per C1 ([routes-final § 3](plans/routes-final.md), NL1–NL3) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC5 | Claude | done |
| R6 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R5 | flow | R1–R5 | be-kickoff-iteration › Close | AC1–AC5 | Claude | done |

## 6. Requirements index

- [background](plans/requirements/background.md): `background.paused-run-leaves-dm`, `background.story-events-reach-welcome-and-catch-all`, `background.story-once-key-per-event`
- [integrations](plans/requirements/integrations.md): `integrations.automation-quick-reply-tap`
- [notifications](plans/requirements/notifications.md): `notifications.team-page-links`
- [data](plans/requirements/data.md), [access](plans/requirements/access.md), [operations](plans/requirements/operations.md), [files](plans/requirements/files.md), [quality](plans/requirements/quality.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `frozen`. Then the push, the pull request and the merge on all-green CI ([D1](plans/decisions.md)).
