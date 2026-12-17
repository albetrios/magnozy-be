Status: ready
Kind: flow
Depends on: none

# clear-error-answers — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

## Stories

A team member, an app or a person clicking a link always gets the normal error — with a request id and a clear message — and an address that can name nothing answers "not found".

## Rules

- FE1–FE2: router errors go through the app error handler; too-long parameter 404, bad URL 400 ([routes-final § 1](../../routes-final.md)).
- TL1: every impossible short-link code answers 404 ([§ 7](../../routes-final.md)).

## Acceptance criteria

- AC1: A path id of 101+ letters answers the normal error body with a request id, not `FST_ERR_MAX_PARAM_LENGTH` (#22)
- AC11: A 65-letter and a 5,000-letter short-link code both answer 404 "link not found" (#28)

## Work items

- ROUTE R1, R8 in [KICKOFF.md](../../../KICKOFF.md); requirements: `quality.impossible-ids-are-not-found`.
