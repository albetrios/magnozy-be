import { fillInstagramName } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.js';

/** `{username}` as a saved reply writes it (SR6). */
const USERNAME_PLACEHOLDER = /\{username\}/g;

/** `{first_name}` as a saved reply writes it (SR6), and the composer's own `{name}`. */
const FIRST_NAME_PLACEHOLDER = /\{(?:first_name|name)\}/g;

/** The first word of a full name, or `null` when there is none. */
export function firstNameOf(fullName: string | null): string | null {
  const first = fullName?.trim().split(/\s+/)[0] ?? '';
  return first.length > 0 ? first : null;
}

/**
 * Fills a saved reply's `{first_name}` (her first name, else her username) and `{username}` (her
 * username) — routes-final § 3 SR6, through the composer's `{name}` filler, so an empty value is
 * left out with the space or punctuation around it tidied and a long value is cut to fit `maxBytes`.
 *
 * @remarks
 * Pure. `{username}` is filled first (an Instagram username holds no braces), then `{first_name}`
 * and a literal `{name}` (the composer's own placeholder) together with her first name — last, so
 * text from her name is never read as a placeholder, and her name goes in as written: `$'`, `$&`
 * and the like stay plain text (fix-lane-two-edge-cases NM1, D15).
 */
export function fillSavedReplyPlaceholders({
  text,
  fullName,
  username,
  maxBytes,
}: {
  text: string;
  fullName: string | null;
  username: string | null;
  maxBytes: number;
}): string {
  const withUsername = fillInstagramName({
    text,
    name: username,
    limit: { maxBytes },
    placeholder: USERNAME_PLACEHOLDER,
  });
  return fillInstagramName({
    text: withUsername,
    name: firstNameOf(fullName) ?? username,
    limit: { maxBytes },
    placeholder: FIRST_NAME_PLACEHOLDER,
  });
}
