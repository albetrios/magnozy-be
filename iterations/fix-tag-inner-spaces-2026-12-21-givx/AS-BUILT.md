# fix-tag-inner-spaces-2026-12-21-givx — as built

Baseline: none · KICKOFF.md approved 2026-12-21

## Rows

| # | Planned | Actually built | Difference | Why | Decision | Commit | Reviewed |
| --- | --- | --- | --- | --- | --- | --- | --- |
| R1 | Contact (with contact-tag): squeeze inner whitespace in the tag-name rule, the stored-name rule and the per-contact comparison (routes-final § 1, TSC1–TSC3) | TS1: one exported helper `tidyContactTagName` in `contact.dto.ts` (comma → space, every whitespace run → one space, trim), used by `contactTagNameSchema` (RC-1..RC-4 inputs); TS2: `normalizeContactTag` tidies, cuts to the length limit and trims again (the automation step, WC-1); TS3: `contactTagKey` tidies before lower-casing, so remove, add and bulk compare names regardless of inner spacing (D6). Route descriptions (contact, contact-tag) and the two overview docs say the new rule. Tests: new unit cases (route 20 block, bulk, `normalizeContactTag`, `contactTagKey`, `mergeContactTags`) and a new integration block (AC1, AC2, AC4); 6 older expectations that asserted the double space corrected to the single space. Verify: `pnpm validate` exit 0; `pnpm test:select --run` (everything selected): unit + global 240 files, unit-db 104, e2e 25, integration 79 all green; security 103 of 104 green — `auth-enforcement.security.test.ts` got 429 instead of 401 on 16 cases under the full parallel lane (the rate limit, not this change) and passes alone (268/268); the Close reruns the selection | Helper placed in `contact.dto.ts`, not the validator | the validator imports the dto; the reverse would be a cycle | [D7](plans/decisions.md) | c673b4c2 | 2026-12-21 · owner (the bug-run prompt is the row review) |
| R2 | Acceptance: `plans/acceptance.md`, the selected tests, the before/after requests | `plans/acceptance.md` AC1–AC6 all pass with evidence; before/after: the same three requests on `main` (two look-alike tags, 1 person each) and on the fix (one "Sale 2026", 2 people), repro data cleaned up after | none | — | — | ebefca54 | 2026-12-21 · owner (the bug-run prompt is the row review) |

## Revisions to upcoming rows

None.

## Summary

- Planned, not built (deferred — user OK): none.
- Built, not planned: the Close's pre-merge review found that the tag list's on-demand rows tested `normalizeContactTag(name) === name`, which after the squeeze dropped an old "Sale  2026" with no tag row from the list (against D5). Fixed in 9fc27e27 — `isStorableContactTagName` (the stored-name check, inner spaces kept) and its unit and integration tests ([D12](plans/decisions.md)).
- Follow-ups for the next iteration: renaming a tag onto the squeezed spelling of an old double-space row renames instead of merging — accepted minor ([D13](plans/decisions.md), `plans/pending-and-deferred.md`).
- Close gates: `pnpm ci:local --selected` all steps green (579 selected test files); `pnpm test:rls-role:changed` 76 files / 1266 tests green; `pnpm sonar:scan` 0 issues / 0 hotspots; `/be-pre-merge-review` — idempotency reviewer clean, verifier: 1 major fixed (D12), 1 minor accepted (D13), 1 nit (the whitespace class — the website uses the same `\s`, no change).

## Standing deviations

The complete list of where the code differs from the drop — the Baseline's list (empty for an
initial iteration), minus what this iteration resolved, plus its new ones.

| Item | Design says | Built as | Since iteration | Decision |
| --- | --- | --- | --- | --- |
| none | — | a brief with no design drop; the build matches BRIEF.md | — | — |
