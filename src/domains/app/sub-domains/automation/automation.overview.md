`src/domains/app/sub-domains/automation/`

# Automation

Parent: [App](../../app.overview.md)

## Purpose

What an organization builds to answer people on its channel accounts, shared by every channel
(feat-instagram-dm-sending routes-final § 4, ROUTE row R13, P48): one automation of one channel
account — how it starts (one of 16 ways — `mention` with its `mention_sources` since feat-instagram-engage, "also start from", where it listens, keywords, the link code,
starter questions, the ad, the trigger tag), its public reply and "Reply like a person" pacing, and
one `steps` object for what it sends (hello, follow, email, phone, 1–10 messages of 7 kinds, tags)
(`app.automations`). `draft` → `live` ⇄ `paused`, by actions only. The team lists one account's
automations, saves drafts, reads, saves content, deletes, goes live, pauses, duplicates and tests an
automation — would it start for this text or stored comment, step by step (routes 27–35, `/api/v1/app/automations`; its failed messages' summary and retry, routes
36–37 `…/{automation_id}/failed-messages/summary` · `/retry`, over the channel's sending port — R19). All-time counts live in 16 slot rows
(`app.automation_counts` — runs, taps, typed answers, and since feat-launch-ui-api-gaps D11 the
followers gained and the DMs sent, which the list rows show as `followers_count` /
`messages_count`; its `summary` says whether it asks for a follow, `has_follow_step`, so 0 followers and no follow step are told apart, and the list's `meta.totals` count the live automations and, in `answering_count`, the ones that answer now (not stopped, by the system or by their health, and inside their dates) — fix-lane-thirteen-edge-cases LT1, LT2; each list row also names the post or reel it listens to, `target_instagram_media_id`, so the list can show that post's picture — fix-design-ditto BR1 — and which posts it answers, `target_scope` with `target_starts_at` / `target_ends_at`, so the list can say "your next post" or a date range — fix-partly-fixed-bugs AL1) and the reply pacing in `app.automation_reply_states`. The suggestions
(`GET …/automations/suggestions?channel_account_id=`, feat-launch-ui-api-gaps D25, 12-D5) name the
ways to start the account has no live automation of, `reason: "unused"`. Event processing
(sub-domain 5) links waiting "next post" automations to a new post through this service, and every
15 minutes the linking sweep (WC-43, R41) reads each such account's posts since go-live and links
the first (no end date — P12); a worker removes for good the automations deleted long ago that nothing points at. The
runs, their history, the per-comment logs and the run engine are the nested
[`automation-run/`](automation-run/automation-run.overview.md) (§ 4.B — rebuilt at ROUTE row R14). Its
past-comments reads (routes 38–39, `app.automation_backfills`) are the nested
[`automation-backfill/`](automation-backfill/automation-backfill.overview.md) (§ 4.C — ROUTE row R15;
the read job at R41); the automation object shows the open one as `open_backfill`. Every outcome by reason per day
(`app.automation_outcome_day_counts`) and the contact / comment lookups are the sibling
[`automation-outcome/`](../automation-outcome/automation-outcome.overview.md) (feat-automation-health § 1 — ROUTE row R1).

## Layout

- `automation.schema.ts` — the table: the composite key to the channel account, the every-save and
  the go-live (`status = 'draft' OR (…)`) checks, the indexes of 4.A.3, the RLS policy
- `automation-steps.dto.ts` — the one zod schema of `steps` (types and kinds at every save)
- `automation.repository.ts` — one account's list (status and kind filters, name search, three keyset
  sorts), the reads and the locked read, insert, update, the action write, soft delete, the go-live's
  account-wide reads (catch-all, starter questions, ref code, shared keywords), the keyword test's
  candidates, the linking `UPDATE`, the contacts filter's lookup and the purge
- `automation-count.{schema,repository,service}.ts` — the 16 count slots: the `+1` (the run engine
  writes it in the event's commit; `followers_gained` on the follow check's not following →
  following flip; `messages_sent` through `countMessageSent` on the conversation's sent-DM save
  handle, the container's late-bound count port — feat-launch-ui-api-gaps 12-D2, 12-D3) and the sums
  the list (`readListCounts` — the counts and the two list-only totals) and the read show
- `automation-reply-state.{schema,repository,service}.ts` — the "Reply like a person" pacing the
  channel's reply lane reads and writes
- `automation.service.ts` — routes 27–34 and the suggestions (`listSuggestions`), the go-live list
  (every check at once), the warnings, `linkNextPostAutomations` and `findAutomationIdForFilter`
  (CT5); the duplicate names its copy with the app's shared `buildCopyName` (11.A-C2)
- `automation-test.{service,util}.ts` — route 35, "would this automation start?" (AU17; extended by
  feat-never-silent AT1–AT5, N-D19): the keyword answer through the engine's own matcher, then the
  steps `live` → `matched` → `allowed` → `started` (the post, the comment gate, her once rule read
  without a lock), each `passed`, `stopped` or `not_checked`; the stored comment and her limits
  come through the container's ports (AUC13); nothing written
- `automation.validator.ts` — the parsers, the merges, `listAutomationContentProblems` (go-live
  checks 1 and 6–17, pure, each with its step path), the feature-check parts, the uploads, ref codes
- `automation.types.ts` — the objects, the later rows' ports (`AutomationStarterQuestionSyncQueue`,
  `AutomationMessageFilePort`) and `AutomationOpenRunCancelStep`
- `automation.dto.ts`, `automation.serializer.ts`, `automation.controller.ts`,
  `automation.routes.ts`, `automation.constants.ts`
- `automation-health.util.ts` — the health every route serves (fix-lane-fifteen-edge-cases #25): an automatic stop
  (`stopped_reason`) reads as `stopped` with its own reason at once, else what the health check wrote; the
  repository's `servedAutomationHealthStatusSql` is the same rule for the filter, the totals and the live count
- `workers/` — the deleted-automation purge (`automation-tombstone-retention`, hourly at :47 within
  the clean-up time budget — WC-47, P92; the unused file links go a day earlier with the app-table
  clean-up); the "next post" linking sweep (`automation-next-post-linking.*`, job
  `sweep-next-post-linking` on the intake queue every 15 minutes, R41 — scan across organizations,
  then one channel task per account through the channel's enqueue: Instagram's `next-post-linking`)
- `automation-run/` — the nested run sub-domain: runs, run events and comment logs split by month,
  the open-run keys and the run engine over `steps` (R14), which saves its steps through
  `ChannelSendingPort` and reads automations through this folder's repository
- `automation-backfill/` — the nested past-comments sub-domain: routes 38–39 and the open read the
  automation object shows (`openBackfills` port)
- `seed/` — bulk: one automation of each of the 16 ways per seeded account, drafts, a paused one,
  counts; then the runs and the past-comments reads

## Key invariants

- **Shared by every channel (P48, AU34):** keyed by `channel_account_id` with `channel` copied from
  the account; the folder root imports no `instagram-*` folder (`automation-channel-neutral` policy
  test) — accounts and the one feature check come through the channel account (1B), a channel's
  sending through `app.channel-ports.ts`.
- **Two levels (AU9):** a draft saves anything of the right shape; a live or paused row must pass the
  go-live CHECKs; a save of one also passes the content checks (`400`, one item per problem with its
  `body.steps…` path) and may not turn a PRO part on (`403 plan_lacks_feature`). A save of a `live`
  one also passes go-live's account checks for what it changes (fix B-01) — one live catch-all when
  the way to start moves into one, the starter total and repeats when the questions change, the one
  feature check on the parts it adds — as `409 automation_not_ready` with `errors[]`; a paused one's
  resume is go-live, which runs them all.
- **Go-live answers every problem at once (AUQ1):** `409 automation_not_ready` with `errors[]`
  (`field`, `reason`, `message`) — the account, the content, the one feature check
  (`channel_lacks_feature`, `permission_not_granted`, `plan_lacks_feature`, `feature_not_offered`),
  the starter-question total (≤ 4 per account, counted under the account row's `FOR UPDATE`), the free
  ref code, one live catch-all, usable files. Warnings never refuse. The plan-ended `403` is route
  32's preHandler only (P10). A `plan_lacks_feature` problem's `message` names the feature as the
  builder shows it — `errors:automationProblems.plan_lacks_feature` nests
  `errors:channelFeatureNames.<feature>` ("Ask for their email needs a higher plan."), every channel
  feature named in every server locale (fix-lane-eleven-edge-cases #39); the other three still quote
  the part.
- **A live save re-syncs the starter questions (B-04):** a `live` save whose stored or new way to
  start is `starter_question` and whose way to start or questions changed
  (`isStarterQuestionSyncNeeded`) enqueues the sync after commit — a move away drops the questions
  from Instagram, a move back shows them again. One that lands on `starter_question` first passes
  go-live's starter-question total and no-repeat checks with its other account checks
  (`409 automation_not_ready`, fix B-01 — one code for every live-save account check, decision D-1),
  under the organization's `AUTOMATION_NEXT_POST` lock, which go-live takes too, so the two take
  turns and the account never passes four.
- **Lock order (4.A.10):** go-live and a save take the organization's `AUTOMATION_NEXT_POST` advisory
  lock, then lock the account, then the automation (fix B-01, B-04 — a save, a go-live and a link
  take turns); actions and the delete lock the automation `FOR UPDATE` after that advisory lock; the
  run engine holds it `FOR KEY SHARE` (D47).
- **Counts survive the runs (AU19):** 16 slot rows per automation, `+1` with an upsert; no run key.
  `followers_gained` and `messages_sent` (feat-launch-ui-api-gaps D11) have no by-version map and
  only grow: a follower counts once per run whose check flipped after the ask (no backfill), a DM
  once per Meta id of an automation's own DM (never a public reply, a follow check or a broadcast's
  DM); `messages_sent` was filled once from the conversation messages still kept (a year) by
  migration `20261213101301`.
- **Suggestions (feat-launch-ui-api-gaps D25):** "unused" = no `live`, not deleted automation of that
  trigger type on the account (paused, draft and "also start from" do not count); the order is
  `AUTOMATION_TRIGGER_TYPES`; an unknown, another organization's or a revoked account answers
  `404 channel_account_not_found`.
- **Newest wins (change-automation-lifecycle AL5):** every go-live, a resume included, sets
  `published_at = now()`; when two live automations match one event, the run engine, the keyword
  test and the clash warning pick the latest `published_at`, then the newest id. The Automation
  object shows `published_at` read-only (`null` = never live).
- **The clash warning (AL6):** a live save or go-live warns `keyword_shared` about other live
  automations of the same way to start only — a shared keyword, or, for a comment kind, story reply or
  shared post, an empty keyword list on either side ("any"); each warning names the one that answers
  (the newest go-live), at most 10. As the engine ranks the target first (AUTO-3, #45 —
  `isTargetSpecificAutomation`), one set on a post, story, ad or Live and a broad one warn
  `keywordSharedOnTarget` (the targeted one answers there first, the broad one everywhere else),
  and two set on different exact targets (`automationExactTargetOf` — one post, story, ad or locked
  Live each) never meet, so never warn.
- **Match modes (feat-automation-triggers AT4, T-D28, T-D31):** `keyword_match` is `contains`
  (substring), `exact` (the whole text, case, outer spacing, punctuation and emoji ignored — a
  keyword of emoji alone such as 🔥 matches a text that is exactly it, and one of punctuation alone
  such as `!!!` is compared as typed, fix-lane-three-and-five-edge-cases AU2, D28), `similar` (contains plus one wrong letter on words of 5+
  letters — the pre-A2 rule; existing rows with keywords were backfilled to it) or `any`. Every mode
  reads the keyword and the text lowercased, in Unicode NFC and without the emoji variation selector
  U+FE0F, so an accent typed as one character or as a letter plus its mark matches either way (AU3),
  and ❤ and ❤️ are one keyword in every mode (D28, D35). No keywords on a comment, story-reply or
  shared-post way reads as `any` everywhere (save, read, matcher, go-live), whatever is stored.
  Keyword-matched beats `any` after the target and own-way ranks (T-D9); the clash warning also names
  `keywordSharedWithAny`.
- **The active window (AT5, T-D16, T-D30):** `active_starts_at` / `active_ends_at`, half-open
  (start inclusive, end exclusive), compared with the event's time in `listRunCandidates`; it never
  changes the status — the read shows `window_state` (`upcoming` · `active` · `ended`). Go-live and every
  live save check `window_order`, `window_too_short` (< 1 hour) and `window_ended`, for `between` too.
  Every create and save, draft included, first refuses an end not after its start — `400` naming
  `active_ends_at` and/or `target_ends_at` (`window_order`, AUTO-11, #53,
  `assertAutomationDatesInOrder`) — the two database date rules, checked before the write.
- **A target id its scope does not use is forgotten (fix-automation-delivery-and-builder #17, C1):**
  `effectiveAutomationTargetIds` keeps the post id for `specific` (not on a story reply) and
  `from_post`, the story id for a `specific` story reply, and the post or Live a `next` / `next_live`
  one is linked to; any other id is stored empty on create, save, duplicate and go-live, so a draft
  stored earlier with one goes live. Until then it reads as `null`, matches nothing and never keeps a
  "next post" from linking. Dates are not touched: only an end not after its start refuses a save.
- **"From this post on" (AT7, T-D18, T-D19):** a save stores the picked stored post's `published_at` in
  `target_starts_at`; a post not stored cannot go live (`target_post_not_found`).
- **A specific post (fix-lane-two D16):** a `specific` post or reel target must be one of the
  account's stored posts, read through the same stored-post port — and one a comment automation
  can still target: a post Instagram reported gone (`unavailable_at`) or a stored story with that
  id does not count (#51, `isAvailablePostOnly`; `from_post`'s time reads any stored post).
  Go-live and a live save that changes the post answer `409 automation_not_ready` with
  `target_post_not_found`; a draft or paused save keeps any id. A story reply's story is not
  checked (a story is not kept as a post).
- **Any ad, boosted posts, story reposts (AT8, AT10, T-D10, T-D20):** `ad_id: null` = any ad (a specific
  ad ranks first); an ad comment carrying `original_media_id` also matches the automations of that post;
  a DM sharing a story (`story` / `ig_story`) stays a `message` event but goes to the newest live `any`
  story-repost automation first.
- **The draft test (AT11):** `POST /automations/keyword-test` runs a draft's trigger fields through
  the same matcher — `live`, `allowed`, `started` are `not_checked` (`draft_not_saved`); the saved test
  stops a live automation outside its window at `live` (`outside_window`).
- **A "next post" never expires (P12):** it waits from its first go-live (`target_starts_at`) and links
  the first post published after it; a save may not change a linked one's target.
- **The delete (AU16, P11):** an optional reason; the open runs are cancelled in the same commit; the
  contacts it collected stay; the purge sets the two contact keys null.
- **The pause (route 33):** `keep` holds its waiting messages in every lane (the fast lane too) until
  go-live; `cancel` stamps `cancelled_before_at` and, in the same commit, ends its open runs through the
  delete's open-run cancel steps with the reason `cancelled_by_owner` (fix-instagram-flow-tests S-OFF-16),
  so a start after go-live is not blocked by an old open key. A pause that changes nothing runs no step.
- **A live or paused save that removes something (route 30):** a step turned off or fewer list messages
  cancel the waiting messages of just those, and the runs held at them end `cancelled_by_owner` in the
  save's commit (`cancelRemovedSteps`, wired to the run engine — fix-automation-delivery-and-builder #21);
  everyone who waits for something kept goes on.
  Which message went is read from the two lists (`automationMessagePlaces`), so removing one before
  others keeps the later ones on their way (fix-lane-thirteen-edge-cases #2, D21–D23). An edited message is told
  from a removed one by how alike the texts, files, links and kind are, so a typo fixed in the same save is no
  removal; in doubt the later message is the one kept — also when the edit put a removed message's words or link
  into the next one — so nobody ends with nothing while a message she did not get is left (`nextMessageNumber`).
- **The restore (change-automation-lifecycle AL3):** a deleted automation comes back until the purge — a
  draft stays a draft, anything else comes back `paused` (never `live`; go-live reruns every check); a
  link name taken meanwhile gets a free one and the warning `ref_code_changed`; the runs the delete
  cancelled stay cancelled; it clears the 10-second lock so "undo, then go live" works at once.
- **The 10-second lock (AL4):** a real status change stamps `state_changed_at` on the database clock;
  go-live and live → paused inside 10 s answer `409 automation_recently_changed` with
  `retry_after_seconds` and `Retry-After` — two tabs or a double tap never flip it twice.
- **Reply like a person (AL7, AL10):** with at least 3 public reply lines at go-live, it skips 20 % of
  public replies at random (`AUTOMATION_PUBLIC_REPLY_CHANCE_PERCENT` = 80) and paces the rest — one box
  of 3600 ÷ `public_reply_hour_limit` (10, 20, 30, 60, 100; empty = 60) per automation, `0` = "no cap"
  (no box, only the account's 20-second gap, and no random skip: every comment gets its reply —
  fix-instagram-flow-tests S-SEND-19, S-SEND-31).
- **Tags (AL8):** every save cleans `steps.tags.list` by the contact tag-name rule (`contactTagText` —
  composed Unicode form: fix-audience-tags-notes-and-filters TG1, bug 9; a comma read as a space, every run of white space one space, the ends trimmed:
  fix-lane-nine-edge-cases C4), a case-only repeat dropped (the first spelling kept) — and writes
  `steps.tags.when` (`sent`, the only value); an automation saved before is answered `sent`
  (`automation-tags.util.ts`). `trigger_tag` is spaced the same way on save, and a tag event starts a
  tag trigger by `contactTagKey` (spacing, case and Unicode form aside), so a trigger saved before
  C4 or TG1 still fires.
- **The duplicate (AU15, AL9):** an optional `public_reply_texts` replaces the copied lines.
- **Message versions (feat-automation-messages AM4, M-D6, M-D18):** a list message holds either its
  own body or `versions` (1–3 bodies of its kind, never both — `versions_and_body`, `count`); every
  version passes the message checks at `steps.messages.<n>.versions.<v>`, and its files are listed per
  version. `automation-message-version.util.ts` is the one reader of a body. A second version needs
  the plan's `message_versions` (PRO); the run draws one per message at its start.
- **"No reply" (AM5, M-D9):** `condition` is `always` (absent) or `no_reply`; the first message may not
  be `no_reply` (`no_reply_first`). A `no_reply` message she answered first is skipped `replied` and
  the run moves on.
- **Hello wait (AM6, M-D10):** `steps.hello.wait` is `now` (absent), `human` (a random 30–90 s) or
  `slow` (5 min), added to the hello's `not_before`.
- **Which starts say hello (bug 35):** only `comment`, `live_comment`, `ad_comment`, `mention` and
  `dm_keyword` (`AUTOMATION_HELLO_TRIGGER_TYPES`, the website's `HELLO_TRIGGERS`) — the starts whose
  builder shows the step. On any other start a hello switched on is hidden from the owner, so
  `withoutHiddenAutomationHello` reads and stores it off (its versions kept) on create, save, go-live
  and duplicate: it is never sent, checked, counted as PRO or shown in the list summary. Rows saved
  before 22 Dec 2026 were switched off by `20261223044748_app_automations_hidden_hello_off.sql`.
- **Live scopes (AM9, M-D13, M-D24):** a `live_comment` automation's `target_scope` is `any_live`
  (the default — a stored `any` reads as `any_live`, `effectiveAutomationTargetScope`) or `next_live`
  (waits for the account's next Live and locks to it, the `next` post lock). Its first DM may not
  wait (`live_wait_not_allowed`, M-D12); `live_comment` is off `APP_UNTESTED_META_TRIGGER_TYPES`.
- **Card pictures (M-D11):** a card with a picture adds the feature part `card_images`, which answers
  `feature_not_offered` until Meta's test passes.
- **Text that shows nothing, card buttons (fix-lane-three-and-five-edge-cases AU5, #39, #52):** every
  go-live empty check reads a text of only spaces or invisible characters (a zero-width space and the
  like — Lane 1's `isBlankText`) as empty, so a public reply line (`public_reply_texts.<n>`) or a tag
  (`steps.tags.list.<n>`) so written answers `text_invalid`. A card button with a name and no link
  answers `link_invalid` on the card's `url`, as a link button without one does — Instagram shows a
  card button only with its link.

## Lifecycle

```mermaid
stateDiagram-v2
  [*] --> draft: route 28 (or 34 — a duplicate)
  draft --> live: route 32, every check passes
  live --> paused: route 33 (keep or cancel)
  paused --> live: route 32, every check again
  draft --> [*]: route 31
  live --> [*]: route 31
  paused --> [*]: route 31
```

## Events

None on the event bus. The audit entries are the controller's, after commit: `app.automation.create`,
`.update`, `.delete`, `.go_live`, `.pause` (`mode`), `.duplicate`. A starter-question automation's
go-live, pause, delete, question change or live move to or from `starter_question` enqueues the
account's starter-question sync after commit
once ROUTE row R40 wires it.

## Failure modes

- The `400`s of a draft's shape and a live save's content; `400 trigger_type` for a change across
  groups; `403 plan_lacks_feature`, `403 organization_read_only` (route 32); `404
  automation_not_found`, `404 team_organization_required`; `409 automation_not_ready` (go-live, and a
  live save that breaks an account check),
  `automation_ref_code_exists`, `instagram_not_connected`, `next_post_already_linked`,
  `record_changed`, `transition_not_allowed`, `automation_recently_changed` (go-live and pause within
  10 s of the last status change — `retry_after_seconds` + `Retry-After`, AL4); `422` on a personal organization's writes and a missing
  `X-Idempotency-Key` (routes 28, 34).
- Two saves of one `ref_code` at the same moment both pass the lookup; the loser's write meets the
  account's link-name unique index and answers `409 automation_ref_code_exists` with
  `errors:automationRefCodeTaken` (no holder name — its transaction is aborted), never a 500 —
  create, edit and duplicate (fix-automation-ref-code-race).
- A cancel step that throws rolls the delete back — and a pause with `cancel`.

## Policy constants

`automation.constants.ts` — the 16 ways with their groups, the scopes and "also start from" each
allows, statuses, the limits of 4.A.3 (`AUTOMATION_*_MAX_*`, full names — P6), `AUTOMATION_COUNT_SLOTS`
(16), `AUTOMATION_VERSIONED_COUNTERS` / `AUTOMATION_TOTAL_COUNTERS` (the by-version and the
total-only counters), `AUTOMATION_SUGGESTION_REASONS` (`unused`),
`AUTOMATION_LAST_TRIGGERED_UPDATE_SECONDS` (60), the sorts; the shared matcher's
`AUTOMATION_KEYWORD_CLOSE_MATCH_MIN_LETTERS` (5) in `automation-run/automation-run-matching.util.ts`;
`RESOURCE_QUOTA_LOCK_NAMESPACE.AUTOMATION_NEXT_POST`; change-automation-lifecycle's
`AUTOMATION_STATE_CHANGE_COOLDOWN_SECONDS` (10), `AUTOMATION_KEYWORD_SHARED_WARNINGS_MAX_COUNT` (10),
`AUTOMATION_PUBLIC_REPLY_HOUR_LIMIT_NO_CAP` (0) and `AUTOMATION_TAGS_WHEN_VALUES` / `_DEFAULT` (`sent`).
