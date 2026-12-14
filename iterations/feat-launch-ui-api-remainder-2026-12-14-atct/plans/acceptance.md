# Acceptance — feat-launch-ui-api-remainder-2026-12-14-atct

One row per `BRIEF.md` acceptance criterion. Result and Evidence are filled at Close.

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| A-1 — Channel-account list rows carry `instagram.followers_count` (number or null). | `intake-files/BRIEF.md:70` | | |
| A-2 — Ad-account rows carry `automations_count` (the organization's ad-comment automations on that ad account; 0 when none). | `intake-files/BRIEF.md:71` | | |
| A-3 — Channel connections (list, detail) and the connect callback's `channel_connection` carry `business_name` (null until known). | `intake-files/BRIEF.md:72` | | |
| A-4 — Connect callback accounts carry `name` and `followers_count`. | `intake-files/BRIEF.md:73` | | |
| A-5 — A segment `automation` condition without `automation_id` matches contacts in any automation; a `username` condition filters by handle; the contacts list honours `username` and `in_any_automation`. | `intake-files/BRIEF.md:74` | | |
| A-6 — Automation list rows carry `summary` with keywords, first message, first button title and message count. | `intake-files/BRIEF.md:76` | | |
| A-7 — `GET /app/onboarding/checklist` answers the four booleans. | `intake-files/BRIEF.md:77` | | |
| A-8 — `GET /uploads/{upload_id}` answers a `download_url` for a confirmed upload of the organization; 404 otherwise (another organization's upload). | `intake-files/BRIEF.md:78` | | |
| A-9 — Both AI routes answer with `AI_WRITER_PROVIDER=local`, and 404 (`ai_writer_disabled`) with `off`. | `intake-files/BRIEF.md:79` | | |
| A-10 — Route catalog, OpenAPI, permission matrix, RLS and docs updated; the selected tests, application-role tests and SonarQube green. | `intake-files/BRIEF.md:80` | | |
| A-11 — meepzo-fe's full E2E suite (316 tests) passes against this branch. | `intake-files/BRIEF.md:82` | | |
