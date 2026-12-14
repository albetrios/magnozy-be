# Access — feat-launch-ui-api-remainder-2026-12-14-atct

| Id | Kind | Requirement |
| --- | --- | --- |
| `access.organization-from-token` | NEW | Every read and write in this iteration is scoped to the active organization from the signed `org` claim and RLS; no organization in any path (`BRIEF.md:60`). |
| `access.same-permissions-as-neighbours` | NEW | Each changed route keeps its permission and team rule; the checklist needs `automation:read` on a team organization, like the automations home ([D16](../decisions.md)). |
| `access.ai-writer-permission` | NEW | Both AI routes need `automation:update` on a team organization — the brief's `automation:manage` / `broadcast:manage` do not exist ([D7](../decisions.md)). |
| `access.upload-read-own-organization` | CHANGED | An upload's signed read address is given only for a confirmed upload of the caller's organization; another organization's upload stays not found ([D8](../decisions.md)). |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `access.upload-read-own-organization` | the upload read answers details only, to the owner or a member of its organization | the same readers also get a 15-minute read address for a confirmed organization upload | D8 |
