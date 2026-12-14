`src/domains/app/sub-domains/onboarding-checklist/`

# Onboarding checklist

Parent: [App](../../app.overview.md)

## Purpose

The automations home's first steps (feat-launch-ui-api-remainder routes-final § 6, D16, ROUTE row R8): whether the
organization has connected an account, put an automation live, replied in the inbox and sent a broadcast. A read model
with no table and no cache — route 13, `GET /app/onboarding/checklist`, computes the four booleans on each request.

## Layout

- `onboarding-checklist.repository.ts` — the one statement of four `EXISTS` over `app.channel_accounts`,
  `app.automations`, `app.instagram_conversation_messages` and `app.broadcasts` (read by their schema objects only)
- `onboarding-checklist.service.ts` — route 13's read: the organization, the team check, the statement
- `onboarding-checklist.controller.ts` / `.routes.ts` / `.serializer.ts` / `.types.ts` / `.constants.ts` — route 13
- `__tests__/unit/` — the serializer, the service and the statement's database suite
- `__tests__/integration/` — route 13 over HTTP

## Key invariants

- **The four steps (D16):** `account_connected` — an account `connected` now (an `error` or `revoked` one does not
  count); `first_automation_live` — an automation, deleted or not, with `published_at` set; `first_inbox_reply` — a
  conversation message from a `team_member`; `first_broadcast_sent` — a broadcast, deleted or not, in `sending`,
  `waiting_for_chats` or `done`.
- **Gate `automation:read`, team organizations only (6-D2)** — `404 team_organization_required` on a personal one.
- **RLS:** one unit under the caller's organization context, and each probe filters by `organization_id` — another
  organization's rows never count.
- **No writes, no audit entry, no Meta call.**
