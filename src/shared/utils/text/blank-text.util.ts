import { hasNulCharacter } from '@/shared/utils/text/storable-text.util.js';

/**
 * A value that draws nothing: only whitespace (`\s` — spaces, tabs, line breaks, no-break spaces,
 * U+FEFF), Unicode's default-ignorable characters (U+00AD soft hyphen, U+034F, U+115F–U+1160 and
 * U+3164 Hangul fillers, U+180B–U+180F, U+200B–U+200F zero-width space / non-joiner / joiner and the
 * direction marks, U+202A–U+202E, U+2060–U+206F word joiner and the invisible operators,
 * U+FE00–U+FE0F variation selectors, U+FFA0, the U+E0000 tags…), the control characters
 * (`\p{Cc}`: U+0001–U+001F, U+007F–U+009F; U+0000 is excluded by `isBlankText` itself) and U+2800
 * braille pattern blank — or nothing at all. One class repeated between anchors: linear, no
 * backtracking.
 */
const BLANK_TEXT_PATTERN = /^[\s\p{Cc}\p{Default_Ignorable_Code_Point}\u2800]*$/u;

/**
 * True when `text` shows nothing to a reader: empty, or made only of whitespace and invisible
 * characters (zero-width space, zero-width joiner, word joiner, U+FEFF, soft hyphen, control
 * characters such as U+0001 or U+0081, …) — the one "is this text empty?" check of every name,
 * title and message the API takes.
 *
 * @remarks
 * - **Algorithm:** one anchored test of `BLANK_TEXT_PATTERN` over the whole value; a single
 *   visible character anywhere makes the text not blank.
 * - **Failure modes:** none.
 * - **Side effects:** none.
 * - **Notes:** a check, never a strip — text with anything visible keeps every invisible character
 *   inside it (the joiner of a 👩‍💻 emoji, a soft hyphen in a long word). `trimmedString()` in
 *   `validation.util.ts` reads a blank value as empty, so its `.min(1)` refuses three U+200B. U+0000
 *   is not blank: `hasNulCharacter` in `storable-text.util.ts` refuses it on its own.
 */
export function isBlankText(text: string): boolean {
  return !hasNulCharacter(text) && BLANK_TEXT_PATTERN.test(text);
}
