# Operations requirements — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

What users can do.

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.error-shape-everywhere` | CHANGED | Every error, the router's too, has the standard body and the request id | [clear-error-answers](../features/clear-error-answers/story.md) |
| `operations.team-reply-empty-message` | CHANGED | An empty team reply gets its own "write a message first" message | [inbox-text-checks](../features/inbox-text-checks/story.md) |
| `operations.invisible-text-is-blank` | CHANGED | A team reply, saved reply text or tag name of only invisible characters is refused as blank | [inbox-text-checks](../features/inbox-text-checks/story.md) |
| `operations.tag-name-length-refused` | CHANGED | A tag name over 50 characters is refused, never cut | [contact-tag-spellings](../features/contact-tag-spellings/story.md) |
| `operations.tag-remove-ignores-capitals` | CHANGED | Removing a tag ignores capitals, single and bulk | [contact-tag-spellings](../features/contact-tag-spellings/story.md) |
| `operations.signed-in-code-never-signs-out` | CHANGED | A wrong code while signed in answers 400 / 404, never 401 | [signed-in-code-errors](../features/signed-in-code-errors/story.md) |
| `operations.pause-text-matches-behaviour` | CHANGED | The pause keep text says waiting messages wait until live again | [automation-go-live-and-matching](../features/automation-go-live-and-matching/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.error-shape-everywhere` | Fastify's raw body, no request id | the standard body with the request id | D7 |
| `operations.team-reply-empty-message` | the byte-limit message | its own message | D10 |
| `operations.invisible-text-is-blank` | accepted and sent / saved | 400 like blank text | D18 |
| `operations.tag-name-length-refused` | cut to 50 and saved | 400 "1 to 50 characters" | D17 |
| `operations.tag-remove-ignores-capitals` | only the exact spelling was removed | any spelling of the tag is removed | D12 |
| `operations.signed-in-code-never-signs-out` | 401, which signs the person out | 400 / 404 | D13 |
| `operations.pause-text-matches-behaviour` | "its waiting messages go on" | "waiting messages wait until it is live again" | D15 |
