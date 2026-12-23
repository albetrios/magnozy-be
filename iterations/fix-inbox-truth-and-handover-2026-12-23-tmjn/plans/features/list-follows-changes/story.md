# list-follows-changes

Status: ready
Kind: flow
Depends on: none

## Stories

- As a customer I want a message I took back gone from the team's list so that a secret does not stay readable.

## Rules

- The list line follows its newest message: removed, or the new words. (`data.list-follows-changes`)

## Acceptance criteria

- AC3: The newest message is unsent: the list says "Message removed"; it is edited: the list shows the new words; without a reload, and after one (bug #2). — intake-files/BRIEF.md:38
- AC4: An older message unsent or edited leaves the list line as it is (bug #2). — intake-files/BRIEF.md:39

## Work items

- `data.list-follows-changes`
