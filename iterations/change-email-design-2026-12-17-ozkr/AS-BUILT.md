# change-email-design-2026-12-17-ozkr — as built

The owner's go covered the whole run ([D-A5](plans/decisions.md)). The before/after screenshots are the review of record:
`plans/screenshots/` and the "Magnozy emails — before and after" artifact.

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | The shared v4 layout and its parts | `base.template.ts` rewritten as the v4 layout. It has the brand lockup (a tilted lilac→blush tile with the initial and the lowercase wordmark), a white 24 px card with the v4 gradient edge, an eyebrow pill in the email's one pastel, the body, and a footer (small lockup, tagline, why-you-got-this line, automated line). It is a 600 px table layout with inline styles, a 620 px phone breakpoint, the v4 dark tokens under `prefers-color-scheme: dark`, `color-scheme` metas, and a preheader with filler. New `email-parts.util.ts` holds the tokens (`EMAIL_COLOR`, `EMAIL_PASTEL`, `EMAIL_FONT`) and the parts: heading, paragraph, button, code block, callout, organization panel, and `styleCopyBlock`. `translateMailText` always offers `{{brandName}}` (`PROJECT_BRAND_NAME`) | (1) The printed "copy this URL" fallback was removed rather than restyled. (2) The logo is an initial in a CSS tile, not the v4 bolt SVG. (3) No web font is loaded: the type stacks name the v4 faces first and fall back to system fonts (the Google Fonts link was removed at Close) | (1) owner's mid-build ask. (2) Gmail strips inline SVG, so a hosted or SVG bolt would show an empty tile ([D-B3](plans/decisions.md)). (3) [D-B4](plans/decisions.md); a font request on open sends the reader's IP to a third party | [D-C1](plans/decisions.md) | `1162db3` (local) | 2026-12-17 · owner (run-through go, screenshots) |
| R2 | E1–E9 on the layout, copy in en + es | Code emails: the code in a 40 px DM Mono block (lilac for sign-in, sky for email change), its lifetime, a "never share it" line. Confirm email: mint, one plum button. Invitation: mint, an organization panel (tilted initial tile, "Invited by …"), one button. New `account-notice.template.ts` for the address-taken email and the four security notices: blush, the heading, the locale copy styled, a red "This wasn't you?" callout. The auth handlers render through it; subjects go through `translateMailText`. 20 new `mail:` keys, 26 rewritten, `copyUrlPrompt` removed; en and es | (1) Subjects: the brand is in the code and invite subjects only. (2) The code is out of the preheader. (3) The security subjects are shorter. (4) The invitation subject now names the inviter, so its handler passes `inviterName` | Owner-requested research, [plans/email-design-research.md](plans/email-design-research.md) | [D-C2](plans/decisions.md), [D-C3](plans/decisions.md) | `1162db3` (local) | 2026-12-17 · owner |
| R3 | E10 notification email on the layout | `buildNotificationEmailHtml` renders with a butter eyebrow "Notification", the escaped title and message, an "Open in {{brandName}}" button only for a safe `http(s)` link, and a footer that says how to turn the alerts off | none | — | — | `1162db3` (local) | 2026-12-17 · owner |
| R4 | Snapshots for E1–E10 and the screenshots | The snapshot suite covers all ten emails, plus a D-C1/D-C3 guard. New unit tests: `email-parts.util.unit.test.ts` (6) and `account-notice.template.unit.test.ts` (3). The template, handler and notification tests were updated to the new copy; brand literals go through `PROJECT_BRAND_NAME`. 40 screenshots in `plans/screenshots/`: before (old code at `0def0db`), and after on desktop, phone 390 px and dark. The before/after artifact holds the same images | The brand name in tests is built from `PROJECT_BRAND_NAME` | The project-identity gate refuses a hardcoded brand outside the generated constants | agent-os wins | `1162db3` (local) | 2026-12-17 · owner |

## Revisions to upcoming rows

none.

## Close fix round

- The first `pnpm ci:local --selected` run failed in 5 tests (`email-change.integration.test.ts` and
  `auth-mfa.integration.test.ts`). They looked up outbox rows by the old subjects. They now use the new
  subjects; both files pass (46/46).
- The verifier found two dark-mode contrast gaps: the code caption and the callout title kept their
  light-mode ink. They now carry `mz-code-caption` and `mz-callout-title`, with dark rules. The 10
  snapshots and the dark screenshots were redone.
- The pre-merge review (production hardening) found one major issue: a Google Fonts `<link>` in every email
  sent each reader's IP to Google when the email was opened, which went against D-B4. It was removed.
  It also found two minor ones, both fixed. The invitation subject's names are now one line, cut to
  80 characters (`subjectName`), so the subject fits `mail_outbox.subject` (`varchar(500)`); a new
  unit test checks this. SonarQube's one hotspot (a backtracking tag-stripping regex in
  `account-notice.template.ts`) was replaced by a linear split.
- The "this wasn't me" wording in the auth overview and doc comments was changed to the "This wasn't you?" callout.

## Summary

All ten outgoing emails now render through one v4 layout. Five of them (the four security notices and
the address-taken email) were bare `<p>` fragments before. No email prints a raw URL. No code
appears in a subject or preview. Subjects carry the brand only where it identifies the sender.
Follow-ups, not done here:

- a plain-text alternative part ([D-B5](plans/decisions.md));
- testing in real clients (Litmus or Email on Acid): the screenshots are Chromium renders;
- a hosted PNG of the v4 bolt mark, if the owner wants the bolt over the initial tile;
- self-hosted v4 web fonts (woff2 on our own domain), if the owner wants the v4 faces for readers who don't have them installed.

## Standing deviations

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| Email logo | v4 bolt glyph in the gradient tile | the brand's initial in the gradient tile | change-email-design-2026-12-17-ozkr | [D-B3](plans/decisions.md) |
