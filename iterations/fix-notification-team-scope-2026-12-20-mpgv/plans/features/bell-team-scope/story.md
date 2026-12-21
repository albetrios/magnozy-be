Status: ready
Kind: flow
Depends on: none

## Stories
- As a member of two teams I want the bell in Team B to show, count and clear only Team B's notices (and my account-level ones) so that I never fix the wrong team or lose Team A's real problems.

## Rules
- The open team is the signed `org` claim (`operations.bell-list-team-scope`).
- A notice with no team shows in every team ([D6](../../decisions.md)).
- A cached count serves only the team it was counted in (`quality.unread-count-cache-per-team`).

## Acceptance criteria
- AC1 — Team B lists none of Team A's notices; still its own and the no-team ones — [BRIEF.md:56](../../../intake-files/BRIEF.md)
- AC2 — Team B's badge counts only its own and no-team unread — [BRIEF.md:57](../../../intake-files/BRIEF.md)
- AC3 — a count cached in Team A is not served in Team B — [BRIEF.md:58](../../../intake-files/BRIEF.md)
- AC4 — mark-all-read in Team B leaves Team A unread; `updated_count` counts only what it marked — [BRIEF.md:59](../../../intake-files/BRIEF.md)
- AC5 — a test fails on main and passes with the fix — [BRIEF.md:60](../../../intake-files/BRIEF.md)
- AC6 — the live repro shows the fix — [BRIEF.md:61](../../../intake-files/BRIEF.md)

## Work items
- `operations.bell-list-team-scope`, `operations.unread-count-team-scope`, `operations.mark-all-read-team-scope`, `quality.unread-count-cache-per-team`
