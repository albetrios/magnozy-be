# Brief — Redesign every outgoing email in the Magnozy v4 look

## What changes

Every transactional email the backend sends today uses a generic grey-and-blue layout (`#2563eb`
button, system font, no brand), and two families — the account security notices and the
"address already has an account" email — are sent as a bare `<p>` fragment with no layout at all.
After this change every outgoing email shares one Magnozy v4 layout, taken from the "Magnozy v4
Conversations" design artifact (its colour tokens, type, radii, buttons and tone of voice):

- a branded header — the Magnozy mark and wordmark;
- a white card on the v4 page background, v4 radius and soft shadow;
- an eyebrow (what kind of email this is), a heading and the body copy in the v4 ink colours;
- one primary button in the v4 primary style, with the plain link printed under it;
- a code block for one-time codes — large, spaced monospace digits in a tinted panel;
- a callout panel for warnings ("This wasn't you?") in the v4 danger tint;
- a footer: why you got this email, and the automated-message line.

The emails in scope, one layout each:

| # | Email | Sent when |
| --- | --- | --- |
| E1 | Sign-in code | a person asks for a code to sign in |
| E2 | Email-change code | a person proves a new address during an email change |
| E3 | Address already has an account | an email change names an address that already has an account |
| E4 | Confirm your email | a signed-in person asks for the confirm link |
| E5 | Team invitation | a member invites someone to an organization (created or resent) |
| E6 | Security notice — new sign-in factor | an authenticator app or passkey is added |
| E7 | Security notice — recovery codes replaced | new recovery codes are created |
| E8 | Security notice — email address changed | the sign-in address changes (sent to the old address) |
| E9 | Security notice — other sessions signed out | every other session is signed out |
| E10 | Notification email | an in-app notification is also emailed (Instagram, automations, broadcasts, billing, team) |

## Why

The emails are the first thing a new user sees (the sign-in code) and the voice of every alert
afterwards. They must look like the product the person signs in to, read as trustworthy (security
notices in particular), and render well in Gmail, Apple Mail and Outlook, light and dark.

## Affected screens, entities and routes

- Screens: none (emails only; the frontend is unchanged)
- Entities: none
- Routes: none

## Rules

- Copy stays translated: every new line of copy is a `mail:` key in `en` and `es`.
- Every untrusted value (names, organization names, notification title and message, URLs) stays
  HTML-escaped; an action URL that is not `http(s)` is still dropped.
- Email-safe HTML: table layout, inline styles on every element that matters, no web fonts
  required (fonts degrade to system stacks), no external images (the mark is inline), width 600 px,
  a mobile breakpoint, a hidden preheader, `color-scheme` meta for dark-mode clients.
- Subjects and what each email says do not change in meaning; delivery, the outbox, idempotency and
  tags do not change.
- A one-time code stays a code to type, never a link.

## Acceptance criteria

- [ ] E1–E10 all render through the one shared v4 layout (no email is sent as a bare fragment).
- [ ] The layout uses the v4 tokens (ink, primary, background, line, radius) and the Magnozy mark.
- [ ] Codes render in the code block; links render as the primary button plus the printed URL.
- [ ] Security notices render the "This wasn't you?" callout.
- [ ] Every new copy line exists in `en` and `es`; escaping tests still pass.
- [ ] Snapshot tests cover every email; the template unit tests pass.
- [ ] A screenshot of every email (E1–E10), desktop and mobile, is attached to the iteration.

## Out of scope

Marketing emails, a plain-text alternative part, new email types, notification preferences,
sending infrastructure (outbox, queue, Resend), and the frontend.
