Status: ready
Kind: flow
Depends on: none

# upload-confirm-delete — fix-lane-one-edge-cases-2026-12-17-rksc

## Stories

As a user uploading a file, a double "done" never breaks my file, and a deleted file leaves nothing behind.

## Rules

- Confirm locks the row and is idempotent (UP1).
- Delete and the tombstone clean-up remove the object at its real key (UP2, UP3).

## Acceptance criteria

- AC10: Two confirms at the same moment both answer OK and the upload ends confirmed
- AC11: An upload deleted during its confirm leaves no object in storage

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `files.confirm-repeatable`, `files.delete-removes-object`, `background.tombstone-removes-real-object`.
