# Coverage — fix-partly-fixed-bugs-2026-12-22-gsei

## Coverage

Every line of the brief that asks for something, traced to a requirement, a feature and an acceptance criterion. Website-only lines (bugs 62 and 70, the website halves of 20, 35 and 65) are built in magnozy-fe's sibling iteration of the same name; this plan owns the contract (C1–C3, [routes-final.md](routes-final.md)).

| Source (file:line) | Item | Requirement | Feature | Acceptance | Status |
| --- | --- | --- | --- | --- | --- |
| [intake-files/BRIEF.md:5](../intake-files/BRIEF.md) | Bug 20: the list row carries the post scope | `data.list-row-post-scope` | [post-scope-in-list](features/post-scope-in-list/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:6](../intake-files/BRIEF.md) | Bug 35: no hidden hello on link, starter and story automations | `background.no-hidden-hello` | [no-hidden-hello](features/no-hidden-hello/story.md) | AC2, AC3 | covered |
| [intake-files/BRIEF.md:7](../intake-files/BRIEF.md) | Bug 62: inbox counts match the list | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:8](../intake-files/BRIEF.md) | Bug 65: the search is checked once; contacts checked | `quality.search-checked-once` | [inbox-search-at-sign](features/inbox-search-at-sign/story.md) | AC4, AC5 | covered |
| [intake-files/BRIEF.md:9](../intake-files/BRIEF.md) | Bug 70: broadcast page settles | — | — | — | covered in magnozy-fe (website only) |
| [intake-files/BRIEF.md:23](../intake-files/BRIEF.md) | Rules: additive list change | `data.list-row-post-scope` | [post-scope-in-list](features/post-scope-in-list/story.md) | AC1 | covered ([D11](decisions.md)) |
| [intake-files/BRIEF.md:24](../intake-files/BRIEF.md) | Rules: only the hidden hello stops; reach reported | `background.no-hidden-hello` | [no-hidden-hello](features/no-hidden-hello/story.md) | AC2, AC3 | covered ([D5](decisions.md)–[D10](decisions.md)) |
| [intake-files/BRIEF.md:26](../intake-files/BRIEF.md) | Rules: length on the typed text once; `@` dropped once | `quality.search-checked-once` | [inbox-search-at-sign](features/inbox-search-at-sign/story.md) | AC4 | covered ([D12](decisions.md)) |
| [intake-files/BRIEF.md:28](../intake-files/BRIEF.md) | Rules: nothing outside the five bugs | every requirement | — | AC1–AC5 | covered |
| [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | AC: list row carries the scope; OpenAPI and route docs | `data.list-row-post-scope` | [post-scope-in-list](features/post-scope-in-list/story.md) | AC1 | covered |
| [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | AC: the list's texts | — | — | — | covered in magnozy-fe |
| [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | AC: hidden hello not sent; others still sent | `background.no-hidden-hello` | [no-hidden-hello](features/no-hidden-hello/story.md) | AC2 | covered |
| [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | AC: reach reported | `background.no-hidden-hello` | [no-hidden-hello](features/no-hidden-hello/story.md) | AC3 | covered ([D7](decisions.md)) |
| [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | AC: builder never shows or saves it | — | — | — | covered in magnozy-fe |
| [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | AC: counts on open and on list change | — | — | — | covered in magnozy-fe |
| [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | AC: `q=@q` answers 200; `@` alone 400; contacts unchanged | `quality.search-checked-once` | [inbox-search-at-sign](features/inbox-search-at-sign/story.md) | AC4, AC5 | covered |
| [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | AC: the Inbox sends no `@`+1 search | — | — | — | covered in magnozy-fe |
| [intake-files/BRIEF.md:40](../intake-files/BRIEF.md) | AC: broadcast page settles | — | — | — | covered in magnozy-fe |
| [intake-files/BRIEF.md:44](../intake-files/BRIEF.md) | Out of scope | — | — | — | out-of-scope ([D6](decisions.md), [D10](decisions.md)) |

## Reconciliation

The brief is from scratch (Baseline none), so there is no earlier plan to reconcile. Each bug was read against today's code (`main` at `a891672`):

| # | Item | Brief says (file:line) | Code says (file:line) | Verdict | Action |
| --- | --- | --- | --- | --- | --- |
| 1 | The list row's post scope | sent ([BRIEF.md:5](../intake-files/BRIEF.md)) | `serializeAutomationListRow` sends only `target_instagram_media_id` (`automation.serializer.ts:281`); the one-automation read sends `target_scope`, `target_starts_at`, `target_ends_at` (`automation.serializer.ts:193-197`) | brief | R1 |
| 2 | Which starts send a hello | only those with the step ([BRIEF.md:6](../intake-files/BRIEF.md)) | `helloStepOf` reads `steps.hello.on` whatever the start (`automation-run-step.util.ts:32-35`); the server has no hello-start rule | brief | R2 |
| 3 | Checked once | ([BRIEF.md:8](../intake-files/BRIEF.md)) | the route's schema rewrites `@q` to `q` (`instagram-conversation.dto.ts:52-56`); the controller parses that again (`instagram-conversation.controller.ts:77` → `validateListInstagramConversationsQuery`) and refuses 1 letter | brief | R3 |
| 4 | The contacts search | checked ([BRIEF.md:8](../intake-files/BRIEF.md)) | checks the typed text, drops the `@` once (`contact.dto.ts:115-135`, `contact.validator.ts:97`) | code is right | test only (R3) |

## Delta

Initial (Baseline none): everything in the brief is new to this iteration. No table, column, index, policy, migration, route, permission or queue is added or removed.
