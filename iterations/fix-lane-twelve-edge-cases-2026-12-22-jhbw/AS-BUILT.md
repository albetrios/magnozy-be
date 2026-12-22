# fix-lane-twelve-edge-cases-2026-12-22-jhbw — as built

Baseline: none · KICKOFF.md approved 2026-12-22

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Instagram conversation message — the late echo of a team reply (routes-final § 1, TE1–TE3, TEC1–TEC5, C1, #1) | Cause: `matchTeamReplyEcho` took only a reply still `sending`, so an echo arriving after the reply was settled `failed` (`no_answer`, or `worker_lost` by the inbox upkeep) was stored as an `instagram_app` copy and the Instagram app took the conversation. **TEC1**: the two service-private sets moved, improved in place, into `instagram-conversation-message.constants.ts` — `INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_GROUPS` (`no_answer`; was `MAYBE_DELIVERED_GROUPS`) and `INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_REASONS` (+ `worker_lost`; was `RETRY_CONFIRM_REASONS`), both TSDoc'd; `retryTeamReply`'s `confirm_resend` check and `answersWithError` read them. **TEC2**: `InstagramConversationMessageRepository.matchTeamReplyEcho` takes the echo's `text`; its one guarded `UPDATE … WHERE (id, sent_at) IN (SELECT … ORDER BY sent_at, id LIMIT 1)` now also takes a reply `failed` with a listed reason (`failure_reason IN (…)` from the constant) when `text = echo text`, or the echo has no text and the reply's `kind <> 'text'` (a file reply); a `sending` reply matches by time alone as before; the update also sets `failure_reason = NULL` (Meta's id kept by `COALESCE`); the answer (`settled`) is unchanged. **TEC3**: `recordInstagramAppMessage` hands `input.text` to the matcher; the settled reply's change runs through the existing `applyAcceptedTeamReply` in the same commit (once — a `failed` reply made none), so no `instagram_app` row and no Instagram-app take. **TEC4**: TSDoc (the matcher, `InstagramConversationTeamReplyEcho`, `recordInstagramAppMessage`, `TEAM_REPLY_ECHO_GRACE_MILLISECONDS`, the two constants, `INSTAGRAM_TEAM_REPLY_STUCK_MINUTES`); route 165's description (a `no_answer` reply turns `sent` when Instagram's echo arrives afterwards); `instagram-conversation-message.overview.md` › A late echo confirms a maybe-delivered reply (and the Retry rule now names `worker_lost`); `src/FLOWS.md` › the inbox flow's echo step and A team reply's conversation change. **TEC5**: `instagram-conversation-message-change.db.unit.test.ts` › "a late echo of a maybe-delivered failed reply" — 6 cases: `no_answer` confirmed (`sent`, the echo's id, no reason, one row, `waiting_on_contact`, taken by the replier, first response = the reply's time, one response — the echo delivered twice changes nothing more); a `worker_lost` file reply confirmed by an echo without text with hand-over off (nothing taken); a held conversation keeps its holder; an echo with other text → an `instagram_app` row, the reply stays `failed`, no response; a reply refused (`window_closed`) never matched by its own text; a failed reply older than the two minutes never matched. The retry's list stays covered by `instagram-conversation-message.integration.test.ts` › "answers 409 instagram_message_maybe_delivered for a %s failure" (`no_answer`, `worker_lost`). be-sql-design-guard: no schema change; the candidate scan is the conversation's two-minute window on the existing `idx_instagram_conversation_messages_thread` (conversation, `sent_at` desc, id desc) with month-part pruning on `sent_at` — no index asked. Verified: `npx vitest run --project unit --project unit-db --project integration` over the conversation-message folder + the webhook intake processor (unit, db unit), the webhook integration and the conversation upkeep db unit test — 14 files, 298 passed, 2 skipped; `src/tests/global` — 41 files, 179 green; as the application role (`pnpm test:rls-role --project integration` on the message and webhook integration folders) — 4 files, 122 green; `pnpm typecheck`, `pnpm lint` (0 errors; the 8 warnings are elsewhere, unchanged), `pnpm tsdoc:check` (0/0), `pnpm docs:all` + `pnpm docs:check` (in sync), `pnpm routes:catalog:check` (in sync), markdownlint on the changed docs | `INSTAGRAM_TEAM_REPLY_STUCK_MINUTES`' TSDoc corrected (it said the late echo "is matched by Meta's id") | the plan names the list "the maybe-delivered list"; agent-os's full-names and reuse rules gave the two moved sets their `INSTAGRAM_TEAM_REPLY_` names (the conversation constants' prefix) | [D12](plans/decisions.md)–[D14](plans/decisions.md) | R1 commit (`fix(instagram-conversation): …(bug #1)`) | — (lead, at Close) |

## Revisions to upcoming rows

None.

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
