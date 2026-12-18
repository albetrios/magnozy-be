Status: ready
Kind: flow
Depends on: none

# api-key-scopes-once — fix-lane-six-edge-cases-2026-12-17-piwf

## Stories

A team admin making an API key gets a clear 400 when a scope is listed twice.

## Rules

- `scopes` lists each scope once (KEY1).

## Acceptance criteria

- AC3: An API key with a scope listed twice answers 400 naming `scopes`; nothing created

## Work items

- ROUTE R2 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.api-key-scope-once`.
