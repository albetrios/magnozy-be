import { describe, expect, it } from 'vitest';
import { automationMessagePlaces } from '@/domains/app/sub-domains/automation/automation-message-places.util.js';

/**
 * Where a live edit leaves the people waiting for each list message
 * (fix-lane-thirteen-edge-cases #2, D21, D22).
 */
describe('automationMessagePlaces', () => {
  const list = (...texts: string[]) =>
    texts.map((text) => ({ kind: 'text', wait_minutes: 0, text }) as const);

  /** Each stored message's new number, a removed one's `next` in brackets, `-` for nothing left. */
  const placesOf = (stored: string[], merged: string[]) =>
    automationMessagePlaces({ stored: list(...stored), merged: list(...merged) })?.map(
      ({ isKept, next }) => (next === null ? '-' : isKept ? `${next.number}` : `[${next.number}]`),
    ) ?? null;

  it.each([
    ['nothing changed', ['a', 'b'], ['a', 'b']],
    ['a message added at the end', ['a', 'b'], ['a', 'b', 'c']],
    ['words edited', ['a', 'b', 'c'], ['a', 'x', 'c']],
    ['only reordered: read by position', ['a', 'b', 'c'], ['a', 'c', 'b']],
    ['no message before the edit', [], ['a']],
  ])('%s: every message keeps its place', (_case, stored, merged) => {
    expect(placesOf(stored, merged)).toBeNull();
  });

  it.each([
    ['the last one', ['a', 'b', 'c'], ['a', 'b'], ['1', '2', '-']],
    ['a middle one', ['a', 'b', 'c'], ['a', 'c'], ['1', '[2]', '2']],
    ['the first one', ['a', 'b', 'c'], ['b', 'c'], ['[1]', '1', '2']],
    ['all', ['a', 'b'], [], ['-', '-']],
    ['a middle and the last one', ['a', 'b', 'c', 'd'], ['a', 'c'], ['1', '[2]', '2', '-']],
    ['a middle one, a later one edited', ['a', 'b', 'c'], ['b', 'x'], ['[1]', '1', '2']],
    ['a middle one, a new one at the end', ['a', 'b', 'c'], ['a', 'c', 'x'], ['1', '[2]', '2']],
    ['the last one, a new one first', ['a', 'b', 'c'], ['x', 'a', 'b'], ['2', '3', '-']],
    ['one, the others reordered: by position', ['a', 'b', 'c'], ['c', 'a'], ['1', '2', '-']],
  ])('removed %s', (_case, stored, merged, expected) => {
    expect(placesOf(stored, merged)).toEqual(expected);
  });
});
