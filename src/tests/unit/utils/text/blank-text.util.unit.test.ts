import { describe, expect, it } from 'vitest';
import { isBlankText } from '@/shared/utils/text/blank-text.util.js';

const ZERO_WIDTH_SPACE = '\u200b';
const ZERO_WIDTH_NON_JOINER = '\u200c';
const ZERO_WIDTH_JOINER = '\u200d';
const WORD_JOINER = '\u2060';
const BYTE_ORDER_MARK = '\ufeff';
const SOFT_HYPHEN = '\u00ad';

/**
 * The one "is this text empty?" check (bug #7): a team name of three zero-width spaces showed an
 * empty-looking name because the trim removed only whitespace.
 */
describe('isBlankText', () => {
  it.each([
    ['empty text', ''],
    ['spaces, tabs and line breaks', ' \t\n\r '],
    ['no-break spaces', '\u00a0\u202f\u3000'],
    ['three zero-width spaces', ZERO_WIDTH_SPACE.repeat(3)],
    ['the zero-width joiners', `${ZERO_WIDTH_NON_JOINER}${ZERO_WIDTH_JOINER}`],
    ['a word joiner', WORD_JOINER],
    ['a byte order mark', BYTE_ORDER_MARK],
    ['a soft hyphen', SOFT_HYPHEN],
    ['the direction marks', '\u200e\u200f\u202a\u202c'],
    ['a variation selector', '\ufe0f'],
    ['a Hangul filler', '\u3164'],
    ['a braille pattern blank', '\u2800'],
    ['control characters that draw nothing', '\u0001\u0001\u0001'],
    ['C1 control characters', '\u0081\u0081\u007f'],
    [
      'a mix with whitespace',
      ` ${ZERO_WIDTH_SPACE}\t${WORD_JOINER} ${BYTE_ORDER_MARK}${SOFT_HYPHEN} `,
    ],
  ])('reads %s as blank', (_label, text) => {
    expect(isBlankText(text)).toBe(true);
  });

  it.each([
    ['a letter', 'a'],
    ['a letter between zero-width spaces', `${ZERO_WIDTH_SPACE}a${ZERO_WIDTH_SPACE}`],
    ['an emoji joined with a zero-width joiner', `👩${ZERO_WIDTH_JOINER}💻`],
    ['a heart with its variation selector', '❤️'],
    ['a word with a soft hyphen in it', `co${SOFT_HYPHEN}operative`],
    ['a dot', '.'],
    ['a NUL — refused on its own, never read as empty', '\u0000'],
    ['a NUL among zero-width spaces', `${ZERO_WIDTH_SPACE}\u0000${ZERO_WIDTH_SPACE}`],
  ])('reads %s as not blank', (_label, text) => {
    expect(isBlankText(text)).toBe(false);
  });

  it('stays linear on a long blank run followed by a visible character', () => {
    const text = `${ZERO_WIDTH_SPACE.repeat(200_000)}x`;
    const startedAt = performance.now();
    expect(isBlankText(text)).toBe(false);
    expect(performance.now() - startedAt).toBeLessThan(1_000);
  });
});
