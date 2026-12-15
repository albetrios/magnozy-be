# Area `errors` — fix notes

Branch `fix/instagram-flow-tests-errors` (from `fix/instagram-flow-tests` at `a82e9ec4`). Vitest lane
`TEST_DATABASE_NAME_SUFFIX=fixerrors`. The test list is `test-instagram/SINGLE-TEST-CASES.md`.

Design decisions taken here (the user's rule: where the list and magnozy-be differ, magnozy-be changes):

- **DD-1** An `unknown` saved after Meta was called counts its one call: `tries` 1 (S-META-09, S-META-11).
- **DD-2** With the fence off, an echo matched by person and time alone is no proof: the `unknown` row
  takes the echo's id and stays `unknown` (S-META-11). Before, it became `sent`.
- **DD-3** A DM with a kept attachment id that Meta refuses with plain code 100 is an attachment error:
  the id is forgotten (S-FILE-12).
- **DD-4** A card button with an empty or blank title gets the default link title (S-STEP-33).

## 1. S-META-09, S-META-11 — `unknown` has `tries` 0, and a late echo turns it `sent`

### Problem and proof

- S-META-09 (500 on a direct DM): one check failed: `status=unknown, tries=0, channel=direct (differs: tries)`.
  The list says `tries` `1`.
- S-META-11 (no answer in 10 s): 3 checks failed: `status=sent, tries=0`, then `status=sent` twice (direct
  and private reply). The list says `unknown`, `tries` `1`, and "the status stays `unknown`".
- Cause 1: `decideInstagramSendOutcome` (`instagram-send-error.util.ts`) settles `unknown` with `settle()`,
  so `isTryUsed` is false and `finishSending` never adds 1 to `tries`.
- Cause 2: the fake sends the DM's echo at 11 s. `matchEchoedMessage` (`instagram-outgoing-message.service.ts`)
  matched it by time alone (fence off) to the one `unknown` row and called `confirmUnknownAsSent` → `sent`.

### Options

1. Change magnozy-be to the list: count the try on `unknown`; a time-only echo match keeps `unknown`.
   Good: the list holds; matches the fence-on rule "a single time-window match is never proof".
   Bad: with the fence off a real DM that did arrive stays `unknown` (no `sent` count), and her next
   message may send it once more (D17 re-ask).
2. Change only `tries`, keep the echo proof. Good: small. Bad: S-META-11 still fails (status `sent`).
3. Change the test (no echo from the fake). Bad: not allowed — the pass condition is the list's.

### Pick

Option 1 (user decision: the list wins). The echo change is in its own commit, so it can be dropped alone.

### Before / after

| Case | Before | After |
| --- | --- | --- |
| Direct DM, Meta 5xx | `unknown`, `tries` 0 | `unknown`, `tries` 1 |
| Any DM, no answer in 10 s | `unknown`, `tries` 0 | `unknown`, `tries` 1 |
| Private reply, 5xx, fence off | `waiting`, `tries` 1 (try later) | same |
| Follow check, no answer | `waiting`, `tries` + 1 | same |
| Fence off: late echo, one `unknown` row | `sent`, id written, reported (run, thread, `dms_sent`) | stays `unknown`, id written, nothing reported; echo is still ours |
| Fence on: echo with the call's fingerprint | `sent` | same |
| Fence off: echo for a re-opened `waiting` row (B5) | `sent` | same |
| Her tap on an `unknown` | `sent` | same |

### What was built and tests

- `instagram-send-error.util.ts`: `settleUnknownAfterCall()` (`unknown` + `isTryUsed: true`) used for
  `no_answer` and the `unknown` 5xx cases.
- `instagram-outgoing-message.repository.ts` `finishSending`: new `isTryUsed` option (`tries` + 1);
  `instagram-outgoing-message.service.ts` `saveSendResult` passes it.
- `instagram-outgoing-message.repository.ts`: `confirmUnknownAsSent` replaced by `writeEchoIdOnUnknown`
  (guarded: still `unknown`, no id yet; status unchanged). `matchEchoedMessage` uses it and reports nothing.
- Docs: `instagram-outgoing-message.overview.md` (D17 bullet, new "time match is no proof" bullet, SN4
  bullet), TSDoc, intake comment.
- Tests: `instagram-send-error.util.unit.test.ts` (no answer, 5xx direct, fence-on 5xx private reply now
  `isTryUsed: true`); `instagram-send-core.service.db.unit.test.ts` "saves an unclear answer as unknown"
  now checks `tries` 1; `instagram-outgoing-message.proved-sent.db.unit.test.ts` new test "with the fence
  off, an echo matched by time alone writes its id and leaves the `unknown` as it is" (also: the id is
  known to the own-echo lookup, her tap still proves it); the echo-proof tests that need a fingerprint now
  run with the fence on only.

### Risks to know

- Fence off (production default): a DM that did arrive after a timeout stays `unknown`; her next message
  re-sends that step (D17) → a possible double DM. This is the list's choice (S-PERSON-24 wants the resend).
- When the step is re-sent, the new Meta id replaces the echo's id on the row. A later redelivery of the
  first echo is then not known as ours and could count as a hand-typed message (6-hour quiet time).

## 2. S-FILE-12 — an attachment id Meta no longer takes is never dropped

### Problem and proof

- Failed checks: `attachment_id=1580001000000002 · attempt bad_text` and `B21 none · B11 #476 1580001000000002`.
  The list says the saved id is dropped (its `app.instagram_attachments` row deleted) and the file is
  uploaded again.
- The fake answers 400 `{"code":100,"message":"(#100) The attachment_id is not valid"}`. Code 100 with no
  listed subcode reads as `bad_text` (`groupOfCode`). `callAndSettle` (`instagram-send-core.service.ts`)
  forgets the attachment only for group `attachment`, so the row stays and the message fails `bad_text`.

### Options

1. A kept id (read from `app.instagram_attachments`, not uploaded for this send) + plain code 100 →
   `attachment`. Good: small, pure, only where the id can be the cause. Bad: a real text error with a kept
   file also re-uploads once (3 tries max, then `attachment_failed`).
2. Add code 100 to the attachment group always. Bad: every bad text with a file would loop on uploads.
3. Wait for Meta's real code (P36). Bad: the test stays red.

### Pick

Option 1.

### Before / after

| Case | Before | After |
| --- | --- | --- |
| Kept id, Meta 400 code 100 | `failed` `bad_text`, row kept, counts to the automation's refused-text stop | attempt `attachment`, row deleted, back to `waiting` with a used try; next try uploads again |
| Id uploaded for this send, 400 code 100 | `failed` `bad_text` | same |
| Code 100 with a listed subcode (person, comment gone, …) | its group | same |
| 3 attachment tries | `failed` `attachment_failed` | same |

### What was built and tests

- `instagram-send-error.util.ts`: `readKeptAttachmentRefusal({ reading, isAttachmentKept })`.
- `instagram-send-core.service.ts`: the ready file carries `isKept` (`!wasUploaded`); `callAndSettle` reads
  the call through the helper before the forget step.
- Docs: `instagram-sending.overview.md`, `instagram-attachment.overview.md`.
- Tests: `instagram-send-error.util.unit.test.ts` (`readKeptAttachmentRefusal`: kept + 100 → `attachment`;
  uploaded id, listed subcode, other code unchanged); `instagram-send-core.service.db.unit.test.ts`
  "a kept attachment id Meta no longer takes" (fence on and off: forgotten, `waiting` `tries` 1, attempt
  `attachment`; uploaded id: `failed` `bad_text`, nothing forgotten).

### Note for the harness

The retry goes at once and uploads again, so a new row for the same file appears quickly. A check
"row deleted" should look for the **old** `attachment_id` row (gone), and B21 should be looked for after
the refused B11 (before the next B11 with the file).

## 3. S-STEP-33 — an empty card button title is sent as `""`

### Problem and proof

- Failed check: `#699 B11 400 {… "elements":[{"title":"Lamp", … "buttons":[{"type":"web_url", … "title":""}]}]}`.
  The fake (like Meta) wants a button title of 1–20 characters.
- Cause: `composeCardsMessage` (`instagram-outgoing-message-compose.util.ts`) used `title ?? default`, so an
  empty string passed. The automation validator already reads a blank title as missing.

### Options

1. Compose: blank or empty title → the default link title (as the text-list buttons already did). Good:
   small, same rule for both button kinds. Bad: none known.
2. Refuse a blank title in the validator. Bad: old saved automations would still send `""`; the list
   expects the send to work.

### Pick

Option 1.

### Before / after

| Card button title | Before | After |
| --- | --- | --- |
| `"Buy"` | `"Buy"` | `"Buy"` |
| missing | default link title | default link title |
| `""` or `"   "` | `""` / `"   "` → Meta 400 | default link title |

### What was built and tests

- `linkButtonTitleOf({ title, input })` used by card buttons and text-list buttons.
- Test: `instagram-outgoing-message-compose.util.unit.test.ts` "gives a card button with an empty or blank
  title the default link title" (red on the old code, green now).

## 4. S-STEP-43 — go-live upload

- The list says only the text goes to her and the picture is uploaded ahead at go-live. magnozy-be does both
  today; the case passed at 20:01 once it waited for the go-live B21 first.
- The ahead upload must stay: S-FILE-11 needs it, and message 1 of a comment automation can go as a direct
  DM with its picture when her chat is open.
- No magnozy-be change.

## 5. S-RUN-09, S-FILE-10, S-FILE-11 — usage leaks and where the test looks

- **S-RUN-09:** failed "at most 4 B7 calls of 25 (100 posts)" because lane 1 still had a stored usage of
  96 % (left by S-FILE-11), so next-post linking paused (`next_post_linking_paused`, pause at 80 % — as the
  list allows). It passed at 22:16 once the usage was low. Test-side: before step 1, refresh the account's
  stored usage at 1 % (one call with the fake's usage set low, like `tools/clear-usage.mjs`); at the end, put
  usage back off with `regain_min` 0. No magnozy-be change. (Product question, not a list break: a stored usage
  reading never ages out.)
- **S-FILE-10:** case A checks the row's `not_before`. magnozy-be keeps the row's `not_before` and holds the
  fast ticket until the usage wait ends (`ticket_returned`, delay 55 380 ms). The list says "next try waits
  for Meta's usage time"; it does not name `not_before`. Test-side: check the job's due time (the
  `ticket_returned` delay) and that her next B21/B11 comes at or after the wait end; send `regain_min` 0 on
  clean-up. No magnozy-be change.
- **S-FILE-11:** passes (21:43, 21:58). Earlier fails were a DM spilled from S-FILE-10 and a missing
  `usage_wait` log line that magnozy-be does not write by design. No change.

## 6. Test runs and state

- Vitest (`TEST_DATABASE_NAME_SUFFIX=fixerrors`), 9 files: compose util, send error util, send core db,
  proved-sent db, outgoing message service db, send fence db, fast lane db, port contract db, intake
  processor unit — 221 passed, 2 skipped, 1 failed. The one failure is AC-4 in the send core db test
  ("expected 3 to be 5" seconds until `not_before`): a timing check on the never-connected path, which this
  change does not touch. The machine's Postgres was overloaded (that file took 14 minutes; a rerun of the
  one test hit a 60 s `beforeEach` clean-up timeout). Rerun it on a quiet machine.
- `pnpm typecheck`, `pnpm exec biome check` (changed files), `pnpm tsdoc:check` (0/0): pass.
- Not committed: the commit was refused by the permission check (the user's rule: ask before each commit).
  Suggested commits, in order: (1) blank card button title; (2) `unknown` counts its try; (3) kept
  attachment id refused → forgotten; (4) fence-off echo by time alone keeps `unknown` (+ these notes).
