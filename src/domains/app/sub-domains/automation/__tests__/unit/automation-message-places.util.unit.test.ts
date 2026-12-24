import { describe, expect, it } from 'vitest';
import {
  automationMessagePlaces,
  isRemovedMessageNumber,
  nextMessageNumber,
} from '@/domains/app/sub-domains/automation/automation-message-places.util.js';
import type { AutomationSteps } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';

type ListMessages = NonNullable<AutomationSteps['messages']>;

/**
 * Where a live edit leaves the people waiting for each list message
 * (fix-lane-thirteen-edge-cases #2, D21, D22).
 */
describe('automationMessagePlaces', () => {
  const list = (...texts: string[]) =>
    texts.map((text) => ({ kind: 'text', wait_minutes: 0, text }) as const);

  /**
   * What each person waiting goes on with, by the message she waited for: its new number, in brackets
   * when that is another message than hers, `-` for nothing left.
   */
  const nextOf = ({ stored, merged }: { stored: ListMessages; merged: ListMessages }) => {
    const places = automationMessagePlaces({ stored, merged });
    if (places === null) return null;
    return places.numbers.map((own, index) => {
      const next = nextMessageNumber({ places, messageNumber: index + 1 });
      if (next === null) return '-';
      return next === own ? `${next}` : `[${next}]`;
    });
  };
  const placesOf = (stored: string[], merged: string[]) =>
    nextOf({ stored: list(...stored), merged: list(...merged) });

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
    // A new opening message was never on its way to whoever got the later ones.
    ['the last one, a new one first', ['a', 'b', 'c'], ['x', 'a', 'b'], ['2', '3', '-']],
    // Never read by position: she who waits for the third got the first already.
    ['one, the others reordered', ['a', 'b', 'c'], ['c', 'a'], ['[1]', '[1]', '1']],
  ])('removed %s', (_case, stored, merged, expected) => {
    expect(placesOf(stored, merged)).toEqual(expected);
  });

  // R4 #2 a): a removal and an edit in the same save.
  const WELCOME = 'Hi! Thank you for writing to us.';
  const GUIDE = 'Here is your free guide to baking bread at home.';
  const OFFER = 'Our course starts on Monday, use the code BREAD for a discount.';
  const GOODBYE = 'See you soon!';

  it.each([
    [
      'the middle one, a typo fixed in the next',
      [WELCOME, GUIDE, OFFER],
      [WELCOME, 'Our course starts on Monday, use the code BREAD for the discount.'],
      ['1', '[2]', '2'],
    ],
    [
      'the last one, a typo fixed in the one before',
      [WELCOME, GUIDE, OFFER],
      [WELCOME, 'Here is your free guide to baking good bread at home.'],
      ['1', '2', '-'],
    ],
    [
      'two apart, a typo fixed in the one between',
      [WELCOME, GUIDE, OFFER, GOODBYE],
      [WELCOME, 'Our course starts on Tuesday, use the code BREAD for a discount.'],
      ['1', '[2]', '2', '-'],
    ],
    [
      'the first one, both others edited and a new one at the end',
      [WELCOME, GUIDE, OFFER],
      [`${GUIDE} Enjoy!`, `${OFFER} Hurry!`, GOODBYE],
      ['[1]', '1', '2'],
    ],
    [
      'the first one, the others swapped and one of them edited',
      [WELCOME, GUIDE, OFFER],
      [`${OFFER} Hurry!`, GUIDE],
      ['[1]', '[1]', '1'],
    ],
  ])('removed %s: the edited message is still itself', (_case, stored, merged, expected) => {
    expect(placesOf(stored, merged)).toEqual(expected);
  });

  it('an edit like none of them: whoever waits for any of the removed ones still gets it', () => {
    expect(placesOf([WELCOME, GUIDE, OFFER], [WELCOME, 'Zzz'])).toEqual(['1', '[2]', '2']);
    expect(placesOf([WELCOME, GUIDE, OFFER], ['Zzz'])).toEqual(['[1]', '[1]', '1']);
  });

  it('as many messages as before are plain edits, read in order', () => {
    expect(placesOf(['Message A', 'Message B'], ['Message A now', 'Message B now'])).toBeNull();
    expect(placesOf([WELCOME, GUIDE, OFFER], [WELCOME, `${GUIDE} Enjoy!`, 'Zzz'])).toBeNull();
    expect(placesOf([WELCOME, GUIDE, OFFER], ['Zzz', 'Yyy', 'Xxx'])).toBeNull();
  });

  it('reads the kind, the picture and the links beside the words', () => {
    const picture = 'upl_a1b2c3d4e5f6g7h8i9j0k';
    const otherPicture = 'upl_k1b2c3d4e5f6g7h8i9j0a';
    const image = (upload_id: string) => ({ kind: 'image', wait_minutes: 0, upload_id }) as const;
    const text = (words: string, image_upload_id?: string) =>
      ({
        kind: 'text',
        wait_minutes: 0,
        text: words,
        ...(image_upload_id === undefined ? {} : { image_upload_id }),
      }) as const;
    // The picture message stays, only its wait is new.
    expect(
      nextOf({
        stored: [text(WELCOME), image(picture), image(otherPicture)],
        merged: [text(WELCOME), { ...image(picture), wait_minutes: 5 }],
      }),
    ).toEqual(['1', '2', '-']);
    // The same words, told apart by the picture.
    expect(
      nextOf({
        stored: [text(WELCOME, picture), text(WELCOME, otherPicture)],
        merged: [{ ...text(WELCOME, picture), wait_minutes: 5 }],
      }),
    ).toEqual(['1', '-']);
    // The same words in another kind of message.
    expect(
      nextOf({
        stored: [text(WELCOME), text(GUIDE), text(OFFER)],
        merged: [
          text(WELCOME),
          { kind: 'quick_replies', wait_minutes: 0, text: OFFER, replies: [] },
        ],
      }),
    ).toEqual(['1', '[2]', '2']);
  });

  it('says what the edited list holds: each kind, and whether a text has a picture', () => {
    const places = automationMessagePlaces({
      stored: list('a', 'b', 'c'),
      merged: [
        ...list('a'),
        { kind: 'text', wait_minutes: 0, text: 'c', image_upload_id: 'upl_a1b2c3d4e5f6g7h8i9j0k' },
      ],
    });
    expect(places?.messages).toEqual([
      { kind: 'text', hasPicture: false },
      { kind: 'text', hasPicture: true },
    ]);
  });

  it('passes over what she already got after the message she waits for', () => {
    // An earlier edit put the first message she got after the one she waits for.
    const places = { numbers: [null, 1], messages: [{ kind: 'text', hasPicture: false }] } as const;
    expect(nextMessageNumber({ places, messageNumber: 1 })).toBe(1);
    expect(nextMessageNumber({ places, messageNumber: 1, passedNumbers: [2] })).toBeNull();
  });

  // Every edit of up to four messages into up to four, each kept, edited, new or gone, in any order.
  it('whatever the edit: nobody ends with nothing while a message she never got is left', () => {
    const texts = [WELCOME, GUIDE, OFFER, GOODBYE];
    const choices = [...texts, ...texts.map((text) => `${text} Edited.`), 'Zzz', 'Yyy'];
    const stored = list(...texts);
    let checked = 0;
    for (let code = 0; code < choices.length ** 3; code += 1) {
      const picked = [0, 1, 2].map(
        (place) => choices[Math.floor(code / choices.length ** place) % choices.length] as string,
      );
      const merged = list(...picked.slice(0, (code % 3) + 1));
      const places = automationMessagePlaces({ stored, merged });
      if (places === null) continue;
      const kept = places.numbers.filter((number) => number !== null);
      expect(new Set(kept).size).toBe(kept.length);
      for (let waits = 1; waits <= stored.length; waits += 1) {
        checked += 1;
        const got = places.numbers.slice(0, waits - 1);
        const missed = merged.map((_message, index) => index + 1).filter((n) => !got.includes(n));
        const next = nextMessageNumber({ places, messageNumber: waits });
        const lastGot = Math.max(0, ...got.map((number) => number ?? 0));
        const isStillHers = (number: number) => number > lastGot || places.numbers.includes(number);
        if (next === null) expect(missed.filter(isStillHers)).toEqual([]);
        else expect(missed.filter(isStillHers)).toContain(next);
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('a number above the longest list is a removed message', () => {
    expect([null, 1, 10, 11].map(isRemovedMessageNumber)).toEqual([false, false, false, true]);
  });
});
