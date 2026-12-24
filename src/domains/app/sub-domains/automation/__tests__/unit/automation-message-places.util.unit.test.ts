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

  // The later message's edit takes over words or the link of the removed one: she who waits for the
  // later one would be left with nothing if it were read as the removed one, edited.
  const LINK = 'https://example.com/guide';

  it.each([
    [
      'its link moved into the next',
      [WELCOME, 'Here is your guide: https://example.com/a', 'Here is your course'],
      [WELCOME, 'Here is your course: https://example.com/a'],
      ['1', '[2]', '2'],
    ],
    [
      'its last words moved into the next',
      [WELCOME, 'Part one is here', 'Part two'],
      [WELCOME, 'Part two is here'],
      ['1', '[2]', '2'],
    ],
    [
      'one digit apart',
      [WELCOME, 'Part 1 is here', 'Part 2'],
      [WELCOME, 'Part 2 is here now'],
      ['1', '[2]', '2'],
    ],
    [
      'the whole of it put before the next',
      [WELCOME, `Download the guide here: ${LINK}`, 'Enjoy!'],
      [WELCOME, `Download the guide here: ${LINK} Enjoy!`],
      ['1', '[2]', '2'],
    ],
    [
      'the same, a typo of the next fixed too',
      [WELCOME, `Download the guide here: ${LINK}`, 'Enjoi!'],
      [WELCOME, `Download the guide here: ${LINK} Enjoy!`],
      ['1', '[2]', '2'],
    ],
    [
      'the whole of it put before the next, written without spaces',
      [WELCOME, '请点击这里下载免费指南，祝您愉快', '再见'],
      [WELCOME, '请点击这里下载免费指南，祝您愉快，再见'],
      ['1', '[2]', '2'],
    ],
    [
      'the same, before a message that stays',
      [WELCOME, `Download the guide here: ${LINK}`, 'Enjoy!', GOODBYE],
      [WELCOME, `Download the guide here: ${LINK} Enjoy!`, GOODBYE],
      ['1', '[2]', '2', '3'],
    ],
    [
      'the last one put into the one two before it',
      [WELCOME, `Download the guide here: ${LINK}`, OFFER, 'Enjoy!'],
      [WELCOME, `Download the guide here: ${LINK} Enjoy!`, OFFER],
      // She who waits for the third gets the last one's words on the way, then the third.
      ['1', '[2]', '[2]', '2'],
    ],
  ])('removed, %s: the later one is kept', (_case, stored, merged, expected) => {
    expect(placesOf(stored, merged)).toEqual(expected);
  });

  it.each([
    // The words it shares with the edited one stood in that one before.
    ['Download the guide here. Enjoy!', 'Enjoy!', 'Download the free guide here. Enjoy!'],
    // One small word in common is no sign of it.
    ['Here is the guide', 'Thank you for the offer', 'Here is the guide for bread'],
    ['Option A is here', 'Option B', 'Option A is here: the best choice'],
    [GUIDE, OFFER, `${GUIDE} Use it on the weekend.`],
    // Long texts share many letters, not their words.
    [
      GUIDE,
      `${OFFER} Write to me when you have a question about the lessons or the price.`,
      `${GUIDE} It takes about two hours, and most people have flour, water and salt in their kitchen.`,
    ],
  ])(
    'the last one removed, "%s" edited, nothing of "%s" in it: it is not sent again',
    (...texts) => {
      const [before, last, edited] = texts;
      expect(placesOf([WELCOME, before, last], [WELCOME, edited])).toEqual(['1', '2', '-']);
    },
  );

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
    // The last one's picture put on the message before it: she who waits for it still gets it.
    expect(
      nextOf({
        stored: [text(WELCOME), text(GUIDE), image(picture)],
        merged: [text(WELCOME), text(GUIDE, picture)],
      }),
    ).toEqual(['1', '[2]', '2']);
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

  // Every edit of four messages into up to three: each kept, edited, new, gone, or edited with the
  // words of the removed one before it, in any order. What she got is known from the texts, not from the answer.
  it('whatever the edit: nobody ends with nothing, or gets one again, while a message she never got is left', () => {
    const texts = [WELCOME, GUIDE, OFFER, GOODBYE];
    /** Each text an edit may save, the stored message it is (`null` — new), and whose words it took. */
    const choices: Array<{ text: string; origin: number | null; borrowed?: number }> = [
      ...texts.map((text, index) => ({ text, origin: index + 1 })),
      ...texts.map((text, index) => ({ text: `${text} Edited.`, origin: index + 1 })),
      ...texts.slice(1).map((text, index) => ({
        text: `${texts[index]} ${text}`,
        origin: index + 2,
        borrowed: index + 1,
      })),
      { text: 'Zzz', origin: null },
      { text: 'Yyy', origin: null },
    ];
    const stored = list(...texts);
    let checked = 0;
    for (let code = 0; code < choices.length ** 3 * 3; code += 1) {
      const picked = [0, 1, 2]
        .slice(0, (code % 3) + 1)
        .map(
          (place) =>
            choices[
              Math.floor(code / 3 / choices.length ** place) % choices.length
            ] as (typeof choices)[number],
        );
      const origins = picked.map(({ origin }) => origin);
      const known = origins.filter((origin) => origin !== null);
      // The same message twice, or its words in two of them: which of the two is it?
      const sources = picked.flatMap(({ origin, borrowed }) =>
        [origin, borrowed ?? null].filter((source) => source !== null),
      );
      if (new Set(sources).size < sources.length) continue;
      const places = automationMessagePlaces({
        stored,
        merged: list(...picked.map(({ text }) => text)),
      });
      if (places === null) continue;
      const kept = places.numbers.filter((number) => number !== null);
      expect(new Set(kept).size).toBe(kept.length);
      for (let waits = 1; waits <= stored.length; waits += 1) {
        checked += 1;
        const next = nextMessageNumber({ places, messageNumber: waits });
        const nextOrigin = next === null ? null : (origins[next - 1] ?? null);
        const edit = `${origins.join(', ')} | ${picked.map(({ text }) => text).join(' / ')}`;
        if (known.some((origin) => origin >= waits)) {
          expect(next, `waits for ${waits}, nothing left: ${edit}`).not.toBeNull();
        }
        if (nextOrigin !== null) {
          expect(nextOrigin, `waits for ${waits}, again: ${edit}`).toBeGreaterThanOrEqual(waits);
        }
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('a number above the longest list is a removed message', () => {
    expect([null, 1, 10, 11].map(isRemovedMessageNumber)).toEqual([false, false, false, true]);
  });
});
