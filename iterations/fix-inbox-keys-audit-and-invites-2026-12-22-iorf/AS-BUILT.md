# fix-inbox-keys-audit-and-invites-2026-12-22-iorf — as built

What was actually built, row by row, against the approved plan in [`KICKOFF.md`](KICKOFF.md). Started 2026-12-22.

## Rows

| # | Row | Planned | Actually built | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- |
| R2 | Bug 34 — a turned-off key stays off | rotate refuses a key that is not ACTIVE: 409 `api_key_revoked`; nothing retired, nothing minted | As planned, after the expiry check (an expired key that is also off answers `api_key_expired`: turning it on would not help). Added: `rotate()` and `update()` read the key `FOR NO KEY UPDATE` (new `findByPublicIdForUpdate`), so a turn-off at the same moment can no longer be undone unchecked; the loser of two rotates now answers 404 (was 409). No other path brings a key back. Tests: unit 37, route 45, new race file 3 (two fail before the fix), also green as the RLS role | a090939 | 2026-12-22 · owner (the bug-run prompt is the row review) |
| R1 | Bug 12 — replies in order (server side) | One lock per conversation over the time stamp, save, Instagram's send and the settlement, for a reply and a retry | As planned: `withReplyTurn` in the message service on the existing `withRedisLock` (60 s TTL, 15 s wait, 200 ms poll, fail open). No turn in time → 503 `instagram_unavailable`, nothing saved or sent. **Changed in review (D22):** a file is uploaded to Instagram inside the turn too, so a later text never passes it; longest locked section 30 s of Instagram calls, and the request's idempotency placeholder (60 s) covers wait 15 + upload 10 + send 20. Tests: 6 unit and 4 integration cases fail before the fix; service unit 53/53, integration 35/35 after | 26e8ac8, 744082b | 2026-12-22 · owner (the bug-run prompt is the row review) |
| R3 | Bug 36 — audit times and order | The log row takes the outbox row's time; batch processed by time, then id | As planned, microseconds kept (text → timestamptz), claim sorted by `created_at, id`. **Not in the plan:** the daily export now holds a day back while an event of that day still waits in the outbox (the oldest of the three days is exported regardless) — before, a late row got the next day's date and was exported there; with its true time it would have missed its closed day for good. Tests: 3 drain, 1 claim and 1 export case fail before the fix; drain 10/10, export + retention 9/9, audit unit 97, as the RLS role 24 | 75ac6ff, 744082b | 2026-12-22 · owner (the bug-run prompt is the row review) |
| R4 | Bug 38 — an old invite link | New migration on the preview function; the same case in accept and decline | As planned: an accepted invitation whose membership is `invited` again answers `revoked` (preview) and `invitation_revoked` (accept, decline). **Added:** issuing an invitation revokes any still-open one on that membership — a person removed before accepting and invited again had two working links (D20). After the second link is accepted the first reads `accepted`: the person is a member. Tests: 4 cases fail before the fix; preview + service 86/86, membership 300 + 53, RLS 211, migration policy 30 after | c2ae6ac, 744082b | 2026-12-22 · owner (the bug-run prompt is the row review) |
| R5 | Acceptance, tests, gates | `plans/acceptance.md`, the relevant tests across R1–R4 | AC1–AC9 met; every gate green, the database lane in parts (`plans/test-report.md` § 5); the reported steps of all four bugs repeated in the running app | 744082b | 2026-12-22 · owner (the bug-run prompt is the row review) |

## Summary

- **Planned, not built** (deferred, user OK): none.
- **Built, not planned:** the daily audit export waits for a day's late events (D19); issuing an invitation revokes any still-open one on the same membership (D20); a file reply takes its turn before its upload (D22); rotate and rename lock the key's row, so a turn-off at the same moment holds.
- **Frontend route map:** `plans/frontend-route-map.md`; magnozy-fe's half is the iteration of the same name there.
- **Follow-ups for the next iteration:** none.

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| none | — | a brief with no design drop; the build matches BRIEF.md | — | — |
