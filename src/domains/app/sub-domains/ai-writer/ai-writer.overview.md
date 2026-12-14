`src/domains/app/sub-domains/ai-writer/`

# AI writer

Parent: [App](../../app.overview.md)

## Purpose

Writes draft text for the automation builder and the broadcast editor (feat-launch-ui-api-remainder routes-final § 8,
D4, D7, D17): `POST /api/v1/app/ai/suggestions` (keywords, replies, tags, a hello, a follow ask or a message) and
`POST /api/v1/app/ai/broadcast-message` (a broadcast's text). No table — nothing is stored. ROUTE row R11 built it on
R10's `AI_WRITER_PROVIDER` flag.

## Layout

- `ai-writer.port.ts` — `AiWriterPort`: `suggest` and `writeBroadcastMessage`; a real model provider is a later
  implementation of it
- `local-ai-writer.ts` — `createLocalAiWriter`, the deterministic `local` writer: English templates keyed by the target
  and the way to start's family, folding the context words, broadcast name or current text in
- `ai-writer.service.ts` — the configured writer (`AI_WRITER_PROVIDER`, read each request; `off` → `404
  ai_writer_disabled`), the team check, the broadcast's channel account read back (`404 channel_account_not_found`)
- `ai-writer.routes.ts` / `.controller.ts` — routes 15–16 under `/api/v1/app`: signed in, then the `off` check, then the
  body, then `automation:update`; no `X-Idempotency-Key` (nothing is written); the organization-scoped rate limit
- `ai-writer.dto.ts` / `.validator.ts` / `.types.ts` / `.constants.ts` — the two bodies (`target`, `trigger_type`,
  `context` ≤ 500; `channel_account_id`, `broadcast_name` ≤ 100, `current_text` ≤ 1,000), the targets and caps
- `__tests__/unit/` — the local writer (every target and way to start, deterministic), the service and controller;
  `__tests__/integration/` — both routes over HTTP (local answers, `off`, the gate, team-only, a foreign account,
  nothing stored)

## Key invariants

- **Off by default:** `AI_WRITER_PROVIDER` defaults to `off` (production-safe); `.env.example` and the test harness set
  `local`. With `off` both routes answer `404 ai_writer_disabled` before the body is validated or the permission read,
  and the frontend hides the AI buttons.
- **Deterministic and local:** the `local` writer makes no outside call; the same input answers the same output, so
  the routes are safe in CI and E2E.
- **Sees only the request:** the writer gets the request's own words — never the channel account, a stored row or
  another organization's data. The broadcast's `channel_account_id` is checked to be the organization's live Instagram
  account before anything is written.
- **Writes nothing:** no row, no audit entry, no idempotency key (K4).
