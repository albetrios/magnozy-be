# Pending and deferred — fix-lane-three-and-five-edge-cases

Written before the freeze (be-kickoff-iteration › Parallel lanes rule 14).

## Deferred work

None: every ROUTE row R1–R11 is done.

## Observations for a later iteration (not bugs of this run, not fixed here)

- **Step-up and the signed-out 2FA challenge still answer 401 for a wrong code.** D13 named only
  the three signed-in routes (#5). Step-up's 401 is read by the website as "signed out" only when it
  is not a step-up answer; worth a look if #5's symptom reappears there.
- **2FA set-up spends the staged secret on every try.** A wrong enrol code means a new QR (the
  website restarts set-up at once, its D12), so the person's authenticator app keeps a stale entry.
  Keeping the staged secret for a few tries would let them retype instead.
- **`tries_left`** on an email-change refusal is sent but not shown by the website.
- **The `keyword_shared` warning does not compare NFC variants** of a keyword (#50 fixed matching,
  not the warning).
- **The router's (framework) answers carry `nosniff` but not helmet's other headers** — they answer
  before the plugins that add them; the CORS headers and `nosniff` are set by hand since D33 (R1).
- **The tag add lock is per account, not per name** (CT1, D11): two saves of different new tag
  names on one account take turns. Fine at today's volumes; a per-name advisory key would remove the
  wait if it ever shows.
- **The RLS review's nit:** `isLogoFileKey` / `isAvatarFileKey` answer "not in use" when the owning
  row is invisible to the scope — correct for today's one caller (the owner's own delete); fail
  closed if a second caller appears.
- **The two-at-once tag spelling integration test depends on timing** — the lock order is pinned by
  `contact-tag.service.unit.test.ts`; the integration test can pass without the lock.
- **`auth-mfa.service.ts` has `if (!user)` branches that cannot run** (the caller is signed in).
- **Router 4xx answers log one `warn` line each and are not rate limited** (hardening nit, D36): the
  router answers before the global per-IP limit's hook, so a client looping a bad URL writes one warn
  line per request. Log router 4xx at `debug` if log volume ever shows it.
- **`MAX_PATH_PARAMETER_LENGTH` (100) equals `ORGANIZATION_SLUG_MAX_LENGTH` (100)** with no test tying
  them (hardening nit, D36): raising the slug maximum alone would make the longer slugs answer the
  router's 404. A policy test that every path-parameter maximum is at most the router's would pin it.

## Open owner questions

None.

## Deploy steps

None: no migration, no new env variable, no new queue. The change ships with the normal deploy.

## Sibling-repository work

magnozy-fe's iteration of the same name (rows 1–3: #5, #48, #54, #55) reads this contract: R5's
400/404 answers, R7's pause text, R3/R9's reply checks and the 1,000-byte limit.
