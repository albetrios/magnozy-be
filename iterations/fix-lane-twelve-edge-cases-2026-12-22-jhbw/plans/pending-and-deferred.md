# Pending and deferred — fix-lane-twelve-edge-cases

Started at planning; written during the build and completed at the Close, before the freeze (be-kickoff-iteration › Parallel lanes rule 14).

## Deferred work

None planned: every ROUTE row R1–R4 is in scope; R5 (acceptance) is the Close's `plans/acceptance.md`.

## Observations for a later iteration (not fixed here)

- **Taking a reaction back (`unreact`) ([D10](decisions.md)).** The intake skips it, so after C2 a heart she
  took back still shows on her message (her newest stored reaction). Storing the take-back (and reading it as
  "no reaction") belongs to a later inbox iteration.
- **A lost file-copy enqueue of an Instagram-app message ([D19](decisions.md)).** The inbox upkeep's late-copy
  sweep re-adds only her messages (its partial index is `sender_type = 'contact'`), so an app photo whose
  enqueue failed stays on Meta's link while it lives. Widening the sweep needs a new partial index on the split
  message table.
- **No backfill of a reaction's preview ([D17](decisions.md)).** A conversation whose newest message is a
  reaction taken in before the deploy keeps `last_message.preview: null` until its next message.
- ~~**A retried reply's late echo (routes-final § 1.10).**~~ **In scope and fixed at the R1 review**
  ([D26](decisions.md), [D27](decisions.md)): a retry that fails `no_answer` keeps the retry time, so its late echo
  confirms it; one that reaches nothing keeps a maybe-delivered first try's reason at its first time.
- **Both sends of a confirmed resend delivered.** When the first send and a `confirm_resend` retry both reached
  her, the first echo confirms the reply and the second — another Meta id, the same text — is stored as an
  Instagram-app message (the matcher takes one echo per reply). Telling it from a message the owner typed in the
  app needs more than the text; left for a later inbox iteration.
- ~~**A `worker_lost` captioned file reply confirmed by its file's echo ([D28](decisions.md)).**~~ **Fixed at the
  pre-merge review** ([D35](decisions.md)): the caption's echo now clears the `text_not_sent` its file's echo saved.

- **A reaction made before a send proof later than the echo hold ([D31](decisions.md)).** The reaction read
  reaches back `INSTAGRAM_ECHO_HOLD_MINUTES` before the page's oldest message; a send proven later than that
  after Meta delivered it (its echo's webhook processed more than 15 minutes late) can still miss a reaction
  made in between.

- **One copy per story reply ([D33](decisions.md)).** Each story reply copies the story it answers into its own
  upload, so N replies to one story are N downloads and N objects on `instagram-tasks`. Deduplicating per channel
  account and `reply_to.story.id` (one copy, every reply pointing at it) is a follow-up.
- **The owner's reply to her story from the Instagram app (out of scope, [D20](decisions.md)).** The echo reader
  (`readInstagramWebhookEchoMessage`, R3) reads the echo's text and files but not `reply_to.story`, so an
  Instagram-app reply to her story is stored without the story; D20 covers her story replies only.
- **An echo without text confirms a failed file reply of any kind ([D38](decisions.md)).** `matchTeamReplyEcho`
  takes a file echo (no text) as the echo of any maybe-delivered file reply in the 2-minute window, as D13 says — so a
  photo the owner sends from the Instagram app inside that window could confirm a failed PDF reply. Since R3 the echo
  carries its kind; requiring the candidate's kind to equal the echo's is a one-line tightening with its own test.
- **The test harness's rate limit yields to a machine's env file ([D39](decisions.md)).** `src/tests/setup.ts` sets
  `RATE_LIMIT_MAX ??= '1000'`, so a local env file scaffolded from `.env.example` (100) makes the auth-enforcement security
  test answer `429`. Hard-set it, as `ALLOWED_ORIGINS` is, in a tooling PR (it reaches every test).
- **A flaky tenancy race test ([D40](decisions.md)).** `membership-ownership-transfer.integration.test.ts` › "two transfers
  sent at once leave exactly one Owner" failed once in the Close gate and passed 3 of 3 alone.
- **Two dev-only advisories ([D41](decisions.md)).** parse5 (via `@scalar/cli`) and es-toolkit (via `@commitlint/cli`), high,
  in the non-blocking full-tree report; overrides on the same major (or confined to the parent) clear them.

## Deploy steps

- **Apply `20261222104605_app_instagram_conversation_messages_contact_reactions.sql` off-peak ([D32](decisions.md)).**
  A partitioned index cannot be built `CONCURRENTLY`: the build holds writes to `app.instagram_conversation_messages`
  (team replies and retries fail fast with `409 resource_busy`, the intake's message writes retry — the webhook
  receiver keeps saving events to its own table) while it
  reads each month part once. Check for long transactions first, as `docs/reference/data/migrations.md` says.
- **Release-time check of that build ([D36](decisions.md)).** It is the first non-concurrent index build on the live
  message table: a SHARE lock on every month part. Writes do not simply wait — an HTTP write gives up after
  `DATABASE_LOCK_TIMEOUT_MS` (3 s), so every team reply and retry answers `409 resource_busy` while the build runs past
  3 s, and each webhook intake attempt holds a worker slot until its lock wait ends, then retries; the runner's
  5-minute `statement_timeout` fails the deploy past it ([D37](decisions.md)). Before the production release, measure
  `app.instagram_conversation_messages` (rows and size per part); if the build would take more than about 2 seconds,
  replace the file with `CREATE INDEX ON ONLY` + per-part
  `CREATE INDEX CONCURRENTLY` + `ATTACH PARTITION` in a non-transactional migration
  (`docs/reference/data/migrations.md` › Non-transactional migrations); apply off-peak.

## Website side (magnozy-fe's iteration of the same name)

#2, #3, #5, #7, #8, #10 and the website part of #4 (hide the reaction rows, show her emoji on the message,
"Reacted ❤️ to a message" in the list) are built by magnozy-fe's iteration
`fix-lane-twelve-edge-cases-2026-12-22-jhbw` against the contract in `plans/routes-final.md` (C1–C4); its own
plan says which of C1, C3 and C4 the website's existing drawing already covers.
