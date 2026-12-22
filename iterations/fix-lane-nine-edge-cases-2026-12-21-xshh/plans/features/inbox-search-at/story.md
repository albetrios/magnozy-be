Status: ready
Kind: flow
Depends on: audience-search-at (the shared helper)

# inbox-search-at — fix-lane-nine-edge-cases-2026-12-21-xshh

## Stories

- As a team member I want to search the inbox for `@ana` so that I find the conversation with `ana_shop`.

## Rules

- The conversations search drops one leading `@` after its 2–64 length check, with the shared helper (IC2, C2 — `operations.conversation-search-drops-at`).

## Acceptance criteria

- AC6: `q=@ana` lists the conversation of `ana_shop` as `q=ana` does; `q=@` answers 400 — [intake-files/BRIEF.md:39](../../../intake-files/BRIEF.md)

## Work items

- ROUTE R5 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.conversation-search-drops-at`.
