# Background requirements — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

Work that runs on its own.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `background.keywords-match-emoji-and-accents` | CHANGED | Keyword matching keeps emoji and symbols in exact mode and compares NFC text in every mode | [automation-go-live-and-matching](../features/automation-go-live-and-matching/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `background.keywords-match-emoji-and-accents` | emoji-only exact keywords never fired; é typed two ways did not match | both match | D8, D9 |
