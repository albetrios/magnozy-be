# Page builder (artifact pages for the test case lists)

Builds the two pages from the test case lists:

- `mockgram/BULK-TEST-CASES.md` → `out/bulk-test-map.html`
- `mockgram/SINGLE-TEST-CASES.md` → `out/single-test-map.html`

Each page also shows the **latest result** of every case, read from `mockgram/reports/cases/<ID>/latest.json`
(the reports the Tests page writes). A case with no report shows **never run**.

## Run (from the Meepzo folder)

```bash
node mockgram/tools/page-builder/build.mjs
```

It prints, for each list:

1. the counts per status (`done`, `rt`, `ready`, `build`, `check`),
2. the latest results (`pass`, `fail`, `not_possible`, `not_run`, `never`) and the last run time,
3. "Quick count table matches". If the "Quick count" table in the .md file does not match the cases, it prints
   what is wrong and stops (nothing is built).

Another reports folder (for a test): `TI_CASES_DIR=/path/to/reports/cases node mockgram/tools/page-builder/build.mjs`

Build again after a test run, so the pages show the new results.

## Publish (Claude session)

Republish to the SAME links (read each artifact first, then publish with `url`):

- Bulk page: <your bulk page link> ← `out/bulk-test-map.html`
- Single page: <your single page link> ← `out/single-test-map.html`

## Files

| File | What it does |
| --- | --- |
| `parse.mjs` | Reads one .md list into JSON (groups, cases, the SF grid, bugs, "what the fake learned", "still blocked"), adds each case's latest result, checks the Quick count table |
| `template.html` | Page style (colors, fonts, layout, result colors) |
| `body.html` | Page layout and script (status summary, latest results, filters, the SF grid colored by status or by last result) |
| `build.mjs` | Runs the parser on both lists and writes both pages to `out/` |

The pages are self-contained: all data is inside the HTML. Nothing is fetched when the page opens (only the fonts).

## What the page shows for results

- **Top:** counts by last result (passed, failed, not possible, not run, never run) and the last run time. Click one to filter.
- **Each case:** a small result badge, and a "Last run" row: result, time, checks passed x/y, webhooks and Meta calls, the reason, the first failed check, and how it ran (automatic or by hand, account, report file).
- **SF grid:** "Color by status" or "Color by last result" (PASS, FAIL, N/P, NOT RUN, — = never run). It starts on "last result" when any report exists.

## Rules the parser expects in the .md files

- Groups: `## A. Name` / `## SA. Name`
- Cases: `### TB-1. Title`, then lines `- **Status:** …`, `- **What:** …`, `- **How:** …`, `- **Expect:** …`, `- **Why:** …`, `- **Note:** …`, `- **See:** …`
- Status signs: `✅ RT` (run-tests.js), `✅ ON` / `✅` (done), `🟢` (ready), `🔴` (needs fake code). No status line = `check` (group L).
- Group SF: the 8-path table (`| 01 | what | expect |`) and the trigger grid (`| Way | CODE | TS-64 🟢 | … |`). Each cell starts with its case id, then the status, like `TS-122 🟢`.
- Other `## ` sections (like `## Run on the Tests page`) are skipped.
- `## Known bugs …`: a table `| 1 | bug | found in |`.
- `## What the fake learned` and `## Still blocked`: numbered lines `1. **Name:** text`.
- `### Quick count`: `| Group | Topic | Cases | ✅ … | 🟢 | 🔴 |` and a `**Total**` row. A cell `—` is not checked.
- meepzo-be blockers go in the Note line: "Can run; meepzo-be blocks …, so the result is not_possible". Things that need the user's yes start with "Needs your yes: …". `tools/coverage.mjs` reads both.
