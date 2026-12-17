Status: ready
Kind: flow
Depends on: none

# owner-and-team-lists — fix-lane-four-edge-cases-2026-12-17-mmqy

## Stories

As a team owner, I can't make a second Owner by a role change; as an admin, saving a notification rule twice never fails; as a member, my team list never drops a team.

## Rules

- A role change refuses the Owner role with 400 on `role_ids` (MB1).
- Every `updated_at` the notification-policy repository writes is never before the row's `created_at` (NP1).
- The "my teams" list takes only its own page markers (OG1).

## Acceptance criteria

- AC1: A role change to the Owner role answers 400 on `role_ids`; one Owner remains
- AC2: Four saves of one notification rule at once all answer 200, one rule stored
- AC3: "My teams" with another list's marker returns its first page

## Work items

- ROUTE R1, R2, R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `access.owner-role-by-transfer-only`, `operations.notification-rule-save-repeatable`, `operations.my-teams-own-page-marker`.
