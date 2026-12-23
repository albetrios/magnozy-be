# Coverage — fix-broadcasts-tell-the-truth-2026-12-23-pkas

## Coverage

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | An edit never loses a scheduled broadcast (bug 16) | `operations.edit-never-loses` | [edit-keeps-the-broadcast](features/edit-keeps-the-broadcast/story.md) | AC1, AC2 | covered |
| [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | A broadcast that started is never stopped by an edit (bug 17) | `operations.started-is-not-replaced` | [edit-keeps-the-broadcast](features/edit-keeps-the-broadcast/story.md) | AC3, AC4 | covered |
| [intake-files/BRIEF.md:9](../intake-files/BRIEF.md) | "People reached" counts everyone reached (bug 18) | — | — | — | out-of-scope here: the website alone ([D6](decisions.md)) |
| [intake-files/BRIEF.md:10](../intake-files/BRIEF.md) | Disconnecting an account cancels its broadcasts (bug 19) | `background.disconnected-broadcasts-end` | [disconnect-ends-broadcasts](features/disconnect-ends-broadcasts/story.md) | AC6, AC7 | covered |
| [intake-files/BRIEF.md:11](../intake-files/BRIEF.md) | A "When their chat opens" broadcast shows its numbers and its report while it waits (bug 21) | — | — | — | out-of-scope here: the website alone ([D6](decisions.md)) |
| [intake-files/BRIEF.md:12](../intake-files/BRIEF.md) | One rule for "not sure" people (bug 22) | `operations.sent-one-rule` | [true-report-numbers](features/true-report-numbers/story.md) | AC9 | covered |
| [intake-files/BRIEF.md:13](../intake-files/BRIEF.md) | Tapped counts people (bug 23) | `operations.taps-per-person` | [true-report-numbers](features/true-report-numbers/story.md) | AC10 | covered |
| [intake-files/BRIEF.md:14](../intake-files/BRIEF.md) | The Skipped box never names a wrong reason (bug 24) | — | — | — | out-of-scope here: the website alone ([D6](decisions.md)) |
| [intake-files/BRIEF.md:15](../intake-files/BRIEF.md) | The Send now box counts the people who really get it (bug 25) | — | — | — | out-of-scope here: the website alone ([D6](decisions.md)) |
| [intake-files/BRIEF.md:16](../intake-files/BRIEF.md) | A stopped sending is explained (bug 26) | `integrations.stop-is-told` | [stop-is-told](features/stop-is-told/story.md) | AC13 | covered |
| [intake-files/BRIEF.md:28](../intake-files/BRIEF.md) | The rules: never sent twice, Cancel on purpose, pause, other accounts, viewers, locales, security | every requirement above | — | AC1–AC13 | covered ([D10](decisions.md), [D11](decisions.md), [D12](decisions.md), [D18](decisions.md)) |
| [intake-files/BRIEF.md:54](../intake-files/BRIEF.md) | Bug 20, a report for cancelled broadcasts, how long a stop lasts | — | — | — | out-of-scope ([D5](decisions.md)) |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read in today's code (`main` at `41a9968`) and replayed in the running app ([D5](decisions.md)). Two findings against the bug page: bugs 17 and 26 need the server as well ([D6](decisions.md)).

## Delta

Initial (Baseline none). One column and one value of a list are added; three numbers are recounted once. No table, index, policy, route or permission is added or removed.
