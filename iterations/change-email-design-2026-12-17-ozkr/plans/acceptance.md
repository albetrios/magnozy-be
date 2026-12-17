# Acceptance — change-email-design-2026-12-17-ozkr

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| A1 E1–E10 all render through the one shared v4 layout | intake-files/BRIEF.md › Acceptance criteria | pass | 10/10 render through `baseTemplate`: snapshot suite E1–E10; `account-notice.template.ts` replaced the bare fragments; screenshots `plans/screenshots/*--desktop.png` |
| A2 The layout uses the v4 tokens and the Magnozy mark | intake-files/BRIEF.md › Acceptance criteria | pass | `EMAIL_COLOR` / `EMAIL_PASTEL` / `EMAIL_FONT` in `email-parts.util.ts` copied from the v4 artifact; brand lockup in every screenshot |
| A3 Codes in the code block; links as the primary button (printed URL removed by [D-C1](decisions.md)) | intake-files/BRIEF.md › Acceptance criteria | pass | `emailCodeBlock` in E1/E2; `emailButton` in E4/E5/E10; no printed URL (D-C1 guard test in the snapshot suite, `email-parts.util.unit.test.ts`) |
| A4 Security notices render the "This wasn't you?" callout | intake-files/BRIEF.md › Acceptance criteria | pass | `withNotYouCallout` on E6–E9; `account-notice.template.unit.test.ts`; handler tests assert "This wasn't you?" / "¿No fuiste tú?" |
| A5 New copy in `en` and `es`; escaping tests pass | intake-files/BRIEF.md › Acceptance criteria | pass | en/es key sets equal (20 added, 26 rewritten, 1 removed); escaping tests in base, invitation, verification-code, notification and email-parts suites green |
| A6 Snapshot tests cover every email | intake-files/BRIEF.md › Acceptance criteria | pass | `email-template.snapshot.unit.test.ts` — 10 snapshots (E1–E10) plus the D-C1/D-C3 guard test |
| A7 Screenshot of every email, desktop and mobile | intake-files/BRIEF.md › Acceptance criteria | pass | 40 PNGs in `plans/screenshots/` (before, desktop, phone, dark) and the before/after artifact |
