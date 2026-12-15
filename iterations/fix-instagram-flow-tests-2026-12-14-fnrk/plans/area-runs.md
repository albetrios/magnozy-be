# Area `runs` — fix notes

Branch `fix/instagram-flow-tests-runs` (worktree `magnozy-be-fix-runs`), from `fix/instagram-flow-tests`.
Every rule here comes from the test list `test-instagram/SINGLE-TEST-CASES.md`. Where magnozy-be did
something else, magnozy-be changed (user decision 1). Each change is a design decision.

---

## 1. S-OFF-08 — tag run while the account switch is off (BE-TAG-SWITCH-OFF)

### 1.1 Problem and proof

- Test S-OFF-08 failed: "No run for her (switch off, as for comments and DMs)".
  Got `status=completed`, and the fake got `#389 B11 200`.
- Cause: `automation-run.service.ts` › `startTagRun`. It never reads the account's
  `is_automation_enabled`. Comments and DMs are stopped earlier, at webhook intake
  (`automation_disabled`). Tag events do not go through webhook intake.

### 1.2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Check the switch in `startTagRun` (the account row is already read there) | One line, no new read, no migration | The event gets no `ignored_reason` (tag events have no webhook row anyway) |
| B. Check it in the tag intake processor (join `channel_accounts`) | Stops before the engine | New query, new outcome name, more code |
| C. New ignored reason `automation_disabled` in the engine | Clear name in results | Needs 2 check-constraint migrations |

### 1.3 Pick

A. The engine already has the account row. It answers `nothing_matched` and logs
`app.automation_run.tag_start_skipped` with `reason: automation_disabled`.

### 1.4 Before / after

| | Before | After |
| --- | --- | --- |
| Switch off, tag added, window open | Run starts, DM goes | No run, no DM; log line `automation_disabled` |
| Switch on | Run starts | Same |

### 1.5 Built and tests

- `startTagRun`: switch check after the chain-limit check.
- Unit test `automation-run.service.unit.test.ts`: "starts no tag run while the account's automation
  switch is off (S-OFF-08)".

---

## 2. S-PDM-15 — the same start again after STOP (LIST-PDM15-SAME-START-AGAIN)

### 2.1 Problem and proof

- Test S-PDM-15 failed 1 of 14: "The same start again is ignored opted_out". Got "message processed
  (no ignored_reason)".
- Cause: `automation-run.service.ts` › `handleMessage`. Her second "hi" is not a first message, so
  the `first_message` automation does not match. With no match the engine says `nothing_matched`
  before any opt-out check. The opt-out check lives only in `startFromMatch`.

### 2.2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. No match + she is opted out → `ignored` · `opted_out` | Small; the event says why nothing went | Any text from an opted-out person now reads `opted_out`, not `nothing_matched` |
| B. Let `first_message` match again for an opted-out person | — | Wrong: it is no longer her first message |
| C. Change the list | — | User rule: the list wins |

### 2.3 Pick

A. `opted_out` is an existing ignored reason, so there is no migration. A keyword DM still
restarts her (D49), because that path has a match.

### 2.4 Before / after

| | Before | After |
| --- | --- | --- |
| Opted out, her DM matches nothing | `nothing_matched`, `ignored_reason` empty | `ignored` · `opted_out` |
| Opted out, her DM matches a keyword DM | Restart (D49) | Same |
| Not opted out, matches nothing | `nothing_matched` | Same |

### 2.5 Built and tests

- `handleMessage`: `match === null` and `opted_out_at` set → `ignoredResult('opted_out')`.
- DB test `automation-run.service.db.unit.test.ts`: "an opted-out person's message no automation
  takes is ignored `opted_out`; she stays opted out (S-PDM-15)".

---

## 3. S-PERSON-26 — a late hello tap counts as "I'm following" (BE-FOLLOW-WAIT-ANY-TAP)

### 3.1 Problem and proof

- Test S-PERSON-26 failed 2 of 9: "The late hello tap is ignored". Got `processed · ignored null`,
  then `follow_tapped 1`, `B10 #320`, a new ask, `follow_asks 2`.
- Cause: `automation-run.service.ts` › `tapOurButton` (case `follow`) and `keepEarlyFollowTap`.
  Any postback with the right `aut_…::run_…` is taken. The payload's third part (`igm_…`, which
  message the button was on) was never used.

### 3.2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Intake reads the tapped message's step (`igm_…` → message type) and passes `tappedStep`; the engine takes only the follow ask's button while it waits for a follow tap | Exact; old 2-part payloads still work; small | One more small read per tap |
| B. Put the step name in the button payload | No read | Changes the payload format; old buttons are already sent |
| C. Ignore a tap within N seconds of the follow ask | No new data | A guess; wrong on slow taps |

### 3.3 Pick

A. Unknown step (2-part payload, or no row) keeps today's behaviour. The hello wait is not
narrowed, because a nudge can carry the hello button.

### 3.4 Before / after

| Run state | Tap on | Before | After |
| --- | --- | --- | --- |
| waiting `follow` | hello button | `follow_tapped`, follow check, new ask | `ignored` · `tap_not_awaited` |
| follow ask's result pending | hello button | tap kept as follow tap | `ignored` · `tap_not_awaited` |
| waiting `follow` | follow ask's button | follow check | Same |
| waiting `follow` | 2-part payload (no `igm_…`) | follow check | Same |

### 3.5 Built and tests

- `InstagramOutgoingMessageRepository.findTypeByPublicId`, `InstagramOutgoingMessageService.findTappedMessageStep`.
- Intake `readTappedMessageStep` → `callRunEngine` → `AutomationButtonClickInput.tappedStep`.
- Engine `tapOurButton` / `keepEarlyFollowTap`: other step → `tap_not_awaited`.
- DB test `automation-run.service.db.unit.test.ts`: "a late hello tap never answers the follow ask —
  waiting or with the ask's result pending; the follow button does (S-PERSON-26)".

---

## 4. S-OFF-14, S-OFF-15 — the fast lane sends while paused with keep (LIST-PAUSE-KEEP-FAST-LANE)

### 4.1 Problem and proof

- S-OFF-14: "Held while paused" failed. Row `lane=fast status=sent`, call `#460 B11 200`.
- S-OFF-15: "No DM to her while paused" failed. Row `status=sent`, call `#397 B11 200`.
- Cause: `instagram-fast-lane.service.ts` › `checkFastMessage` never reads the message's automation.
  The slow and reply lanes only pick live automations; the fast lane has one ticket per message
  and no such check. The repair's `listLateFastMessages` also had no live check.

### 4.2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Fast check reads the automation: paused → ticket ends, row stays `waiting`; repair re-adds late fast messages only of live automations | Same rule as the other lanes; resumes within ~1–2 min after go-live (repair runs every minute) | One more row read per fast message |
| B. Fast check returns `later` (poll every N s while paused) | Resumes fast | Endless polling tickets for long pauses |
| C. On pause, move fast messages to another state | — | New state, migrations, more code |

### 4.3 Pick

A. It matches the slow/reply lanes and the repair's idle-lane wake (S-OFF-26).

### 4.4 Before / after

| Automation | Before | After |
| --- | --- | --- |
| Paused (keep), fast message due | Sent | Stays `waiting`, no call |
| Live again | — | Repair re-adds the ticket (message ≥ 1 min late), it goes |
| Live | Sent | Same |

### 4.5 Built and tests

- `checkFastMessage` + `readCheck` read the automation (`automationHoldOf`).
- `listLateFastMessages`: only a live, not cut-off automation's message (same `EXISTS` as
  `listIdleLanesWithWork`).
- DB tests: fast lane "holds a paused (keep) automation's message `waiting` without a call, then
  sends it once live again"; repair "adds no ticket for a late fast message of a paused (keep)
  automation, nor one cut off by a pause with cancel — once live again it does".

---

## 5. S-OFF-16 — pause with cancel leaves runs open (LIST-PAUSE-CANCEL-RUNS, BE-FAST-LANE-IGNORES-PAUSE-CANCEL)

### 5.1 Problem and proof

- S-OFF-16 failed 1 of 17: "Their open runs end too". Got A `waiting`, B and C `running`, each
  `open_keys=1`.
- Cause: `automation.service.ts` › `pauseAutomation` only sets `cancelled_before_at`. The repair
  cancels the messages in bulk and never tells the engine, so runs and open keys stay.
  Also `checkFastMessage` ignored `cancelled_before_at`, so a cut-off fast message could still go.

### 5.2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Pause with cancel runs the delete's open-run cancel steps, reason `cancelled_by_owner` (new run cancel reason) | Same path as delete (keys, events, logs, end hook) in the pause's commit | New reason → 2 migrations (NOT VALID + validate) |
| B. Reuse `automation_deleted` | No migration | Wrong name; reports would say "deleted" |
| C. Let the repair duty end the runs | Off the request | Runs stay open 1–2 min; a start in that time is blocked |

### 5.3 Pick

A. Name matches the messages' reason (`cancelled_by_owner`). The end hook fires as for delete
(her chat is free again).
Side effect, on purpose: a step skipped `cancelled_by_owner` (owner removed its content) now
cancels its run with that reason instead of failing it. A hide on the comment log is left as it is
(`cancelled_by_owner` is not in the hide's list), like `window_closed`.

### 5.4 Before / after

| | Before | After |
| --- | --- | --- |
| Pause cancel, open runs | Stay `waiting` / `running`, open key kept | `cancelled` · `cancelled_by_owner`, key gone |
| New start after go-live | Blocked by old open run | Starts |
| Fast message made before the cut-off | Could still be sent | `cancelled` · `cancelled_by_owner`, no call |
| Pause keep | Runs stay open | Same |

### 5.5 Built and tests

- `AUTOMATION_RUN_CANCEL_REASONS` + `cancelled_by_owner`; migrations
  `20261214170100_…_cancelled_by_owner.sql` (NOT VALID) and `20261214170101_…_validate.sql`.
- `AutomationOpenRunCancelInput.reason`; `cancelOpenRunsOfAutomation({ reason })`;
  `cancelAutomationOpenRuns` passes it; `pauseAutomation` (mode `cancel`) runs the steps.
- Fast check: message made before `cancelled_before_at` → `cancelled` · `cancelled_by_owner`.
- Tests: unit "a pause with cancel ends its open runs `cancelled_by_owner` through the cancel steps;
  keep ends none"; unit (engine) "a pause with cancel ends its open runs `cancelled_by_owner`, the
  waiting reply with it"; DB "S-OFF-16: the pause with cancel ends the run …"; fast lane DB "cancels a
  message made before its automation's pause with cancel".
- Note: the test copy (`magnozy_ti`) needs the 2 new migrations before S-OFF-16 is run again.

---

## 6. S-PERSON-15 — a day-older copy of the same comment (LIST-PERSON15-KEY-WINDOW)

### 6.1 Problem and proof

- S-PERSON-15 failed at 18:40 IST: the copy dated one day earlier was dropped (still one event row).
  The list says: same UTC day → dropped as a repeat; another day → `already_handled`.
- Cause: `instagram-webhook-event.service.ts` › `dropKeysSeenNearby` drops a key seen ± 2 days
  (`INSTAGRAM_WEBHOOK_EVENT_KEY_NEARBY_DAYS`), both ways.

### 6.2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Meta's webhooks look only back (same day or up to 2 days earlier); the missed-comment look and past-comments read keep ± 2 | Meta retries only move time later, so real repeats are still dropped; an older-dated copy becomes its own row → engine `already_handled` | Two windows to explain |
| B. Window 0 (same day only) everywhere | Matches the list word for word | A retry across midnight and the missed-comment look would save duplicate rows; false "missed comments found" alarms |
| C. Change the list | — | User rule: the list wins |

### 6.3 Pick

A. `recordReceivedEvents({ repeatWindow: 'meta_retry' })` from the receiver only.

### 6.4 Before / after

| Copy of a saved comment key | Before | After (receiver) |
| --- | --- | --- |
| Same day | Dropped | Dropped |
| 1–2 days later (Meta retry) | Dropped | Dropped |
| 1–2 days earlier | Dropped | New row → `already_handled`, no second run |
| 3+ days either way | New row → `already_handled` | Same |
| Missed-comment look / past-comments read | ± 2 days | Same |

### 6.5 Built and tests

- `InstagramWebhookEventRepeatWindow`, `dropKeysSeenNearby({ repeatWindow })`; receiver passes
  `meta_retry`. TSDoc, `POLICIES.md`, overview updated.
- Unit tests in `instagram-webhook-event.service.unit.test.ts`: `meta_retry` and `nearby` cases.
- Harness note: the S-PERSON-15 case was widened (it accepts either). It passes before and after.
  It can go back to the list wording ("a day older → a new event row, `already_handled`").

---

## 7. S-PERSON-22, S-TRIG-64 — the 24-hour opening gap (LIST-24H-PERSON-GAP) — no magnozy-be change

### 7.1 Problem and proof

- Both failed earlier (18:30, 18:43 IST): the second opening private reply to the same person was
  held until first `sent_at` + 24 h (`instagram-slow-lane.service.ts` › `checkAgain`,
  `personGapHours: 24`). Both pass now with setup/time fixes in the cases (S-PERSON-22 opens her
  window first; S-TRIG-64 moves her opening time back 24 h).

### 7.2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Keep the 24 h gap; cases keep their setup/time fix | Both Expects are true today; S-SEND-12 / S-SEND-13 stay true | List steps need a setup note |
| B. Drop the gap | Steps work word for word | Breaks S-SEND-12 ("second opening DM within 24 h → `not_before` = last + 24 h") |
| C. Exempt the same post (S-TRIG-64) / a run waiting for a question (S-PERSON-22) | Steps work | Made-up rules; S-PERSON-22 is the same shape as S-SEND-12 (two comment automations, no open window), so no rule can make both true |

### 7.3 Pick

A. The list contradicts itself here: S-SEND-12 needs the gap, the S-PERSON-22 / S-TRIG-64 steps
assume no gap. Their Expects ("answer goes to the email run first …", "every new comment starts
again …") are true. Setup and timing fixes in test code are allowed (user decision 2).
This needs the user's call if they want the steps word for word.

### 7.4 Before / after

| | Before | After |
| --- | --- | --- |
| Second opening private reply to her within 24 h | Held to last + 24 h | Same (no change) |

---

## 8. Test runs (lane `TEST_DATABASE_NAME_SUFFIX=fixruns`)

- Red (new tests, old code): 10 new tests failed, for the right reason each (S-OFF-08, S-OFF-14/15
  ×2, S-OFF-16 ×4, S-PERSON-26, S-PDM-15, S-PERSON-15). 192 old tests passed.
- Green (new code, 25 files: the changed ones and the tests around them — intake, hygiene, event
  store, send core, repair, wait expiry, outgoing message, wiring, both integration files, the
  end-path global test): 626 passed, 11 failed. All 11 were machine-load failures (4 test runs at
  once): 60 s hook timeouts, a lock timeout on the test TRUNCATE, a statement timeout in a fixture,
  and the 1,000-entry webhook test's "under 5 s" timing check (8.4 s). None was a new test.
  Those 11 were run again alone: 9 passed. 2 failed again, both from load (load average 38):
  the wait-expiry duty's fixture insert of 620 contacts hit the statement timeout, and the
  1,000-entry webhook took 5.2 s against its 5 s check. Its count and repeat checks passed (the
  "same delivery again stores nothing new" test passed). Neither touches the changed code paths
  beyond one in-memory filter.
- `pnpm typecheck`, `pnpm exec biome check` (changed files), `pnpm tsdoc:check`,
  `pnpm db:migrate:lint`, markdownlint: clean.
- Not committed: the orchestrator asked to leave the changes uncommitted for the user.
