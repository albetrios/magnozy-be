import { describe, expect, it } from 'vitest';
import {
  cleanStorableJson,
  cleanStorableText,
  hasNulCharacter,
} from '@/shared/utils/text/storable-text.util.js';

const NUL = '\u0000';
const LONE_HIGH_SURROGATE = '\ud83d';
const LONE_LOW_SURROGATE = '\ude00';
const REPLACEMENT_CHARACTER = '�';

/**
 * Text Postgres can store (launch D53): `text` and `jsonb` refuse NUL and lone surrogates, and one
 * such character in a provider's payload would fail the whole insert.
 */
describe('cleanStorableText', () => {
  it('drops every NUL', () => {
    expect(cleanStorableText(`${NUL}a${NUL}${NUL}b${NUL}`)).toBe('ab');
  });

  it('replaces each lone surrogate with U+FFFD, as String.prototype.toWellFormed does', () => {
    expect(cleanStorableText(`a${LONE_HIGH_SURROGATE}b${LONE_LOW_SURROGATE}`)).toBe(
      `a${REPLACEMENT_CHARACTER}b${REPLACEMENT_CHARACTER}`,
    );
    expect(cleanStorableText(`${LONE_LOW_SURROGATE}${LONE_HIGH_SURROGATE}`)).toBe(
      `${REPLACEMENT_CHARACTER}${REPLACEMENT_CHARACTER}`,
    );
  });

  it('keeps a whole pair, a NUL between its halves included', () => {
    expect(cleanStorableText('hi 😀')).toBe('hi 😀');
    expect(cleanStorableText(`${LONE_HIGH_SURROGATE}${NUL}${LONE_LOW_SURROGATE}`)).toBe('😀');
  });

  it.each(['', 'Price please?', 'નમસ્તે', 'line\nbreak\ttab', REPLACEMENT_CHARACTER])(
    'leaves %j as it is',
    (text) => {
      expect(cleanStorableText(text)).toBe(text);
    },
  );
});

describe('cleanStorableJson', () => {
  it('cleans every string at any depth, object keys included, and leaves the other values', () => {
    const value = {
      [`field${NUL}`]: `comments${NUL}`,
      value: {
        id: 12,
        is_echo: false,
        none: null,
        texts: [`a${NUL}`, [`b${LONE_HIGH_SURROGATE}`], { [`k${LONE_LOW_SURROGATE}`]: 'c' }],
      },
    };

    expect(cleanStorableJson(value)).toEqual({
      field: 'comments',
      value: {
        id: 12,
        is_echo: false,
        none: null,
        texts: ['a', [`b${REPLACEMENT_CHARACTER}`], { [`k${REPLACEMENT_CHARACTER}`]: 'c' }],
      },
    });
  });

  it.each([[undefined], [null], [7], [true]])('returns %j as it is', (value) => {
    expect(cleanStorableJson(value)).toBe(value);
  });

  it('never changes the value it was given', () => {
    const value = { text: `a${NUL}`, list: [`b${NUL}`] };
    const before = structuredClone(value);
    cleanStorableJson(value);
    expect(value).toEqual(before);
  });

  it('keeps a key named __proto__ an own property, never the prototype', () => {
    const cleaned = cleanStorableJson(JSON.parse('{"__proto__":{"polluted":"yes"}}')) as object;
    expect(Object.getPrototypeOf(cleaned)).toBe(Object.prototype);
    expect(Object.hasOwn(cleaned, '__proto__')).toBe(true);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });
});

/** The check every request text goes through before it reaches Postgres (bugs #6, #13, #17, #33, #35). */
describe('hasNulCharacter', () => {
  it.each([NUL, `a${NUL}`, `${NUL}b`, `team${NUL}name`])('finds the NUL in %j', (text) => {
    expect(hasNulCharacter(text)).toBe(true);
  });

  it('finds a NUL at any depth of a JSON value, object keys included', () => {
    expect(hasNulCharacter(['a', ['b', `c${NUL}`]])).toBe(true);
    expect(hasNulCharacter({ properties: { plan: `gold${NUL}` } })).toBe(true);
    expect(hasNulCharacter({ [`key${NUL}`]: 'value' })).toBe(true);
  });

  it.each([
    [''],
    ['Price please?'],
    ['\u200b\u200b\u200b'],
    [LONE_HIGH_SURROGATE],
    [7],
    [true],
    [null],
    [undefined],
    [{ list: ['a', { b: 'c' }], count: 2 }],
  ])('finds none in %j', (value) => {
    expect(hasNulCharacter(value)).toBe(false);
  });

  it('walks a value nested far deeper than the call stack without throwing (no 500)', () => {
    const nested = (leaf: unknown): unknown => {
      let value: unknown = leaf;
      for (let level = 0; level < 100_000; level += 1) value = [value];
      return value;
    };
    expect(hasNulCharacter({ properties: { plan: nested('gold') } })).toBe(false);
    expect(hasNulCharacter({ properties: { plan: nested(`gold${NUL}`) } })).toBe(true);
  });
});
