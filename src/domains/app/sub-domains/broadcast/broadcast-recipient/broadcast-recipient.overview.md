`src/domains/app/sub-domains/broadcast/broadcast-recipient/`

# Broadcast recipient

Parent: [Broadcast](../broadcast.overview.md)

## Purpose

Who a broadcast goes to and what happened to her first message (`app.broadcast_recipients`;
routes-final § 7.C of the DM-sending iteration, ROUTE row R23), counted in the broadcast's numbers
(`matched`, `sent`, `unconfirmed`, `skipped`, `failed`, `replies`, `taps`) and listed by the recipient report
`GET /app/broadcasts/{broadcast_id}/recipients` (feat-launch-ui-api-gaps § 11.B, ROUTE row R12 —
registered in `broadcast.routes.ts`, its controller here). Shared by every channel: it hands each
message to the account's channel's `ChannelSendingPort` and takes the results back, and reads a
contact's conversation through the channel's conversation reader (BC18).

## Layout

- `broadcast-recipient.schema.ts` — `app.broadcast_recipients`: composite keys to the broadcast
  (CASCADE) and the contact (RESTRICT), the account copy, `public_id` (`brr_…`, unique with the split
  key), `status`, `reason`, `version_number`, `sent_at`, `replied_at`, `tapped_at`; the unique
  once-per-person key, the status, contact, age and report indexes; RLS with the sweep arm in `USING`
- `broadcast-recipient.repository.ts` — the audience piece's read (the audience expression the
  condition service builds — BC13 — plus "her chat is open now", feat-audience BRC1; each contact
  with `is_in_automation`, feat-audience BRC2), the inserts on conflict (`insertWaiting`,
  `insertSkipped`), `hasOpenRun` (the hold), each status move as one guarded `UPDATE`, and the parent
  broadcast's numbers moved in the same commit; the tap stamp (`markTapped`, once) and the report's
  keyset read (`findReportBroadcast`, `listReport`). "Holds an open run" is read through the contact
  folder's one definition, `contactHoldsOpenRunSql` (`contact/contact-open-run.repository.ts`, BR4)
- `broadcast-recipient.service.ts` — `BroadcastRecipientService`: the audience piece, the "when her
  chat opens" row, `recordMessageResult`, the skips (her erasure or pause, a cancel's piece) and her
  first reply; the piece and the "chat opens" row first re-read the broadcast's copy of the
  conditions strictly through the condition service (feat-audience BS4, BRC3) — the piece cancels a
  broadcast whose copy no longer reads (`audience_invalid`, WC-1), the "chat opens" row passes it
  over with a warning (WC-8) — then resolve the conditions' automations through
  `resolveBroadcastAutomationsOrCancel` — a purged one cancels the broadcast (`automation_gone`)
  and nothing is added (fix-broadcast-missing-automation); her tap (`recordBroadcastTap` — a button
  — and `recordLinkTap` — a counted click on one of its tracked links; her first of either is
  `taps` + 1), and the report
  (`listRecipients`)
- `broadcast-recipient.controller.ts`, `.dto.ts`, `.validator.ts`, `.serializer.ts`,
  `broadcast-recipient-report-cursor.util.ts` — the recipient report: the strict query (`status` one
  of `waiting · sent · skipped · failed · replied · tapped`, `after`, `limit` 1–100), the row
  (`unknown` shown `sent` with `updated_at` as its `sent_at`; an erased contact's fields `null`), and
  the cursor bound to the broadcast and the filter (any other `after` is a `400`)
- `broadcast-recipient-button-payload.util.ts` — `<brc_…>::<igm_…>`, the payload of a broadcast
  message's buttons and quick replies (§ 7.A.10): built by the channel's broadcast lane at send (R45),
  read by intake's tap (her tap, the "start automation X" run — R38). A quick-reply tap arrives as a
  message and is read as the same tap, never her reply (fix-broadcast-quick-reply-taps).
- `broadcast-recipient.types.ts`, `broadcast-recipient.constants.ts`
- `queues/broadcast-audience.job.schema.ts`, `workers/broadcast-audience.processor.ts` — the
  `broadcast-audience` task (WC-40, R46): one piece per job (`bcaud-<brc_…>-<piece>`), chained from the
  piece's last contact (by public id), the account's lane woken after a piece that made recipients;
  the last piece sets the broadcast's `audience_built_at` (the end duty's mark, 7.A.10). Wrapped as an
  Instagram database-heavy task by the app container (S19), so `broadcast/` imports no channel.

## Key invariants

- Once per person per broadcast (BC16): the unique
  `(organization_id, broadcast_id, contact_id, broadcast_started_at)` key; every insert is
  `ON CONFLICT DO NOTHING`, so a second audience build makes no second row. The table is split by the
  ISO week of its broadcast's start since fix-dm-engine-hardening R16 (BC3, AW4): `broadcast_started_at`
  is a copy of the broadcast's `started_at` (its `created_at` when never started), read once by
  `insertWaiting` in the insert's commit, so every recipient of a broadcast shares one part and the key
  stays unique. FORCE RLS on the partitioned parent; the parts carry no grant.
- A recipient never waits without a message (7.C.10): its first message is saved through the port in
  the same commit; a message the port refuses at once settles the recipient `skipped` with its reason.
- The `in_automation` skip (feat-audience R4 — BR1–BR4, AU-D10, AU-D11): when the broadcast's
  `skip_in_automation` is on, the audience piece of a `now` or `scheduled` broadcast makes a matched
  contact who holds an open run now a `skipped` · `in_automation` recipient (`insertSkipped`, the same
  once-per-person key) with no message; she counts in `matched` and `skipped`, so the totals meet the
  audience count's `skipped_in_automation`. The piece size, the cursor (its last contact of either
  kind), `isLastPiece` and the lane wake (`createdCount > skippedCount` — both count the skipped rows)
  are unchanged. A run she starts after her row was made does not stop her message (no send-time
  check — the lane is not changed). The "when her chat opens" hold (`hasOpenRun`) is a wait, the
  same whatever the flag.
- The status is her first message's result: `waiting` → `sent` (`sent_at`) · `skipped` · `failed`
  (with a reason) · `unknown`, and `unknown` → `sent` when its message is proved sent late
  (fix-instagram-automation-test-run SN4 — a second proof finds her `sent` and changes nothing); a
  `sent` message N saves message N + 1 while the broadcast is active (`scheduled`, `sending`,
  `waiting_for_chats`) and not deleted (B-09). Each move adds to the broadcast's numbers in its own commit.
- The numbers count people (fix-broadcasts-tell-the-truth BR1, BR2): an `unknown` recipient adds 1 to
  `sent` and 1 to `unconfirmed` (how many of `sent` Instagram never confirmed), and her late proof takes
  1 off `unconfirmed` only, so `sent` + `skipped` + `failed` is every settled recipient. `taps` moves
  only with a `tapped_at` this write set, so it equals the report's `tapped` filter. Her row is
  written first, then the broadcast's numbers, several broadcasts in id order — one lock order.
- A late result counts (BR1): a `sent` or `unknown` that comes after the broadcast's own end skipped
  her (`broadcast_cancelled`, `plan_feature_off` — `BROADCAST_END_SKIP_REASONS`) moves her out of
  `skipped` into `sent`; no other skip reason gives way.
- Her reply counts on a `sent` and on an `unknown` recipient. An `unknown` row has no `sent_at`, so its
  `updated_at` stands for it, and the reply leaves that as it is.
- The `already_received` skip (BT1): the broadcast this one replaced reached her already. Made by the
  send (`insertAlreadyReceived`), with no message. A `scheduled` broadcast has no start yet, so the row
  takes the send's time as its split key — never the draft's `created_at`, whose week's part may be
  dropped — and `moveAlreadyReceivedToStart` gives it the real start in the start duty's unit.
- One version per person (feat-automation-messages M-D21, AS9): when some message has 2+ versions she
  draws one as she is made (`version_number`; 1 without the plan's `message_versions`), and every
  message sends it — version 1 where a message has fewer. A `no_reply` message skipped `replied` moves
  her on to the next message like `sent` (AS7).
- Only contacts whose chat is open now are made recipients by the audience piece; the sender checks
  again just before each message (AC-9.5, the broadcast lane — ROUTE row R45).
- No channel folder is imported under `broadcast/` (`broadcast-channel-seam.policy.unit.test.ts`):
  the report's `conversation_id` comes from the channel's conversation reader the app container wires
  (`conversationReaders`, Instagram's `InstagramConversationRepository.findPublicIdsByContactIds`).
- The report (feat-launch-ui-api-gaps § 11.B): waiting rows last, then `coalesce(sent_at,
  updated_at)` newest first, then the public id (`idx_broadcast_recipients_report`); every read names
  the broadcast's split key, so only its week's part is read; a draft answers an empty page and every
  page carries `meta.recipients_kept_until` (its start + 90 days, `null` when not started).
- `tapped_at` is set once, never cleared, and moves no `updated_at` (an `unknown` row shows
  `updated_at` as its `sent_at`): by intake's button tap in the tap's unit, and by a person's counted
  click on one of the broadcast's tracked links in the click's unit (the tracked-link open's
  `TrackedLinkBroadcastTapPort`). The write that sets it adds 1 to `taps`. Button taps from before the column were never kept per person; link
  clicks were filled from `app.tracked_links.first_clicked_at` by the migration.

## Lifecycle

```text
audience piece (R46's task) or her chat opening (R47's hook) ──► waiting + message 1
audience piece, skip_in_automation on, she holds an open run ──► skipped · in_automation, no message
waiting ──► sent · skipped · failed · unknown        (the channel's result save → recordMessageResult)
unknown ──► sent, unconfirmed - 1                    her message proved sent late (echo, id, tap — SN4)
waiting ──► skipped (contact_deleted · contact_excluded · opted_out)   her erasure or pause
waiting ──► skipped (broadcast_cancelled · plan_feature_off)           the end duty's piece (R47)
skipped (broadcast_cancelled · plan_feature_off) ──► sent · unknown    her message was on its way at the end
the send that replaces a broadcast ──► skipped · already_received      whoever the replaced one reached
skipped · owner_chat ──► waiting (same row, once more)                 her next message (R47)
sent · unknown ──► replied_at set once, replies + 1                    her first reply (R38)
any status ──► tapped_at set once, and taps + 1 with it                   her first tap or counted link click
its week's part + 98 days ──► dropped with the part   partition upkeep (WC-18, SCALED_SWEEPS_ENABLED on)
made + 90 days ──► deleted                       hourly clean-up (WC-53, R50 — SCALED_SWEEPS_ENABLED off)
```

## Events

None, and no audit: the owner's send and cancel are audited on the broadcast (BC6); the report is a
read and writes no audit entry.

## Failure modes

- A broadcast whose channel has no sending port throws — the caller's commit rolls back and its job
  retries.
- A `skipped` or `failed` result without a reason throws (a channel's bug); the CHECKs refuse a
  reason on `waiting` / `sent`, a missing one on `skipped` / `failed`, and `sent_at` without `sent`.
- The report: `404 team_organization_required` (a personal organization), `404 broadcast_not_found`
  (absent, deleted or another organization's), `400` on `status`, `limit`, an unknown parameter or an
  `after` that is not this broadcast and filter's cursor.

## Policy constants

`BROADCAST_AUDIENCE_PIECE_SIZE` (500), `BROADCAST_RECIPIENT_KEEP_DAYS` (90),
`BROADCAST_RECIPIENT_VERSION_MAX` (3) — in `broadcast-recipient.constants.ts`.
