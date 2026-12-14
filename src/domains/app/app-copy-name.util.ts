import { AUTOMATION_DUPLICATE_NAME_SUFFIX } from '@/domains/app/sub-domains/automation/automation.constants.js';

/** A high surrogate at the very end — half of a character that a cut by length split in two. */
const TRAILING_HIGH_SURROGATE = /[\uD800-\uDBFF]$/;

/**
 * The name of a copy in the app domain — the automation duplicate (AU15) and the broadcast
 * duplicate (feat-launch-ui-api-gaps 11.A-D4, D19): the source's name followed by the one suffix
 * `" (copy)"` ({@link AUTOMATION_DUPLICATE_NAME_SUFFIX}), the name cut so the whole fits
 * `maxLength`.
 *
 * @remarks
 * - **Algorithm:** keeps the first `maxLength − suffix length` UTF-16 units of `name` — one fewer
 *   when the cut would end on the first half of a surrogate pair, so an emoji is never split — then
 *   appends the suffix. A name that already fits is kept whole.
 * - **Failure modes:** none; a `maxLength` shorter than the suffix answers the suffix alone.
 * - **Side effects:** none.
 * - **Notes:** the suffix stays the automation's constant (D19 — "like automations"), so the two
 *   copies are always named alike.
 */
export function buildCopyName({ name, maxLength }: { name: string; maxLength: number }): string {
  const kept = name.slice(0, Math.max(0, maxLength - AUTOMATION_DUPLICATE_NAME_SUFFIX.length));
  return `${kept.replace(TRAILING_HIGH_SURROGATE, '')}${AUTOMATION_DUPLICATE_NAME_SUFFIX}`;
}
