Status: ready
Kind: screen
Depends on: none

## Stories
- As a team member I want the builder's and the broadcast editor's AI buttons to write text for me so that I start from a draft.

## Rules
- One setting, off by default (`integrations.ai-writer-provider`, `quality.ai-writer-off-by-default`); `automation:update` (`access.ai-writer-permission`); nothing stored (`quality.ai-writes-nothing`); reason keys translated (`quality.translation-keys`).

## Acceptance criteria
- Both AI routes answer with `AI_WRITER_PROVIDER=local`, and 404 with `off` — intake-files/BRIEF.md:79

## Work items
- `operations.ai-suggestions`
- `operations.ai-broadcast-message`
- `integrations.ai-writer-provider`
- `access.ai-writer-permission`
- `quality.ai-writer-off-by-default`
- `quality.ai-writes-nothing`
- `quality.translation-keys`
