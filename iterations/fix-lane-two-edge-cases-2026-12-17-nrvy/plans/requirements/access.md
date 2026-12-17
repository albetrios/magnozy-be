# Access requirements — fix-lane-two-edge-cases-2026-12-17-nrvy

Who may do what.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `access.email-code-way-once` | CHANGED | The email-code sign-in way is held once per person; an extra copy can be removed while one remains | [email-code-once](../features/email-code-once/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.email-code-way-once` | any number of email-code rows, none removable | one; a second add is 409, a duplicate is removable | [D18](../decisions.md) |
