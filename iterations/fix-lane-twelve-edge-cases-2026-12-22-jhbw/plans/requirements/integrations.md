# Integrations requirements — fix-lane-twelve-edge-cases-2026-12-22-jhbw

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `integrations.late-echo-confirms-team-reply` | CHANGED | Meta's echo of a team reply that arrives after the reply was settled `failed` with a maybe-delivered reason (`no_answer`, `worker_lost`) — within the two-minute window, and looking like the reply (the same text, or a file for a file reply) — confirms that reply: `sent`, Meta's id, no reason, the accepted-reply change once; no Instagram-app message, never the Instagram app's take. An echo matching no reply of ours is still the account's own Instagram-app message | [late-echo-confirms-reply](../features/late-echo-confirms-reply/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `integrations.late-echo-confirms-team-reply` | only a reply still `sending` matched its echo; a late echo made an `instagram_app` copy and handed the conversation to the Instagram app | a failed maybe-delivered reply the echo looks like is confirmed `sent`, with the change an on-time answer makes | D12, D13, D14 |
