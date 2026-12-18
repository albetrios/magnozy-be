# Route changes — fix-lane-one-edge-cases-2026-12-17-rksc

No route is added, removed or renamed, and no success status changes. These routes change what they answer for bad input or under a race:

| Route | Before | After | Source |
| --- | --- | --- | --- |
| Every route whose body or query takes free text through the shared string helpers (team, API key, team settings, automation, profile, bug report, passkey, Instagram account settings, saved reply, contact, contact tag, broadcast, segment, inbox and contact searches) | a NUL answered 500; a name of only invisible characters was accepted | 400 validation error naming the field | [BRIEF 1–2](../intake-files/BRIEF.md) · TX1–TX3 |
| Any route whose write hits a NUL or untranslatable byte in Postgres | 500 "Something went wrong" | 400 with a clear message | [BRIEF 1](../intake-files/BRIEF.md) · TX4 |
| `POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages` | after a 503, a resend with the same key made a second row; a failed send still moved state, assignment and analytics | one delivery, no second retryable copy; a failed send moves nothing | [BRIEF 3–4](../intake-files/BRIEF.md) · CM1–CM2 |
| `POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages/:instagram_conversation_message_id/retry` | a Retry of a copy already sent again went out a second time | the replaced copy can't be retried; a successful Retry applies the state changes then | [BRIEF 3–4](../intake-files/BRIEF.md) · CM1–CM3 |
| `POST /api/v1/uploads/:upload_id/confirm` | a second confirm could mark a good file failed | idempotent: OK again, the upload stays confirmed | [BRIEF 5](../intake-files/BRIEF.md) · UP1 |
| `DELETE /api/v1/uploads/:upload_id` | a delete racing a confirm left the final object in storage | serialized with confirm; the object at its real key is removed | [BRIEF 6](../intake-files/BRIEF.md) · UP2 |
