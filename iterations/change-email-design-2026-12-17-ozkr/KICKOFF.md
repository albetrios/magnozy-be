# KICKOFF — change-email-design-2026-12-17-ozkr

## 1. Header

| Field | Value |
| --- | --- |
| Iteration | `change-email-design-2026-12-17-ozkr` (type `change`, topic `email-design`, Process `full`) |
| Mode | initial |
| Baseline | none |
| Intake mode | brief |
| Intake note | 1 received (BRIEF.md) · from scratch |
| Drop placed | 2026-12-17 |
| Intake hash | `6e2bcc15db09` |
| Schema-routes | — (brief from scratch: no `schema-routes.md`) |
| Branch | `change/email-design`, cut from `0def0db` |
| Planned | 2026-12-17 |

## 2. Goal and scope

Every outgoing email (E1–E10 in [BRIEF.md](intake-files/BRIEF.md)) renders through one shared
layout in the Magnozy v4 look.

- **In scope:** the shared layout and its parts; the ten emails; their `en` and `es` copy; snapshot
  tests for each; desktop and mobile screenshots of each.
- **Out of scope:** a plain-text part ([D-B5](plans/decisions.md)); new email types; notification
  preferences; the outbox, queue and provider; the frontend ([D-A2](plans/decisions.md)).

## 3. Locked decisions

| Id | Decision |
| --- | --- |
| D-A1 | `change` / `email-design`, Baseline `none` |
| D-A2 | Backend only |
| D-A3 | Intake mode `brief` from scratch |
| D-A4 | Commit after every green row; push once after the freeze |
| D-A5 | Run through; the screenshots are the review of record |
| D-B1 | The look comes from the "Magnozy v4 Conversations" artifact |

## 4. Features and order

1. [email-layout](plans/features/email-layout/story.md) (screen)
2. [email-catalogue](plans/features/email-catalogue/story.md) (flow — depends on email-layout)

## 5. ROUTE

| # | Work item | Kind | Depends on | Skill/driver | Acceptance | Assignee | Status |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The shared v4 layout and its parts (header, card, eyebrow, heading, paragraph, button + printed link, code block, callout, footer) | feature | — | `/be-build-requirement` · be-i18n-message-guard · be-test-generator | A1, A2 | Claude | open |
| R2 | E1–E9: code, link, invitation, address-taken and security-notice emails on the layout, copy in `en` + `es` | feature | R1 | `/be-build-requirement` · be-i18n-message-guard · be-test-generator | A3, A4, A5 | Claude | open |
| R3 | E10: the notification email on the layout | background | R1 | `/be-build-requirement` · be-test-generator | A1, A5 | Claude | open |
| R4 | Snapshots for E1–E10 and the screenshots (desktop + mobile) | flow | R2, R3 | be-test-generator | A6, A7 | Claude | open |

## 6. Requirements index

| Identifier | File |
| --- | --- |
| `notifications.email-layout` · `notifications.code-emails` · `notifications.address-taken-email` · `notifications.link-emails` · `notifications.security-notice-emails` · `notifications.notification-email` | [notifications.md](plans/requirements/notifications.md) |
| `quality.translated-copy` · `quality.escaping` · `quality.email-client-safe` · `quality.email-snapshots` · `quality.email-screenshots` | [quality.md](plans/requirements/quality.md) |
| `integrations.mail-provider-unchanged` | [integrations.md](plans/requirements/integrations.md) |

## 7. Open AMBER items

- [D-B2](plans/decisions.md) — bare-fragment emails wrapped in the layout.
- [D-B3](plans/decisions.md) — the logo is an inline table-and-text mark, not a hosted image.
- [D-B4](plans/decisions.md) — system font fallbacks, no required web-font request.

## 8. Standing deviations

n/a — Baseline `none`.

## 9. Definition of done

Every ROUTE row `done`; `plans/acceptance.md` filled; the `AS-BUILT.md` summary and Standing
deviations written; the Close gates green; `plans/test-report.md` and its log row written.

## 10. Verification

Acceptance: the `BRIEF.md` acceptance criteria, traced in `plans/acceptance.md`. Tests: each row and
the Close run the tests the change can reach (`pnpm test:select`); the change touches
`src/infrastructure/mail/` — if that is on the escalation list the Close runs the full suite once.
The Close writes the test report (`pnpm iteration:test-report`).
