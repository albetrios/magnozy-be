# fix-inbox-keys-audit-and-invites-2026-12-22-iorf — as built

What was actually built, row by row, against the approved plan in [`KICKOFF.md`](KICKOFF.md). Started 2026-12-22.

## Rows

| # | Row | Planned | Actually built |
| --- | --- | --- | --- |
| R2 | Bug 34 — a turned-off key stays off | rotate refuses a key that is not ACTIVE: 409 `api_key_revoked`; nothing retired, nothing minted | As planned, after the expiry check (an expired key that is also off answers `api_key_expired`: turning it on would not help). Added: `rotate()` and `update()` read the key `FOR UPDATE` (new `findByPublicIdForUpdate`), so a turn-off at the same moment can no longer be undone unchecked; the loser of two rotates now answers 404 (was 409). No other path brings a key back. Tests: unit 37, route 45, new race file 3 (two fail before the fix), also green as the RLS role |
| R1 | Bug 12 — replies in order (server side) | One lock per conversation over the time stamp, save, Instagram's send and the settlement, for a reply and a retry | As planned: `withReplyTurn` in the message service on the existing `withRedisLock` (60 s TTL, 15 s wait, 200 ms poll, fail open). No turn in time → 503 `instagram_unavailable`, nothing saved or sent. Longest locked section 20 s of Instagram calls; the request's idempotency placeholder (60 s) covers upload 10 + wait 15 + send 20. Tests: 6 unit and 4 integration cases fail before the fix; service unit 50/50, integration 35/35 after |
| R3 | Bug 36 — audit times and order | The log row takes the outbox row's time; batch processed by time, then id | As planned, microseconds kept (text → timestamptz), claim sorted by `created_at, id`. **Not in the plan:** the daily export now holds a day back while an event of that day still waits in the outbox (the oldest of the three days is exported regardless) — before, a late row got the next day's date and was exported there; with its true time it would have missed its closed day for good. Tests: 3 drain, 1 claim and 1 export case fail before the fix; drain 10/10, export + retention 9/9, audit unit 97, as the RLS role 24 |
