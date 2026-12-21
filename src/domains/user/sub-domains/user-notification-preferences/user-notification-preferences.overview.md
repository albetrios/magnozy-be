`src/domains/user/sub-domains/user-notification-preferences/`

# User notification preferences

Parent: [user](../../user.overview.md)

## Purpose

A person's notification choices per **kind × channel** (feat-instagram-dm-sending UN9, UN10, P87):
`GET /users/me/notification-preferences` (route 135) answers the seven kinds of `NOTIFICATION_KINDS`
(`src/shared/constants/notification.constants.ts`) — automation problem, contact details left, team
change, billing, weekly summary, broadcast or past comments done, team inbox
reply window closing — each with its types and its `EMAIL`, `IN_APP`, `WEB_PUSH` channels (`is_enabled`, `is_default`,
`is_locked`, `is_offered`). Six kinds are email only (feat-notifications-links-tags-and-inbox
NT1–NT3): `IN_APP` and `WEB_PUSH` read `is_enabled: false`, `is_offered: false`. `automation_problem`
offers `EMAIL` and `IN_APP`, both on by default (fix-instagram-flow-tests S-INTAKE-26); its
`WEB_PUSH` reads not offered. `PUT` (route 136) saves 1–21 `{ kind, channel, is_enabled }` items; the retired kinds `direct_message_limit` and
`instagram_conversation_new_message` (`RETIRED_NOTIFICATION_KIND_NAMES`) are accepted and dropped
before the save for one release (change-flowdm-no-limits D32) — their types
(`billing.usage_threshold`, `instagram.conversation_new_message`) are in no kind, nothing sends the
new-message email any more, and their stored rows are no longer read. The notify dispatch
reads the same rows before each send (`notification-dispatch.service.ts`, UN11).

## Key invariants

- **Stored per type, spoken per kind**: one `auth.user_notification_preferences` row per
  `(user, notification_type, channel)` (unique natural key, the upsert target); a save writes the row
  of every type of the kind in one transaction. Only the items sent change.
- **A missing row is the kind's default** (D54; NT4): email on for all seven kinds. A person who had
  switched a kind's email off keeps it off — the stored row wins (no migration, L-D17).
- **Offered channels** (`offeredChannels`, NT1): a channel the kind does not offer (`WEB_PUSH` for
  every kind, `IN_APP` for all but `automation_problem`) is always off, whatever a stored row says, and the dispatch writes no
  in-app row for it.
- **One rule for read and send**: `resolveNotificationKindChannel` — a not-offered channel is off; a
  locked channel is on; else the kind's stored rows (all must be on); else the default.
- **Always sent, never in the grid**: billing email (`is_locked`), `security.alert` and the other types
  in no kind; the organization's mute (`tenancy.organization_notification_policies`) still wins.
- **The organization's rule at send** (D13): the dispatch reads the organization's rule for the type
  and channel on top of this one rule — a live mute silences the channel; `is_mandatory` sends it
  even over a stored off; with no stored row, the rule's `default_enabled` replaces the kind's
  default. The preferences read shows the person's own choices and is unchanged.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> default: no row → the kind's default
  default --> chosen: PUT /users/me/notification-preferences (rows for every type of the kind)
  chosen --> chosen: a later PUT of the same kind × channel (upsert)
```

## Failure modes

- **Billing email set off** → `422` with reason `notification_preference_locked`; nothing is written.
- **A not-offered channel set on** (`WEB_PUSH` of any kind, `IN_APP` of all but `automation_problem`) → `422` with reason
  `notification_channel_not_offered`; nothing is written. Set off, it is accepted and writes nothing.
- **Empty list, over 21 items, a repeated kind × channel, an unknown kind or channel (`SMS`)** → `400`.
