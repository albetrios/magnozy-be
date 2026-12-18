# Operations requirements — fix-lane-two-edge-cases-2026-12-17-nrvy

What users can do.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.one-owner-per-transfer` | CHANGED | Of two transfers at once, exactly one wins; the team keeps one Owner | [team-ownership-once](../features/team-ownership-once/story.md) |
| `operations.webhook-address-once` | CHANGED | Adding a live webhook's address is refused; the live webhook is untouched | [webhook-add-safe](../features/webhook-add-safe/story.md) |
| `operations.name-filled-literally` | CHANGED | Placeholders put the customer's name in as written | [names-as-written](../features/names-as-written/story.md) |
| `operations.specific-post-is-stored` | CHANGED | A specific-post automation needs one of the account's stored posts | [specific-post-real](../features/specific-post-real/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.one-owner-per-transfer` | both won; two Owner roles | one 200, one 403 | [D10](../decisions.md) |
| `operations.webhook-address-once` | upsert replaced the live secret and events | 409; a deleted one still revives | [D12](../decisions.md) |
| `operations.name-filled-literally` | `$'` and similar acted as replacement patterns | the name is plain text | [D15](../decisions.md) |
| `operations.specific-post-is-stored` | any non-empty id went live | 409 `target_post_not_found` | [D16](../decisions.md) |
