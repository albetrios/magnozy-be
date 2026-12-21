Status: ready
Kind: flow
Depends on: none

# future-cursor-reloads — fix-lane-nine-edge-cases-2026-12-21-xshh

## Stories

- As a team member whose phone clock runs a few minutes ahead I want the inbox to keep updating live so that I see new messages without reloading.

## Rules

- A changes cursor later than the server's now answers `is_full_reload_needed: true`, no items and `next_since` = the server's now minus the settle window — the existing "too old" answer; no tolerance (IC3, C3 — `realtime.future-cursor-full-reload`, [D20](../../decisions.md)).

## Acceptance criteria

- AC5: `since` one hour after the server's now answers `is_full_reload_needed: true`, no items, `next_since` at the server's now minus the settle window; a poll with it answers changes as usual — [intake-files/BRIEF.md:38](../../../intake-files/BRIEF.md)

## Work items

- ROUTE R6 in [KICKOFF.md](../../../KICKOFF.md); requirements: `realtime.future-cursor-full-reload`.
