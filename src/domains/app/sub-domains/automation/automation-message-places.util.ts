import { isDeepStrictEqual } from 'node:util';
import type { AutomationSteps } from './automation-steps.dto.js';
import type { AutomationMessagePlace } from './automation.types.js';

type ListMessages = NonNullable<AutomationSteps['messages']>;

/** The pairs (stored index, merged index) of the messages an edit left as they are, in order. */
function unchangedPairs({
  stored,
  merged,
}: {
  stored: ListMessages;
  merged: ListMessages;
}): Array<[number, number]> {
  // Longest common subsequence: `length[i][j]` over stored from i and merged from j (at most 10 × 10).
  const lengths = Array.from({ length: stored.length + 1 }, () =>
    new Array<number>(merged.length + 1).fill(0),
  );
  for (let i = stored.length - 1; i >= 0; i -= 1) {
    for (let j = merged.length - 1; j >= 0; j -= 1) {
      (lengths[i] as number[])[j] = isDeepStrictEqual(stored[i], merged[j])
        ? (lengths[i + 1]?.[j + 1] ?? 0) + 1
        : Math.max(lengths[i + 1]?.[j] ?? 0, lengths[i]?.[j + 1] ?? 0);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < stored.length && j < merged.length) {
    if (isDeepStrictEqual(stored[i], merged[j])) {
      pairs.push([i, j]);
      i += 1;
      j += 1;
    } else if ((lengths[i + 1]?.[j] ?? 0) >= (lengths[i]?.[j + 1] ?? 0)) i += 1;
    else j += 1;
  }
  return pairs;
}

/**
 * Each stored message's index in the edited list, `null` when the edit removed it: an unchanged
 * message is itself, and between two unchanged ones the others pair in order (an edited message).
 */
function newIndexes({
  stored,
  merged,
}: {
  stored: ListMessages;
  merged: ListMessages;
}): Array<number | null> {
  const indexes = new Array<number | null>(stored.length).fill(null);
  let storedFrom = 0;
  let mergedFrom = 0;
  for (const [i, j] of [
    ...unchangedPairs({ stored, merged }),
    [stored.length, merged.length] as [number, number],
  ]) {
    for (let step = 0; storedFrom + step < i && mergedFrom + step < j; step += 1) {
      indexes[storedFrom + step] = mergedFrom + step;
    }
    if (i < stored.length) indexes[i] = j;
    storedFrom = i + 1;
    mergedFrom = j + 1;
  }
  return indexes;
}

/** Whether the edit put a stored message somewhere else among the others (a move, not a removal). */
function hasMovedMessage({
  stored,
  merged,
  indexes,
}: {
  stored: ListMessages;
  merged: ListMessages;
  indexes: ReadonlyArray<number | null>;
}): boolean {
  const added = merged.filter((_message, index) => !indexes.includes(index));
  return stored.some(
    (message, index) =>
      indexes[index] === null && added.some((candidate) => isDeepStrictEqual(candidate, message)),
  );
}

/**
 * Where an edit leaves the people waiting for each stored list message (fix-lane-thirteen-edge-cases
 * #2, D21, D22): a kept message's own new place, a removed one's next kept message, or nothing when
 * no message is left for them. `null` when every stored message keeps its place.
 *
 * @remarks
 * - **Algorithm:** the unchanged messages (deep-equal, longest common subsequence) are found in both
 *   lists; the others pair in order between them, so an edited message is kept and a missing one is
 *   removed. An edit that only reorders is read by position, as a run counts its messages: every
 *   place still in the list keeps its number.
 * - **Failure modes:** none. **Side effects:** none — pure.
 */
export function automationMessagePlaces({
  stored,
  merged,
}: {
  stored: ListMessages;
  merged: ListMessages;
}): AutomationMessagePlace[] | null {
  const found = newIndexes({ stored, merged });
  const indexes = hasMovedMessage({ stored, merged, indexes: found })
    ? stored.map((_message, index) => (index < merged.length ? index : null))
    : found;
  if (indexes.every((index, position) => index === position)) return null;
  return indexes.map((index, position) => {
    const next = index ?? indexes.slice(position + 1).find((later) => later !== null) ?? null;
    return {
      number: position + 1,
      isKept: index !== null,
      next:
        next === null
          ? null
          : { number: next + 1, kind: (merged[next] as ListMessages[number]).kind },
    };
  });
}
