import { describe, expect, it } from 'vitest';
import {
  contactTagSpellings,
  isContactTagLengthAllowed,
  contactTagText,
  isContactTagLookAlike,
} from '@/domains/app/sub-domains/contact/contact-tag-spelling.util.js';

/** The one tag-name spacing rule and the spellings a filter value matches (fix-lane-nine-edge-cases C4, D14, #56). */
describe('contact tag spelling', () => {
  it.each([
    ['sale  2026', 'sale 2026'],
    [' Sale,\t 2026 ', 'Sale 2026'],
    ['a\n\u00A0b', 'a b'],
    ['VIP', 'VIP'],
    [',', ''],
  ])('contactTagText(%j) → %j', (value, expected) => {
    expect(contactTagText(value)).toBe(expected);
  });

  it('spells a value as typed and single-spaced, each once, never empty', () => {
    expect(contactTagSpellings('sale  2026')).toEqual(['sale  2026', 'sale 2026']);
    expect(contactTagSpellings('sale 2026')).toEqual(['sale 2026']);
    expect(contactTagSpellings(',')).toEqual([',']);
  });
});

/** One tag per word whatever its hidden Unicode spelling (fix-audience-tags-notes-and-filters TG1, bug 9). */
describe('contact tag spelling: one Unicode form', () => {
  const composedCafe = 'caf\u00E9 lover';
  const decomposedCafe = 'cafe\u0301 lover';
  // The Hindi letter za: one sign, or ja and the nukta sign — the composed form is the two signs.
  const singleSignZaruri = '\u095B\u0930\u0942\u0930\u0940';
  const composedZaruri = '\u091C\u093C\u0930\u0942\u0930\u0940';

  it.each([
    [decomposedCafe, composedCafe],
    [composedCafe, composedCafe],
    ['nai\u0308ve fan', 'na\u00EFve fan'],
    [singleSignZaruri, composedZaruri],
    [composedZaruri, composedZaruri],
    ['\u{1F337} VIP', '\u{1F337} VIP'],
    ['\u0639\u0645\u064A\u0644', '\u0639\u0645\u064A\u0644'],
  ])('contactTagText(%j) → %j', (value, expected) => {
    expect(contactTagText(value)).toBe(expected);
  });

  it('spells a value in every form a stored tag may have, whichever form is typed', () => {
    expect(contactTagSpellings(decomposedCafe)).toEqual([decomposedCafe, composedCafe]);
    expect(contactTagSpellings(composedCafe)).toEqual([composedCafe, decomposedCafe]);
    expect(contactTagSpellings(singleSignZaruri).sort()).toEqual(
      [singleSignZaruri, composedZaruri].sort(),
    );
    expect(contactTagSpellings(composedZaruri).sort()).toEqual(
      [singleSignZaruri, composedZaruri].sort(),
    );
  });

  it.each([
    ['\u1EBF', '\u00EA\u0301'],
    ['\u1ED9', '\u00F4\u0323'],
  ])('finds a letter with two marks stored partly composed: %s', (letter, partly) => {
    expect(partly.normalize('NFC')).toBe(letter);
    expect(contactTagSpellings(`ti${letter}ng`)).toContain(`ti${partly}ng`);
    expect(contactTagSpellings(`ti${partly}ng`)).toContain(`ti${letter}ng`);
  });

  it('finds a tag typed with every tone apart, as a Windows Vietnamese keyboard does', () => {
    const composed = 'kh\u00E1ch m\u1EDBi';
    const tonesApart = 'kha\u0301ch m\u01A1\u0301i';
    expect(contactTagSpellings(composed)).toContain(tonesApart);
    expect(contactTagSpellings(tonesApart)).toContain(composed);
  });

  it('counts 50 characters on the typed or the composed form', () => {
    expect(isContactTagLengthAllowed('e\u0301'.repeat(50))).toBe(true);
    expect(isContactTagLengthAllowed('e\u0301'.repeat(51))).toBe(false);
    expect(isContactTagLengthAllowed('a'.repeat(50))).toBe(true);
    expect(isContactTagLengthAllowed('')).toBe(false);
  });

  it('keeps a plain tag, an emoji and an Arabic tag at one spelling', () => {
    for (const value of ['vip', '\u{1F337} VIP', '\u0639\u0645\u064A\u0644']) {
      expect(contactTagSpellings(value)).toEqual([value]);
    }
  });

  it('reads a name stored in the other form as a look-alike', () => {
    expect(isContactTagLookAlike(decomposedCafe)).toBe(true);
    expect(isContactTagLookAlike(singleSignZaruri)).toBe(true);
    expect(isContactTagLookAlike(composedCafe)).toBe(false);
  });
});
