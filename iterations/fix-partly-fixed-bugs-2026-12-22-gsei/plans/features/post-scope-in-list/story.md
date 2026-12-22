Status: ready
Kind: flow
Depends on: none

# post-scope-in-list — fix-partly-fixed-bugs-2026-12-22-gsei

## Stories

- As an owner I want each comment automation in my list to say which posts it answers (any, one post, the next post, a date range) so that I can tell them apart without opening each one.

## Rules

- AL1: every list row answers target_scope, target_starts_at and target_ends_at as the one-automation read does; additive (`data.list-row-post-scope`).

## Acceptance criteria

- AC1: a Next post and a Date range comment automation's list rows carry `target_scope` `next` / `between` with their dates; OpenAPI and the route docs say so — intake-files/BRIEF.md:32

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirements: `data.list-row-post-scope`.
