Status: ready
Kind: flow
Depends on: none

# audience-search-at — fix-lane-nine-edge-cases-2026-12-21-xshh

## Stories

- As a team member I want to search my audience for `@ana_shop`, the way Instagram names are written, so that I find the contact `ana_shop`.

## Rules

- The contacts search drops one leading `@` after its 3–200 length check; an `@` inside the text is searched as typed (CS1, C2 — `operations.contact-search-drops-at`).
- One shared helper drops it, also for the `username` filter and every other place that strips a leading `@` (CS2, [D16](../../decisions.md)).

## Acceptance criteria

- AC3: `q=@ana_shop` lists `ana_shop` as `q=ana_shop` does; `q=@a` answers 400; `q=ana@shop.com` is searched as typed — [intake-files/BRIEF.md:36](../../../intake-files/BRIEF.md)

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.contact-search-drops-at`.
