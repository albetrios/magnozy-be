# no-chats-for-viewer

Status: ready
Kind: flow
Depends on: none

## Stories

- As an owner I want a teammate's chats freed when I make them a Viewer so that customers get their answers.

## Rules

- Only a member who may answer chats holds one; losing the right releases them. (`access.holder-may-answer`)

## Acceptance criteria

- AC8: An Editor holding two chats is made Viewer: both are Unassigned at once and the waiting automation answers go out; made Admin: both stay (bug #5). — intake-files/BRIEF.md:43
- AC9: A chat cannot be assigned to a Viewer (bug #5). — intake-files/BRIEF.md:44

## Work items

- `access.holder-may-answer`
