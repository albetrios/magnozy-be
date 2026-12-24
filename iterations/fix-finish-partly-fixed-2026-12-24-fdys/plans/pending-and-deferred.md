# Pending and deferred — fix-finish-partly-fixed-2026-12-24-fdys

## Still open in this iteration

- **R4 #10, a worker restart during the recount.** A review found that the recount could take a refused DM out twice. The fix (a mark on each send attempt, migration `20261224130000`) and an upgrade test from main are in progress. Result: RECOUNT_RESULT_PLACEHOLDER

## Deploy steps

1. **Before the next production release**, count the holders of tags that are not composed: `docs/reference/data/migrations.md` › Long-held locks in the release after v9.9.0. Up to about 20,000, deploy off-peak; above that, time the migration on a branch of production first ([D25](decisions.md)).
2. The migrations run before the new worker starts.
3. The recount runs 10 minutes after the new worker starts ([D12](decisions.md)). Look at "DMs sent this month" after that, not before.

## Open questions

| Question | Why it matters | Who can answer |
| --- | --- | --- |
| What does a link-only share really carry, and does reading posts by date (`since` / `until`) work as documented? | R4 #3 was checked only with a fake Instagram ([D6](decisions.md), [D19](decisions.md), [D30](decisions.md)) | someone with a real Instagram account |
| Is `BILLING_PERIOD_COUNTERS_ENABLED` on in production? | Only with it on is a tag pair saved during the deploy joined by itself; with it off, the pair waits for Manage tags ([D10](decisions.md)) | the owner |

## Known limits, left as they are

- A share that carries only a picture file's address gets no thank-you. Instagram's own file link is different: [D19](decisions.md).
- Not tested live: saving at the exact moment a message is sent, and comment automations (R4 #2).
- The other limits: `AS-BUILT.md` › Standing deviations, and [D20](decisions.md) for the seconds when both releases run.

## Deferred: separate tasks, suggested and not built

- A delete button on the phone in the automation builder (magnozy-fe).
- The remaining cases where Go live promises first and refuses after (magnozy-fe).
- A late comment's time is still read from Instagram inside a database slot (`readLateCommentTime`, older code).
