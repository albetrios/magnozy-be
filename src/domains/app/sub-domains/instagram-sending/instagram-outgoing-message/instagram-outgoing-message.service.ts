import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { brandWorkerContextDatabaseHandle } from '@/infrastructure/database/utils/database-handle.types.js';
import { randomInt } from 'node:crypto';
import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { env } from '@/shared/config/env.config.js';
import { recordDuplicateDelivery } from '@/infrastructure/observability/metrics/prometheus-metrics.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';
import { ChannelAccountRepository } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { InstagramAccountSettingsRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.repository.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import type { enqueueInstagramSendFastMessage } from '@/domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.js';
import type { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendDayCountRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-day-count.repository.js';
import type { InstagramSendDayCounts } from '@/domains/app/sub-domains/instagram-sending/instagram-send-day-count.repository.js';
import { InstagramSendMinuteCountRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-minute-count.repository.js';
import { MessageMonthCountRepository } from '@/domains/app/sub-domains/instagram-sending/message-month-count.repository.js';
import { settleCachedMessageMonthCountAfterWrite } from '@/domains/app/sub-domains/instagram-sending/message-month-count.cache.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type {
  AnalyticsDayCountPort,
  ChannelActivityCursor,
  ChannelCancelledRunMessage,
  ChannelContactMessageEntry,
  ChannelFailedMessageBlock,
  ChannelFailedMessagesRetry,
  ChannelFailedMessagesSummary,
  ChannelFailedMessagesTarget,
  ChannelMessageStep,
  ChannelOpeningMessageCheck,
  ChannelListMessageSelection,
  ChannelMovedMessageSelection,
  ChannelMovedRuns,
  ChannelRemovedStepSelection,
  ChannelRunMessageSelection,
  ChannelSendingPort,
  ChannelWaitingMessageSelection,
  SaveWaitingMessageInput,
  SaveWaitingMessageResult,
} from '@/domains/app/app.channel-ports.js';
import type { InstagramOwnSentMessageLookup } from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook.types.js';
import type {
  InstagramSendLaneTarget,
  InstagramSendingStatusOutput,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import {
  FAST_LANE_SETTINGS,
  INSTAGRAM_SEND_LANES,
  SLOW_LANE_SETTINGS,
  type InstagramSendLane,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import {
  INSTAGRAM_DIRECT_MESSAGE_TYPES,
  INSTAGRAM_ECHO_HOLD_MINUTES,
  INSTAGRAM_MESSAGE_KEEP_DAYS,
  INSTAGRAM_MESSAGE_KINDS,
  INSTAGRAM_MESSAGE_NOT_RETRYABLE_REASONS,
  INSTAGRAM_MESSAGE_REASONS,
  INSTAGRAM_MESSAGE_RETRY_PIECE_SIZE,
  INSTAGRAM_MONTH_COUNTED_RESULTS,
  INSTAGRAM_PRIVATE_REPLY_EXPIRY_MILLISECONDS,
  type InstagramOutgoingMessageReason,
  type InstagramOutgoingMessageType,
} from './instagram-outgoing-message.constants.js';
import { isInstagramTemplateMessage } from './instagram-outgoing-message-compose.util.js';
import type { InstagramConversationMessageKind } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.constants.js';
import type { RecordSentConversationMessageInput } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.types.js';
import {
  type InstagramOutgoingMessageKey,
  InstagramOutgoingMessageRepository,
  type InstagramOutgoingMessageRow,
} from './instagram-outgoing-message.repository.js';
import {
  type InstagramSendAttemptKey,
  InstagramSendAttemptRepository,
} from './instagram-send-attempt.repository.js';
import {
  type InstagramUnmatchedEchoTarget,
  InstagramUnmatchedEchoRepository,
} from './instagram-unmatched-echo.repository.js';
import type {
  InstagramOutgoingMessageBroadcastResultPort,
  InstagramOutgoingMessageBroadcastSentPort,
  InstagramOutgoingMessageClaimInput,
  InstagramOutgoingMessageOpeningPort,
  InstagramOutgoingMessageRetryOptions,
  InstagramOutgoingMessageRetryQueue,
  InstagramOutgoingMessageRunReopenPort,
  InstagramOutgoingMessageRunResultPort,
  InstagramSendResultInput,
} from './instagram-outgoing-message.types.js';
import {
  channelResultOf,
  chooseInstagramOutgoingMessagePlace,
  drawInstagramExtraDelayMilliseconds,
  fingerprintInstagramPayload,
  type InstagramPayloadFingerprintFields,
  instagramMessageTypesOfSteps,
  instagramOpeningHeldUntil,
  instagramOutgoingMessageStepOf,
  isInstagramChatWindowOpen,
  isInstagramOpeningDirectMessage,
  isTextPictureCandidate,
  textPictureUploadIdOf,
} from './instagram-outgoing-message.util.js';
import { serverDate, serverNow } from '@/shared/utils/infrastructure/server-clock.util.js';
import { isRemovedMessageNumber } from '@/domains/app/sub-domains/automation/automation-message-places.util.js';

/** The conversation message kind of each ledger `message_kind` (feat-instagram-inbox CVC2). */
const CONVERSATION_KIND_OF_MESSAGE_KIND: Readonly<
  Record<string, InstagramConversationMessageKind>
> = {
  text: 'text',
  cards: 'text',
  quick_replies: 'text',
  image: 'image',
  audio: 'audio',
  file: 'file',
  post: 'shared_post',
};

/** A reason the port was passed, checked against the column's list (a programming error otherwise). */
function messageReasonOf(reason: string): InstagramOutgoingMessageReason {
  if (!(INSTAGRAM_MESSAGE_REASONS as readonly string[]).includes(reason)) {
    throw new Error(`instagram message: unknown reason "${reason}"`);
  }
  return reason as InstagramOutgoingMessageReason;
}

/**
 * The fingerprint an echo is matched by with the fence off; `null` for a template — which of its
 * fields Meta echoes is not verified, so it is matched with our own templates only
 * (`listEchoCandidates`, fix-automation-delivery-and-builder #22).
 */
function unfencedEchoFingerprintOf(fields: InstagramPayloadFingerprintFields): string | null {
  return fields.attachmentType?.toLowerCase() === 'template'
    ? null
    : fingerprintInstagramPayload(fields);
}

/**
 * Where an echo's match window ends (fix-late-send-proof B3): the echo's own time — so a webhook
 * backlog never pushes our own echo out of it — and never later than now (a clock ahead of ours);
 * now when the echo carries no time.
 */
function echoWindowEndOf(echoOccurredAt: Date | null | undefined): Date {
  const now = serverNow();
  if (echoOccurredAt == null) return new Date(now);
  return new Date(Math.min(echoOccurredAt.getTime(), now));
}

/** What a waiting message's ticket names, and when the message may go. */
interface WaitingMessageTicket {
  publicId: string;
  automationRunStartedAt: Date;
  tries: number;
  /** The reopen counter (fix-dm-engine-hardening SNM9); absent for a new message. */
  reopenCount?: number | undefined;
  notBefore: Date;
}

/** An empty count of every block (SN18). */
function emptyBlocks(): Record<ChannelFailedMessageBlock, number> {
  return Object.fromEntries(
    INSTAGRAM_MESSAGE_NOT_RETRYABLE_REASONS.map((reason) => [reason, 0]),
  ) as Record<ChannelFailedMessageBlock, number>;
}

/** Today's line (S8) of a settled status: `failed` has no column; `expired` counts as expired. */
function dayCountsOf({
  status,
  reason,
}: {
  status: 'sent' | 'unknown' | 'failed' | 'skipped' | 'expired';
  reason: InstagramOutgoingMessageReason | null;
}): Partial<InstagramSendDayCounts> | null {
  switch (status) {
    case 'sent':
      return { sent: 1 };
    case 'unknown':
      return { unknown: 1 };
    case 'skipped':
      return reason === 'window_closed' ? { skipped: 1, skippedWindowClosed: 1 } : { skipped: 1 };
    case 'expired':
      return { expired: 1 };
    default:
      return null;
  }
}

/** The outcome reason of a settled message (AO2): the result group of a failure, the reason of a skip or expiry. */
function settledOutcomeReason({
  status,
  input,
}: {
  status: string;
  input: { reason: string | null; resultGroup?: string | undefined };
}): string {
  if (status === 'failed') return input.resultGroup ?? '';
  if (status === 'skipped' || status === 'expired') return input.reason ?? '';
  return '';
}

/**
 * One duplicate delivery or prevented resend (fix-dm-engine-hardening D1, D10): the
 * `duplicate_delivery_total{net}` counter the team alert reads, and a warning with ids only.
 */
function countDuplicate({
  net,
  organizationId,
  providerMessageId,
}: {
  net: 'save' | 'echo' | 'resend';
  organizationId: number;
  providerMessageId: string;
}): void {
  recordDuplicateDelivery({ net });
  logger.warn(
    { net, organizationId, metaMessageId: providerMessageId },
    'app.instagram_send.duplicate',
  );
}

/**
 * Whether the month still holds an earlier send of a `waiting` message: her next action re-opened a
 * `sent` or `unknown` one, which stays counted. `asks` counts those re-opens and the owner's one retry
 * (`owner_retry_at`) — of a `failed` message, whose count was given back (bug R4 #10).
 */
function isEarlierSendCounted(
  message: Pick<InstagramOutgoingMessageRow, 'asks' | 'owner_retry_at'>,
): boolean {
  return message.asks > (message.owner_retry_at === null ? 0 : 1);
}

/**
 * Instagram's messages (feat-instagram-dm-sending routes-final § 6.B, SN16–SN19, SN22) — Instagram's
 * implementation of the app kernel's `ChannelSendingPort`: the run engine (4.B) and broadcasts (7)
 * save waiting messages through it, it picks the lane, cancels and skips waiting ones, reads a
 * contact's messages (route 24), counts and retries the failed ones (routes 25–26, 36–37); and the
 * claim and the one result save the lanes call (SN3 (d), SN4), the webhook's own-echo lookup (WHQ1,
 * P62) and route 63's waiting counts and last retry.
 *
 * @remarks
 * - **Algorithm:** `saveWaitingMessage` writes in the caller's transaction (its handle): the type
 *   from the step, the lane and channel from the run's way to start and her window
 *   ({@link chooseInstagramOutgoingMessagePlace}); a run place already saved is reused — a `sent` question
 *   asked again or an `unknown` step on her next action goes back to `waiting` (D17), a waiting or
 *   sending one is answered as it is; a list or broadcast text whose drawn version carries a picture
 *   gets that picture's `image` row just before it (feat-automation-messages AS8, M-D20).
 *   `saveSendResult` is the only writer of a claimed row and, for a run's message, calls the engine's
 *   `recordMessageResult` in the same commit — never for a text's picture row, whose result moves
 *   neither the run nor the broadcast.
 * - **Failure modes:** an unknown reason or message kind throws (a caller's bug); a CHECK refuses an
 *   impossible row (23514); database errors roll the caller's commit back.
 * - **Side effects:** writes `app.instagram_outgoing_messages` and `app.instagram_send_attempts`; the engine's
 *   writes on a result. Nothing sends here: the lane turns, the fast tickets, the gates and the lane
 *   wake after commit are the lanes' (ROUTE rows R37, R42), which pick waiting rows up.
 * - **Notes:** the retry is the `retry-failed` job (R46) when its queue is passed; without it (a unit
 *   test) it runs in the request (P136).
 */
export class InstagramOutgoingMessageService implements ChannelSendingPort {
  constructor(
    private readonly options: {
      /** The engine's `recordMessageResult` (AU35) — a closure, the engine is built after. */
      recordRunMessageResult: InstagramOutgoingMessageRunResultPort;
      /** The broadcast recipients' `recordMessageResult` (BC18, R23) — a closure, built after. */
      recordBroadcastMessageResult: InstagramOutgoingMessageBroadcastResultPort;
      /** WC-42's queue (R46); absent → the retry runs in the request. */
      retryQueue?: InstagramOutgoingMessageRetryQueue | undefined;
      /** The engine's reopen of a retried message's `failed` run (plan §33.10 rule 4, R46). */
      reopenRetriedRuns?: InstagramOutgoingMessageRunReopenPort | undefined;
      /** The contact's opening-DM bookkeeping (3.A.10), called in the result's commit (R42). */
      recordContactOpeningMessage?: InstagramOutgoingMessageOpeningPort | undefined;
      /**
       * One more counted DM this month (`MessageMonthCountService.addMessages`): an echo proved a
       * call sent whose counts went back with its put-back (fix-automation-delivery-and-builder #22).
       */
      addMonthMessages?:
        | ((input: InstagramSendLaneTarget & { count: number }) => Promise<void>)
        | undefined;
      /** The contact's `last_broadcast_at` (3.A.10), called in the result's commit (R45). */
      recordContactBroadcastSent?: InstagramOutgoingMessageBroadcastSentPort | undefined;
      /** A fast message's ticket after the save's commit (R44); absent → the repair finds it. */
      enqueueFastMessage?: typeof enqueueInstagramSendFastMessage | undefined;
      /**
       * The lanes' "mark an idle lane due" with its turn ticket, after a slow / reply save's commit
       * (fix-instagram-automation-test-run SN1) — a closure, the lane service is built after;
       * absent → the repair wakes the lane.
       */
      markIdleLaneDue?: InstagramSendLaneService['markIdleLaneDue'] | undefined;
      /**
       * The team inbox's writer of a sent DM (feat-instagram-inbox CVC2, K1), in the result's
       * commit; absent → no conversation message is written.
       */
      recordConversationMessage?:
        | ((input: RecordSentConversationMessageInput) => Promise<void>)
        | undefined;
      /**
       * The analytics day-count seam (feat-automation-health AO3): an automation message's outcome
       * — `sent`, `unknown`, `skipped`, `failed`, `expired` with its reason — in the result's
       * commit; absent → nothing is counted.
       */
      dayCounts?: AnalyticsDayCountPort | undefined;
    },
  ) {}

  /**
   * Writes one waiting message in the caller's transaction (AU35, SN22) — or answers `skipped` ·
   * `window_closed` when it is a DM whose window is already closed, its row saved `skipped` with
   * that reason (fix-instagram-flow-tests S-SEND-08, S-SEND-09).
   *
   * @remarks
   * Algorithm: the run's way to start and her window read on the caller's handle, the place chosen,
   * the run place locked and reused, else a new `igm_…` row; a plain-DM list or broadcast text whose
   * drawn version carries a picture (`content.uploadPublicIds`) first saves that picture as its own
   * `image` row the same way — same message number, version and `not_before` (AS8, M-D20) — unless
   * the text's place is already waiting or ended. A closed window: one `skipped` row on a free run
   * place, no ticket. Failure modes: an unknown kind throws. Side effects: one row written or
   * reopened (two with a text's picture).
   */
  async saveWaitingMessage(input: SaveWaitingMessageInput): Promise<SaveWaitingMessageResult> {
    if (!(INSTAGRAM_MESSAGE_KINDS as readonly string[]).includes(input.messageKind)) {
      throw new Error(`instagram message: unknown message kind "${input.messageKind}"`);
    }
    const repository = new InstagramOutgoingMessageRepository(input.databaseHandle);
    const now = serverDate();
    const isRun = 'automationRunId' in input.source;
    const triggerType =
      'automationRunId' in input.source
        ? await repository.findRunTriggerType({
            organizationId: input.organizationId,
            automationRunId: input.source.automationRunId,
            automationRunStartedAt: input.source.automationRunStartedAt,
          })
        : null;
    const windowFacts = await repository.findChatWindowFacts({
      organizationId: input.organizationId,
      contactId: input.contactId,
    });
    const place = chooseInstagramOutgoingMessagePlace({
      step: input.step,
      triggerType,
      answersEventId: input.answersEventId,
      isWindowOpen: isInstagramChatWindowOpen({ ...windowFacts, now }),
    });
    if (place.kind === 'skip') {
      await this.saveSkippedPlace({ repository, input, place, now });
      return { messagePublicId: null, status: 'skipped', reason: place.reason };
    }
    // The hello's own wait (feat-automation-messages AM6) goes on top of the answer delay.
    const notBefore =
      input.notBefore ??
      new Date(
        (place.lane === 'fast' ? await this.fastNotBefore({ input, place, now }) : now).getTime() +
          (input.waitMilliseconds ?? 0),
      );
    const pictureUploadId = textPictureUploadIdOf({
      step: input.step,
      messageKind: input.messageKind,
      uploadPublicIds: input.content.uploadPublicIds,
      channel: place.channel,
    });
    if (
      pictureUploadId !== null &&
      (await this.isTextPlaceSavedAgain({ repository, input, place }))
    ) {
      // F2 (feat-automation-messages AS8, M-D20): the text's picture is its own `image` row, saved
      // just before the text (same number, version and `not_before`); its result moves nothing.
      await this.saveMessagePlace({
        repository,
        input: {
          ...input,
          messageKind: 'image',
          content: { ...input.content, uploadPublicIds: [pictureUploadId] },
        },
        place,
        notBefore,
        isRun,
        now,
      });
    }
    return this.saveMessagePlace({ repository, input, place, notBefore, isRun, now });
  }

  /**
   * A run's DM that can never go — her window closed before its save — kept as one `skipped` ·
   * `window_closed` row in the fast lane's `direct` place it would have had, in the caller's
   * transaction (fix-instagram-flow-tests S-SEND-08, S-SEND-09: the result had no row), unless its
   * run place already holds a row. No ticket, no count: the engine ends the step as before.
   */
  private async saveSkippedPlace({
    repository,
    input,
    place,
    now,
  }: {
    repository: InstagramOutgoingMessageRepository;
    input: SaveWaitingMessageInput;
    place: Extract<ReturnType<typeof chooseInstagramOutgoingMessagePlace>, { kind: 'skip' }>;
    now: Date;
  }): Promise<void> {
    if (!('automationRunId' in input.source)) return;
    const existing = await repository.lockRunPlace({
      organizationId: input.organizationId,
      automationRunId: input.source.automationRunId,
      automationRunStartedAt: input.source.automationRunStartedAt,
      messageType: place.messageType,
      messageNumber: input.messageNumber,
      messageKind: input.messageKind,
    });
    if (existing !== null) return;
    await repository.insertSkipped({
      values: {
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
        automationId: 'automationId' in input.source ? input.source.automationId : null,
        automationRunId: input.source.automationRunId,
        broadcastId: null,
        automationRunStartedAt: input.source.automationRunStartedAt,
        contactId: input.contactId,
        messageType: place.messageType,
        messageNumber: input.messageNumber,
        messageKind: input.messageKind,
        versionNumber: input.versionNumber,
        wordingNumber: input.wordingNumber,
        lane: 'fast',
        channel: 'direct',
        isCountedAsDirectMessage: place.isCountedAsDirectMessage,
        notBefore: now,
        triggerOccurredAt: input.triggerOccurredAt,
      },
      reason: place.reason,
    });
  }

  /**
   * Whether a text's place takes a save now (AS8): a new place, or a `sent` / `unknown` one saved
   * again — never one already waiting (its picture was saved with it) or ended for good.
   */
  private async isTextPlaceSavedAgain({
    repository,
    input,
    place,
  }: {
    repository: InstagramOutgoingMessageRepository;
    input: SaveWaitingMessageInput;
    place: Extract<ReturnType<typeof chooseInstagramOutgoingMessagePlace>, { kind: 'place' }>;
  }): Promise<boolean> {
    if (!('automationRunId' in input.source)) return true;
    const existing = await repository.lockRunPlace({
      organizationId: input.organizationId,
      automationRunId: input.source.automationRunId,
      automationRunStartedAt: input.source.automationRunStartedAt,
      messageType: place.messageType,
      messageNumber: input.messageNumber,
      messageKind: input.messageKind,
    });
    return existing === null || existing.status === 'sent' || existing.status === 'unknown';
  }

  /** One message's place: a run's locked place reused, else a new `igm_…` row and its wake. */
  private async saveMessagePlace({
    repository,
    input,
    place,
    notBefore,
    isRun,
    now,
  }: {
    repository: InstagramOutgoingMessageRepository;
    input: SaveWaitingMessageInput;
    place: Extract<ReturnType<typeof chooseInstagramOutgoingMessagePlace>, { kind: 'place' }>;
    notBefore: Date;
    isRun: boolean;
    now: Date;
  }): Promise<SaveWaitingMessageResult> {
    if ('automationRunId' in input.source) {
      const reused = await this.reuseLockedRunPlace({
        repository,
        input,
        place,
        notBefore,
        automationRunId: input.source.automationRunId,
        automationRunStartedAt: input.source.automationRunStartedAt,
      });
      if (reused !== null) return reused;
    }
    const row = await repository.insertWaiting({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      automationId: 'automationId' in input.source ? input.source.automationId : null,
      automationRunId: 'automationRunId' in input.source ? input.source.automationRunId : null,
      broadcastId: 'broadcastId' in input.source ? input.source.broadcastId : null,
      automationRunStartedAt:
        'automationRunStartedAt' in input.source
          ? input.source.automationRunStartedAt
          : input.source.broadcastRecipientCreatedAt,
      contactId: input.contactId,
      messageType: place.messageType,
      messageNumber: input.messageNumber,
      messageKind: input.messageKind,
      versionNumber: input.versionNumber,
      wordingNumber: input.wordingNumber,
      lane: place.lane,
      channel: place.channel,
      isCountedAsDirectMessage: place.isCountedAsDirectMessage,
      notBefore,
      triggerOccurredAt: isRun ? input.triggerOccurredAt : null,
    });
    await this.addTicketAfterCommit({
      input,
      place,
      ticket: {
        publicId: row.public_id,
        automationRunStartedAt: row.automation_run_started_at,
        tries: row.tries,
      },
      notBefore,
    });
    const isHeldByLane =
      isRun &&
      place.lane === 'slow' &&
      (await this.isSlowLaneHolding({ repository, input, notBefore, now }));
    return {
      messagePublicId: row.public_id,
      status: 'waiting',
      ...(isHeldByLane ? { isHeldByLane } : {}),
    };
  }

  /**
   * Whether the slow lane holds a run's new private reply behind more than its own time
   * (fix-instagram-flow-tests S-SEND-19, S-SEND-38, S-SEND-45): the lane's error stop, its next
   * turn later than this DM's own time (asleep on its box after the last send), quiet hours that end
   * before the reply's 7-day limit, or another slow message already due ahead of it. The engine then
   * makes the comment's public reply at once instead of after this DM is `sent`. Her own rows (a
   * picture saved just before the text) never count as ahead.
   *
   * @remarks
   * Read in the caller's transaction, at the save: a lane free now (the DM goes at its turn) answers
   * `false`, so the public reply still follows the DM's result (S-STEP-17: no reply before a DM that
   * is refused). A next turn at most {@link SLOW_LANE_SETTINGS} `minimumGapMilliseconds` after the
   * DM's `not_before` is free; a later one (the lane asleep up to one box, 36 s at 100 an hour) holds
   * it — the first of a burst of comments waited a box for its public reply while the rest went at
   * once (S-SEND-19, 15 Dec).
   */
  private async isSlowLaneHolding({
    repository,
    input,
    notBefore,
    now,
  }: {
    repository: InstagramOutgoingMessageRepository;
    input: SaveWaitingMessageInput;
    notBefore: Date;
    now: Date;
  }): Promise<boolean> {
    const key = { organizationId: input.organizationId, channelAccountId: input.channelAccountId };
    const laneRepository = new InstagramSendLaneRepository(input.databaseHandle);
    const lanes = await laneRepository.listByAccount(key);
    if (lanes.some((lane) => lane.lane === 'slow' && lane.stop_reason !== null)) return true;
    const ownTime = Math.max(notBefore.getTime(), now.getTime());
    if (
      lanes.some(
        (lane) =>
          lane.lane === 'slow' &&
          lane.next_run_at !== null &&
          lane.next_run_at.getTime() > ownTime + SLOW_LANE_SETTINGS.minimumGapMilliseconds,
      )
    ) {
      return true;
    }
    const quiet = await laneRepository.readQuietHours({ ...key, now });
    if (
      quiet.endsAt !== null &&
      input.triggerOccurredAt.getTime() + INSTAGRAM_PRIVATE_REPLY_EXPIRY_MILLISECONDS >
        quiet.endsAt.getTime()
    ) {
      return true;
    }
    return repository.hasDueWaitingMessage({
      ...key,
      lane: 'slow',
      now,
      exceptContactId: input.contactId,
    });
  }

  /**
   * A fast message's `not_before` when the engine gave none (plan §30.2 step 13, §30.12): `none` →
   * now; `next` → a random 500–2,000 ms; `answer` → that plus, on a direct message whose plan holds the
   * extra delay, min + (max − min) × (r1 + r2) ÷ 2 of the account's extra delay — her event, both
   * delays at most 25 s (the extra delay is cut).
   */
  private async fastNotBefore({
    input,
    place,
    now,
  }: {
    input: SaveWaitingMessageInput;
    place: { channel: string | null };
    now: Date;
  }): Promise<Date> {
    const answerDelay = input.answerDelay ?? 'next';
    if (answerDelay === 'none') return now;
    const random = randomInt(
      FAST_LANE_SETTINGS.answerDelayMinimumMilliseconds,
      FAST_LANE_SETTINGS.answerDelayMaximumMilliseconds + 1,
    );
    let extra = 0;
    if (
      answerDelay === 'answer' &&
      input.isExtraDelayAllowed === true &&
      place.channel === 'direct'
    ) {
      const settings = await new InstagramAccountSettingsRepository(
        input.databaseHandle as RequestScopedPostgresDatabase,
      ).findByChannelAccount({
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
      });
      extra = drawInstagramExtraDelayMilliseconds({
        minimumSeconds: settings?.extra_delay_seconds_min ?? null,
        maximumSeconds: settings?.extra_delay_seconds_max ?? null,
        firstRandom: randomInt(0, 1_000_001) / 1_000_000,
        secondRandom: randomInt(0, 1_000_001) / 1_000_000,
      });
    }
    const delay = Math.min(
      random + extra,
      Math.max(FAST_LANE_SETTINGS.answerLatestMilliseconds, random),
    );
    return new Date(now.getTime() + delay);
  }

  /**
   * The saved message's wake after the caller's commit (plan §30.2 step 13, WC-7;
   * fix-instagram-automation-test-run SN1): a fast message's ticket `fast-<igm_…>-<tries>` at its
   * `not_before`; a slow or reply message's lane marked due at its `not_before` when idle, with the
   * lane's turn ticket. Needs the caller's scope and the producer wired; otherwise the repair's
   * duties (WC-13, R47) find the row. An enqueue error is logged, never thrown.
   */
  private async addTicketAfterCommit({
    input,
    place,
    ticket,
    notBefore,
  }: {
    input: SaveWaitingMessageInput;
    place: { lane: InstagramSendLane };
    ticket: Omit<WaitingMessageTicket, 'notBefore'>;
    notBefore: Date;
  }): Promise<void> {
    await this.addTicketsAfterCommit({
      input,
      lane: place.lane,
      tickets: [{ ...ticket, notBefore }],
    });
  }

  /** {@link addTicketAfterCommit} for several messages of one account, in their order. */
  private async addTicketsAfterCommit({
    input,
    lane,
    tickets,
  }: {
    input: Pick<
      SaveWaitingMessageInput,
      'databaseHandle' | 'scope' | 'organizationId' | 'channelAccountId'
    >;
    lane: InstagramSendLane;
    tickets: readonly WaitingMessageTicket[];
  }): Promise<void> {
    const scope = input.scope;
    const enqueue = this.options.enqueueFastMessage;
    const markIdleLaneDue = this.options.markIdleLaneDue;
    const isWired =
      lane === 'fast'
        ? enqueue !== undefined
        : (lane === 'slow' || lane === 'reply') && markIdleLaneDue !== undefined;
    if (!isWired || scope === undefined) return;
    const account = await new ChannelAccountRepository(
      input.databaseHandle as RequestScopedPostgresDatabase,
    ).findById({ organizationId: input.organizationId, channelAccountId: input.channelAccountId });
    if (account === null) return;
    const addTicket = async ({ notBefore, ...ticket }: WaitingMessageTicket): Promise<void> => {
      if (lane === 'slow' || lane === 'reply') {
        // Never throws: a failed mark or add is logged, the repair wakes the lane (§ 1.10).
        await markIdleLaneDue?.({
          scope,
          organizationId: input.organizationId,
          channelAccountId: input.channelAccountId,
          channelAccountPublicId: account.public_id,
          lane,
          dueAt: notBefore,
        });
        return;
      }
      try {
        await enqueue?.({
          organizationPublicId: scope.organizationPublicId,
          channelAccountPublicId: account.public_id,
          instagramMessagePublicId: ticket.publicId,
          automationRunStartedAt: ticket.automationRunStartedAt.toISOString(),
          tries: ticket.tries,
          ...(ticket.reopenCount === undefined ? {} : { reopenCount: ticket.reopenCount }),
          delayMilliseconds: Math.max(notBefore.getTime() - serverNow(), 0),
        });
      } catch (error) {
        logger.warn(
          { error_name: (error as Error | null)?.name },
          'app.instagram_send.enqueue_failed',
        );
      }
    };
    await runEnqueueAfterCommit(async () => {
      for (const ticket of tickets) await addTicket(ticket);
    });
  }

  /**
   * A message `unknown` proved `sent` by her tap on its button — the payload's third part
   * (`<aut_…>::<run_…>::<igm_…>`, plan §14, WH8): the intake calls it in the event's unit (ROUTE row
   * R38), before the tap moves the run. Answers whether it moved.
   *
   * @remarks
   * Algorithm: one guarded update `unknown` → `sent` on the caller's handle, then, only when it
   * moved, the proved-sent report (fix-instagram-automation-test-run SN4): its run hears `sent`, a
   * broadcast message's recipient settles `sent`, a DM is written to her conversation with its
   * `dms_sent`. Failure modes: database errors roll the caller's unit back. Side effects: the row,
   * the run's next step (a run waiting for `any` at this step moves on — fix-late-send-proof B2 — so
   * the engine then takes the same tap as the answer to a sent message, never as "her next action"
   * that sends the step once more, D17), the recipient and the broadcast's numbers (and its next
   * message), the conversation message and the day count. A second tap finds the row `sent` and
   * changes nothing. Notes: the run is told in the tap's unit, before the engine, in the one lock
   * order (her contact, then automation → run), as the echo's proof is.
   */
  async markTappedMessageSent({
    scope,
    databaseHandle,
    organizationId,
    messagePublicId,
  }: {
    /** The intake's organization scope — the run's report joins the tap's unit with it. */
    scope: OrganizationPrincipalDatabaseScope;
    databaseHandle: SaveWaitingMessageInput['databaseHandle'];
    organizationId: number;
    messagePublicId: string;
  }): Promise<boolean> {
    const moved = await new InstagramOutgoingMessageRepository(databaseHandle).markUnknownSent({
      organizationId,
      publicId: messagePublicId,
    });
    if (moved === null) return false;
    await this.reportProvedSent({
      scope,
      databaseHandle: databaseHandle as RequestScopedPostgresDatabase,
      message: moved,
    });
    return true;
  }

  /**
   * The step of the message whose button she tapped — the payload's third part (`igm_…`): the run
   * engine takes a tap only on the button of the step its run waits at (fix-instagram-flow-tests
   * S-PERSON-26 — a late hello tap never answers the follow ask). `null` when no row has the id.
   *
   * @remarks
   * Algorithm: one read of the row's type on the caller's handle, mapped to its step. Failure
   * modes: database errors roll the caller's unit back. Side effects: none.
   */
  async findTappedMessageStep({
    databaseHandle,
    organizationId,
    messagePublicId,
  }: {
    databaseHandle: SaveWaitingMessageInput['databaseHandle'];
    organizationId: number;
    messagePublicId: string;
  }): Promise<ChannelMessageStep | null> {
    const messageType = await new InstagramOutgoingMessageRepository(
      databaseHandle,
    ).findTypeByPublicId({ organizationId, publicId: messagePublicId });
    return messageType === null
      ? null
      : instagramOutgoingMessageStepOf(messageType as InstagramOutgoingMessageType);
  }

  /** A run place saved again (SN16, D17): reopen a `sent` question or an `unknown` step once more. */
  /**
   * Locks the run's place for this message and, when a row already holds it, reuses that row
   * (adding a fast ticket when it goes back to waiting). Answers `null` when the place is free.
   */
  private async reuseLockedRunPlace({
    repository,
    input,
    place,
    notBefore,
    automationRunId,
    automationRunStartedAt,
  }: {
    repository: InstagramOutgoingMessageRepository;
    input: SaveWaitingMessageInput;
    place: Extract<ReturnType<typeof chooseInstagramOutgoingMessagePlace>, { kind: 'place' }>;
    notBefore: Date;
    automationRunId: number;
    automationRunStartedAt: Date;
  }): Promise<SaveWaitingMessageResult | null> {
    const existing = await repository.lockRunPlace({
      organizationId: input.organizationId,
      automationRunId,
      automationRunStartedAt,
      messageType: place.messageType,
      messageNumber: input.messageNumber,
      messageKind: input.messageKind,
    });
    if (existing === null) return null;
    const { result: reused, asks } = await this.reuseRunPlace({
      repository,
      existing,
      place,
      input,
      notBefore,
    });
    if (reused.status === 'waiting' && existing.status !== 'waiting') {
      await this.addTicketAfterCommit({
        input,
        place,
        ticket: {
          publicId: reused.messagePublicId,
          automationRunStartedAt: existing.automation_run_started_at,
          tries: 0,
          reopenCount: asks,
        },
        notBefore,
      });
    }
    return reused;
  }

  private async reuseRunPlace({
    repository,
    existing,
    place,
    input,
    notBefore,
  }: {
    repository: InstagramOutgoingMessageRepository;
    existing: InstagramOutgoingMessageRow;
    place: Extract<ReturnType<typeof chooseInstagramOutgoingMessagePlace>, { kind: 'place' }>;
    input: SaveWaitingMessageInput;
    notBefore: Date;
  }): Promise<{ result: SaveWaitingMessageResult; asks: number }> {
    const kept = { asks: existing.asks };
    if (existing.status === 'waiting' || existing.status === 'sending') {
      return { ...kept, result: { messagePublicId: existing.public_id, status: 'waiting' } };
    }
    if (existing.status !== 'sent' && existing.status !== 'unknown') {
      return { ...kept, result: { messagePublicId: null, status: 'skipped', reason: 'duplicate' } };
    }
    const reopened = await repository.reopenAsWaiting({
      row: existing,
      values: {
        lane: place.lane,
        channel: place.channel,
        notBefore,
        versionNumber: input.versionNumber,
        wordingNumber: input.wordingNumber,
      },
      isFenced: env.SEND_FENCE_ENABLED,
    });
    return reopened === null
      ? { ...kept, result: { messagePublicId: null, status: 'skipped', reason: 'duplicate' } }
      : {
          asks: reopened.asks,
          result: { messagePublicId: reopened.public_id, status: 'waiting' },
        };
  }

  /**
   * Cancels the selected waiting messages (`cancelled` with the reason — a delete, a pause with
   * Cancel, a live edit, the 7-day wait, her answer before a nudge). Answers how many.
   *
   * @remarks
   * Algorithm: one guarded update of `waiting` rows on the caller's handle (or the request's unit).
   * Failure modes: an unknown reason throws. Side effects: the rows.
   */
  async cancelWaitingMessages(selection: ChannelWaitingMessageSelection): Promise<number> {
    return new InstagramOutgoingMessageRepository(selection.databaseHandle).endWaiting({
      selection,
      status: 'cancelled',
      reason: messageReasonOf(selection.reason),
    });
  }

  /**
   * Cancels the waiting messages of what a live edit removed (#21, D9) and names their runs, so the
   * engine ends the ones held at them in the same commit.
   *
   * @remarks
   * Algorithm: one guarded update of `waiting` rows on the caller's handle; a row being sent is left
   * to its result, a text's picture is not named (its result never moves the run). Failure modes: an
   * unknown reason throws. Side effects: the rows.
   */
  async cancelRemovedStepMessages({
    databaseHandle,
    organizationId,
    automationId,
    steps,
    messageNumbers,
    reason,
  }: ChannelRemovedStepSelection): Promise<ChannelCancelledRunMessage[]> {
    const cancelled = await new InstagramOutgoingMessageRepository(
      databaseHandle,
    ).cancelWaitingOfRemovedParts({
      organizationId,
      automationId,
      messageTypes: instagramMessageTypesOfSteps(steps),
      messageNumbers,
      reason: messageReasonOf(reason),
    });
    return cancelled.map((row) => ({
      automationRunId: row.automation_run_id,
      step: instagramOutgoingMessageStepOf(row.message_type),
      messageNumber: row.message_number,
    }));
  }

  /**
   * Gives the list messages of the automation's open runs their place in the edited list and names
   * the runs that now wait for each (fix-lane-thirteen-edge-cases #2, D21–D23).
   *
   * @remarks
   * Algorithm: {@link InstagramOutgoingMessageRepository.moveListMessagesOfOpenRuns} on the caller's
   * handle, then a ticket after the commit for each text and picture written anew, in their order, as
   * a save adds it. Failure modes: a database error rolls the edit back. Side effects: the rows'
   * numbers, a removed message's waiting rows cancelled, the next message's rows, their tickets.
   */
  async moveListMessages({
    databaseHandle,
    scope,
    ...selection
  }: ChannelMovedMessageSelection): Promise<ChannelMovedRuns[]> {
    const { moved, written } = await new InstagramOutgoingMessageRepository(
      databaseHandle,
    ).moveListMessagesOfOpenRuns(selection);
    const accountIds = new Set(written.map((row) => row.channel_account_id));
    for (const channelAccountId of accountIds) {
      await this.addTicketsAfterCommit({
        input: {
          databaseHandle,
          scope,
          organizationId: selection.organizationId,
          channelAccountId,
        },
        lane: 'fast',
        tickets: written
          .filter((row) => row.channel_account_id === channelAccountId)
          .map((row) => ({
            publicId: row.public_id,
            automationRunStartedAt: row.automation_run_started_at,
            tries: row.tries,
            notBefore: row.not_before ?? serverDate(),
          })),
      });
    }
    return moved;
  }

  /**
   * Whether the run already got the list message at that number (fix-lane-thirteen-edge-cases #2).
   *
   * @remarks
   * Algorithm: one indexed read on the caller's handle. Failure modes: none of its own. Side effects:
   * none.
   */
  async isListMessagePassed({
    databaseHandle,
    ...selection
  }: ChannelListMessageSelection): Promise<boolean> {
    return new InstagramOutgoingMessageRepository(databaseHandle).isListMessagePassed(selection);
  }

  /**
   * Whether a message at that place of the run is still `waiting`, `sending` or `unknown` (#21, D10).
   *
   * @remarks
   * Algorithm: one indexed read on the caller's handle. Failure modes: none of its own. Side effects:
   * none.
   */
  async hasUnsettledRunMessage({
    databaseHandle,
    steps,
    ...place
  }: ChannelRunMessageSelection): Promise<boolean> {
    return new InstagramOutgoingMessageRepository(databaseHandle).hasUnsettledOfRun({
      ...place,
      messageTypes: instagramMessageTypesOfSteps(steps),
    });
  }

  /**
   * Whether a new run's opening DM could go to her now (#15, D12): yes in an open chat or for a Live
   * comment; as a slow private reply, only when the 24-hour person rule does not hold it
   * ({@link instagramOpeningHeldUntil}), no opening of hers is going out and none of another run waits
   * for a lane that would send it: that one goes first and starts those hours. One its lane leaves
   * alone (its automation paused) holds nobody; sent later, it waits out the hours itself. No in any
   * lane while a person has taken her conversation: the claim refuses every DM to her until the release.
   *
   * @remarks
   * Algorithm: the hand-off hold, then her openings on their way, then her chat's times — a send's
   * result writes both in one commit, so an opening that just went shows in one of the two. A lane's
   * stop or quiet hours do not count: they hold every person's message alike. Failure modes: none of
   * its own. Side effects: her waiting openings stay locked to the end of the caller's transaction.
   */
  async canOpeningMessageGoNow({
    databaseHandle,
    organizationId,
    contactId,
    triggerType,
    answersEventId,
    replacedRunId,
  }: ChannelOpeningMessageCheck): Promise<boolean> {
    const repository = new InstagramOutgoingMessageRepository(databaseHandle);
    if (await repository.isContactConversationTaken({ organizationId, contactId })) return false;
    const isGoingOut = await repository.isOpeningMessageGoingOut({
      organizationId,
      contactId,
      replacedRunId,
    });
    const { lastOpeningMessageAt, ...windowFacts } = await repository.findChatWindowFacts({
      organizationId,
      contactId,
    });
    const now = serverDate();
    const place = chooseInstagramOutgoingMessagePlace({
      step: 'hello',
      triggerType,
      answersEventId,
      isWindowOpen: isInstagramChatWindowOpen({ ...windowFacts, now }),
    });
    if (place.kind === 'skip') return false;
    if (place.lane !== 'slow') return true;
    return !isGoingOut && instagramOpeningHeldUntil({ lastOpeningMessageAt, now }) === null;
  }

  /**
   * Skips the selected waiting messages (`skipped` with the reason — her pause or opt-out, her erase
   * `contact_deleted` (fix-instagram-flow-tests S-SEND-07), P35's `replaced`). Answers how many.
   *
   * @remarks
   * Algorithm: as {@link cancelWaitingMessages}. Failure modes: an unknown reason throws. Side
   * effects: the rows.
   */
  async skipWaitingMessages(selection: ChannelWaitingMessageSelection): Promise<number> {
    return new InstagramOutgoingMessageRepository(selection.databaseHandle).endWaiting({
      selection,
      status: 'skipped',
      reason: messageReasonOf(selection.reason),
    });
  }

  /**
   * Her messages of about the last 30 days, newest first, after the cursor (route 24, CT14) — ids,
   * statuses and reasons, never text.
   *
   * @remarks
   * Algorithm: one read in the scope's unit. Failure modes: none of its own. Side effects: none.
   */
  async listContactMessages({
    scope,
    organizationId,
    contactId,
    after,
    limit,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    contactId: number;
    after: ChannelActivityCursor | null;
    limit: number;
  }): Promise<ChannelContactMessageEntry[]> {
    const rows = await withAppDatabaseContext({
      scope,
      callback: (databaseHandle) =>
        new InstagramOutgoingMessageRepository(databaseHandle).listContactMessages({
          organizationId,
          contactId,
          after,
          limit,
        }),
    });
    return rows.map((row) => ({
      id: row.id,
      publicId: row.public_id,
      occurredAt: row.cursor_created_at,
      automation:
        row.automation_public_id === null
          ? null
          : { id: row.automation_public_id, name: row.automation_name ?? '' },
      automationRunPublicId: row.automation_run_public_id,
      broadcastPublicId: row.broadcast_public_id,
      messageType: row.message_type,
      // A message a live edit removed has no place in the list any more.
      messageNumber: isRemovedMessageNumber(row.message_number) ? null : row.message_number,
      status: row.status,
      reason: row.reason,
      channel: row.channel,
    }));
  }

  /**
   * Counts the failed messages of an automation or a contact of about the last 30 days: how many can
   * go again now and why the others cannot (SN18) — changes nothing.
   *
   * @remarks
   * Algorithm: one grouped read in the scope's unit. Failure modes: none of its own. Side effects:
   * none.
   */
  async summarizeFailedMessages(
    target: ChannelFailedMessagesTarget,
  ): Promise<ChannelFailedMessagesSummary> {
    const counts = await withAppDatabaseContext({
      scope: target.scope,
      callback: (databaseHandle) =>
        new InstagramOutgoingMessageRepository(databaseHandle).countFailedByVerdict({
          organizationId: target.organizationId,
          by: target.by,
          id: target.id,
        }),
    });
    const notRetryable = emptyBlocks();
    let failedCount = 0;
    let retryableCount = 0;
    for (const { verdict, count } of counts) {
      failedCount += count;
      if (verdict === 'retryable') retryableCount += count;
      else notRetryable[verdict] += count;
    }
    return { failedCount, retryableCount, notRetryable, horizonDays: INSTAGRAM_MESSAGE_KEEP_DAYS };
  }

  /**
   * One press of "Retry failed messages" (SN18): the summary, then the `retry-failed` job when it is
   * wired (R46), else the retry itself in the request ({@link retryAllowedFailedMessages}).
   *
   * @remarks
   * Algorithm: count, then queue or run. Failure modes: a database error propagates (pieces already
   * committed stay). Side effects: the job, or the rows back to `waiting`.
   */
  async retryFailedMessages(
    target: ChannelFailedMessagesTarget,
  ): Promise<ChannelFailedMessagesRetry> {
    const summary = await this.summarizeFailedMessages(target);
    if (summary.retryableCount === 0) {
      return { summary, expectedRetryCount: 0, isQueued: false };
    }
    if (this.options.retryQueue !== undefined) {
      await this.options.retryQueue.enqueueRetryFailed({
        organizationPublicId: target.scope.organizationPublicId,
        by: target.by,
        ownerPublicId: target.ownerPublicId,
      });
      return { summary, expectedRetryCount: summary.retryableCount, isQueued: true };
    }
    await this.retryAllowedFailedMessages({ target });
    return { summary, expectedRetryCount: summary.retryableCount, isQueued: false };
  }

  /**
   * The retry's work (WC-42 — the `retry-failed` job's body from R46): the allowed failed messages
   * back to `waiting`, {@link INSTAGRAM_MESSAGE_RETRY_PIECE_SIZE} per commit, each at most once
   * (`owner_retry_at`), re-checked under their contacts' locks. Answers how many.
   *
   * @remarks
   * Algorithm: pieces until one comes back short; every piece of one press shares its time. In each
   * piece's commit a retried message's run that ended `failed` is reopened, its open key back
   * (`reopenRetriedRuns`, plan §33.10 rule 4 — R46); a message whose automation and person hold
   * another open run stays `failed`. Each retried row adds 1 to `asks`, so its fast ticket's id is
   * new (fix-instagram-automation-test-run SN3). After each commit, `options.afterPiece` with the
   * piece's accounts and fast messages (the job tickets them at once). Each piece runs in
   * `options.runInDatabaseSlot` when given (the job's slot).
   * Failure modes: a database error stops it (committed pieces stay; a repeat retries only the rest).
   * Side effects: the rows, the runs, their keys and events. Notes: without `afterPiece` (the
   * in-request retry of a unit test) the repair tickets them (WC-13, R47).
   */
  async retryAllowedFailedMessages({
    target,
    ...options
  }: InstagramOutgoingMessageRetryOptions & {
    target: ChannelFailedMessagesTarget;
  }): Promise<number> {
    const retriedAt = serverDate();
    const runInSlot = options.runInDatabaseSlot ?? (<T>(callback: () => Promise<T>) => callback());
    let total = 0;
    for (;;) {
      const piece = await runInSlot(() =>
        withAppDatabaseContext({
          scope: target.scope,
          callback: async (databaseHandle) => {
            const retried = await new InstagramOutgoingMessageRepository(
              databaseHandle,
            ).retryFailedPiece({
              owner: { organizationId: target.organizationId, by: target.by, id: target.id },
              limit: INSTAGRAM_MESSAGE_RETRY_PIECE_SIZE,
              retriedAt,
            });
            if (retried.runs.length > 0 && this.options.reopenRetriedRuns !== undefined) {
              await this.options.reopenRetriedRuns({
                databaseHandle: brandWorkerContextDatabaseHandle(databaseHandle),
                organizationId: target.organizationId,
                runs: retried.runs,
              });
            }
            return retried;
          },
        }),
      );
      total += piece.count;
      if (piece.count > 0 && options.afterPiece !== undefined) {
        await options.afterPiece({
          channelAccounts: piece.channelAccounts,
          fastMessages: piece.fastMessages.map((message) => ({
            channelAccountPublicId: message.channel_account_public_id,
            instagramMessagePublicId: message.public_id,
            automationRunStartedAt: message.automation_run_started_at.toISOString(),
            tries: message.tries,
            reopenCount: message.asks,
          })),
        });
      }
      if (piece.count < INSTAGRAM_MESSAGE_RETRY_PIECE_SIZE) return total;
    }
  }

  /**
   * The retry job's owner (WC-42 — R46): the automation or contact its public id names, as the
   * retry's target in the job's scope; `null` when gone (the job then does nothing).
   *
   * @remarks
   * Algorithm: one read in the scope's unit (RLS keeps it inside the organization). Failure modes:
   * none of its own. Side effects: none.
   */
  async resolveFailedMessagesTarget({
    scope,
    by,
    ownerPublicId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    by: 'automation' | 'contact';
    ownerPublicId: string;
  }): Promise<ChannelFailedMessagesTarget | null> {
    const owner = await withAppDatabaseContext({
      scope,
      callback: (databaseHandle) =>
        new InstagramOutgoingMessageRepository(databaseHandle).findFailedMessagesOwner({
          organizationPublicId: scope.organizationPublicId,
          by,
          ownerPublicId,
        }),
    });
    return owner === null
      ? null
      : { scope, organizationId: owner.organizationId, by, id: owner.id, ownerPublicId };
  }

  /**
   * The webhook receiver's own-echo lookup (WHQ1, P62): the Meta ids among `messageIds` this account
   * sent — the receiver drops their echoes, so our own messages save nothing.
   *
   * @remarks
   * Algorithm: one read in the scope's unit (the store unit when one is open). Failure modes: none of
   * its own. Side effects: none.
   */
  readonly findOwnSentMessageIds: InstagramOwnSentMessageLookup = async ({
    scope,
    channelAccount,
    messageIds,
  }) => {
    const found = await withAppDatabaseContext({
      scope,
      callback: (databaseHandle) =>
        new InstagramOutgoingMessageRepository(databaseHandle).findOwnSentMessageIds({
          organizationId: channelAccount.organizationId,
          channelAccountId: channelAccount.channelAccountId,
          messageIds,
        }),
    });
    return new Set(found);
  };

  /**
   * What an echo may be one of with the fence off: her unconfirmed direct messages
   * (`listUnconfirmedDirectMessagesSince`). A template echo (`echoFingerprint` `null`) says nothing
   * of its text, so one waiting for its retry, or already `sent`, stays only when it is itself a
   * template by its automation's steps (fix-automation-delivery-and-builder #22).
   */
  private async listEchoCandidates({
    databaseHandle,
    ...query
  }: Parameters<InstagramOutgoingMessageRepository['listUnconfirmedDirectMessagesSince']>[0] & {
    databaseHandle: RequestScopedPostgresDatabase;
  }): Promise<InstagramOutgoingMessageRow[]> {
    const candidates = await new InstagramOutgoingMessageRepository(
      databaseHandle,
    ).listUnconfirmedDirectMessagesSince(query);
    if (query.echoFingerprint !== null) return candidates;
    const automations = new AutomationRepository(databaseHandle);
    const matching: InstagramOutgoingMessageRow[] = [];
    for (const message of candidates) {
      const isTemplateNeeded =
        message.status === 'sent' || (message.status === 'waiting' && message.asks === 0);
      if (isTemplateNeeded && message.automation_id !== null) {
        const automation = await automations.findByIdIncludingDeleted({
          organizationId: query.organizationId,
          automationId: message.automation_id,
        });
        if (
          automation === null ||
          !isInstagramTemplateMessage({ message, steps: automation.steps })
        ) {
          continue;
        }
      }
      matching.push(message);
    }
    return matching;
  }

  /**
   * The answer to an echo of ours that settles nothing (fence off): one of our messages already
   * holds its id (`confirmed`), or one to her is still being sent (`in_flight`); else `null`. Called
   * after the candidates' read, so a send saved in between is found by its id.
   */
  private async answerUnsettledEcho({
    databaseHandle,
    candidates,
    organizationId,
    channelAccountId,
    instagramMessageId,
  }: {
    databaseHandle: RequestScopedPostgresDatabase;
    candidates: readonly InstagramOutgoingMessageRow[];
    organizationId: number;
    channelAccountId: number;
    instagramMessageId: string;
  }): Promise<'confirmed' | 'in_flight' | null> {
    const holders = await new InstagramOutgoingMessageRepository(
      databaseHandle,
    ).findOwnSentMessageIds({
      organizationId,
      channelAccountId,
      messageIds: [instagramMessageId],
    });
    if (holders.length > 0) return 'confirmed';
    return candidates.some((candidate) => candidate.status === 'sending') ? 'in_flight' : null;
  }

  /**
   * An echo of the owner's chat to her that may be one of our own messages whose send was not saved
   * with Meta's id yet (WH10, WHQ1 / P62): her direct messages `sending` or `unknown` without an id,
   * changed in the `withinMinutes` before the echo's own time (`echoOccurredAt` — a webhook backlog
   * never pushes our own echo out of its window, fix-late-send-proof B3). Exactly one `unknown` → it
   * takes the echo's id and stays `unknown` — a match by time alone is no proof, so nothing is
   * reported and her next message or tap may send it once more (D17; fix-instagram-flow-tests,
   * S-META-11) — (`confirmed`: the echo is ours); exactly one `sent` without an id (her
   * tap proved it first and reported it) → the echo's id written, nothing reported again
   * (`confirmed`); exactly one `waiting` again after a send without an id (her next action
   * re-opened it, D17) → `sent` with the echo's id, reported proved sent, the re-ask never sent
   * (`confirmed` — fix-unknown-question-reask B5; a claim that won first → `in_flight`); a private
   * reply waiting for its retry after a call with no clear answer settles the same way, before the
   * retry, when the echo is that call's by its fingerprint, or both are templates
   * (fix-automation-delivery-and-builder #22); an echo whose id one of our messages already holds is
   * that message's (`confirmed`) and settles nothing else; one still
   * `sending`, or a re-opened row among several → `in_flight` (the echo is ours); otherwise `none` —
   * the owner typed it by hand.
   *
   * @remarks
   * Algorithm: joins intake's open unit (the event's one transaction): the candidates' read, then
   * the message that holds the echo's id (in this order, so a send saved between the two reads is seen
   * by one of them), then the guarded write (the `unknown`'s id; a re-opened row's `sent` and its proved-sent report
   * in the same commit, as the result save does). Failure modes: a database error rolls the event
   * back. Side effects: the message row, the run's next step or the broadcast recipient (its numbers and next message), the
   * conversation message and its `dms_sent`. Notes: no message text is stored, so the
   * match is by person and time, not by text. With `SEND_FENCE_ENABLED` (fix-dm-engine-hardening
   * WH8, SNM4) the match is by the payload fingerprint instead — a single time-window match is never
   * proof: see {@link matchEchoByFingerprint}.
   */
  async matchEchoedMessage({
    scope,
    organizationId,
    channelAccountId,
    contactInstagramUserId,
    instagramMessageId,
    withinMinutes,
    echoText,
    echoAttachmentType,
    echoOccurredAt,
  }: InstagramSendLaneTarget & {
    /** Her Instagram id (the echo's recipient). */
    contactInstagramUserId: string;
    /** The echo's `mid`. */
    instagramMessageId: string;
    withinMinutes: number;
    /** The echo's `text` (fix-dm-engine-hardening WH8: its fingerprint); `null` when none. */
    echoText?: string | null | undefined;
    /** The echo's first attachment's type; `null` when none. */
    echoAttachmentType?: string | null | undefined;
    /**
     * The echo's own time (Meta's timestamp, the event's `occurred_at`) — the window is counted back
     * from it, never from when the intake takes it (fix-late-send-proof B3); absent — now.
     */
    echoOccurredAt?: Date | null | undefined;
  }): Promise<'confirmed' | 'in_flight' | 'none' | 'held' | 'duplicate'> {
    const windowEnd = echoWindowEndOf(echoOccurredAt);
    if (env.SEND_FENCE_ENABLED) {
      return this.matchEchoByFingerprint({
        scope,
        organizationId,
        channelAccountId,
        contactInstagramUserId,
        echoOccurredAt: windowEnd,
        providerMessageId: instagramMessageId,
        payloadFingerprint: fingerprintInstagramPayload({
          recipientInstagramUserId: contactInstagramUserId,
          text: echoText ?? null,
          attachmentType: echoAttachmentType ?? null,
        }),
      });
    }
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const repository = new InstagramOutgoingMessageRepository(databaseHandle);
        const candidates = await this.listEchoCandidates({
          databaseHandle,
          organizationId,
          channelAccountId,
          contactInstagramUserId,
          since: new Date(windowEnd.getTime() - withinMinutes * MILLISECONDS_PER_MINUTE),
          echoFingerprint: unfencedEchoFingerprintOf({
            recipientInstagramUserId: contactInstagramUserId,
            text: echoText ?? null,
            attachmentType: echoAttachmentType ?? null,
          }),
        });
        const answer = await this.answerUnsettledEcho({
          databaseHandle,
          candidates,
          organizationId,
          channelAccountId,
          instagramMessageId,
        });
        if (answer !== null) return answer;
        const [only] = candidates;
        if (only === undefined) return 'none';
        if (candidates.length !== 1) {
          // A re-opened row among them: the echo is ours, which one is unclear — never the owner's.
          return candidates.some((candidate) => candidate.status === 'waiting')
            ? 'in_flight'
            : 'none';
        }
        const key = {
          organizationId,
          publicId: only.public_id,
          automationRunStartedAt: only.automation_run_started_at,
        };
        if (only.status === 'waiting') {
          // Re-opened by her next action before this echo came (D17): the echo proves the earlier
          // call, so the row is `sent` and the re-ask never goes (fix-unknown-question-reask B5).
          const settled = await repository.markWaitingSent({ key, instagramMessageId });
          // A claim that won first is sending it again: still ours, never the owner's.
          if (settled === null) return 'in_flight';
          if (isEarlierSendCounted(settled)) {
            await this.reportProvedSent({ scope, databaseHandle, message: settled });
          } else {
            await this.recordEchoSettledSend({ scope, databaseHandle, message: settled });
          }
          return 'confirmed';
        }
        if (only.status === 'sent') {
          // Her tap proved it first and reported it: the echo only adds Meta's id, so it is not
          // taken for a hand-typed message (a second thread copy and her quiet time).
          const { written } = await repository.writeProviderMessageId({
            key,
            providerMessageId: instagramMessageId,
          });
          return written === null ? 'none' : 'confirmed';
        }
        // Matched by person and time alone — no proof (fix-instagram-flow-tests, S-META-11): the
        // `unknown` stays `unknown`, never sent again by itself (D17); it takes the echo's id, so the
        // echo is ours — never a hand-typed message, never her quiet time.
        const message = await repository.writeEchoIdOnUnknown({ key, instagramMessageId });
        return message === null ? 'none' : 'confirmed';
      },
    });
  }

  /**
   * The fenced echo match (fix-dm-engine-hardening WH8, SNM4 — duplicate net 2): an echo of one of
   * our sends is matched by its payload fingerprint against her attempts of the
   * `INSTAGRAM_ECHO_HOLD_MINUTES` before the echo's own time (fix-late-send-proof B3), never by time
   * alone.
   *
   * @remarks
   * - **Algorithm:** her contact by her Instagram id; {@link reconcileEcho}: no attempt with the
   *   fingerprint → `none` (the owner typed it); one whose Meta id is this echo's → `confirmed`
   *   (already matched); exactly one call without an id whose message is `unknown` → it becomes
   *   `sent` with the echo's id (`confirmed`); every attempt already has another id → a second
   *   delivery (`duplicate`, `net="echo"`); else the echo is held in
   *   `app.instagram_unmatched_echoes` for the save that writes its id to claim (`held`) — and more
   *   held echoes with the fingerprint than calls still without an id is a duplicate too.
   * - **Failure modes:** a database error rolls the intake's event back (it is tried again).
   * - **Side effects:** the held echo, the message and its run's next step; the duplicate metric
   *   and a warning log (ids only).
   * - **Notes:** joins the intake's open unit.
   */
  async matchEchoByFingerprint({
    scope,
    organizationId,
    channelAccountId,
    contactInstagramUserId,
    providerMessageId,
    payloadFingerprint,
    echoOccurredAt,
  }: InstagramSendLaneTarget & {
    /** The echo's own time — the window ends there (never later than now); absent — now. */
    echoOccurredAt?: Date | null | undefined;
    contactInstagramUserId: string;
    providerMessageId: string;
    payloadFingerprint: string;
  }): Promise<'confirmed' | 'none' | 'held' | 'duplicate'> {
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const echoes = new InstagramUnmatchedEchoRepository(databaseHandle);
        const contactId = await echoes.findContactId({
          organizationId,
          channelAccountId,
          contactInstagramUserId,
        });
        if (contactId === null) return 'none';
        const target = { organizationId, channelAccountId, contactId };
        const since = new Date(
          echoWindowEndOf(echoOccurredAt).getTime() -
            INSTAGRAM_ECHO_HOLD_MINUTES * MILLISECONDS_PER_MINUTE,
        );
        const reconciled = await this.reconcileEcho({
          scope,
          databaseHandle,
          target,
          providerMessageId,
          payloadFingerprint,
          since,
        });
        switch (reconciled.outcome) {
          case 'none':
            return 'none';
          case 'matched':
          case 'confirmed':
            return 'confirmed';
          case 'duplicate':
            countDuplicate({ net: 'echo', organizationId, providerMessageId });
            return 'duplicate';
          default: {
            await echoes.hold({ target, providerMessageId, payloadFingerprint });
            const held = await echoes.countHeld({ target, payloadFingerprint, since });
            if (held > reconciled.openCount) {
              countDuplicate({ net: 'echo', organizationId, providerMessageId });
              return 'duplicate';
            }
            return 'held';
          }
        }
      },
    });
  }

  /**
   * Meta's id of a call, written first and unfenced (fix-dm-engine-hardening SNM2, SNM3 — duplicate
   * net 1), in its own commit before the result save.
   *
   * @remarks
   * - **Algorithm:** one unit: the id on the attempt (once); on the message when it has none — an
   *   `unknown` message becomes `sent` and is reported proved sent — its run, or its broadcast
   *   recipient, and her conversation (fix-instagram-automation-test-run SN4); the held echo with
   *   this id is claimed. A message that already holds **another** id was delivered twice: counted
   *   (`net="save"`) and logged; it stays `sent`.
   * - **Failure modes:** a database error propagates (the send core retries it inside the send; a
   *   lost id is still found by the echo, net 2).
   * - **Side effects:** the attempt, the message, the held echo, the run's next step or the
   *   broadcast recipient (its numbers and next message), the conversation message and its
   *   `dms_sent` — once: the write locks the row and reports only when it moved it `unknown` →
   *   `sent` (`writeProviderMessageId`'s `isProvedSent`), so a second proof, or her tap proving it
   *   meanwhile, reports nothing (fix-instagram-automation-test-run Close review); the duplicate
   *   metric.
   */
  async recordProviderMessageId({
    scope,
    key,
    attempt,
    channelAccountId,
    providerMessageId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    key: InstagramOutgoingMessageKey;
    attempt: InstagramSendAttemptKey;
    channelAccountId: number;
    providerMessageId: string;
  }): Promise<'written' | 'duplicate' | 'kept'> {
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        await new InstagramSendAttemptRepository(databaseHandle).recordProviderMessageId({
          key: attempt,
          providerMessageId,
        });
        await new InstagramUnmatchedEchoRepository(databaseHandle).claimByProviderMessageId({
          organizationId: key.organizationId,
          channelAccountId,
          providerMessageId,
        });
        const messages = new InstagramOutgoingMessageRepository(databaseHandle);
        // The write locks the row first, so a concurrent tap proof is seen, never reported twice.
        const { before, written, isProvedSent } = await messages.writeProviderMessageId({
          key,
          providerMessageId,
        });
        if (written !== null) {
          if (isProvedSent) {
            await this.reportProvedSent({ scope, databaseHandle, message: written });
          }
          return 'written';
        }
        const existing = before?.instagram_message_id ?? null;
        if (existing !== null && existing !== providerMessageId) {
          countDuplicate({ net: 'save', organizationId: key.organizationId, providerMessageId });
          return 'duplicate';
        }
        return 'kept';
      },
    });
  }

  /**
   * Duplicate net 3, before a resend (fix-dm-engine-hardening SNM5): a waiting message whose earlier
   * call (last `INSTAGRAM_ECHO_HOLD_MINUTES`) began without Meta's id, and whose echo is held with
   * that call's fingerprint, was delivered — it becomes `sent` with the echo's id instead of going
   * again. Answers whether it did.
   *
   * @remarks
   * Algorithm: one unit: the message's newest unconfirmed call, the held echo with its fingerprint
   * received after the call began, the guarded `waiting` → `sent`, the id on that attempt, the echo
   * claimed, then the settled message's bookkeeping (today's line, the run or the recipient told
   * `sent`) and her conversation's copy with its `dms_sent` (fix-instagram-automation-test-run SN4;
   * no text is stored). Failure modes: a database error propagates (the ticket goes back; nothing was sent).
   * Side effects: as the algorithm; `net="resend"` counts the prevented duplicate.
   */
  async settleProvenResend({
    scope,
    message,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    message: InstagramOutgoingMessageRow;
  }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const attempts = new InstagramSendAttemptRepository(databaseHandle);
        const earlier = await attempts.findLatestUnconfirmedCall({
          organizationId: message.organization_id,
          messageId: message.id,
          since: new Date(serverNow() - INSTAGRAM_ECHO_HOLD_MINUTES * MILLISECONDS_PER_MINUTE),
        });
        if (earlier === null) return false;
        const echoes = new InstagramUnmatchedEchoRepository(databaseHandle);
        const echo = await echoes.findHeld({
          target: {
            organizationId: message.organization_id,
            channelAccountId: earlier.channelAccountId,
            contactId: earlier.contactId,
          },
          payloadFingerprint: earlier.payloadFingerprint,
          since: earlier.callStartedAt,
        });
        if (echo === null) return false;
        const sent = await new InstagramOutgoingMessageRepository(databaseHandle).markWaitingSent({
          key: {
            organizationId: message.organization_id,
            publicId: message.public_id,
            automationRunStartedAt: message.automation_run_started_at,
          },
          instagramMessageId: echo.provider_message_id,
        });
        if (sent === null) return false;
        await attempts.recordProviderMessageId({
          key: earlier.key,
          providerMessageId: echo.provider_message_id,
        });
        await echoes.deleteById({ organizationId: message.organization_id, id: echo.id });
        await this.recordEchoSettledSend({ scope, databaseHandle, message: sent });
        countDuplicate({
          net: 'resend',
          organizationId: message.organization_id,
          providerMessageId: echo.provider_message_id,
        });
        return true;
      },
    });
  }

  /**
   * The held-echo duty's one echo (fix-dm-engine-hardening WC-9): matched again by its fingerprint,
   * as at intake — ours with an id → dropped; exactly one call without an id whose message is now
   * `unknown` → `sent` with the echo's id; a second delivery → counted (`net="echo"`) and dropped;
   * not ours → dropped; still waiting for a save → kept until `INSTAGRAM_ECHO_HOLD_MINUTES` pass,
   * then dropped.
   *
   * @remarks
   * Algorithm: one unit in the organization's scope (see {@link reconcileEcho}). Failure modes: a
   * database error propagates (the next minute tries again). Side effects: the echo, the message,
   * the run's next step; the duplicate metric.
   */
  async settleHeldEcho({
    scope,
    organizationId,
    echoId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    echoId: number;
  }): Promise<'gone' | 'matched' | 'confirmed' | 'duplicate' | 'dropped' | 'held'> {
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const echoes = new InstagramUnmatchedEchoRepository(databaseHandle);
        const echo = await echoes.findById({ organizationId, id: echoId });
        if (echo === null) return 'gone';
        const holdMilliseconds = INSTAGRAM_ECHO_HOLD_MINUTES * MILLISECONDS_PER_MINUTE;
        const reconciled = await this.reconcileEcho({
          scope,
          databaseHandle,
          target: {
            organizationId,
            channelAccountId: echo.channel_account_id,
            contactId: echo.contact_id,
          },
          providerMessageId: echo.provider_message_id,
          payloadFingerprint: echo.payload_fingerprint,
          since: new Date(echo.received_at.getTime() - holdMilliseconds),
        });
        const isExpired = echo.received_at.getTime() + holdMilliseconds <= serverNow();
        if (reconciled.outcome === 'open' && !isExpired) return 'held';
        await echoes.deleteById({ organizationId, id: echo.id });
        if (reconciled.outcome === 'duplicate') {
          countDuplicate({
            net: 'echo',
            organizationId,
            providerMessageId: echo.provider_message_id,
          });
        }
        if (reconciled.outcome === 'none' || reconciled.outcome === 'open') return 'dropped';
        return reconciled.outcome;
      },
    });
  }

  /**
   * An echo against her attempts with its fingerprint since `since` (SNM4): `none` (no such send),
   * `matched` (one already carries this id), `confirmed` (the only call without an id was `unknown`
   * — now `sent` with this id — or `sent` by her tap with no id yet — the id written, reported once
   * by the tap), `duplicate` (every such call already has another id), else `open`
   * with how many calls still have no id.
   */
  private async reconcileEcho({
    scope,
    databaseHandle,
    target,
    providerMessageId,
    payloadFingerprint,
    since,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    databaseHandle: RequestScopedPostgresDatabase;
    target: InstagramUnmatchedEchoTarget;
    providerMessageId: string;
    payloadFingerprint: string;
    since: Date;
  }): Promise<
    | { outcome: 'none' | 'matched' | 'confirmed' | 'duplicate' }
    | { outcome: 'open'; openCount: number }
  > {
    const attempts = new InstagramSendAttemptRepository(databaseHandle);
    const matches = await attempts.listFingerprintMatches({ ...target, payloadFingerprint, since });
    if (matches.length === 0) return { outcome: 'none' };
    if (matches.some((match) => match.providerMessageId === providerMessageId)) {
      return { outcome: 'matched' };
    }
    const open = matches.filter((match) => match.providerMessageId === null);
    if (open.length === 0) return { outcome: 'duplicate' };
    const [only] = open;
    if (open.length === 1 && only !== undefined) {
      const messages = new InstagramOutgoingMessageRepository(databaseHandle);
      const message = await messages.findById({
        organizationId: target.organizationId,
        id: only.messageId,
      });
      // `sent` with no Meta id: her tap proved it first — the echo adds the id, reports nothing.
      const isTapProved = message?.status === 'sent' && message.instagram_message_id === null;
      if (message?.status === 'unknown' || isTapProved) {
        await attempts.recordProviderMessageId({ key: only.key, providerMessageId });
        const { written, isProvedSent } = await messages.writeProviderMessageId({
          key: {
            organizationId: target.organizationId,
            publicId: message.public_id,
            automationRunStartedAt: message.automation_run_started_at,
          },
          providerMessageId,
        });
        if (written !== null) {
          // Reported only when this write moved it `unknown` → `sent` (a concurrent tap did not).
          if (isProvedSent)
            await this.reportProvedSent({ scope, databaseHandle, message: written });
          return { outcome: 'confirmed' };
        }
      }
    }
    return { outcome: 'open', openCount: open.length };
  }

  /**
   * A `waiting` message an echo of its earlier call settled `sent`, recorded as a sent result is. One
   * put back, or `failed` and retried by the owner, gave its month count back, so it is added again
   * here; a re-opened one still holds its earlier send's ({@link isEarlierSendCounted},
   * fix-automation-delivery-and-builder #22).
   */
  private async recordEchoSettledSend({
    scope,
    databaseHandle,
    message,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    databaseHandle: RequestScopedPostgresDatabase;
    message: InstagramOutgoingMessageRow;
  }): Promise<void> {
    await this.recordSettledMessage({
      input: { scope, reason: null },
      status: 'sent',
      message,
      databaseHandle,
    });
    await this.recordConversationMessage({ message, sent: null, databaseHandle });
    // The month last, as in the result save (`takeOutOfMonth`). An echo's webhook event goes on in this
    // unit; it locked her contact first, so a claim that needs both steps aside instead of crossing.
    if (!isEarlierSendCounted(message) && message.is_counted_as_direct_message) {
      await this.options.addMonthMessages?.({
        scope,
        organizationId: message.organization_id,
        channelAccountId: message.channel_account_id,
        count: 1,
      });
    }
  }

  /**
   * An `unknown` message proved `sent` late — Meta's id, an echo or her tap (fix-instagram-automation-test-run
   * SN4) — reported in the proof's unit: its run hears `sent` (her tap's too, fix-late-send-proof B2), a
   * broadcast message's recipient settles `sent` (message 1 adds
   * to the broadcast's `sent`; a `sent` message saves the next one), and a DM is written to her
   * conversation with its `dms_sent`. Only the unit whose guarded write moved the row calls it, and
   * the conversation is written once per Meta id and the recipient once per status, so a second
   * proof changes nothing. No text is stored for the message: the thread's copy has none.
   */
  private async reportProvedSent({
    scope,
    databaseHandle,
    message,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    databaseHandle: RequestScopedPostgresDatabase;
    message: InstagramOutgoingMessageRow;
  }): Promise<void> {
    const occurredAt = serverDate();
    // A text's picture (AS8): only the text's result moves the run or the broadcast.
    const isPicture = await this.isTextPicture({ message, databaseHandle });
    if (!isPicture && message.automation_run_id !== null) {
      await this.options.recordRunMessageResult({
        scope,
        databaseHandle,
        organizationId: message.organization_id,
        channelAccountId: message.channel_account_id,
        automationRunId: message.automation_run_id,
        automationRunStartedAt: message.automation_run_started_at,
        messagePublicId: message.public_id,
        step: instagramOutgoingMessageStepOf(
          message.message_type as Parameters<typeof instagramOutgoingMessageStepOf>[0],
        ),
        messageNumber: message.message_number,
        result: 'sent',
        reason: null,
        occurredAt,
      });
    } else if (!isPicture && message.broadcast_id !== null && message.message_number !== null) {
      await this.options.recordBroadcastMessageResult({
        databaseHandle,
        organizationId: message.organization_id,
        broadcastId: message.broadcast_id,
        contactId: message.contact_id,
        messagePublicId: message.public_id,
        messageNumber: message.message_number,
        result: 'sent',
        reason: null,
        occurredAt,
      });
    }
    await this.recordConversationMessage({ message, sent: null, databaseHandle });
  }

  /**
   * Route 63's waiting messages per lane (AC-7.12).
   *
   * @remarks
   * Algorithm: one grouped read in the scope's unit. Failure modes: none. Side effects: none.
   */
  async countWaitingByLane({
    scope,
    organizationId,
    channelAccountId,
  }: InstagramSendLaneTarget): Promise<Partial<Record<InstagramSendLane, number>>> {
    const rows = await withAppDatabaseContext({
      scope,
      callback: (databaseHandle) =>
        new InstagramOutgoingMessageRepository(databaseHandle).countWaitingByLane({
          organizationId,
          channelAccountId,
        }),
    });
    const counts: Partial<Record<InstagramSendLane, number>> = {};
    for (const { lane, count } of rows) {
      if ((INSTAGRAM_SEND_LANES as readonly string[]).includes(lane)) {
        counts[lane as InstagramSendLane] = count;
      }
    }
    return counts;
  }

  /**
   * Whether the account has a live fast-lane message due (fix-send-live-taps-first A): a DM answer
   * due now and due for at most `windowMinutes`, that the fast lane could send now
   * (fix-automation-delivery-and-builder #23). The bulk lanes step aside while one is.
   *
   * @remarks
   * Algorithm: one EXISTS read in the scope's unit. Failure modes: database errors propagate. Side
   * effects: none.
   */
  async hasLiveFastMessageDue({
    scope,
    organizationId,
    channelAccountId,
    now,
    windowMinutes,
  }: InstagramSendLaneTarget & { now: Date; windowMinutes: number }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: (databaseHandle) =>
        new InstagramOutgoingMessageRepository(databaseHandle).hasLiveFastMessageDue({
          organizationId,
          channelAccountId,
          now,
          windowMinutes,
        }),
    });
  }

  /**
   * Route 63's last retry of the account: when, how many went back, how many failed ones of the same
   * automation (or contact) are still not retried.
   *
   * @remarks
   * Algorithm: one read in the scope's unit. Failure modes: none. Side effects: none.
   */
  async findLastRetry({
    scope,
    organizationId,
    channelAccountId,
  }: InstagramSendLaneTarget): Promise<InstagramSendingStatusOutput['last_retry']> {
    const last = await withAppDatabaseContext({
      scope,
      callback: (databaseHandle) =>
        new InstagramOutgoingMessageRepository(databaseHandle).findLastRetry({
          organizationId,
          channelAccountId,
        }),
    });
    if (last === null) return null;
    return {
      ...(last.automationPublicId === null ? {} : { automation_id: last.automationPublicId }),
      ...(last.contactPublicId === null ? {} : { contact_id: last.contactPublicId }),
      retried: last.retried,
      cannot: last.cannot,
      at: last.at.toISOString(),
    };
  }

  /**
   * The claim's message and attempt parts (SN3 (d), SN19): a waiting row of this lane and channel
   * becomes `sending` and its attempt starts, in one commit — the lanes add the gates and the month
   * count to it (R42). Answers the row and the attempt, or `null` when it no longer waits there.
   *
   * @remarks
   * Algorithm: the guarded update, then the attempt insert. Failure modes: database errors roll the
   * claim back. Side effects: the row and one attempt.
   */
  async claimMessage(input: InstagramOutgoingMessageClaimInput): Promise<{
    message: InstagramOutgoingMessageRow;
    attempt: { id: number; startedAt: Date };
  } | null> {
    return withAppDatabaseContext({
      scope: input.scope,
      callback: async (databaseHandle) => {
        const message = await new InstagramOutgoingMessageRepository(databaseHandle).claimWaiting({
          key: input.key,
          lane: input.lane,
          channel: input.channel,
        });
        if (message === null) return null;
        const attempt = await new InstagramSendAttemptRepository(databaseHandle).start({
          organizationId: message.organization_id,
          channelAccountId: message.channel_account_id,
          messageId: message.id,
          automationId: message.automation_id,
          contactId: message.contact_id,
          lane: input.lane,
          countGroup: input.countGroup,
        });
        return { message, attempt: { id: attempt.id, startedAt: attempt.startedAt } };
      },
    });
  }

  /**
   * The one result save (SN4 `saveSendResult`): a `sending` message takes its final status, reason,
   * Meta's id and codes — or goes back to `waiting` (a stop, a sure "not sent") — its attempt is
   * finished, the claim's pace count is given back when asked and its month count unless the DM ended
   * `sent` or `unknown` (bug R4 #10), today's line moves (S8), an opening DM's
   * bookkeeping moves, and a run's message reports to the engine's `recordMessageResult` — a
   * broadcast's to its recipients' `recordMessageResult` (R23) — in the same
   * commit (`expired` as `skipped`; `waiting` reports nothing). A repeat for a settled message
   * changes nothing. Answers the saved row, or `null`.
   *
   * @remarks
   * Algorithm: one unit — the guarded update, the attempt, the pace's give-back, the day counts, the
   * contact, the engine or the recipient, and the month's give-back last. Failure modes: a database error rolls the whole save back (the send core
   * retries it inside the send, R42). Side effects: the message, the attempt, the counts (the
   * month's Redis copy tombstoned after commit), the run's next step or the recipient, the
   * broadcast's numbers and its next message; a `sent` DM's conversation copy and its `dms_sent`
   * (with no text when the save carries none — the repair settling a stuck send by Meta's id,
   * fix-instagram-automation-test-run SN4).
   */
  async saveSendResult(
    input: InstagramSendResultInput,
  ): Promise<InstagramOutgoingMessageRow | null> {
    // SNM2: with the fence on, a save of an attempt is fenced by it — an older claim's late save
    // finds `sending_at` moved and changes nothing.
    const fence = env.SEND_FENCE_ENABLED && input.attempt !== null ? input.attempt.startedAt : null;
    return withAppDatabaseContext({
      scope: input.scope,
      callback: async (databaseHandle) => {
        const repository = new InstagramOutgoingMessageRepository(databaseHandle);
        const message =
          input.status === 'waiting'
            ? await repository.putBackWaiting({
                key: input.key,
                isTryUsed: input.isTryUsed ?? false,
                notBefore: input.notBefore ?? serverDate(),
                errorCode: input.errorCode,
                errorSubcode: input.errorSubcode,
                fence,
                isConnectionFailure: input.isConnectionFailure ?? false,
              })
            : await repository.finishSending({
                key: input.key,
                status: input.status,
                reason: input.reason,
                instagramMessageId: input.instagramMessageId,
                errorCode: input.errorCode,
                errorSubcode: input.errorSubcode,
                fence,
                isTryUsed: input.isTryUsed ?? false,
              });
        if (message === null) return null;
        if (message.lane === 'fast') {
          // The claim's place on the account's fast lane comes back (plan §30.2 step 12).
          await new InstagramSendLaneRepository(databaseHandle).addToSendingCount({
            organizationId: message.organization_id,
            channelAccountId: message.channel_account_id,
            delta: -1,
          });
        }
        if (input.attempt !== null) {
          await new InstagramSendAttemptRepository(databaseHandle).finish({
            key: input.attempt,
            resultGroup: input.resultGroup,
            httpStatus: input.httpStatus,
            errorCode: input.errorCode,
            errorSubcode: input.errorSubcode,
            durationMilliseconds: input.durationMilliseconds,
            payloadFingerprint: input.payloadFingerprint,
          });
        }
        await this.givePaceBack({ input, message, databaseHandle });
        if (input.status !== 'waiting') {
          await this.recordSettledMessage({ input, status: input.status, message, databaseHandle });
        }
        if (input.status === 'sent') {
          // A send saved without its text (the repair settling a stuck send by Meta's id, SN4)
          // still reaches the thread.
          await this.recordConversationMessage({
            message,
            sent: input.sent ?? null,
            databaseHandle,
          });
        }
        await this.takeOutOfMonth({ input, message, databaseHandle });
        return message;
      },
    });
  }

  /**
   * The repair duties' end of waiting messages (WC-15 the 7-day expiry, WC-17 a closed window,
   * WC-18 the reply trim): each `waiting` row takes `expired` or `skipped` with the reason, and
   * reports like a send's result in the same commit — today's line (S8) and the engine's
   * `recordMessageResult` (`expired` as `skipped`), so her run moves on as for any skipped message.
   * Answers how many ended; a message no longer waiting is left as it is.
   *
   * @remarks
   * Algorithm: one unit in the scope — per key the guarded end, then the settled message's
   * bookkeeping (the same path {@link saveSendResult} takes). Failure modes: a database error rolls
   * the piece back (the next minute tries again). Side effects: the rows, the day counts, the runs.
   */
  async settleWaitingMessages({
    scope,
    keys,
    status,
    reason,
    readAt,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    keys: readonly InstagramOutgoingMessageKey[];
    status: 'expired' | 'skipped';
    reason: InstagramOutgoingMessageReason;
    /** One message's `updated_at` when it was read: changed since, it is left (D24). */
    readAt?: Date | undefined;
  }): Promise<number> {
    if (keys.length === 0) return 0;
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const repository = new InstagramOutgoingMessageRepository(databaseHandle);
        let ended = 0;
        for (const key of keys) {
          const message = await repository.endWaitingByKey({ key, status, reason, readAt });
          if (message === null) continue;
          ended += 1;
          await this.recordSettledMessage({
            input: { scope, reason },
            status,
            message,
            databaseHandle,
          });
        }
        return ended;
      },
    });
  }

  /**
   * A sent DM written to her conversation (feat-instagram-inbox CVC2): an automation's or a
   * broadcast's direct message only — public replies, hides and follow checks are no messages of
   * the thread. `sent` `null` — a message proved sent late (SN4): no text or file is stored.
   */
  private async recordConversationMessage({
    message,
    sent,
    databaseHandle,
  }: {
    message: InstagramOutgoingMessageRow;
    sent: InstagramSendResultInput['sent'] | null;
    databaseHandle: RequestScopedPostgresDatabase;
  }): Promise<void> {
    const record = this.options.recordConversationMessage;
    if (record === undefined) return;
    if (
      !INSTAGRAM_DIRECT_MESSAGE_TYPES.includes(message.message_type as InstagramOutgoingMessageType)
    ) {
      return;
    }
    await record({
      databaseHandle: databaseHandle as WorkerDatabaseHandle,
      organizationId: message.organization_id,
      channelAccountId: message.channel_account_id,
      contactId: message.contact_id,
      senderType: message.message_type === 'broadcast' ? 'broadcast' : 'automation',
      kind: CONVERSATION_KIND_OF_MESSAGE_KIND[message.message_kind] ?? 'text',
      text: sent?.text ?? null,
      uploadPublicId: sent?.uploadPublicId ?? null,
      sentContent: sent?.content ?? null,
      metaMessageId: message.instagram_message_id,
      automationId: message.automation_id,
      automationRunId: message.automation_run_id,
      automationRunStartedAt:
        message.automation_run_id === null ? null : message.automation_run_started_at,
      broadcastId: message.broadcast_id,
      instagramOutgoingMessageId: message.id,
      sentAt: message.sent_at ?? serverDate(),
    });
  }

  /** The claim's minute count given back when the caller says so (SN4), in the save's unit. */
  private async givePaceBack({
    input,
    message,
    databaseHandle,
  }: {
    input: InstagramSendResultInput;
    message: InstagramOutgoingMessageRow;
    databaseHandle: RequestScopedPostgresDatabase;
  }): Promise<void> {
    const giveBack = input.giveBack ?? null;
    if (giveBack === null || giveBack.countGroup === 'none') return;
    await new InstagramSendMinuteCountRepository(databaseHandle).subtractFromMinute({
      organizationId: message.organization_id,
      channelAccountId: message.channel_account_id,
      countGroup: giveBack.countGroup,
      count: 1,
      claimedAt: giveBack.claimedAt,
    });
  }

  /**
   * The claim's month count given back by the result, in the save's unit: a DM stays in the month only
   * `sent` or `unknown` (bug R4 #10). The attempt is marked in the same commit.
   *
   * The last write of the unit: every claim of the account waits for the month's row (1 s at most), and
   * holds it to the end of its own unit, waiting for nothing after it. So the row is never held here
   * while her run moves on, and a claim that holds her contact cannot cross with it.
   */
  private async takeOutOfMonth({
    input,
    message,
    databaseHandle,
  }: {
    input: InstagramSendResultInput;
    message: InstagramOutgoingMessageRow;
    databaseHandle: RequestScopedPostgresDatabase;
  }): Promise<void> {
    const monthClaim = input.monthClaim ?? null;
    if (
      monthClaim === null ||
      !message.is_counted_as_direct_message ||
      INSTAGRAM_MONTH_COUNTED_RESULTS.has(input.status)
    ) {
      return;
    }
    await new InstagramSendAttemptRepository(databaseHandle).markMonthCountReturned(
      monthClaim.attempt,
    );
    await new MessageMonthCountRepository(databaseHandle).subtractFromMonth({
      organizationId: message.organization_id,
      channelAccountId: message.channel_account_id,
      count: 1,
      claimedAt: monthClaim.attempt.startedAt,
      period: monthClaim.period,
    });
    await runEnqueueAfterCommit(() =>
      settleCachedMessageMonthCountAfterWrite(input.scope.organizationPublicId),
    );
  }

  /**
   * An automation message's outcome on the account's day (feat-automation-health AO2–AO4), in the
   * result's commit: a failure's reason is its send result group, a skip's or an expiry's the
   * message reason; nothing for a broadcast's or a team reply's message.
   */
  private async countAutomationOutcome({
    input,
    status,
    message,
    databaseHandle,
  }: {
    input: Pick<InstagramSendResultInput, 'reason'> &
      Partial<Pick<InstagramSendResultInput, 'resultGroup'>>;
    status: Exclude<InstagramSendResultInput['status'], 'waiting'>;
    message: InstagramOutgoingMessageRow;
    databaseHandle: RequestScopedPostgresDatabase;
  }): Promise<void> {
    if (message.automation_id === null || this.options.dayCounts === undefined) return;
    await this.options.dayCounts({
      databaseHandle,
      organizationId: message.organization_id,
      channelAccountId: message.channel_account_id,
      contactId: message.contact_id,
      automationId: message.automation_id,
      counts: {},
      outcomes: [{ outcome: status, reason: settledOutcomeReason({ status, input }) }],
    });
  }

  /**
   * Whether a settled row is a text's picture (feat-automation-messages AS8, M-D20 — F2): an `image`
   * of a list or broadcast message with its `text` beside it. Its result moves neither the run nor
   * the broadcast — only the text's does — so a failed picture never stops the text.
   */
  private async isTextPicture({
    message,
    databaseHandle,
  }: {
    message: InstagramOutgoingMessageRow;
    databaseHandle: RequestScopedPostgresDatabase;
  }): Promise<boolean> {
    if (
      !isTextPictureCandidate({
        messageType: message.message_type,
        messageKind: message.message_kind,
      })
    ) {
      return false;
    }
    return new InstagramOutgoingMessageRepository(databaseHandle).hasTextBeside(message);
  }

  /**
   * A settled message's day line (S8), opening bookkeeping (a hello or any private reply,
   * `isInstagramOpeningDirectMessage`) and engine report, in the save's unit — a `sent` message's
   * text goes with the run's report (the public reply's comment-log copy, AR2).
   */
  private async recordSettledMessage({
    input,
    status,
    message,
    databaseHandle,
  }: {
    input: Pick<InstagramSendResultInput, 'scope' | 'reason' | 'sent'> &
      Partial<Pick<InstagramSendResultInput, 'resultGroup'>>;
    status: Exclude<InstagramSendResultInput['status'], 'waiting'>;
    message: InstagramOutgoingMessageRow;
    databaseHandle: RequestScopedPostgresDatabase;
  }): Promise<void> {
    const occurredAt = serverDate();
    await this.countAutomationOutcome({ input, status, message, databaseHandle });
    const dayCounts = dayCountsOf({ status, reason: input.reason });
    if (dayCounts !== null) {
      await new InstagramSendDayCountRepository(databaseHandle).addToToday({
        organizationId: message.organization_id,
        channelAccountId: message.channel_account_id,
        counts: dayCounts,
      });
    }
    if (
      isInstagramOpeningDirectMessage({
        messageType: message.message_type,
        channel: message.channel,
      }) &&
      (status === 'sent' || status === 'unknown') &&
      this.options.recordContactOpeningMessage !== undefined
    ) {
      // A hello, or a no-hello run's first DM sent as a private reply: her 24 hours start (D8).
      await this.options.recordContactOpeningMessage({
        databaseHandle: databaseHandle as WorkerDatabaseHandle,
        organizationId: message.organization_id,
        contactId: message.contact_id,
        sentAt: occurredAt,
      });
    }
    if (
      message.message_type === 'broadcast' &&
      (status === 'sent' || status === 'unknown') &&
      this.options.recordContactBroadcastSent !== undefined
    ) {
      // `unknown` too: Meta may have sent it, so the 24-hour broadcast gap counts it (as D8 does).
      await this.options.recordContactBroadcastSent({
        databaseHandle: databaseHandle as WorkerDatabaseHandle,
        organizationId: message.organization_id,
        contactId: message.contact_id,
        sentAt: occurredAt,
      });
    }
    if (await this.isTextPicture({ message, databaseHandle })) return;
    if (message.automation_run_id !== null) {
      await this.options.recordRunMessageResult({
        scope: input.scope,
        databaseHandle,
        organizationId: message.organization_id,
        channelAccountId: message.channel_account_id,
        automationRunId: message.automation_run_id,
        automationRunStartedAt: message.automation_run_started_at,
        messagePublicId: message.public_id,
        step: instagramOutgoingMessageStepOf(
          message.message_type as Parameters<typeof instagramOutgoingMessageStepOf>[0],
        ),
        messageNumber: message.message_number,
        result: channelResultOf(status),
        reason: input.reason,
        occurredAt,
        ...(status === 'sent' ? { text: input.sent?.text ?? null } : {}),
      });
    } else if (message.broadcast_id !== null && message.message_number !== null) {
      await this.options.recordBroadcastMessageResult({
        databaseHandle,
        organizationId: message.organization_id,
        broadcastId: message.broadcast_id,
        contactId: message.contact_id,
        messagePublicId: message.public_id,
        messageNumber: message.message_number,
        result: channelResultOf(status),
        reason: input.reason,
        occurredAt,
      });
    }
  }

  /**
   * The Live check's end of the account's waiting Live private replies (WC-16, AC-16.18, plan helper
   * rule 10): those whose Live is not in `onAirMediaIds` (or already marked ended), or whose comment
   * is older than `LIVE_REPLY_MAX_AGE_MINUTES`, become `expired` · `live_ended`, each reported like a
   * settled message (today's line, the run's `recordMessageResult` — `expired` as `skipped`) in the
   * same commit. Answers how many and the media ids of the Lives seen ended.
   *
   * @remarks
   * Algorithm: one unit in the job's organization scope — the guarded update of `waiting` rows
   * (`SKIP LOCKED`: a row the lane holds is left to the next round), then each row's report.
   * Failure modes: a database error rolls the unit back (the next round tries again). Side effects:
   * the messages, today's line, the runs' next step.
   */
  async expireWaitingLiveReplies({
    scope,
    organizationId,
    channelAccountId,
    onAirMediaIds,
    oldestCommentAt,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    onAirMediaIds: readonly string[] | null;
    oldestCommentAt: Date;
  }): Promise<{ expiredCount: number; endedMediaIds: string[] }> {
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const { rows, endedMediaIds } = await new InstagramOutgoingMessageRepository(
          databaseHandle,
        ).expireWaitingLiveReplies({
          organizationId,
          channelAccountId,
          onAirMediaIds,
          oldestCommentAt,
        });
        for (const message of rows) {
          await this.recordSettledMessage({
            input: { scope, reason: 'live_ended' },
            status: 'expired',
            message,
            databaseHandle,
          });
        }
        return { expiredCount: rows.length, endedMediaIds };
      },
    });
  }

  /**
   * Ends one waiting message a lane turn's check passed over for good (plan §28.1 step 7, §29.5
   * rule 4, §30.2 step 6): `expired`, or `skipped` (she opted out, the owner excluded her, she was
   * erased, her window closed) — with today's line and the engine told in the same commit, as the
   * result save does; or `cancelled` (a nudge she answered — nothing else told; a cancelled
   * broadcast's message — its recipient `skipped` with the reason, R45). Answers whether it ended
   * (a message no longer waiting is left alone).
   *
   * @remarks
   * Algorithm: one unit — the guarded update, then the settled message's day line, opening
   * bookkeeping and the engine's or recipients' result. Failure modes: database errors roll it back.
   * Side effects: the row, the day line, the run's next step.
   */
  async endWaitingMessage({
    scope,
    key,
    status,
    reason,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    key: InstagramOutgoingMessageKey;
    status: 'skipped' | 'expired' | 'cancelled';
    reason: InstagramOutgoingMessageReason;
  }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: async (databaseHandle) => {
        const message = await new InstagramOutgoingMessageRepository(
          databaseHandle,
        ).endWaitingByKey({
          key,
          status,
          reason,
        });
        if (message === null) return false;
        if (status === 'cancelled') {
          // A cancelled broadcast's message (plan §30.14 step 7): its recipient `skipped` with the
          // same reason. A nudge she answered first (§30.7 rule 4): her tap already moved the run.
          if (
            message.broadcast_id !== null &&
            message.message_number !== null &&
            !(await this.isTextPicture({ message, databaseHandle }))
          ) {
            await this.options.recordBroadcastMessageResult({
              databaseHandle,
              organizationId: message.organization_id,
              broadcastId: message.broadcast_id,
              contactId: message.contact_id,
              messagePublicId: message.public_id,
              messageNumber: message.message_number,
              result: 'skipped',
              reason,
              occurredAt: serverDate(),
            });
          }
          return true;
        }
        await this.recordSettledMessage({
          input: { scope, reason },
          status,
          message,
          databaseHandle,
        });
        return true;
      },
    });
  }

  /**
   * Today's "chat closed" skips of the account per automation (route 63's per-automation lines,
   * SN14).
   *
   * @remarks
   * Algorithm: one read in the scope's unit. Failure modes: none of its own. Side effects: none.
   */
  async listWindowClosedByAutomation({
    scope,
    organizationId,
    channelAccountId,
  }: InstagramSendLaneTarget): Promise<Array<{ automation_id: string; count: number }>> {
    const rows = await withAppDatabaseContext({
      scope,
      callback: (databaseHandle) =>
        new InstagramOutgoingMessageRepository(databaseHandle).countWindowClosedTodayByAutomation({
          organizationId,
          channelAccountId,
        }),
    });
    return rows.map((row) => ({ automation_id: row.automationPublicId, count: row.count }));
  }

  /**
   * Moves a waiting message to another lane and channel (plan §19.1: her window opened or closed) —
   * the same row, only while it waits. Answers whether it moved.
   *
   * @remarks
   * Algorithm: one guarded update. Failure modes: none of its own. Side effects: the row.
   */
  async moveMessageLane({
    scope,
    key,
    lane,
    channel,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    key: InstagramOutgoingMessageKey;
    lane: InstagramSendLane;
    channel: 'private_reply' | 'direct';
  }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: (databaseHandle) =>
        new InstagramOutgoingMessageRepository(databaseHandle).moveLane({ key, lane, channel }),
    });
  }
}
