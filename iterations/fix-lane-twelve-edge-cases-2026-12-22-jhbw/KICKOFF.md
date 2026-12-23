# KICKOFF — fix-lane-twelve-edge-cases-2026-12-22-jhbw

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-twelve-edge-cases-2026-12-22-jhbw` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-22 · Intake hash `c5237d8455bf` · Schema-routes — |
| Code base | `fix/lane-twelve-edge-cases` at `f2d4058` (= `main` `a891672` + the commit opening this iteration) |
| Sibling | magnozy-fe `fix-lane-twelve-edge-cases-2026-12-22-jhbw` (`--both`); this plan owns the contract C1–C4 ([routes-final.md](plans/routes-final.md)) |
| Date | 2026-12-22 |

## 2. Goal and scope

**Goal.** The server side of Lane 12 of the Round 3 bug run is fixed: a late Instagram answer confirms our reply instead of making a copy, a customer's heart shows on the message she hearted (and the list names the emoji), a photo sent from the Instagram app keeps its photo, and a story reply keeps the story's picture.

**In scope:** Round 3 #1 (R1), the server part of #4 (R2), #6 (R3) and #9 (R4), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website parts of Lane 12 — #2, #3, #5, #7, #8, #10 and the website part of #4 (magnozy-fe's sibling iteration, [D6](plans/decisions.md)); taking a reaction back (`unreact`), bugs 11–14 and every other bug of the run ([D10](plans/decisions.md)); other lanes ([D9](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every green row; push once after the freeze — the lead session pushes, opens the PR and merges on all-green CI.
- [D2](plans/decisions.md): fix · full · `--both` · `fix/lane-twelve-edge-cases` · Baseline none · brief · id `jhbw`.
- [D3](plans/decisions.md): one row at a time in dependency order, no stops (the rows share the conversation-message service and repository and the one local test database); the lead may run review agents in parallel; each row commits when green.
- [D4](plans/decisions.md): the recommended option is taken at every decision, without stops (the owner's standing instruction for this lane).
- [D5](plans/decisions.md): all four server bugs present on `main` `a891672`; none skipped.
- [D6](plans/decisions.md): the website side is magnozy-fe's sibling iteration; this plan owns the contract C1–C4.
- [D7](plans/decisions.md): only the tests the changes reach, never the whole suite locally; PR CI runs the full suite. [D8](plans/decisions.md): database tests on this checkout, one Vitest run at a time.
- [D9](plans/decisions.md): no shared tracker and no other running lanes given; the lead keeps one session tracker; other lanes' bugs are never fixed here. [D10](plans/decisions.md): `unreact`, bugs 11–14 and every other bug out of scope.
- [D11](plans/decisions.md): the route review has one section per contract item.
- [D12–D14](plans/decisions.md) (#1): a late echo confirms a reply `failed` with a maybe-delivered reason (the one list, moved to the constants), matched by time and by looking like the reply; the reply `sent` with the accepted-reply change once, never an Instagram-app copy or take.
- [D15–D17](plans/decisions.md) (#4): a message's `reaction` is her newest reaction to it, read by a second bounded query (page and route 166); a reaction's preview is its emoji, written at intake, no backfill.
- [D18–D19](plans/decisions.md) (#6): the one echo reader reads the echo's files and kind; the Instagram-app write stores them and asks for the same after-commit copy; the upkeep sweep stays for her messages.
- [D20](plans/decisions.md) (#9): the story is the story reply's first attachment, type `story_reply`, the story mention's shape.
- [D21–D24](plans/decisions.md): the route review, every section confirmed ([routes-final.md](plans/routes-final.md)). [D25](plans/decisions.md): the plan approved on the owner's standing go.

## 4. Features and order

No screen features (server only). Flow features, each independent:

1. [late-echo-confirms-reply](plans/features/late-echo-confirms-reply/story.md): a late echo confirms our reply (C1).
2. [reaction-on-message](plans/features/reaction-on-message/story.md): her heart on the message she hearted; the emoji in the list (C2).
3. [instagram-app-files](plans/features/instagram-app-files/story.md): a photo from the Instagram app keeps its photo (C3).
4. [story-reply-picture](plans/features/story-reply-picture/story.md): a story reply keeps the story's picture (C4).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Instagram conversation message — the late echo of a team reply: the maybe-delivered list in the constants, `matchTeamReplyEcho` also confirms a failed maybe-delivered reply the echo looks like ([routes-final § 1](plans/routes-final.md), TE1–TE3, TEC1–TEC5, #1) | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-sql-design-guard` | AC1 | Claude | done |
| R2 | Instagram conversation message and conversation — her reaction: the page's bounded reaction read, the serializer, route 166, the reaction's preview at intake ([routes-final § 2](plans/routes-final.md), RE1–RE4, REC1–REC6, #4) | sub-domain | none | `/be-route-complete` + `be-sql-design-guard` | AC2 | Claude | done |
| R3 | Instagram conversation message and webhook — the Instagram app's files: the echo message reader, the write's files and kind, the after-commit copy ([routes-final § 3](plans/routes-final.md), AF1–AF3, AFC1–AFC6, #6) | sub-domain | none (built after R1: both change `recordInstagramAppMessage`, [D3](plans/decisions.md)) | `/be-worker-complete` | AC3 | Claude | done |
| R4 | Instagram webhook — the story a reply answers: `reply_to.story.url` as the first attachment ([routes-final § 4](plans/routes-final.md), SR1, SRC1–SRC3, #9) | sub-domain | none (built after R3: both change the webhook message reader, [D3](plans/decisions.md)) | `/be-build-requirement` (CHANGE) | AC4 | Claude | done |
| R5 | Acceptance: `plans/acceptance.md`, the tests the changes reach across R1–R4 | flow | R1–R4 | be-kickoff-iteration › Close | AC1–AC4 | Claude | done |

## 6. Requirements index

- [integrations](plans/requirements/integrations.md): `integrations.late-echo-confirms-team-reply`
- [operations](plans/requirements/operations.md): `operations.message-shows-her-reaction`, `operations.reaction-preview-in-list`
- [files](plans/requirements/files.md): `files.instagram-app-message-files`, `files.story-reply-keeps-story`
- [access](plans/requirements/access.md), [background](plans/requirements/background.md), [data](plans/requirements/data.md), [notifications](plans/requirements/notifications.md), [quality](plans/requirements/quality.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; `plans/pending-and-deferred.md` completed; the Close gates green; `plans/test-report.md` and its log row written; Status `done`, then `frozen` before the push. The push, the pull request and the merge are the lead session's ([D1](plans/decisions.md)).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen): every row touches `src/domains/app/` only (the instagram-conversation, instagram-conversation-message and instagram-webhook sub-domains), plus, where a field's description changes, the OpenAPI response map under `tooling/openapi/` — none of it on the escalation list, so the selection stays narrow and no full run is planned locally ([D7](plans/decisions.md)). Each row runs its narrow set — its sub-domain's unit, unit-db, integration and e2e tests the change reaches and `src/tests/global` — plus the application-role run of the touched domains at Close (`pnpm test:rls-role:changed`); the pull request's CI runs the full suite. The Close writes the test report (`pnpm iteration:test-report`).
