# Acceptance — fix-account-disconnect-readd-2026-12-21-srty

| Item | Source | Result | Evidence |
| --- | --- | --- | --- |
| AC1 — bug 7: a login for a business whose connection was revoked answers `connected`, `is_reconnect: false`, the account `free` | [BRIEF.md:49](../intake-files/BRIEF.md) | | |
| AC2 — bug 7: a login for a business with a live connection still answers `reconnected` | [BRIEF.md:52](../intake-files/BRIEF.md) | | |
| AC3 — bug 10: disconnect pauses the account's live automations only (drafts, paused, other accounts unchanged); business disconnect too | [BRIEF.md:53](../intake-files/BRIEF.md) | | |
| AC4 — bug 10: after re-add the automation stays `paused`; a matching comment starts no run | [BRIEF.md:56](../intake-files/BRIEF.md) | | |
| AC5 — bug 10: the disconnect route descriptions no longer say automations stay | [BRIEF.md:58](../intake-files/BRIEF.md) | | |
| AC6 — nothing else changes; the selected tests pass | [BRIEF.md:65](../intake-files/BRIEF.md) | | |
