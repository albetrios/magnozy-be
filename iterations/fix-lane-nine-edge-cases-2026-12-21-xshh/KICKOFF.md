# KICKOFF — fix-lane-nine-edge-cases-2026-12-21-xshh

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-nine-edge-cases-2026-12-21-xshh` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-21 · Intake hash `6cf1133a2180` · Schema-routes — |
| Code base | `fix/lane-nine-edge-cases` at `d66d0a8` (= `main`) |
| Sibling | magnozy-fe `fix-lane-nine-edge-cases-2026-12-21-xshh` (the website side, rows F1–F14) |
| Date | 2026-12-21 |

## 2. Goal and scope

**Goal.** The server side of Lane 9 of the Round 2 bug run is fixed: an engagement rule keeps its time window and can ask "gave details", a tag name holds one space between words, a leading `@` is dropped from the audience and inbox searches, a removed member's chats are released and their held automation messages sent, and an inbox whose device clock runs ahead reloads instead of going quiet.

**In scope:** #52 server (R3), #56 server (R2), #57 server (R1), #58 (R4), #65 (R5), #64 (R6), as [BRIEF.md](intake-files/BRIEF.md) states them, and the contract C1–C5 the website builds against ([routes-final.md](plans/routes-final.md)).

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): the website rows of Lane 9 — #50 #51 #53 #54 #55 #59 #60 #61 #62 #63 and the website halves of #52 #56 #57 (magnozy-fe's sibling iteration, [D6](plans/decisions.md), [D8](plans/decisions.md)); a suspended member's holds ([D19](plans/decisions.md)); rewriting saved data ([D13](plans/decisions.md), [D18](plans/decisions.md)); other lanes.

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every green row; push once after the freeze — the lead session pushes, opens the PR and merges on all-green CI; magnozy-be before magnozy-fe.
- [D2](plans/decisions.md): fix · full · both repositories · `fix/lane-nine-edge-cases` · Baseline none · brief · id `xshh`.
- [D3](plans/decisions.md): rows in dependency order in two parallel lanes on disjoint files — BE-A (R1 → R2 → R3), BE-B (R4 → R5 → R6) — in git worktrees; each green row merged into the branch at once; R7 the lead's.
- [D4](plans/decisions.md): the recommended option is taken at every decision, without stops.
- [D5](plans/decisions.md): database-backed tests one Vitest run at a time across both lanes.
- [D6](plans/decisions.md): the website side is magnozy-fe's sibling iteration; this plan owns the contract C1–C5.
- [D7](plans/decisions.md): all six server bugs present on `main`; none skipped. [D8](plans/decisions.md): no server change for #50 #51 #53 #54 #55 #59 #60 #61 #62 #63 (the export stays Owner and Admin).
- [D9–D11](plans/decisions.md): C1 — `days` and `gave_details` on the `automation` condition; `days` refused with the other states; `days` bounds when she gave her details.
- [D12–D14](plans/decisions.md): C4 — one space in a tag name everywhere; no data migration; filter and condition values as typed.
- [D15–D16](plans/decisions.md): C2 — one `dropLeadingAt`, after the length check for both searches, and every hand-written strip moved to it.
- [D17–D19](plans/decisions.md): C5 — the existing leave-step port wired in both composition roots; `take` unchanged and no migration; a suspended member's holds deferred.
- [D20](plans/decisions.md): C3 — a future `since` asks for a full reload, no tolerance.
- [D21–D24](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)).
- [D25](plans/decisions.md): local runs only what the change reaches; the PR's CI runs the full suite.

## 4. Features and order

No screen features (server only). Flow features, in ROUTE order:

1. [audience-search-at](plans/features/audience-search-at/story.md): `@handle` finds the contact (C2).
2. [tag-name-one-space](plans/features/tag-name-one-space/story.md): one space in a tag name (C4).
3. [engagement-rule-window](plans/features/engagement-rule-window/story.md): `days` and "gave details" on engagement rules (C1).
4. [ended-membership-releases-chats](plans/features/ended-membership-releases-chats/story.md): a membership's ending releases its chats and wakes their held messages (C5).
5. [inbox-search-at](plans/features/inbox-search-at/story.md): `@name` finds the conversation (C2).
6. [future-cursor-reloads](plans/features/future-cursor-reloads/story.md): a cursor ahead of the server asks for a reload (C3).

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | #57 (C2) — `dropLeadingAt` in `validation.util.ts`; the contacts search `q` drops one leading `@` after its length check; the contact `username` filter, the segment `username` condition and every other hand-written strip use the helper ([routes-final § 1](plans/routes-final.md), CS1–CS2, CSC1; [D16](plans/decisions.md)) · lane BE-A | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-api-contract-guard` | AC3 | Claude | planned |
| R2 | #56 (C4) — tag names collapse white space: the tag-name schema, `normalizeContactTag`, `contactTagKey`; the four tag-name route descriptions ([routes-final § 1](plans/routes-final.md), CT1–CT2, CTC1) · lane BE-A | sub-domain | R1 (`contact.dto.ts`) | `/be-build-requirement` (CHANGE) | AC2 | Claude | planned |
| R3 | #52 (C1) — the segment `automation` condition: `days` and `gave_details`; `days` refused with the other states; the conditions description and the OpenAPI document ([routes-final § 2](plans/routes-final.md), SA1–SA4, SAC1–SAC2) · lane BE-A | sub-domain | R1 (`broadcast-segment-condition.dto.ts`) | `/be-route-complete` + `be-i18n-message-guard` | AC1 | Claude | planned |
| R4 | #58 (C5) — a membership's ending releases the conversations it holds in the same transaction and wakes their held messages after the commit: the leave-step port takes the scope, the conversation service's `releaseEndedMembership`, wired in both composition roots ([routes-final § 3](plans/routes-final.md) IC1, ICC1; [§ 4](plans/routes-final.md) MS1, MSC1–MSC2) · lane BE-B | sub-domain | none | `/be-build-requirement` (CHANGE) + `be-rls-tenant-isolation-guard` + `be-workers-events` | AC4 | Claude | planned |
| R5 | #65 (C2) — the conversations search `q` drops one leading `@` after its length check; the list route's description ([routes-final § 3](plans/routes-final.md), IC2, ICC2) · lane BE-B | sub-domain | R1 (the helper), R4 (lane order) | `/be-route-complete` | AC6 | Claude | planned |
| R6 | #64 (C3) — a changes `since` later than the server's now answers a full reload with `next_since` = the server's now; the changes route's description ([routes-final § 3](plans/routes-final.md), IC3, ICC3) · lane BE-B | sub-domain | R4 (`instagram-conversation.service.ts`), R5 (`instagram-conversation.routes.ts`) | `/be-route-complete` | AC5 | Claude | planned |
| R7 | Acceptance and Close: `plans/acceptance.md`; `pnpm ci:local --selected`, the application-role run, `pnpm sonar:scan`, `/be-pre-merge-review`, the frontend route map, `pnpm iteration:test-report` | flow | R1–R6 | be-kickoff-iteration › Close | AC1–AC6 | Claude | planned |

## 6. Requirements index

- [data](plans/requirements/data.md): `data.tag-name-single-space`
- [operations](plans/requirements/operations.md): `operations.segment-automation-days`, `operations.segment-gave-details`, `operations.contact-search-drops-at`, `operations.conversation-search-drops-at`, `operations.membership-end-releases-conversations`
- [background](plans/requirements/background.md): `background.release-wakes-held-messages`
- [realtime](plans/requirements/realtime.md): `realtime.future-cursor-full-reload`
- [access](plans/requirements/access.md), [files](plans/requirements/files.md), [integrations](plans/requirements/integrations.md), [notifications](plans/requirements/notifications.md), [quality](plans/requirements/quality.md): n/a

| Requirement | ROUTE row |
| --- | --- |
| `operations.contact-search-drops-at` | R1 |
| `data.tag-name-single-space` | R2 |
| `operations.segment-automation-days`, `operations.segment-gave-details` | R3 |
| `operations.membership-end-releases-conversations`, `background.release-wakes-held-messages` | R4 |
| `operations.conversation-search-drops-at` | R5 |
| `realtime.future-cursor-full-reload` | R6 |

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done` (or `deferred` with a recorded decision); `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; `plans/pending-and-deferred.md` current; the Close gates green; `plans/test-report.md` and its log row written; Status `frozen`. The push, the pull request and the merge are the lead session's ([D1](plans/decisions.md)).

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md` (AC1–AC6). Tests are chosen by the change (be-kickoff-iteration › How tests are chosen): each row runs the tests its change can reach — its sub-domains' unit, integration and e2e tests and the policy tests its files reach (the snake_case body keys, the VERIFIED-scope allow-list, the composition-root boot test, the route catalog and OpenAPI drift checks). The plan touches code on the escalation list — R1 `src/shared/utils/`, R3 `src/shared/locales/`, R4 `src/domains/domain-containers.plugin.ts` and `src/worker-containers.ts` — so the selection would run everything; per the owner ("Run only what the changes reach, never the whole suite", [D25](plans/decisions.md)) the local runs stay the narrow set each row reaches, database-backed runs one at a time ([D5](plans/decisions.md)), and the pull request's CI runs the full suite. The Close runs `pnpm ci:local --selected`, `pnpm test:rls-role:changed`, `pnpm sonar:scan` and `/be-pre-merge-review`, then writes the test report (`pnpm iteration:test-report`).
