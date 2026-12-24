`src/domains/app/sub-domains/contact/`

# Contact

Parent: [App](../../app.overview.md)

## Purpose

The people who wrote to or commented on one of the organization's channel accounts — of any
channel (P48; Instagram the only one now) — with the email and phone they shared, their tags, the
team's private note, the team's "pause automations for this person", her own opt-out, how she came
in, and her activity times (`app.contacts` with its 1:1 `app.contact_activities`, and the per-account
`app.contact_tag_counts`; routes-final § 3, 3.A of the DM-sending iteration, ROUTE row R10; launch
§ 2, R8). Event processing creates and updates them and the run engine records what a run collected,
both through this sub-domain's service; the team lists one account's contacts (route 18,
`GET /api/v1/app/contacts?channel_account_id=`), opens one (19), writes a note, tags and pauses her
(20, `PATCH /contacts/{contact_id}`), runs one tag or pause on many (21,
`POST /contacts/bulk-actions`), reads the account's tags with counts — every tag, one no contact holds too
(22, `GET /contact-tags`, feat-launch-ui-api-gaps 9-D4),
erases one at the person's request (23) or many (`POST /contacts/bulk-deletions`, feat-audience
RC-6 — undone inside its 10-second grace window by `POST /contacts/bulk-deletions/{contact_bulk_deletion_id}/restore`,
feat-launch-ui-api-gaps § 10), shows "what happened" — our messages of about 30 days and
her runs' history, merged newest first (24, `GET /contacts/{contact_id}/activity`) — and counts and
retries her failed messages (25–26, `…/failed-messages/summary` · `/retry`), over her channel's
sending port (`ChannelSendingPorts`, 6.B) and the run engine's reader (`ContactRunEventReader`),
ROUTE row R19. Her erase skips her waiting messages (`skipped` · `contact_deleted`,
fix-instagram-flow-tests S-SEND-07 — was `cancelled`) and a pause or opt-out skips them
(`contact_excluded` · `opted_out`) in the same commit. Every tag change is an event in the nested
[contact tag events](contact-tag-event/contact-tag-event.overview.md) (3.B, ROUTE row R11). The list (18),
the detail (19) and the update's answer (20) carry `counts.link_clicks` — how many of her tracked
links she opened (feat-notifications-links-tags-and-inbox R10, BTC2) — read once per page through
the `ContactServicePorts.linkClickCounter` port, which the app container wires to the
[tracked-link](../tracked-link/tracked-link.overview.md) service (one `GROUP BY contact_id`), so
`contact/` imports no other sub-domain for it.
Her custom property
values (`properties`) are the nested [contact properties](contact-property/contact-property.overview.md)'
(feat-audience § 1.B, ROUTE row R7): shown on the list and the detail, set and cleared by route 20, deleted by her
erase. An Owner or Admin exports one account's contacts as CSV through the nested
[contact exports](contact-export/contact-export.overview.md) (feat-audience § 1.D, ROUTE row R11), which read them
in pages through `ContactService.readExportPage` (`ContactRepository.listExportPage`, CTC18).

## Layout

- `contact.schema.ts` — `app.contacts`: the composite key to the channel account, the owner's and
  her own columns, checks, indexes (led by the account; search and tags through `btree_gin`, S6) and
  RLS
- `contact-activity.schema.ts` — `app.contact_activities` (S5): the fast-changing times and counts,
  one row per live contact, fillfactor 70, three indexes (the list's "last message" sort, a
  broadcast's chat-open, a segment's last comment)
- `contact-tag-count.schema.ts` — `app.contact_tag_counts` (S7): live contacts per account and tag
- `contact.repository.ts` — the list (the filter's SQL built by the audience filter port, search,
  both under the 2 s timeout, keyset sorts, a capped total over the activity join), the detail read
  (both with her current automation through the open-run reader's lateral join),
  the locks, the owner's writes, the bulk selection count, the tag counts,
  the anonymising erase and the worker writes; `createWorkerContactRepository(databaseHandle)` for
  jobs
- `contact-open-run.repository.ts` — the one open-run reader (feat-audience CT7, CT8, CTC8):
  `contactHoldsOpenRunSql` (an `EXISTS` on `app.automation_run_open_keys`, the `in_automation`
  condition's builder and the broadcast skip's) and `newestOpenRunAutomationJoin` (a lateral
  subquery: the automation of her newest open run); read-only join use of the automation folder's
  tables
- `contact.service.ts` — routes 18–23 and the operations of 3.A.10: `recordContactInteraction`,
  `recordContactProfile`, `recordContactEmail`, `recordContactPhone`, `addContactTags`,
  `recordContactMessageSent`, `recordContactOptOut` / `clearContactOptOut`, `recordContactComment`,
  `recordContactStoryActivity`, `recordContactFirstMessage`, `recordContactFirstRun`,
  `recordContactOpeningMessage`, `recordContactBroadcastSent`, `findContactSendState`,
  `findLiveContact`, `lockLiveContact`, and the inbound seam's front door `recordInboundContactEvent` (one
  saved event of a person from any channel's intake: find or create her, her interaction, then the kind's own
  counter — a `comment` / `live_comment` / `mention` moves only her last message time and opens no window, a
  `mention` adds no comment count, change-instagram-ux-polish MN2; a past-comments re-check (`isRecheck`, its
  event key carries `INSTAGRAM_WEBHOOK_RECHECK_KEY_MARKER`) adds none either unless it creates her,
  fix-lane-seven-edge-cases NA3; the follow answer of a follow check or profile
  read saved through `recordContactProfile`, fix-instagram-automation-test-run ARC5)
- `contact.types.ts` — the objects, the queries and bodies, and the hooks: `ContactErasureStep`,
  `ContactPauseStep` (CTC4), `ContactAutomationFilterResolver`, the tag-event port
  `ContactTagEventRecorder` (3.B, built by `contact-tag-event/` at ROUTE R11), the bulk queue port
  `ContactBulkActionQueue` (WC-36, ROUTE R46), and the inbox ports (feat-audience AU-A9):
  `ContactInboxConditionPort` (`has_unread`, `assignee` — the app-level inbox reader
  `src/domains/app/app-contact-inbox.repository.ts`, handed to the condition service as
  `SegmentInboxConditionPort`, which adds her stored comments),
  `ContactCallerMembershipResolver` (`assignee=me`) and `ContactMessagesSentCounter` (the
  detail's `counts.messages_sent`, the same reader's count)
- `queues/contact-bulk-action.job.schema.ts`, `workers/contact-bulk-action.processor.ts` — the
  `contact-bulk-action` task (WC-36, R46): its job name, input (route 21's or the bulk erase's
  kind and selection — a delete's click time included — the acting user, the token, the piece number,
  the cursor) and one piece through `applyBulkActionPiece`, chaining the
  next; the app container wraps it as an Instagram database-heavy task (S19) — `contact/` imports no
  channel
- `contact-tag-event/` — nested: `app.contact_tag_events`, one row per tag change written in its
  commit, handed to intake after it; no routes
- [`contact-tag/`](contact-tag/contact-tag.overview.md) — nested: `app.contact_tags`, the tag screen's rows and
  routes 3–5 (rename / recolour, merge, delete) of feat-notifications-links-tags-and-inbox § 2 and the create
  (`POST /contact-tags`, feat-launch-ui-api-gaps § 9); its jobs are this folder's bulk action (`rename_tag`,
  `remove_tag`). Through `ContactServicePorts.tagCatalog` it also gives this folder's three tag adds (route 20's
  `add_tags`, route 21's `add_tag`, the run's `addContactTags`) the account's spelling of a name in any case and Unicode form
  ("vip" → "VIP", 9-D5), read under the account's tag add lock — the create's — so two saves at once of "Sale"
  and "SALE" store one spelling (fix-lane-three-and-five-edge-cases CT1, D11)
- `contact-property/` — nested: `app.contact_properties` and `app.contact_property_values`, routes RC-1 … RC-5
  (feat-audience § 1.B, R7); the contact service reads and writes her values through
  `ContactServicePorts.propertyValues` (`ContactPropertyValuesPort`, the property service — CT15, CT16), and the
  erase deletes them
- `contact-export/` — nested: `app.contact_exports`, routes RC-7 and RC-8 (feat-audience § 1.D, R11), the
  `contact-export` build on `instagram-database-tasks` and its purge in the hourly app table clean-up; reads the
  contacts through `ContactService.checkExportFilter` / `readExportPage` and the values through the property
  service
- `contact-bulk-action/` — nested persistence part (fix-dm-engine-hardening R11, CT1–CT2, D16):
  `app.contact_bulk_actions` (schema, repository, types), the row a bulk action resumes from; no
  routes and no service — the contact service writes it, the resume duty reads it
- `workers/contact-bulk-action-resume.processor.ts` — the `repair-bulk-action-resume` duty (WC-12):
  every minute, re-adds the next piece of a running action whose last piece is older than 2 minutes,
  the organization resolved first (K12); `workers/contact-tag-count-fold.processor.ts` — R5's fold,
  which first joins an organization's tags saved in two Unicode forms ([contact tag](contact-tag/contact-tag.overview.md))
- `contact.dto.ts`, `contact.validator.ts` — the list and tag-list queries, route 20's and 21's
  bodies and the bulk erase's; the email, phone and tag rules (CT9) and `spellContactTags` (a tag add's
  names as the account spells them, 9-D5, two spellings of one name in one save kept once — the first; a tag
  remove's names too) with `contactTagKey`, the one form a tag's spellings share — an add skips a tag she holds
  in any case and a remove (route 20, route 21's `remove_tag`) takes it off in whatever capitals she holds it
  (fix-lane-three-and-five-edge-cases CT1, CT2, D11, D12)
- `contact-tag-spelling.util.ts` — the one tag-name rule: composed Unicode form
  (fix-audience-tags-notes-and-filters TG1, bug 9) and spacing (fix-lane-nine-edge-cases C4):
  `contactTagText` and the spellings a filter value matches (`contactTagSpellings` — the `tags` condition, the
  list's `tags`, the inbox's `tag`); a plain module, so the schema, the validator, the automation tag list and the
  repositories read one rule without importing a DTO
- `contact-chat-window.util.ts` / `contact-chat-window.repository.ts` — the one messaging-window rule
  (feat-automation-health AW3): 24 hours after her last DM or 7 days after her ad-started message, whichever
  ends later, each less 15 minutes — the end, open and start-of-the-later-window forms in TypeScript, and the
  end, open and closing forms in SQL (`contactChatWindowClosingSql` — the team inbox's window-closing notice and
  route 155's `is_window_closing`, fix-automation-leftovers L-D5)
- `contact.serializer.ts`, `contact.controller.ts`, `contact.routes.ts`, `contact.constants.ts`
- `seed/` — bulk: contacts of every seeded live account, with notes, a paused and an opted-out one,
  their activity rows and the account's tag counts; then the nested tag events' contribution
- `__tests__/` — unit (validator, serializer, service), the service's and repository's database
  suites, the route integration suite, the channel-neutral import policy (CTC12), and fixtures

## Key invariants

- **One live contact per organization, channel account and provider person id** — the upsert target
  `idx_contacts_organization_account_instagram_user` (CT18; the column keeps its launch name
  `instagram_user_id`). Every list, the bulk action and the tag list name one `channel_account_id`
  (CT2, P65). The account link is the composite `(organization_id, channel_account_id)` →
  `app.channel_accounts (organization_id, id)`, `ON DELETE RESTRICT`.
- **Activity apart (S5):** every inbound event writes the activity row (`greatest` per time); the
  contact row is rewritten only when the username changes — so `updated_at` (route 20's
  `expected_updated_at`) moves on the team's changes and profile data, not on every message. Every
  read of a live contact inner-joins its activity row (`ContactRow` carries both).
- **Only this service writes contacts (CT1)** — the owner's routes and event processing call it;
  every write changes a live contact only and answers `null` for an erased one (CT9). Every unit of
  the run engine locks the contact first (`FOR KEY SHARE`); the owner's change takes `FOR NO KEY
  UPDATE` (waits for an erase and for the run's tag step, never for the engine's `KEY SHARE`); the
  erase `FOR UPDATE`. The run's tag step
  (`addContactTags`) takes `FOR NO KEY UPDATE` before it reads her tags, so an owner or bulk tag change
  made meanwhile commits first and is merged, never overwritten (fix-tag-step-lost-update, B-03).
- **The owner's change (route 20, CT5):** note 1–2,000 (`null` clears; nothing is sent); tags
  removed then added, each 1–50, at most 50 held — `422 contact_tag_limit`; each tag change moves the
  account's tag count (S7) and goes to the tag-event port in the same commit; a pause sets
  `automations_off_at` and the user and runs every `ContactPauseStep` with `contact_excluded` (4.B's
  `cancelContactOpenRuns` now; 6's waiting-message skip at its row); switching it off restarts
  nothing (AC-5.9); `properties` (1–20 by key, `null` clears) go through the property port in the same
  commit — an unknown key `422 contact_property_not_found`, a refused value `422
  contact_property_value_invalid` (feat-audience CT16). `expected_updated_at` older → `409 record_changed`. Her
  opt-out is never a route
  field (AC-5.10): intake sets it through `recordContactOptOut`, which runs the same steps with
  `opted_out`. `opted_out_at` keeps her LATEST stop word (`greatest`), so a keyword comment written
  between two stop words — read again by the past-comments re-check — never restarts her
  (fix-lane-seven-edge-cases review of #15).
- **The bulk action (route 21, CT7):** ids (1–500) or a filter (stored and queued as sent; each
  piece re-reads it strictly and fails the action rather than widen it — feat-audience CB1, CBC3),
  the matches counted up to 100,000
  (`422 contact_bulk_too_many`), then one job through `ContactBulkActionQueue` and `200` with
  `is_queued: true`. The job works 500 contacts a piece, one commit each, each changed as on route 20
  (the tag count, a tag event, the pause steps); a re-run writes nothing twice (R46). Without the port
  (a unit test) the route answers `503 contact_bulk_action_unavailable`. With `RESUME_SWEEPS_ENABLED`
  (fix-dm-engine-hardening R11) the route also writes the action's `app.contact_bulk_actions` row in
  its commit and queues the first piece under the row's token after it (an add error is logged — the
  row is the outbox); each piece locks the row, starts at its committed `cursor` and commits the new
  cursor, `done_count` and `last_piece_at` with its contacts (`done` on the last); job ids follow the
  cursor (`contact-bulk-<token>-<cursor|start>`). The resume duty re-adds a stalled action within
  about 2 minutes; a suspended, archived or erasing organization's action is `failed`. Route 21
  refuses `action: delete` (`400` at `action`).
- **The bulk erase (`POST /contacts/bulk-deletions`, feat-audience RC-6, CB3–CB9, AU-D15, AU-D34):**
  the same selection and machinery as route 21 — ids (1–500) or a filter, at most 100,000 matches,
  the same row (action `delete`), job and resume duty — gated `contact:delete` (Owner, Admin) and
  rate-limited by the expensive budget keyed per organization + actor
  (`EXPENSIVE_ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT`, 5 per 5 minutes, as the export, AU-D36 — an API
  key never shares an IP bucket with another tenant's, audit #14; pinned by
  `contact-routes-rate-limit.policy.unit.test.ts`). The
  request counts the selection and, in the same commit, writes the row — whatever
  `RESUME_SWEEPS_ENABLED` — with its snapshot `selected_contact_ids`: the matched contacts' ids,
  ascending, taken by one `INSERT … ARRAY(SELECT …)` (`bulkSelectionIdArray`). The pieces never read
  the filter again: each takes the snapshot's next 100 ids after the row's cursor
  (`pickSelectedContacts`), locks those still live and of the account `FOR UPDATE`
  (`lockBulkDeletePiece`), erases each through `eraseLockedContact` — the single erase's own body —
  and lowers the tag counts once by the summed held tags (`applyTagCountDeltas`, flag on or off).
  So exactly the contacts matched at the click are erased (one who stops matching meanwhile still
  is, one who starts matching or arrives later never is), one erased meanwhile is skipped, a retried
  or resumed piece erases nobody twice, and the chain ends at the snapshot's end; the statement that
  ends the row `done` or `failed` clears the snapshot. A row without a snapshot (in flight before
  migration `20261209170000`) erases nobody and ends `failed`; a first piece that cannot be queued
  with the flag off ends the row `failed` and answers the add's error (should that `failed` write
  fail too, it is logged `app.contact.bulk_action.enqueue_failed` and the row is left `running`
  with no cursor); the resume duty fails — never starts — a delete that has not started within
  `CONTACT_BULK_DELETE_START_DEADLINE_SECONDS` (15 minutes).
  Answers `{ action: 'delete', matched_count, is_queued: true, id, restore_until }` — the row's
  public id (`cbac_…`) and its `started_at` + `CONTACT_BULK_DELETE_GRACE_SECONDS` (10); one audit
  entry. **The grace window (feat-launch-ui-api-gaps 10-D2, D12):** the first piece is queued 10 s
  delayed, and a piece that runs before `restore_until` (the database clock) erases nobody and goes
  back to the queue. **The restore (`POST /contacts/bulk-deletions/{contact_bulk_deletion_id}/restore`,
  10-D4):** `contact:delete`, `X-Idempotency-Key`, the organization-keyed write limit, body `{}` or
  none; the id must be a `cbac_…` id (`400` at `contact_bulk_deletion_id`). `restoreBulkDeletion`
  locks the row by its public id (the lock its pieces take): none, or not a delete →
  `404 contact_bulk_deletion_not_found`; `cancelled` → the same answer again; `running`, inside the
  window, no cursor and nothing done → `cancelled` with `finished_at`; anything else →
  `409 contact_bulk_deletion_started`. Answers `{ id, status: 'cancelled', matched_count,
  cancelled_at }`; audit `app.contact.bulk_delete_restore` (INFO) once per cancel.
- **The tag list (route 22, S7, P64):** the account is read back inside the organization's scope
  (`404 channel_account_not_found`), then one statement: each tag's `app.contact_tag_counts` row plus
  its pending `app.contact_tag_count_deltas` (summed `change`, same account), a tag with only deltas
  listed and one at 0 or less left out, most first then A→Z, up to the limit
  (fix-instagram-automation-test-run CT3) — no cache, and current at once flag on or off: with
  `BILLING_PERIOD_COUNTERS_ENABLED` a tag commit only appends a delta, and the fold moves deltas into
  the counts in one transaction (`DELETE … RETURNING`), so the one-snapshot read counts each change
  once, before or after the fold (P123).
- **Field rules (CT9):** email the real-world shape (`normalizeContactEmail`): ≤ 254, one `@`, a name part
  of 1–64 with no stray dot, plus addresses accepted (P19), domain labels of 1–63 letters, digits or
  inner hyphens, ending in letters or punycode `xn--…` (fix-lane-seven-edge-cases D8, Round 1 #46);
  `chk_contacts_email` holds the coarser shape (D9); phone an
  optional `+` and 10–15 digits; tags 1–50 characters without a comma, each run of inner whitespace squeezed to one space (`contactTagText`,
  fix-tag-inner-spaces TS1–TS3, bug 56 — on one contact `contactTagKey` reads "Sale  2026" and "Sale 2026" as one tag). A typed tag (route 20's lists, route 21's
  bulk tag, the tag create and rename — one schema, `contactTagNameSchema`) over 50 characters, or of only spaces and
  invisible characters, is refused with `400` "Write a tag name of 1 to 50 characters", never cut
  (fix-lane-three-and-five-edge-cases CT3, CT4); `normalizeContactTag` still cuts the names nobody types now — an
  automation's tag step and the names read back for the tag list. One spacing rule, `contactTagText`
  (fix-lane-nine-edge-cases C4): a comma becomes a space, every run of white space one space, the ends are trimmed —
  in the schema, `normalizeContactTag` and `contactTagKey`, so a look-alike saved before it (`sale  2026`) is the same
  tag as `sale 2026` for a contact's add and remove; the list's tag filter and the `tags` condition keep their values
  as typed (D14) and match each in both spellings — as typed and single-spaced — so a value naming `sale  2026`
  finds the contacts tagged before the rule and the ones tagged since, and `none` keeps both out; saved names are not
  rewritten (D13). A tag route's job (a rename, merge or delete — `isTagRoute` on the job and its stored selection)
  selects its holders as stored (the internal `ContactFilter.tagsAsStored`) and its removal takes off that name only,
  in any case: deleting the look-alike `sale  2026` never strips `sale 2026`, and deleting `sale 2026` leaves
  `sale  2026` on the contacts that hold both. Route 21's add and remove keep the one key.
  **One tag per word whatever its Unicode form** (fix-audience-tags-notes-and-filters TG1, D4, D5, bug 9): the same
  rule first writes the name composed (NFC) — "café" with é as one sign or as e and an accent, ज़ as one sign or two —
  and the 1–50 characters are counted on that name. The key folds the form too, a filter value matches a stored tag in
  its typed, composed, tones apart (as a Windows Vietnamese keyboard types), decomposed and single-sign (Indian letters with a dot
  below) forms, and the catalog's compares
  fold it, so a tag stored earlier in the other form is found and reused, never doubled (`mergeContactTags` keeps the
  account's stored form). No stored name is rewritten: a tag route's job still acts on exactly the stored name, so two
  forms an account already holds as two tags are merged in the tag screen. The contacts `q` is
  checked as typed and kept so in a stored bulk or export filter; `readContactFilter` drops its leading `@`.
- **The erase anonymises in place (CT11):** lock, then `eraseLockedContact` (feat-audience CTC16 —
  the one body the bulk erase shares): every registered `ContactErasureStep` (her tag
  events deleted, 3.B; her run copies, 4.B), then the
  personal columns cleared — now with the note, the opt-out, the pause, the came-in ref and
  `is_followed_by_account` (feat-audience CT12; `chk_contacts_erased` lists it) — the
  activity row deleted and the tag counts lowered; `first_automation_id`, `came_in_via` and
  `channel` stay. A repeat is `404 contact_not_found`; nothing restores it.
- **Team-only (3.5):** reads answer `404 team_organization_required` on a personal organization,
  writes `422`; gates `contact:read` (18, 19, 22), `contact:update` (20, 21 — Owner, Admin, Editor,
  P20) and `contact:delete` (23, the bulk erase and its restore — Owner, Admin).
- **The list** searches username, full name, email and phone in one trigram expression led by the
  account (≥ 3 characters as typed, then one leading `@` dropped with the spaces after it —
  `@ana_shop` and `@ ana_shop` find `ana_shop` (fix-lane-nine-edge-cases C2, the shared
  `dropLeadingAtAndSpaces`) — and ≥ 2 left, so `@ a` is a `400`; every word, any case, a 2 s statement
  timeout — S6), filters by tags
  (with `tags_match`), follower range (`followers_min` / `followers_max`), email, phone, follow
  status, opt-out, pause, how she came in, her first automation, first-seen range, automation
  (`automation_id` — had a run of it), "in a flow" (`is_in_automation` — holds an open run,
  feat-audience CT7), the chat filters (`is_unread`, `assignee`, `is_window_open` —
  feat-audience CT4, CT9) and "you follow them" (`is_followed_by_account`, feat-audience CT11), and
  sorts by last message (default, newest first, on the activity row's index), first seen or
  username (contacts without one last).
- **Tag modes and followers (feat-audience R5, CT5, CT6):** `tags_match` = `all` (the default —
  today's rule, `tags @> …` on the GIN index), `any` or `none` (a row filter within the account)
  is the twin of the `tags` condition's `match`, built by the same tag builder; `tags_match`
  without `tags` is a `400`. `followers_min` / `followers_max` (whole numbers 0–2,147,483,647, both
  inclusive) are the twin of the `followers` condition; an unknown count (`followers_count` null)
  never matches, and a minimum above the maximum is a `400` (`rangeStartBeforeEnd`). Query text
  is digits only (empty text is refused, never read as 0); a bulk `filter` also takes a number, so
  the stored filter re-reads. No new index (CT6). The cursor fingerprint folds all three.
- **Chat filters (feat-audience R3, CT4, CT9, CB2):** `is_unread` and `is_window_open` are the twins
  of the `has_unread` and `window_open` conditions; `assignee` (`me` | `none`) is list and bulk
  filter only, never a condition (AU-D8). Their negatives include "no data": `is_unread=false` and
  `assignee=none` include a contact with no conversation, `is_window_open=false` one who never wrote
  (`NOT coalesce(<open>, false)` over `contactChatWindowOpenSql`). The conversation reads
  (`has_unread`, `assignee`) come from the app-level inbox reader through `ContactInboxConditionPort`
  — `contact/` imports no `instagram-*` folder. `assignee=me` is the caller's active membership,
  resolved by the `callerMembershipResolver` port (the controller passes the caller to
  `listContacts` and `startBulkAction`); an API key or a caller without a membership gets an empty
  page, and a bulk filter's `me` is resolved on every piece for the action's acting user.
- **In a flow (feat-audience R2, CT7, CT8):** an open run is a row in
  `app.automation_run_open_keys` (written and deleted with the run), probed on
  `idx_automation_run_open_keys_contact_started_run` (newest first, so no sort); `is_in_automation` and the `in_automation` condition are
  one builder (`contactHoldsOpenRunSql`), and every Contact (list and detail) carries
  `current_automation` — `{ id, name }` of the automation of her newest open run
  (`automation_run_started_at DESC, automation_run_id DESC`, AU-A4), `null` without one — one
  lateral probe per row read. The detail's `open_run_count` keeps its own count over
  `app.automation_runs`.
- **Engagement counts (feat-audience R6, CT10, AU-D13):** the detail and the PATCH answer — never
  the list — carry `counts { messages_sent, comments, automations_triggered, link_clicks }`, integers, never
  null, read at request time from the stored rows by `readEngagementCounts` (batched over contact
  ids, so the export reuses it): `automations_triggered` = every stored run whatever its status
  (`countAutomationRunsByContact`, on `idx_automation_runs_contact` beside `open_run_count`);
  `messages_sent` = automation, broadcast and team replies that reached `sent`, what the team typed
  in the Instagram app included (AU-A13), never hers — the app-level inbox reader's count through
  the `messagesSentCounter` port; `comments` mirrors her `comment_count`, which stays on the
  Contact (AU-A23). No counter column: the counts shrink as runs (about 3–6 months) and messages
  (12 months) age out — accepted by AU-D13. `link_clicks` is how many of her tracked links she opened.
- **One filter language (feat-audience R1, CT1–CT3, CT13, CT14):** `conditions` (route 18, and
  route 21's `filter.conditions`) is the segment condition tree as URL-encoded JSON text, 2–4,000
  characters, AND-ed with the flat filters; every flat filter is a twin condition of the same
  language, so one builder serves the list, the bulk action and a segment. The contact service
  reaches it only through `ContactAudienceFilterPort` (the app container wires the segment folder's
  `BroadcastSegmentConditionService`): a bad tree answers `400` at `querystring.conditions…` /
  `body.filter.conditions…`, an automation the account does not hold in the tree `400` at the same
  field, a flat `automation_id` / `first_automation_id` it does not hold an empty page. No audience
  exclusions: opted-out and paused contacts are still listed. The cursor fingerprint folds the raw
  `conditions` text, so a cursor never crosses trees; a tree past the 2 s timeout answers `504`.
- **The follow status is Meta's last answer** (fix-instagram-automation-test-run CT1, AR5):
  `is_following_account` + `follow_checked_at` are written through `recordContactProfile` by the
  profile read (when Meta said true / false) and by a run's follow check (`following` /
  `not_following`, the result's time); an answer Meta did not give writes nothing, so a known one is
  never blanked; a never-checked contact matches neither value of the filter.
- **"You follow them" (feat-audience R8, CT11, AU-D23, AU-A24):** `is_followed_by_account` (nullable;
  `null` = never read) is Meta's `is_business_follow_user`, asked in the same profile read as the
  follow status and written only through `recordContactProfile` — a `true` / `false` is saved,
  anything else leaves the stored answer (never blanked); no back-fill, so contacts from before the
  field, and comment-only contacts (Meta shows no profile before a message), stay `null`. The flat
  filter `is_followed_by_account` is the twin of the `followed_by_account` condition; a never-read
  contact matches neither value. Every Contact (list and detail) carries the field. Meta documents
  the field, but no live read has confirmed it yet (AU-D28 — verify before release).
- **Personal data stays out of logs (CT4):** `note` joins `phone`, `full_name`, `username` and
  `profile_picture` in `PERSONAL_DATA_KEY_FRAGMENTS`; audit entries carry field names only.
- **Channel-neutral (CT18, CTC12):** the runtime code of `contact/` imports no `instagram-*`
  sub-domain — pinned by `contact-channel-neutral.policy.unit.test.ts`.
- **RLS:** `app.contacts` the organization policy plus the retention sweep arm in `USING`; the
  activity and tag-count tables the organization arm only.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> live: first event (recordContactInteraction)
    live --> live: events, profile, email, phone, tags, note, pause, opt-out, DM sent
    live --> erased: DELETE /app/contacts/{contact_id} (route 23)
    live --> erased: a bulk erase piece (POST /app/contacts/bulk-deletions)
    erased --> [*]: organization deleted (cascade)
    live --> [*]: organization deleted (cascade)
```

An erased contact never returns to `live`; the same person's next event starts a new `live` row.

## Events

None emitted. Audit entries (CT10), after commit, best-effort: `app.contact.update` (INFO,
`changed_fields`), `app.contact.automations_pause` / `.automations_resume` (WARNING),
`app.contact.bulk_action` (INFO, action and `matched_count`), `app.contact.bulk_delete` (WARNING,
the account, the bulk delete's public id, `matched_count`, `selection` — one per request),
`app.contact.bulk_delete_restore` (INFO, the public id and `matched_count` — once per cancel),
`app.contact.delete` (WARNING).

## Failure modes

- **An erasure or pause step throws** → the whole unit rolls back.
- **A value breaks a check** → the service normalises first; a non-digit provider id is a caller
  bug and throws.
- **A search runs past 2 s** → the statement is cancelled and the request fails (S6).
- **An unknown or another organization's `channel_account_id`** → an empty page on the list; `404
  channel_account_not_found` on the bulk action, the bulk erase and the tag list.

## Policy constants

`CONTACT_TAGS_MAX_COUNT` (50), `CONTACT_TAG_MAX_LENGTH` (50), `CONTACT_NOTE_MAX_CHARACTERS` (2,000),
`CONTACT_EMAIL_MAX_LENGTH` (254), `CONTACT_SEARCH_MIN_LENGTH` (3),
`CONTACT_SEARCH_STATEMENT_TIMEOUT_MS` (2,000), `CONTACT_TAG_CHANGE_MAX_COUNT` (20),
`CONTACT_BULK_ACTION_IDS_MAX_COUNT` (500), `CONTACT_BULK_ACTION_MATCH_MAX_COUNT` (100,000),
`CONTACT_BULK_ACTION_PIECE_SIZE` (500), `CONTACT_BULK_DELETE_GRACE_SECONDS` (10),
`CONTACT_TAG_LIST_MAX_COUNT` (1,000),
`CONTACT_LIST_TAGS_FILTER_MAX_COUNT` (10) in `contact.constants.ts`;
`INTERNATIONAL_PHONE_NUMBER_PATTERN` in `src/shared/constants/record-fields.constants.ts`.
