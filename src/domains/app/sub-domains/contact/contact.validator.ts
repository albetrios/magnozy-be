import { INTERNATIONAL_PHONE_NUMBER_PATTERN } from '@/shared/constants/record-fields.constants.js';
import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { queryInstantRange } from '@/shared/utils/validation/record-fields.util.js';
import { dropLeadingAtAndSpaces } from '@/shared/utils/validation/validation.util.js';
import {
  type ContactAssignee,
  CONTACT_ACTIVITY_LIMIT_DEFAULT,
  CONTACT_EMAIL_MAX_LENGTH,
  CONTACT_EMAIL_NAME_PART_MAX_LENGTH,
  CONTACT_TAG_LIST_MAX_COUNT,
  CONTACT_TAG_MAX_LENGTH,
  CONTACT_TAGS_MAX_COUNT,
} from './contact.constants.js';
import {
  contactActivityQueryDto,
  contactAutomationOutcomesQueryDto,
  contactBulkActionBodyDto,
  contactBulkDeletionBodyDto,
  contactBulkFilterSchema,
  listContactTagsQueryDto,
  listContactsQueryDto,
  updateContactBodyDto,
} from './contact.dto.js';
import { contactTagText } from './contact-tag-spelling.util.js';
import type {
  ContactBulkActionInput,
  ContactFilter,
  ContactListQuery,
  ContactUpdateInput,
} from './contact.types.js';

/** The letters an email's name part may hold (P19): letters, digits and `._%+-`. */
const CONTACT_EMAIL_NAME_PART = /^[a-z0-9._%+-]+$/;

/** One label of an email's domain: 1–63 letters, digits or hyphens, a letter or digit at both ends. */
const CONTACT_EMAIL_DOMAIN_LABEL = /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/;

/** The last label of an email's domain: letters (two or more), or a punycode ending `xn--…`. */
const CONTACT_EMAIL_TOP_LEVEL_LABEL = /^(?:[a-z]{2,}|xn--[a-z0-9-]+)$/;

/** The separators a typed phone number may carry: spaces, dashes, dots and brackets (CT10). */
const PHONE_NUMBER_SEPARATORS = /[\s\-.()[\]]/g;

/** {@link INTERNATIONAL_PHONE_NUMBER_PATTERN}, compiled once. */
const INTERNATIONAL_PHONE_NUMBER = new RegExp(INTERNATIONAL_PHONE_NUMBER_PATTERN);

/** A boolean query flag as sent: the text `true` or `false`. */
type QueryFlagText = 'true' | 'false';

/** `true` / `false` query text as a boolean; absent stays `undefined`. */
function readQueryFlag(value: QueryFlagText | undefined): boolean | undefined {
  return value === undefined ? undefined : value === 'true';
}

/** The filter part of route 18's query and route 21's `filter`, as parsed. */
interface ParsedContactFilter {
  q?: string | undefined;
  tags?: string | undefined;
  tags_match?: ContactFilter['tagsMatch'];
  followers_min?: number | undefined;
  followers_max?: number | undefined;
  has_email?: QueryFlagText | undefined;
  has_phone?: QueryFlagText | undefined;
  is_following_account?: QueryFlagText | undefined;
  is_opted_out?: QueryFlagText | undefined;
  is_automations_paused?: QueryFlagText | undefined;
  came_in_via?: string | undefined;
  first_automation_id?: string | undefined;
  first_seen_from?: string | undefined;
  first_seen_to?: string | undefined;
  automation_id?: string | undefined;
  is_in_automation?: QueryFlagText | undefined;
  is_unread?: QueryFlagText | undefined;
  assignee?: ContactAssignee | undefined;
  is_window_open?: QueryFlagText | undefined;
  is_followed_by_account?: QueryFlagText | undefined;
  username?: string | undefined;
  in_any_automation?: QueryFlagText | undefined;
  conditions?: string | undefined;
}

/** A comma-separated list, each entry trimmed, repeats dropped; absent → empty. */
function splitList(value: string | undefined): string[] {
  return value === undefined ? [] : [...new Set(value.split(',').map((entry) => entry.trim()))];
}

/**
 * The parsed filters as the service reads them (CT12): lists split, flags as booleans, dates, the
 * tag mode and the follower range as sent (feat-audience CT5, CT6), the raw `conditions` text
 * (feat-audience CTC3) — the service parses it through the audience port — and `q` without one
 * leading `@` and the spaces after it (fix-lane-nine-edge-cases C2, #57): the schema checks `q` as
 * typed, so a stored filter keeps the typed text and every read drops the `@` the same way.
 */
export function readContactFilter(parsed: ParsedContactFilter): ContactFilter {
  const firstSeen = queryInstantRange({ from: parsed.first_seen_from, to: parsed.first_seen_to });
  return {
    q: parsed.q === undefined ? undefined : dropLeadingAtAndSpaces(parsed.q),
    tags: splitList(parsed.tags),
    tagsMatch: parsed.tags_match,
    hasEmail: readQueryFlag(parsed.has_email),
    hasPhone: readQueryFlag(parsed.has_phone),
    isFollowingAccount: readQueryFlag(parsed.is_following_account),
    isFollowedByAccount: readQueryFlag(parsed.is_followed_by_account),
    firstSeenFrom: firstSeen.from,
    firstSeenTo: firstSeen.to,
    automationPublicId: parsed.automation_id,
    isOptedOut: readQueryFlag(parsed.is_opted_out),
    isAutomationsPaused: readQueryFlag(parsed.is_automations_paused),
    cameInVia: splitList(parsed.came_in_via),
    firstAutomationPublicId: parsed.first_automation_id,
    isInAutomation: readQueryFlag(parsed.is_in_automation),
    isUnread: readQueryFlag(parsed.is_unread),
    assignee: parsed.assignee,
    isWindowOpen: readQueryFlag(parsed.is_window_open),
    followersMin: parsed.followers_min,
    followersMax: parsed.followers_max,
    username: parsed.username,
    inAnyAutomation: readQueryFlag(parsed.in_any_automation),
    conditionsText: parsed.conditions,
  };
}

/**
 * A stored bulk filter (the wire shape the job and `app.contact_bulk_actions.selection` carry,
 * feat-audience CB1) re-read strictly with {@link contactBulkFilterSchema}, or `null` when it no
 * longer parses — an unknown key after a rollback fails the action instead of widening it.
 */
export function readStoredContactFilter(value: unknown): ContactFilter | null {
  const result = contactBulkFilterSchema.safeParse(value);
  return result.success ? readContactFilter(result.data) : null;
}

/**
 * Parses the `GET /app/contacts` query (route 18) with the strict {@link listContactsQueryDto} and
 * reads it into the service's {@link ContactListQuery}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`, `errors[].field` the parameter) on a missing or malformed
 * `channel_account_id`, a `q` under 3 characters, a bad value (a flag other than `true` / `false`,
 * `is_in_automation`, `is_unread`, `is_window_open` and `is_followed_by_account` included; an
 * `assignee` other than `me` / `none`; a `tags_match` other than `all` / `any` / `none`), more than
 * ten tags, `tags_match` without `tags`, a `followers_min` / `followers_max` that is not a whole
 * number 0–2,147,483,647 or a `followers_min` above `followers_max`, an unknown way to start,
 * `first_seen_from` not before `first_seen_to`, a malformed id, `conditions` outside 2–4,000
 * characters or an unknown parameter. The `conditions` tree itself is parsed by the service.
 */
export function validateListContactsQuery(data: unknown): ContactListQuery {
  const parsed = parseWithSchema({ schema: listContactsQueryDto, data });
  return {
    limit: parsed.limit,
    after: parsed.after,
    sort: parsed.sort,
    order: parsed.order,
    channelAccountPublicId: parsed.channel_account_id,
    ...readContactFilter(parsed),
  };
}

/**
 * Parses route 20's body (CT5) with the strict {@link updateContactBodyDto}: the note (`null`
 * clears), the tags to add and remove (normalised, repeats dropped), the pause, the property values
 * as sent (feat-audience CT16 — checked against their definitions by the property service) and the
 * optional `expected_updated_at`.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on an empty body, a note over 2,000 characters, more than
 * 20 tags, a tag over 50 characters (refused, never cut) or showing nothing — invisible characters
 * only too — with "Write a tag name of 1 to 50 characters" (fix-lane-three-and-five-edge-cases CT3,
 * CT4), a tag in both lists, `properties` with no entry or more than 20, or an unknown field.
 */
export function validateUpdateContactBody(data: unknown): ContactUpdateInput {
  const parsed = parseWithSchema({ schema: updateContactBodyDto, data });
  return {
    note: parsed.note,
    addTags: [...new Set(parsed.add_tags ?? [])],
    removeTags: [...new Set(parsed.remove_tags ?? [])],
    isAutomationsPaused: parsed.is_automations_paused,
    properties: parsed.properties,
    expectedUpdatedAt:
      parsed.expected_updated_at === undefined ? undefined : new Date(parsed.expected_updated_at),
  };
}

/**
 * Parses route 21's body (CT7, P66) with the strict {@link contactBulkActionBodyDto}; the `filter`
 * is kept as sent — the wire shape the job and the action row carry (feat-audience CB1).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on both or neither of `contact_ids` and `filter`, more
 * than 500 ids, a repeated id, a tag on a pause action or none on a tag action, a tag over 50
 * characters or showing nothing (route 20's tag rule, fix-lane-three-and-five-edge-cases CT3, CT4),
 * a bad filter or an unknown field.
 */
export function validateContactBulkActionBody(data: unknown): ContactBulkActionInput {
  const parsed = parseWithSchema({ schema: contactBulkActionBodyDto, data });
  return {
    channelAccountPublicId: parsed.channel_account_id,
    action: parsed.action,
    tag: parsed.tag ?? null,
    contactPublicIds: parsed.contact_ids ?? null,
    filter: parsed.filter ?? null,
  };
}

/**
 * Parses the bulk-deletions route's body (feat-audience RC-6, CB4) with the strict
 * {@link contactBulkDeletionBodyDto} into the bulk machinery's input — `action: 'delete'`, no tag
 * (CB7); the `filter` is kept as sent, as route 21 keeps it.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on both or neither of `contact_ids` and `filter`, more
 * than 500 ids, a repeated or malformed id, a bad filter or an unknown field (`action`, `tag`
 * included).
 */
export function validateContactBulkDeletionBody(data: unknown): ContactBulkActionInput {
  const parsed = parseWithSchema({ schema: contactBulkDeletionBodyDto, data });
  return {
    channelAccountPublicId: parsed.channel_account_id,
    action: 'delete',
    tag: null,
    contactPublicIds: parsed.contact_ids ?? null,
    filter: parsed.filter ?? null,
  };
}

/**
 * Parses route 22's query (CT8): the account and the page size (default and most 1,000).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a missing or malformed `channel_account_id`, a `limit`
 * out of 1–1,000 or an unknown parameter.
 */
export function validateListContactTagsQuery(data: unknown): {
  channelAccountPublicId: string;
  limit: number;
} {
  const parsed = parseWithSchema({ schema: listContactTagsQueryDto, data });
  return {
    channelAccountPublicId: parsed.channel_account_id,
    limit: parsed.limit ?? CONTACT_TAG_LIST_MAX_COUNT,
  };
}

/** Route 24's query (CT14): `limit` (default 50) and the opaque `after`. */
export function validateContactActivityQuery(data: unknown): {
  limit: number;
  after: string | undefined;
} {
  const parsed = parseWithSchema({ schema: contactActivityQueryDto, data });
  return { limit: parsed.limit ?? CONTACT_ACTIVITY_LIMIT_DEFAULT, after: parsed.after };
}

/** Route 1's query (feat-automation-health § 1.8): the optional `aut_…` filter. */
export function validateContactAutomationOutcomesQuery(data: unknown): {
  automationPublicId: string | undefined;
} {
  const parsed = parseWithSchema({ schema: contactAutomationOutcomesQueryDto, data });
  return { automationPublicId: parsed.automation_id };
}

/**
 * A typed email as a contact stores it (CT9): trimmed, lower case, at most 254 characters, in the
 * real-world shape an address that can get mail has; `null` when it is not one (the email step asks
 * again).
 *
 * @remarks
 * - **Algorithm:** exactly one `@`; the name part 1–64 of `[a-z0-9._%+-]` (P19), no dot at either end
 *   and no two in a row (fix-lane-four-edge-cases D13, bug #46); the domain two or more labels, each
 *   1–63 letters, digits or hyphens with a letter or digit at both ends — so no empty label, no `_`
 *   and no `-` at a label's edge (fix-lane-seven-edge-cases D8, Round 1 #46); the last label letters
 *   (two or more) or punycode `xn--…`. Plain checks per part, no backtracking pattern.
 * - **Notes:** every email it returns also matches `CONTACT_EMAIL_PATTERN`, the coarser shape
 *   `chk_contacts_email` holds. Sign-up and invite emails follow their own rule (`trimmedEmail()`).
 */
export function normalizeContactEmail(value: string): string | null {
  const normalized = value.trim().toLowerCase();
  if (normalized.length > CONTACT_EMAIL_MAX_LENGTH) return null;
  const parts = normalized.split('@');
  if (parts.length !== 2) return null;
  const [namePart = '', domain = ''] = parts;
  return isContactEmailNamePart(namePart) && isContactEmailDomain(domain) ? normalized : null;
}

/** The name part of a contact email: 1–64 allowed letters, no dot at either end, none doubled. */
function isContactEmailNamePart(namePart: string): boolean {
  return (
    namePart.length <= CONTACT_EMAIL_NAME_PART_MAX_LENGTH &&
    CONTACT_EMAIL_NAME_PART.test(namePart) &&
    !namePart.startsWith('.') &&
    !namePart.endsWith('.') &&
    !namePart.includes('..')
  );
}

/** The domain of a contact email: two or more valid labels, the last one a top-level label. */
function isContactEmailDomain(domain: string): boolean {
  const labels = domain.split('.');
  return (
    labels.length >= 2 &&
    labels.every((label) => CONTACT_EMAIL_DOMAIN_LABEL.test(label)) &&
    CONTACT_EMAIL_TOP_LEVEL_LABEL.test(labels.at(-1) ?? '')
  );
}

/**
 * A typed phone number as a contact stores it (CT10): spaces, dashes, dots and brackets dropped, a
 * leading `+` kept, then an optional `+` and 10–15 digits
 * ({@link INTERNATIONAL_PHONE_NUMBER_PATTERN}); `null` when it is not one (the phone step keeps
 * waiting).
 */
export function normalizeContactPhone(value: string): string | null {
  const normalized = value.trim().replace(PHONE_NUMBER_SEPARATORS, '');
  return INTERNATIONAL_PHONE_NUMBER.test(normalized) ? normalized : null;
}

/**
 * One tag as a contact stores it (CT9): written by `contactTagText` (composed Unicode form —
 * fix-audience-tags-notes-and-filters TG1 — a comma turned into a space, every run of white space
 * one space, trimmed — fix-lane-nine-edge-cases C4), cut to 50 characters;
 * `null` when nothing is left.
 *
 * @remarks
 * - **Why the cut stays:** a name the team types never reaches it — the request schema
 *   (`contactTagNameSchema` in `contact.dto.ts`: route 20's tags, route 21's bulk tag, the tag create
 *   and rename) refuses a name over 50 characters with a `400` instead of cutting it
 *   (fix-lane-three-and-five-edge-cases CT3, D17), so a typed name arrives here 1–50 characters and
 *   already normalised. The cut is kept for the names that are not typed now: an automation's tag
 *   step (the run's `addContactTags` — the list is checked at go-live, cut here so a run never fails
 *   on its tags) and the names it spells for a run (`spellContactTags`). The tag list's on-demand
 *   rows use {@link isStorableContactTagName} instead, so an old name with inner double spaces
 *   still lists (fix-tag-inner-spaces D5).
 * - **Failure modes:** none — never throws. **Side effects:** none.
 */
export function normalizeContactTag(value: string): string | null {
  const normalized = contactTagText(value).slice(0, CONTACT_TAG_MAX_LENGTH).trim();
  return normalized === '' ? null : normalized;
}

/**
 * Whether a name read back from contacts can be stored as a tag row as it is: 1–50 characters, no
 * comma, no space at either end — the `chk_contact_tags_name` check on `app.contact_tags`.
 *
 * @remarks
 * - **Why not {@link normalizeContactTag}:** it now squeezes inner spaces (fix-tag-inner-spaces
 *   TS2), so an old "Sale  2026" saved with two spaces would fail an `normalizeContactTag(name) ===
 *   name` test and drop out of the tag list. Old names stay as saved and stay listed (D5), so the
 *   tag list's on-demand rows use this check, which keeps inner spaces as they are.
 * - **Failure modes:** none — never throws. **Side effects:** none.
 */
export function isStorableContactTagName(name: string): boolean {
  return (
    name.length >= 1 &&
    name.length <= CONTACT_TAG_MAX_LENGTH &&
    name === name.trim() &&
    !name.includes(',')
  );
}

/**
 * The form every spelling of one tag shares (fix-lane-three-and-five-edge-cases CT1, CT2, D11,
 * D12): the name written by `contactTagText` and in lower case, so "Sale", "SALE" and "sale" are one
 * tag on a contact, and so are "sale 2026" and a look-alike "sale  2026" saved before the one-space
 * rule (fix-lane-nine-edge-cases C4), and the two Unicode forms of "café"
 * (fix-audience-tags-notes-and-filters TG1). The tag steps compare a contact's tags by it — the add keeps
 * one spelling per tag, the remove takes the tag off whatever capitals and spacing she holds it in.
 *
 * @remarks
 * JavaScript's `toLowerCase()`: the catalog's reads fold with Postgres `lower()` instead, which
 * differs only on a few letters (such as "İ"), so a contact's own tags are compared in memory and
 * the account's spelling is read from the catalog. Composed again after the lower case, as the
 * catalog's reads are: a capital with no composed form of its own may have a small letter that has
 * one. Never throws; no side effects.
 */
export function contactTagKey(name: string): string {
  return contactTagText(name).toLowerCase().normalize('NFC');
}

/**
 * The tags to add as the contact's account spells them (feat-launch-ui-api-gaps 9-D5, 9-C4;
 * fix-lane-three-and-five-edge-cases CT1, D11): each name through {@link normalizeContactTag},
 * then replaced by the account's own spelling of it (`spellings`, keyed by the normalized name —
 * "vip" → "VIP" when the account has "VIP"); an empty name is dropped and a repeat ignoring case
 * ({@link contactTagKey}) — also one the spelling made a repeat — is kept once, the first spelling
 * ("Sale" and "SALE" in one save → "Sale"). The remove's names go through it too, with no
 * spellings (CT2, D12).
 *
 * @remarks
 * - **Algorithm:** one pass in order; a name with no spelling keeps its own.
 * - **Failure modes:** none — never throws.
 * - **Side effects:** none; the caller reads `spellings` from the tag catalog first.
 */
export function spellContactTags({
  names,
  spellings,
}: {
  names: readonly string[];
  spellings: ReadonlyMap<string, string>;
}): string[] {
  const spelled: string[] = [];
  const seen = new Set<string>();
  for (const name of names) {
    const normalized = normalizeContactTag(name);
    if (normalized === null) continue;
    const tag = spellings.get(normalized) ?? normalized;
    const key = contactTagKey(tag);
    if (seen.has(key)) continue;
    seen.add(key);
    spelled.push(tag);
  }
  return spelled;
}

/**
 * The tags a contact holds after a run adds `newTags` (CT10, `addContactTags`): the tags it held,
 * then each new one it does not hold yet in any case ({@link contactTagKey},
 * fix-lane-three-and-five-edge-cases CT1), in order, up to 50; past 50 a new tag is dropped.
 *
 * @remarks
 * - **Algorithm:** each new tag through {@link normalizeContactTag} — except that the account's own
 *   stored form of a name (`spellContactTags`), when it differs from it only in its Unicode form, is
 *   kept, so the account's one tag is reused, never doubled (fix-audience-tags-notes-and-filters TG1);
 *   an empty one and a repeat ignoring case are skipped; the rest are appended while fewer than {@link CONTACT_TAGS_MAX_COUNT}
 *   are held.
 * - **Failure modes:** none — never throws, so a run never fails on its tags.
 * - **Side effects:** none; the caller logs `droppedTags`.
 */
export function mergeContactTags({
  heldTags,
  newTags,
}: {
  heldTags: readonly string[];
  newTags: readonly string[];
}): { tags: string[]; addedTags: string[]; droppedTags: string[] } {
  const tags = [...heldTags];
  const held = new Set(heldTags.map(contactTagKey));
  const addedTags: string[] = [];
  const droppedTags: string[] = [];
  for (const newTag of newTags) {
    const normalized = normalizeContactTag(newTag);
    if (normalized === null || held.has(contactTagKey(normalized))) continue;
    const isStoredForm = newTag.normalize('NFC') === normalized && isStorableContactTagName(newTag);
    const tag = isStoredForm ? newTag : normalized;
    held.add(contactTagKey(tag));
    if (tags.length >= CONTACT_TAGS_MAX_COUNT) {
      droppedTags.push(tag);
      continue;
    }
    tags.push(tag);
    addedTags.push(tag);
  }
  return { tags, addedTags, droppedTags };
}
