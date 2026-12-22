/**
 * A run of white space in a tag name: spaces, tabs, line breaks, a no-break space, U+FEFF (`\s`).
 * Global, so it is for `replaceAll` only — `test` / `exec` would carry `lastIndex` between calls.
 */
export const TAG_NAME_WHITE_SPACE_RUN = /\s+/gu;

/**
 * The one spacing rule of a tag name (fix-lane-nine-edge-cases C4, D12; fix-tag-inner-spaces TS1–TS3,
 * D7 — both bug 56): a comma becomes a space,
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
 * `contacts.tags`: the segment `tags` condition, the contact list's `tags` and the inbox's `tag` —
 * not a tag route's job (a catalog row's delete, rename or merge), which reads its name as stored.
 */
export function contactTagSpellings(value: string): string[] {
  return [...new Set([value, contactTagText(value)])].filter((spelling) => spelling !== '');
}

/**
 * A look-alike tag name (fix-lane-nine-edge-cases D13, #56): one {@link contactTagText} would
 * change — `sale  2026`, saved before the one-space rule. Every name the team types (routes 20 and
 * 21, the tag create and rename) is spaced by the schema, so a look-alike only comes from a stored
 * catalog row. Every tag route's job (delete, rename, merge — marked `isTagRoute`) selects and
 * removes its name exactly as stored, so neither twin touches the other; a job queued before that
 * marker counts as one when its tag is a look-alike.
 */
export function isContactTagLookAlike(name: string): boolean {
  return contactTagText(name) !== name;
}
