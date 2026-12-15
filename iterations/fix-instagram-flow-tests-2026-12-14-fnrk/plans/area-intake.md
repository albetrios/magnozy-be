# Area intake — fixes for the Instagram flow tests (2026-12-14)

Branch `fix/instagram-flow-tests-intake`. Rule from the brief: where the test list
(`test-instagram/SINGLE-TEST-CASES.md`) and magnozy-be disagree, magnozy-be changes. Each change below
is a design decision.

---

## Bug 1 — S-INTAKE-26 [LIST-INTAKE26-EMAIL-ONLY-NOTICE]: the "missed comments found" notice is email only

### 1 Problem (proof)

- List step 3: `GET /api/v1/notify/notifications` (owner) lists one `automation.stopped` notice with
  `data.problem = 'missed_comments_found'` and `count: 2`.
- Run of 14 Dec (lane 8): the notice was made once, but only as an email — `auth.mail_outbox` id 822,
  key `notification:automation.stopped:owner-problem:cha_…:missed_comments_found:83206:…`.
  `notify.notifications` had 0 rows, so the API list was empty.
- Cause: `src/shared/constants/notification.constants.ts` — kind `automation_problem` (holds
  `automation.stopped`) had `offeredChannels: ['EMAIL']`, `defaults.IN_APP: false` (decision NT1 /
  L-D24 made all eight kinds email only). The dispatch (`createAndDispatchNotification`) writes no inbox
  row for a channel the kind does not offer. The notice's own doc comment
  (`instagram-missed-comment-check.processor.ts` › `tellMissedCommentsFound`) already said "email and
  in-app on by default".

### 2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Kind `automation_problem` offers email + in-app, both on by default | One switch in the settings grid, as before NT1; all owner problems (stop, reconnect, health, missed comments) show in the inbox; the person can turn in-app off | Every type of the kind now writes inbox rows (not only the missed-comments notice) |
| B. A per-emitter "force in-app" flag for this one notice | Smallest blast radius | Goes around the person's choice and the kind model; a second rule to keep in mind |
| C. A new notification type for the notice | Its own switch | The list names `automation.stopped`; a new type breaks the list and the frontend |

### 3 Pick + why

**A.** It matches the list (S-INTAKE-26 step 3, and S-OFF-19 step 4 which reads
`notify.notifications` for `automation.stopped` rows), matches the processor's doc comment, and keeps the
person's choice working. The 6-hour dedupe is unchanged: the key
`owner-problem:<cha_…>:missed_comments_found:<6-hour slot>` now hits the in-app row check
(`existsOrganizationNotificationWithDedupeKey`) first, and still the outbox key for a person who turned
in-app off. Design decision: this reopens NT1 / L-D24 for the one kind `automation_problem`.

### 4 Before / after

| | Before | After |
| --- | --- | --- |
| `automation_problem` offered channels | `EMAIL` | `EMAIL`, `IN_APP` |
| Default in-app | off | on |
| Missed-comments notice | one outbox email per person | one inbox row per person (`data.channels: ['in_app','email']`, `problem`, `count`); the notification worker sends the email |
| `GET /notify/notifications` | empty | lists the notice |
| Settings screen (`GET /users/me/notification-preferences`) | `automation_problem.IN_APP` `is_offered: false` | `is_offered: true`, `is_enabled: true` (default) |
| `PUT` `automation_problem` IN_APP on | 422 `notification_channel_not_offered` | accepted |
| Same 6-hour slot again | no second email | no second notice |

### 5 Built + tests

- `notification.constants.ts`: `EMAIL_AND_IN_APP_CHANNELS`; `automation_problem` defaults
  `{ EMAIL: true, IN_APP: true, WEB_PUSH: false }`.
- Docs moved with it: notification overview, notification service comments, user-notification-preferences
  overview / types / service, route 135 description (`user.routes.ts`), `docs/reference/api/response-codes.md`.
- Test helper `src/tests/helpers/notification-email.helper.ts`: `readNotificationEmails` now counts an
  email "sent or due" (outbox row, or inbox row whose `data.channels` holds `email`), each key once.
- Tests (bug test first, red before the change — 12 failed): `notification-kind-channels.unit`,
  `notification-dispatch.service.unit`; then `notification-check-before-send.integration` (email-only proofs
  moved to `broadcast.done`; new: automation_problem inbox row, in-app off keeps email only, org email mute
  keeps the inbox row), `notification-notices.integration` (new: the missed-comments notice — one row each
  for Owner and Editor with count 2, same key again → deduplicated), `instagram-reconnect-notice.integration`
  (now: an inbox row each, no email at once, one dispatch job each), preference serializer / integration tests.

---

## Bug 2 — S-TRIG-42 [BE-STORY-BETWEEN-NEVER-STORED]: "Stories between" can never start a run

### 1 Problem (proof)

- List: story S1 has a row in `app.instagram_media` (published inside the dates) → a reply to S1 starts a
  `story_reply` run; S2 has no row → no run.
- Run of 14 Dec: NOT POSSIBLE — nothing in magnozy-be ever writes a story row. The writers of
  `app.instagram_media` were the commented post (intake), "next post" linking and the insight snapshot.
  Route 14 (`GET …/stories`, `InstagramMediaService.listStories`) read Meta and stored nothing (AC-4.3).
- Cause: `instagram-webhook-intake.processor.ts` › `readStoredMediaPublishedAt` reads only stored rows
  ("never Meta", T-D33), so a `between` story reply always gets `null` → no date range holds it.

### 2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. The story picker (route 14) stores each story it reads from Meta | Small; no Meta call on the hot path (T-D33 kept); the team picks stories in that picker when making the automation, so their stories get stored; list part 2 (not stored → no run) still holds | A story never listed in the picker still never matches; a GET now writes |
| B. On a story reply to a story not stored, read the story from Meta once and store it | Every story matches | Breaks list part 2; a Meta read on the intake hot path (against T-D33); the fake Graph does not answer a single-story GET |
| C. A periodic story sync job | Stories stored without the picker | New job, sweep and schedule; racy for a test; much bigger |

### 3 Pick + why

**A.** Smallest correct change that makes both list parts true. Design decision: AC-4.3 ("pickers store
nothing") changes for the story picker only. The store runs on a cache miss, after the Meta call (no
database context held across it), in one unit of work, fail-open (logged
`app.instagram_media.stories_store_failed`, the page still answers). A stored story never counts as a
"post": `findNewestInstagramMediaId` (the `newest` post message) now skips `story` rows.

### 4 Before / after

| | Before | After |
| --- | --- | --- |
| `GET …/stories` (cache miss) | Meta read, nothing stored | Meta read, each story upserted (`media_product_type: 'story'`, `published_at` = Meta `timestamp`) |
| `GET …/stories` (cache hit) | nothing | nothing (the miss stored it) |
| Reply to a listed story inside `between` | no run | `story_reply` run |
| Reply to a story never listed | no run | no run |
| `newest` post message | newest stored row | newest stored row that is not a story |

### 5 Built + tests

- `instagram-media.service.ts`: `listStories` → private `storeListedStories`.
- `instagram-media.repository.ts`: `findNewestInstagramMediaId` skips stories.
- Docs: media overview, schema comment, service TSDoc, route 14 description, types, webhook overview.
- Tests: `instagram-media.integration` route 14 now expects the stored story row (bug test) and a cache hit
  making no second Meta call; `instagram-media.repository.db.unit` (newest post skips a newer story; the
  story row's publish time reads back); `instagram-media.service.unit` (a failed store still
  answers the page, logged `stories_store_failed`). Red: with the store call removed that unit test
  fails (1 failed | 33 passed); green: 34 passed.
- Harness note (not magnozy-be): S-TRIG-42's case must call `GET …/stories` (owner token) after the fake
  publishes S1 and before S2 exists — use a `limit` no earlier call used (the 60 s picker cache keys on it),
  or wait 60 s.

---

## Bug 3 — S-CONT-22 [LIST-CONT22-NO-TICKET-REFUSED]: no `ticket_refused` with sending off

### 1 Problem (proof)

- List: worker started with `SENDING_ENABLED=false`; step 3 expects the `contact-profile-<con_…>` task at
  priority 10, moved back to delayed about every 60 s, log `app.instagram_send.ticket_refused`, no profile GET.
- magnozy-be: `worker-registration.registry.ts` gave `instagram-tasks` `isEnabled: () => env.SENDING_ENABLED`,
  so with sending off the task worker is not registered — the task just sits; no refusal, no log line.

### 2 Options

| Option | Good | Bad |
| --- | --- | --- |
| A. Register `instagram-tasks` with sending off too; its sending gate refuses each Meta-calling ticket | One line; the existing gate (`mayTakeTickets` → `checkSending` → `sending_disabled`) does the rest; still no Meta call | The worker moves waiting tasks every 60 s while sending is off (small Redis churn) |
| B. Also register the send workers | Same visible gate everywhere | Not needed by the list; more churn |
| C. Change only the list | No code change | Brief says: change magnozy-be |

### 3 Pick + why

**A.** Smallest change that makes the list true; send workers stay gated. Design decision: `SENDING_ENABLED`
off no longer means "task worker not registered" — it means "task worker refuses Meta-calling tasks".

### 4 Before / after

| | Before | After |
| --- | --- | --- |
| `instagram-tasks` worker with sending off | not registered | registered |
| A `contact-profile` task with sending off | waits, nothing logged | refused, back in 60 s, no try used, `app.instagram_send.ticket_refused` |
| Meta calls with sending off | none | none |
| Send slow / fast workers with sending off | not registered | not registered |

### 5 Built + tests

- `worker-registration.registry.ts` (tasks `isEnabled` removed, comment), `instagram-tasks.worker.ts` TSDoc,
  `env-schema.ts` (+ regenerated `docs/reference/env-catalog.md`), sending + account overviews,
  `docs/deployment/runbooks/resource-limits.md`, four sweeps' comments.
- Tests: `worker-registration.registry.unit` (bug test: tasks no longer gated); `instagram-tasks.processor.unit`
  (new: with `SENDING_ENABLED` off the real `SendingStateService` refuses a `contact-profile` task — back in
  60 s, logged `ticket_refused`, never run).

---

## S-RUN-03 [LIST-RUN03-API-ALONE] — no magnozy-be change

magnozy-be already does what the list says: `AutomationRunService.expireRun`
(`automation-run.service.ts` ~1287-1334) leaves a run when `hasWaitingContactEventBefore`
(`instagram-webhook-event.repository.ts:638-664`) finds her `messages` event still `received` / `queued`
with `occurred_at` at or before the deadline. The case fails only because of how it is run: her waiting run
must be made with the worker running, then the API-alone restart, her tap, wait past the deadline, then the
worker start (`start-magnozy.js worker --no-prepare`). That is test orchestration (the orchestrator's restart
block), not code.

## BE-RESOURCE-BUSY-409 — no change

`error-handler.middleware.ts` maps `40P01` / `40001` to 409 `errors:resourceBusy` on purpose, and
`docs/reference/api/response-codes.md` documents it as a retryable answer ("retrying succeeds"). The only
in-request retry in the docs is the webhook store (POLICIES). No list test expects a server-side retry, and
all 42 fails were in overlapping harness batches; the harness retries 409 busy now. So the docs make the
client retry the design; no server retry added.

## Restart-block tests — can magnozy-be do them today?

Read only; no code changed for them. All look possible:

| Test | Verdict | Where |
| --- | --- | --- |
| S-INTAKE-01 | OK | `accountSkipReason` intake processor ~436; `findWebhookProcessingAccount` returns a revoked account |
| S-INTAKE-02 | OK | 25 per job, yielded / drained, `intake_job_completed` ~2603 |
| S-INTAKE-03 | OK | claim `ORDER BY created_at, id` (event repository ~529-536) |
| S-INTAKE-04 | OK, needs `FAIR_SENDING_ENABLED` | conversation head (service ~118, repository ~117-140, ~506-507) |
| S-INTAKE-07 | OK | raise bands (queue ~342-367), `comment_intake_raised` (~407-410), priority 10 follow-ups (~2343-2362) |
| S-INTAKE-11 | OK | flood by `created_at` (processor ~569-580) |
| S-INTAKE-27 | OK, needs `SCALED_SWEEPS_ENABLED` + `SENDING_ENABLED=true` | job id `missed-comments-round-…` only when posts were read < 60 min ago, else `full_pass` |
| S-CONT-04 | OK | `contact_profile_read_skipped` (profile-read processor ~144); with this branch the task worker also runs with sending off and refuses until the restart |
| S-OFF-07 | OK | mention processed (~2023); DM / comment `skipped automation_disabled` (~2281-2287) |
| S-RUN-02 | OK, needs `SCALED_SWEEPS_ENABLED` | hourly duty returns 0/0 (~164-166); `repair-run-wait-expiry` |

---

## Checks run (all uncommitted — the orchestrator brings the diff over; commits wait for the user)

| Check | Result |
| --- | --- |
| Unit run (14 files: notification kinds / dispatch, preferences, registry, tasks processor, media service + repository, worker budgets) | 159 passed |
| Integration + e2e run (9 files) | 102 passed, 13 failed — all load: 11 `cleanupDatabase` lock timeouts after the e2e file overran, 2 e2e timing checks |
| Rerun of the 3 files that failed (one worker each) | 38 passed, 1 failed — preferences 15/15, sending notices 2/2; e2e `instagram-comment-to-dm` failed a different timing check (`not_before - created_at` 3690 ms, limit 3000) |
| Why the e2e timing failure is not ours | a different check fails each run under the 4-lane load; its driver drains queues itself (never the worker registry), and it touches no notice or story code |
| `pnpm typecheck`, `biome check` (33 files), `pnpm tsdoc:check` (0/0), markdownlint | pass |
| Pre-commit guard on the S-CONT-22 files (24 steps, before the no-commit order) | pass; that commit was then undone (`git reset --soft`), nothing is committed |

