# Route changes — feat-launch-ui-api-remainder-2026-12-14-atct

Mode initial (Baseline `none`) · Intake mode brief · Intake hash `cb18d09b1492` · 2026-12-14. Proposals: kickoff confirms
each route when it builds it and records any change in `AS-BUILT.md`; the built truth is `docs/routes.txt`. Design per
sub-domain: [`routes-final.md`](routes-final.md). Every path is under `/api/v1`; the organization comes from the signed
`org` claim, never the path.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Channel connection | 0 | 4 | 0 |
| Channel accounts | 0 | 1 | 0 |
| Segment conditions | 0 | 5 | 0 |
| Contacts | 0 | 1 | 0 |
| Automations | 0 | 1 | 0 |
| Onboarding checklist | 1 | 0 | 0 |
| Uploads | 0 | 1 | 0 |
| AI writer | 2 | 0 | 0 |
| **Total** | **3** | **13** | **0** |

## Channel connection

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | GET | `/api/v1/app/social/channel-connections` | `channel-account:read` (team) | 3 business name on each connection | `intake-files/BRIEF.md:13` |
| RC-2 | CHANGED | GET | `/api/v1/app/social/channel-connections/{channel_connection_id}` | `channel-account:read` (team) | 3 business name | `intake-files/BRIEF.md:13` |
| RC-3 | CHANGED | POST | `/api/v1/app/social/channel-connections/{provider}/callback` | `channel-account:manage` (team), idempotency key as today | 3 business name on `channel_connection`; 4 `name`, `followers_count` on `accounts[]` | `intake-files/BRIEF.md:13`, `:16` |
| RC-4 | CHANGED | GET | `/api/v1/app/social/channel-connections/{channel_connection_id}/ad-accounts` | `channel-account:read` (team) | 2 `automations_count` per ad account | `intake-files/BRIEF.md:11` |

## Channel accounts

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-5 | CHANGED | GET | `/api/v1/app/social/channel-accounts` | `channel-account:read` (team) | 1 `instagram.followers_count` on each row | `intake-files/BRIEF.md:9` |

## Segment conditions

The condition tree is one shape shared by segments, broadcasts and the contacts list (coverage R8): every route that
takes a tree accepts an `automation` condition without `automation_id` and the new `username` condition; the reads
return what was saved.

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-6 | CHANGED | POST | `/api/v1/app/segments` | `contact:update` (team), idempotency key as today | 5 any-automation, username conditions | `intake-files/BRIEF.md:19-20` |
| RC-7 | CHANGED | PATCH | `/api/v1/app/segments/{segment_id}` | `contact:update` (team) | 5 | `intake-files/BRIEF.md:19-20` |
| RC-8 | CHANGED | POST | `/api/v1/app/segments/audience-count` | `contact:read` (team), idempotency key as today | 5 | `intake-files/BRIEF.md:19-20` |
| RC-9 | CHANGED | POST | `/api/v1/app/broadcasts` | `automation:create` (team), idempotency key as today | 5 (a broadcast's own conditions) | `intake-files/BRIEF.md:19-20` |
| RC-10 | CHANGED | PATCH | `/api/v1/app/broadcasts/{broadcast_id}` | `automation:update` (team) | 5 | `intake-files/BRIEF.md:19-20` |

## Contacts

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-11 | CHANGED | GET | `/api/v1/app/contacts` | `contact:read` (team) | 5 `username`, `in_any_automation` filters; the `conditions` tree takes the new shapes | `intake-files/BRIEF.md:21` |

## Automations

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-12 | CHANGED | GET | `/api/v1/app/automations` | `automation:read` (team) | 6 `summary` on each row | `intake-files/BRIEF.md:22` |

## Onboarding checklist

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-13 | NEW | GET | `/api/v1/app/onboarding/checklist` | `automation:read` (team) | 7 the four booleans | `intake-files/BRIEF.md:25` |

## Uploads

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-14 | CHANGED | GET | `/api/v1/uploads/{upload_id}` | signed in; the upload's owner or a member of its organization (as today) | 8 `download_url` | `intake-files/BRIEF.md:28` |

## AI writer

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-15 | NEW | POST | `/api/v1/app/ai/suggestions` | `automation:update` (team); no idempotency key | 9 suggestions | `intake-files/BRIEF.md:31` |
| RC-16 | NEW | POST | `/api/v1/app/ai/broadcast-message` | `automation:update` (team); no idempotency key | 9 broadcast text | `intake-files/BRIEF.md:32` |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /api/v1/app/social/channel-connections` | output | no business name | each connection carries `business_name` (text or `null`) | D5 |
| RC-2 | `GET /api/v1/app/social/channel-connections/{channel_connection_id}` | output | no business name | `business_name` | D5 |
| RC-3 | `POST /api/v1/app/social/channel-connections/{provider}/callback` | output | `channel_connection` without a business name; `accounts[]` = channel, provider id, username, picture, state, account id | `channel_connection.business_name`; `accounts[]` also carry `name` and `followers_count` (each `null` when Meta leaves it out) | D5, D11 |
| RC-4 | `GET …/channel-connections/{channel_connection_id}/ad-accounts` | output | ad account id, name, status | also `automations_count` (≥ 0) | D9 |
| RC-5 | `GET /api/v1/app/social/channel-accounts` | output | `instagram` = `{ message_access }` | `instagram` = `{ message_access, followers_count }` (number or `null`) | `BRIEF.md:9` |
| RC-6–RC-10 | segment and broadcast writes, audience count | input | an `automation` condition needs `automation_id`; no `username` condition | `automation_id` optional (absent = any automation of the account); `{ field: 'username', match: 'contains' \| 'is', value }` | D13, D14 |
| RC-11 | `GET /api/v1/app/contacts` | input | username only through `q` (3+ characters, several fields) | also `username` (contains, 1–30) and `in_any_automation` (`true` \| `false`) | D12, D14 |
| RC-12 | `GET /api/v1/app/automations` | output | no keywords, messages or buttons on the row | `summary: { keywords, first_message, first_button_title, message_count }` | D15 |
| RC-14 | `GET /api/v1/uploads/{upload_id}` | output | file details only | also `download_url` — a 15-minute signed read for a confirmed upload of the caller's organization, else `null` | D8 |

No route is removed.
