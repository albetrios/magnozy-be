import { describe, expect, it } from 'vitest';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';

describe('omitUndefined', () => {
  it('drops undefined values and keeps every other value, null and falsy ones included', () => {
    expect(omitUndefined({ a: 1, b: undefined, c: null, d: 0, e: '', f: false })).toEqual({
      a: 1,
      c: null,
      d: 0,
      e: '',
      f: false,
    });
  });

  it('keeps a request-supplied __proto__ key as data, never as the prototype', () => {
    const record = JSON.parse('{"__proto__": {"polluted": true}, "name": "x"}') as Record<
      string,
      unknown
    >;

    const result = omitUndefined(record);

    expect(Object.getPrototypeOf(result)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
    expect(Object.hasOwn(result, '__proto__')).toBe(true);
    expect(Object.entries(result)).toContainEqual(['name', 'x']);
  });
});
