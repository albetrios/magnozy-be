Status: ready
Kind: flow
Depends on: none

# honest-audience-filters — fix-audience-tags-notes-and-filters-2026-12-23-rfip

## Stories

- As an owner I want each audience filter to hold exactly the people its name says so that a broadcast reaches the right people.

## Rules

- Contract C1–C5 in [routes-final.md](../../routes-final.md) (`operations.sent-a-message`).
- Contract C1–C5 in [routes-final.md](../../routes-final.md) (`operations.commented-on-post`).
- Contract C1–C5 in [routes-final.md](../../routes-final.md) (`operations.any-source-automation`).

## Acceptance criteria

- AC2: The direct-message window holds the 3 DM senders and not the commenter; story replies and taps count; list, segment and broadcast count agree; the old window is unchanged — intake-files/BRIEF.md:43
- AC3: "Commented" on a post holds a person whose words matched nothing and one who commented with no comment automation live; the segment count matches; any post is unchanged — intake-files/BRIEF.md:44
- AC4: `came_in` · `first_automation` without a value holds only people with a first automation, saves in a segment and combines with a tags rule; with a value unchanged — intake-files/BRIEF.md:45

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirement `operations.sent-a-message`.
- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirement `operations.commented-on-post`.
- ROUTE R4 in [KICKOFF.md](../../../KICKOFF.md); requirement `operations.any-source-automation`.
