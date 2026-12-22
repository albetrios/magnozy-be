# Brief — Server side of bugs 7 and 10: adding back a disconnected Instagram account, and pausing automations on disconnect

## What changes

1. **Bug 7 (server side).** When an owner logs in to Meta again for a business whose connection was
   disconnected (every account of it disconnected, the connection revoked), the callback answers
   `outcome: connected` and `is_reconnect: false` — not `reconnected`. `reconnected` (and
   `is_reconnect: true`) is answered only when the organization still had a live (not revoked)
   connection of that business before the login. The accounts list is unchanged: a disconnected
   account the login shares stays `free`, so the website shows it to pick.
2. **Bug 10.** Disconnecting an Instagram account (Settings › Connected accounts › Disconnect, from
   the list or the account page) pauses every live automation of that account in the same commit,
   as the Disconnect box promises ("Its automations are paused right away. Connect it again later
   and resume them."). Adding the account back never resumes them: the owner presses Resume.

## Why

- Bug 7: after disconnecting an account the owner cannot add it back — the website reads
  `reconnected` and shows "Reconnected · 0 accounts are working again" while the account stays
  disconnected. The server called the login a reconnect only because the revoked connection row
  was reused.
- Bug 10: the box (and the design, settings-connected-accounts.md) says the automations are paused,
  but the server left them live, so when the account came back they answered customers at once,
  before the owner checked or resumed anything.

## Affected screens, entities and routes

- Screens: Connect Instagram sheet (callback answer), Settings › Connected accounts (Disconnect),
  Automations list (status after a disconnect).
- Entities: channel connection, channel account, automation.
- Routes: `POST /app/social/channel-connections/{provider}/callback` (outcome / is_reconnect only);
  `DELETE` disconnect of one channel account (route 8, its route description changes from
  "Automations stay live" to "its live automations are paused").

## Rules

- Bug 7: a connection row that existed but was `revoked` before the login counts as a first
  connect for `outcome` and `is_reconnect`; any other existing status (connected, error) is still a
  reconnect. The row and its public id are still reused. Nothing else in the answer changes.
- Bug 10: only `live` automations of the disconnected account are paused; drafts, paused and
  deleted ones are untouched. The pause is the normal owner pause (status `paused`), in the
  disconnect's commit; open runs follow the pause's existing rule. A repeat disconnect still
  answers 404 and pauses nothing. Disconnecting a whole connection (every account) pauses every
  account's live automations the same way, if that path revokes accounts. Re-adding the account
  never changes automation status. Tenant isolation as today (organization scope).

## Acceptance criteria

- [ ] Bug 7: a login for a business whose connection was revoked (its only account disconnected)
      answers `outcome: connected`, `is_reconnect: false`, and lists the disconnected account as
      `free`.
- [ ] Bug 7: a login for a business with a live connection still answers `outcome: reconnected`.
- [ ] Bug 10: disconnecting an account with a live automation leaves that automation `paused`; its
      drafts and already paused automations are unchanged; automations of other accounts are
      unchanged.
- [ ] Bug 10: after the account is added back, the automation is still `paused`, and a matching
      comment starts no run and sends no DM until the owner goes live again.
- [ ] Bug 10: the disconnect route's description no longer says "Automations stay live".

## Out of scope

- The website (bug 7's pick step and its pick idempotency key are the magnozy-fe iteration).
- Bugs other than 7 and 10 (for example the stale top bar after a disconnect, the last-account
  guard, the Settings Reconnect button).
- Any new route, table or migration.
