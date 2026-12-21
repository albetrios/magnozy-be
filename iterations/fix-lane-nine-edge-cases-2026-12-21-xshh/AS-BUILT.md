# fix-lane-nine-edge-cases-2026-12-21-xshh — as built

Baseline: none · KICKOFF.md approved 2026-12-21

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Contacts search `q` drops a leading `@` (C2, #57); one shared `dropLeadingAt` | Cause: `GET /app/contacts?q=` searched `@ana_shop` literally while handles are stored without the `@`. One `dropLeadingAt` in `src/shared/utils/validation/validation.util.ts`, applied after the 3–200 length check (`@a` still answers 400; `ana@shop.com` searched as typed); the contact username filter, the segment username condition and seven other hand-written leading-`@` strips (user handle schema, channel-account service, channel-connection serializer, automation service, owner-problem email processor, contact service, contact export file name) use it with no change in behaviour. Tests: `validation.util.unit.test.ts`, `contact.validator.unit.test.ts`, `contact.integration.test.ts` (`q=@handle`) — contact integration 151/151 green on the iteration branch | Seven more strips moved to the helper | Reuse before create — one helper, never a second | D15, D16 | c75e5b3 | — |
| R4 | Ending a membership releases its held conversations (C5, #58) | Cause: tenancy's leave-step port (`MembershipLeavePort.releaseEndedMembership`) existed but was never wired, so a removed member's chats stayed held. Wired in both composition roots (`domain-containers.plugin.ts`, `worker-containers.ts`) to a new `InstagramConversationService.releaseEndedMembership` (repository `releaseHeldByMembership`: clears `taken_by`, `taken_by_membership_id`, `taken_at`, moves `updated_at`, in the ending's own transaction) and wakes each released chat's held messages after commit through the existing `wakeHeldMessagesAfterCommit` (parameter widened to the four keys it reads). The port carries the ending organization's `PRINCIPAL_SCOPE.VERIFIED` scope. Tests: service unit cases, membership unit expectations with the scope, an integration case per ending, a boot test that both roots wire the port | The port gained `scope` | The release must join the ending's unit | D17, D18 | 9030c8b | — |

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
