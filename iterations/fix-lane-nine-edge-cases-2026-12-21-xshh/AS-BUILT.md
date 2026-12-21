# fix-lane-nine-edge-cases-2026-12-21-xshh — as built

Baseline: none · KICKOFF.md approved 2026-12-21

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Contacts search `q` drops a leading `@` (C2, #57); one shared `dropLeadingAt` | Cause: `GET /app/contacts?q=` searched `@ana_shop` literally while handles are stored without the `@`. One `dropLeadingAt` in `src/shared/utils/validation/validation.util.ts`, applied after the 3–200 length check (`@a` still answers 400; `ana@shop.com` searched as typed); the contact username filter, the segment username condition and seven other hand-written leading-`@` strips (user handle schema, channel-account service, channel-connection serializer, automation service, owner-problem email processor, contact service, contact export file name) use it with no change in behaviour. Tests: `validation.util.unit.test.ts`, `contact.validator.unit.test.ts`, `contact.integration.test.ts` (`q=@handle`) — contact integration 151/151 green on the iteration branch | Seven more strips moved to the helper | Reuse before create — one helper, never a second | D15, D16 | c75e5b3 | — |
| R4 | Ending a membership releases its held conversations (C5, #58) | Cause: tenancy's leave-step port (`MembershipLeavePort.releaseEndedMembership`) existed but was never wired, so a removed member's chats stayed held. Wired in both composition roots (`domain-containers.plugin.ts`, `worker-containers.ts`) to a new `InstagramConversationService.releaseEndedMembership` (repository `releaseHeldByMembership`: clears `taken_by`, `taken_by_membership_id`, `taken_at`, moves `updated_at`, in the ending's own transaction) and wakes each released chat's held messages after commit through the existing `wakeHeldMessagesAfterCommit` (parameter widened to the four keys it reads). The port carries the ending organization's `PRINCIPAL_SCOPE.VERIFIED` scope. Tests: service unit cases, membership unit expectations with the scope, an integration case per ending, a boot test that both roots wire the port | The port gained `scope` | The release must join the ending's unit | D17, D18 | 9030c8b | — |
| R2 | Tag names collapse white space (C4, #56): DTO, `normalizeContactTag`, `contactTagKey` | Cause: tag names were only trimmed, so `Sale  2026` and `Sale 2026` were two tags. One spacing rule, `contactTagText` in `contact.dto.ts` (comma → space, every run of white space — spaces, tabs, line breaks, no-break spaces — → one space, trim, before the 1–50 check), used by the tag-name schema (routes 20/21, tag create and rename), `normalizeContactTag` (an automation's tag step) and `contactTagKey`: `sale<tab>2026` beside `sale 2026` answers 409 `contact_tag_name_taken`; a contact's legacy `sale  2026` goes when `sale 2026` is removed and stays one chip when added. The tag list still shows a look-alike row so owners can merge it (D13); filters keep values as typed (D14); no migration. Tests: `contact.validator.unit.test.ts`, `contact-tag.validator.unit.test.ts`, `contact.service.db.unit.test.ts`, `contact.integration.test.ts`, `contact-tag.integration.test.ts` | none | — | D12, D13, D14 | 51f74d3 | — |
| R5 | Conversations `q` drops a leading `@` (C2, #65) + route 155 description | Cause: `GET /app/social/instagram/conversations?q=` searched `@ana` literally. The query schema chains the shared `dropLeadingAt` (R1) after its 2–64 length check: `@ana` finds `ana_shop` as `ana` does, `q=@` still answers 400 (the length rule reads the typed text); route 155's description says a leading `@` is dropped. Tests: `instagram-conversation.validator.unit.test.ts` (dropped, inner `@` kept, `@` alone refused), `instagram-conversation.integration.test.ts` (`q=@jane` lists it; `q=@` → 400) | none | — | D15 | ed9f16a | — |
| R6 | A future `since` → full reload (C3, #64) + route 157 description | Cause: `GET …/conversations/changes?since=` only reloaded a `since` older than 24 h, so a device clock running ahead sent a `since` past every change and the inbox stopped updating. A `since` later than the server's now (`serverDate()`, Postgres clock) now gets the existing too-old answer: `is_full_reload_needed: true`, no items, `next_since` at the server's now; no tolerance (clamping would drop the changes made since the list loaded). Route 157's description and the overview row say so. Tests: `instagram-conversation.service.unit.test.ts` 34/34 (the new case fails without the fix), `instagram-conversation.integration.test.ts` 32/32 | none | — | D20 | 78ae0b3 | — |
| R3 | Segment `automation` condition: `days` + `gave_details` (C1, #52) | Cause: the website's engagement rules offered "in the last N days" and "gave email or phone", but the condition had no `days` and no state for details given, so the chips sent rules the server could not express. The condition takes an optional `days` (1–365, the conditions' `daysSchema`) and a new state `gave_details`: `ran` + `days` = a run of that automation (any of the account's without `automation_id`) started within `days`, `ran` alone keeps every stored run; `gave_details` = an `email_received` / `phone_received` event of a run of it (or any), created within `days` when given (D11: `days` bounds when she gave it); `days` with any other state → 400 at `days`, new `errors:validation.segmentAutomationDays` (en, es) (D10). One condition tree, so the contacts list `conditions`, segments, the audience count and broadcasts answer alike; saved rules without `days` keep their meaning. Tests: `broadcast-segment-condition.dto.unit.test.ts`, `broadcast-segment-condition.repository.db.unit.test.ts` (real rows), `broadcast-segment.integration.test.ts`; the run-event factory writes detail events | none | — | D9, D10, D11 | cbda6b7 | — |

## Revisions to upcoming rows

- none yet

## Summary

- Planned, not built (deferred — user OK): …
- Built, not planned: …
- Follow-ups for the next iteration: …

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
