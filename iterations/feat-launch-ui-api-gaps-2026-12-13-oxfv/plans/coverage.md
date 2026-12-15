# Coverage — feat-launch-ui-api-gaps-2026-12-13-oxfv

Mode **initial** (Baseline `none`), Intake mode **brief** from scratch — the snapshot is `intake-files/BRIEF.md` alone
(Intake hash `dc9e43dba2d5`; gate passed 2026-12-13). There is no `PRD.md` or `schema-routes.md`, so every row cites
`BRIEF.md`, and the reconciliation compares the brief with the code at `main` `72f4263` and with the API contract.

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| `BRIEF.md:14` | B1 Meta callback at `/callback/meta` | `integrations.meta-callback-from-frontend-url` | `meta-callback` | `BRIEF.md:139` | covered (D5 pending) |
| `BRIEF.md:21` | B2 invitation email link | `notifications.invitation-link-path` | `invitation-link-and-slug` | `BRIEF.md:141` | covered |
| `BRIEF.md:23` | B3 onboarding goals | `data.user-goal-values` | `onboarding-goals` | `BRIEF.md:142` | covered (D7 pending) |
| `BRIEF.md:26` | B4 create a contact tag | `operations.contact-tag-create`, `data.contact-tag-name-ignores-case`, `operations.contact-tag-list-shows-empty` | `contact-tag-create` | `BRIEF.md:144` | covered (D8 pending) |
| `BRIEF.md:31` | B5 duplicate a broadcast | `operations.broadcast-duplicate` | `broadcast-duplicate` | `BRIEF.md:146` | covered |
| `BRIEF.md:34` | B6 per-recipient broadcast report | `operations.broadcast-recipient-list`, `data.broadcast-recipient-public-id`, `data.broadcast-recipient-tapped` | `broadcast-recipient-report` | `BRIEF.md:148` | covered |
| `BRIEF.md:41` | B7 retry a failed payment | `operations.subscription-retry-payment`, `integrations.stripe-invoice-retry` | `payment-retry` | `BRIEF.md:150` | covered |
| `BRIEF.md:45` | B8 hand-over switch | `data.account-hand-over-switch`, `background.hand-over-stops-automation` | `hand-over-and-quiet-hours` | `BRIEF.md:153` | covered |
| `BRIEF.md:45` | B8 quiet-hours switch | `data.account-quiet-hours-switch`, `background.quiet-hours-hold` | `hand-over-and-quiet-hours` | `BRIEF.md:153` | covered (D10 pending) |
| `BRIEF.md:56` | B9 counts on automation rows | `data.automation-follower-count`, `data.automation-message-count` | `automation-row-counts` | `BRIEF.md:156` | covered |
| `BRIEF.md:59` | B10 media library | — | — | — | out-of-scope ([D22](decisions.md) — already served) |
| `BRIEF.md:62` | B11 mark a conversation unread | `operations.conversation-mark-unread` | `conversation-unread-and-counts` | `BRIEF.md:157` | covered |
| `BRIEF.md:65` | B12 account filter on counts | `operations.conversation-counts-account-filter` | `conversation-unread-and-counts` | `BRIEF.md:158` | covered |
| `BRIEF.md:67` | B13 revoke all trusted devices | `access.revoke-all-trusted-devices` | `revoke-all-trusted-devices` | `BRIEF.md:159` | covered |
| `BRIEF.md:69` | B14 slug in the invitation preview | `operations.invitation-preview-slug` | `invitation-link-and-slug` | `BRIEF.md:160` | covered |
| `BRIEF.md:74` | B15 ads access per connection | `integrations.meta-ads-consent`, `operations.channel-connection-ads-revoke` | `ads-access` | `BRIEF.md:161` | out-of-scope ([D43](decisions.md) — dropped by the user after the build) |
| `BRIEF.md:78` | B16 read the pending two-factor challenge | `access.mfa-challenge-cookie` | `mfa-challenge-read` | `BRIEF.md:163` | covered |
| `BRIEF.md:81` | B17 restore bulk-deleted contacts | `background.bulk-delete-grace`, `operations.bulk-delete-restore`, `data.contact-bulk-deletion-public-id` | `bulk-delete-undo` | `BRIEF.md:165` | covered |
| `BRIEF.md:84` | B18 new-follower trigger | — | — | — | out-of-scope ([D15](decisions.md), [D44](decisions.md)) |
| `BRIEF.md:85` | B19 automation suggestions | `operations.automation-suggestions` | `automation-suggestions` | `BRIEF.md:167` | covered |
| `BRIEF.md:91` | Q1 notification kinds | — | — | — | out-of-scope ([D17](decisions.md) — answer only) |
| `BRIEF.md:92` | Q2 DMs-this-month window | — | — | — | out-of-scope ([D26](decisions.md) — answer only) |
| `BRIEF.md:94` | Q3 contact delete Undo delay | — | — | — | out-of-scope ([D27](decisions.md) — answer only) |
| `BRIEF.md:95` | Q4 Studio INR price | — | — | — | out-of-scope ([D16](decisions.md) — answer only) |
| `BRIEF.md:97` | frontend E2E rate limit | — | — | — | out-of-scope ([D28](decisions.md) — answer only) |
| `BRIEF.md:127` | rule: same access model as neighbours | `access.same-permissions-as-neighbours` | every feature | every row | covered |
| `BRIEF.md:130` | rule: idempotency on creating writes | `quality.idempotency-on-creating-writes` | `contact-tag-create`, `broadcast-duplicate`, `payment-retry`, `bulk-delete-undo` | `BRIEF.md:144,146,150` | covered |
| `BRIEF.md:132` | rule: responses only gain fields | `quality.backward-compatible-responses` | every feature | every row | covered |
| `BRIEF.md:133` | rule: user-facing messages are translation keys | `quality.translation-keys` | every feature | every row | covered |
| `BRIEF.md:134` | rule: nothing unrecoverable before the grace window ends | `background.bulk-delete-grace` | `bulk-delete-undo` | `BRIEF.md:165` | covered |
| `BRIEF.md:135` | rule: held messages wait, never skip | `background.quiet-hours-hold`, `background.hand-over-stops-automation` | `hand-over-and-quiet-hours` | `BRIEF.md:153` | covered |
| `BRIEF.md:174` | out of scope: Meta app and hosted-env changes | — | — | — | out-of-scope (owner actions after the build) |

## Reconciliation

No `PRD.md` / `schema-routes.md` exists (brief from scratch), so this compares the magnozy-fe request (as carried into
`BRIEF.md`) with the code and the API contract. Every row is settled by an approved source: the API contract
(`be-api-contract-guard`, `CLAUDE.md` › API Contract) or a decision row.

| # | Item | Request says | Code / contract says | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| R1 | Success status of creating POSTs | `201` (request B4, B5) | POST success is `200` (`method-status-policy.middleware.ts`; `CLAUDE.md` › Method→status) | contract | `200` ([D18](decisions.md)); recorded in the frontend route map |
| R2 | List cursor parameter | `cursor` (B6, B10) | `after` (`src/shared/utils/http/pagination.util.ts:11`) | contract | `after` (D18) |
| R3 | Idempotency header | `Idempotency-Key` | `X-Idempotency-Key` (`CLAUDE.md` › Headers) | contract | `X-Idempotency-Key` (D18) |
| R4 | Error envelope | `{ error: { code, message, details[].field } }` | problem details with `errors[].field` (`error-handler.middleware.ts`) | contract | unchanged (D18) |
| R5 | Conversation param | `:conversation_id` (B11) | `{instagram_conversation_id}` (`docs/routes.txt:128`) | contract | `{instagram_conversation_id}` (D18) |
| R6 | Invitation preview param | `:id` (B14) | `{membership_invitation_id}` (`docs/routes.txt:258`) | contract | unchanged path (D18) |
| R7 | Tag scope | unique per workspace | per Instagram account (`migrations/20261210175925_app_contact_tags.sql`) | decision | per account, create takes `channel_account_id` ([D8](decisions.md), pending) |
| R8 | Tag name length | 1–40 | 1–50 (`contact.constants.ts:11`) | decision | 50 (D8, pending) |
| R9 | Tag uniqueness | case-insensitive | case-sensitive index | decision | case-insensitive (D8, pending) |
| R10 | Media picker | one `/media` with `type=post\|reel\|story`, default 24 | `/media` (`kind=post\|reel\|ad_post`, default 25) + `/stories` (`docs/routes.txt:115,120`) | decision | no change ([D22](decisions.md)) |
| R11 | Recipient status filter | `waiting\|sent\|skipped\|failed\|replied\|tapped` | stored statuses include `unknown` and raw channel reasons (`broadcast-recipient.constants.ts:8-50`) | decision | map onto the four statuses; `replied`/`tapped` filter flags ([D20](decisions.md)) |
| R12 | Invitation preview path | `POST …/membership-invitations/:id/preview` | same route exists (`docs/routes.txt:258`) | agree | add `slug` only |
| R13 | Unread route | `POST …/unread` or `PATCH … { is_unread }` | `POST …/read` exists (`instagram-conversation.dto.ts:98`) | decision | `POST …/unread`, mirroring `/read` ([D23](decisions.md)) |
| R14 | MFA challenge source | "challenge cookie" | no cookie; token in the JSON body (`complete-first-factor-auth.ts:87`) | decision | add the cookie ([D14](decisions.md)) |
| R15 | Bulk deletion id | returned by `POST /contacts/bulk-deletions` | response `{ action, matched_count, is_queued }`, no public id (`contact.types.ts:197`) | decision | add a public id and the grace ([D12](decisions.md)) |
| R16 | Hand-over meaning | "when a person replies, stop the automation" | team reply already takes over and holds DMs (`instagram-conversation-message.service.ts:2169`) | decision | toggle today's take-over ([D9](decisions.md)) |

## Delta

`n/a — initial` (Baseline `none`). There are no Standing deviations to carry: no Baseline.
