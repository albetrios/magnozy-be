import { CONTACT_TAG_MAX_LENGTH } from './contact.constants.js';

/**
 * A run of white space in a tag name: spaces, tabs, line breaks, a no-break space, U+FEFF (`\s`).
 * Global, so it is for `replaceAll` only — `test` / `exec` would carry `lastIndex` between calls.
 */
export const TAG_NAME_WHITE_SPACE_RUN = /\s+/gu;

/**
 * The Indian letters Unicode holds as one sign but never composes (its composition exclusions): the
 * Devanagari, Bengali, Gurmukhi and Odia letters with a dot below. Their composed form (NFC) is two
 * signs — the letter and the dot — so a tag typed with the one sign is in neither the composed nor
 * the decomposed form of its name.
 */
const SINGLE_SIGN_LETTERS: readonly string[] = [
  ...'\u0958\u0959\u095A\u095B\u095C\u095D\u095E\u095F',
  ...'\u09DC\u09DD\u09DF',
  ...'\u0A33\u0A36\u0A59\u0A5A\u0A5B\u0A5E',
  ...'\u0B5C\u0B5D',
];

/** The text with each letter of {@link SINGLE_SIGN_LETTERS} as its one sign; `text` is composed. */
function withSingleSignLetters(text: string): string {
  return SINGLE_SIGN_LETTERS.reduce(
    (spelled, letter) => spelled.replaceAll(letter.normalize('NFC'), letter),
    text,
  );
}

/** The five Vietnamese tone marks: grave, acute, tilde, hook above, dot below. */
const TONE_MARK = /[\u0300\u0301\u0303\u0309\u0323]/u;

/**
 * The composed text with every tone a sign of its own and any other mark kept on its letter, as a
 * Windows Vietnamese keyboard types it: "ớ" as ơ and an acute, "á" as a and an acute.
 */
function withTonesApart(composed: string): string {
  return Array.from(composed, (character) => {
    const signs = Array.from(character.normalize('NFD'));
    const tone = signs.find((sign) => TONE_MARK.test(sign));
    if (tone === undefined || signs.length === 1) return character;
    return (
      signs
        .filter((sign) => sign !== tone)
        .join('')
        .normalize('NFC') + tone
    );
  }).join('');
}

/** What the API docs say of one tag a filter names ({@link isContactTagLengthAllowed}). */
export const CONTACT_TAG_FILTER_DESCRIPTION = `One tag, 1–${CONTACT_TAG_MAX_LENGTH} characters as typed or in composed form; an accented letter matches however it was typed.`;

/**
 * Whether a tag value a filter names is 1–50 characters long — as typed, or in its composed form: a
 * decomposed "é" is two characters of the typed text and one of the tag's name
 * (fix-audience-tags-notes-and-filters TG1).
 */
export function isContactTagLengthAllowed(value: string): boolean {
  return (
    value.length >= 1 &&
    Math.min(value.length, value.normalize('NFC').length) <= CONTACT_TAG_MAX_LENGTH
  );
}

/**
 * The one rule of a tag name's text (fix-lane-nine-edge-cases C4, D12; fix-tag-inner-spaces TS1–TS3,
 * D7 — both bug 56; fix-audience-tags-notes-and-filters TG1, bug 9): the name in composed Unicode
 * form (NFC), so "café" is one tag whether its é was typed as one sign or as e and an accent; then a
 * comma becomes a space, every run of white space becomes one space, the ends are trimmed —
 * `" Sale,\t 2026 "` → `"Sale 2026"`, so `sale  2026` and `sale 2026` are one tag. Case is kept; an
 * invisible character that is not white space (U+200B) stays as typed. Shared by
 * `contactTagNameSchema` in `contact.dto.ts` (a name the team types — its 1–50 characters are
 * counted on this text), `normalizeContactTag` / `contactTagKey` in `contact.validator.ts` (a name
 * the server writes, and the key a contact's tags are compared by) and an automation's tag list.
 */
export function contactTagText(value: string): string {
  return value
    .normalize('NFC')
    .replaceAll(',', ' ')
    .replaceAll(TAG_NAME_WHITE_SPACE_RUN, ' ')
    .trim();
}

/**
 * The stored spellings one tag value a filter names can match: as typed, and as {@link contactTagText}
 * saves it today (fix-lane-nine-edge-cases C4, D14), each also in the Unicode forms a tag saved
 * before the composed-form rule may have — composed, decomposed (NFD), with the Indian letters
 * that are one sign and with the tone marks apart (fix-audience-tags-notes-and-filters TG1, D4) — deduplicated, never empty. A tag
 * saved before the one-space rule keeps its run of spaces (`sale  2026`), so a value naming it still
 * finds those contacts and the ones tagged since (`sale 2026`); either form of "café" finds the
 * holders of both. The one rule of every tag match on `contacts.tags`: the segment `tags` condition,
 * the contact list's `tags` and the inbox's `tag` — not a tag route's job (a catalog row's delete,
 * rename or merge), which reads its name as stored.
 */
export function contactTagSpellings(value: string): string[] {
  const spellings = [value, contactTagText(value)].flatMap((spaced) => {
    const composed = spaced.normalize('NFC');
    return [
      spaced,
      composed,
      spaced.normalize('NFD'),
      withSingleSignLetters(composed),
      withTonesApart(composed),
    ];
  });
  return [...new Set(spellings)].filter((spelling) => spelling !== '');
}

/**
 * A look-alike tag name (fix-lane-nine-edge-cases D13, #56): one {@link contactTagText} would
 * change — `sale  2026`, saved before the one-space rule, or "café" with its accent as a sign of its
 * own, saved before the composed-form rule (fix-audience-tags-notes-and-filters TG1). Every name the
 * team types (routes 20 and 21, the tag create and rename) goes through that rule in the schema, so
 * a look-alike only comes from a stored catalog row. Every tag route's job (delete, rename, merge —
 * marked `isTagRoute`) selects and removes its name exactly as stored, so neither twin touches the
 * other; a job queued before that marker counts as one when its tag is a look-alike.
 */
export function isContactTagLookAlike(name: string): boolean {
  return contactTagText(name) !== name;
}
