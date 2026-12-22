# fix-inbox-keys-audit-and-invites-2026-12-22-iorf — as built

What was actually built, row by row, against the approved plan in [`KICKOFF.md`](KICKOFF.md). Started 2026-12-22.

## Rows

| # | Row | Planned | Actually built |
| --- | --- | --- | --- |
| R2 | Bug 34 — a turned-off key stays off | rotate refuses a key that is not ACTIVE: 409 `api_key_revoked`; nothing retired, nothing minted | As planned, after the expiry check (an expired key that is also off answers `api_key_expired`: turning it on would not help). Added: `rotate()` and `update()` read the key `FOR UPDATE` (new `findByPublicIdForUpdate`), so a turn-off at the same moment can no longer be undone unchecked; the loser of two rotates now answers 404 (was 409). No other path brings a key back. Tests: unit 37, route 45, new race file 3 (two fail before the fix), also green as the RLS role |
