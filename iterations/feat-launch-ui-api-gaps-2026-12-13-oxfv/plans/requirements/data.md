# Data — feat-launch-ui-api-gaps-2026-12-13-oxfv

Design: [`routes-final.md`](../routes-final.md). Diagrams and per-table sections: [`db-changes.md`](../db-changes.md).

| Id | Kind | Requirement |
| --- | --- | --- |
| `data.user-goal-values` | CHANGED | A user's onboarding goal is one of comments, email, sell, support, or none (skipped); answers already stored are carried over to the new values (B3, D7 — *pending your answer*). |
| `data.contact-tag-name-ignores-case` | CHANGED | A contact tag's name is unique within its Instagram account ignoring letter case, up to 50 characters (B4, D8 — *pending your answer*). |
| `data.broadcast-recipient-public-id` | NEW | Every broadcast recipient has a stable public id, so the report can list and page them (B6). |
| `data.broadcast-recipient-tapped` | NEW | A broadcast recipient remembers whether they tapped one of the broadcast's buttons or clicked one of its links (B6, D20). |
| `data.account-hand-over-switch` | NEW | Each Instagram account keeps whether hand-over is on; on by default (B8, D9). |
| `data.account-quiet-hours-switch` | NEW | Each Instagram account keeps whether quiet hours are on; off by default (B8, D10 — *pending your answer*). |
| `data.automation-follower-count` | NEW | Each automation counts the runs whose follow check went from not following to following, from this release on (B9, D11). |
| `data.automation-message-count` | NEW | Each automation counts the direct messages it sent, public comment replies and follow checks excluded, all time (B9, D11). |
| `data.contact-bulk-deletion-public-id` | NEW | A contact bulk deletion has a public id and does not start before its 10-second grace has passed (B17, D12). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `data.user-goal-values` | capture_leads, drive_sales, grow_community | comments, email, sell, support; stored answers mapped | B3, D7 |
| `data.contact-tag-name-ignores-case` | unique per account, letter case counts | unique per account ignoring letter case | B4, D8 |
