import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { splitRecordIds } from '@/shared/utils/validation/record-fields.util.js';
import {
  assertNoContentProblems,
  listAutomationMessageProblems,
  listNoReplyFirstProblems,
} from '@/domains/app/sub-domains/automation/automation.validator.js';
import {
  type BroadcastMessages,
  createBroadcastBodyDto,
  duplicateBroadcastBodyDto,
  cancelBroadcastBodyDto,
  listBroadcastsQueryDto,
  sendBroadcastBodyDto,
  updateBroadcastBodyDto,
} from './broadcast.dto.js';
import type {
  BroadcastCancelInput,
  BroadcastCreateInput,
  BroadcastDuplicateInput,
  BroadcastListQuery,
  BroadcastSendInput,
  BroadcastUpdateInput,
} from './broadcast.types.js';

/**
 * Parses route 70's query (7.A.8) with the strict {@link listBroadcastsQueryDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`, `errors[].field` the parameter) on a missing or malformed
 * `channel_account_id`, a bad `status`, `mode`, `sort`, `order`, `limit` or `q`, or an unknown one.
 */
export function validateListBroadcastsQuery(data: unknown): BroadcastListQuery {
  const parsed = parseWithSchema({ schema: listBroadcastsQueryDto, data });
  return {
    channelAccountPublicId: parsed.channel_account_id,
    statuses: splitRecordIds(parsed.status),
    mode: parsed.mode,
    q: parsed.q,
    sort: parsed.sort,
    order: parsed.order,
    limit: parsed.limit,
    after: parsed.after,
  };
}

/**
 * Each message's own content checks (BC8 — the automation's, reused: kinds, lengths, links, counts,
 * waits, and each version's own checks with `count` and `versions_and_body` —
 * feat-automation-messages AM8), each item's `field` its body path (`body.messages.0.text`,
 * `body.messages.0.versions.1.text`); message 1 cannot carry `condition: no_reply`
 * (`messages.0.condition` · `no_reply_first`, AM5).
 *
 * @remarks
 * Failure modes: `ValidationError` (`errors:broadcastContentInvalid`, `400`) when any message has a
 * problem. Side effects: none.
 */
export function assertBroadcastMessagesValid(messages: BroadcastMessages | undefined): void {
  if (messages === undefined) return;
  assertNoContentProblems({
    problems: [
      ...messages.flatMap((message, index) =>
        listAutomationMessageProblems({ message, path: `messages.${index}` }),
      ),
      ...listNoReplyFirstProblems({ messages, path: 'messages' }),
    ],
    // Bug #44: a broadcast's 400 says "broadcast", not "automation".
    messageKey: 'errors:broadcastContentInvalid',
  });
}

/**
 * Parses route 71's body (BC8) with the strict {@link createBroadcastBodyDto}, then each message's
 * content checks.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a malformed id, a name empty or over 255 after trim,
 * both audiences, bad conditions, more than 3 messages or 64 KB, a message's own problem, a
 * `skip_in_automation` that is not a boolean, or an unknown field.
 */
export function validateCreateBroadcastBody(data: unknown): BroadcastCreateInput {
  const parsed = parseWithSchema({ schema: createBroadcastBodyDto, data });
  assertBroadcastMessagesValid(parsed.messages);
  return {
    channelAccountPublicId: parsed.channel_account_id,
    name: parsed.name,
    segmentPublicId: parsed.segment_id,
    conditions: parsed.conditions,
    messages: parsed.messages,
    startAutomationPublicId: parsed.start_automation_id,
    skipInAutomation: parsed.skip_in_automation,
  };
}

/**
 * Parses route 73's body (BC8) with the strict {@link updateBroadcastBodyDto}, then each message's
 * content checks.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on an empty body (`skip_in_automation` alone counts as a
 * field), both audiences, a bad field, a message's own problem, a malformed `expected_updated_at` or
 * an unknown field.
 */
export function validateUpdateBroadcastBody(data: unknown): BroadcastUpdateInput {
  const parsed = parseWithSchema({ schema: updateBroadcastBodyDto, data });
  assertBroadcastMessagesValid(parsed.messages);
  return {
    name: parsed.name,
    segmentPublicId: parsed.segment_id,
    conditions: parsed.conditions,
    messages: parsed.messages,
    startAutomationPublicId: parsed.start_automation_id,
    skipInAutomation: parsed.skip_in_automation,
    expectedUpdatedAt: parsed.expected_updated_at,
  };
}

/**
 * Parses route 75's body (BC10) with the strict {@link sendBroadcastBodyDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400` on `mode`, `scheduled_at`, `open_wait_days` or
 * `replaces_broadcast_id`) on an
 * unknown mode, a time in the past or over 30 days ahead, days out of 1–7, a field of another mode,
 * or an unknown field.
 */
export function validateSendBroadcastBody(data: unknown): BroadcastSendInput {
  const parsed = parseWithSchema({ schema: sendBroadcastBodyDto, data });
  const replaced = { replacesBroadcastPublicId: parsed.replaces_broadcast_id };
  if (parsed.mode === 'scheduled') {
    return { mode: 'scheduled', scheduledAt: new Date(parsed.scheduled_at as string), ...replaced };
  }
  if (parsed.mode === 'when_chat_opens') {
    return {
      mode: 'when_chat_opens',
      openWaitDays: parsed.open_wait_days as number,
      ...replaced,
    };
  }
  return { mode: 'now', ...replaced };
}

/**
 * Parses the copy's body (feat-launch-ui-api-gaps 11-R1, 11.A.8) with the strict
 * {@link duplicateBroadcastBodyDto}: the optional `name`, trimmed — `{}` when it is left out (the
 * service names the copy "<name> (copy)").
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`, `errors[].field` `name`) on a name empty or over 255
 * after trim, or on any other field. An absent body is an empty one.
 */
export function validateDuplicateBroadcastBody(data: unknown): BroadcastDuplicateInput {
  const parsed = parseWithSchema({ schema: duplicateBroadcastBodyDto, data: data ?? {} });
  return parsed?.name === undefined ? {} : { name: parsed.name };
}

/**
 * Parses route 76's body (7.A.8) with the strict {@link cancelBroadcastBodyDto}: absent or empty, a
 * plain cancel; `only_if_not_started` `true`, the cancel of an edit (BT3).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on any other field or a value that is not a boolean.
 */
export function validateCancelBroadcastBody(data: unknown): BroadcastCancelInput {
  const parsed = parseWithSchema({ schema: cancelBroadcastBodyDto, data });
  return { isOnlyIfNotStarted: parsed?.only_if_not_started ?? false };
}
