# System problem scripts (TB-61–TB-65)

These scripts make "system problems" happen to the **TEST copy** of meepzo-be during a bulk run
(API port 3100, worker health port 9190, database `meepzo_ti`, Redis key prefix `magnozy:mockgram:`).

**Rules for every script**

1. Ask the user first. Every script only prints its plan unless you add `--yes-i-asked-the-user`.
2. They never touch the real meepzo-be (port 3000, database `meepzo`). Each one checks the process's
   own ports and Redis key prefix (read with `ps -E`) and stops if it is not the test copy.
3. Nothing here is run by the tests on its own. A person runs them by hand.

| Script | Case | What it does | Risk to the real copy |
|---|---|---|---|
| `tb61-redis-pause.mjs` | TB-61 | A small relay in front of Redis. Only the test copy uses it. `pause` makes Redis "down" (or "frozen") for the test copy for 1–2 minutes. | None, if the real copy is not pointed at the relay. `pause` refuses when any process without the test prefix is connected. |
| `tb62-worker-restart.mjs` | TB-62 | Stops the test worker (port 9190), waits, starts it again. `--hard` = like a crash. | None (checks prefix and port). |
| `tb63-api-restart.mjs` | TB-63 | Stops the test API (port 3100), waits, starts it again. Pair it with DELIVERY's Meta retry (TB-33). | None (checks prefix and port; refuses 3000). |
| `tb64-slow-db.mjs` | TB-64 | Holds a SHARE lock on one table in `meepzo_ti` for a few seconds, then rolls back. meepzo-be's writes wait, so it answers 503 + `Retry-After: 1`. | Only `meepzo_ti`. **Needs your yes: database change** (a lock is not a plain read). |
| `tb65-flags.mjs` | TB-65 | Restarts the test API (3100) and worker (9190) with meepzo-be's 4 DM-engine test flags on (`on`), or back with the flags as before (`off`); `state` shows them (read only). Waits until `3100/readyz` and the worker's health port answer 200. | None (checks prefix and ports; refuses 3000). |

## TB-61: Redis down, for the test copy only

Why not `docker pause` or Redis `CLIENT PAUSE`? The real meepzo-be uses **the same Redis**. Pausing
Redis would stop the real one too. So the test copy talks to Redis through a relay, and we pause the relay.

1. Start the relay (leave it running):
   `node mockgram/tools/system/tb61-redis-pause.mjs relay --yes-i-asked-the-user`
   It reads `REDIS_URL` from `meepzo-be/.env.local` (read only) and prints the relay address.
2. The user restarts the test copy through the relay (we never restart it ourselves):
   `REDIS_URL=redis://…@127.0.0.1:16379 REDIS_BULLMQ_URL=redis://…@127.0.0.1:16379 node mockgram/start-meepzo.js`
   (same login as `.env.local`, only host and port change; meepzo-be lets shell values win over `.env.local`).
3. Start a bulk run. Then pause:
   `node mockgram/tools/system/tb61-redis-pause.mjs pause --sec 90 --yes-i-asked-the-user` (`--mode freeze` to hang instead of drop).
4. `… state` shows if it is paused and who is connected (read only).

Expect: webhooks are still saved (or answered 503 so Meta sends again); the every-minute job picks events up later.
When done, the user can restart the test copy the normal way (without the two variables).

## TB-62 / TB-63: restart the worker or the API

`start-meepzo.js` (which we may not change) stops **both** parts when one of them stops. So these scripts
only restart one part when it was started alone:

```
node mockgram/start-meepzo.js api
node mockgram/start-meepzo.js worker --no-prepare
```

If both run under one `start-meepzo.js`, the script refuses and says so. With `--both-ok` (only when the
user agreed) it restarts both. The new process is started with `--no-prepare`; its output goes to
`tools/system/logs/`.

Options: `--hard` (SIGKILL, like a crash), `--down-sec N` (how long it stays down, default 5).

## TB-64: database busy

`node mockgram/tools/system/tb64-slow-db.mjs --yes-i-asked-the-user --db-yes --sec 20`

It runs in `meepzo_ti` only: `LOCK TABLE app.instagram_webhook_events IN SHARE MODE; SELECT pg_sleep(20); ROLLBACK;`
with `lock_timeout 5s` and a `statement_timeout`, so it can never hang. No row changes, but it blocks writes,
so it counts as a database change: **Needs your yes: database change**. Without `--db-yes` it prints that and stops.

Not offered on purpose: a plain long read (it does not slow meepzo-be), and heavy reads (they slow the whole
Postgres server, the real copy too).

## TB-65: meepzo-be's test flags on, and back

```
node mockgram/tools/system/tb65-flags.mjs state                          (read only)
node mockgram/tools/system/tb65-flags.mjs on  --yes-i-asked-the-user
node mockgram/tools/system/tb65-flags.mjs off --yes-i-asked-the-user
```

`on` restarts the test copy's API and worker (as they run now: one `start-meepzo.js` for both, or `api` and
`worker` apart) with `SCALED_SWEEPS_ENABLED`, `FAIR_SENDING_ENABLED`, `RESUME_SWEEPS_ENABLED` and
`META_CALLBACK_VERIFY_ENABLED` = `true` (meepzo-be `src/shared/config/env-schema.ts:372-403`). They go in as
process environment values: `start-meepzo.js` passes its environment on, and meepzo-be's `load-env-files.ts`
loads `.env.local` as the primary file without override when `NODE_ENV` is unset, so the shell value wins
(`.env.local` does not set these keys). The flags it ran with before are saved in `logs/tb65-before.json`;
`off` restarts it with those again (no file = the 4 keys unset, default false), and also starts it again when
an `on` left it down. Both wait until `3100/readyz` and the worker's health port answer 200, and check with
`ps -E` that both parts run with the wanted flags. The new processes are started with `--no-prepare`; their
output goes to `logs/`.
