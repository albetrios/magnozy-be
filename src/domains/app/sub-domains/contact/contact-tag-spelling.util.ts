/**
 * A run of white space in a tag name: spaces, tabs, line breaks, a no-break space, U+FEFF (`\s`).
 * Global, so it is for `replaceAll` only — `test` / `exec` would carry `lastIndex` between calls.
 */
export const TAG_NAME_WHITE_SPACE_RUN = /\s+/gu;

/**
 * The one spacing rule of a tag name (fix-lane-nine-edge-cases C4, D12): a comma becomes a space,
 * every run of white space becomes one space, the ends are trimmed — `" Sale,\t 2026 "` →
 * `"Sale 2026"`, so `sale  2026` and `sale 2026` are one tag. Case is kept; an invisible character
 * that is not white space (U+200B) stays as typed. Shared by `contactTagNameSchema` in
 * `contact.dto.ts` (a name the team types), `normalizeContactTag` / `contactTagKey` in
 * `contact.validator.ts` (a name the server writes, and the key a contact's tags are compared by)
 * and an automation's tag list.
 */
export function contactTagText(value: string): string {
  return value.replaceAll(',', ' ').replaceAll(TAG_NAME_WHITE_SPACE_RUN, ' ').trim();
}

/**
 * The stored spellings one tag value a filter names can match: as typed, and as {@link contactTagText}
 * saves it today (fix-lane-nine-edge-cases C4, D14) — deduplicated, never empty. A tag saved before
 * the one-space rule keeps its run of spaces (`sale  2026`), so a value naming it still finds those
 * contacts and the ones tagged since (`sale 2026`). The one rule of every tag match on
 * `contacts.tags`: the segment `tags` condition, the contact list's `tags` and the inbox's `tag`.
 */
export function contactTagSpellings(value: string): string[] {
  return [...new Set([value, contactTagText(value)])].filter((spelling) => spelling !== '');
}
