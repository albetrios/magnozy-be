# Area `send` — fixes for the Instagram flow tests

Branch `fix/instagram-flow-tests-send` (from `fix/instagram-flow-tests`). Tests: S-SEND-15, S-SEND-03,
S-SEND-07, S-SEND-08, S-SEND-09, S-SEND-19, S-SEND-31, S-SEND-21, and later S-SEND-36, S-SEND-38,
S-SEND-17, S-SEND-45 (S-SEND-20 dropped: it passed after the test's own timing fix, no magnozy-be change).

The rule from the brief: where the test list (`test-instagram/SINGLE-TEST-CASES.md`) and magnozy-be differ,
magnozy-be changes. Each such change is a design decision (marked **Decision**).

---

## Bug 1 — `BE-SEND-LANE-WAKE-NO-TICKET` (S-SEND-15, S-SEND-03)

### 1. Problem with proof

- S-SEND-15 "Three private replies go within a minute or so" failed. Rerun alone, 14 Dec
  16:00:09–16:01:40Z, lane 1 `fake.test.shop`: the test PATCHes the account settings
  (`opening_hour_limit`), then 3 people comment. Private replies 1714–1716 were made 16:00:10Z
  (`not_before` 16:00:10) and none was sent in 90 s. From 16:01:17Z magnozy-be logged
  `app.instagram_watch.late_lanes` (`late_lane_count` 3). The test's clean-up then cancelled them
  `automation_deleted`.
- Same in S-SEND-31: comments 14:49:54Z, first private reply only 14:51:00Z (the repair at second 0).
- Cause: `InstagramAccountSettingsService.updateSettings` (route 12) and `ChannelAccountService.resumeAccount`
  (route 10) call `InstagramSendLaneService.wakeLanes`. `wakeLanes` moves the lane to `ready`, due now, with a
  new turn number — but adds **no ticket**. The old ticket finds a newer turn and does nothing. A message saved
  next calls `markIdleLaneDue`, which only touches an *idle* lane — a lane that is already due is left alone. So
  nothing runs the turn until the repair's late-lane duty (60–120 s).
- After a resume, the fast tickets the pause dropped also wait for the repair (S-SEND-03).

### 2. Options

| Option | Good | Bad |
| --- | --- | --- |
| A. `wakeLanes` itself adds the tickets | one place | `wakeLanes` runs inside other units (plan stop, login stop) — a ticket before commit can run before the row is visible |
| B. Route 10 and route 12 call `wakeContactHeldMessages` with no contact (already used by route 154's `on`) | reuses the tested after-commit wake: lanes woken + tickets + due fast messages re-ticketed; never throws | the port type changes name |
| C. Callers call `wakeLanes`, then enqueue tickets themselves | small | the ticket logic copied twice |

### 3. Pick + why

**B.** It is the existing "wake after commit" path (fix-instagram-access-wake F3), it adds the lane tickets and
also re-tickets the fast messages the pause dropped. No new code path.

### 4. Before / after

| Moment | Before | After |
| --- | --- | --- |
| Settings PATCH changes a limit or quiet hours | lanes due now, no ticket → 60–120 s stall | lanes due now with their tickets → the next turn runs at once |
| Resume (route 10) | lanes due now, no ticket; dropped fast tickets wait for the repair | lanes ticketed; due fast messages re-ticketed |

### 5. What I built + tests

- `channel-account.types.ts`: `ChannelAccountLanePort.wakeLanes` → `wakeContactHeldMessages`
  (with `channelAccountPublicId`). `instagram-account-settings.types.ts`: the settings lane port picks it.
- `channel-account.service.ts` `resumeAccount` and `instagram-account-settings.service.ts` `updateSettings`
  call it after commit. TSDoc + `instagram-sending.overview.md` updated.
- Tests: `channel-account.service.unit.test.ts`, `instagram-account-settings.service.unit.test.ts` (red on the
  old code: 4 failed; green now), `instagram-send-lane.idle-wake.db.unit.test.ts` (new: a bare `wakeLanes`
  leaves the lane due with no ticket; `wakeContactHeldMessages` gives the slow ticket for the new turn).

---

## Bug 2 — `BE-COMMENT-FIRST-DM-SKIPPED` (S-SEND-03)

### 1. Problem with proof

- S-SEND-03 (17:30 and 18:30 IST): the row ended `lane` fast, `channel` direct, `skipped` · `window_closed`;
  the list wants it back in the slow lane as a private reply.
- Two causes:
  1. `InstagramSendingRepairRepository.listClosedWindowMessages` (duty `repair-closed-windows`, WC-17) skips
     **every** waiting fast direct row with a closed window — also a comment's first DM that could still go as a
     private reply (row 1164 skipped 13:02:09Z, 3 s after the resume).
  2. `InstagramFastLaneRules.whenWindowClosed` moves only `message_type` `opening_message` back to slow. The
     case's automation has no hello, so the comment's first DM is a `message` row (row 1033 skipped
     12:02:00Z). The engine sends a comment run's **first DM** as the answer to the comment whatever its type.
- After the move, the slow lane was not woken (it waited for the repair's idle-lane wake).

### 2. Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Repair skips nothing of a comment run; fast check moves the run's first DM (hello or not); slow lane marked due after the move | matches the list step 3; one rule in both places | one more join in the repair read |
| B. Repair itself moves the row to slow | no wait for the fast check | two places move rows; the repair has no lane wake |
| C. Only fix the fast check | small | the repair (every minute) still wins the race and skips it |

### 3. Pick + why

**A.** The fast check already owns "window closed → move" (plan §27.12). The repair now leaves those rows; the
late-fast repair (or the resume's re-ticket from bug 1) brings them to the fast check.

### 4. Before / after

| Row | Before | After |
| --- | --- | --- |
| Comment run's first DM (hello **or** first list message), window closed, comment < 7 d − 30 min | repair: `skipped` · `window_closed`; fast check: moved only a hello | repair leaves it; fast check moves it to slow `private_reply`, slow lane due with its ticket |
| A later DM of the run (first DM already sent) | skipped | skipped (same) |
| Comment ≥ 7 d − 30 min old | skipped | skipped (same) |
| Live comment's first DM | hello → fast private reply | the run's first DM → fast private reply |

### 5. What I built + tests

- `instagram-fast-lane.service.ts`: `readCheck` also reads whether the run sent no DM yet;
  `whenWindowClosed` uses "hello or the run's first DM"; after a move, `markSlowLaneDue` (new optional
  dependency `markIdleLaneDue`, wired in `app.container.ts`) marks the slow lane due with its ticket (never
  throws — logs `app.instagram_send.enqueue_failed`).
- `instagram-sending-repair.repository.ts` `listClosedWindowMessages`: joins the run and leaves out a comment
  run's answer under `privateReplySince` (now − 7 d − 30 min); `skipClosedWindows` passes it.
- Tests: `instagram-fast-lane.service.db.unit.test.ts` (new: the first DM with no hello moves and the slow lane
  is marked; a later DM is still skipped), `instagram-sending-repair.service.db.unit.test.ts` (new: answer left,
  later DM and too-old comment skipped).

---

## Bug 3 — `LIST-SEND07-ERASE-CANCELS` (S-SEND-07)

### 1. Problem with proof

- List S-SEND-07 step 4: after `DELETE /contacts/:id`, H1's row is `skipped` · `contact_deleted`. magnozy-be's
  erase step (`app.container.ts`, `contactErasureSteps`) called `cancelWaitingMessages` → `cancelled` ·
  `contact_deleted`.

### 2. Options

| Option | Good | Bad |
| --- | --- | --- |
| A. The erase step calls `skipWaitingMessages` | one line; same result as a send that meets her erase (fast / slow checks already save `skipped` · `contact_deleted`) | changes an old rule (CT11 said cancel) |
| B. Keep cancel, change the list | no code | the brief: the list wins |

### 3. Pick + why

**A. Decision:** her erase now ends her waiting messages `skipped` · `contact_deleted`, like her pause or opt-out
(`skipped`). Her runs stay `cancelled` · `contact_deleted` (runs are not part of this check).

### 4. Before / after

| Waiting message of an erased person | Before | After |
| --- | --- | --- |
| status · reason | `cancelled` · `contact_deleted` | `skipped` · `contact_deleted` |

### 5. What I built + tests

- `app.container.ts` erase step; TSDoc of `cancelWaitingMessages` / `skipWaitingMessages`;
  `contact.overview.md`; `docs/reference/data/data-lifecycle-deletion.md`.
- Test: `instagram-data-deletion-erase-flow.e2e.test.ts` now expects `skipped` · `contact_deleted`.

---

## Bug 4 — `LIST-SEND08-09-NO-ROW` (S-SEND-08, S-SEND-09)

### 1. Problem with proof

- S-SEND-08 / S-SEND-09 (17:30 IST): the window math passed (I1 and J were sent), but I2 (23 h 46 m) and J at
  7 days got **no row**: `InstagramOutgoingMessageService.saveWaitingMessage` answered `skipped` ·
  `window_closed` and wrote nothing; the run ended. The list (step 4) wants a row `skipped` · `window_closed`
  and no B11.

### 2. Options

| Option | Good | Bad |
| --- | --- | --- |
| A. The save writes one `skipped` · `window_closed` row in the fast `direct` place it would have had | the list's row; same row the fast check / repair leaves for a window that closed later; the result to the engine is unchanged | one more row per such answer |
| B. Save it `waiting` and let the fast check skip it | no new insert path | a ticket and a check for a message that can never go |
| C. Change the list | no code | the brief: the list wins |

### 3. Pick + why

**A. Decision:** a run's DM whose window is closed at save keeps its result as a row: `skipped` ·
`window_closed`, lane `fast`, channel `direct`, `not_before` now, no ticket, no day count. Only on a free run
place (a row already there is left alone). The engine gets the same `skipped` answer and ends the step as
before.

### 4. Before / after

| DM answer saved with her window closed | Before | After |
| --- | --- | --- |
| Message row | none | one row `skipped` · `window_closed` (fast, direct) |
| Answer to the engine | `skipped` · `window_closed` | same |
| B11 / ticket | none | none |

### 5. What I built + tests

- `instagram-outgoing-message.util.ts`: the skip answer keeps `messageType` and `isCountedAsDirectMessage`.
- `instagram-outgoing-message.repository.ts`: `insertSkipped` (shares the insert with `insertWaiting`).
- `instagram-outgoing-message.service.ts`: `saveSkippedPlace`. Overview `instagram-outgoing-message.overview.md`.
- Tests: `instagram-outgoing-message.util.unit.test.ts` (red on old code; green now),
  `instagram-outgoing-message.service.db.unit.test.ts` (the save now writes the one skipped row).

---

## Bug 5 — "Reply like a person" random skip with no hour cap (S-SEND-19, S-SEND-31)

### 1. Problem with proof

- S-SEND-19 rerun alone 16:09–16:13Z: "All 10 public replies go (no hour cap)": 9 of 10 — the 80 % draw
  skipped one. The "20 s apart" check then failed only because one reply was missing.
- S-SEND-31: 5 B12 expected at each pace, one went missing the same way.
- Cause: `AutomationRunService.publicReplySkipReason` draws the 80 % chance whenever "Reply like a person" is
  on. Both tests use `public_reply_hour_limit` `0` ("no cap").
- The list also has S-STEP-14 (limit default 60): "about 20 % of comments get no reply (`random` skip)".

### 2. Options

| Option | Good | Bad |
| --- | --- | --- |
| A. No random skip when `public_reply_hour_limit` is `0` (no cap); keep the draw with a limit (10–100 or empty = 60) | matches S-SEND-19, S-SEND-31 **and** S-STEP-14 | "no cap" now also means "no skip" |
| B. Never skip at random | simple | breaks S-STEP-14 |
| C. Keep it | no code | S-SEND-19 / S-SEND-31 fail at random |

### 3. Pick + why

**A. Decision:** with `public_reply_hour_limit` `0` every comment gets its public reply (no draw). With a limit
the 80 % draw stays. This is the only rule that makes all list cases true.

### 4. Before / after

| "Reply like a person" on | Before | After |
| --- | --- | --- |
| limit `0` (no cap) | ~20 % skipped `random` | every reply made |
| limit 10–100 or empty (60) | ~20 % skipped `random` | same |

### 5. What I built + tests

- `automation-run.service.ts` `publicReplySkipReason` only (the area `runs` agent owns the rest of the file);
  TSDoc of `AUTOMATION_PUBLIC_REPLY_CHANCE_PERCENT`; `automation.overview.md`; `src/FLOWS.md`.
- Tests: `automation-run.service.db.unit.test.ts` (new: limit `0` with a draw of 99 → reply made; limit 60 and
  empty → `random` skip).

---

## Bug 6 — S-SEND-36 quiet hours not shown on the slow lane (same cause as bug 1)

### 1. Problem with proof

- S-SEND-36 (17:09–17:11Z, alone): organization zone set to Asia/Bishkek (23:09 there), then
  `PATCH …/settings {is_quiet_hours_enabled:true}` at 17:09:40.3Z, then a comment. Expected the slow row
  `wait_reason` `quiet_hours`, `next_run_at` 2026-12-15T02:00Z (08:00 Bishkek), and the same in
  `GET …/sending-status`. Got `state` `ready`, `wait_reason` NULL, `next_run_at` 17:09:40.318Z.
- That `next_run_at` is the moment of the settings PATCH: the PATCH's lane wake made the lane due now
  with **no ticket** (bug 1). The comment's save could not mark a lane that is already due, so no turn
  ran, and the turn that applies quiet hours (`InstagramSlowLaneRules.pickNextMessage` →
  `sleepWhenNothingGoes`) never came during the test.

### 2–3. Options, pick

Same fix as bug 1 (the PATCH now tickets the woken lane). With a ticket, the turn after the PATCH finds
nothing and goes idle; the comment's save marks the idle lane due with its ticket; that turn finds the
message cannot go in quiet hours and sleeps `quiet_hours` until 08:00 in the organization's zone.
Turning quiet hours off is a settings PATCH too, so the lane gets a ticketed turn and her reply goes
(step 4).

### 4. Before / after

| Moment | Before | After |
| --- | --- | --- |
| Quiet hours on, then a comment | lane `ready`, due at the PATCH time, no turn; `wait_reason` NULL | turn runs; lane `sleeping`, `quiet_hours`, `next_run_at` next 08:00 |
| Quiet hours off | lane due, no ticket → up to 60–120 s | ticketed turn → her reply goes |

### 5. Tests

Covered by bug 1's tests (the ticket after the owner's wake). The quiet-hours sleep itself was already
tested. Not covered: step 4's other choice, "or set a day-time zone" — an organization time-zone change
(tenancy route) does not wake the Instagram lanes. The test uses "quiet hours off", so this does not
fail it; making the zone change wake the lanes needs a tenancy → app hook after commit (left for the
orchestrator / user to decide).

---

## Bug 7 — S-SEND-17 a stored day limit blocks every settings save

### 1. Problem with proof

- List S-SEND-17: set `opening_day_limit` = 2 in the test database ("the route refuses a value under the
  hour limit"), then step 3: "`PATCH …/settings` (any field)" answers `effective_limits.opening_day_limit`
  `null`.
- magnozy-be refused every PATCH with 400 while 2 was stored: `assertMergedSettingsValid`
  (`instagram-account-settings.validator.ts`) checked the merged day limit against the hour limit on every
  save, "whether or not the day limit is read". The harness sends `opening_hour_limit` 600 again.

### 2. Options

| Option | Good | Bad |
| --- | --- | --- |
| A. While the day limit is off (`DAY_LIMIT_ENABLED` false), check it only when the body sends `opening_day_limit` | "any field" saves; a day limit under the hour limit is still refused when sent (the list's setup note) | a stored bad value can stay (it is never read while off) |
| B. Check only when the body sends the day **or** the hour limit | keeps more of the old guard | the harness sends the hour limit → still 400 |
| C. Never check the day limit while off | simplest | the route would accept 2 — the list says it refuses it |

### 3. Pick + why

**A. Decision:** while the day limit is not read, a stored day limit is never judged again by a save of
other fields; a sent day limit is still checked against the (merged) hour limit. If the day limit is ever
turned on, the old full check comes back.

### 4. Before / after

| Stored day 2, hour 600 | Before | After |
| --- | --- | --- |
| PATCH `opening_hour_limit` 600 (or any other field) | 400 `opening_day_limit` | 200, `effective_limits.opening_day_limit` null |
| PATCH `opening_day_limit` 2 | 400 | 400 (same) |

### 5. What I built + tests

- `instagram-account-settings.validator.ts` `assertMergedSettingsValid`; settings overview.
- Test: `instagram-account-settings.validator.unit.test.ts` (new case; red on the old code, green now; the
  old case "stored day 1000, hour 41 sent → 400" now sends the day limit instead).

---

## Bug 8 — the public reply waits behind a held first DM (S-SEND-19 step 4, S-SEND-38 step 1, S-SEND-45 step 3)

### 1. Problem with proof

- magnozy-be made a comment's public reply (B12) only after her first DM was `sent`
  (`AutomationRunService.applyBlockingResult` → `makePublicReplyAndHide`). With no open window that first DM is a
  **slow private reply**, so every hold of the slow lane also held the public reply:
  - S-SEND-19 step 4 (like off, 10 comments, 16:09–16:13Z): each B12 went 0.8–2.6 s after her own B11; the B11s
    came at the slow lane's pace, so only 4 B12 in 115 s. List: "replies go at once" (all 10 within 30 s).
  - S-SEND-38 step 1 (17:13:59Z, quiet hours on): R1's private reply held till 08:00 → no B12 at all. List: "the
    public reply (B12) goes at once", Expect "Sent (never held)".
  - S-SEND-45 step 3 (18:00–18:28Z): slow lane stopped `too_fast` → no private reply → no B12, so the three 500s
    and `instagram_down` never came. List: "three comments → three public replies answer 500".
- The list also has **S-STEP-17 "No reply before the DM"**: a first DM that is refused (`user_blocked_551`, tried at
  once) → no B12, no B20. So the public reply cannot simply be made before every DM.

### 2. Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Always make the public reply with the first DM | simplest | breaks S-STEP-17 (B12 before a refused DM), S-STEP-11 step 2 |
| B. Make it at the DM's save only when the slow lane **holds** that DM (lane error stop, quiet hours, another person's slow message already due); else after `sent` as before | all four list cases true; a DM the lane takes now keeps the old order | a held DM that later fails had its public reply already |
| C. Let the slow lane call the run engine when it holds a DM | exact moment | new cross-domain call from the sending worker into runs; much bigger |

### 3. Pick + why

**B. Decision:** the public reply goes at once when the slow lane holds her first DM behind more than its own time:
the slow lane's error stop, quiet hours that end before the reply's 7-day limit, or another person's slow message
already due ahead — and, since 15 Dec ([SE-11](decisions.md)), the slow lane asleep on its box with its next turn more
than 1.5 s after the DM's own time (S-SEND-19 alone: the burst's first public reply waited 26.9 s for its own DM while
the other nine went at once). A turn due within 1.5 s and her own wait (a hello wait) never count. A lane free now → the old order
(public reply after `sent`), so S-STEP-17, S-STEP-11 and S-STEP-15 (hello wait, `duplicate` skip) stay true. The
hide still waits for the DM `sent` (the list asks only for the public reply; S-SEND-45's three 500s in a row stay
B12 only). A public reply is never made twice (the DM's `sent` checks the run's comment log). Trade-off, for the
user to know: if a held DM later fails or expires, her public reply already went.

### 4. Before / after

| Case | Before | After |
| --- | --- | --- |
| Slow lane free, first DM goes now | B12 after B11 `sent` | same |
| Slow lane stopped (`too_fast`) | no B12 until the stop ends and B11 goes | B12 at once (reply lane) |
| Quiet hours (23:00) | no B12 until 08:00 | B12 at once |
| 10 comments at once, like off | B12 at the slow lane's DM pace | 1st after its B11, the other 9 at once |
| First DM refused at once (S-STEP-17) | no B12 | no B12 |

### 5. What I built + tests

- `app.channel-ports.ts`: `SaveWaitingMessageResult` waiting branch gets `isHeldByLane?`.
- `instagram-outgoing-message.service.ts`: `isSlowLaneHolding` (lane rows, `readQuietHours`, due ahead) for a run's
  slow-lane save; `instagram-outgoing-message.repository.ts`: `hasDueWaitingMessage` (other people only, so her own
  picture row never counts).
- `automation-run.service.ts` (public-reply part only): `makeHeldPublicReply` called from the first DM's save,
  `isPublicReplyMade` guard in `makePublicReplyAndHide`; test port `nextHeldCount`.
- Docs: run overview, outgoing-message overview, `src/FLOWS.md`, the run service TSDoc.
- Tests: `automation-run.service.db.unit.test.ts` (held → reply at the save, hide and no second reply after `sent`;
  not held → no reply before `sent`), `instagram-outgoing-message.service.db.unit.test.ts` (free lane, stopped lane,
  due ahead, quiet hours — real engine and port).

---

## Not changed (and why)

### S-SEND-38 step 3 — broadcast send

- The broadcast step failed on the harness's own body (`messages/0/wait_minutes` missing) — not magnozy-be.

### S-SEND-31 — "5 sends within 5 boxes = 31 s" (got 31.66 s)

- Sends 14:53:05.221, :17.531, :24.401, :31.621, :36.880. One turn planned near the end of its box ran 0.34 s
  late; `planNextOpeningTurn` (`instagram-send-pace.util.ts`) then starts the next box at that time.
- The list only says "about one per 12 s" / "back to 6 s". A random time in each box plus a little lateness can
  always make 5 sends span a bit more than 5 boxes; even a fixed grid gives ~31.35 s here. Letting a late send
  count in its planned box could put two sends in one box (S-SEND-16 "never two in one box").
- So this is the test's own timing bound (it needs a small margin), not a magnozy-be bug. No change.

### S-SEND-21 — go-live refused `reply_lines_too_few`

- The run that failed (18:48 IST) used 1 public reply line; the harness fix to 3 lines (19:54 IST) came after.
- magnozy-be needs 3 lines for "Reply like a person" (`AUTOMATION_PUBLIC_REPLY_LINES_WITH_REPLY_LIKE_PERSON_MIN_COUNT`);
  S-STEP-14 in the list uses 3 lines. Nothing in the list expects a 1-line setup to go live.
- Test-setup issue, already fixed in the harness. No change.
- 15 Dec: with 3 lines it went live, but 510 comments made only ~413 replies (the "Reply like a person" draw, about
  80 % with an hour limit), so `waiting_count` never passed 500. One rule (SE-10, the user's decision): magnozy-be keeps
  the draw (S-STEP-14 needs it); the list (both copies) and the case use 700 comments (~560 replies). No magnozy-be change.

### S-SEND-20

- Dropped by the orchestrator: passed alone after the test's timing fix.

---

## Checks run (lane `fixsend`)

- Pure unit tests (no database): channel-account service, settings service and validator, outgoing-message util,
  run service — 101 passed. Red first on the old code: bug 1 / 4 tests (5 failed), bug 7 test (1 failed).
- Database unit tests: send-lane idle wake, fast lane, sending repair, outgoing-message service, run service —
  all passed (187 in the first run; outgoing-message service again after bug 8; run service: 7 tests hit a
  `cleanupDatabase` hook timeout / lock timeout under the shared Postgres load, rerun alone → 11 passed).
- Bug 8's tests were not run red on the old code (each database run takes about an hour here): the old code makes
  the public reply only in the DM's result, so `['hello', 'public_reply']` at the save cannot happen there.
- E2E: erase flow, comment to DM, outage recovery, never silent, acceptance gaps, retention erasure — 60 of 61
  passed; the one left timed out at 60 s (74 s) under load; rerun alone with a longer timeout → passed.
- `pnpm typecheck`, `pnpm exec biome check` (27 changed files), `pnpm tsdoc:check` (0/0), markdownlint,
  `pnpm validate:domain:strict`, `pnpm validate:test-naming` — clean.
- Not committed (orchestrator's change of plan: commits wait for the user).
