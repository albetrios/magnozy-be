import { fieldValidationError } from '@/shared/errors/index.js';
import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { dropLeadingAtAndSpaces } from '@/shared/utils/validation/validation.util.js';
import {
  emptyInstagramConversationActionBodyDto,
  instagramConversationChangesQueryDto,
  instagramConversationCountsQueryDto,
  listInstagramConversationsQueryDto,
  markInstagramConversationReadBodyDto,
  updateInstagramConversationBodyDto,
} from './instagram-conversation.dto.js';
import { INSTAGRAM_CONVERSATION_SNOOZE_MAX_DAYS } from './instagram-conversation.constants.js';
import type {
  InstagramConversationListQuery,
  InstagramConversationUpdateInput,
} from './instagram-conversation.types.js';

/** A query flag as a boolean, or `undefined` when absent. */
function flagOf(value: 'true' | 'false' | undefined): boolean | undefined {
  return value === undefined ? undefined : value === 'true';
}

/**
 * Parses route 155's query (2.A.8) with the strict {@link listInstagramConversationsQueryDto}, then
 * drops one leading `@` from `q` with the spaces it leaves ({@link dropLeadingAtAndSpaces}, C2).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`, `errors[].field` the parameter) on a bad `state`,
 * `assignee`, flag, `channel_account_id`, `tag`, a `q` outside 2–64 as typed, a bad `limit` or an
 * unknown parameter. The `@` is dropped here, once, after the length check — the route has already
 * parsed the query with the same schema, so the schema itself must not rewrite `q` (a second check
 * of `@q` rewritten to `q` answered 400 — fix-partly-fixed-bugs IC1, bug 65).
 */
export function validateListInstagramConversationsQuery(
  data: unknown,
): InstagramConversationListQuery {
  const parsed = parseWithSchema({ schema: listInstagramConversationsQueryDto, data });
  return {
    state: parsed.state,
    assignee: parsed.assignee,
    isUnread: flagOf(parsed.is_unread),
    isWindowClosing: flagOf(parsed.is_window_closing),
    channelAccountPublicId: parsed.channel_account_id,
    tag: parsed.tag,
    q: parsed.q === undefined ? undefined : dropLeadingAtAndSpaces(parsed.q),
    limit: parsed.limit,
    after: parsed.after,
  };
}

/**
 * Parses route 156's query (feat-launch-ui-api-gaps 8-D3) with the strict
 * {@link instagramConversationCountsQueryDto}: the optional account filter.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400 invalid_field`, `errors[].field` `channel_account_id`) on
 * an id that is not a `cha_…` (8-E3), or on an unknown parameter.
 */
export function validateInstagramConversationCountsQuery(data: unknown): {
  channelAccountPublicId: string | undefined;
} {
  const parsed = parseWithSchema({ schema: instagramConversationCountsQueryDto, data });
  return { channelAccountPublicId: parsed.channel_account_id };
}

/**
 * Parses route 157's query (CV7): `since`, required.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a missing or overlong `since` or an unknown
 * parameter; a `since` that is neither a cursor nor a time is refused by the service.
 */
export function validateInstagramConversationChangesQuery(data: unknown): { since: string } {
  return parseWithSchema({ schema: instagramConversationChangesQueryDto, data });
}

/**
 * Parses route 159's body (2.A.8) and checks `snoozed_until`: in the future and at most 30 days
 * ahead.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on an empty body, a bad state or member id, a snooze in
 * the past or too far, a malformed `expected_updated_at` or an unknown field.
 */
export function validateUpdateInstagramConversationBody({
  data,
  now,
}: {
  data: unknown;
  now: Date;
}): InstagramConversationUpdateInput {
  const parsed = parseWithSchema({ schema: updateInstagramConversationBodyDto, data });
  const snoozedUntil =
    typeof parsed.snoozed_until === 'string'
      ? new Date(parsed.snoozed_until)
      : parsed.snoozed_until;
  if (snoozedUntil instanceof Date) {
    const latest = now.getTime() + INSTAGRAM_CONVERSATION_SNOOZE_MAX_DAYS * 24 * 60 * 60 * 1000;
    if (snoozedUntil.getTime() <= now.getTime() || snoozedUntil.getTime() > latest) {
      throw fieldValidationError({
        field: 'snoozed_until',
        messageKey: 'errors:validation.instagramConversationSnooze',
        messageParams: { days: INSTAGRAM_CONVERSATION_SNOOZE_MAX_DAYS },
      });
    }
  }
  return {
    state: parsed.state,
    takenByMemberPublicId: parsed.taken_by_member_id,
    snoozedUntil,
    expectedUpdatedAt: parsed.expected_updated_at,
  };
}

/**
 * Parses route 162's optional body: `up_to_message_id`, or nothing.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a malformed id or an unknown field.
 */
export function validateMarkInstagramConversationReadBody(data: unknown): {
  upToMessagePublicId: string | undefined;
} {
  const parsed = parseWithSchema({ schema: markInstagramConversationReadBodyDto, data });
  return { upToMessagePublicId: parsed?.up_to_message_id };
}

/**
 * Parses take's, release's (routes 160, 161) and mark unread's (feat-launch-ui-api-gaps 8-R1) body:
 * none.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on any field.
 */
export function validateEmptyInstagramConversationActionBody(data: unknown): void {
  parseWithSchema({ schema: emptyInstagramConversationActionBodyDto, data });
}
