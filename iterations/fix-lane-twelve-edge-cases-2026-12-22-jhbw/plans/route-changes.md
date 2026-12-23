# Route changes — fix-lane-twelve-edge-cases-2026-12-22-jhbw

Iteration `fix-lane-twelve-edge-cases-2026-12-22-jhbw` · MODE initial · Intake hash `c5237d8455bf` · 2026-12-22

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Instagram conversation messages | 0 | 2 | 0 |
| Instagram conversations | 0 | 3 | 0 |

No route is added, removed or renamed, and no success status, access rule, idempotency rule, request body or error changes. These routes change what they answer (paths under `/api/v1`; the webhook route `POST /api/v1/app/social/channel-connections/meta/webhooks/instagram` is unchanged — its intake's writes change, [worker-changes.md](worker-changes.md)):

## Instagram conversation messages

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages` | contact · read (team only) | route 164 — the message page: a late-confirmed reply (C1), each message's `reaction` (C2), an Instagram-app message's files and kind (C3), a story reply's story (C4) | [BRIEF.md:7-10](../intake-files/BRIEF.md) | R1 (C1): unchanged path; a late-confirmed reply reads `sent` — [AS-BUILT R1](../AS-BUILT.md) (`d9c4f0a`); R2 (C2): `reaction` = her newest reaction (`findContactReactions`) — [AS-BUILT R2](../AS-BUILT.md); R3 (C3): an `instagram_app` message's `kind` and `attachments` (with `caption`) from its echo — [AS-BUILT R3](../AS-BUILT.md) (`9cac87e`); R4 (C4): a `story_reply`'s `attachments[0]` = `{ type: 'story_reply', url }` — [AS-BUILT R4](../AS-BUILT.md) (`963bb92`), route 164's description names it since the R4 review ([D33](decisions.md): one copy per reply) |
| RC-2 | CHANGED | POST | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}/messages/{instagram_conversation_message_id}/reactions` | contact · update (team only) | route 166 — the message we reacted to, answered with her reaction (C2) | [BRIEF.md:8](../intake-files/BRIEF.md), [D15](decisions.md) | R2: the message we reacted to answered with her newest reaction — [AS-BUILT R2](../AS-BUILT.md) |

## Instagram conversations

| # | Change | Method | Path | Access | Operation | Source | Built |
| --- | --- | --- | --- | --- | --- | --- | --- |
| RC-3 | CHANGED | GET | `/api/v1/app/social/instagram/conversations` | contact · read (team only) | route 155 — `last_message.preview` of a reaction (C2) | [BRIEF.md:8](../intake-files/BRIEF.md), [:20](../intake-files/BRIEF.md) | R2: `last_message.preview` the emoji for a reaction, written at intake — [AS-BUILT R2](../AS-BUILT.md) |
| RC-4 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/{instagram_conversation_id}` | contact · read (team only) | route 158 — `last_message.preview` of a reaction (C2) | [BRIEF.md:20](../intake-files/BRIEF.md) | R2: `last_message.preview` the emoji for a reaction, written at intake — [AS-BUILT R2](../AS-BUILT.md) |
| RC-5 | CHANGED | GET | `/api/v1/app/social/instagram/conversations/changes` | contact · read (team only) | route 157 — `last_message.preview` of a reaction (C2) | [BRIEF.md:20](../intake-files/BRIEF.md) | R2: `last_message.preview` the emoji for a reaction, written at intake — [AS-BUILT R2](../AS-BUILT.md) |

Every other route that answers the conversation object (routes 159–162 and mark unread: change, take, release, read, unread) reads the same stored preview, so it shows the emoji too; the shape does not change.

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET …/conversations/{instagram_conversation_id}/messages` | output (C1) | a team reply settled `failed` `no_answer` / `worker_lost` whose echo came late shows `failed` — next to an `instagram_app` copy of itself | the reply shows `sent` (`failure_reason: null`), and no `instagram_app` copy | [D12](decisions.md)–[D14](decisions.md) |
| RC-1 | same | output (C2) | `reaction` is `{ emoji }` only on a reaction row (its own), `null` on every message she reacted to | every message's `reaction` is her newest reaction to it (`{ "emoji": "❤️" }`), `null` when none or unsent; a reaction row still shows its own and is still listed as kind `reaction` | [D15](decisions.md), [D16](decisions.md) |
| RC-1 | same | output (C3) | an `instagram_app` message is always kind `text` with `attachments: []` — a photo from the app is an empty bubble | its kind is its first file's (`image`, `video`, `audio`, `file`, `shared_post`) and `attachments` holds its files (Meta's link, then our copy's link) | [D18](decisions.md), [D19](decisions.md) |
| RC-1 | same | output (C4) | a `story_reply` has `attachments: []` | its first attachment is the story she answered: `{ "type": "story_reply", "url": … }` (Meta's link, then our copy's), the story mention's shape | [D20](decisions.md) |
| RC-2 | `POST …/messages/{instagram_conversation_message_id}/reactions` | output (C2) | the message's `reaction` is `null` | her newest reaction to that message, as in the page | [D15](decisions.md) |
| RC-3, RC-4, RC-5 | the conversation list, one conversation, the changes poll | output (C2) | `last_message` of a reaction: `{ kind: "reaction", preview: null }` | `{ kind: "reaction", preview: "❤️" }` — for reactions taken in from the deploy on (no backfill) | [D17](decisions.md) |
| — | `POST …/messages/{instagram_conversation_message_id}/retry` (route 7) | behaviour (C1, no change of its rules) | a reply its late echo had made an `instagram_app` copy of could still be retried with `confirm_resend` — a third copy | a late-confirmed reply is `sent`, so the retry answers `409 instagram_message_not_retryable`, as for every sent reply | [D14](decisions.md) |
| — | same (route 7) | behaviour (R1 review) | a retry that failed again got its first `sent_at` back and the retry's reason — its own late echo, or the first send's after a `503`, became an `instagram_app` copy | a retry that fails `no_answer` keeps the retry time; one that reaches nothing puts its first `sent_at` back and keeps a maybe-delivered first try's reason — either late echo confirms the reply; the route's description says so | [D26](decisions.md), [D27](decisions.md) |
