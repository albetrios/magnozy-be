Status: ready
Kind: flow
Depends on: none

# ended-membership-releases-chats — fix-lane-nine-edge-cases-2026-12-21-xshh

## Stories

- As an Owner I want the chats a removed member had taken to become unassigned so that someone else can answer them.
- As a contact waiting for an automation message held because a member had taken the chat, I want it sent once that member is gone.

## Rules

- Every membership ending releases the conversations it holds in the same transaction; a rollback releases nothing (MS1, IC1, C5 — `operations.membership-end-releases-conversations`).
- Each released conversation's held messages are woken after the commit, best effort (`background.release-wakes-held-messages`).
- `take` is unchanged; conversations held by members who left before the fix are not rewritten ([D18](../../decisions.md)); a suspended member's holds are deferred ([D19](../../decisions.md)).

## Acceptance criteria

- AC4: after a member holding a conversation is removed, it answers `taken_by: null`, `taken_by_member_id: null`, counts as unassigned and its held messages are woken; leaving does the same; another member's conversation stays held — [intake-files/BRIEF.md:37](../../../intake-files/BRIEF.md)

## Work items

- ROUTE R4 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.membership-end-releases-conversations`, `background.release-wakes-held-messages`.
