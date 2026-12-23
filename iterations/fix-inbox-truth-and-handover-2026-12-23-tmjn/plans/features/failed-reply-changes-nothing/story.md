# failed-reply-changes-nothing

Status: ready
Kind: flow
Depends on: none

## Stories

- As a customer I want the automation to answer my tap when the team's answer never reached me.

## Rules

- Only a reply Instagram took stops it. (`background.failed-reply-changes-nothing`)

## Acceptance criteria

- AC6: A team reply that fails or is refused leaves the customer's automation running: her next tap gets the answer (bug #4). — intake-files/BRIEF.md:41
- AC7: The failed reply re-sent and taken by Instagram stops the automation then and assigns the chat (bug #4). — intake-files/BRIEF.md:42

## Work items

- `background.failed-reply-changes-nothing`
