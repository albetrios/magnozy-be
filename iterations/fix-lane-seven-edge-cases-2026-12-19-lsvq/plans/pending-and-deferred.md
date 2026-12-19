# Pending and deferred — fix-lane-seven-edge-cases

Written before the freeze (be-kickoff-iteration › Close).

## Deferred work

None: every ROUTE row R1–R8 and R10 (added after approval, D36) is done; R9 (acceptance) is the
Close's `plans/acceptance.md`.

## Observations for a later iteration (not fixed here)

- **One email rule for the whole product (D10).** Contacts now use the real-world check in
  `contact.validator.ts` (`normalizeContactEmail`, R1). Sign-up, sign-in and invites still use the
  auth-owned `trimmedEmail()` (`z.email()`, 255, the Gmail plus rule), which lets addresses such as
  `qa@example-.com` through. Moving both onto one helper changes who can sign up, so it belongs to an
  auth iteration, not a contact bug fix.
- **Emails saved before R1.** Contact emails stored before this change were checked by the old rule;
  the widened `chk_contacts_email` accepts every address the new check keeps, and no row is rewritten.
  A one-off read of the stored emails against the new rule would show whether any address it refuses
  is still saved (not run here: no production data in this lane).
- **Residual risk accepted (D34, beside D18).** A person without 2FA in a team that requires it can be
  signed in by whoever controls only her mailbox, who can then enroll their own authenticator app and
  reach the team. Before #28 there was no session at all; nobody is locked out now (contract C4). A
  later iteration could require the 2FA enrolment step-up to be something other than the email code
  for members of such teams, if that is ever wanted.
- **The re-check block lasts as long as the events (D30).** A comment the engine decided at a re-check
  is never handed in again while its events are kept (8 days); a past-comments read reaches 7 days,
  so the window is covered today. A longer read would need the decision written to the comment log.
- **An access token minted before the last 2FA method was removed keeps `amr: ['mfa']` until it
  expires (D31).** Check 4 of the settings PATCH reads the account, and every session's mark is
  cleared, so no new token carries it; other routes that read only the token's `amr` (the team's
  `mfa_required` gate) admit that token until its expiry (minutes).

## Website side (magnozy-fe's iteration of the same name)

The website parts of #21 (C5), #22 (C3), #27 (C1), #28 (C4) and #29 (C2) are built by magnozy-fe's
iteration `fix-lane-seven-edge-cases-2026-12-19-lsvq` against the contract in
`plans/routes-final.md` and the lead's contract notes.
