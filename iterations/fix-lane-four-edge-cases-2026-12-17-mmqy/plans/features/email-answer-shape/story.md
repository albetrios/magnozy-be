Status: ready
Kind: flow
Depends on: none

# email-answer-shape — fix-lane-four-edge-cases-2026-12-17-mmqy

## Stories

As a business, the emails my automation collects can receive mail; the comment report shows what was saved.

## Rules

- No two dots in a row, no dot at either end of the name part (CE1).
- The comment report stores the saved (normalised) email (CE2).

## Acceptance criteria

- AC8: "a..b@example.com", ".a@example.com", "a.@example.com" refused; " A.B+Tag@Example.COM " saved and reported as "a.b+tag@example.com"

## Work items

- ROUTE R8 in [KICKOFF.md](../../../KICKOFF.md); requirements: `data.email-shape-no-double-dot`, `background.email-step-keeps-saved-email`.
