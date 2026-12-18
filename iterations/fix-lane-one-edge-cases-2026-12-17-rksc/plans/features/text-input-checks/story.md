Status: ready
Kind: flow
Depends on: none

# text-input-checks — fix-lane-one-edge-cases-2026-12-17-rksc

## Stories

As a team member typing or pasting text, I get a clear "not allowed" message instead of a crash, and an empty-looking name is refused like an empty one.

## Rules

- A NUL is refused with a 400 naming the field (TX1, TX2).
- A Postgres NUL or untranslatable-byte error answers 400 (TX4).
- Whitespace plus invisible format characters is empty; stored text is never rewritten (TX3).

## Acceptance criteria

- AC1: Team create or rename with a NUL answers 400 naming `name`
- AC2: Automation name, keyword or step message with a NUL answers 400
- AC3: Profile, bug report and passkey name saves with a NUL answer 400
- AC4: Instagram account stop words with a NUL answer 400
- AC5: Saved replies, notes, tags, replies, broadcast and segment names, contact properties and searches with a NUL answer 400
- AC6: A database NUL or untranslatable-character error answers 400, not 500
- AC7: A team name of only zero-width spaces answers 400; an emoji with a zero-width joiner is kept

## Work items

- ROUTE R1 in [KICKOFF.md](../../../KICKOFF.md); requirements: `operations.text-input-refuses-nul`, `operations.blank-means-invisible-too`, `quality.no-server-error-for-bad-text`, `data.text-kept-as-sent`.
