import { z } from 'zod';
import { SLUG_REGEX } from '@/shared/constants/index.js';
import { isBlankText } from '@/shared/utils/text/blank-text.util.js';
import { hasNulCharacter } from '@/shared/utils/text/storable-text.util.js';

/** The field message of a request text that carries a NUL (U+0000). */
const NUL_CHARACTER_MESSAGE_KEY = 'errors:validation.nulCharacter';

/**
 * A request string Postgres can store as sent: a NUL (U+0000) anywhere is a field-level `400`
 * (`errors:validation.nulCharacter`); nothing is trimmed. For text kept exactly as typed — a message
 * body, a draft step, a URL, a WebAuthn field — and the base of {@link trimmedString}.
 *
 * @remarks
 * - **Why:** Postgres refuses NUL in `text` (SQLSTATE `22021`) and `jsonb` (`22P05`); without this
 *   the insert failed and the request answered a `500`.
 * - **Notes:** a ZodString, so callers chain `.min()` / `.max()` / `.regex()` as on `z.string()`.
 */
export function storableString(): z.ZodString {
  return z.string().refine((value) => !hasNulCharacter(value), {
    message: NUL_CHARACTER_MESSAGE_KEY,
  });
}

/**
 * Any JSON value Postgres can store — no NUL (U+0000) in any string of it, object keys included, at
 * any depth: for a free-form value a service checks later (a contact property value) or a record
 * kept as `jsonb`.
 */
export function storableJsonValue(): z.ZodUnknown {
  return z.unknown().refine((value) => !hasNulCharacter(value), {
    message: NUL_CHARACTER_MESSAGE_KEY,
  });
}

/** `value` trimmed at both ends, or `''` when it shows nothing ({@link isBlankText}). */
function trimmedOrEmpty(value: string): string {
  return isBlankText(value) ? '' : value.trim();
}

/**
 * A {@link storableString} trimmed at both ends, so `"  value  "` becomes `"value"`; a value made
 * only of whitespace and invisible characters (three U+200B, a lone U+FEFF) becomes `''`, so a
 * chained `.min(1)` refuses it.
 *
 * @remarks
 * - **Notes:** only a value that shows nothing is emptied — real text keeps every invisible character
 *   inside it (the joiner of a 👩‍💻 emoji). A NUL is refused, never stripped.
 */
export function trimmedString(): z.ZodString {
  return storableString().overwrite(trimmedOrEmpty);
}

/**
 * A {@link trimmedString} of `min`–`max` characters; `min: 1` refuses a blank value (whitespace and
 * invisible characters only).
 */
export function trimmedStringMinMax({ min, max }: { min: number; max: number }): z.ZodString {
  return trimmedString().min(min).max(max);
}

const GMAIL_DOMAINS = ['gmail.com', 'googlemail.com'] as const;

/**
 * Trimmed email (lowercased for canonical storage).
 * Gmail and Googlemail addresses may not use "+" in the local part (plus addressing not allowed).
 */
export function trimmedEmail(): z.ZodType<string> {
  return z
    .string()
    .trim()
    .toLowerCase()
    .max(255)
    .pipe(z.email())
    .refine(
      (email) => {
        const atIndex = email.indexOf('@');
        if (atIndex === -1) return true;
        const localPart = email.slice(0, atIndex);
        const domain = email.slice(atIndex + 1);
        const isGmailDomain = GMAIL_DOMAINS.includes(domain as (typeof GMAIL_DOMAINS)[number]);
        if (!isGmailDomain) return true;
        return !localPart.includes('+');
      },
      { message: 'errors:validation.gmailPlusAddressing' },
    );
}

/**
 * Trimmed slug matching SLUG_REGEX (lowercase alphanumeric and hyphens).
 * Declared as ZodType<string> because .regex() returns ZodEffects.
 */
export function trimmedSlug(): z.ZodType<string> {
  return z
    .string()
    .trim()
    .min(1)
    .max(100)
    .regex(SLUG_REGEX, 'Slug must be lowercase alphanumeric and hyphens only');
}

/** `text` without its leading hyphens — a linear scan, no backtracking regex. */
function withoutLeadingHyphens(text: string): string {
  let start = 0;
  while (start < text.length && text[start] === '-') start += 1;
  return text.slice(start);
}

/** `text` without its trailing hyphens — a linear scan, no backtracking regex. */
function withoutTrailingHyphens(text: string): string {
  let end = text.length;
  while (end > 0 && text[end - 1] === '-') end -= 1;
  return text.slice(0, end);
}

/**
 * Makes a kebab slug matching SLUG_REGEX from free text: `"Café Ölberg & Co."` → `cafe-olberg-co`.
 *
 * @remarks
 * Accents are folded (NFKD, combining marks dropped), letters lowercased, every run of other
 * characters becomes one hyphen, and leading/trailing hyphens go; the result is cut to `maxLength`
 * without leaving a trailing hyphen. Text with no Latin letter or digit gives `''` — the caller
 * supplies its own fallback.
 */
export function slugFromText({ text, maxLength }: { text: string; maxLength: number }): string {
  const hyphenated = text
    .normalize('NFKD')
    .replace(/\p{M}+/gu, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-');
  return withoutTrailingHyphens(withoutLeadingHyphens(hyphenated).slice(0, maxLength));
}

/**
 * `text` without ONE leading `@` — how an Instagram name is written (`@ana_shop` → `ana_shop`); an
 * `@` anywhere else (`ana@shop.com`), and a second leading one (`@@ana` → `@ana`), stay as typed.
 *
 * @remarks
 * The one place a leading `@` is dropped (fix-lane-nine-edge-cases C2): a typed search or username
 * filter reads it through {@link dropLeadingAtAndSpaces} (the searches after their length check, so
 * the length rule reads the typed text; the username filters before theirs); a handle schema and a
 * stored display name, shown or written as a bare username, go through it directly.
 */
export function dropLeadingAt(text: string): string {
  return text.startsWith('@') ? text.slice(1) : text;
}

/**
 * `text` without ONE leading `@` and the spaces after it (`@ ana` → `ana`) — a typed search or
 * username filter as an Instagram name is written; an `@` anywhere else, and the spaces inside, stay
 * as typed (leading spaces go too: the fields read already-trimmed text). When another `@` would lead
 * what is left (`@@ana`, `@ @ana`), nothing is dropped: no Instagram name holds an `@`.
 *
 * @remarks
 * {@link dropLeadingAt}, then `trimStart` (fix-lane-nine-edge-cases C2, #57, #65): the one read of
 * the contacts `q` and `username` filter, the segment `username` condition and the inbox `q`. `@` and
 * `@ ` alone read as empty, so the field's own length rule refuses them. It is idempotent — what it
 * returns never leads with an `@` it would drop — so a stored filter or segment tree, re-read
 * through the same schema, reads the same text (never `@@ana` → `@ana` → `ana`).
 */
export function dropLeadingAtAndSpaces(text: string): string {
  const typed = text.trimStart();
  const dropped = dropLeadingAt(typed).trimStart();
  return dropped.startsWith('@') ? typed : dropped;
}

/** Escapes SQL LIKE wildcards (`%`, `_`, `\`) in user-provided search terms. */
export function escapeLikePattern(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
}

/**
 * audit R13: returns false when a client-supplied storage object key contains a path-traversal
 * segment (`..`) or any ASCII control character (`\x00`–`\x1f`). S3 treats keys as opaque literals
 * (so traversal is not exploitable on the bucket today) and confirmed-upload keys are owner-bound by
 * exact match — but rejecting traversal here makes the no-traversal invariant explicit rather than
 * incidental, so it survives any future consumer that derives a path or normalizes the key.
 */
export function isTraversalFreeStorageKey(key: string): boolean {
  return !(key.includes('..') || [...key].some((char) => char.charCodeAt(0) <= 0x1f));
}
