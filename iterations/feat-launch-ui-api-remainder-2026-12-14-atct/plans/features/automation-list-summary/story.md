Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member I want each automation row to show its keywords and first message so that I recognise it without opening it.

## Rules
- Built from the row's keywords and steps in the list's one query (`operations.automation-list-summary`, `quality.list-without-n-plus-one`).

## Acceptance criteria
- Automation list rows carry `summary` with keywords, first message, first button title and message count — intake-files/BRIEF.md:76

## Work items
- `operations.automation-list-summary`
- `quality.list-without-n-plus-one`
