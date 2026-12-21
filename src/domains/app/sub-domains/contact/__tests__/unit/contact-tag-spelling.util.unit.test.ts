import { describe, expect, it } from 'vitest';
import {
  contactTagSpellings,
  contactTagText,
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
