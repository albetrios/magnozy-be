# Mockgram test kit — short commands

This branch is a QA test kit only (no app code). Never merge it, open a PR, commit or push from a test session.
Full guide: README-QA-LAB.md. Answer the user in simple, short English.

When the user says:

- **start mockgram** — start the kit with `bash setup/start.sh` (it may already be starting by itself: then wait for it; log in `.run/logs/start.log`). Check with `bash setup/start.sh status` that all parts answer: fake files 4011, Mockgram 4010, server 3100, worker 9190, website 5174. Then run `source setup/kit.env && node mockgram/setup.js`. Fix only setup problems (settings, tools, network), never app code. Report in a short table: part / works / what was wrong.
- **test <id>** (for example `test S-HOOK-01`) — run `source setup/kit.env && node mockgram/tools/run-cases.mjs <id>` and report pass or fail in simple words.
- **status mockgram** — run `bash setup/start.sh status` and report.
- **stop mockgram** — run `bash setup/start.sh stop`.

Rules: only @example.com emails, no real keys, no real Instagram, no real emails. If a network site is blocked, tell the user its exact name.
