# Acceptance — fix-lane-twelve-edge-cases-2026-12-22-jhbw

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Evidence is filled at Close from the row's verification in `AS-BUILT.md`.

| # | Criterion | Brief line | Row | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| AC1 | A team reply settled `failed` / `no_answer` (and one settled `worker_lost`) whose echo arrives afterwards ends `sent` with Meta's id and no failure reason; no `instagram_app` row is stored for that echo; the conversation is never taken by the Instagram app — a held one keeps its holder, a free one moves as for an on-time answer ([D14](decisions.md)). An echo with other text stays an `instagram_app` message and the reply stays `failed`; an unmatched echo is still stored as an `instagram_app` message (no regression) (#1) | [intake-files/BRIEF.md:30](../intake-files/BRIEF.md) | R1 | | open |
| AC2 | After she hearts our message, the message page shows that message with `reaction: { "emoji": "❤️" }` (her reaction row still listed, kind `reaction`); the conversation's `last_message` is kind `reaction` with preview `❤️` (#4) | [intake-files/BRIEF.md:31](../intake-files/BRIEF.md) | R2 | | open |
| AC3 | An Instagram-app echo with one photo is stored with that photo as its attachment (kind `image`), and its file is copied like a customer's — the copy enqueued after the commit and written by the same job (#6) | [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | R3 | | open |
| AC4 | A story reply with `reply_to.story.url` is stored with the story as its attachment — `attachments[0]` `{ type: "story_reply", url }`, the same shape as a story mention's (#9) | [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | R4 | | open |
