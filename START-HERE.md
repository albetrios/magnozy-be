# Mockgram test kit — start here

This branch (`mockgram-test-kit`) holds the test tools only. The app code comes from GitHub `main`.
It starts by itself when Claude opens this folder (Mac or cloud session). On a Mac you can also
double-click `Start Kit.command`. By hand: `bash setup/start.sh`.
More: see `README-QA-LAB.md`.

## What is where

```text
mockgram-test-kit/           this branch
├─ README-QA-LAB.md          how to run it (Mac and cloud)
├─ .claude/settings.json     starts the kit when Claude opens this folder
├─ Start Kit.command         Mac: double-click to start
├─ Stop Kit.command          Mac: double-click to stop
├─ setup/                    start.sh (one setup for Mac + cloud), auto-start.mjs, be.env.example (safe settings), docker-compose.yml
└─ mockgram/                 Mockgram (our fake Instagram), fake files, test copy starter, pages
   └─ test-cases/            the 218 Instagram test cases + their index
qa-apps/                     made by setup/start.sh, next to the kit
├─ magnozy-be/               backend  (github.com/albetrios/magnozy-be, newest main)
└─ magnozy-fe/               frontend (github.com/albetrios/magnozy-fe, newest main)
```

## Ports and names (normal ones)

| | Test copy |
| --- | --- |
| API | 3100 |
| Worker health | 9190 |
| Website | 5174 |
| Database | `magnozy_ti` |
| Redis prefix | `magnozy:mockgram:` |
| Mockgram / fake files | 4010 / 4011 |
| Docker boxes | `magnozy-kit-postgres`, `magnozy-kit-redis` |

When a port is already used on the machine, `setup/start.sh` picks a free one by itself (+20) and
saves it in `setup/kit.env`.

## Start order (what setup/start.sh does for you)

1. App code: newest `main` of magnozy-be and magnozy-fe into `qa-apps/`, then `pnpm install`.
2. Postgres + Redis in Docker (`setup/docker-compose.yml`).
3. Fake files: `node mockgram/tools/s3-local.mjs`.
4. Mockgram: `node mockgram/server.js`.
5. Test copy of magnozy-be (server + worker): `node mockgram/start-meepzo.js`.
6. Website: `pnpm dev --port <WEB_PORT> --strictPort` in `qa-apps/magnozy-fe`, with `DEV_API_URL=http://localhost:<API_PORT>`.
7. Mockgram setup: `node mockgram/setup.js` (connects the Mockgram account, makes the base automations).
8. READY. Tests: `mockgram/test-cases/INSTAGRAM-TESTS.md` (do a test's steps one by one).

Before running kit tools by hand, load the kit settings: `source setup/kit.env`.
Where it stands: `bash setup/start.sh status`. Log of the last start: `.run/logs/start.log`.

## Good to know

- Some Mockgram files still have the old app name inside (`start-meepzo.js`, `lib/meepzo.js`, `MEEPZO_DIR`,
  `TEST_MEEPZO_PORT`, report labels like "Meepzo answered 200"). Meepzo is the old name of Magnozy.
  They still work.
- `MEEPZO_DIR` says which magnozy-be copy the test copy runs. `setup/kit.env` sets it to `qa-apps/magnozy-be`.
- Mockgram's database tools use `docker exec` on the Postgres box. `MEEPZO_PG_CONTAINER` and
  `MEEPZO_REDIS_CONTAINER` (set in `setup/kit.env` and `mockgram/.env`) name the kit's own boxes.
- Every login in tests uses `@example.com` addresses. No real email is sent.
