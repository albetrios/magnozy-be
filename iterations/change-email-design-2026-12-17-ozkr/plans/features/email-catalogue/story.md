Status: ready
Kind: flow
Depends on: email-layout

## Stories
- As a person signing in I want the code to stand out so that I can type it quickly.
- As an account owner I want security notices to say clearly what changed and what to do if it wasn't me.
- As an invited teammate I want to see who invited me to what and one clear button.

## Rules
- E1–E10 each use the layout's parts (`notifications.code-emails`, `notifications.link-emails`, `notifications.address-taken-email`, `notifications.security-notice-emails`, `notifications.notification-email`).
- Copy in `en` and `es` (`quality.translated-copy`).

## Acceptance criteria
- A3 Codes render in the code block; links as the primary button plus the printed URL — intake-files/BRIEF.md › Acceptance criteria
- A4 Security notices render the "This wasn't you?" callout — intake-files/BRIEF.md › Acceptance criteria
- A5 Every new copy line exists in `en` and `es`; escaping tests pass — intake-files/BRIEF.md › Acceptance criteria
- A6 Snapshot tests cover every email — intake-files/BRIEF.md › Acceptance criteria
- A7 A screenshot of every email, desktop and mobile — intake-files/BRIEF.md › Acceptance criteria

## Work items
- `notifications.code-emails`, `notifications.link-emails`, `notifications.address-taken-email`, `notifications.security-notice-emails`, `notifications.notification-email`, `quality.translated-copy`, `quality.email-snapshots`, `quality.email-screenshots`, `integrations.mail-provider-unchanged`
