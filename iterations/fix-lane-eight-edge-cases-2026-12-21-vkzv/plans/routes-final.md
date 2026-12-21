# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-eight-edge-cases-2026-12-21-vkzv

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-workers-events`, `be-rls-tenant-isolation-guard`, `be-idempotency-guard`, `be-i18n-message-guard`, the naming rules). This plan owns the contract with magnozy-fe's sibling iteration (C1, [D6](decisions.md)).

**Route review final** — every sub-domain confirmed 2026-12-21 ([D15–D17](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Automation run (matching, once key, waiting run) | `src/domains/app/sub-domains/automation/automation-run/` | 0 (background work) | none | final (rev 1) |
| 2 | Instagram webhook (quick-reply read) | `src/domains/app/sub-domains/instagram-webhook/` | 0 (background work) | § 1 | final (rev 1) |
| 3 | Notification links | `src/domains/notify/sub-domains/notification/` + the notice emitters | 2 (value of `action_url`) | none | final (rev 1) |

Domain total: 0 routes added, 0 removed; the notification reads answer a new `action_url` value. Rules across sub-domains: the uniform method → status policy, the error shape and the idempotency contract stay as they are.

## 1. Automation run

Folder: `src/domains/app/sub-domains/automation/automation-run/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D15](decisions.md))

### 1.1 Decisions

- **AR1** (#36) — a waiting run whose automation is not `live` does not take her typed DM; it stays `waiting`; her DM goes on to the normal matching ([D8](decisions.md)). Today: K1 paused with "keep follow-ups" takes her `beta` and K2 never starts.
- **AR2** (#46 #47) — a `story_reply`, `story_mention` or `shared_post` that level 3 does not take goes on to level 4 (`first_message`, when it is her first message) and level 5 (`default_reply`), the owner-chatting rule unchanged ([D9](decisions.md)). Today: `chooseMessageAutomation` returns `null` for every kind but `message` after level 3.
- **AR3** (#45) — the once key of `story_mention` / `story_repost` with no story id is `mention:<event id>` / `repost:<event id>` ([D10](decisions.md)). Today: `mention:any` / `repost:any`, one thank-you per person ever.

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed.

### 1.4 Permissions

None changed.

### 1.5–1.8 Routes, objects, requests

None (background work).

### 1.9 Errors

None new. The ignore reasons keep their names (`once_per_story`).

### 1.10 Rules worth knowing

- A paused automation's held run is still answered by her taps on its buttons (out of scope; unchanged).
- Level 3 still beats level 4: a story reply that a story-reply automation takes does not also get the welcome, as with a keyword DM.

## 2. Instagram webhook (quick-reply read)

Folder: `src/domains/app/sub-domains/instagram-webhook/` · Status: **final (rev 1, confirmed 2026-12-21)** ([D16](decisions.md))

### 2.1 Decisions

- **WH1** (#41) — a `message` whose quick-reply payload reads (through `readInstagramTapPayload`) as one of our automation buttons is dispatched as the postback a tap on that button is (`button`, `messagePublicId`), as a broadcast's quick reply already is ([D11](decisions.md)). Today: it stays a typed DM and goes to the catch-all.

### 2.2 Open questions

None.

### 2.3–2.9

No table, permission, route or error changes. A quick reply whose payload is not ours (Meta's `user_email` / `user_phone_number`) reads as today.

### 2.10 Rules worth knowing

The payload is never logged (it may hold her text), as today.

## 3. Notification links

Folder: `src/domains/notify/sub-domains/notification/` + every emitter's path constant · Status: **final (rev 1, confirmed 2026-12-21)** ([D17](decisions.md))

### 3.1 Decisions

- **NL1** (#30) — `frontendLinkOf` builds `<FRONTEND_URL>/organization/<slug><page>`; the slug is read once per notice through the notice service's organization port ([D12](decisions.md)).
  *Note 2026-12-21 (as built, [D27](decisions.md)): the builder is `buildNotificationActionUrl` (`notification.service.ts`, pure); the slug comes with the organization's id in `NotificationService.createOrganizationNotifications`, which every notice takes its page through (`actionPage`) — no organization port, no read for a deduplicated notice.*
- **NL2** — contract **C1**, the page of each notice ([D13](decisions.md)):

| Notice | Page (after `/organization/<slug>`) |
| --- | --- |
| automation stopped delivering, missed comments (with an automation) | `/automations/<aut_…>` |
| health problem, missed comments (no automation) | `/automations` |
| inbox (new chat, waiting chats) | `/inbox/<igcv_…>` |
| broadcast ended / cancelled | `/broadcasts/<bc_…>` |
| new contact details | `/audience` |
| Instagram reconnect, token check, owner problem, missed-comment check, weekly summary | `/automations#settings/organization/connected-accounts` |
| plan change | `/automations#settings/organization/billing` |

- **NL3** — stored notices keep their link ([D14](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed.

### 3.4 Permissions

None changed.

### 3.5 Common to every route

The notification routes are unchanged in shape.

### 3.6 Objects returned

`notification.action_url` — the new value above.

### 3.7–3.9

No route, request or error changes.

### 3.10 Rules worth knowing

- A team renamed after a notice was sent keeps the old slug in that notice's link (recorded in [pending-and-deferred.md](pending-and-deferred.md)).
