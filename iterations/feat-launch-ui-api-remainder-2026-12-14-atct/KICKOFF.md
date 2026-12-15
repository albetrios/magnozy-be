# KICKOFF — feat-launch-ui-api-remainder-2026-12-14-atct

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `feat-launch-ui-api-remainder-2026-12-14-atct` (magnozy-fe launch UI's remaining `REPLACE_WITH_API` spots, audit 2026-12-14) |
| Mode | initial (Baseline `none`) — the reference is the code at `8470c2d` |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Drop placed | 2026-12-14 |
| Intake hash | `cb18d09b1492` |
| Schema-routes | — |
| Branch | `feat/launch-ui-api-remainder` (push policy [D19](plans/decisions.md), *pending your answer*) |
| Date | 2026-12-14 |

## 2. Goal and scope

**Goal:** make magnozy-be serve the launch UI's missing and partial API spots, so the whole app works end to end against
the real backend with seeded data and no Instagram connection (`BRIEF.md:41-44`).

**In scope:** routes-final § 1–8 — **3 new routes, 13 changed, 0 removed**; one existing table gains one column
(`app.channel_connections.business_name`); two new sub-domain folders without tables (onboarding checklist, AI writer);
one new env variable (`AI_WRITER_PROVIDER`); 2 pieces of background work change (none new). Brief items 1–9.

**Out of scope:** "Also start from" as multiple triggers — sibling automations in the frontend
([D2](plans/decisions.md)); a sessionless Meta callback, B54 ([D3](plans/decisions.md)); a real AI model provider
([D4](plans/decisions.md)); the proration credit line ([D5](plans/decisions.md)); Meta `account_type`
([D6](plans/decisions.md)); the frontend-only items (`BRIEF.md:36-39`).

**Findings against the brief** (settled in decisions): the AI gates it names do not exist ([D7](plans/decisions.md));
`GET /uploads/{upload_id}` already exists and is changed, not added ([D8](plans/decisions.md)); `ad_comment`
automations store no ad account ([D9](plans/decisions.md)); `is_in_automation` already exists with another meaning
([D12](plans/decisions.md)).

**Owner check (before the freeze):** with a real Meta login, confirm the portfolio `name` read (1-Q1) and the ads'
`account_id` read (1-Q2); both degrade safely if Meta refuses.

## 3. Locked decisions

| # | Summary |
| --- | --- |
| [D1](plans/decisions.md) | one pass, one review (the `/goal`) |
| [D2](plans/decisions.md) | "Also start from" = sibling automations in the frontend; no schema change; backend out of scope |
| [D3](plans/decisions.md) | other-browser Meta connect keeps "sign in first"; B54 out |

**Taken under the `/goal`, question skipped** (planned on the recommended option, AMBER): [D4](plans/decisions.md)
`AI_WRITER_PROVIDER` `off` \| `local`, default `off`, `off` → `404 ai_writer_disabled` · [D5](plans/decisions.md)
business name in, proration credit deferred.

## 4. Features and order

1. [meta-business-name](plans/features/meta-business-name/story.md) (screen) — lane B
2. [connect-callback-accounts](plans/features/connect-callback-accounts/story.md) (screen) — after 1
3. [ad-account-automation-count](plans/features/ad-account-automation-count/story.md) (screen) — after 2
4. [channel-account-followers](plans/features/channel-account-followers/story.md) (screen) — lane B
5. [audience-username-and-any-automation](plans/features/audience-username-and-any-automation/story.md) (screen) — lane C
6. [automation-list-summary](plans/features/automation-list-summary/story.md) (screen) — lane C
7. [onboarding-checklist](plans/features/onboarding-checklist/story.md) (screen) — lane C
8. [upload-preview-url](plans/features/upload-preview-url/story.md) (screen) — lane D
9. [ai-writer](plans/features/ai-writer/story.md) (screen) — lane D

No flow feature: each item is one screen's read or write.

## 5. ROUTE

Each row's spec is its routes-final section; its checklist is that section's **Code changes** (§ n.11). Every table
touched is existing (CHANGE table) → driver `/be-build-requirement`; a new sub-domain folder follows
`be-domain-generator`'s shape. Each row writes its code and tests, runs the tests its change can reach, writes its
`AS-BUILT.md` row and commits locally when green (D19, *pending*).

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | **Lane B** — Channel connection: `business_name` migration + schema + seed, the portfolio-name Graph read at connect and in the token check, the connection and callback serializers (§ 1, 1C1–1C4) — `data.channel-connection-business-name`, `integrations.meta-business-name-read`, `background.token-check-business-name` | sub-domain | — | `/be-build-requirement` + be-db-migration-maintainer, be-sql-design-guard, be-contract-test-maintainer, be-workers-events, be-read-cache-guard, be-seed-maintainer | A-3; tests: migration test, Graph contract test, token-check processor unit, channel-connection integration (list, detail, callback) | Claude | open |
| R2 | **Lane B** — Connect callback accounts: `name`, `followers_count` on the assigned-accounts read and `accounts[]` (§ 1, 1C2, 1C4) — `integrations.meta-assigned-account-details` | sub-domain | R1 | `/be-build-requirement` + be-contract-test-maintainer, be-api-contract-guard | A-4; tests: Graph contract test, callback integration | Claude | open |
| R3 | **Lane B** — Ad accounts: `automations_count` from one batched read of the ads' accounts, cache kept correct (§ 1, 1C2, 1C4) — `operations.ad-account-automation-count`, `integrations.meta-ad-account-of-ad`, `quality.list-without-n-plus-one` | sub-domain | R2 | `/be-build-requirement` + be-read-cache-guard, be-contract-test-maintainer | A-2; tests: Graph contract test, ad-accounts integration (0, n, an ad Meta no longer answers) | Claude | open |
| R4 | **Lane B** — Channel accounts: `instagram.followers_count` on the list (§ 2) — `operations.channel-account-list-followers` | sub-domain | — (lane order: after R3) | `/be-build-requirement` + be-api-contract-guard | A-1; tests: channel-account list integration | Claude | open |
| R5 | **Lane C** — Segment conditions: `automation` without `automation_id`, the `username` condition, SQL and reference checks (§ 3) — `operations.segment-any-automation`, `operations.segment-username-condition` | sub-domain | — | `/be-build-requirement` + be-sql-design-guard, be-workers-events (WC-2), be-i18n-message-guard | A-5; tests: condition DTO unit, condition repository db-unit, segments + audience-count + broadcast integration | Claude | open |
| R6 | **Lane C** — Contacts list: `username`, `in_any_automation` (§ 4) — `operations.contact-list-username-filter`, `operations.contact-list-any-automation-filter` | sub-domain | R5 | `/be-build-requirement` + be-api-contract-guard | A-5; tests: contact list integration, bulk-filter DTO unit | Claude | open |
| R7 | **Lane C** — Automation list `summary` in the one list query (§ 5) — `operations.automation-list-summary`, `quality.list-without-n-plus-one` | sub-domain | — (lane order: after R6) | `/be-build-requirement` + be-sql-design-guard | A-6; tests: automation list integration (hello on/off, versions, empty draft) | Claude | open |
| R8 | **Lane C** — Onboarding checklist: new sub-domain folder, read model, route, permission matrix row (§ 6) — `operations.onboarding-checklist`, `access.organization-from-token`, `access.same-permissions-as-neighbours` | sub-domain | — (lane order: after R7) | `/be-build-requirement` + be-domain-generator, be-rls-tenant-isolation-guard, be-api-contract-guard | A-7; tests: checklist integration (each boolean false → true), application-role (RLS) test | Claude | open |
| R9 | **Lane D** — Uploads: `download_url` on `GET /uploads/{upload_id}` (§ 7) — `files.upload-download-url`, `access.upload-read-own-organization` | sub-domain | — | `/be-build-requirement` + be-production-hardening-guard | A-8; tests: upload integration (confirmed → URL, pending → null, other organization → 404) | Claude | open |
| R10 | **Lane D** — `AI_WRITER_PROVIDER` env flag: schema (default `off`), `.env.example` (`local`), validators, test setup, env docs (§ 8, 8C1) — `integrations.ai-writer-provider`, `quality.ai-writer-off-by-default` | sub-domain | — (lane order: after R9) | be-env-schema-add | A-9 (part); tests: env-schema unit | Claude | open |
| R11 | **Lane D** — AI writer: new sub-domain folder, writer port + `local` writer, the two routes, `ai_writer_disabled`, permission matrix rows (§ 8, 8C2–8C3) — `operations.ai-suggestions`, `operations.ai-broadcast-message`, `access.ai-writer-permission`, `quality.ai-writes-nothing` | sub-domain | R10 | `/be-build-requirement` + be-domain-generator, be-api-contract-guard, be-i18n-message-guard, be-test-generator | A-9; tests: local writer unit (deterministic per target), AI integration (local answers, off → 404, gate, foreign account) | Claude | open |
| R12 | Docs and catalog — route catalog, OpenAPI (all locales), permission matrix, locales, overviews of every touched folder, `src/FLOWS.md` / `src/POLICIES.md` where touched — `quality.translation-keys`, `quality.backward-compatible-responses` | flow | R1–R11 | be-change-completeness-guard, `/be-routes-sync` (be-route-catalog), be-openapi-multilingual, be-overview-doc-maintainer, be-docs-maintainer | A-10 | Claude | open |
| R13 | Acceptance and Close — the owner's Meta check (section 2), `plans/acceptance.md`, the Close gates, `/be-pre-merge-review`, magnozy-fe's full E2E suite against this branch, the test report; freeze only on your approval | flow | R12 | be-kickoff-iteration › Close | A-1–A-11 | Claude | open |

**Order and lanes.** One row at a time is the default (be-kickoff-iteration). Under the `/goal`, three lanes run in
parallel without touching the same files: **lane B** R1 → R2 → R3 → R4 (`channel-connection/`, `channel-account/`);
**lane C** R5 → R6 → R7 → R8 (`broadcast-segment/`, `contact/`, `automation/`, new `onboarding-checklist/`);
**lane D** R9 → R10 → R11 (`upload/`, `env-schema.ts` / `.env.example`, new `ai-writer/`); then R12 → R13. The lanes share
only `app.routes.ts` and the permission matrix (R8 and R11 each add their own lines), `src/shared/locales/*` (each lane
adds only its own keys) and the OpenAPI copy / `docs/routes.txt` (regenerated once in R12).

## 6. Requirements index

| Identifier | File |
| --- | --- |
| `data.channel-connection-business-name` | [data.md](plans/requirements/data.md) |
| `access.organization-from-token`, `access.same-permissions-as-neighbours`, `access.ai-writer-permission`, `access.upload-read-own-organization` | [access.md](plans/requirements/access.md) |
| `operations.channel-account-list-followers`, `operations.ad-account-automation-count`, `operations.segment-any-automation`, `operations.segment-username-condition`, `operations.contact-list-username-filter`, `operations.contact-list-any-automation-filter`, `operations.automation-list-summary`, `operations.onboarding-checklist`, `operations.ai-suggestions`, `operations.ai-broadcast-message` | [operations.md](plans/requirements/operations.md) |
| `background.token-check-business-name` | [background.md](plans/requirements/background.md) |
| — | [notifications.md](plans/requirements/notifications.md) (n/a) |
| — | [realtime.md](plans/requirements/realtime.md) (n/a) |
| `integrations.meta-business-name-read`, `integrations.meta-assigned-account-details`, `integrations.meta-ad-account-of-ad`, `integrations.ai-writer-provider` | [integrations.md](plans/requirements/integrations.md) |
| `files.upload-download-url` | [files.md](plans/requirements/files.md) |
| `quality.backward-compatible-responses`, `quality.list-without-n-plus-one`, `quality.ai-writer-off-by-default`, `quality.ai-writes-nothing`, `quality.translation-keys` | [quality.md](plans/requirements/quality.md) |

## 7. Open AMBER items

- Taken under the `/goal` (question skipped): [D4](plans/decisions.md) AI writer flag, [D5](plans/decisions.md) business
  name in / proration deferred.
- Findings settled on a default: [D7](plans/decisions.md) AI gate `automation:update`; [D8](plans/decisions.md) the
  upload read changed, 15 minutes; [D9](plans/decisions.md) ad accounts of ads read live (*unverified*);
  [D10](plans/decisions.md) portfolio name read (*unverified*); [D11](plans/decisions.md); [D12](plans/decisions.md)
  `in_any_automation` = any stored run; [D13](plans/decisions.md); [D14](plans/decisions.md);
  [D15](plans/decisions.md) summary definition; [D16](plans/decisions.md) checklist definitions and gate;
  [D17](plans/decisions.md) AI shapes.
- [D18](plans/decisions.md) — route review § 1–8, every sub-domain `rev 1 — awaiting your OK`; [D19](plans/decisions.md)
  push policy.

## 8. Standing deviations

n/a — Baseline `none`. The code reference is `8470c2d`; no earlier iteration's standing deviation is touched.

## 9. Definition of done

- Every ROUTE row `done` (or `deferred` with your OK).
- `plans/acceptance.md` filled (A-1–A-11), with the owner's Meta check.
- `AS-BUILT.md` with every row's decisions, its summary and Standing deviations.
- The Close gates green; `plans/test-report.md` and its row in `docs/reference/testing/test-selection-log.md`.
- magnozy-fe's full E2E suite passes against this branch (A-11).
- Frozen only on your approval; pushed per [D19](plans/decisions.md).

## 10. Verification

- Acceptance: the `BRIEF.md` acceptance criteria (brief mode), traced in `plans/acceptance.md` (A-1–A-11).
- Tests are chosen by the selection rules (`pnpm test:select`): each row runs what its change can reach. The plan
  **touches the escalation list** — `src/shared/config/env-schema.ts` (R10) and `src/shared/locales/` (R5, R6, R8, R11,
  R12) — so the Close runs **the full suite once**; the RLS-role lane runs for the touched domains (`app`, `upload`).
- Contract tests for the three changed Meta reads (R1–R3); SonarQube gate at Close.
- The Close writes the test report: `pnpm iteration:test-report feat-launch-ui-api-remainder-2026-12-14-atct`.
