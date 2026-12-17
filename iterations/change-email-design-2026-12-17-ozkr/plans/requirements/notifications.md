# Notifications

- `notifications.email-layout` — every outgoing email renders through one shared Magnozy v4 layout: the mark and wordmark, an eyebrow, a heading, body copy, an optional primary button with the printed link, an optional code block, an optional warning callout, and a footer.
- `notifications.code-emails` — the sign-in code (E1) and the email-change code (E2) show the code in the code block with its lifetime.
- `notifications.address-taken-email` — the "address already has an account" email (E3) renders in the layout.
- `notifications.link-emails` — the confirm-email (E4) and invitation (E5) emails show the primary button and the printed link.
- `notifications.security-notice-emails` — the four security notices (E6–E9) render in the layout with the "This wasn't you?" warning callout.
- `notifications.notification-email` — an emailed in-app notification (E10) renders in the layout, the primary button only for a safe `http(s)` action link.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `notifications.email-layout` | generic grey layout, blue `#2563eb` button, system font, no brand | the v4 layout and tokens | BRIEF › What changes |
| `notifications.address-taken-email` | a bare `<p>` fragment | the v4 layout | [D-B2](../decisions.md) |
| `notifications.security-notice-emails` | a bare `<p>` fragment | the v4 layout with the callout | [D-B2](../decisions.md) |
| `notifications.code-emails` | code as plain large text | code in the tinted monospace code block | BRIEF › What changes |
| `notifications.link-emails` | blue button | v4 primary button | BRIEF › What changes |
| `notifications.notification-email` | generic layout, "View Details" | v4 layout, eyebrow, "Open in Magnozy" | BRIEF › E10 |
