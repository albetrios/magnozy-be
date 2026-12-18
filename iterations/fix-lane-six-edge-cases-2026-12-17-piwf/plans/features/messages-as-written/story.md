Status: ready
Kind: flow
Depends on: none

# messages-as-written — fix-lane-six-edge-cases-2026-12-17-piwf

## Stories

A person reading an error sees `image/png`, not `image&#x2F;png`.

## Rules

- Shared i18next options do not HTML-escape (I18N1).
- Email HTML still escapes its own values.

## Acceptance criteria

- AC4: An error that names allowed file types shows `image/png`, never `&#x2F;`
- AC5: Email templates still escape the values they put into HTML

## Work items

- ROUTE R3 in [KICKOFF.md](../../../KICKOFF.md); requirements: `quality.messages-show-values-as-written`.
