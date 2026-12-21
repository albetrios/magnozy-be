Status: ready
Kind: flow
Depends on: none

# export-names-role — fix-lane-eleven-edge-cases-2026-12-21-xehz

## Stories

- As a person who asks for their data I want each team's entry to name my role there (Owner, Viewer, …) so that the file says what I can do in each team.

## Rules

- UE1–UE2: `role` is the main role's name (or `null` when none is readable); `status` is the membership status (`files.data-export-names-role`).

## Acceptance criteria

- AC1: Owner of one team and Viewer of another → `role: "Owner"` and `role: "Viewer"`, `status: "active"` beside each — intake-files/BRIEF.md:31

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirements: `files.data-export-names-role`.
