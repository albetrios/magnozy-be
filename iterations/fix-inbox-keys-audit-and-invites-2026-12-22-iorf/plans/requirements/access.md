# Access requirements — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `access.turned-off-key-stays-off` | CHANGED | A turned-off API key cannot be made to work again by rotating it | [turned-off-key-stays-off](../features/turned-off-key-stays-off/story.md) |
| `access.old-invite-after-reinvite` | CHANGED | The first invite link of a person who was removed and invited again answers that it no longer works, on the page and on accept and decline | [old-invite-after-reinvite](../features/old-invite-after-reinvite/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.turned-off-key-stays-off` | rotating gave a new working key | refused; turning it on is the one way back | D11 |
| `access.old-invite-after-reinvite` | it answered "accepted" | it answers `revoked` | D14 |
