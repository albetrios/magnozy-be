# Brief for every agent that writes flow-list cases (14 Dec 2026)

You write automated test cases for a Mockgram (fake Instagram) harness that tests meepzo-be. TI = `mockgram`.

## Read first
- `TI/CASE-API.md` (whole file), `TI/CHEATSHEET.md` ("More test controls (added 14 Dec)": error switches incl. `custom`, raw webhooks, act types, move-time, contact), `TI/README.md`.
- The shared helpers `TI/lib/cases/_flow.js` and its guide `TI/lib/cases/_flow.md` (if `_flow.md` is not there yet, read `_flow.js` and `TI/lib/cases/s-hook.js` / `s-event.js` as examples). Another agent owns `_flow.js` and may still improve it: DO NOT edit `_flow.js`. If you need more helpers, put them in your own `TI/lib/cases/_<yourgroups>.js` file.
- Also useful: `TI/lib/cases/_helpers.js`, `TI/lib/meepzo.js`; old case code for tricks only: `~/.Trash/meepzo-old-tests-2026-12-14/old-cases/lib-cases/*.js`.
- The list: `TI/SINGLE-TEST-CASES.md` — "Before you start" (lines 16–56) and your groups' sections (`### <GROUP>` headings). Each test has What / Setup / Steps / Expect / Why / Code.
- meepzo-be source, READ ONLY: `qa-apps/magnozy-be/src` (exact API payloads, error reasons, tables and columns for `t.sql`). The list's **Code** lines point to the right files.

## Case format (S- ids)
`{ id: 'S-PDM-06', list: 'single', group: 'PDM', title: <exact list title>, lane, exclusive?, needs?, dependsOn?, relatedTo?, restartMode?, timeoutMs?, run(t) }`. `manual` is optional for S- ids. One file per group: `TI/lib/cases/s-<group lower>.js` (e.g. `s-pdm.js`), default export = array, one case per test, all ids of the group.

- `t.settings({ start, ticks: [[label, 0|1]], note })` in every case that uses an automation: the settings the case REALLY used (start = what starts it, e.g. "DM with a keyword · Keyword: price"; ticks = the steps on/off, e.g. Public reply, Opening DM, Ask to follow, Ask email, Ask phone, Last message, Reply like a person, Tags; note = what is special). The run page shows it as one line of check marks.
- `dependsOn: [...]`: hard prerequisites only, and ONLY ids from HOOK/EVENT (already run) or from your OWN groups (you control their order). The runner marks the case NOT RUN ("Blocked: needs X to pass first") when one of them has not passed. Run prerequisites before their dependents.
- `relatedTo: [...]`: logical links to tests in other agents' groups (e.g. a PCMT path → the TRIG test that proves that trigger starts a run). Not enforced; used for the bug analysis.
- `restartMode`: the case needs the test copy restarted in a mode; it stays NOT RUN until the orchestrator's restart block. NEVER restart anything yourself. Modes: `api-alone`, `worker-sending-off`, `scaled-sweeps`, `fair-sending`, `fair-sending-closed-graph` (Graph calls to a closed port + fair sending), `send-fence`, `link-redirect-base`, `no-verify-token`, `no-app-secret`. Write those cases assuming the mode is active; make sure they load.
- `needs: ['move_time']`: the case calls the fake's `POST /test/meepzo/move-time` or `/test/meepzo/contact` (they write to meepzo_ti). These run later in the time-jump block; first trial is done by the orchestrator. You may run ONE of your move_time cases with `--yes move_time` to prove your code, not more.
- `needs: ['db_row_change']`: only the 5 approved row-change tests (S-HOOK-29, S-INTAKE-04, S-INTAKE-05, S-INTAKE-06, S-STEP-15). Save the old value first, ALWAYS put it back (finally/cleanup), assert the database is `meepzo_ti` before writing. No other database writes anywhere (t.sql is read-only).

## Running
- `node TI/tools/run-cases.mjs <ids…>` (or `--group PDM`). It waits if another agent's run is going, then prints `id result · reason`. Send several ids per run (up to ~12) so the 6 lanes work side by side. Reports: `TI/reports/cases/<id>/latest.json`.
- Every run counts in the official run (the artifact shows the latest result). So: write the code first, check it loads (`curl -s localhost:4010/test/cases` → `errors` must have nothing from your file), then run. NEVER rerun a case that passed. Rerun a failed case only after you fixed a bug in YOUR test code.
- Never weaken a check to make it pass. If meepzo-be does not do what Expect says, the case FAILS with a clear `got`; that is a real finding, keep it.

## Environment (running; never stop/restart any of it)
- Fake :4010, test copy of meepzo-be :3100 (worker :9190), database `meepzo_ti`. 6 fake accounts = 6 lanes: @fake.test.shop, @lane2.shop … @lane6.shop. Each has 3 live base automations "TI comment guide" (comment "guide" on the GUIDE post), "TI DM price" (DM "price"), "TI story sale" (story reply "sale"): do not change them, and pick keywords that do not collide with guide/price/sale.
- Demo team on Studio (all paid steps on). meepzo-be has no account or message limits.
- NEVER touch the real meepzo-be (:3000, database `meepzo`), never edit `meepzo-be/`, never commit or push, never edit harness files outside your own new files (if a tiny harness fix is truly needed, describe it in your report instead).

## Isolation
Cases run side by side on 6 lanes. Automations you make: unique names/keywords with the case id, removed or turned off at the end (cleanup always runs), so they never catch another case's events. Fake error switches: set them for your lane's account only and turn them off at the end. If meepzo-be's effect can reach other accounts or the whole app/org (app-wide or org-wide stops, team settings, shared rows), use `lane: 'alone'` or an `exclusive` key.

## Final report (your last message, plain text)
1. Table: every case id → latest result → one-line reason (or "not run: restartMode X / needs move_time / blocked by …").
2. For each FAIL: test-code problem you could not fix / fake limitation / real meepzo-be difference (meepzo-be file:line and the exact difference vs Expect, and what fix would be needed).
3. dependsOn and relatedTo you set.
4. Anything the orchestrator must know (helpers you added, harness fixes needed).

## Added 14 Dec 17:25 — usage readings must never leak
- meepzo-be keeps the last Meta usage reading (app.channel_connection_usages) until a Graph answer WITH a usage header replaces it. Fake usage mode 'off' sends no header, so it never clears.
- Any case that makes the fake report usage ≥ 80 % MUST, in its clean-up: wait until that row's wait_until has passed, then set the fake usage to {mode:'fixed', percent:1, regain_min:0}, make one Graph call on that account (e.g. a 'price' DM from a new fake user), wait until the stored percent is < 80, then set usage {mode:'off', regain_min:0}. tools/clear-usage.mjs shows the exact steps.
- Never write that table by hand.

## Added 14 Dec 18:35 — 12 lanes, batches JOIN
- 12 fake accounts are connected now: fake.test.shop, lane2.shop … lane12.shop. Never assume 6.
- tools/run-cases.mjs now JOINS a running batch (free lanes take your cases at once) instead of waiting for it to end. It prints only YOUR cases and ends when all of them have a result (`END total N · pass … · no result seen for: …`).
- A helper started before 18:35 has the old code (it waits for the batch to end and never joins). Relaunch it.
- 'alone' cases still run only when every lane is idle.
