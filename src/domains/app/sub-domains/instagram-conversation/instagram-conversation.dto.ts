import { z } from 'zod';
import { cursorPaginationSchema } from '@/shared/utils/http/pagination.util.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { expectedUpdatedAtSchema } from '@/shared/utils/validation/record-fields.util.js';
import { trimmedString, trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import {
  CONTACT_TAG_FILTER_DESCRIPTION,
  isContactTagLengthAllowed,
} from '@/domains/app/sub-domains/contact/contact-tag-spelling.util.js';
import {
  INSTAGRAM_CONVERSATION_ASSIGNEE_KEYWORDS,
  INSTAGRAM_CONVERSATION_SEARCH_MAX_CHARACTERS,
  INSTAGRAM_CONVERSATION_SEARCH_MIN_CHARACTERS,
  INSTAGRAM_CONVERSATION_STATES,
} from './instagram-conversation.constants.js';

/** A query flag: `true` or `false`. */
const queryFlagSchema = z.enum(['true', 'false']);

/** A well-formed `mem_…` id — checked to be a member of this organization in the service. */
const memberIdSchema = z
  .string()
  .regex(publicIdPatternFor('membership'), 'errors:validation.invalidPublicId');

/**
 * A well-formed `cha_…` id — the account filter of the list (155) and the counts (156); an unknown
 * one answers an empty page or zeros in the service.
 */
const channelAccountIdSchema = z
  .string()
  .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId');

/**
 * Query of `GET /app/social/instagram/conversations` (route 155, 2.A.8): cursor paging (`limit`
 * 1–100, `after`), `state`, `assignee` (`me`, `none` or a `mem_…` id), `is_unread`,
 * `is_window_closing`, `channel_account_id`, `tag` and `q` (a username, 2–64 as typed, with no
 * rewrite: the route parses this query and the controller parses the result again, so `q` must read
 * the same both times — fix-partly-fixed-bugs IC1, bug 65; the validator then drops one leading `@`
 * with the spaces it leaves, once — {@link validateListInstagramConversationsQuery},
 * fix-lane-nine-edge-cases C2 — so `@ ana` searches `ana` and `@q` searches `q`). Strict.
 */
export const listInstagramConversationsQueryDto = cursorPaginationSchema
  .extend({
    state: z.enum(INSTAGRAM_CONVERSATION_STATES).optional(),
    assignee: z
      .union([z.enum(INSTAGRAM_CONVERSATION_ASSIGNEE_KEYWORDS), memberIdSchema])
      .optional(),
    is_unread: queryFlagSchema.optional(),
    is_window_closing: queryFlagSchema.optional(),
    channel_account_id: channelAccountIdSchema.optional(),
    tag: trimmedString()
      .refine(isContactTagLengthAllowed, 'errors:validation.contactTagName')
      .meta({ description: CONTACT_TAG_FILTER_DESCRIPTION })
      .optional(),
    // The length rule reads the typed text, so `@` alone still answers 400 (C2); no rewrite here,
    // so the second parse reads the same text (bug 65).
    q: trimmedString()
      .min(INSTAGRAM_CONVERSATION_SEARCH_MIN_CHARACTERS)
      .max(INSTAGRAM_CONVERSATION_SEARCH_MAX_CHARACTERS)
      .optional(),
  })
  .strict();

/** The parsed query of {@link listInstagramConversationsQueryDto}. */
export type ListInstagramConversationsQueryInput = z.infer<
  typeof listInstagramConversationsQueryDto
>;

/**
 * Query of `GET /app/social/instagram/conversations/counts` (route 156; feat-launch-ui-api-gaps
 * 8-D3): an optional `channel_account_id` (`cha_…`) — that account's counts; absent, the whole
 * organization's. Strict.
 */
export const instagramConversationCountsQueryDto = z
  .object({ channel_account_id: channelAccountIdSchema.optional() })
  .strict();

/**
 * Query of `GET /app/social/instagram/conversations/changes` (route 157, CV7): `since` — the last
 * answer's `next_since`, or for the first poll the ISO 8601 time the list was loaded. Strict.
 */
export const instagramConversationChangesQueryDto = z
  .object({ since: trimmedStringMinMax({ min: 1, max: 512 }) })
  .strict();

/** Path of the routes on one conversation (158–162). */
export const instagramConversationIdParamsDto = z
  .object({ instagram_conversation_id: trimmedStringMinMax({ min: 1, max: 28 }) })
  .strict();

/**
 * Body of `PATCH /app/social/instagram/conversations/{instagram_conversation_id}` (route 159,
 * 2.A.8): at least one of `state`, `taken_by_member_id` (a `mem_…` id assigns, `null` unassigns)
 * and `snoozed_until` (a future time within 30 days, `null` wakes it); optional
 * `expected_updated_at` (→ `409 record_changed`). Strict.
 */
export const updateInstagramConversationBodyDto = z
  .object({
    state: z.enum(INSTAGRAM_CONVERSATION_STATES).optional(),
    taken_by_member_id: memberIdSchema.nullable().optional(),
    snoozed_until: z.iso.datetime({ offset: true }).nullable().optional(),
    expected_updated_at: expectedUpdatedAtSchema,
  })
  .strict()
  .refine(
    (value) =>
      value.state !== undefined ||
      value.taken_by_member_id !== undefined ||
      value.snoozed_until !== undefined,
    { message: 'errors:validation.sendAtLeastOneField' },
  );

/** The parsed body of {@link updateInstagramConversationBodyDto}. */
export type UpdateInstagramConversationBodyInput = z.infer<
  typeof updateInstagramConversationBodyDto
>;

/**
 * Body of `POST …/{instagram_conversation_id}/read` (route 162, 2.A.8): optional `up_to_message_id`
 * (an `igcm_…` of this conversation; default its newest message). An empty or absent body is fine.
 */
export const markInstagramConversationReadBodyDto = z
  .object({
    up_to_message_id: z
      .string()
      .regex(
        publicIdPatternFor('instagramConversationMessage'),
        'errors:validation.invalidPublicId',
      )
      .optional(),
  })
  .strict()
  .nullish();

/**
 * Body of take, release (routes 160, 161) and mark unread (feat-launch-ui-api-gaps 8-R1): none — an
 * empty or absent body.
 */
export const emptyInstagramConversationActionBodyDto = z.object({}).strict().nullish();
