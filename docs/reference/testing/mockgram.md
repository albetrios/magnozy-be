# Mockgram (fake Instagram tests)

Mockgram is a fake Instagram (Meta) in [`mockgram/`](../../../mockgram/README.md). It sends signed webhooks, answers
the Graph API calls and plays the business login, so the Instagram side of magnozy-be can be tested without a real
Instagram account. It tests the code of the checkout it sits in.

**On demand only.** It never runs by itself: not in `pnpm test`, the commit / push checks, CI or the Docker image.

## Commands

| Command | What it does |
| --- | --- |
| `pnpm mockgram:start` | Starts Mockgram and a test copy of magnozy-be (server + worker); `--web` adds the website |
| `pnpm mockgram:status` | What runs, on which ports |
| `pnpm mockgram:stop` | Stops what the start started; `--wipe` also deletes Mockgram's Docker data |

Same command on a Mac, in a cloud session, on a Linux PC and in WSL. Needs Git, Docker, Node 24.15+ and pnpm.

## Copy database only

| | Your own magnozy-be | The test copy |
| --- | --- | --- |
| Settings | `.env.local` | `mockgram/.run/app.env` (from `.env.example` + safe test values) |
| Database | `magnozy` in `magnozy-be-postgres` | copy `magnozy_ti` in `mockgram-postgres` (port 5433) |
| Redis | `magnozy-be-redis` | `mockgram-redis` (port 6380) |
| Ports | API 3000, worker 9090 | API 3100, worker 9190, Mockgram 4010, files 4011 |
| Email, Sentry, Stripe | real keys | off |

`.env.local` is hidden from every test-copy process (`mockgram/hide-env-local.cjs`), and the test copy refuses to
start if any database or Redis address points anywhere else (`mockgram/lib/env.js`).

## Test cases and report

- Test cases: [`mockgram/test-cases/INSTAGRAM-TESTS.md`](../../../mockgram/test-cases/INSTAGRAM-TESTS.md) (218, in 5 categories).
- Index, "what changed → which tests to run", quick set, run order: [`INSTAGRAM-TESTS-INDEX.md`](../../../mockgram/test-cases/INSTAGRAM-TESTS-INDEX.md).
- Report (record each test, build one page): [`mockgram/report/README.md`](../../../mockgram/report/README.md).

## Keeping it in step

Agent rule [`be-mockgram-sync`](../../../agent-os/rules/be-mockgram-sync.mdc) and skill
[`be-mockgram`](../../../agent-os/skills/be-mockgram/SKILL.md): when Instagram / Meta code changes, update Mockgram
and its test cases only if what magnozy-be sends to, receives from or reads from Instagram changed.
