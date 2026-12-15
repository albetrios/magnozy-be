import { env } from '@/shared/config/env.config.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { readInstagramUserProfile } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { AutomationRepository } from '@/domains/app/sub-domains/automation/automation.repository.js';
import { AutomationRunRepository } from '@/domains/app/sub-domains/automation/automation-run/automation-run.repository.js';
import { ChannelAccountRepository } from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { ContactRepository } from '@/domains/app/sub-domains/contact/contact.repository.js';
import {
  INSTAGRAM_PRIVATE_REPLY_EXPIRY_MILLISECONDS,
  type InstagramOutgoingMessageReason,
} from './instagram-outgoing-message/instagram-outgoing-message.constants.js';
import {
  type InstagramOutgoingMessageKey,
  InstagramOutgoingMessageRepository,
  type InstagramOutgoingMessageRow,
} from './instagram-outgoing-message/instagram-outgoing-message.repository.js';
import type { InstagramOutgoingMessageService } from './instagram-outgoing-message/instagram-outgoing-message.service.js';
import { isInstagramChatWindowOpen } from './instagram-outgoing-message/instagram-outgoing-message.util.js';
import type { InstagramSendComposeService } from './instagram-send-compose.service.js';
import type { InstagramSendLaneService } from './instagram-send-lane.service.js';
import { FAST_LANE_SETTINGS } from './instagram-sending.constants.js';
import type {
  InstagramFastMessageCheck,
  InstagramSendAccess,
  InstagramSendComposition,
  InstagramSendLaneRules,
  InstagramSendLaneTarget,
  InstagramSendLimits,
} from './instagram-sending.types.js';
import { readInstagramEffectiveLimits } from './instagram-slow-lane.service.js';

/** The request id the fast lane's own Meta reads carry (no HTTP request behind a ticket). */
const FAST_LANE_REQUEST_ID = 'instagram-send';

/** The ways to start on a comment whose opening DM goes back to the slow lane when her window closed. */
const SLOW_LANE_COMMENT_TRIGGERS: ReadonlySet<string> = new Set(['comment', 'ad_comment']);

/**
 * What the message's automation says of it (fix-instagram-flow-tests S-OFF-14 – S-OFF-16): `send`
 * — live (or no automation: a broadcast's); `hold` — paused with keep, the message waits for its
 * go-live; `cancelled` — made before a pause with cancel (`cancelled_before_at`).
 */
type FastAutomationHold = 'send' | 'hold' | 'cancelled';

/** What one check read: the message, her, the run's way to start, its first DM and its automation's hold (one unit). */
interface FastCheckRead {
  message: InstagramOutgoingMessageRow | null;
  contact: Awaited<ReturnType<ContactRepository['findLiveById']>>;
  triggerType: string | null;
  automationHold: FastAutomationHold;
  /** The run has sent no DM yet — this message is its first, which answers her comment. */
  isRunFirstDirectMessage: boolean;
}

/** The message's automation's hold ({@link FastAutomationHold}); a deleted one's is the delete's. */
function automationHoldOf({
  message,
  automation,
}: {
  message: InstagramOutgoingMessageRow;
  automation: Awaited<ReturnType<AutomationRepository['findByIdIncludingDeleted']>>;
}): FastAutomationHold {
  if (automation === null || automation.deleted_at !== null) return 'send';
  if (
    automation.cancelled_before_at !== null &&
    message.created_at.getTime() < automation.cancelled_before_at.getTime()
  ) {
    return 'cancelled';
  }
  return automation.status === 'live' ? 'send' : 'hold';
}

/**
 * The fast lane's own rules (feat-instagram-dm-sending routes-final § 6.10 WC-7, plan §30; ROUTE row
 * R44) plugged into the send core: every message after the opening — answers to taps and typed text,
 * the message list with its waits, the nudge, follow checks, the email and phone questions and Live
 * private replies — one ticket per message at its `not_before`.
 *
 * @remarks
 * - **Algorithm:** `readLimits` — the account's fast hour limit (10,000 unless the owner set one) and
 *   her hour limit. `checkFastMessage` (plan §30.2 step 6) — the message still `waiting` in the fast
 *   lane; made before its automation's pause with cancel → `cancelled` · `cancelled_by_owner`; its
 *   automation paused with keep → held `waiting` (the ticket ends; the repair adds it again once the
 *   automation is live); she is gone / opted out / excluded → `skipped`; a Live private reply over
 *   240 minutes old → `expired` · `live_ended`; a nudge she answered after the hello → `cancelled` · `answered`; a
 *   private reply or a follow check needs no window; her window closed (24 h − 15 min) → a comment's
 *   answer (its run's first DM: the hello or, with no hello, the first follow ask, question or list
 *   message — fix-instagram-flow-tests S-SEND-03) back to the slow lane as a private reply while
 *   under 7 days − 30 minutes, the slow lane marked due with its ticket; a Live comment's DM to a
 *   private reply in the fast lane, anything else `skipped` · `window_closed` (the engine ends a list
 *   run, keeps waiting on a nudge's hello). `composeMessage` — a follow check is a read of her
 *   `is_user_follow_business` (no answer → one more try, then "following"); every other message is
 *   {@link InstagramSendComposeService.composeDirectMessage} (files, the plain-text fallback, the
 *   default texts).
 * - **Failure modes:** database errors propagate (the core puts the ticket back); Meta's errors are
 *   the core's to classify.
 * - **Side effects:** the ended or moved messages (with today's line and the engine told, through the
 *   message service); the follow check's Meta read.
 * - **Notes:** the per-person lock, one of hers `sending` at a time, the 20 / 5 audio / organization
 *   places and `sending_count` are the claim's (`InstagramSendGateService`); the delays before each
 *   message and the ticket after a waiting save are the message service's. "Seen" after a reply is
 *   not sent yet (P36's go-live gate keeps `mark_seen` off, P412).
 */
export class InstagramFastLaneRules implements InstagramSendLaneRules {
  constructor(
    private readonly dependencies: {
      messageService: Pick<
        InstagramOutgoingMessageService,
        'endWaitingMessage' | 'moveMessageLane'
      >;
      composeService: Pick<InstagramSendComposeService, 'composeDirectMessage'>;
      /**
       * The lanes' "mark an idle lane due" with its ticket — a comment's answer moved back to the
       * slow lane goes on its next turn (fix-instagram-flow-tests S-SEND-03); absent → the repair's
       * idle-lane wake takes it within a minute.
       */
      markIdleLaneDue?: InstagramSendLaneService['markIdleLaneDue'] | undefined;
    },
  ) {}

  /**
   * The fast hour limit and her hour limit (see the class).
   *
   * @remarks
   * Algorithm: `readInstagramEffectiveLimits`. Failure modes: none. Side effects: none.
   */
  async readLimits(input: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    now: Date;
  }): Promise<InstagramSendLimits> {
    const limits = await readInstagramEffectiveLimits(input);
    return { hourLimit: limits.fast_hour_limit, personHourLimit: limits.person_hour_limit };
  }

  /**
   * The checks just before the claim (see the class).
   *
   * @remarks
   * Algorithm: as the class says. Failure modes: database errors propagate. Side effects: the ended
   * or moved message.
   */
  async checkFastMessage({
    scope,
    target,
    key,
    now,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    target: InstagramSendLaneTarget;
    key: InstagramOutgoingMessageKey;
    now: Date;
  }): Promise<InstagramFastMessageCheck> {
    const { message, contact, triggerType, automationHold, isRunFirstDirectMessage } =
      await this.readCheck({
        scope,
        target,
        key,
      });
    if (message === null || message.status !== 'waiting' || message.lane !== 'fast') {
      return { kind: 'ended' };
    }
    const end = async ({
      status,
      reason,
    }: {
      status: 'skipped' | 'expired' | 'cancelled';
      reason: InstagramOutgoingMessageReason;
    }) => {
      await this.dependencies.messageService.endWaitingMessage({ scope, key, status, reason });
      return { kind: 'ended' } as const;
    };
    // A pause with cancel ends what it cut off; a pause with keep holds the message `waiting` — the
    // ticket ends, and the repair adds it again once the automation is live (S-OFF-14 – S-OFF-16).
    if (automationHold === 'cancelled')
      return end({ status: 'cancelled', reason: 'cancelled_by_owner' });
    if (automationHold === 'hold') return { kind: 'ended' };
    if (contact === null) return end({ status: 'skipped', reason: 'contact_deleted' });
    if (contact.opted_out_at !== null) return end({ status: 'skipped', reason: 'opted_out' });
    if (contact.automations_off_at !== null)
      return end({ status: 'skipped', reason: 'contact_excluded' });
    const isLive = triggerType === 'live_comment';
    if (isLive && message.channel === 'private_reply') {
      const commentAt = message.trigger_occurred_at ?? message.created_at;
      const isTooOld =
        commentAt.getTime() +
          FAST_LANE_SETTINGS.liveReplyMaximumAgeMinutes * MILLISECONDS_PER_MINUTE <=
        now.getTime();
      return isTooOld ? end({ status: 'expired', reason: 'live_ended' }) : { kind: 'send' };
    }
    const lastHers = contact.last_direct_message_received_at;
    if (
      message.message_type === 'nudge' &&
      lastHers !== null &&
      lastHers.getTime() > message.created_at.getTime()
    ) {
      return end({ status: 'cancelled', reason: 'answered' });
    }
    if (message.channel !== 'direct') return { kind: 'send' };
    const isWindowOpen = isInstagramChatWindowOpen({
      lastDirectMessageReceivedAt: lastHers,
      adConversationStartedAt: contact.ad_conversation_started_at,
      now,
    });
    if (isWindowOpen) return { kind: 'send' };
    return this.whenWindowClosed({
      scope,
      target,
      key,
      message,
      triggerType,
      isCommentAnswer: message.message_type === 'opening_message' || isRunFirstDirectMessage,
      now,
      end,
    });
  }

  /**
   * Her window closed (plan §30.2 step 6): the comment's answer — the run's first DM, a hello or,
   * with no hello, its first follow ask, question or list message (fix-instagram-flow-tests
   * S-SEND-03) — moves; anything else is `skipped`.
   */
  private async whenWindowClosed({
    scope,
    target,
    key,
    message,
    triggerType,
    isCommentAnswer,
    now,
    end,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    target: InstagramSendLaneTarget;
    key: InstagramOutgoingMessageKey;
    message: InstagramOutgoingMessageRow;
    triggerType: string | null;
    /** The message answers her comment: a hello, or the run's first DM. */
    isCommentAnswer: boolean;
    now: Date;
    end: (input: {
      status: 'skipped';
      reason: InstagramOutgoingMessageReason;
    }) => Promise<InstagramFastMessageCheck>;
  }): Promise<InstagramFastMessageCheck> {
    if (isCommentAnswer && triggerType === 'live_comment') {
      // A Live comment's DM becomes a private reply to it; the lane stays fast (§30.5 rule 1).
      const isMoved = await this.dependencies.messageService.moveMessageLane({
        scope,
        key,
        lane: 'fast',
        channel: 'private_reply',
      });
      return isMoved ? { kind: 'send' } : { kind: 'ended' };
    }
    const commentAt = message.trigger_occurred_at;
    if (
      isCommentAnswer &&
      triggerType !== null &&
      SLOW_LANE_COMMENT_TRIGGERS.has(triggerType) &&
      commentAt !== null &&
      commentAt.getTime() + INSTAGRAM_PRIVATE_REPLY_EXPIRY_MILLISECONDS > now.getTime()
    ) {
      // The same row back to the slow lane as a private reply (§27.12); the slow lane is marked due
      // with its ticket, so its next turn picks it up at once (fix-instagram-flow-tests S-SEND-03).
      const isMoved = await this.dependencies.messageService.moveMessageLane({
        scope,
        key,
        lane: 'slow',
        channel: 'private_reply',
      });
      if (isMoved) await this.markSlowLaneDue({ target, message, now });
      return { kind: 'ended' };
    }
    return end({ status: 'skipped', reason: 'window_closed' });
  }

  /** The slow lane marked due now with its turn ticket for a message moved into it (never throws). */
  private async markSlowLaneDue({
    target,
    message,
    now,
  }: {
    target: InstagramSendLaneTarget;
    message: InstagramOutgoingMessageRow;
    now: Date;
  }): Promise<void> {
    const markIdleLaneDue = this.dependencies.markIdleLaneDue;
    if (markIdleLaneDue === undefined) return;
    try {
      const account = await withAppDatabaseContext({
        scope: target.scope,
        callback: () =>
          new ChannelAccountRepository().findById({
            organizationId: target.organizationId,
            channelAccountId: target.channelAccountId,
          }),
      });
      if (account === null) return;
      await markIdleLaneDue({
        ...target,
        channelAccountPublicId: account.public_id,
        lane: 'slow',
        dueAt: message.not_before !== null && message.not_before > now ? message.not_before : now,
      });
    } catch (error) {
      // The repair's idle-lane wake still takes the moved message within a minute.
      logger.warn(
        { error_name: (error as Error | null)?.name, messagePublicId: message.public_id },
        'app.instagram_send.enqueue_failed',
      );
    }
  }

  /** One read unit: the message, her live contact, the run's way to start, its first DM and its automation. */
  private async readCheck({
    scope,
    target,
    key,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    target: InstagramSendLaneTarget;
    key: InstagramOutgoingMessageKey;
  }): Promise<FastCheckRead> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const message = await new InstagramOutgoingMessageRepository().findByKey(key);
        if (message === null) {
          return {
            message,
            contact: null,
            triggerType: null,
            automationHold: 'send',
            isRunFirstDirectMessage: false,
          };
        }
        const contact = await new ContactRepository().findLiveById({
          organizationId: target.organizationId,
          contactId: message.contact_id,
        });
        const run =
          message.automation_run_id === null
            ? null
            : await new AutomationRunRepository().findByKey({
                organizationId: target.organizationId,
                runId: message.automation_run_id,
                runStartedAt: message.automation_run_started_at,
              });
        const automation =
          message.automation_id === null
            ? null
            : await new AutomationRepository().findByIdIncludingDeleted({
                organizationId: target.organizationId,
                automationId: message.automation_id,
              });
        return {
          message,
          contact,
          triggerType: run?.trigger_type ?? null,
          automationHold: automationHoldOf({ message, automation }),
          isRunFirstDirectMessage: run !== null && run.direct_message_sent_at === null,
        };
      },
    });
  }

  /**
   * The claimed message's call (see the class).
   *
   * @remarks
   * Algorithm: a follow check reads her follow; anything else
   * {@link InstagramSendComposeService.composeDirectMessage}. Failure modes: as it. Side effects:
   * reads.
   */
  async composeMessage({
    scope,
    message,
  }: Parameters<InstagramSendLaneRules['composeMessage']>[0]): Promise<InstagramSendComposition> {
    if (message.message_type !== 'follow_check') {
      return this.dependencies.composeService.composeDirectMessage({ scope, message });
    }
    const contact = await withAppDatabaseContext({
      scope,
      callback: () =>
        new ContactRepository().findLiveById({
          organizationId: message.organization_id,
          contactId: message.contact_id,
        }),
    });
    const instagramUserId = contact?.instagram_user_id ?? null;
    if (instagramUserId === null) return { kind: 'skip', reason: 'contact_deleted' };
    return {
      kind: 'send',
      uploadPublicId: null,
      // SNM1: her erasure since compose, checked again inside the claim (the fence on only).
      claimStep: env.SEND_FENCE_ENABLED
        ? async () =>
            (await new ContactRepository().findLiveById({
              organizationId: message.organization_id,
              contactId: message.contact_id,
            })) === null
              ? 'contact_deleted'
              : null
        : undefined,
      call: async ({ access, recordUsage }) => {
        const profile = await readInstagramUserProfile({
          encryptedAccessToken: access.encryptedAccessToken ?? '',
          instagramScopedUserId: instagramUserId,
          requestId: FAST_LANE_REQUEST_ID,
          recordUsage,
        });
        if (profile.isUserFollowingBusiness === null) {
          // Not said: a failed try of the check (§30.9 rule 3), never a guess.
          throw new Error('instagram follow check: the follow was not shown');
        }
        return {
          instagramMessageId: null,
          reason: profile.isUserFollowingBusiness ? 'following' : 'not_following',
        };
      },
    };
  }
}
