# Mockgram test kit (branch `mockgram-test-kit`)

This branch holds **only test tools**. It has no app code.
It is never merged into `main`.

**Mockgram** is our fake Instagram (Meta). With it, Magnozy can be tested with no real Instagram account.

## It starts by itself

| Where | What you do | What happens |
| --- | --- | --- |
| Cloud session | Open a session on branch `mockgram-test-kit`. | The kit starts by itself in the background. |
| Mac, with Claude | Clone the branch, then open Claude in that folder. | The kit starts by itself in the background. |
| Mac, without Claude | Double-click **`Start Kit.command`**. | A Terminal window starts the kit, then opens the website. |

All three run the same thing: `bash setup/start.sh`. It does these steps alone:

1. Downloads the **newest `main`** of magnozy-be and magnozy-fe (into `qa-apps/`, next to the kit).
2. Installs their packages.
3. Starts Docker: the kit's own Postgres + Redis.
4. Writes safe settings (no real keys) for the kit's copies only.
5. Starts Mockgram, the fake file store, the magnozy-be test copy (server + worker) and the website.
6. Checks that every part answers.
7. Connects the Mockgram account and makes the base automations.

Then it prints **READY**. The first start takes about 5–10 minutes. The next ones are much faster.

- See how it goes: `bash setup/start.sh status`, or the log `.run/logs/start.log`.
- When it already runs, opening Claude again starts nothing new.
- **After a break in a cloud session, check it again.** The cloud machine can restart when the session is
  idle, and then the kit is off. Run `bash setup/start.sh` again (under a minute). Your data is kept.
- Turn the auto-start off: set `KIT_AUTOSTART=0` before you open Claude. Then start it yourself.

A plain `git clone` never starts anything by itself (git does not allow that, for safety).
The start comes from Claude opening the folder (`.claude/settings.json` → `setup/auto-start.mjs`).

## What is inside

| File or folder | What it is |
| --- | --- |
| `setup/` | `start.sh` (the one start script), `auto-start.mjs` (starts it when Claude opens the folder), safe settings for magnozy-be, Postgres + Redis for Docker. |
| `mockgram/` | **Mockgram**, our fake Instagram. Also the fake file store, the test copy starter and its pages. |
| `mockgram/test-cases/` | The 218 Instagram test cases (`INSTAGRAM-TESTS.md`) and their index: categories, what to run after a change, quick set, run order. |
| `.claude/settings.json` | Tells Claude to start the kit when it opens this folder. |
| `Start Kit.command` / `Stop Kit.command` | Mac only: double-click to start or stop. |
| `START-HERE.md` | Short map: what is where, ports, names. |

No real keys are in this branch. Mockgram makes its own random test values on first start.

## One setup for Mac and cloud

`setup/start.sh` sees by itself where it runs:

| | Mac | Cloud session |
| --- | --- | --- |
| Docker | Uses Docker Desktop or OrbStack. Opens it when it is closed. | Starts Docker by itself. |
| Node | Needs Node 24.15+ already. It never installs anything on your Mac. | Adds Node 24 by itself when the machine has an older one. |
| Ports | Picks free ports by itself (see below). | Picks free ports by itself (see below). |
| App code | Downloaded into `qa-apps/`. | Downloaded into `qa-apps/`. |

### Ports (picked by itself)

The script starts from the normal ports. When something else already uses a port (for example your own
test copy, or your normal Postgres on a Mac), that port moves up by 20 (4010 → 4030 → 4050 …).
So it never touches what already runs on the machine.

| Part | Normal port |
| --- | --- |
| Mockgram | 4010 |
| Fake files (S3 stand-in) | 4011 |
| magnozy-be test copy: server | 3100 |
| magnozy-be test copy: worker health | 9190 |
| Website (magnozy-fe) | 5174 |
| Postgres / Redis (Docker) | 5432 / 6379 |

- The chosen ports are printed at start and saved in `setup/kit.env`. The next start uses them again.
- `status` and `stop` read them from there, so you never type ports.
- `bash setup/start.sh ports` shows the ports it would use now, and changes nothing.
- To pick a port yourself, set it in front of the command, for example `API_PORT=3300 bash setup/start.sh`.

## Run it on a Mac

You need: git, Node 24.15 or newer, pnpm, and Docker Desktop or OrbStack.

1. Get the branch into a NEW folder:

   ```bash
   git clone --branch mockgram-test-kit --single-branch https://github.com/albetrios/magnozy-be.git mockgram-test-kit
   ```

2. Start it, one of these ways:
   - Open Claude in the `mockgram-test-kit` folder. It starts by itself.
   - Or double-click `Start Kit.command` in Finder.
   - Or in Terminal: `cd mockgram-test-kit && bash setup/start.sh`

3. Wait for **READY**. Check any time:

   ```bash
   bash setup/start.sh status
   ```

4. Run a test: open `mockgram/test-cases/INSTAGRAM-TESTS.md`, pick a test (for example S-HOOK-10) and do its steps one by one.
   Load the ports first: `source setup/kit.env`. Which tests to run after an update: `mockgram/test-cases/INSTAGRAM-TESTS-INDEX.md`.

5. Stop it when you are done (your data stays for next time): double-click `Stop Kit.command`, or:

   ```bash
   bash setup/start.sh stop
   ```

   To also delete the kit's Docker boxes and data: `bash setup/start.sh stop --wipe`.

## Run it in a Claude Code cloud session

1. Start a cloud session on the repo **albetrios/magnozy-be**, branch **mockgram-test-kit**.
   Open only this branch: the kit gets the app code by itself.
2. The kit starts by itself. Ask Claude: "Tell me when the kit is READY."
3. Then ask for the tests you want, for example: "test S-HOOK-10". Claude does the steps from `mockgram/test-cases/INSTAGRAM-TESTS.md`.

Good to know for the cloud:

- The cloud machine needs these in its network list: GitHub, the npm registry, Docker Hub, and `nodejs.org`.
- If the cloud Docker can not make its normal network, the script uses the host network by itself.
  Then Postgres and Redis stay on 5432 and 6379.
- To test another branch of the app (for example a fix branch), stop the kit, then start it with
  `BE_BRANCH=<name>` or `FE_BRANCH=<name>` in front of `bash setup/start.sh`.

## Where things go

The script puts the app code in a folder called `qa-apps`, **next to** the kit folder:

```text
<parent folder>/
├─ mockgram-test-kit/  this branch (in a cloud session this folder is called magnozy-be: same files)
└─ qa-apps/
   ├─ magnozy-be/      newest main (its .env.local is made from setup/be.env.example)
   └─ magnozy-fe/      newest main
```

- The script only writes in `qa-apps`. It will not touch a folder it did not make.
- `qa-apps` is updated to the newest code on each start. Do not edit code there.
- Logs are in `.run/logs/` inside the kit folder. Test results are in `mockgram/reports/`.
- None of these are saved in git.

## Safe settings

`setup/be.env.example` turns on `TEST_MODE` (the sign-in code comes back, so you can sign in as
`demo@example.com`). Sentry is off. No real email is sent:

- The Resend key is a **fake** one (`not-a-real-key-the-kit-sends-no-email`). magnozy-be only
  allows sign-in when some email key is set.
- `MAIL_RESERVED_DOMAIN_SKIP_ENABLED` is on, so mail to `@example.com` addresses is never sent.

There are no Stripe, PostHog or Google keys. The admin is `ops@example.com`.
Local Postgres runs without SSL (`DATABASE_SSL_ENABLED=false`), like magnozy-be's own local setup.

The script makes new random login keys for each new copy. They are never saved in git.
It also turns on the app's database logins (`magnozy_be_app` and the others) **only in the kit's
own Postgres box** (`setup/db-logins.mjs`). So the test copy connects like the real app does, with
the database's row-security rules on.
