Status: ready
Kind: flow
Depends on: none

# true-report-numbers — fix-broadcasts-tell-the-truth-2026-12-23-pkas

## Stories

- As an owner who reads a report I want its numbers to follow one rule so that they add up and match the list.

## Rules

- Not sure people count in sent (BR1) (`operations.sent-one-rule`).
- A person counts once in tapped (BR2) (`operations.taps-per-person`).

## Acceptance criteria

- AC9: With unclear answers, Matched equals Sent + Skipped + Failed once done, Sent equals the Sent filter, and the note says how many are not confirmed (bug 22). — intake-files/BRIEF.md:48
- AC10: One person tapping three times and another once shows 2 Tapped, 100% of sent, equal to the Tapped filter; opening a tracked link counts a person once (bug 23). — intake-files/BRIEF.md:49

## Work items

- ROUTE R4, R5 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.sent-one-rule`, `operations.taps-per-person`.
