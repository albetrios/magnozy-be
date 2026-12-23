# KICKOFF — fix-inbox-truth-and-handover-2026-12-23-tmjn

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-inbox-truth-and-handover-2026-12-23-tmjn` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-23 · Intake hash `f1fc2eb23cfc` · Schema-routes — |
| Code base | `fix/inbox-truth-and-handover` at `9bd38f8` (= `main`) |
| Date | 2026-12-23 |

## 2. Goal and scope

**Goal.** The inbox shows what really happened, and a chat is never stuck behind a reply that failed or a teammate who may not answer.

**In scope:** bugs #1 to #6 (R1–R6), as [BRIEF.md](intake-files/BRIEF.md) states them. The website's parts of bugs #2 and #3 are in the sibling iteration.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): every other bug; the words of old button messages ([D16](plans/decisions.md)); a suspended member's chats ([D13](plans/decisions.md)); the unread count after an unsend ([D10](plans/decisions.md)).

## 3. Locked decisions

- [D1–D3](plans/decisions.md): one push after the freeze; fix · full · both; no stops.
- [D4–D5](plans/decisions.md): all six present; #1 → #2 → #3 → #4, #5 after #2, #6 alone.
- [D6–D7](plans/decisions.md): an echo is told by id, then words, else read again.
- [D8–D10](plans/decisions.md): `last_message.is_unsent`; old lines corrected once; the unread count stays.
- [D11](plans/decisions.md), [D19](plans/decisions.md): links for the two message purposes only, on the message list only.
- [D12](plans/decisions.md): the automation stops when the reply is taken.
- [D13–D15](plans/decisions.md): losing the right to answer releases; only who may answer holds.
- [D16](plans/decisions.md): old button messages stay. [D17](plans/decisions.md): the tests the change can reach. [D18](plans/decisions.md): the route review is final.

## 4. Features and order

No screen features. Flow features, in order: [owner-message-kept](plans/features/owner-message-kept/story.md) (bug #1), [list-follows-changes](plans/features/list-follows-changes/story.md) (bug #2), [team-file-shown](plans/features/team-file-shown/story.md) (bug #3), [failed-reply-changes-nothing](plans/features/failed-reply-changes-nothing/story.md) (bug #4), [no-chats-for-viewer](plans/features/no-chats-for-viewer/story.md) (bug #5), [button-text-kept](plans/features/button-text-kept/story.md) (bug #6).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Bug #1: an echo is ours only by its id or its words ([routes-final § 1](plans/routes-final.md), IE1–IE2) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-workers-events` | AC1–AC2 | Claude | done |
| R2 | Bug #2: the list line follows an unsend and an edit ([§ 1](plans/routes-final.md), IL1–IL2) | sub-domain | R1 | `/be-build-requirement` (CHANGE) + `be-db-migration-maintainer` | AC3–AC4 | Claude | done |
| R3 | Bug #3: a team file has a viewing link ([§ 1](plans/routes-final.md), IF1) | sub-domain | R2 | `/be-build-requirement` (CHANGE) | AC5 | Claude | done |
| R4 | Bug #4: only a reply Instagram took stops the automation ([§ 1](plans/routes-final.md), IH1) | sub-domain | R3 | `/be-build-requirement` (CHANGE) | AC6–AC7 | Claude | in progress |
| R5 | Bug #5: a member who may not answer holds no chat ([§ 1](plans/routes-final.md) IT1, [§ 2](plans/routes-final.md) MR1) | sub-domain | R2 | `/be-build-requirement` (CHANGE) | AC8–AC9 | Claude | in progress |
| R6 | Bug #6: a button message keeps its words ([§ 3](plans/routes-final.md), IS1) | sub-domain | none | `/be-build-requirement` (CHANGE) | AC10 | Claude | in progress |
| R7 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R6 | flow | R1–R6 | be-kickoff-iteration › Close | AC1–AC10 | Claude | open |

## 6. Requirements index

- [access](plans/requirements/access.md): `access.holder-may-answer`
- [background](plans/requirements/background.md): `background.failed-reply-changes-nothing`
- [data](plans/requirements/data.md): `data.list-follows-changes`, `data.button-text-kept`
- [files](plans/requirements/files.md): `files.team-file-shown`
- [integrations](plans/requirements/integrations.md): `integrations.owner-message-kept`
- [notifications](plans/requirements/notifications.md): n/a
- [operations](plans/requirements/operations.md): n/a
- [quality](plans/requirements/quality.md): n/a
- [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; Status `done`, then `frozen`; then one push ([D1](plans/decisions.md)).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Each row has a test that fails before its change and passes after. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen); no row touches code on the escalation list, except the migration, which counts for the domain that owns its table. The Close writes the test report (`pnpm iteration:test-report`).
