# Email design research — change-email-design-2026-12-17-ozkr

Researched 2026-12-17 (Asia/Calcutta) at the owner's request: "take the best references for email
design from any brand, remove the copy-link kind of thing, research whether subjects carry the brand,
then design top notch". Postmark, React Email's site and bradfrost.com were not reachable from this
session's network, so a few points rely on search summaries and are marked as such.

## 1. References studied

| Brand email | What it does well | What we take |
| --- | --- | --- |
| Linear — login code ([React Email community recreation](https://github.com/resend/react-email/tree/canary/apps/demo/emails/Community/magic-links)) | Logo, one heading ("Your login code for Linear"), one button, the code in a tinted mono chip, the expiry in one line, a quiet footer | One idea per email; the code in mono on a tint; brand named in the code email's heading |
| Slack — confirm email (same repo) | Huge heading, one line of instruction, the code centred in a big grey panel, then a short "didn't ask?" line | The code panel as the email's hero, the instruction above it |
| Vercel — team invite (same repo) | "Join {inviter} on Vercel" preview, both avatars, one centred button | Name who invited you and to what before the button |
| Yelp — recent login (same repo) | A bordered card, a bold heading, one red action | A security notice says what happened, then what to do |
| Stripe — welcome (same repo) | A calm grey frame, generous white space, a hairline divider before the footer | Generous padding, hairlines rather than boxes |
| Magnozy v4 prototype (the owner's artifact) | Plum ink on lilac/blush pastels, Bricolage Grotesque headings, DM Mono eyebrows, 20 px cards, a tilted gradient logo tile | The whole visual language — see [KICKOFF › D-B1](../KICKOFF.md) |

Patterns every strong reference shares (also the guidance in [Sequenzy's transactional
roundup](https://www.sequenzy.com/email-examples/transactional) and [Customer.io's 18
examples](https://customer.io/learn/lifecycle-marketing/best-transactional-emails)):

- the thing the reader came for (code, button, fact) sits at the top; branding comes second;
- one primary action, never two;
- short copy: one line of why, one of what to do, one of "not you?";
- a quiet footer that says why the email was sent.

## 2. The "copy this link" fallback — removed

Vercel and Linear still print the raw URL under the button. The owner asked to drop it. The button is
a table-cell link, so it works with images off and in every client
([Litmus dark-mode and rendering guide](https://www.litmus.com/blog/the-ultimate-guide-to-dark-mode-for-email-marketers)),
and the printed URL was the email's least readable and most phishable-looking part.
**Decision D-C1:** no printed URL in any email; `mail:copyUrlPrompt` is removed.

## 3. Should the subject carry the brand?

| Source | Says |
| --- | --- |
| Postmark / Wildbit transactional best practices ([guide](https://postmarkapp.com/guides/transactional-email-best-practices), [deck](https://speakerdeck.com/wildbit/transactional-email-best-practices)) — via search summary, page unreachable here | Avoid redundancy between the From name and the subject; it wastes the characters a phone shows |
| Postmark — [using a proper From name](https://postmarkapp.com/blog/tips-using-a-proper-from-name) — via search summary | The company name as the From name is enough for account email; keep it constant |
| [Zoho ZeptoMail — transactional subject lines](https://www.zoho.com/zeptomail/articles/transactional-email-subject-lines.html) | Subjects state the action plainly; no promotional wording |
| [Loops — verification examples](https://loops.so/examples/account-verification-email-examples), [LoginRadius](https://www.loginradius.com/blog/growth/best-practices-verification-emails-effective/) | Verification subjects name the product or the action ("Your [Brand] verification code") |
| Linear (reference above) | "Your login code for Linear" — the code email names the product |

Our From name is already the brand (`EMAIL_FROM_NAME`, default `PROJECT_BRAND_NAME` = Magnozy).

**Decision D-C2:**
- **Code emails carry the brand** ("Your Magnozy sign-in code"). People get codes from many
  services at once; the brand says which one, helps inbox search, and is how the reference brands
  do it.
- **The invitation carries the brand** ("Jane invited you to Studio Collective on Magnozy"), as
  Vercel does: the recipient may never have heard of the product.
- **Every other subject leaves it out** — the From name already says Magnozy, and the reader's
  phone shows only about 35–40 characters.

## 4. The code in the subject or preview?

[Security guidance](https://www.volanea.com/blog/magic-link-otp-emails) and a [write-up on OTPs in
subjects](https://medium.com/@d09r/security-risks-of-sending-otps-in-email-subject-line-30ccb75619b7)
treat the subject and preview text as public: lock screens, watches and notification mirrors show them.
Putting the code there is convenient, but it shows the code to anyone near the phone. Today our
preheader carries the code.

**Decision D-C3:** the code appears only in the body. The subject names the brand and the purpose.
The preheader says how long the code lasts. (unverified: Apple Mail's code AutoFill on iOS 17+ reads
the body as well, so taking the code out of the subject should not break AutoFill — Apple publishes
no rules for it; see [Cult of Mac](https://www.cultofmac.com/819421/ios-17-autofill-verification-codes-safari-mail-app/).)

## 5. Dark mode and clients

- Gmail (iOS/Android) and Outlook for Windows invert colours themselves, and they ignore
  `prefers-color-scheme`. Apple Mail and Outlook.com follow it
  ([Litmus](https://www.litmus.com/blog/the-ultimate-guide-to-dark-mode-for-email-marketers),
  [Customer.io](https://customer.io/learn/message-composing/email-dark-mode)).
- So we use pastels that survive inversion and plum ink with WCAG-AA contrast. We also ship a
  `prefers-color-scheme: dark` block with the v4 dark tokens for Apple Mail, and set the
  `color-scheme` meta to `light dark`.
- The logo is text plus a CSS tile, so it never shows up as a white box when colours invert
  ([D-B3](decisions.md)).
