# KICKOFF — fix-lane-two-edge-cases-2026-12-17-nrvy

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `fix-lane-two-edge-cases-2026-12-17-nrvy` |
| Mode | initial (Baseline none) |
| Intake | Intake mode `brief` · Intake note "1 received (BRIEF.md) · from scratch" · Drop placed 2026-12-17 · Intake hash `f8a3c6b32767` · Schema-routes — |
| Code base | `claude/zealous-volta-k363iw` at `1c7a6a3` (= `main`) |
| Date | 2026-12-17 |

## 2. Goal and scope

**Goal.** Lane 2 of the 16 Dec edge-case bug run is fixed on the server: one owner after two transfers at once, a strict boolean "MFA required", a webhook add that never replaces a live secret, team notification rules that work, a reply to a deleted comment answered 404, customer names sent as written, real posts only for "specific post", and one email-code sign-in.

**In scope:** bugs #8 (R1), #23 (R2), #30 (R3), #31 (R4), #41 (R5), #43 (R6), #51 (R7), #19 (R8), as [BRIEF.md](intake-files/BRIEF.md) states them.

**Out of scope** ([BRIEF › Out of scope](intake-files/BRIEF.md)): Lanes 1 and 3–6 (each its own iteration), the website bugs #1 and #2 (magnozy-fe's `fix-lane-two-edge-cases-2026-12-17-avru`, [D2](plans/decisions.md)), #3 #4 #18 (dropped by the owner), any data migration ([D9](plans/decisions.md)).

## 3. Locked decisions

- [D1](plans/decisions.md): commit locally after every merged row; latest `main` merged before every push; push once after the freeze; the PR merges into `main` only on all green.
- [D2](plans/decisions.md): fix · full · backend only · `claude/zealous-volta-k363iw` · Baseline none · brief.
- [D3](plans/decisions.md), [D5](plans/decisions.md), [D6](plans/decisions.md): R0 first; R1–R8 in parallel lanes (at most 3), merged as each finishes; database tests on the main checkout after each merge.
- [D4](plans/decisions.md): the recommended option is taken at every decision, without stops.
- [D7](plans/decisions.md), [D8](plans/decisions.md): Lane 1 overlap kept on merge; the membership service changes one call.
- [D10–D18](plans/decisions.md): the per-bug behaviour.
- [D19–D26](plans/decisions.md): the route review, every sub-domain confirmed ([routes-final.md](plans/routes-final.md)).

## 4. Features and order

No screen features (backend only). Flow features, independent of each other:

1. [team-ownership-once](plans/features/team-ownership-once/story.md): one owner after two transfers.
2. [team-security-strict](plans/features/team-security-strict/story.md): `mfa_required` is a boolean.
3. [webhook-add-safe](plans/features/webhook-add-safe/story.md): a live webhook keeps its secret.
4. [team-notification-rules](plans/features/team-notification-rules/story.md): off by default and mandatory work.
5. [comment-reply-honest](plans/features/comment-reply-honest/story.md): a gone comment is never answered.
6. [names-as-written](plans/features/names-as-written/story.md): a name is plain text.
7. [specific-post-real](plans/features/specific-post-real/story.md): only the account's stored posts.
8. [email-code-once](plans/features/email-code-once/story.md): one email-code sign-in.

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R0 | New message keys `errors:webhookUrlInUse`, `errors:emailCodeAlreadyAdded`, `errors:validation.mfaRequiredNotBoolean` (en, then es) ([D6](plans/decisions.md)) | flow | none | `be-i18n-message-guard` | AC2, AC3, AC8 | lane A | open |
| R1 | Ownership transfer: guarded owner write ([routes-final § 1](plans/routes-final.md), OWC1–OWC2) | sub-domain | R0 | `/be-build-requirement` (CHANGE) | AC1 | lane `ownership` | open |
| R2 | Organization settings: boolean `mfa_required` ([routes-final § 2](plans/routes-final.md), OSC1–OSC2) | sub-domain | R0 | `/be-build-requirement` (CHANGE) | AC2 | lane `settings` | open |
| R3 | Webhook: a live address answers 409 ([routes-final § 3](plans/routes-final.md), WHC1–WHC2) | sub-domain | R0 | `/be-build-requirement` (CHANGE) | AC3 | lane `webhook` | open |
| R4 | Notification dispatch follows the team rule ([routes-final § 4](plans/routes-final.md), NTC1–NTC2) | background | R0 | `/be-build-requirement` (CHANGE) | AC4 | lane `notify-rules` | open |
| R5 | Instagram comment: a gone comment wins over a reply ([routes-final § 5](plans/routes-final.md), ICC1–ICC2) | sub-domain | R0 | `/be-build-requirement` (CHANGE) | AC5 | lane `comment-reply` | open |
| R6 | Name fill-in: replacer and saved-reply order ([routes-final § 6](plans/routes-final.md), NMC1–NMC2) | flow | R0 | `/be-build-requirement` (CHANGE) | AC6 | lane `names` | open |
| R7 | Automation: specific post must be stored ([routes-final § 7](plans/routes-final.md), ATC1–ATC2) | sub-domain | R0 | `/be-build-requirement` (CHANGE) | AC7 | lane `specific-post` | open |
| R8 | Auth method: one email-code row, duplicates removable ([routes-final § 8](plans/routes-final.md), AMC1–AMC2) | sub-domain | R0 | `/be-build-requirement` (CHANGE) | AC8 | lane `email-code` | open |
| R9 | Acceptance: `plans/acceptance.md`, the relevant tests across R1–R8 | flow | R1–R8 | be-kickoff-iteration › Close | AC1–AC8 | lane A | open |

## 6. Requirements index

- [operations](plans/requirements/operations.md): `operations.one-owner-per-transfer`, `operations.webhook-address-once`, `operations.name-filled-literally`, `operations.specific-post-is-stored`
- [data](plans/requirements/data.md): `data.mfa-required-is-boolean`
- [notifications](plans/requirements/notifications.md): `notifications.team-rule-followed`
- [integrations](plans/requirements/integrations.md): `integrations.gone-comment-not-answered`
- [access](plans/requirements/access.md): `access.email-code-way-once`
- [background](plans/requirements/background.md), [files](plans/requirements/files.md), [quality](plans/requirements/quality.md), [realtime](plans/requirements/realtime.md): n/a

## 7. Open AMBER items

None.

## 8. Standing deviations

n/a — Baseline none; no earlier deviation is touched.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing deviations written; the Close gates green; `plans/test-report.md` and its log row written; status `frozen`.

## 10. Verification

`brief` → each [BRIEF.md](intake-files/BRIEF.md) acceptance criterion, traced in `plans/acceptance.md`. Tests are chosen by the change (be-kickoff-iteration › How tests are chosen). Per the owner ([D3](plans/decisions.md)) the local run is the narrow set each row reaches — its sub-domain's unit, integration and e2e tests, `src/tests/global`, and the RLS-role run of the touched domains — and the pull request's CI runs the full suite. The Close writes the test report (`pnpm iteration:test-report`).
