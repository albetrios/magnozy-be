---
name: be-mockgram
description: Starts Mockgram (the fake Instagram in mockgram/) and runs its Instagram test cases with a report, only when the user asks; also keeps the fake and the test cases in step when Instagram / Meta code changes.
trigger: mockgram/**
triggerNote: Fake Instagram + Instagram test cases (on demand only)
indexNote: Mockgram fake Instagram — start, run Instagram test cases, report; sync on Instagram changes
---

# Mockgram (magnozy-be)

Mockgram is a fake Instagram (Meta) in `mockgram/`. It plays webhooks, the Graph API and the business login, so
the Instagram side of magnozy-be can be tested without a real account. It tests the code of this checkout.

**On demand only.** Start it or run its tests only when the user asks ("start mockgram", "test mockgram",
"run S-HOOK-10", "run the quick set"). It is outside `pnpm test`, the commit / push checks, CI and the Docker image.

## Start / stop

```bash
pnpm mockgram:start          # add --web for the website too; prints READY with the ports
pnpm mockgram:status
pnpm mockgram:stop           # add --wipe to delete Mockgram's Docker data
```

Works the same on a Mac, in a cloud session, on a Linux PC and in WSL. Busy ports move up by 20 by themselves.
Ports and places: `mockgram/setup/kit.env` (`source` it before running a Mockgram tool by hand).

## Copy database only

The test copy uses only `mockgram/.run/app.env` (made from `.env.example` + safe test values) and the copy database
`magnozy_ti` in Mockgram's own box `mockgram-postgres` (Redis: `mockgram-redis`). `.env.local` is hidden from every
test-copy process (`mockgram/hide-env-local.cjs`): never read, never written. `lib/env.js` (`copyOnlyProblems`) refuses to start the copy if any database or Redis
address points anywhere else; `lib/shared.js` (`testDbContainer`) refuses magnozy-be's own box. Never weaken these.

## Run test cases

1. Ask which tests when it is not clear: one id, a category, the quick set (72) or all (218). Lists:
   `mockgram/test-cases/INSTAGRAM-TESTS-INDEX.md`.
2. `pnpm mockgram:start` (skip when `pnpm mockgram:status` shows it runs).
3. Record the run: `node mockgram/tools/record-result.mjs start "<title>"`.
4. For each test in `mockgram/test-cases/INSTAGRAM-TESTS.md`:
   - `record-result.mjs begin <ID>`, do its steps one by one (`/test/...` calls on Mockgram, app API calls),
   - `record-result.mjs done <ID> pass|fail|not_possible|not_run --checks '<JSON>'` with one row per check
     (`check`, `happened`, `ok`).
   - Tests marked **ask first** (time jump, row change, restart mode) need the user's yes before they run.
5. `record-result.mjs end`, then `node mockgram/report/build.mjs` and `node mockgram/report/verify.mjs`.
6. Publish `mockgram/report/out/index.html` as a **private** artifact (the old test-run report format) and give
   the user the link plus a short pass / fail summary. Details: `mockgram/report/README.md`.

## Keep it in step (when Instagram code changes)

Change Mockgram only when what magnozy-be **sends to**, **receives from** or **reads from** Instagram changed.

| magnozy-be code | Mockgram part |
| --- | --- |
| `channel-connection/channel-connection-meta/` (login, Graph client, token, webhook subscribe) | `lib/` login + Graph routes (L1, B1–B6, B13), `redirect.cjs` |
| `instagram-webhook/` | webhook senders A1–A4 (`lib/`), signature, event shapes |
| `instagram-sending/` | message / private reply / comment reply answers (B-codes), error switches |
| `instagram-account/`, `instagram-analytics/` | profile, media, comments, insights answers |
| `instagram-conversation/` | DM, seen, reactions, files (`/cdn/...`) |

Then update the matching test cases in `INSTAGRAM-TESTS.md` (the "what changed → which tests" map in the index).
Run `node --check` on changed Mockgram files. Do **not** start Mockgram to check it unless the user asks.

## Checklist

- [ ] Only Instagram-facing changes touched Mockgram
- [ ] Test cases updated for the changed behaviour (ids kept; new ids for new cases)
- [ ] No real keys, emails (only `@example.com`), Instagram ids or personal paths added
- [ ] Mockgram was not started and no test was run unless the user asked
