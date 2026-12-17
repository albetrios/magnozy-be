# fix-lane-three-and-five-edge-cases-2026-12-17-oqfe — as built

Baseline: none · KICKOFF.md approved 2026-12-17

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R3 | Lane 3 #40 — empty team reply: its own "write a message first" 400 ([routes-final § 3](plans/routes-final.md), IM1) | `instagram-conversation-message.validator.ts` `validateSendInstagramTeamReplyBody`: the blank check split from the byte check; blank = Lane 1’s `isBlankText` → new key `errors:validation.instagramConversationReplyTextBlank` (en "Write a message first", es "Escribe un mensaje primero"); the byte key `instagramConversationReplyText` kept for > 1,000 bytes; `instagram-conversation-message.dto.ts` `text` `.min(1, <new key>)`; `instagram-conversation-message.service.ts` `resolveReplyParts`: a filled saved-reply text that shows nothing → `isBlankText` + the new key; route 165’s description names both 400s (`pnpm docs:all`). Tests: validator unit +5, service unit +1, integration +1 (`""`, `"   "`, two U+200B → one message, different from the 1,001-byte one; nothing saved) | an empty `""` is refused by the route schema (field `body.text`, the same message), and a saved reply whose filled text shows nothing also gets the new key — routes-final names only the validator check | the same #40 symptom on the same route: `""` answered Zod’s generic "too small", a blank filled saved reply the byte message | [D10](plans/decisions.md) · [D18](plans/decisions.md) | `aeca1ed`, `<follow-up>` | self-review (lead) + worker checks (typecheck, biome, tsdoc 0/0, validate:domain:strict, routes:catalog:check, unit 97/97); on the main checkout: unit + integration 80/80 after the `body.text` test fix, `pnpm test:rls-role` 28/28, pre-commit `test:global` green |
| R7 | Lane 3 #48 — pause "keep" route text: waiting messages wait until live again (AU4) | `automation.routes.ts` pause route `schema.description`: "mode keep (its waiting messages wait while it is paused and go once it is live again; people in the middle continue then)"; `pnpm docs:all` regenerated the OpenAPI (en, es) and Postman documents. The overview already described keep as holding waiting messages in every lane until go-live, so it is unchanged | none | — | [D15](plans/decisions.md) | `dd326b2` | self-review; pre-commit OpenAPI / Postman drift green after `pnpm docs:all` |

## Revisions to upcoming rows

- Planned, not built (deferred — user OK): filled at Close.
- Built, not planned: filled at Close.
- Follow-ups for the next iteration: filled at Close.

## Standing deviations

The complete list of where the code differs from the brief — Baseline none, so these are this iteration's own. Filled at Close.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
