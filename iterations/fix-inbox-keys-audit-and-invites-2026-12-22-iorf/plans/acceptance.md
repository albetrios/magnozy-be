# Acceptance — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Evidence is filled at Close from the row's verification in `AS-BUILT.md`.

| # | Criterion | Brief line | Row | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| AC1 | Two replies sent to one conversation while Instagram is slow on the first reach Instagram in the order they were sent, and the thread lists them in that order (bug 12). | [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | R1 | — | open |
| AC2 | A reply in another conversation is not held up by a slow one (bug 12). | [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | R1 | — | open |
| AC3 | A retry of a failed reply waits for a reply being sent in the same conversation, and the other way round (bug 12). | [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | R1 | — | open |
| AC4 | Rotating a turned-off key answers `409` with the reason `api_key_revoked`; the key is still there, still turned off, and no new key exists (bug 34). | [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | R2 | — | open |
| AC5 | Rotating a live key, and turning a key on and then rotating it, still answer `200` (bug 34). | [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | R2 | — | open |
| AC6 | An audit row's `created_at` equals the time its event was staged, however late the drain runs (bug 36). | [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | R3 | — | open |
| AC7 | Events staged one after another are listed in that order, also when they are drained in one batch or share one time (bug 36). | [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | R3 | — | open |
| AC8 | After accept, remove and a new invite, the first link previews as `revoked`, its accept and decline answer `invitation_revoked`, and the new link still previews as `valid` and can be accepted (bug 38). | [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | R4 | — | open |
| AC9 | An accepted invite of a person who is still a member previews as `accepted` (bug 38). | [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | R4 | — | open |
