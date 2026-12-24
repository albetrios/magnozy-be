`src/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/`

# Instagram message

Parent: [Instagram sending](../instagram-sending.overview.md)

## Purpose

Every message the sending engine sends or plans to send to a person, and every call to Meta for one
(feat-instagram-dm-sending routes-final § 6.B, SN16–SN19, SN22; ROUTE row R19). `InstagramOutgoingMessageService`
is Instagram's implementation of the app kernel's `ChannelSendingPort` (`app.channel-ports.ts`, AU35),
wired as `channelSendingPorts.instagram`: the run engine (4.B) and broadcasts (7) save `waiting` rows
through it and it picks the lane. Nothing sends here — the lane turns, fast tickets, gates and the send
call are ROUTE rows R37 / R42, which claim a waiting row and finish it through the one result save.
No routes of its own: contacts (routes 24–26) and automations (routes 36–37) call it through the port.

## Layout

- `instagram-outgoing-message.schema.ts` — `app.instagram_outgoing_messages`, split by the ISO week of its run's start
  (`automation_run_started_at`; parts by `app.fn_create_weekly_partitions`, about 30 days kept),
  public id `igm_…`, the run key `CASCADE`, the CHECKs of plan §19.1 (lane / channel pairs, one source,
  the DM count, `sending_at` / `sent_at`, the reason list), one row per run place
  (`idx_instagram_outgoing_messages_run_type`, `NULLS NOT DISTINCT`).
- `instagram-send-attempt.schema.ts` — `app.instagram_send_attempts`, split by UTC day, 8 days; the
  fenced send's facts (`call_started_at`, `provider_message_id`, `payload_fingerprint` — fix-dm-engine-hardening R7) and
  `is_month_count_returned`, written with every give-back of the claim's month count (bug R4 #10).
- `instagram-unmatched-echo.schema.ts` / `instagram-unmatched-echo.repository.ts` —
  `app.instagram_unmatched_echoes`: echoes of our sends that matched no message yet, held 15 minutes
  (`INSTAGRAM_ECHO_HOLD_MINUTES`) for the id write to claim (R7 table, R8 code); the hourly app
  clean-up deletes any left past 15 minutes (`deleteReceivedBefore` on a retention handle,
  `RESUME_SWEEPS_ENABLED` — WC-23, R16) behind the sending repair's own drop.
- `instagram-outgoing-message.constants.ts` — types, kinds, channels, statuses, the reason list, the lane /
  channel pairs, the keep days, the retry piece (500), the 7-day expiries, the person-final Meta
  errors and the retry's "cannot" reasons.
- `instagram-outgoing-message.util.ts` — the lane rule (`chooseInstagramOutgoingMessagePlace`), her window, the
  type ↔ step map, the result mapping and the payload fingerprint (`fingerprintInstagramPayload`:
  SHA-256 of her Instagram id, the text and the attachment **type** — the fields Meta's echo carries;
  our attachment id is never echoed, A3 AMBER).
- `instagram-outgoing-message.repository.ts` / `instagram-send-attempt.repository.ts` — the guarded writes and
  the reads (own echoes, waiting per lane, last retry, a contact's messages, the failed-message verdict
  SQL and the retry piece).
- `instagram-outgoing-message.service.ts` — the port (`saveWaitingMessage`, `cancelWaitingMessages`,
  `skipWaitingMessages`, `listContactMessages`, `summarizeFailedMessages`, `retryFailedMessages`), the
  claim (`claimMessage`), the one result save (`saveSendResult`, which calls the engine's
  `recordMessageResult` in its commit, a `sent` message's text with it — the public reply's comment-log
  copy, fix-instagram-automation-test-run AR2), the lane move, the own-echo lookup (`findOwnSentMessageIds`,
  the webhook receiver's 4th argument) and route 63's sources (`countWaitingByLane`, `findLastRetry`).
- `instagram-outgoing-message-move.util.ts` — what a live edit changes on a run's list messages (`planListMessageMove`).
- `instagram-outgoing-message-compose.util.ts` — a waiting message's Meta `message` built from its automation's steps at
  the last moment (ROUTE row R43): the hello and nudge, the follow ask, the email / phone questions as plain
  text — no Instagram button since Meta disabled them on 5 Oct 2026, fix-meta-unified-login F2 (the default texts
  when a wording is empty), each list kind, `{name}` (her name as written — a replacer function, so `$'` or `$&` in
  it stay plain text, fix-lane-two-edge-cases NM1), in every button and quick reply title too — cut to 20 characters,
  a title left blank taking a default (fix-lane-fourteen #12). The follow ask's profile button is
  `https://www.instagram.com/<username>` of the sending account's stored username, as stored
  (fix-profile-button-link R2, R5). The
  service adds `endWaitingMessage` (a lane's check again: `expired` / `skipped`, the engine told in its commit) and
  `listWindowClosedByAutomation` (route 63's "chat closed" lines); the repository the lanes' pick reads.
- `instagram-outgoing-message.types.ts` — the engine result port, the `retry-failed` queue port (R46), the
  claim and result inputs.

## Rules

- **Status machine:** `waiting` → `sending` → `sent` · `unknown` · `failed`; `waiting` → `skipped` ·
  `cancelled` · `expired`. Only `saveSendResult` changes a claimed row; every other writer touches
  `waiting` rows with a guarded update.
- **`unknown` is never sent again by itself** (D17): only the engine's save of the same step on her
  next message or tap reopens the same row; a `sent` question asked again reopens it too. An
  `unknown` saved after Meta was called (no answer in time, a 5xx) counts that call as its one used
  try — `tries` 1 (fix-instagram-flow-tests, S-META-09, S-META-11). Every reopen
  — and every owner's retry — adds 1 to `asks`, whatever the flags (the fast ticket's job id carries
  it, SNM9; fix-instagram-automation-test-run SN2, SN3); with `SEND_FENCE_ENABLED` a reopen also clears
  Meta's old id.
- **The three duplicate nets** (fix-dm-engine-hardening D1, R8 — detected and counted on
  `duplicate_delivery_total{net}`, never prevented; behind `SEND_FENCE_ENABLED`): **save** — Meta's id
  is written first (`recordProviderMessageId`); a message already holding another id was delivered
  twice. **echo** — the webhook intake hands an echo to `matchEchoedMessage`, which matches it by
  fingerprint against her attempts of the last 15 minutes (never by time alone): an `unknown` with
  the only open call becomes `sent`; one in flight is held for the id write to claim; every such call
  already holding another id is a second delivery. **resend** — before a reopened message goes again
  (`settleProvenResend`), a held echo with its earlier call's fingerprint proves it `sent`.
- **An echo matched by time alone is no proof** (fix-instagram-flow-tests, S-META-11): with the
  fence off, an echo whose one match is an `unknown` row takes the echo's Meta id and **stays
  `unknown`** — nothing is reported, and her next message or tap may send it once more (D17). The id
  makes the echo ours: never stored as a message the owner typed, never her quiet time, a repeat of
  it dropped at the receiver. (Before, the time match settled it `sent`.)
- **A message proved sent late** (fix-instagram-automation-test-run SN4): an `unknown` moved to
  `sent` by Meta's id written late, by an echo matched by its fingerprint (fence on), by her tap, or
  a stuck send the repair settles by Meta's id, reports as a send's result does, in the proof's unit — its run hears
  `sent` (not on her tap: the tap is the engine's own input), a broadcast message's `unknown`
  recipient settles `sent` (message 1 leaves the broadcast's `unconfirmed`, it is in `sent` already; the next message is saved),
  and a DM is written to her inbox thread with its `dms_sent` (no text: none is stored). Only the unit
  whose guarded write moved the row reports it, the thread is written once per Meta id and the
  recipient once per status, so a second proof changes nothing. Meta's id written late locks the row
  before its write (`writeProviderMessageId` answers `isProvedSent`), so her tap proving it meanwhile
  is seen and reported once (Close review).
- **The late echo of a re-opened row** (fix-unknown-question-reask B5): with the fence off, the echo match
  also lists her row that her next action re-opened to `waiting` (the D17 re-ask: `asks` above 0, no Meta id,
  changed in the window). Its echo proves the earlier call: the row settles `sent` with the echo's id
  (`markWaitingSent`, guarded by `waiting` — a claim that won first answers `in_flight`) and is reported as
  any late proof, so the re-ask is never sent and the echo is never stored as a message the owner typed
  (TB-39). Such a row among several candidates answers `in_flight`: ours, unclear which — nothing settled,
  nothing taken over. A `waiting` row with `asks` 0 is a candidate only
  while it waits for the retry of a private reply Meta may have delivered (an attempt `try_later` or `no_answer`) and
  the echo is that call's — the fingerprint kept on the attempt with its answer, or, for a template echo, the reply being a
  template itself by its automation's steps; it
  settles as a sent result does, its month count added again, and the retry never goes
  (fix-automation-delivery-and-builder #22). A `failed` message the owner retried settles the same way: its count
  had gone back when it failed, so its `asks` of 1 stands for no earlier counted send (`isEarlierSendCounted`, bug R4
  #10). An echo whose id one of our messages already holds is that message's and
  settles nothing else. The echo locks as the claim does — the message, then the month — and a claim that finds the
  message settled counts nothing. A text the owner typed meanwhile stays the owner's. Only a private reply
  waits so: any other DM with no clear answer is `unknown` at once. With the fence on, the open
  earlier call holds the echo and net 3 (`settleProvenResend`) settles the re-ask at its claim.
- **Sent, with no Meta id** (fix-automation-delivery-and-builder #22): a private reply Meta refuses as "already
  sent to this comment" after an unclear try of ours is saved `sent` with no id and no text in the thread. Its late
  echo adds the id and reports nothing again: by the first call's fingerprint with the fence on (the refused call is
  no open call) and with it off (so a text the owner types after it stays the owner's).
- **The lane rule:** a comment's first DM is a slow private reply while her chat is closed, a fast DM
  once it is open, a fast private reply for a Live comment; public replies and hides wait in the reply
  lane; a follow check is a channel-less read in the fast lane; any other DM whose chat is closed is
  answered `skipped` · `window_closed` and, on a free run place, saved as one `skipped` · `window_closed`
  row in the fast `direct` place it would have had — no ticket, no count (fix-instagram-flow-tests
  S-SEND-08, S-SEND-09; it wrote no row before). A run's slow private reply saved while the slow lane
  holds it — its error stop, quiet hours that end before its 7-day limit, or another person's slow
  message already due — answers `isHeldByLane`, and the engine makes the comment's public reply at
  once (fix-instagram-flow-tests S-SEND-19, S-SEND-38, S-SEND-45); a lane free now answers nothing,
  so the reply still follows the DM's `sent` (S-STEP-17).
- **Versions and "no reply"** (feat-automation-messages ASC3–ASC5): a list or broadcast message sends
  the body of its row's `version_number` (a version removed by a live edit skips `cancelled_by_owner`);
  a text version with a picture saves the picture as its own `image` row before the text, both with the
  same version. A `no_reply` message is skipped `replied` when her newest DM, story reply or tap
  (`contact_activity.last_direct_message_received_at`) is after the row's `created_at` — checked at
  compose and again at the claim; `replied` is never a failure.
- **A live edit's removed parts** (fix-automation-delivery-and-builder #21): `cancelRemovedStepMessages`
  cancels the automation's `waiting` messages of the steps turned off (by message type, `invalid_email` with
  the email) and its list messages past the kept count, and names each one's run — not for a text's picture,
  whose text speaks for the pair. `hasUnsettledRunMessage` answers whether a run still has a message
  `waiting`, `sending` or `unknown` at the step it is held at.
- **A live edit's moved messages** (fix-lane-thirteen-edge-cases #2, R4 #2): `moveListMessages` gives every list
  message of the open runs its number in the edited list. A removed message's row stays for the history under a
  number above 10, which no list has (`chk_instagram_outgoing_messages_numbers`), so one is always free however often
  messages are removed and added; route 24 answers `message_number: null` for it, a retry of it sends nothing. She who
  waited for a removed one waits, at the same time, for the next one she did not get: its row becomes that
  message, a removed text's picture is cancelled, and a next text with a picture is written as the two rows a save
  writes, the picture first, each with its ticket (a private reply takes the text alone). `isListMessagePassed`
  tells the engine that a message moved after the ones she waits for went to her already.
- **Whether an opening DM can go now** (fix-automation-delivery-and-builder #15): `canOpeningMessageGoNow` —
  no while a person has taken her conversation (the claim refuses every DM to her until the release); else yes
  in an open chat or for a Live comment; as a slow private reply only when the 24-hour person rule
  (`instagramOpeningHeldUntil`, the one function the slow lane holds with too) lets it, no opening of
  hers is `sending` or being claimed, and none of another run waits for a lane that would send it (it goes
  first and starts the 24 hours; the replaced run's own, `replacedRunId`, ends with it). One its lane leaves
  alone holds nobody: in the slow lane its automation paused, stopped by the system, deleted or cut off by a
  cancel, in the fast lane paused or cut off. Resumed later, a slow one waits
  out the 24 hours itself. A lane stop or quiet hours do not count.
- **The wake after the save's commit:** a fast message gets its ticket at its `not_before` (R44); a
  slow or reply message due now marks its lane, when idle, due now with its turn ticket
  (`markIdleLaneDue`, fix-instagram-automation-test-run SN1, D28 — one dated later marks nothing: the
  lane's turn or the repair takes it when due) — both need the caller's `scope` on the port input; a
  failed add is logged and the repair still wakes it.
- **The owner's retry** (SN18): failed messages of the last 30 days, never `unknown`, `skipped`,
  `expired`, `cancelled` or a broadcast; each at most once (`owner_retry_at`); not when too old, her
  chat is closed, final for her (erased, opted out, paused, a person error) or the automation is still
  stopped for a refused text, nor while her automation and person hold another run's open key (it
  stays `failed`, unmarked). The press queues the `retry-failed` job on `instagram-database-tasks`
  (R46; `is_queued: true`), which works 500 per commit, reopens each retried message's `failed` run
  with its open key (`reopenRetriedRuns`, plan §33.10 rule 4) and, after each commit, adds the
  retried fast messages' tickets (a new id: `asks` + 1) and the accounts' lane turns
  (`wakeLaneTurns`; fix-instagram-automation-test-run SN3) — the repair is only the safety net; without
  the queue (a unit test) it runs in the request and answers `is_queued: false`.

## Tests

- `__tests__/unit/instagram-outgoing-message.util.unit.test.ts` — the lane rule and mappings.
- `__tests__/unit/instagram-outgoing-message-compose.util.unit.test.ts` — every composed kind, `{name}`, the fallbacks (R43).
- `__tests__/unit/instagram-outgoing-message.service.db.unit.test.ts` — the engine through the real port, every
  status move, `unknown` never re-sent, the own-echo lookup, the summary and retry verdicts.
- `../__tests__/unit/instagram-send-fence.db.unit.test.ts` — the fence (R8): compose before the claim,
  the lease before the call, the id written first, the three nets, the fact-based settle, the echo duty.
- `__tests__/unit/instagram-outgoing-message.proved-sent.db.unit.test.ts` — a DM proved sent late
  (SN4): a broadcast message by echo, an automation DM by Meta's id and by her tap, the repair's
  textless `sent` — the broadcast's `sent` and `unconfirmed`, message 2, the thread, `dms_sent`, once; flags off and on.
- `__tests__/integration/instagram-outgoing-message.integration.test.ts` — routes 24–26 and 36–37 over HTTP.
