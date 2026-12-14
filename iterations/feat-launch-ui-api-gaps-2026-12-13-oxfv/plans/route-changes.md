# Route changes — feat-launch-ui-api-gaps-2026-12-13-oxfv

Mode initial (Baseline `none`) · Intake mode brief · Intake hash `dc9e43dba2d5` · 2026-12-13. Proposals: kickoff confirms each
route when it builds it and records any change in `AS-BUILT.md`; the built truth is `docs/routes.txt`. Design per sub-domain:
[`routes-final.md`](routes-final.md). Rows resting on a decision still *pending your answer* say so.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Users | 0 | 3 | 0 |
| Membership invitations | 0 | 1 | 0 |
| Trusted devices | 1 | 0 | 0 |
| Two-factor challenge | 1 | 4 | 0 |
| Subscriptions | 1 | 0 | 0 |
| Channel connection | 1 | 4 | 0 |
| Instagram account settings | 0 | 6 | 0 |
| Instagram conversations | 1 | 1 | 0 |
| Contact tags | 1 | 1 | 0 |
| Contact bulk deletions | 1 | 1 | 0 |
| Broadcasts | 2 | 0 | 0 |
| Automations | 1 | 1 | 0 |
| **Total** | **10** | **22** | **0** |

## Users

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | PATCH | `/api/v1/users/me` | signed in (own profile) | B3 onboarding goal values | `intake-files/BRIEF.md:23` | as planned · [R1](../AS-BUILT.md) · `b335bae` |
| RC-2 | CHANGED | GET | `/api/v1/users/me` | signed in (own profile) | B3 onboarding goal values (read) | `intake-files/BRIEF.md:23` | as planned · [R1](../AS-BUILT.md) · `b335bae` |
| RC-3 | CHANGED | GET | `/api/v1/auth/me/context` | signed in | B3 onboarding goal values (read) | `intake-files/BRIEF.md:23` | as planned · [R1](../AS-BUILT.md) · `b335bae` |

## Membership invitations

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-4 | CHANGED | POST | `/api/v1/tenancy/membership-invitations/{membership_invitation_id}/preview` | public (emailed token) | B14 workspace slug in the invitation preview | `intake-files/BRIEF.md:69` | as planned · [R2](../AS-BUILT.md) · `b335bae` |

## Trusted devices

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-5 | NEW | DELETE | `/api/v1/auth/me/trusted-devices` | signed in + strong step-up | B13 revoke all trusted devices | `intake-files/BRIEF.md:67` | `DELETE /api/v1/auth/me/trusted-devices` · [R3](../AS-BUILT.md) · `b335bae` |

## Two-factor challenge

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-6 | NEW | GET | `/api/v1/auth/mfa/challenge` | the two-factor challenge cookie | B16 read the pending two-factor challenge | `intake-files/BRIEF.md:78` | `GET /api/v1/auth/mfa/challenge` · [R4](../AS-BUILT.md) · `b335bae` |
| RC-7 | CHANGED | POST | `/api/v1/auth/email/login` | public | B16 set the challenge cookie | `intake-files/BRIEF.md:78` | as planned · [R4](../AS-BUILT.md) · `b335bae` |
| RC-8 | CHANGED | GET | `/api/v1/auth/oauth/{provider}/callback` | public | B16 set the challenge cookie | `intake-files/BRIEF.md:78` | as planned · [R4](../AS-BUILT.md) · `b335bae` |
| RC-9 | CHANGED | POST | `/api/v1/auth/webauthn/authenticate/verify` | public | B16 set the challenge cookie | `intake-files/BRIEF.md:78` | as planned · [R4](../AS-BUILT.md) · `b335bae` |
| RC-10 | CHANGED | POST | `/api/v1/auth/mfa/login` | public | B16 finish the challenge from the cookie | `intake-files/BRIEF.md:78` | as planned · [R4](../AS-BUILT.md) · `b335bae` |

## Subscriptions

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-11 | NEW | POST | `/api/v1/billing/subscriptions/{subscription_id}/retry-payment` | `subscription:manage` (team) | B7 retry a failed payment | `intake-files/BRIEF.md:41` | `POST /api/v1/billing/subscriptions/{subscription_id}/retry-payment` · [R5](../AS-BUILT.md) · `b335bae` |

## Channel connection

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-12 | CHANGED | POST | `/api/v1/app/social/channel-connections/{provider}/start` | `channel-account:manage` (team) | B1 Meta callback at `/callback/meta`; B15 ads access per connection | `intake-files/BRIEF.md:14`, `:74` | B1 only: returns to `<FRONTEND_URL>/callback/meta`; no `with_ads` (D43) · [R6](../AS-BUILT.md) · `b335bae` |
| RC-13 | CHANGED | POST | `/api/v1/app/social/channel-connections/{provider}/callback` | `channel-account:manage` (team) | B1 Meta callback at `/callback/meta` | `intake-files/BRIEF.md:14` | as planned · [R6](../AS-BUILT.md) · `b335bae` |
| RC-14 | CHANGED | POST | `/api/v1/app/social/channel-connections/{channel_connection_id}/reconnect` | `channel-account:manage` (team) | B15 ads access per connection | `intake-files/BRIEF.md:74` | not built: the change was B15 only (D43) |
| RC-15 | CHANGED | GET | `/api/v1/app/social/channel-connections/{provider}/connect-options` | `channel-account:read` (team) | B15 ads access per connection (6-A5); B1 | `intake-files/BRIEF.md:74`, `:14` | B1 only: `is_configured` needs three settings; no `is_ads_login_offered` (D43) · [R6](../AS-BUILT.md) · `b335bae` |
| RC-16 | ~~NEW~~ dropped ([D43](decisions.md)) | DELETE | `/api/v1/app/social/channel-connections/{channel_connection_id}/ad-access` | `channel-account:manage` (team) | B15 give ads access back (path 6-A3; the request said `/ads`) | `intake-files/BRIEF.md:75` | not built (D43) |

## Instagram account settings

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-17 | CHANGED | PATCH | `/api/v1/app/social/instagram/accounts/{channel_account_id}/settings` | `instagram-account:manage` | B8 — hand-over and quiet-hours switches | `intake-files/BRIEF.md:45` | as planned · [R7](../AS-BUILT.md) · `b335bae` |
| RC-18 | CHANGED | GET | `/api/v1/app/social/channel-accounts/{channel_account_id}` | `channel-account:read` | B8 — the settings object returns both | `intake-files/BRIEF.md:47` | as planned · [R7](../AS-BUILT.md) · `b335bae` |
| RC-19 | CHANGED | POST | `/api/v1/app/social/channel-accounts/{channel_account_id}/pause` | `channel-account:manage` | B8 — the settings object returns both | `intake-files/BRIEF.md:47` | as planned · [R7](../AS-BUILT.md) · `b335bae` |
| RC-20 | CHANGED | POST | `/api/v1/app/social/channel-accounts/{channel_account_id}/resume` | `channel-account:manage` | B8 — the settings object returns both | `intake-files/BRIEF.md:47` | as planned · [R7](../AS-BUILT.md) · `b335bae` |
| RC-21 | CHANGED | GET | `/api/v1/app/social/instagram/accounts/{channel_account_id}/sending-status` | `instagram-account:read` | B8 — quiet hours shown as a lane wait | `intake-files/BRIEF.md:51` | as planned · [R7](../AS-BUILT.md) · `b335bae` |
| RC-22 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages` | `contact:update` | B8 — hand-over on a team reply | `intake-files/BRIEF.md:48` | as planned · [R7](../AS-BUILT.md) · `b335bae` |

## Instagram conversations

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-23 | NEW | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/unread` | `contact:read` | B11 — mark a conversation unread | `intake-files/BRIEF.md:62` | `POST /api/v1/app/social/instagram/conversations/{instagram_conversation_id}/unread` · [R8](../AS-BUILT.md) · `b335bae` |
| RC-24 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/counts` | `contact:read` | B12 — account filter on counts | `intake-files/BRIEF.md:65` | as planned · [R8](../AS-BUILT.md) · `b335bae` |

## Contact tags

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-25 | NEW | POST | `/api/v1/app/contact-tags` | `contact:update` | B4 — create a contact tag | `intake-files/BRIEF.md:26` | `POST /api/v1/app/contact-tags` · [R9](../AS-BUILT.md) · `b335bae` |
| RC-26 | CHANGED | GET | `/api/v1/app/contact-tags` | `contact:read` | B4 — the list shows tags with no contacts | `intake-files/BRIEF.md:29` | as planned · [R9](../AS-BUILT.md) · `b335bae` |

## Contact bulk deletions

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-27 | CHANGED | POST | `/api/v1/app/contacts/bulk-deletions` | `contact:delete` | B17 — 10 s grace, returns its id | `intake-files/BRIEF.md:81` | as planned · [R10](../AS-BUILT.md) · `b335bae` |
| RC-28 | NEW | POST | `/api/v1/app/contacts/bulk-deletions/{contact_bulk_deletion_id}/restore` | `contact:delete` | B17 — undo inside the window | `intake-files/BRIEF.md:82` | `POST /api/v1/app/contacts/bulk-deletions/{contact_bulk_deletion_id}/restore` · [R10](../AS-BUILT.md) · `b335bae` |

## Broadcasts

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-29 | NEW | POST | `/api/v1/app/broadcasts/{broadcast_id}/duplicate` | `automation:create` | B5 — duplicate a broadcast | `intake-files/BRIEF.md:31` | `POST /api/v1/app/broadcasts/{broadcast_id}/duplicate` · [R11](../AS-BUILT.md) · `b335bae` |
| RC-30 | NEW | GET | `/api/v1/app/broadcasts/{broadcast_id}/recipients` | `automation:read` | B6 — per-recipient report | `intake-files/BRIEF.md:34` | `GET /api/v1/app/broadcasts/{broadcast_id}/recipients` · [R12](../AS-BUILT.md) · `b335bae` |

## Automations

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-31 | CHANGED | GET | `/api/v1/app/automations` | `automation:read` | B9 — followers and messages counts per row | `intake-files/BRIEF.md:56` | as planned · [R13](../AS-BUILT.md) · `b335bae` |
| RC-32 | NEW | GET | `/api/v1/app/automations/suggestions` | `automation:read` | B19 — unused trigger types | `intake-files/BRIEF.md:85` | `GET /api/v1/app/automations/suggestions` · [R13](../AS-BUILT.md) · `b335bae` |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `PATCH /api/v1/users/me` | input, output | `goal` = `capture_leads` · `drive_sales` · `grow_community` · `null` | `comments` · `email` · `sell` · `support` · `null`; an old value is a `400` | B3, D7 (*pending*) |
| RC-2 | `GET /api/v1/users/me` | output | `goal` in the three old values | the four new values; stored answers mapped | B3, D7 (*pending*) |
| RC-3 | `GET /api/v1/auth/me/context` | output | `user.goal` in the three old values | the four new values | B3, D7 (*pending*) |
| RC-4 | `POST …/membership-invitations/{membership_invitation_id}/preview` | output | `organization` = name, logo colour | plus `slug` (`null` for a personal workspace) | B14 |
| RC-7 | `POST /api/v1/auth/email/login` | behaviour | the 2FA ticket only in the body | body unchanged, plus an httpOnly `mfa_challenge` cookie (2FA routes only, 5 minutes) | B16, D14 |
| RC-8 | `GET /api/v1/auth/oauth/{provider}/callback` | behaviour | as RC-7 | as RC-7 | B16, D14 |
| RC-9 | `POST /api/v1/auth/webauthn/authenticate/verify` | behaviour | as RC-7 | as RC-7 | B16, D14 |
| RC-10 | `POST /api/v1/auth/mfa/login` | input, behaviour | `mfa_session_token` required in the body | optional — the cookie stands in when absent; the cookie is cleared on success | B16, 4-A2 |
| RC-12 | `POST …/channel-connections/{provider}/start` | input, behaviour | body `with_page?`; the login returns to `META_REDIRECT_URI` | plus `with_ads?` (the ads configuration); returns to `<FRONTEND_URL>/callback/meta` | B1 D5 (*pending*), B15 D13 (*pending*) |
| RC-13 | `POST …/channel-connections/{provider}/callback` | behaviour | the code exchange sends `META_REDIRECT_URI` | sends `<FRONTEND_URL>/callback/meta` | B1, D5 (*pending*) |
| RC-14 | `POST …/channel-connections/{channel_connection_id}/reconnect` | input | body `with_page?` | plus `with_ads?` | B15, D13 (*pending*) |
| RC-15 | `GET …/channel-connections/{provider}/connect-options` | output | `is_configured` needs four Meta settings; `is_page_login_offered` | `is_configured` needs three; plus `is_ads_login_offered` | B1 D5, B15 D13 (*pending*), 6-A5 |
| RC-17 | `PATCH …/accounts/{channel_account_id}/settings` | body + response | 15 settings fields; no hand-over or quiet-hours switch | + `is_hand_over_enabled` (default true), + `is_quiet_hours_enabled` (default false) in body and response | B8, D9, D10 (*pending*) |
| RC-18 | `GET /social/channel-accounts/{channel_account_id}` | response | `settings` without the switches | `settings` + both switches | the settings object is one shape (B8) |
| RC-19 | `POST …/pause` | response | as RC-18 | as RC-18 | same object |
| RC-20 | `POST …/resume` | response | as RC-18 | as RC-18 | same object |
| RC-21 | `GET …/sending-status` | a lane's `wait_reason` value | `box · gap · hour_limit · day_limit · not_before · stop · test` | + `quiet_hours` (`next_run_at` the next 08:00) | the owner sees why replies wait (7-D8, *pending your answer (D10)*) |
| RC-22 | `POST …/conversations/{instagram_conversation_id}/messages` | behaviour only | the reply takes the conversation when nobody holds it; the contact's run goes on | on: same take + the open runs stop (`hand_over`); off: no take, runs go on | D9 |
| RC-24 | `GET …/conversations/counts` | query | no query; the whole organization | optional `channel_account_id` → that account's counts | B12 |
| RC-26 | `GET /contact-tags` | rows listed | only tags with a count above 0 | every tag of the account, empty ones last | B4, *pending your answer (D8)* |
| RC-27 | `POST /contacts/bulk-deletions` | timing + response | first piece at once; `{ action, matched_count, is_queued }` | first piece after 10 s; + `id` (`cbac_…`), + `restore_until` | D12 |
| RC-31 | `GET /automations` | response rows | `runs_started`, `tapped_percent`, … | + `followers_count`, + `messages_count` | D11 |
