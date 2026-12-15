# Coverage — feat-launch-ui-api-remainder-2026-12-14-atct

Mode **initial** (Baseline `none`), Intake mode **brief** from scratch — the snapshot is `intake-files/BRIEF.md` alone
(Intake hash `cb18d09b1492`; gate passed 2026-12-14). There is no `PRD.md` or `schema-routes.md`, so every row cites
`BRIEF.md`, and the reconciliation compares the brief with the code at `8470c2d` (`feat/launch-ui-api-remainder`), the
API contract and magnozy-fe's stand-ins.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:9` | 1 connected accounts list — `instagram.followers_count` | `operations.channel-account-list-followers` | `channel-account-followers` | A-1 (`BRIEF.md:70`) | covered |
| `BRIEF.md:11` | 2 ad accounts — `automations_count` | `operations.ad-account-automation-count`, `integrations.meta-ad-account-of-ad` | `ad-account-automation-count` | A-2 (`BRIEF.md:71`) | covered (D9) |
| `BRIEF.md:13` | 3 Meta business name | `data.channel-connection-business-name`, `integrations.meta-business-name-read`, `background.token-check-business-name` | `meta-business-name` | A-3 (`BRIEF.md:72`) | covered (D5, D10) |
| `BRIEF.md:16` | 4 connect callback accounts — `name`, `followers_count` | `integrations.meta-assigned-account-details` | `connect-callback-accounts` | A-4 (`BRIEF.md:73`) | covered (D11) |
| `BRIEF.md:17` | 4 `account_type` | — | — | — | out-of-scope ([D6](decisions.md)) |
| `BRIEF.md:19` | 5 segment `automation` condition, any automation | `operations.segment-any-automation` | `audience-username-and-any-automation` | A-5 (`BRIEF.md:74`) | covered (D13) |
| `BRIEF.md:20` | 5 segment `username` condition | `operations.segment-username-condition` | `audience-username-and-any-automation` | A-5 | covered (D14) |
| `BRIEF.md:21` | 5 contacts list `username`, `in_any_automation` | `operations.contact-list-username-filter`, `operations.contact-list-any-automation-filter` | `audience-username-and-any-automation` | A-5 | covered (D12, D14) |
| `BRIEF.md:22` | 6 automation list `summary` | `operations.automation-list-summary`, `quality.list-without-n-plus-one` | `automation-list-summary` | A-6 (`BRIEF.md:76`) | covered (D15) |
| `BRIEF.md:25` | 7 getting-started checklist | `operations.onboarding-checklist` | `onboarding-checklist` | A-7 (`BRIEF.md:77`) | covered (D16) |
| `BRIEF.md:28` | 8 upload preview URL | `files.upload-download-url` | `upload-preview-url` | A-8 (`BRIEF.md:78`) | covered (D8) |
| `BRIEF.md:31` | 9 AI suggestions | `operations.ai-suggestions`, `integrations.ai-writer-provider` | `ai-writer` | A-9 (`BRIEF.md:79`) | covered (D4, D17) |
| `BRIEF.md:32` | 9 AI broadcast message | `operations.ai-broadcast-message`, `integrations.ai-writer-provider` | `ai-writer` | A-9 | covered (D4, D17) |
| `BRIEF.md:36` | frontend-only: plan-change preview wiring | — | — | — | out-of-scope (frontend only; the route exists) |
| `BRIEF.md:37` | frontend-only: `profile_synced_at` as last sync; inbox and broadcast files via `POST /uploads` `message-media` | — | — | — | out-of-scope (frontend only; already served) |
| `BRIEF.md:38` | frontend-only: "Also start from" as sibling automations | — | — | — | out-of-scope ([D2](decisions.md)) |
| `BRIEF.md:39` | frontend-only: other-browser connect keeps "sign in first" | — | — | — | out-of-scope ([D3](decisions.md)) |
| `BRIEF.md:60` | rule: organization-scoped by the signed `org` claim and RLS | `access.organization-from-token` | every feature | every row | covered |
| `BRIEF.md:61` | rule: API contract, 200, error envelope, no idempotency key on the AI POSTs | `access.same-permissions-as-neighbours`, `quality.ai-writes-nothing` | every feature | every row | covered |
| `BRIEF.md:63` | rule: AI gates; `off` → 404 `ai_writer_disabled` | `access.ai-writer-permission`, `quality.ai-writer-off-by-default` | `ai-writer` | A-9 | covered (D4, D7 — the named codes do not exist) |
| `BRIEF.md:65` | rule: `download_url` only for a confirmed upload of the organization, short expiry | `files.upload-download-url` | `upload-preview-url` | A-8 | covered (D8) |
| `BRIEF.md:66` | rule: additive only | `quality.backward-compatible-responses` | every feature | every row | covered |
| `BRIEF.md:80` | catalog, OpenAPI, permission matrix, RLS, docs; selected tests, role tests, SonarQube | `quality.translation-keys`, `quality.backward-compatible-responses` | every feature | A-10 | covered |
| `BRIEF.md:82` | magnozy-fe's full E2E suite passes against this branch | — | every feature | A-11 | covered (Close) |
| `BRIEF.md:86` | out: proration credit line | — | — | — | out-of-scope ([D5](decisions.md)) |
| `BRIEF.md:86` | out: a real AI model provider | — | — | — | out-of-scope ([D4](decisions.md)) |
| `BRIEF.md:87` | out: sessionless Meta callback (B54); multi-trigger schema | — | — | — | out-of-scope ([D3](decisions.md), [D2](decisions.md)) |
| `BRIEF.md:88` | out: Meta `account_type` | — | — | — | out-of-scope ([D6](decisions.md)) |

## Reconciliation

No `PRD.md` / `schema-routes.md` (brief from scratch): the brief is compared with the code and the API contract. Every
row is settled by the contract (`be-api-contract-guard`, `CLAUDE.md` › API Contract) or a decision row.

| # | Item | Brief says | Code / contract says | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| R1 | `GET /uploads/{upload_id}` | NEW (`BRIEF.md:55`); "no client read route" (audit) | exists, `AUTH`, answers `UploadDetailOutput` without `download_url` (`docs/routes.txt:316`, `upload.types.ts:55-65`); the signed read exists only for the sending engine (`upload.types.ts:68-77`, `upload.service.ts:705`) | decision | CHANGED route, gains `download_url` ([D8](decisions.md)) |
| R2 | AI gates | `automation:manage`, `broadcast:manage` (`BRIEF.md:63`) | no such codes; broadcasts use `automation:*` (`docs/routes.txt:40-48`) | decision | `automation:update` for both ([D7](decisions.md)) |
| R3 | Connect callback path | `POST …/meta/callback` (`BRIEF.md:54`) | `POST /app/social/channel-connections/{provider}/callback`, `channel-account:manage`, idempotency `req` (`docs/routes.txt:99`) | contract | the `{provider}` route with `provider` = `meta` |
| R4 | Ad account of an `ad_comment` automation | "automations for that ad account" (`BRIEF.md:11-12`) | the automation stores `ad_id` only (`automation.schema.ts:103`) | decision | batched Graph read at list time ([D9](decisions.md)) |
| R5 | Contacts list `in_any_automation` | new filter (`BRIEF.md:21`) | `is_in_automation` = open run of any automation exists (`contact.dto.ts:132-138`, `:197`) | decision | `in_any_automation` = any stored run ([D12](decisions.md)); both kept |
| R6 | Contacts list username | new `username` filter (`BRIEF.md:21`) | only the free-text `q`, 3–200 characters, across several fields (`contact.dto.ts:108-115`, `:182`) | agree | add `username` (D14) |
| R7 | Segment `automation` condition | `automation_id` optional (`BRIEF.md:19`) | required (`broadcast-segment-condition.dto.ts:57-67`) | agree | optional; absent = any automation of the account (D13) |
| R8 | Condition tree reach | "segment condition DTO" (`BRIEF.md:54`) | the tree is shared by segments, broadcasts and the contacts list's `conditions` (`segmentConditionsSchema`, `broadcast-segment-condition.dto.ts:336-345`; `broadcast.dto.ts`; `contact.dto.ts:120-129`) | agree | every route that takes a tree accepts the new shapes (route-changes RC-6–RC-11) |
| R9 | Business name source | "read from the Graph API" (`BRIEF.md:13`) | only `client_business_id` is read (`meta-graph.client.ts:2292-2322`); the token check does not read the identity (`channel-connection-token-check.processor.ts:515`, `:861`) | decision | read the portfolio's `name` at connect and in the token check ([D10](decisions.md)) |
| R10 | Onboarding | a checklist read (`BRIEF.md:25-27`) | only `users.onboarding_completed_at` (`user.schema.ts:55-58`); team replies are stored with sender `team_member` (`instagram-conversation-message.schema.ts:98-99`) | agree | a read model, no table ([D16](decisions.md)) |
| R11 | AI environment | `AI_WRITER_PROVIDER`, `off` default in production (`BRIEF.md:33`) | no AI provider or env variable anywhere; the env model has no `NODE_ENV` branching (`be-env-schema-add`) | agree | static schema default `off`; `.env.example` and the test setup set `local` ([D4](decisions.md)) |

## Delta

`n/a — initial` (Baseline `none`). There are no Standing deviations to carry: no Baseline.
