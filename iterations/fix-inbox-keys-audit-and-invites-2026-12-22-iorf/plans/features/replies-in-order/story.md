Status: ready
Kind: flow
Depends on: none

# replies-in-order — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

## Stories

- As a team member who sends two quick replies I want the customer to get them in the order I sent them so that the chat makes sense to both of us.

## Rules

- Replies of one conversation go to Instagram one at a time, each stamped at its own turn; other conversations never wait (IM1–IM3) (`integrations.replies-in-order`).

## Acceptance criteria

- AC1: Two replies sent to one conversation while Instagram is slow on the first reach Instagram in the order they were sent, and the thread lists them in that order (bug 12). — intake-files/BRIEF.md:32
- AC2: A reply in another conversation is not held up by a slow one (bug 12). — intake-files/BRIEF.md:33
- AC3: A retry of a failed reply waits for a reply being sent in the same conversation, and the other way round (bug 12). — intake-files/BRIEF.md:34

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirements: `integrations.replies-in-order`.
