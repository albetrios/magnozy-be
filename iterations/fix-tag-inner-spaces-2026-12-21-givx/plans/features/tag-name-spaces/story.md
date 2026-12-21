Status: ready
Kind: flow
Depends on: none

## Stories
- As a team member I want "Sale, 2026" and "Sale 2026" to be one tag so that its count, filter and Manage tags row are right.
- As a team member I want to remove an old double-space tag from a contact with its × so that old data stays manageable.

## Rules
- Comma → space, whitespace runs → one space, ends trimmed, then 1–50 characters (`operations.tag-name-squeezes-spaces`).
- On one contact, case and inner spacing do not make a second tag (`operations.contact-tag-compare-ignores-spaces`).
- The automation tag step follows the same rule (`background.automation-tag-step-squeezes`).
- Saved names are not rewritten (`data.saved-tags-kept`); nothing else changes (`quality.no-other-change`).

## Acceptance criteria
- AC1 — "Sale, 2026" on one contact and "Sale 2026" on another give one tag with 2 people — intake-files/BRIEF.md:31
- AC2 — "Sale  2026" and "Sale<tab>2026" are stored as "Sale 2026" through contact add, bulk tag, tag create and rename — intake-files/BRIEF.md:32
- AC3 — an automation tag step with inner double spaces stores the squeezed name — intake-files/BRIEF.md:33
- AC4 — a contact holding "Sale  2026" loses it on removal and gets no second copy on adding "Sale 2026" — intake-files/BRIEF.md:34
- AC6 — everything else behaves as before; the selected tests pass — intake-files/BRIEF.md:36

## Work items
- `operations.tag-name-squeezes-spaces`, `operations.contact-tag-compare-ignores-spaces`, `background.automation-tag-step-squeezes`, `data.saved-tags-kept`, `quality.no-other-change`
