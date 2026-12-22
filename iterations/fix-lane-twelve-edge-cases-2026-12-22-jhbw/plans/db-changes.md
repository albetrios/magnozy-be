# Data changes — fix-lane-twelve-edge-cases-2026-12-22-jhbw

No table, column, constraint, policy or function is added, changed or removed. **One index is added at the R2 review** ([D32](decisions.md)) — `idx_instagram_conversation_messages_contact_reactions`, migration `20261222104605_app_instagram_conversation_messages_contact_reactions.sql`; the plan had none (a Standing deviation in [AS-BUILT](../AS-BUILT.md)). What changes is what the intake writes into existing columns and what one more read selects ([D16](decisions.md): an index `be-sql-design-guard` asks for at kickoff is recorded here and in `AS-BUILT.md`).

| Object | Change | Before → after |
| --- | --- | --- |
| `app.instagram_conversation_messages` — a team reply settled `failed` (`no_answer`, `worker_lost`) | values only (C1) | stays `failed` when its echo comes late, and the echo is stored as a second, `instagram_app` row → `send_status` `sent`, `meta_message_id` the echo's, `failure_reason` cleared; no second row ([D12](decisions.md)–[D14](decisions.md)); of several candidates the one the echo looks like, then one still `sending`, then the oldest ([D34](decisions.md)); a caption's echo clears the `text_not_sent` its file's echo saved ([D35](decisions.md)) |
| `app.instagram_conversation_messages` — her `reaction` rows | read (C2) | read only as rows of the page → also read by the page's second query: her newest reaction per target Meta id, from the page's oldest message's time less `INSTAGRAM_ECHO_HOLD_MINUTES` on ([D15](decisions.md), [D16](decisions.md), [D31](decisions.md)) |
| `app.instagram_conversation_messages` — index | NEW (R2 review) | none → `idx_instagram_conversation_messages_contact_reactions` `(instagram_conversation_id, sent_at DESC) WHERE kind = 'reaction' AND sender_type = 'contact'` — the reaction read walks her reactions only ([D32](decisions.md)); a release-time check of the build's length before production ([D36](decisions.md)) |
| `app.instagram_conversation_messages` — an `instagram_app` row | values only (C3) | `kind` always `text`, `attachments` `[]` → the kind from its first file and its files (Meta's link, then our copy's upload id after the copy) ([D18](decisions.md), [D19](decisions.md)) |
| `app.instagram_conversation_messages` — a `story_reply` row | values only (C4) | `attachments` only `message.attachments` (usually `[]`) → the story first (`type` `story_reply`, Meta's link, then our copy's upload id) ([D20](decisions.md)) |
| `app.instagram_conversations` — `last_message_preview` | values only (C2) | `null` when the newest message is a reaction → the reaction's emoji; no backfill ([D17](decisions.md)) |
| `app.instagram_conversations` — `taken_by` on a late echo of our reply | values only (C1) | `instagram_app` → never the Instagram app's; the accepted-reply change of an on-time answer instead ([D14](decisions.md)) |

## Overview

```mermaid
erDiagram
  instagram_conversation["instagram_conversation · EXISTING · app.instagram_conversations"]
  instagram_conversation_message["instagram_conversation_message · EXISTING · app.instagram_conversation_messages"]
  instagram_conversation ||--o{ instagram_conversation_message : "holds"
  instagram_conversation_message ||--o{ instagram_conversation_message : "reacted to by (reaction.target_meta_message_id → meta_message_id)"
```

## Stage 1 — the tables the rows read and write (no schema change)

### instagram_conversation_message

- **Holds:** every message of a conversation, both ways — split by month of `sent_at`, kept 12 months.
- **Table:** `app.instagram_conversation_messages` (EXISTING).
- **Sources:** [BRIEF.md:7](../intake-files/BRIEF.md) (C1), [:8](../intake-files/BRIEF.md) (C2), [:9](../intake-files/BRIEF.md) (C3), [:10](../intake-files/BRIEF.md) (C4).
- **Added / replaced:** one partial index, `idx_instagram_conversation_messages_contact_reactions` (R2 review, [D32](decisions.md)); otherwise the values above.
- **Open:** none.

```mermaid
erDiagram
  instagram_conversation_message["instagram_conversation_message · EXISTING · app.instagram_conversation_messages"] {
    id id PK
    id instagram_conversation_id FK "→ instagram_conversation"
    choice sender_type "contact · automation · broadcast · team_member · instagram_app"
    choice kind "CHANGED: an instagram_app row takes the kind of its first file"
    text text
    json attachments "CHANGED: an instagram_app row's files; a story_reply's story first"
    json reaction "her reaction's emoji and target Meta id — now also read for its target (NEW partial index of her reactions)"
    text meta_message_id "CHANGED: a late-confirmed reply takes the echo's"
    choice send_status "CHANGED: failed → sent on a late echo"
    text failure_reason "CHANGED: cleared on a late echo"
    datetime sent_at
  }
```

### instagram_conversation

- **Holds:** one conversation per contact and account — its state, holder and newest message.
- **Table:** `app.instagram_conversations` (EXISTING).
- **Sources:** [BRIEF.md:7](../intake-files/BRIEF.md) (C1, `taken_by`), [:8](../intake-files/BRIEF.md) (C2, the preview).
- **Added / replaced:** nothing in the schema; the values above.
- **Open:** none.

```mermaid
erDiagram
  instagram_conversation["instagram_conversation · EXISTING · app.instagram_conversations"] {
    id id PK
    choice taken_by "CHANGED: a late echo of our reply never sets instagram_app"
    datetime last_message_at
    choice last_message_sender_type
    text last_message_preview "CHANGED: a reaction's emoji"
  }
```
