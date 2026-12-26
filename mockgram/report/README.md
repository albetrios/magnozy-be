# Mockgram test report

This folder makes the report page of a Mockgram test run.
It looks like the old test page: "This run" box on top, tests on the left, details in the middle, flow on the right.

- The tests come from `mockgram/test-cases/INSTAGRAM-TESTS.md` (218 tests).
- The results come from a run folder: `mockgram/report/runs/<run-id>/`.
- The flow comes from Mockgram's call log (`GET /test/calls`). Only GET is used.

## 1. Record the results (4 commands)

Run these from the repo folder while you do the tests by hand.

1. Start a run. It prints the run id (like `2026-12-26-1430`).

   ```bash
   node mockgram/tools/record-result.mjs start "Test run 26 Dec"
   ```

2. Before each test: begin it. Add `--account <username>` when the test uses another fake account.

   ```bash
   node mockgram/tools/record-result.mjs begin S-HOOK-01
   ```

3. After each test: save the result (`pass`, `fail`, `not_possible` or `not_run`) and the checks.

   ```bash
   node mockgram/tools/record-result.mjs done S-HOOK-01 pass \
     --checks '[{"check":"Status 200, text/plain","happened":"200, text/plain","ok":true}]'
   ```

   - Long checks: put the same JSON in a file and use `--checks-file <path>`.
   - `--note "<text>"` adds a short note under the result.
   - `pass` is refused when a check has `"ok": false`.

4. At the end: close the run.

   ```bash
   node mockgram/tools/record-result.mjs end
   ```

Good to know:

- Every command takes `--run <run-id>`. Without it, the run in `runs/current` is used.
- Optional: `step <TEST-ID> "<text>"` adds a "test step" box to the flow (for example an app call you made).
- Mockgram's address: `MOCKGRAM_URL`, else `FAKE_URL` / `FAKE_PORT`, `mockgram/.env`, `mockgram/setup/kit.env`, else `http://localhost:4010`.

## 2. Build the page

```bash
node mockgram/report/build.mjs
```

It writes one file: `mockgram/report/out/index.html`. Data, script and styles are inside it. Nothing loads from outside.
Use `--run <run-id>` for another run. All 218 tests are listed; tests without a result show "not run yet".

## 3. Check the page

```bash
node mockgram/report/verify.mjs
```

It prints `READY`, or the problems (and exits 1). It checks:

- 218 cards, each test once, in its own category.
- The top bar counts equal the recorded results.
- Every recorded check shows on its card, and every call is in the flow.
- The page script runs with no error, and nothing loads from outside.

## 4. Share it

Publish `mockgram/report/out/index.html` as an artifact.

## For testing

`RUNS_DIR` (another runs folder) and `OUT_DIR` (another output folder) work with every script.
`node mockgram/report/parse-tests.mjs` prints the test count per category.
