import { describe, expect, it } from 'vitest';
import { planListMessageMove } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message-move.util.js';

/** What a live edit changes on one run's list messages (fix-lane-thirteen-edge-cases #2, R4 #2). */
describe('planListMessageMove', () => {
  const text = { kind: 'text', hasPicture: false };
  const withPicture = { kind: 'text', hasPicture: true };
  const waiting = { kind: 'text', status: 'waiting', channel: 'direct' };
  const upTo = (count: number) => Array.from({ length: count }, (_value, index) => index + 1);
  const STAYS = { removedKinds: [], becomes: null };

  it('a full list of ten with one removed: her message moves down, the removed one gets a free number', () => {
    expect(
      planListMessageMove({
        held: { awaitedNumber: 10, heldNumbers: upTo(10), awaited: [waiting] },
        places: { numbers: [...upTo(8), null, 9], messages: upTo(9).map(() => text) },
      }),
    ).toMatchObject({
      messageNumber: 9,
      numbers: [
        { from: 9, to: 11 },
        { from: 10, to: 9 },
      ],
      awaited: STAYS,
    });
  });

  it('numbers of earlier removals are left, the next one is free after them', () => {
    expect(
      planListMessageMove({
        held: { awaitedNumber: 3, heldNumbers: [1, 2, 3, 11, 12], awaited: [waiting] },
        places: { numbers: [null, 1, 2], messages: [text, text] },
      })?.numbers,
    ).toEqual([
      { from: 1, to: 13 },
      { from: 2, to: 1 },
      { from: 3, to: 2 },
    ]);
  });

  it('she waited for the removed one: its row becomes the next, or is written anew with a picture', () => {
    const held = { awaitedNumber: 2, heldNumbers: [1, 2], awaited: [waiting] };
    const removed = (next: typeof text) => ({ numbers: [1, null, 2], messages: [text, next] });
    expect(planListMessageMove({ held, places: removed(text) })).toMatchObject({
      messageNumber: 2,
      numbers: [],
      awaited: {
        removedKinds: [],
        becomes: { fromKind: 'text', kind: 'text', isWrittenAnew: false },
      },
    });
    expect(planListMessageMove({ held, places: removed(withPicture) })).toMatchObject({
      messageNumber: 2,
      awaited: {
        number: 2,
        removedKinds: ['text'],
        removedNumber: 11,
        becomes: { fromKind: 'text', kind: 'text', isWrittenAnew: true },
      },
    });
  });

  it('nothing on it changes: nothing to write', () => {
    expect(
      planListMessageMove({
        held: { awaitedNumber: 1, heldNumbers: [1], awaited: [waiting] },
        places: { numbers: [1, null, 2], messages: [text, text] },
      }),
    ).toBeNull();
  });

  it('the removed one is on its way: she stands before the next one, which no row has yet', () => {
    const sending = { ...waiting, status: 'sending' };
    expect(
      planListMessageMove({
        held: { awaitedNumber: 2, heldNumbers: [1, 2], awaited: [sending] },
        places: { numbers: [1, null, 2], messages: [text, text] },
      }),
    ).toMatchObject({
      messageNumber: 2,
      awaited: { removedKinds: ['text'], removedNumber: 11, becomes: null },
    });
    // The last one: its result ends the list as it is.
    expect(
      planListMessageMove({
        held: { awaitedNumber: 2, heldNumbers: [1, 2], awaited: [sending] },
        places: { numbers: [1, null], messages: [text] },
      }),
    ).toBeNull();
  });

  it('only what she already got is left: nothing to wait for', () => {
    expect(
      planListMessageMove({
        held: { awaitedNumber: 1, heldNumbers: [1, 2], awaited: [waiting] },
        places: { numbers: [null, 1], messages: [text] },
      }),
    ).toMatchObject({ messageNumber: null, numbers: [], awaited: { removedKinds: ['text'] } });
  });
});
