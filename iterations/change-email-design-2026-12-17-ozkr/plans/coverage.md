# Coverage — change-email-design-2026-12-17-ozkr

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| intake-files/BRIEF.md › What changes | One shared v4 layout (header, card, eyebrow, heading, button, code block, callout, footer) | `notifications.email-layout` | email-layout | A1, A2 | covered |
| intake-files/BRIEF.md › table E1–E2 | Sign-in and email-change code emails | `notifications.code-emails` | email-catalogue | A3 | covered |
| intake-files/BRIEF.md › table E3 | Address already has an account | `notifications.address-taken-email` | email-catalogue | A1 | covered |
| intake-files/BRIEF.md › table E4 | Confirm your email | `notifications.link-emails` | email-catalogue | A3 | covered |
| intake-files/BRIEF.md › table E5 | Team invitation | `notifications.link-emails` | email-catalogue | A3 | covered |
| intake-files/BRIEF.md › table E6–E9 | Security notices | `notifications.security-notice-emails` | email-catalogue | A4 | covered |
| intake-files/BRIEF.md › table E10 | Notification email | `notifications.notification-email` | email-catalogue | A1 | covered |
| intake-files/BRIEF.md › Rules | Translated copy in `en` and `es` | `quality.translated-copy` | email-catalogue | A5 | covered |
| intake-files/BRIEF.md › Rules | Escaping, `http(s)` action URLs only | `quality.escaping` | email-layout | A5 | covered |
| intake-files/BRIEF.md › Rules | Email-safe HTML (tables, inline styles, 600 px, mobile, dark mode) | `quality.email-client-safe` | email-layout | A2 | covered |
| intake-files/BRIEF.md › Acceptance | Snapshot tests for every email | `quality.email-snapshots` | email-catalogue | A6 | covered |
| intake-files/BRIEF.md › Acceptance | Screenshots of every email | `quality.email-screenshots` | email-catalogue | A7 | covered |
| intake-files/BRIEF.md › Out of scope | Plain-text part | — | — | — | out-of-scope ([D-B5](decisions.md)) |

## Reconciliation

n/a — a brief from scratch carries no `PRD.md` or `schema-routes.md` to reconcile.

## Delta

n/a — Baseline `none` (MODE initial).
