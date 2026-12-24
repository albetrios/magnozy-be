import { isDeepStrictEqual } from 'node:util';
import { AUTOMATION_MESSAGES_MAX_COUNT } from './automation.constants.js';
import { uploadPublicIdsOf } from './automation-message-version.util.js';
import type { AutomationSteps } from './automation-steps.dto.js';
import type { AutomationMessagePlaces } from './automation.types.js';

type ListMessages = NonNullable<AutomationSteps['messages']>;
type ListMessage = ListMessages[number];

/** One message of each list that are the same message, by index. */
interface MessagePair {
  stored: number;
  merged: number;
}

/** From this likeness on, two messages are read as one that was edited (0 — nothing alike, 1 — equal). */
const SAME_MESSAGE_LIKENESS = 0.5;

/** From this share of a removed message's own content in an edited one on, that one is it. */
const MOVED_CONTENT_SHARE = 0.5;

/** Finds the words of a text in any language. */
const WORD_SEGMENTER = new Intl.Segmenter('en', { granularity: 'word' });

/** The likeness of two messages with the same content but of another kind: still the same message. */
const OTHER_KIND_FACTOR = 0.6;

/** An unchanged message counts more than any number of edited ones (a list has at most 10). */
const UNCHANGED_WEIGHT = 100;

/** Two sums closer than this are the same sum. */
const WEIGHT_TOLERANCE = 1e-9;

/** The fields of a message that say when it goes, not what it says. */
const TIMING_FIELDS: ReadonlySet<string> = new Set(['kind', 'wait_minutes', 'condition']);

/** The fields that point at something (a file, a post, a link): the same one or another, never "close". */
const REFERENCE_FIELD = /(?:^|_)(?:upload_id|media_id|url)$/;

/** Every text and every reference a message holds, in all its versions. */
function contentOf(message: ListMessage): { words: string[]; references: string[] } {
  const words: string[] = [];
  const references: string[] = [];
  const collect = ({ field, value }: { field: string; value: unknown }): void => {
    if (typeof value === 'string') {
      (REFERENCE_FIELD.test(field) ? references : words).push(value);
    } else if (Array.isArray(value)) {
      for (const entry of value) collect({ field, value: entry });
    } else if (typeof value === 'object' && value !== null) {
      for (const [key, entry] of Object.entries(value)) collect({ field: key, value: entry });
    }
  };
  for (const [field, value] of Object.entries(message)) {
    if (!TIMING_FIELDS.has(field)) collect({ field, value });
  }
  return { words, references };
}

/** Each pair of neighbouring characters of a text, whatever its case and spacing. */
function characterPairsOf(words: readonly string[]): string[] {
  const text = words.join(' ').toLowerCase().replaceAll(/\s+/g, ' ').trim();
  const characters = [...text];
  if (characters.length < 2) return characters;
  return characters.slice(1).map((character, index) => `${characters[index]}${character}`);
}

/** How much two lists share, order aside: 1 — everything, 0 — nothing; `null` — both are empty. */
function sharedPart({
  left,
  right,
}: {
  left: readonly string[];
  right: readonly string[];
}): number | null {
  if (left.length + right.length === 0) return null;
  const counts = new Map<string, number>();
  for (const entry of left) counts.set(entry, (counts.get(entry) ?? 0) + 1);
  let shared = 0;
  for (const entry of right) {
    const count = counts.get(entry) ?? 0;
    if (count === 0) continue;
    counts.set(entry, count - 1);
    shared += 1;
  }
  return (2 * shared) / (left.length + right.length);
}

/** How alike two messages are, 0 to 1: their words first, then their files and links, then the kind. */
function likenessOf({ stored, merged }: { stored: ListMessage; merged: ListMessage }): number {
  const before = contentOf(stored);
  const after = contentOf(merged);
  const words = sharedPart({
    left: characterPairsOf(before.words),
    right: characterPairsOf(after.words),
  });
  const references = sharedPart({ left: before.references, right: after.references });
  let likeness = words ?? references ?? 0;
  if (words !== null && references !== null) likeness = 0.75 * words + 0.25 * references;
  return stored.kind === merged.kind ? likeness : likeness * OTHER_KIND_FACTOR;
}

/** How alike every stored message is to every edited one: {@link UNCHANGED_WEIGHT}, or 0 to 1. */
function likenessesOf({
  stored,
  merged,
}: {
  stored: ListMessages;
  merged: ListMessages;
}): number[][] {
  return stored.map((before) =>
    merged.map((after) =>
      isDeepStrictEqual(before, after)
        ? UNCHANGED_WEIGHT
        : likenessOf({ stored: before, merged: after }),
    ),
  );
}

/**
 * The pairs that keep their order, with the most weight in all: the unchanged messages first, then
 * the edited ones most alike. Of two equally good stored messages the later one is taken, so
 * whoever waits for either still has a message to get.
 */
function pairsInOrder({
  likenesses,
  mergedCount,
}: {
  likenesses: number[][];
  mergedCount: number;
}): MessagePair[] {
  const weightOf = ({ stored, merged }: MessagePair) => {
    const likeness = likenesses[stored]?.[merged] ?? 0;
    return likeness >= SAME_MESSAGE_LIKENESS ? likeness : 0;
  };
  // `best[i][j]`: the most weight from stored i and merged j on (at most 10 × 10).
  const best = Array.from({ length: likenesses.length + 1 }, () =>
    new Array<number>(mergedCount + 1).fill(0),
  );
  const bestAt = ({ stored, merged }: MessagePair) => best[stored]?.[merged] ?? 0;
  const bestAfterPair = ({ stored, merged }: MessagePair) => {
    const weight = weightOf({ stored, merged });
    return weight === 0 ? 0 : weight + bestAt({ stored: stored + 1, merged: merged + 1 });
  };
  for (let stored = likenesses.length - 1; stored >= 0; stored -= 1) {
    for (let merged = mergedCount - 1; merged >= 0; merged -= 1) {
      (best[stored] as number[])[merged] = Math.max(
        bestAfterPair({ stored, merged }),
        bestAt({ stored: stored + 1, merged }),
        bestAt({ stored, merged: merged + 1 }),
      );
    }
  }
  const pairs: MessagePair[] = [];
  let stored = 0;
  let merged = 0;
  while (stored < likenesses.length && merged < mergedCount) {
    const total = bestAt({ stored, merged }) - WEIGHT_TOLERANCE;
    const isStoredLeftOut = bestAt({ stored: stored + 1, merged }) >= total;
    const isPair =
      weightOf({ stored, merged }) === UNCHANGED_WEIGHT ||
      (!isStoredLeftOut && bestAfterPair({ stored, merged }) >= total);
    if (isPair) pairs.push({ stored, merged });
    if (isPair || isStoredLeftOut) stored += 1;
    if (isPair || !isStoredLeftOut) merged += 1;
  }
  return pairs;
}

/**
 * The same pairs, but as many messages after an edit as before it, between two unchanged ones, are
 * read in order — plain edits — unless another reading is more alike in all.
 */
function withPlainEditsInOrder({
  likenesses,
  pairs,
  mergedCount,
}: {
  likenesses: number[][];
  pairs: readonly MessagePair[];
  mergedCount: number;
}): MessagePair[] {
  const likeness = ({ stored, merged }: MessagePair) => likenesses[stored]?.[merged] ?? 0;
  const sumOf = (some: readonly MessagePair[]) =>
    some.reduce((sum, pair) => sum + likeness(pair), 0);
  const read: MessagePair[] = [];
  let previous: MessagePair = { stored: -1, merged: -1 };
  for (const unchanged of [
    ...pairs.filter((pair) => likeness(pair) === UNCHANGED_WEIGHT),
    { stored: likenesses.length, merged: mergedCount },
  ]) {
    const { stored: storedBefore, merged: mergedBefore } = previous;
    const count = unchanged.stored - storedBefore - 1;
    const between = pairs.filter(
      ({ stored }) => stored > storedBefore && stored < unchanged.stored,
    );
    const inOrder = Array.from({ length: count }, (_value, index) => ({
      stored: storedBefore + 1 + index,
      merged: mergedBefore + 1 + index,
    }));
    const isPlainEdit =
      count === unchanged.merged - mergedBefore - 1 &&
      sumOf(inOrder) + WEIGHT_TOLERANCE >= sumOf(between);
    read.push(...(isPlainEdit ? inOrder : between), unchanged);
    previous = unchanged;
  }
  read.pop();
  const pairedStored = new Set(read.map((pair) => pair.stored));
  const pairedMerged = new Set(read.map((pair) => pair.merged));
  // Not a plain edit when one of the two reads like a message left without a pair (moved).
  const isMoved = (pair: MessagePair) =>
    (likenesses[pair.stored] ?? []).some(
      (alike, merged) => alike >= SAME_MESSAGE_LIKENESS && !pairedMerged.has(merged),
    ) ||
    likenesses.some(
      (row, stored) =>
        (row[pair.merged] ?? 0) >= SAME_MESSAGE_LIKENESS && !pairedStored.has(stored),
    );
  return read.filter((pair) => likeness(pair) >= SAME_MESSAGE_LIKENESS || !isMoved(pair));
}

/** Adds the messages the edit moved: the most alike pair of what is left, again and again. */
function addMovedPairs({
  likenesses,
  indexes,
}: {
  likenesses: number[][];
  indexes: Array<number | null>;
}): void {
  const candidates = likenesses
    .flatMap((row, stored) => row.map((likeness, merged) => ({ stored, merged, likeness })))
    .filter(({ likeness }) => likeness >= SAME_MESSAGE_LIKENESS)
    // Of equally alike ones the later stored first, as in `pairsInOrder`.
    .sort((left, right) => right.likeness - left.likeness || right.stored - left.stored);
  for (const { stored, merged } of candidates) {
    if (indexes[stored] === null && !indexes.includes(merged)) indexes[stored] = merged;
  }
}

/**
 * Pairs what is left between two pairs in order, in order — a message rewritten from the ground up.
 * With more stored than edited ones left, the later stored are the edited and the earlier the removed.
 */
function addRewrittenPairs({
  anchors,
  indexes,
  mergedCount,
}: {
  anchors: readonly MessagePair[];
  indexes: Array<number | null>;
  mergedCount: number;
}): void {
  let previous: MessagePair = { stored: -1, merged: -1 };
  for (const anchor of [...anchors, { stored: indexes.length, merged: mergedCount }]) {
    const stored = indexes.flatMap((merged, index) =>
      merged === null && index > previous.stored && index < anchor.stored ? [index] : [],
    );
    const merged = Array.from({ length: mergedCount }, (_value, index) => index).filter(
      (index) => index > previous.merged && index < anchor.merged && !indexes.includes(index),
    );
    const removedCount = Math.max(stored.length - merged.length, 0);
    stored.slice(removedCount).forEach((index, position) => {
      indexes[index] = merged[position] ?? null;
    });
    previous = anchor;
  }
}

/** The words of a message, each once, whatever their case; also of a language written without spaces. */
function wordsOf(message: ListMessage): Set<string> {
  const text = contentOf(message).words.join(' ').toLowerCase();
  return new Set(
    [...WORD_SEGMENTER.segment(text)].flatMap(({ segment }) =>
      /[^\s\p{P}]/u.test(segment) ? [segment] : [],
    ),
  );
}

/** Whether two words are the same one, a small typo aside. */
function isSameWord({ left, right }: { left: string; right: string }): boolean {
  if (left === right) return true;
  const alike = sharedPart({
    left: characterPairsOf([left]),
    right: characterPairsOf([right]),
  });
  return (alike ?? 0) > SAME_MESSAGE_LIKENESS;
}

/** The part of the wanted entries that is there, a longer one counting more: 0 — nothing, 1 — all. */
function partThere({
  wanted,
  isThere,
}: {
  wanted: readonly string[];
  isThere: (entry: string) => boolean;
}): number {
  const lengthOf = (entries: readonly string[]) => entries.join('').length;
  return wanted.length === 0 ? 0 : lengthOf(wanted.filter(isThere)) / lengthOf(wanted);
}

/**
 * Whether an edited message, read as `before` edited, now holds what sets the `removed` one apart:
 * at least half of the words `before` does not have, or of the files and links. A small typo is no
 * matter; what `before` said already is no sign of the other.
 */
function isRemovedContentMovedInto({
  removed,
  before,
  after,
}: {
  removed: ListMessage;
  before: ListMessage;
  after: ListMessage;
}): boolean {
  const beforeWords = wordsOf(before);
  const beforeReferences = new Set(contentOf(before).references);
  const newWordsOf = (message: ListMessage) =>
    [...wordsOf(message)].filter((word) => !beforeWords.has(word));
  const newReferencesOf = (message: ListMessage) =>
    contentOf(message).references.filter((reference) => !beforeReferences.has(reference));
  const afterWords = newWordsOf(after);
  const afterReferences = newReferencesOf(after);
  const words = partThere({
    wanted: newWordsOf(removed),
    isThere: (word) => afterWords.some((right) => isSameWord({ left: word, right })),
  });
  const references = partThere({
    wanted: newReferencesOf(removed),
    isThere: (reference) => afterReferences.includes(reference),
  });
  return Math.max(words, references) >= MOVED_CONTENT_SHARE;
}

/**
 * Gives a stored message left without a place the edited one that now holds its content, though that
 * one reads more like an earlier message: the edit removed the earlier and put its words or its link
 * into the later. Read the other way round, whoever waits for the later one would get nothing of it.
 */
function keepLaterMessages({
  stored,
  merged,
  indexes,
}: {
  stored: ListMessages;
  merged: ListMessages;
  indexes: Array<number | null>;
}): void {
  for (let later = stored.length - 1; later > 0; later -= 1) {
    if (indexes[later] !== null) continue;
    for (let earlier = later - 1; earlier >= 0; earlier -= 1) {
      const index = indexes[earlier] ?? null;
      if (index === null) continue;
      const isMoved = isRemovedContentMovedInto({
        removed: stored[later] as ListMessage,
        before: stored[earlier] as ListMessage,
        after: merged[index] as ListMessage,
      });
      if (!isMoved) continue;
      indexes[later] = index;
      indexes[earlier] = null;
      break;
    }
  }
}

/** Whether every stored message is still in the edited list exactly as it was (moved, nothing else). */
function isEveryMessageUnchanged({
  stored,
  merged,
}: {
  stored: ListMessages;
  merged: ListMessages;
}): boolean {
  const left = [...merged];
  return stored.every((message) => {
    const index = left.findIndex((candidate) => isDeepStrictEqual(candidate, message));
    if (index < 0) return false;
    left.splice(index, 1);
    return true;
  });
}

/**
 * Where an edit put each stored list message (fix-lane-thirteen-edge-cases #2, D21, D22): its new
 * number, or that it was removed. `null` when every stored message keeps its place.
 *
 * @remarks
 * - **Algorithm:** a message has no id, so the two lists are compared. First the pairs that keep
 *   their order: the unchanged (deep-equal) messages, then the edited ones, by how alike they are
 *   (words, files and links, kind) — so a removal and a typo fixed in the same save are told apart.
 *   Then the messages the edit also moved. What is left between two pairs pairs in order (a rewritten
 *   message). **In doubt the later stored message is the one kept**: whoever waits for either then
 *   still gets it, while the other reading would leave the later one's people with nothing. So an
 *   edited message that took over the content of a removed later one is that later one, however much
 *   it reads like an earlier one.
 * - **An edit that only reorders** (every stored message still there, unchanged) is read by position,
 *   as a run counts its messages: every place keeps its number.
 * - **Failure modes:** none. **Side effects:** none — pure.
 */
export function automationMessagePlaces({
  stored,
  merged,
}: {
  stored: ListMessages;
  merged: ListMessages;
}): AutomationMessagePlaces | null {
  const mergedCount = merged.length;
  const likenesses = likenessesOf({ stored, merged });
  const pairs = pairsInOrder({ likenesses, mergedCount });
  const isReordered = pairs.length < stored.length;
  if (isReordered && isEveryMessageUnchanged({ stored, merged })) return null;
  const anchors = withPlainEditsInOrder({ likenesses, pairs, mergedCount });
  const indexes = new Array<number | null>(stored.length).fill(null);
  for (const pair of anchors) indexes[pair.stored] = pair.merged;
  addMovedPairs({ likenesses, indexes });
  addRewrittenPairs({ anchors, indexes, mergedCount });
  keepLaterMessages({ stored, merged, indexes });
  if (indexes.every((index, position) => index === position)) return null;
  return {
    numbers: indexes.map((index) => (index === null ? null : index + 1)),
    messages: merged.map((message) => ({
      kind: message.kind,
      hasPicture:
        message.kind === 'text' && uploadPublicIdsOf({ message, versionNumber: 1 }).length > 0,
    })),
  };
}

/**
 * The number, after an edit, of the message a person goes on with who waited for message
 * `messageNumber` before it and got every one before that: the first message still in the list she
 * did not get, else one the edit added after all she got; `null` — nothing is left for her.
 *
 * @remarks
 * Pure. With the order kept that is the message itself, or a removed one's next kept one. With the
 * order changed too it is the earliest one she still misses; the ones she already got after it are
 * passed over as the run comes to them. A message the edit added before one she got was never on its
 * way to her: a new opening message is not sent to someone at the end.
 */
export function nextMessageNumber({
  places,
  messageNumber,
  passedNumbers = [],
}: {
  places: Pick<AutomationMessagePlaces, 'numbers'> & { messages: readonly unknown[] };
  messageNumber: number;
  /** Later messages she already got (after an earlier edit that moved them), by their stored number. */
  passedNumbers?: readonly number[];
}): number | null {
  const waited = places.numbers.filter(
    (number, index): number is number =>
      number !== null && index + 1 >= messageNumber && !passedNumbers.includes(index + 1),
  );
  if (waited.length > 0) return Math.min(...waited);
  const lastGot = Math.max(
    0,
    ...places.numbers.map((number, index) =>
      index + 1 < messageNumber || passedNumbers.includes(index + 1) ? (number ?? 0) : 0,
    ),
  );
  const added = places.messages.findIndex(
    (_message, index) => index + 1 > lastGot && !places.numbers.includes(index + 1),
  );
  return added < 0 ? null : added + 1;
}

/**
 * Whether a run's list message was removed by a live edit (fix-lane-thirteen-edge-cases #2): its row
 * is kept for the history under a number no list has, above {@link AUTOMATION_MESSAGES_MAX_COUNT}.
 */
export function isRemovedMessageNumber(messageNumber: number | null): boolean {
  return messageNumber !== null && messageNumber > AUTOMATION_MESSAGES_MAX_COUNT;
}
