`src/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/`

# Instagram conversation message

Parent: [Instagram conversation](../instagram-conversation.overview.md)

## Purpose

Every message of a conversation, both ways (feat-instagram-inbox routes-final § 2.B.3, I-D14):
`app.instagram_conversation_messages` — the contact's, an automation's, a broadcast's, a team member's and the
Instagram app's, with its kind, text, files, reply and reaction links and a team reply's send status. ROUTE row R3
built the table; ROUTE row R8 built its writers and routes: the webhook intake's write of her messages and of the
account's Instagram-app echoes, the sender's result save writing what an automation or a broadcast sent, route 164
(the thread), 165 (the team reply sent directly), 166 (a reaction), 163 (typing) and route 162's mark seen on open.
feat-notifications-links-tags-and-inbox ROUTE row R7 added what we sent (`sent_content`) and her typed tap (`tap`) to
the message object, and ROUTE row R8 the failed team reply's retry
(`POST …/messages/{instagram_conversation_message_id}/retry`).

## Layout

- `instagram-conversation-message.schema.ts` — the table, split by month of `sent_at`: the conversation key
  (`CASCADE`) and the sending member; copies of the account, contact, automation, run, broadcast and ledger ids; the
  thread keyset, once-per-Meta-id, stuck-`sending`, her-reactions (fix-lane-twelve-edge-cases D32) and key indexes;
  the checks; RLS; what we sent (`sent_content`, a JSON object of at most 16 KB) and a tap's raw payload
  (`tap_payload`) — feat-notifications-links-tags-and-inbox ROUTE row R6 (IXC1)
- `instagram-conversation-message.constants.ts` — kinds, send statuses, the text, file, `sent_content` and
  `tap_payload` caps, the 365-day keep, the reply lock's life, wait and poll
- `instagram-conversation-message.repository.ts` — the thread's keyset page, one message, the once-per-Meta-id
  look-up and insert, an in-flight team reply, a team reply's result, a failed reply taken for its retry, the names
  a page's taps show
- `instagram-conversation-message.service.ts` — routes 163–166 and mark seen on open through the guards (the window,
  the account's hard stops, Meta's usage), and the one writer the intake and the result save call
  (`InstagramConversationMessageRecorder` — her message, an Instagram-app echo with its takeover, the result
  save's DM, and her edit / unsend / read receipt — R11), the file copy and route 164's links to our copies
- `instagram-conversation-message.util.ts` — the list preview cut to whole characters; `sent_content` bounded
  to the 16 KB check (one past it is dropped, never failing the result save)
- `instagram-inbound-file.util.ts` — the copy job's download of a DM file from Meta's link (`meta-cdn`, Meta's
  file hosts only, 25 MB) (R11)
- `queues/instagram-inbound-file-copy.job.schema.ts` / `workers/instagram-inbound-file-copy.processor.ts` — the
  `inbound-file-copy` task on `instagram-tasks`: her files — and the files of a message the owner sent from the
  Instagram app (fix-lane-twelve-edge-cases AF2, #6) — copied into the `instagram-inbound-media` upload
  purpose, added after the intake's commit and, for hers, re-added by the inbox upkeep (WC-6, I-D7 — R11; AF3)
- `instagram-conversation-message.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` / `.serializer.ts` /
  `.types.ts` — routes 163–166 and the retry; the serializer types `tap` from the stored payload with the
  dispatcher's own parser (`readInstagramTapPayload`)
- `__tests__/unit/` — the table's database suite, the validator, the serializer, the service (with the hand-over
  switch and `teamReplyChange`) and the intake writes' database suite
- `__tests__/integration/` — routes 163–166 over HTTP with Meta mocked

## Key invariants

- **Uncounted kinds** (fix-mark-read-reactions M-D8, M-D12): `INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS`
  (`instagram-conversation-message.constants.ts`, today a reaction) is the one list of kinds that are not a new
  message from her: the intake adds no unread, moves no state and counts no reply for them; route
  162's recount and the analytics and automation-outcome reply fills (`uncountedMessageKindsSql()` in the
  repository) leave them out too.
- **Her reaction shows on the message she reacted to** (fix-lane-twelve-edge-cases RE1–RE4, D15–D17, bug #4): a
  message's `reaction` is her newest `reaction` row (`sender_type` `contact`) whose target is its Meta id — Meta
  keeps one reaction of hers per message — read for routes 164 and 166 by a second bounded query in the page's unit
  (`findContactReactions`: the page's Meta ids, from the oldest of them less `INSTAGRAM_ECHO_HOLD_MINUTES` on —
  our automation's or broadcast's copy is stored at its settle time, which a late send proof puts up to that long
  after Meta delivered it (D31) — newest per target, on the partial index of her reactions
  `idx_instagram_conversation_messages_contact_reactions`, D32); `null` with none, no Meta id or unsent. A reaction row keeps its own emoji and stays in the page as kind
  `reaction`. As the newest message, a reaction's preview is its emoji (`recordInboundMessage` →
  `newestMessageChange`). Taking a reaction back (`unreact`) is skipped by the intake, so a heart she took back
  still shows.
- **A saved reply** (route 165's `saved_reply_id`, R10): its text when none is typed, `{first_name}` /
  `{username}` filled from her, its use counted once with the reply that is kept (its settlement's commit; a reply
  removed because nothing reached Meta counts none); another organization's is `404 saved_reply_not_found` and
  nothing is sent.
- **Split by month, kept a year** (I-D5): the shared partition upkeep (`app.fn_manage_time_partitions`, the eighth
  time-split table) makes the parts ahead and drops one 365 days after its month.
- **One writer per source** (K1); Meta's ids are opaque and bounded, with no format check (C-D16); text never reaches
  a log (K2).
- **Only her newest message moves the conversation** (fix-late-inbound-reopen): an inbound message sent at or
  after the conversation's newest message sets `waiting_on_us` and wakes a snooze; a late, older one is stored and
  counted unread but leaves the state and the snooze — the same "newest" rule as the newest-message columns.
- **Team replies only** carry a send status and a sending member (CV5): saved `sending`, sent to Meta after the
  commit, then `sent` with Meta's id or `failed` with its group; never counted against the plan's month (I-D10).
  A first try nothing of which reached Meta (`503 instagram_unavailable`, or a stop's `409`) is removed before the
  error is answered (bug #34): the error frees the idempotency key, so the resend with that key is the one copy and
  no `failed` copy is left for a Retry to send twice. Anything that may have reached Meta (`no_answer`) or that Meta
  refused (her window, a block…) is kept `failed` and answered as a `200` the key replays.
- **One reply at a time per conversation** (bug 12, IM1–IM3): a team reply and a retry take
  `app:instagram_conversation_reply_lock:<org_…>:<igcv_…>` (`withRedisLock`, 60 s at most, asked every 200 ms) over
  their time stamp, save (or claim), Meta send and settlement, so `sent_at` order — the thread's — is the order
  Instagram got them; another conversation never waits. The guards come before it, a file's
  Meta upload inside it (a later text must not pass it), and no database connection is held while waiting. No turn within 15 seconds → `503 instagram_unavailable`, nothing saved or
  sent, a retried reply `failed` as it was; a transient Redis error → the reply goes without the lock (`failOpen`).
  The lock polls, so several waiting replies are not served first-come: the website queues its own. Reactions, typing,
  automations and broadcasts take no turn.
- **A team reply changes its conversation only once Instagram took it** (bug #42): `waiting_on_contact` (while it
  is her conversation's newest message), the team and response times, one response on the account's day and the
  take (hand-over on) are made in the one commit that moves the reply from `sending` to `sent` — its settlement,
  behind the conversation lock (conversation, then message), or its echo when that comes first. The take re-reads
  the reply's membership `FOR SHARE` in that settling commit (lock order: conversation, message, membership): a
  membership ended since the send takes nothing (fix-lane-nine-edge-cases C5, RF12). A reply left `failed`
  changes none of them; a Retry Instagram takes makes them then.
- **What we sent and her taps** (A4 IX1–IX5): `sent_content` is written only by the sender's result save (an
  automation's or a broadcast's buttons, quick replies, cards — the composer's own content, original URLs); a team
  reply's is `null`. A tap keeps its raw payload (`tap_payload`, internal) and is returned typed — `source`
  (`button` · `quick_reply` · `starter`), `title`, the automation or broadcast it names; a quick-reply tap stays
  `kind: text`; an older tap shows its title only.
- **A failed team reply is retried on the same row** (A4 IX3, IX4): only `team_member` + `failed`, her window open,
  a `no_answer` or `worker_lost` failure only with `confirm_resend`; one guarded update takes it (`sending`, `sent_at` = the retry
  time, so its echo and the stuck-`sending` upkeep read the retry), then it settles as a reply does — `sent` keeps
  the retry time and makes the accepted reply's change (the newest message, `waiting_on_contact`, the times, the
  response, the take by the reply's member); `failed` changes nothing else (the row is kept: it is the message the
  Retry button shows). A failed retry that may have reached her (`no_answer`) keeps the retry time, so its late echo
  confirms it; one that reached nothing puts `sent_at` back and, after a maybe-delivered first try, keeps that try's
  reason, so the first send's late echo still confirms it (fix-lane-twelve-edge-cases D26–D27). Never a second
  message.
- **Direct calls are guarded** (I-D10): her 24-hour window, the account's `login_expired` / `access_off` /
  `account_not_shared` stops, Meta's usage (`429 meta_usage_wait`); a `190` breaks the connection.
- **An echo of ours never ends up stored twice, and the owner's is never dropped** (fix-inbox-truth-and-handover
  IE1–IE3, bug #1): an echo is ours by Meta's id — the row's, or the one a file reply keeps for its file's own message
  (`attachments[0].meta_message_id`; a file with a text is two messages) — or by its words, never by time alone. One
  that carries the words of a reply still `sending` in the last two minutes settles it `sent` and makes its
  conversation change. A file that may
  be a reply's own (one of its kind is being sent, or its caption's echo came first) is kept as the owner's message at
  once — the intake never waits — with nothing else on the conversation changed; the reply's settlement, which knows
  Meta's ids, removes it when it was the reply's own (`removeEchoCopiesOfReply`), else shows it as the owner's: the
  list line and the Instagram app's take (`showKeptOwnerFile`, which the upkeep's `worker_lost` runs too). Other words are the owner's beyond doubt. A reply
  whose answer never comes keeps the copy: a photo may then show as sent from the Instagram app beside a reply that
  says it may have arrived. Any other echo is the Instagram
  app's message (its takeover is ROUTE row R11's), stored with its kind and files as the echo reader reads them,
  its file copy answered by the copy job's own check (`isCopyPending` — a file on Meta's link, not copied, not
  refused), which her message's write uses too — fix-lane-twelve-edge-cases AF1–AF2, #6.
- **A late echo confirms a maybe-delivered reply** (fix-lane-twelve-edge-cases D12–D14, bug #1): a reply settled
  `failed` with a reason of `INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_REASONS` (`no_answer`, `worker_lost` — the one
  list the Retry's `confirm_resend` check reads) is matched by an echo within the same two minutes (counted back from
  Meta's time of the echo) that looks like it — the same text, or an echo without text for a reply that carried a
  file of the same kind (IE1). The reply turns `sent` with the echo's Meta id and no failure reason — `text_not_sent` when a file echo
  confirms a captioned reply, whose caption never left (D28) — and in that commit makes the accepted reply's change
  once (a `failed` reply made none; the team and response times never move back behind a newer reply's, D29): no
  `instagram_app` copy is stored and the Instagram app takes nothing. A later Retry answers `409 instagram_message_not_retryable`, as for every sent reply. A reply Meta refused
  never reached her and is never matched; an echo with other text stays the Instagram app's message. Of several
  candidates the echo takes the reply it looks like first, then one still `sending`, then the oldest — a failed
  reply's text typed again as a new reply gets the new reply's echo, so only one ends `sent` (D34). The caption's
  echo of a file reply saved `text_not_sent` clears that reason: the caption did leave (no second change, D35).
- **Hand-over** (feat-launch-ui-api-gaps D9, 7-D2–7-D4): the account's `is_hand_over_enabled` (no settings row →
  on). On, a team reply Instagram took stops the contact's open automation runs (`hand_over`) through the hand-over
  port (`InstagramConversationHandOverPort`, late-bound by the app container to the run service) in the commit that
  marks it `sent` — its settlement, a retry's, or the echo that proves it arrived — before the conversation lock; one
  that failed stops nothing, so her automation goes on (fix-inbox-truth-and-handover IH1, bug #4). The lock order is
  contact → automations → runs → conversation, the intake's and the result
  save's order — and takes a free conversation for the replier once Instagram took it. Off, a team reply Instagram
  took records the times and `waiting_on_contact` but takes nothing and stops nothing, and an Instagram-app echo
  takes nothing either; it never stops a run (7-Q4). The explicit take and assignment are unchanged (7-Q5).
