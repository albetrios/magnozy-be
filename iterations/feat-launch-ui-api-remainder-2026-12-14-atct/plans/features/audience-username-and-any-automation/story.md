Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member I want to build audiences by "in any automation" and by handle so that I can target contacts without naming one automation.
- As a team member I want to filter the contacts list by handle and by "in any automation" so that I find people quickly.

## Rules
- No automation named = any automation of the account (`operations.segment-any-automation`).
- Handle: contains or is, any case, leading @ ignored (`operations.segment-username-condition`, `operations.contact-list-username-filter`).
- `in_any_automation` = any stored run, or none (`operations.contact-list-any-automation-filter`).

## Acceptance criteria
- A segment `automation` condition without `automation_id` matches contacts in any automation; a `username` condition filters by handle; the contacts list honours `username` and `in_any_automation` — intake-files/BRIEF.md:74

## Work items
- `operations.segment-any-automation`
- `operations.segment-username-condition`
- `operations.contact-list-username-filter`
- `operations.contact-list-any-automation-filter`
