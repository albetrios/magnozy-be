import { AUTOMATION_MESSAGES_MAX_COUNT } from '@/domains/app/sub-domains/automation/automation.constants.js';
import {
  isRemovedMessageNumber,
  nextMessageNumber,
} from '@/domains/app/sub-domains/automation/automation-message-places.util.js';
import type { ChannelMovedMessageSelection } from '@/domains/app/app.channel-ports.js';

/** Where the edit put the list messages. */
type MessagePlaces = ChannelMovedMessageSelection['places'];

/** One row of a run's list message, as far as a move reads it. */
export interface HeldListMessage {
  kind: string;
  status: string;
  channel: string | null;
}

/** The list messages of a run held at its list when a live edit moves them. */
export interface HeldListMessages {
  /** The message the run waits for. */
  awaitedNumber: number;
  /** The number of every list message it has a row of, the awaited one's too. */
  heldNumbers: readonly number[];
  /** The rows of the awaited message: a text and its picture are two. */
  awaited: readonly HeldListMessage[];
}

/** What a live edit changes on a run's list messages. */
export interface ListMessageMove {
  /** The message the run now waits for; `null` — nothing is left for her. */
  messageNumber: number | null;
  /** The rows that only get another number. */
  numbers: ReadonlyArray<{ from: number; to: number }>;
  /** The rows of the message the run waited for, when it is not the one it now waits for. */
  awaited: {
    number: number;
    /** The kinds of the rows that leave: cancelled while they wait, kept as they are otherwise. */
    removedKinds: readonly string[];
    removedNumber: number;
    /** The row that becomes the next message; written anew when that is a text with its picture. */
    becomes: { fromKind: string; kind: string; isWrittenAnew: boolean } | null;
  };
}

/** The awaited rows of a run, told apart. */
function awaitedRowsOf(awaited: readonly HeldListMessage[]) {
  const hasText = awaited.some((row) => row.kind === 'text');
  const isPicture = (row: HeldListMessage) => hasText && row.kind === 'image';
  const isWaiting = (row: HeldListMessage) => row.status === 'waiting';
  const waiting = awaited.find((row) => !isPicture(row) && isWaiting(row)) ?? null;
  return {
    /** The message itself, still to be sent. */
    waiting,
    /** It is being sent, or whether it went is not known. */
    isGoingOut:
      waiting === null &&
      awaited.some((row) => !isPicture(row) && ['sending', 'unknown'].includes(row.status)),
    hasWaitingPicture: awaited.some((row) => isPicture(row) && isWaiting(row)),
  };
}

/**
 * What the run waits for after the edit. A message on its way that is still in the list stays the one
 * she waits for; one on its way that was removed is followed by the next, and with none left the run
 * stands at the end of the list. `undefined` — the run is left as it is: its result ends the list.
 */
function nextNumberOf({
  held,
  places,
}: {
  held: HeldListMessages;
  places: MessagePlaces;
}): number | null | undefined {
  const { waiting, isGoingOut } = awaitedRowsOf(held.awaited);
  const own = places.numbers[held.awaitedNumber - 1] ?? null;
  if (isGoingOut && own !== null) return own;
  const next = nextMessageNumber({
    places,
    messageNumber: held.awaitedNumber,
    passedNumbers: held.heldNumbers.filter((number) => number > held.awaitedNumber),
  });
  if (next !== null || waiting !== null) return next;
  if (isGoingOut && places.messages.length < held.awaitedNumber) return undefined;
  return places.messages.length + 1;
}

/** What happens to the rows of the message she waited for when she goes on with another one. */
function replacedRowsOf({
  held,
  next,
  removedNumber,
}: {
  held: HeldListMessages;
  /** The edited list's message she goes on with; `null` — none. */
  next: MessagePlaces['messages'][number] | null;
  removedNumber: number;
}): ListMessageMove['awaited'] {
  const { waiting, hasWaitingPicture } = awaitedRowsOf(held.awaited);
  const allKinds = held.awaited.map((row) => row.kind);
  const rows = { number: held.awaitedNumber, removedNumber };
  if (waiting === null || next === null) return { ...rows, removedKinds: allKinds, becomes: null };
  // As `textPictureUploadIdOf`: only a plain DM takes the picture, a private reply is the text alone.
  const isWithPicture = next.hasPicture && waiting.channel === 'direct';
  const isWrittenAnew = isWithPicture && !hasWaitingPicture;
  const keptKinds = isWithPicture ? ['image', 'text'] : [waiting.kind];
  return {
    ...rows,
    removedKinds: isWrittenAnew ? allKinds : allKinds.filter((kind) => !keptKinds.includes(kind)),
    becomes: { fromKind: waiting.kind, kind: next.kind, isWrittenAnew },
  };
}

/**
 * What a live edit changes on the list messages of a run held at its list
 * (fix-lane-thirteen-edge-cases #2, D21–D23); `null` — nothing.
 *
 * @remarks
 * - **Algorithm:** the run goes on with `nextMessageNumber`; every row she got follows its message to
 *   its new number, or — removed, or left at the end by an older edit — takes a free number above the
 *   longest list. The row she waits for becomes the next message's when its own is not next: a
 *   removed text's picture leaves, and a next text with a picture is written anew as the two rows a
 *   save writes, the picture first.
 * - **Failure modes:** none. **Side effects:** none — pure.
 */
export function planListMessageMove({
  held,
  places,
}: {
  held: HeldListMessages;
  places: MessagePlaces;
}): ListMessageMove | null {
  const { awaitedNumber } = held;
  const messageNumber = nextNumberOf({ held, places });
  if (messageNumber === undefined) return null;
  if (messageNumber === null) {
    // Nothing is left for her: what waits is cancelled where it is, and her run ends.
    return {
      messageNumber,
      numbers: [],
      awaited: replacedRowsOf({ held, next: null, removedNumber: awaitedNumber }),
    };
  }
  let removedNumber = Math.max(AUTOMATION_MESSAGES_MAX_COUNT, ...held.heldNumbers);
  const nextRemovedNumber = () => {
    removedNumber += 1;
    return removedNumber;
  };
  const isOwn = places.numbers[awaitedNumber - 1] === messageNumber;
  const awaited =
    isOwn || held.awaited.length === 0
      ? { number: awaitedNumber, removedKinds: [], removedNumber: awaitedNumber, becomes: null }
      : replacedRowsOf({
          held,
          next: places.messages[messageNumber - 1] ?? null,
          removedNumber: nextRemovedNumber(),
        });
  const numbers = held.heldNumbers.flatMap((from) => {
    if (from === awaitedNumber) return [{ from, to: messageNumber }];
    if (isRemovedMessageNumber(from)) return [];
    return [{ from, to: places.numbers[from - 1] ?? nextRemovedNumber() }];
  });
  const changed = numbers.filter(({ from, to }) => from !== to);
  const isUnchanged =
    messageNumber === awaitedNumber &&
    changed.length === 0 &&
    awaited.becomes === null &&
    awaited.removedKinds.length === 0;
  return isUnchanged ? null : { messageNumber, numbers: changed, awaited };
}
