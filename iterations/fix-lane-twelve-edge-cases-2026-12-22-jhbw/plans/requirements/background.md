# Background requirements — fix-lane-twelve-edge-cases-2026-12-22-jhbw

No new rule for background work: the webhook intake and the file copy keep their timing, retries, once-per-Meta-id dedupe and after-commit order; what they write changes under `integrations.late-echo-confirms-team-reply`, `operations.reaction-preview-in-list`, `files.instagram-app-message-files` and `files.story-reply-keeps-story` ([worker-changes.md](../worker-changes.md) WC-1–WC-3). The inbox upkeep is unchanged (D19).

## Before → after

none — nothing here changes
