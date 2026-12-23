Status: ready
Kind: flow
Depends on: none

# edit-keeps-the-broadcast — fix-broadcasts-tell-the-truth-2026-12-23-pkas

## Stories

- As an owner who fixes a word in a scheduled broadcast I want it to stay on until the fixed copy takes its place so that my customers always get it.

## Rules

- The copy takes the old one's place in one step; a refusal changes nothing (BT1) (`operations.edit-never-loses`).
- A broadcast that started goes on (BT3) (`operations.started-is-not-replaced`).

## Acceptance criteria

- AC1: Editing a scheduled broadcast whose segment was deleted saves, keeps the same people, and schedules the new copy (bug 16). — intake-files/BRIEF.md:40
- AC2: When saving or scheduling the edited copy is refused or the connection drops, the original broadcast is still scheduled (bug 16). — intake-files/BRIEF.md:41
- AC3: With the editor open past the start, the editor says the broadcast started and how many people got it (bug 17). — intake-files/BRIEF.md:42
- AC4: Save draft, or Schedule, after the start leaves the broadcast sending to everyone and keeps the change as a new draft (bug 17). — intake-files/BRIEF.md:43

## Work items

- ROUTE R1, R2 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.edit-never-loses`, `operations.started-is-not-replaced`.
