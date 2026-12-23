import type {
  AnalyticsDayCountAdd,
  AnalyticsDayCountPort,
} from '@/domains/app/app.channel-ports.js';
import {
  MILLISECONDS_PER_MINUTE,
  MILLISECONDS_PER_SECOND,
} from '@/shared/constants/ttl.constants.js';
import {
  RedisLockUnavailableError,
  withRedisLock,
} from '@/infrastructure/cache/redis-lock.util.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  ConflictError,
  ForbiddenError,
  NotFoundError,
  RateLimitedError,
  fieldValidationError,
} from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { hasShutdownStarted } from '@/infrastructure/queue/worker-runtime/shutdown-timing.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { isBlankText } from '@/shared/utils/text/blank-text.util.js';
import type { InstagramAccountExtensionService } from '@/domains/app/sub-domains/instagram-account/instagram-account-extension.service.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import { contactChatWindowEndsAt } from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';
import {
  type InstagramOutgoingMessage,
  type InstagramSenderAction,
  sendInstagramMessage,
  sendInstagramReaction,
  sendInstagramSenderAction,
} from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph.client.js';
import { describeMetaGraphError } from '@/domains/app/sub-domains/channel-connection/channel-connection-meta/meta-graph-error.util.js';
import { instagramUnavailableError } from '@/domains/app/sub-domains/instagram-account/instagram-account-error.util.js';
import { createWorkerInstagramAccountSettingsRepository } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.repository.js';
import type { InstagramAccountSettingsService } from '@/domains/app/sub-domains/instagram-account/instagram-account-settings/instagram-account-settings.service.js';
import type { InstagramAttachmentService } from '@/domains/app/sub-domains/instagram-sending/instagram-attachment/instagram-attachment.service.js';
import type { InstagramAttachmentFilePort } from '@/domains/app/sub-domains/instagram-sending/instagram-attachment/instagram-attachment.types.js';
import { INSTAGRAM_ECHO_HOLD_MINUTES } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';
import { isInstagramChatWindowOpen } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.util.js';
import type { InstagramSendAccessService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-access.service.js';
import type { InstagramSendBreakPort } from '@/domains/app/sub-domains/instagram-sending/instagram-send-core.service.js';
import { classifyInstagramSendError } from '@/domains/app/sub-domains/instagram-sending/instagram-send-error.util.js';
import type { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import {
  APP_UNTESTED_META_FEATURES,
  INSTAGRAM_ATTACHMENT_TYPE_OF_CONTENT_TYPE,
  INSTAGRAM_SEND_MAYBE_DELIVERED_GROUPS,
} from '@/domains/app/sub-domains/instagram-sending/instagram-sending.constants.js';
import type { InstagramSendAccess } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { INSTAGRAM_CONVERSATION_PREVIEW_MAX_CHARACTERS } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.constants.js';
import {
  type InstagramConversationChange,
  InstagramConversationRepository,
  type InstagramConversationRow,
  type InstagramConversationViewRow,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.repository.js';
import type { InstagramConversationCaller } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.types.js';
import {
  InstagramConversationMessageRepository,
  type InstagramConversationMessageRow,
  type InstagramConversationMessageViewRow,
} from './instagram-conversation-message.repository.js';
import { serializeInstagramConversationMessage } from './instagram-conversation-message.serializer.js';
import {
  boundedSentContent,
  conversationMessagePreview,
  tapPublicIdsOf,
} from './instagram-conversation-message.util.js';
import {
  INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS,
  INSTAGRAM_TEAM_REPLY_LOCK_POLL_MILLISECONDS,
  INSTAGRAM_TEAM_REPLY_LOCK_TTL_SECONDS,
  INSTAGRAM_TEAM_REPLY_LOCK_WAIT_MILLISECONDS,
  INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_REASONS,
  INSTAGRAM_TEAM_REPLY_TEXT_NOT_SENT_REASON,
} from './instagram-conversation-message.constants.js';
import type {
  InstagramConversationMessageListInput,
  InstagramConversationMessageOutput,
  InstagramConversationMessagePageOutput,
  InstagramConversationMessageRecorder,
  InstagramConversationMessageTapNames,
  InstagramMessageReactionInput,
  InstagramTeamReplyInput,
  InstagramTeamReplyRetryInput,
  RecordInboundConversationMessageInput,
  RecordInstagramAppConversationMessageInput,
  RecordSentConversationMessageInput,
  ApplyConversationMessageChangeInput,
  AppliedConversationMessageChange,
  InstagramInboundFilePort,
  InboundConversationMessageFileCopy,
  InstagramConversationHandOverPort,
  InstagramConversationAutomationMessageCountPort,
} from './instagram-conversation-message.types.js';

import { AUTOMATION_MESSAGE_TEXT_MAX_BYTES } from '@/domains/app/sub-domains/automation/automation.constants.js';
import { SavedReplyRepository } from '@/domains/app/sub-domains/saved-reply/saved-reply.repository.js';
import { savedReplyNotFoundError } from '@/domains/app/sub-domains/saved-reply/saved-reply.service.js';
import { fillSavedReplyPlaceholders } from '@/domains/app/sub-domains/saved-reply/saved-reply-placeholder.util.js';
import {
  downloadInstagramInboundFile,
  type InstagramInboundFileDownload,
} from './instagram-inbound-file.util.js';
import type { InstagramConversationMessageAttachment } from './instagram-conversation-message.schema.js';
import { serverDate, serverNow } from '@/shared/utils/infrastructure/server-clock.util.js';

/** The account stops a team reply refuses on (I-D10): the login, the access, the shared account. */
const TEAM_REPLY_STOP_REASONS: ReadonlySet<string> = new Set([
  'login_expired',
  'access_off',
  'account_not_shared',
]);

/**
 * Meta's answers that mean "Meta is down or busy": `503 instagram_unavailable`. All but
 * `no_answer` mean nothing reached Meta; `no_answer` (a timeout, a cut connection, an answer we
 * cannot read) may have been delivered — `INSTAGRAM_SEND_MAYBE_DELIVERED_GROUPS`.
 */
const UNAVAILABLE_GROUPS: ReadonlySet<string> = new Set([
  'never_connected',
  'no_answer',
  'try_later',
  'too_fast',
  'app_limit',
]);

/**
 * Whether a message's file still waits for its copy: on Meta's link, not copied, not refused — the
 * one check of the copy job and of the intake writes that ask for it (her message, an Instagram-app
 * message — fix-lane-twelve-edge-cases AF2).
 */
function isCopyPending(attachment: InstagramConversationMessageAttachment): boolean {
  return (
    attachment.upload_id === null &&
    attachment.meta_url !== null &&
    (attachment.copy_refused_at ?? null) === null
  );
}

/** How often a team reply's settlement is tried once Meta answered (see `settleTeamReply`). */
const TEAM_REPLY_SETTLE_ATTEMPTS = 2;

/** The kinds of file a team reply sends to Meta. */
type TeamReplyFileKind = 'image' | 'audio' | 'file';

/** What a team reply's Meta outcome saves on its row (CV5). */
interface TeamReplySettlement {
  sendStatus: 'sent' | 'failed';
  metaMessageId: string | null;
  /** The id its file went out as (fix-inbox-truth-and-handover IE2); `null` without a file. */
  fileMetaMessageId: string | null;
  failureReason: string | null;
}

/** The database handle of a team reply's settlement unit. */
type TeamReplyUnitHandle = Parameters<InstagramConversationHandOverPort>[0]['databaseHandle'];

/** What {@link TeamReplySettlement} reads of a reply's sends: the file's own id, and the text's failure. */
interface SentTeamReplyParts {
  fileMetaMessageId: string | null;
  /** The text's error when the file went but the text did not; `null` otherwise. */
  textFailure: unknown;
}

/**
 * What a team reply Instagram accepted changes on its conversation (bug #42): read by
 * {@link teamReplyChange} in the commit that moves the reply from `sending` to `sent`.
 */
interface AcceptedTeamReply {
  /**
   * The reply's member as stored at the send — the take's holder; `null` once the member's user was
   * purged. The settle re-reads it `FOR SHARE` and takes with `null` when its membership ended before
   * the reply settled (fix-lane-nine-edge-cases C5).
   */
  membershipId: number | null;
  text: string | null;
  /** When the reply was sent (a retry's: the retry time) — the times and the response count read it. */
  sentAt: Date;
  /** The account's `is_hand_over_enabled` (no settings row → `true`). */
  isHandOverEnabled: boolean;
}

/** One direct Meta call's reading (see `callMeta`). */
type MetaCallOutcome =
  | { kind: 'sent'; metaMessageId: string | null }
  | { kind: 'failed'; group: string; error: Error | null };

/**
 * Whether a team reply's outcome answers with an error: Meta refused or never took it in a way that
 * reached nothing (`503`, or a stop's `409`). A "maybe sent" (`no_answer`) or a refusal of the reply
 * itself answers the reply as a `200` instead, which its idempotency key replays.
 */
function answersWithError(
  outcome: MetaCallOutcome,
): outcome is { kind: 'failed'; group: string; error: Error } {
  return (
    outcome.kind === 'failed' &&
    outcome.error !== null &&
    !INSTAGRAM_SEND_MAYBE_DELIVERED_GROUPS.has(outcome.group)
  );
}

/**
 * The Redis key of a conversation's reply lock (bug 12):
 * `app:instagram_conversation_reply_lock:<org_…>:<igcv_…>` — the organization from the verified scope
 * and the conversation's public id; ioredis prepends the deployment prefix.
 */
function instagramConversationReplyLockKey({
  organizationPublicId,
  conversationPublicId,
}: {
  organizationPublicId: string;
  conversationPublicId: string;
}): string {
  return `app:instagram_conversation_reply_lock:${organizationPublicId}:${conversationPublicId}`;
}

/**
 * How long before an echo's time a team reply can be the one it copies (CV5,
 * `matchTeamReplyEcho`) — counted back from Meta's time of the echo, so a webhook backlog changes
 * nothing.
 */
const TEAM_REPLY_ECHO_GRACE_MILLISECONDS = 2 * 60 * 1000;

/** The request id of every direct inbox call to Meta (tracing only). */
const INBOX_REQUEST_ID = 'instagram-inbox';

/**
 * The Meta calls of the team inbox — replaceable in tests.
 *
 * @remarks
 * Notes: the client's own `sendInstagramMessage`, `sendInstagramSenderAction` and
 * `sendInstagramReaction` by default; every call goes through `metaGraphCircuit` there.
 */
export interface InstagramConversationMetaClient {
  sendMessage: typeof sendInstagramMessage;
  sendSenderAction: typeof sendInstagramSenderAction;
  sendReaction: typeof sendInstagramReaction;
}

/**
 * The services the message service reads (wired in the app container).
 *
 * @remarks
 * Notes: the send core's own access, lane and break services — a team reply uses their guards but
 * no lane, no pacing and no month count (I-D10).
 */
export interface InstagramConversationMessageServiceDependencies {
  organizationService: Pick<
    OrganizationService,
    'requireOrganizationByPublicId' | 'resolveUserNamesByInternalIds'
  >;
  sendAccessService: Pick<
    InstagramSendAccessService,
    'readSendAccess' | 'readSendPace' | 'buildUsageRecorder'
  >;
  laneService: Pick<InstagramSendLaneService, 'readActiveStop'>;
  breakPort: InstagramSendBreakPort;
  attachmentService: Pick<InstagramAttachmentService, 'findOrUploadAttachment'>;
  /** The upload domain's usable-file read — the file's type before its Meta upload. */
  filePort: InstagramAttachmentFilePort;
  settingsService: Pick<InstagramAccountSettingsService, 'findSettings'>;
  metaClient?: InstagramConversationMetaClient | undefined;
  /**
   * The upload domain's store of copied DM files (WC-6 — ROUTE row R11): the copy, route 164's read
   * links, an unsend's removal; absent → files stay on Meta's link.
   */
  inboundFilePort?: InstagramInboundFilePort | undefined;
  /** Downloads a DM file's Meta link (tests replace it); default {@link downloadInstagramInboundFile}. */
  downloadInboundFile?:
    | ((input: { url: string }) => Promise<InstagramInboundFileDownload>)
    | undefined;
  /**
   * The analytics day counts (feat-instagram-insights AN1, WC-4): her message, our sent DM and a
   * team response add to the account's day in the commit that stores them; absent → nothing.
   */
  dayCounts?: AnalyticsDayCountPort | undefined;
  /**
   * The account's routing fact (fix-loose-ends R2, never-silent D-1): a team reply Meta refuses with
   * 100 / 2534037 records it, as the send core's refusals do; absent → nothing.
   */
  routingPort?: Pick<InstagramAccountExtensionService, 'recordRoutingOwnedElsewhere'> | undefined;
  /**
   * The hand-over's stop (feat-launch-ui-api-gaps D9, 7-C3): a team reply with the account's
   * `is_hand_over_enabled` on cancels the contact's open automation runs (`hand_over`) in its own
   * unit; late-bound by the app container to the run service; absent → nothing stops.
   */
  handOverPort?: InstagramConversationHandOverPort | undefined;
  /**
   * The automation's sent-DM count (feat-launch-ui-api-gaps D11, 12-C3): an automation's DM the
   * result save writes adds one to its `messages_sent` in the same unit, once per Meta id;
   * late-bound by the app container to the automation count service; absent → nothing is counted.
   */
  automationMessageCountPort?: InstagramConversationAutomationMessageCountPort | undefined;
}

/** `404 instagram_conversation_not_found` (2.9). */
function conversationNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation').withReason('instagram_conversation_not_found');
}

/** `404 instagram_conversation_message_not_found` (2.B.9). */
function messageNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation message').withReason(
    'instagram_conversation_message_not_found',
  );
}

/**
 * `409 instagram_message_not_retryable` (A4 routes-final § 3.9): not a failed team reply, already
 * `sending` again, or its file no longer usable.
 */
function messageNotRetryableError(): ConflictError {
  return new ConflictError('errors:instagramMessageNotRetryable').withReason(
    'instagram_message_not_retryable',
  );
}

/**
 * `409 instagram_message_maybe_delivered` (A4 IX4): the reply failed with `no_answer` or
 * `worker_lost` — Meta may have delivered it — and the body did not say `confirm_resend: true`.
 */
function messageMaybeDeliveredError(): ConflictError {
  return new ConflictError('errors:instagramMessageMaybeDelivered').withReason(
    'instagram_message_maybe_delivered',
  );
}

/** `409 instagram_conversation_window_closed` with the window's end (2.B.9). */
function windowClosedError(windowEndsAt: Date | null): ConflictError {
  return new ConflictError('errors:instagramConversationWindowClosed')
    .withReason('instagram_conversation_window_closed')
    .withFields({ window_ends_at: windowEndsAt?.toISOString() ?? null });
}

/** `409 instagram_account_sending_stopped` with the stop's reason (2.B.9, I-D10). */
function sendingStoppedError(stopReason: string): ConflictError {
  return new ConflictError('errors:instagramAccountSendingStopped')
    .withReason('instagram_account_sending_stopped')
    .withFields({ stop_reason: stopReason });
}

/** `429 meta_usage_wait` with `Retry-After` (2.B.9, I-D10). */
function metaUsageWaitError(waitUntil: Date | null): RateLimitedError {
  const seconds =
    waitUntil === null ? 60 : Math.max(1, Math.ceil((waitUntil.getTime() - serverNow()) / 1000));
  return new RateLimitedError('errors:metaUsageWait')
    .withReason('meta_usage_wait')
    .withRetryAfter(seconds);
}

/** `403 membership_required` — an API key holds no membership, so it cannot reply as a member. */
function membershipRequiredError(): ForbiddenError {
  return new ForbiddenError('errors:forbidden').withReason('membership_required');
}

/**
 * Her window's end (I-D12): her last DM, story reply or tap + 24 h, or her ad-started first message +
 * 7 days (feat-automation-health AW3), or `null` when she never wrote.
 */
function windowEndOf(conversation: InstagramConversationViewRow): Date | null {
  return contactChatWindowEndsAt({
    lastDirectMessageReceivedAt: conversation.last_direct_message_received_at,
    adConversationStartedAt: conversation.ad_conversation_started_at,
  });
}

/**
 * The team inbox's messages (feat-instagram-inbox routes-final § 2.B, ROUTE row R8): route 164's
 * thread, route 165's team reply sent directly and the retry of a failed one (A4 route 7), route
 * 166's reaction, route 163's typing, route 162's mark seen on open — and the one writer the webhook intake and the sender's result save call
 * (K1, {@link InstagramConversationMessageRecorder}).
 *
 * @remarks
 * - **Algorithm:** a direct call (163, 165, 166) reads the guards first — the team check, the
 *   conversation, her 24-hour window (I-D12), the account's hard stops (`login_expired`,
 *   `access_off`, `account_not_shared`), Meta's usage (I-D10) — then, for 165, waits for its turn in
 *   the conversation (bug 12, `withReplyTurn`), saves the reply `sending` in one unit, calls Meta
 *   after the commit and settles it in a second unit: `sent` with the conversation's
 *   change once Instagram took it (bug #42), `failed` with nothing else
 *   changed, or removed when nothing reached Meta (bug #34). Meta's id of the sent reply is what its
 *   echo is matched by.
 * - **Failure modes:** `404 instagram_conversation_not_found` /
 *   `instagram_conversation_message_not_found`; `409 instagram_conversation_window_closed` (+
 *   `window_ends_at`); `409 instagram_account_sending_stopped` (+ `stop_reason`); `429
 *   meta_usage_wait` (+ `Retry-After`); `503 instagram_unavailable` — Meta down or busy, or a reply
 *   whose turn did not come in time (route 165: no reply kept, so the resend the freed key allows is
 *   the one copy; a retry: its reply `failed` still);
 *   `403 membership_required` for an API key replying; `400 invalid_field` for an unusable upload,
 *   an unknown `reply_to_message_id` or a saved reply whose filled text shows nothing (on `text`,
 *   "write a message first", bug #40).
 * - **Side effects:** message and conversation rows; Meta calls; a `190` breaks the connection and
 *   `account_not_shared` the account (the send core's break port).
 * - **Notes:** team replies never count against the plan's monthly limit (I-D10); message text never
 *   reaches a log (K2). The Instagram-app takeover, edits, unsent messages and read receipts are
 *   ROUTE row R11's.
 */
export class InstagramConversationMessageService implements InstagramConversationMessageRecorder {
  private readonly metaClient: InstagramConversationMetaClient;

  constructor(private readonly dependencies: InstagramConversationMessageServiceDependencies) {
    this.metaClient = dependencies.metaClient ?? {
      sendMessage: sendInstagramMessage,
      sendSenderAction: sendInstagramSenderAction,
      sendReaction: sendInstagramReaction,
    };
  }

  /**
   * One page of a conversation's messages, newest first (route 164).
   *
   * @remarks
   * Algorithm: one unit — the read check, the conversation (404), the keyset page, the names its
   * taps show (A4 IX5), her newest reaction to each of its messages (fix-lane-twelve-edge-cases
   * RE1–RE2: a second bounded read from the page's oldest message, less the echo hold, on — D31). Failure modes: `404
   * instagram_conversation_not_found`, `404 team_organization_required`. Side effects: none.
   */
  async listMessages({
    scope,
    conversationPublicId,
    query,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversationPublicId: string;
    query: InstagramConversationMessageListInput;
  }): Promise<InstagramConversationMessagePageOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: false });
        const conversation = await this.readConversation({ organizationId, conversationPublicId });
        const page = await new InstagramConversationMessageRepository().list({
          organizationId,
          conversationId: conversation.id,
          query: {
            kind: query.kind,
            senderType: query.senderType,
            limit: query.limit,
            after: query.after,
          },
        });
        const now = serverDate();
        const copyLinks = await this.readCopyLinks({
          organizationId,
          organizationPublicId: scope.organizationPublicId,
          rows: page.items,
        });
        const named = await this.nameSenders(page.items);
        const tapNames = await this.readTapNames({ organizationId, rows: page.items });
        const contactReactions = await this.readContactReactions({
          organizationId,
          conversationId: conversation.id,
          rows: page.items,
        });
        return {
          items: named.map((row) =>
            serializeInstagramConversationMessage({
              row,
              now,
              copy_links: copyLinks,
              tap_names: tapNames,
              contact_reactions: contactReactions,
            }),
          ),
          limit: page.limit,
          has_more: page.has_more,
          next_cursor: page.next_cursor,
        };
      },
    });
  }

  /**
   * A team member's reply, sent directly (route 165, I-D9, I-D10, CV5, CV6).
   *
   * @remarks
   * Algorithm: the guards (see the class); the account's hand-over switch (`is_hand_over_enabled`,
   * no settings row → on — feat-launch-ui-api-gaps D9, 7-D2, 7-D3); then, one reply of the
   * conversation at a time (bug 12, {@link withReplyTurn}): the file's Meta id (kept or uploaded);
   * `sent_at` stamped at its turn; one unit saving the reply `sending`; Meta's send after
   * the commit (a file, then the text); a second unit settling the reply. Instagram took it → with
   * hand-over on, the contact's open automation runs cancelled `hand_over` (the hand-over port, before
   * the conversation lock: contact → automations → runs → conversation, the intake's and the result
   * save's order — fix-inbox-truth-and-handover IH1), the conversation lock, then `sent` with Meta's id and, in the same commit, the conversation's change
   * (bug #42) — `waiting_on_contact`, `last_team_message_at`, the response times, one response on the
   * account's day and, with hand-over on, taken by the replier when nobody holds it (CV6); its echo,
   * when it comes first, makes that change instead (see `recordInstagramAppMessage`). Meta refused
   * the reply itself or may have taken it → `failed` with the group, the conversation unchanged.
   * Nothing reached Meta → the reply removed (bug #34), the error answered. A saved reply's use is
   * counted with a reply that is kept, once.
   * Failure modes: as the class lists — no turn in time answers `503 instagram_unavailable` with
   * nothing saved or sent; a send that reached nothing answers `503` (Meta down or busy) or `409` (a
   * stop it found), and leaves no message: the error frees the idempotency key, so the resend it
   * allows is the one copy and no failed copy is left for a Retry to send twice. Once any
   * part may have reached Meta the reply comes back as a `200` the idempotency key replays — `failed`
   * `no_answer` (maybe delivered, never resent), `sent` `text_not_sent` (the file went, the text did
   * not) — and a database failure after Meta answered is logged, never answered (see
   * `settleTeamReply`). Side effects: one message row (removed again when nothing reached Meta), the
   * conversation row and the day's response count once Instagram took it, the saved reply's use, the
   * contact's cancelled runs (hand-over on) once Instagram took it, Meta calls.
   */
  async sendTeamReply({
    caller,
    conversationPublicId,
    input,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    input: InstagramTeamReplyInput;
  }): Promise<InstagramConversationMessageOutput> {
    const [{ scope }, startedAt] = [caller, serverNow()];
    const prepared = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: true });
        const conversation = await this.readConversation({ organizationId, conversationPublicId });
        const membershipId = await this.findCallerMembershipId({ organizationId, caller });
        if (membershipId === null) throw membershipRequiredError();
        this.assertWindowOpen(conversation);
        const reply = await this.resolveReplyParts({ organizationId, conversation, input });
        return { organizationId, conversation, membershipId, ...reply };
      },
    });
    // Two independent reads, side by side: a reply waits for the slower one, not for both.
    const [isHandOverEnabled, access] = await Promise.all([
      this.readHandOverSwitch({ scope, conversation: prepared.conversation }),
      this.readGuardedAccess({ scope, conversation: prepared.conversation }),
    ]);
    const { saved, settlement, isSettled } = await this.withReplyTurn({
      scope,
      conversationPublicId,
      startedAt,
      fn: async () => {
        // At its turn, not before it: while a file goes to Meta, a later reply must not pass it.
        const file =
          input.uploadPublicId === undefined
            ? null
            : await this.resolveFile({ scope, access, uploadPublicId: input.uploadPublicId });
        const sentAt = serverDate();
        const saved = await withAppDatabaseContext({
          scope,
          callback: async () => {
            const conversationRepository = new InstagramConversationRepository();
            const locked = await conversationRepository.findViewByPublicId({
              organizationId: prepared.organizationId,
              conversationPublicId,
              lock: true,
            });
            if (locked === null) throw conversationNotFoundError();
            const message = await new InstagramConversationMessageRepository().insert({
              public_id: generatePublicId('instagramConversationMessage'),
              organization_id: prepared.organizationId,
              instagram_conversation_id: locked.id,
              channel_account_id: locked.channel_account_id,
              contact_id: locked.contact_id,
              sender_type: 'team_member',
              kind: file === null ? 'text' : file.kind,
              text: prepared.text,
              attachments:
                file === null
                  ? []
                  : [
                      {
                        type: file.kind,
                        upload_id: input.uploadPublicId ?? null,
                        meta_url: null,
                        meta_url_expires_at: null,
                      },
                    ],
              reply_to_meta_message_id: prepared.replyToMetaMessageId,
              sent_by_membership_id: prepared.membershipId,
              send_status: 'sending',
              sent_at: sentAt,
            });
            if (message === null) throw new Error('instagram_team_reply_not_saved');
            return message;
          },
        });
        let sent: SentTeamReplyParts = { fileMetaMessageId: null, textFailure: null };
        const outcome = await this.callMeta({
          scope,
          access,
          call: async (recordUsage) => {
            const result = await this.sendReplyToMeta({
              access,
              recipientInstagramUserId: prepared.conversation.contact_instagram_user_id ?? '',
              text: prepared.text,
              file,
              replyToMetaMessageId: prepared.replyToMetaMessageId,
              recordUsage,
            });
            sent = result;
            return result.metaMessageId;
          },
        });
        const key = { organizationId: prepared.organizationId, messageId: saved.id, sentAt };
        // Nothing reached Meta: the error (503, or 409 for a stop it found) frees the idempotency key,
        // so the reply is removed — the resend that key allows is its one copy (bug #34).
        if (answersWithError(outcome)) {
          await this.discardUnsentTeamReply({ scope, key, prepared, file, isHandOverEnabled });
          throw outcome.error;
        }
        // Anything that may have reached Meta answers the reply as a cacheable 200 — the same key
        // replays it, never resends.
        const settlement = await this.settlementOf({ scope, access, outcome, sent });
        const isSettled = await this.settleTeamReply({
          scope,
          key,
          conversation: prepared.conversation,
          settlement,
          accepted: {
            membershipId: prepared.membershipId,
            text: prepared.text,
            sentAt,
            isHandOverEnabled,
          },
          isFileReply: file !== null,
          savedReplyId: prepared.savedReplyId,
        });
        return { saved, settlement, isSettled };
      },
    });
    return this.readTeamReplyAnswer({
      scope,
      organizationId: prepared.organizationId,
      conversationId: prepared.conversation.id,
      saved,
      settlement,
      isSettled,
    });
  }

  /**
   * Runs a team reply's or a retry's write at its turn in the conversation (bug 12, IM1–IM3): one at a
   * time per conversation, so `sent_at` order is the order Instagram got them.
   *
   * @remarks
   * - **Algorithm:** `app:instagram_conversation_reply_lock:<org_…>:<igcv_…>` (`withRedisLock`,
   *   `SET NX EX` {@link INSTAGRAM_TEAM_REPLY_LOCK_TTL_SECONDS}), polled up to
   *   {@link INSTAGRAM_TEAM_REPLY_LOCK_WAIT_MILLISECONDS} after `startedAt`, held over the file's Meta id, the time
   *   stamp, the save (or the retry's claim), Meta's send and the settlement (or the removal). The
   *   guards and the reads come before it; no database connection is held while it waits.
   * - **Failure modes:** no turn in time (logged `reply_turn_timed_out`), or the process closing down
   *   when the turn comes → `503 instagram_unavailable` before `fn` runs: nothing saved,
   *   nothing sent, a retried reply `failed` as it was; a transient Redis error while acquiring → the
   *   reply goes without the lock (fail open, logged `redis-lock.acquire.failed_open`): a rare swap is
   *   better than a lost reply.
   * - **Side effects:** Redis `SET`s and an `EVAL` around the write.
   * - **Notes:** the lock polls, so among several waiting replies the turn is not first-come — the
   *   website queues its own replies; what the server guarantees is that `sent_at` order equals the
   *   order Instagram got them. Reactions, typing, automations and broadcasts take no turn.
   */
  private async withReplyTurn<T>({
    scope,
    conversationPublicId,
    startedAt,
    fn,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversationPublicId: string;
    /** When the request's work began: what it already took shortens the wait. */
    startedAt: number;
    fn: () => Promise<T>;
  }): Promise<T> {
    try {
      return await withRedisLock({
        options: {
          key: instagramConversationReplyLockKey({
            organizationPublicId: scope.organizationPublicId,
            conversationPublicId,
          }),
          ttlSeconds: INSTAGRAM_TEAM_REPLY_LOCK_TTL_SECONDS,
          waitTimeoutMs: Math.max(
            0,
            INSTAGRAM_TEAM_REPLY_LOCK_WAIT_MILLISECONDS - (serverNow() - startedAt),
          ),
          pollIntervalMs: INSTAGRAM_TEAM_REPLY_LOCK_POLL_MILLISECONDS,
          failOpen: true,
        },
        fn: async () => {
          // A process closing down may be ended before Meta answers: nothing is saved or sent yet.
          if (hasShutdownStarted()) throw instagramUnavailableError(undefined);
          return fn();
        },
      });
    } catch (error) {
      if (error instanceof RedisLockUnavailableError) {
        logger.warn(
          { organizationPublicId: scope.organizationPublicId, conversationPublicId },
          'app.instagram_conversation.reply_turn_timed_out',
        );
        throw instagramUnavailableError(undefined);
      }
      throw error;
    }
  }

  /**
   * The account's hand-over switch for a team reply (feat-launch-ui-api-gaps D9, 7-C3):
   * `is_hand_over_enabled`, a missing settings row read as on (its column default).
   */
  private async readHandOverSwitch({
    scope,
    conversation,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
  }): Promise<boolean> {
    const settings = await this.dependencies.settingsService.findSettings({
      scope,
      channelAccount: {
        organizationId: conversation.organization_id,
        channelAccountId: conversation.channel_account_id,
      },
    });
    return settings?.is_hand_over_enabled !== false;
  }

  /**
   * The hand-over's stop (7-D2) in the commit that marks a team reply `sent` — its settlement, its
   * retry's, or its echo's — before the conversation lock: the contact's open automation runs
   * cancelled `hand_over` through the hand-over port. A reply that failed stops nothing
   * (fix-inbox-truth-and-handover IH1, bug #4): the customer never got it, so her automation goes on.
   */
  private async stopRunsForHandOver({
    databaseHandle,
    organizationId,
    contactId,
  }: Parameters<InstagramConversationHandOverPort>[0]): Promise<void> {
    await this.dependencies.handOverPort?.({ databaseHandle, organizationId, contactId });
  }

  /**
   * What a team reply's Meta outcome saves (CV5): `sent` with Meta's id; `sent` with the file's id
   * and `text_not_sent` when the file went but the text did not (the text's failure read once, for
   * its connection or account break); else `failed` with the outcome's group.
   */
  private async settlementOf({
    scope,
    access,
    outcome,
    sent,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    outcome: Awaited<ReturnType<InstagramConversationMessageService['callMeta']>>;
    sent: SentTeamReplyParts;
  }): Promise<TeamReplySettlement> {
    if (outcome.kind === 'failed') {
      return {
        sendStatus: 'failed',
        metaMessageId: null,
        fileMetaMessageId: null,
        failureReason: outcome.group,
      };
    }
    const { metaMessageId } = outcome;
    const { fileMetaMessageId, textFailure } = sent;
    if (textFailure === null) {
      return { sendStatus: 'sent', metaMessageId, fileMetaMessageId, failureReason: null };
    }
    await this.readFailure({ scope, access, error: textFailure });
    return {
      sendStatus: 'sent',
      metaMessageId,
      fileMetaMessageId,
      failureReason: INSTAGRAM_TEAM_REPLY_TEXT_NOT_SENT_REASON,
    };
  }

  /**
   * Saves a team reply's settlement once Meta answered — retried once; a database failure here is
   * logged and never reaches the client (Meta may already hold the reply, so a `5xx` that frees the
   * idempotency key would let a retry send it twice). `false` when it could not be saved: the row
   * stays `sending` until her echo settles it (and makes the conversation's change) or the inbox
   * upkeep does (WC-12).
   *
   * A reply Instagram took (`sent`) is settled behind the conversation lock — the conversation, then
   * the message, the echo's order — and the one write that moves it from `sending` to `sent` makes
   * its accepted-reply change in the same commit (bug #42), so the change happens exactly once,
   * here or in its echo. A `failed` reply changes its row only. A first try's saved reply counts its
   * use with the kept reply.
   */
  private async settleTeamReply({
    scope,
    key,
    conversation,
    settlement,
    accepted,
    isFileReply,
    restoreSentAt,
    savedReplyId = null,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    key: { organizationId: number; messageId: number; sentAt: Date };
    conversation: InstagramConversationViewRow;
    settlement: TeamReplySettlement;
    /** What the conversation's change reads once Instagram took the reply. */
    accepted: AcceptedTeamReply;
    /** A file went, or should have: a file of the owner's may have been kept meanwhile (IE3). */
    isFileReply: boolean;
    /**
     * A failed retry's first `sent_at`, put back only when the retry reached nothing (A4 IX3); a
     * retry that may have reached her keeps the retry time (fix-lane-twelve-edge-cases D26).
     */
    restoreSentAt?: Date | undefined;
    /** A first try's saved reply (SR4) — a retry counts none. */
    savedReplyId?: number | null | undefined;
  }): Promise<boolean> {
    let copiedUploadPublicIds: string[] = [];
    const stopRuns = (databaseHandle: TeamReplyUnitHandle) =>
      this.stopRunsForHandOver({
        databaseHandle,
        organizationId: conversation.organization_id,
        contactId: conversation.contact_id,
      });
    const isStopNeeded = settlement.sendStatus === 'sent' && accepted.isHandOverEnabled;
    const settle = async (databaseHandle: TeamReplyUnitHandle): Promise<void> => {
      const messages = new InstagramConversationMessageRepository();
      const conversations = new InstagramConversationRepository();
      // The conversation, then the message: the echo's order, and what it keeps meanwhile is seen.
      const locked = await conversations.findViewByPublicId({
        organizationId: key.organizationId,
        conversationPublicId: conversation.public_id,
        lock: true,
      });
      if (settlement.sendStatus === 'failed') {
        await messages.finishTeamReply({ ...key, ...settlement, restoreSentAt });
      } else {
        const isFinished = await messages.finishTeamReply({ ...key, ...settlement });
        copiedUploadPublicIds = await this.removeEchoCopiesOfReply({
          messages,
          conversation,
          key,
          isFinished,
          settlement,
        });
        if (isFinished && locked !== null) {
          await this.applyAcceptedTeamReply({
            databaseHandle,
            conversations,
            conversation: locked,
            reply: accepted,
          });
        }
      }
      if (isFileReply) {
        await showKeptOwnerFile({
          databaseHandle,
          organizationId: conversation.organization_id,
          conversationId: conversation.id,
          replySentAt: accepted.sentAt,
          isHandOverEnabled: accepted.isHandOverEnabled,
        });
      }
      await this.recordSavedReplyUse({
        organizationId: key.organizationId,
        savedReplyId,
        usedAt: key.sentAt,
      });
    };
    let isSettled = await this.runTeamReplySettlementUnit({
      scope,
      callback: async (databaseHandle) => {
        // Instagram took it: her automation stops now, before the conversation lock (bug #4).
        if (isStopNeeded) await stopRuns(databaseHandle);
        await settle(databaseHandle);
      },
    });
    if (!isSettled && isStopNeeded) {
      // The stop must not cost the reply its ids: settled without it, then stopped on its own.
      isSettled = await this.runTeamReplySettlementUnit({ scope, callback: settle });
      await this.runTeamReplySettlementUnit({ scope, callback: stopRuns });
    }
    if (isSettled) {
      await this.deleteCopiedFiles({
        scope,
        organizationId: key.organizationId,
        uploadPublicIds: copiedUploadPublicIds,
        runInDatabaseSlot: (callback) => callback(),
      });
    }
    return isSettled;
  }

  /**
   * Removes what an early echo of this reply's file left (fix-inbox-truth-and-handover IE3, bug #1):
   * one that came before Meta's answer and could not be told from a photo of the owner's was kept
   * as the owner's message, with nothing else changed. Its id is now known to be the reply's, so the
   * copy goes, in the commit that settles the reply; answers its files' uploads, deleted after it.
   * A reply its caption's echo settled first keeps its file's id here (IE2).
   */
  private async removeEchoCopiesOfReply({
    messages,
    conversation,
    key,
    isFinished,
    settlement,
  }: {
    messages: InstagramConversationMessageRepository;
    conversation: InstagramConversationViewRow;
    key: { organizationId: number; messageId: number; sentAt: Date };
    isFinished: boolean;
    settlement: TeamReplySettlement;
  }): Promise<string[]> {
    const { metaMessageId, fileMetaMessageId } = settlement;
    if (!isFinished && fileMetaMessageId !== null) {
      await messages.saveFileMetaMessageId({ ...key, fileMetaMessageId });
    }
    const copies = await messages.removeEchoCopies({
      organizationId: conversation.organization_id,
      conversationId: conversation.id,
      channelAccountId: conversation.channel_account_id,
      since: new Date(key.sentAt.getTime() - TEAM_REPLY_ECHO_GRACE_MILLISECONDS),
      metaMessageIds: [metaMessageId, fileMetaMessageId].filter((id): id is string => id !== null),
    });
    return copies.flatMap((copy) =>
      copy.attachments.flatMap((file) => (file.upload_id === null ? [] : [file.upload_id])),
    );
  }

  /**
   * Removes a first-try team reply nothing of which reached Meta (bug #34), before its error is
   * answered — retried once, then logged (never thrown over the error): a reply left `sending` is
   * settled `worker_lost` by the inbox upkeep (WC-12), whose retry asks `confirm_resend`.
   */
  private async discardUnsentTeamReply({
    scope,
    key,
    prepared: { conversation },
    file,
    isHandOverEnabled,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    key: { organizationId: number; messageId: number; sentAt: Date };
    prepared: { conversation: InstagramConversationViewRow };
    /** The reply's file, or `null`: a file of the owner's may have been kept meanwhile (IE3). */
    file: object | null;
    isHandOverEnabled: boolean;
  }): Promise<void> {
    const conversationKey = {
      organizationId: conversation.organization_id,
      conversationId: conversation.id,
    };
    await this.runTeamReplySettlementUnit({
      scope,
      callback: async (databaseHandle) => {
        await new InstagramConversationRepository().lockById(conversationKey);
        await new InstagramConversationMessageRepository().deleteUnsentTeamReply(key);
        if (file === null) return;
        await showKeptOwnerFile({
          databaseHandle,
          ...conversationKey,
          replySentAt: key.sentAt,
          isHandOverEnabled,
        });
      },
    });
  }

  /**
   * One settlement unit after Meta answered, tried {@link TEAM_REPLY_SETTLE_ATTEMPTS} times; a
   * failure is logged, never thrown. `true` once a unit committed.
   */
  private async runTeamReplySettlementUnit({
    scope,
    callback,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    callback: (databaseHandle: TeamReplyUnitHandle) => Promise<void>;
  }): Promise<boolean> {
    for (let attempt = 1; attempt <= TEAM_REPLY_SETTLE_ATTEMPTS; attempt += 1) {
      try {
        await withAppDatabaseContext({ scope, callback });
        return true;
      } catch (error) {
        logger.error(
          {
            organizationPublicId: scope.organizationPublicId,
            attempt,
            errorName: (error as Error | null)?.name,
          },
          'app.instagram_conversation.team_reply_settle_failed',
        );
      }
    }
    return false;
  }

  /**
   * A team reply Instagram accepted, on its conversation (bug #42) — in the commit that moved the
   * reply from `sending` to `sent`, behind the conversation lock that commit holds: one response on
   * the account's day when it answers her, then {@link teamReplyChange}. When the reply would take
   * the conversation, its member is re-read `FOR SHARE` first: one removed since the reply was sent
   * (the release already ran) takes nothing (fix-lane-nine-edge-cases C5).
   */
  private async applyAcceptedTeamReply({
    databaseHandle,
    conversations,
    conversation,
    reply,
  }: {
    databaseHandle: TeamReplyUnitHandle;
    conversations: InstagramConversationRepository;
    conversation: InstagramConversationRow;
    reply: AcceptedTeamReply;
  }): Promise<void> {
    const { isLastWord, answeredAt } = await this.readReplyPlace({
      messages: new InstagramConversationMessageRepository(databaseHandle),
      conversation,
      sentAt: reply.sentAt,
    });
    if (answeredAt !== null) {
      await this.countTeamResponse({
        databaseHandle,
        conversation,
        sentAt: reply.sentAt,
        answeredAt,
      });
    }
    // Re-read only for a take: the conversation is free under this commit's lock, so a removal's
    // release never waits on it while this waits on the membership row.
    const replyMembershipId = reply.membershipId;
    const membershipId =
      replyMembershipId !== null &&
      isHandOverTake({
        conversation,
        membershipId: replyMembershipId,
        isHandOverEnabled: reply.isHandOverEnabled,
      })
        ? await conversations.findActiveMembershipId({
            organizationId: conversation.organization_id,
            membership: { id: replyMembershipId },
            isShareLocked: true,
          })
        : replyMembershipId;
    await conversations.update({
      organizationId: conversation.organization_id,
      conversationId: conversation.id,
      change: teamReplyChange({
        conversation,
        membershipId,
        text: reply.text,
        sentAt: reply.sentAt,
        isHandOverEnabled: reply.isHandOverEnabled,
        isLastWord,
      }),
    });
  }

  /**
   * Where a settling reply stands in the thread: whether nothing of hers came after it, and the time
   * of the message of hers it answers (`null` when she did not write last before it). What our side
   * sent while the reply was on its way — the owner from the Instagram app, an automation (it runs
   * on until Instagram took the reply), a broadcast — is newer than the reply and changes neither
   * (fix-inbox-truth-and-handover, bugs #1 and #4).
   */
  private async readReplyPlace({
    messages,
    conversation,
    sentAt,
  }: {
    messages: InstagramConversationMessageRepository;
    conversation: InstagramConversationRow;
    sentAt: Date;
  }): Promise<{ isLastWord: boolean; answeredAt: Date | null }> {
    const { last_message_at, last_message_sender_type } = conversation;
    if (isNewestMessage({ conversation, sentAt })) {
      const isHers = last_message_sender_type === 'contact';
      return { isLastWord: true, answeredAt: isHers ? last_message_at : null };
    }
    const key = { organizationId: conversation.organization_id, conversationId: conversation.id };
    // She wrote again, or a newer reply already answered her: this one changes neither.
    for (const senderType of ['contact', 'team_member']) {
      const newer = await messages.findNewest({ ...key, senderType });
      if (newer !== null && newer.sent_at > sentAt) return { isLastWord: false, answeredAt: null };
    }
    const previous = await messages.findNewest({ ...key, before: sentAt });
    return {
      isLastWord: true,
      answeredAt: previous?.sender_type === 'contact' ? previous.sent_at : null,
    };
  }

  /**
   * Route 165's answer: the reply read back with its member's name, or — when the settlement could
   * not be saved or the read fails — the reply as built in memory (never an error, see
   * {@link settleTeamReply}).
   */
  private async readTeamReplyAnswer({
    scope,
    organizationId,
    conversationId,
    saved,
    settlement,
    isSettled,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    conversationId: number;
    saved: InstagramConversationMessageRow;
    settlement: TeamReplySettlement;
    isSettled: boolean;
  }): Promise<InstagramConversationMessageOutput> {
    if (isSettled) {
      try {
        return await withAppDatabaseContext({
          scope,
          callback: async () => {
            const row = await new InstagramConversationMessageRepository().findViewByPublicId({
              organizationId,
              conversationId,
              messagePublicId: saved.public_id,
            });
            if (row === null) throw messageNotFoundError();
            const [named] = await this.nameSenders([row]);
            return serializeInstagramConversationMessage({
              row: named ?? { ...row, sent_by_first_name: null, sent_by_last_name: null },
              now: serverDate(),
            });
          },
        });
      } catch (error) {
        logger.error(
          {
            organizationPublicId: scope.organizationPublicId,
            errorName: (error as Error | null)?.name,
          },
          'app.instagram_conversation.team_reply_read_failed',
        );
      }
    }
    return serializeInstagramConversationMessage({
      row: {
        ...saved,
        send_status: settlement.sendStatus,
        meta_message_id: settlement.metaMessageId,
        failure_reason: settlement.failureReason,
        automation_public_id: null,
        automation_name: null,
        broadcast_public_id: null,
        broadcast_name: null,
        sent_by_membership_public_id: null,
        sent_by_user_id: null,
        reply_to_public_id: null,
        sent_by_first_name: null,
        sent_by_last_name: null,
      },
      now: serverDate(),
    });
  }

  /**
   * Re-sends a failed team reply (A4 routes-final § 3 route 7, IX3, IX4): the same message, the same
   * way — its stored text, file and the message it answers — on the same row and id.
   *
   * @remarks
   * - **Algorithm:** a read unit — the write check (`422` personal organization), the conversation
   *   and the message (`404`), a failed team reply (`409 instagram_message_not_retryable`), a
   *   `no_answer` or `worker_lost` failure only with `confirm_resend`
   *   (`409 instagram_message_maybe_delivered`), her
   *   24-hour window (`409 instagram_conversation_window_closed`); the account guards and the hand-over
   *   switch as for a reply; then, at its turn in the conversation (bug 12,
   *   {@link withReplyTurn}), the file's Meta id and one guarded update takes the row (`sending`,
   *   `sent_at` = the retry time — of two retries at once only one takes it, the other `409`);
   *   Meta's send after the commit; the settlement as a reply's — `sent` keeps the retry time and,
   *   since a failed try changed nothing on the conversation (bug #42), makes the accepted reply's
   *   change then (the newest message, `waiting_on_contact`, the times, the response count, the take
   *   by the reply's member); `failed` changes nothing else, and its row is saved by
   *   {@link retrySave} — a retry that may have reached her keeps the retry time (its late echo
   *   confirms it), one that reached nothing puts `sent_at` back and, after a maybe-delivered first
   *   try, keeps that try's reason (its late echo still confirms it — fix-lane-twelve-edge-cases
   *   D26–D27).
   * - **Failure modes:** as a reply: no turn in time → `503 instagram_unavailable`, the row never
   *   taken (`failed` as it was); nothing reached Meta → `503 instagram_unavailable` or the stop's
   *   `409` (the row `failed` again, with its reason — kept: it is the message the Retry button
   *   shows, and the retry's key resends that one row — or the first try's maybe-delivered reason);
   *   maybe reached Meta → the `200` the key replays (`failed` `no_answer`).
   * - **Side effects:** the message row; once Instagram took it, the conversation row and the day's
   *   response count and, with hand-over on, the contact's cancelled runs (its failed try stopped
   *   none — fix-inbox-truth-and-handover IH1); Meta calls. No second message, no saved-reply use (its
   *   first try counted it).
   * - **Notes:** an API key may retry (the reply keeps its member, who takes a free conversation).
   */
  async retryTeamReply({
    caller,
    conversationPublicId,
    messagePublicId,
    input,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    messagePublicId: string;
    input: InstagramTeamReplyRetryInput;
  }): Promise<InstagramConversationMessageOutput> {
    const [{ scope }, startedAt] = [caller, serverNow()];
    const prepared = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: true });
        const conversation = await this.readConversation({ organizationId, conversationPublicId });
        const message = await new InstagramConversationMessageRepository().findViewByPublicId({
          organizationId,
          conversationId: conversation.id,
          messagePublicId,
        });
        if (message === null) throw messageNotFoundError();
        if (message.sender_type !== 'team_member' || message.send_status !== 'failed') {
          throw messageNotRetryableError();
        }
        if (
          message.failure_reason !== null &&
          INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_REASONS.has(message.failure_reason) &&
          !input.confirmResend
        ) {
          throw messageMaybeDeliveredError();
        }
        this.assertWindowOpen(conversation);
        return { organizationId, conversation, message };
      },
    });
    const { organizationId, conversation, message } = prepared;
    const [isHandOverEnabled, access] = await Promise.all([
      this.readHandOverSwitch({ scope, conversation }),
      this.readGuardedAccess({ scope, conversation }),
    ]);
    const { saved, settlement, isSettled } = await this.withReplyTurn({
      scope,
      conversationPublicId,
      startedAt,
      fn: async () => {
        const file = await this.resolveRetryFile({ scope, access, message });
        const retryAt = serverDate();
        const claimed = await withAppDatabaseContext({
          scope,
          callback: () =>
            new InstagramConversationMessageRepository().claimFailedTeamReply({
              organizationId,
              conversationId: conversation.id,
              messageId: message.id,
              sentAt: message.sent_at,
              failureReason: message.failure_reason,
              retryAt,
            }),
        });
        if (claimed === null) throw messageNotRetryableError();
        let sent: SentTeamReplyParts = { fileMetaMessageId: null, textFailure: null };
        const outcome = await this.callMeta({
          scope,
          access,
          call: async (recordUsage) => {
            const result = await this.sendReplyToMeta({
              access,
              recipientInstagramUserId: conversation.contact_instagram_user_id ?? '',
              text: message.text,
              file,
              replyToMetaMessageId: message.reply_to_meta_message_id,
              recordUsage,
            });
            sent = result;
            return result.metaMessageId;
          },
        });
        const { settlement, restoreSentAt } = retrySave({
          settlement: await this.settlementOf({ scope, access, outcome, sent }),
          previous: message,
        });
        const isSettled = await this.settleTeamReply({
          scope,
          key: { organizationId, messageId: claimed.id, sentAt: retryAt },
          conversation,
          settlement,
          accepted: {
            membershipId: message.sent_by_membership_id,
            text: message.text,
            sentAt: retryAt,
            isHandOverEnabled,
          },
          isFileReply: file !== null,
          restoreSentAt,
        });
        if (answersWithError(outcome)) throw outcome.error;
        return {
          saved: { ...claimed, sent_at: restoreSentAt ?? retryAt },
          settlement,
          isSettled,
        };
      },
    });
    return this.readTeamReplyAnswer({
      scope,
      organizationId,
      conversationId: conversation.id,
      saved,
      settlement,
      isSettled,
    });
  }

  /**
   * A retried reply's file (A4 IX3): its stored upload's Meta id, kept or uploaded as for a reply;
   * `null` for a text reply. A file no longer usable is `409 instagram_message_not_retryable` — the
   * reply can no longer be sent the same way.
   */
  private async resolveRetryFile({
    scope,
    access,
    message,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    message: InstagramConversationMessageViewRow;
  }): Promise<{ attachmentId: string; kind: TeamReplyFileKind } | null> {
    if (message.kind === 'text') return null;
    const uploadPublicId = message.attachments[0]?.upload_id ?? null;
    if (uploadPublicId === null) throw messageNotRetryableError();
    return this.resolveFile({
      scope,
      access,
      uploadPublicId,
      unusableError: messageNotRetryableError,
    });
  }

  /**
   * Reacts to one of her messages, or takes the reaction back (route 166) — sent to Meta only;
   * nothing is stored. Answers the message with her own newest reaction to it, as route 164 shows it
   * (fix-lane-twelve-edge-cases RE3).
   *
   * @remarks
   * Algorithm: the write check, the conversation, her message with Meta's id (404 otherwise), the
   * window, the account guards, Meta's call, then one unit for the names its tap shows and her
   * reaction to it. Failure modes: as the class lists. Side effects: one Meta call. Notes: ⚠️ Meta's
   * reaction set is owner test I1.
   */
  async reactToMessage({
    caller,
    conversationPublicId,
    messagePublicId,
    input,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    messagePublicId: string;
    input: InstagramMessageReactionInput;
  }): Promise<InstagramConversationMessageOutput> {
    const { scope } = caller;
    const prepared = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: true });
        const conversation = await this.readConversation({ organizationId, conversationPublicId });
        const message = await new InstagramConversationMessageRepository().findViewByPublicId({
          organizationId,
          conversationId: conversation.id,
          messagePublicId,
        });
        if (!message?.meta_message_id || message.is_unsent) {
          throw messageNotFoundError();
        }
        this.assertWindowOpen(conversation);
        return { conversation, message, metaMessageId: message.meta_message_id };
      },
    });
    const access = await this.readGuardedAccess({ scope, conversation: prepared.conversation });
    const outcome = await this.callMeta({
      scope,
      access,
      call: async (recordUsage) => {
        await this.metaClient.sendReaction({
          encryptedAccessToken: access.encryptedAccessToken ?? '',
          instagramUserId: access.instagramUserId,
          recipientInstagramUserId: prepared.conversation.contact_instagram_user_id ?? '',
          metaMessageId: prepared.metaMessageId,
          reaction: input.reaction,
          requestId: INBOX_REQUEST_ID,
          recordUsage,
        });
        return null;
      },
    });
    if (outcome.kind === 'failed') throw outcome.error ?? instagramUnavailableError(undefined);
    const [named] = await this.nameSenders([prepared.message]);
    const { tapNames, contactReactions } = await withAppDatabaseContext({
      scope,
      callback: async () => ({
        tapNames: await this.readTapNames({
          organizationId: prepared.conversation.organization_id,
          rows: [prepared.message],
        }),
        contactReactions: await this.readContactReactions({
          organizationId: prepared.conversation.organization_id,
          conversationId: prepared.conversation.id,
          rows: [prepared.message],
        }),
      }),
    });
    // Without its files' links: a key on route 166 is optional, and Meta's signed link must never
    // sit in the idempotency cache (route 164 serves the links).
    const withoutLinks = {
      ...prepared.message,
      attachments: prepared.message.attachments.map((attachment) => ({
        ...attachment,
        meta_url: null,
        meta_url_expires_at: null,
      })),
    };
    return serializeInstagramConversationMessage({
      row: named
        ? { ...named, attachments: withoutLinks.attachments }
        : { ...withoutLinks, sent_by_first_name: null, sent_by_last_name: null },
      now: serverDate(),
      tap_names: tapNames,
      contact_reactions: contactReactions,
    });
  }

  /**
   * Sends the typing indicator to her (route 163) ⚠️ owner test I1.
   *
   * @remarks
   * Algorithm: the write check, the conversation, the window (`409` + `window_ends_at`), the
   * account guards, Meta's `typing_on`. Failure modes: as the class lists. Side effects: one Meta
   * call; nothing is stored.
   */
  async sendTyping({
    caller,
    conversationPublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
  }): Promise<void> {
    const { scope } = caller;
    const conversation = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({ scope, isWrite: true });
        const row = await this.readConversation({ organizationId, conversationPublicId });
        this.assertWindowOpen(row);
        return row;
      },
    });
    await this.sendSenderActionGuarded({ scope, conversation, action: 'typing_on' });
  }

  /**
   * Meta's `mark_seen` after route 162 marked a conversation read — only when the account's
   * `is_mark_seen_on_open_enabled` is on (CV8, a plan-gated setting) and Meta's test of the feature
   * passed (`APP_UNTESTED_META_FEATURES`, P36) and her window is open. Best-effort: a refusal or a
   * failed call is logged, never answered (the read is already saved).
   *
   * @remarks
   * Algorithm: the settings read, the gates, the account guards, Meta's `mark_seen`. Failure modes:
   * none thrown. Side effects: at most one Meta call.
   */
  async sendMarkSeenOnOpen({
    scope,
    conversation,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
  }): Promise<'sent' | 'off' | 'failed'> {
    if (APP_UNTESTED_META_FEATURES.includes('mark_seen')) return 'off';
    try {
      const settings = await this.dependencies.settingsService.findSettings({
        scope,
        channelAccount: {
          organizationId: conversation.organization_id,
          channelAccountId: conversation.channel_account_id,
        },
      });
      if (settings?.is_mark_seen_on_open_enabled !== true) return 'off';
      if (!isWindowOpen(conversation)) return 'off';
      await this.sendSenderActionGuarded({ scope, conversation, action: 'mark_seen' });
      return 'sent';
    } catch (error) {
      logger.warn(
        {
          instagramConversationPublicId: conversation.public_id,
          failure: describeMetaGraphError(error),
        },
        'app.instagram_conversation.mark_seen_failed',
      );
      return 'failed';
    }
  }

  /**
   * The intake's write of one inbound message, in its event transaction (CVC2, K1): once per Meta
   * id; her conversation created lazily (CV2) and moved — unread + 1; when it is her newest message,
   * `waiting_on_us`, a closed or snoozed one reopened, the newest message.
   *
   * @remarks
   * Algorithm: the Meta-id look-up (a repeat stores nothing), the conversation lock-or-create, the
   * insert, the conversation's change. Failure modes: a database error rolls the event back. Side
   * effects: one message row and the conversation row; answers the file copy for after the commit
   * (WC-6, R11). Notes: a reaction is stored as a `reaction` message; like every kind in
   * `INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS` it neither counts as unread nor moves the state —
   * the same list route 162's recount leaves out — and, as the newest message, its emoji is the
   * conversation's preview (fix-lane-twelve-edge-cases RE4). A late message — sent before the conversation's
   * newest message, processed after it — is stored and counted unread but leaves the state and the
   * snooze as they are (fix-late-inbound-reopen).
   */
  async recordInboundMessage(
    input: RecordInboundConversationMessageInput,
  ): Promise<InboundConversationMessageFileCopy | null> {
    const messages = new InstagramConversationMessageRepository(input.databaseHandle);
    if (input.message.metaMessageId !== null) {
      const existing = await messages.findIdByMetaMessageId({
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
        metaMessageId: input.message.metaMessageId,
      });
      if (existing !== null) return null;
    }
    const conversations = new InstagramConversationRepository(input.databaseHandle);
    const conversation = await conversations.lockOrCreateForContact({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      publicId: generatePublicId('instagramConversation'),
      firstMessageAt: input.sentAt,
      firstSenderType: 'contact',
    });
    const inserted = await messages.insert({
      public_id: generatePublicId('instagramConversationMessage'),
      organization_id: input.organizationId,
      instagram_conversation_id: conversation.id,
      channel_account_id: input.channelAccountId,
      contact_id: input.contactId,
      sender_type: 'contact',
      kind: input.message.kind,
      text: input.message.text,
      attachments: input.message.attachments,
      reply_to_meta_message_id: input.message.replyToMetaMessageId,
      reaction: input.message.reaction,
      // A button, starter or quick-reply tap's raw payload (A4 IX5) — read back as a typed `tap`.
      tap_payload: input.message.tapPayload ?? null,
      meta_message_id: input.message.metaMessageId,
      sent_at: input.sentAt,
    });
    if (inserted === null) return null;
    const isUncounted = INSTAGRAM_CONVERSATION_UNCOUNTED_MESSAGE_KINDS.includes(input.message.kind);
    if (!isUncounted) {
      await this.dependencies.dayCounts?.({
        databaseHandle: input.databaseHandle,
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
        contactId: input.contactId,
        counts: { replies_received: 1 },
      });
      await this.countAutomationReply({ input, conversation, messages });
    }
    // Only her newest message moves the state and wakes a snooze: a late one (sent before the
    // conversation's newest message) is stored and counted unread, and changes neither.
    const isNewest = isNewestMessage({ conversation, sentAt: input.sentAt });
    const change: InstagramConversationChange = isUncounted
      ? {}
      : {
          ...(isNewest ? { state: 'waiting_on_us', snoozed_until: null } : {}),
          unread_count: conversation.unread_count + 1,
        };
    await conversations.update({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      change: {
        ...change,
        // A reaction's preview is its emoji (fix-lane-twelve-edge-cases RE4, D17): the list says
        // what she reacted with, not "an attachment".
        ...newestMessageChange({
          conversation,
          sentAt: input.sentAt,
          senderType: 'contact',
          text:
            input.message.kind === 'reaction'
              ? (input.message.reaction?.emoji ?? null)
              : input.message.text,
        }),
      },
    });
    const hasFileToCopy = inserted.attachments.some(isCopyPending);
    return hasFileToCopy ? { messagePublicId: inserted.public_id, sentAt: inserted.sent_at } : null;
  }

  /**
   * The intake's write of an echo the account sent from the Instagram app (CV4) — a message of
   * `sender_type: instagram_app`, unless it is ours (a team reply's echo, known by Meta's id
   * or, in the last two minutes, by its words — `matchTeamReplyEcho`, fix-inbox-truth-and-handover
   * IE1) — and the
   * Instagram app takes the conversation unless a team member holds it (CV4, ROUTE row R11) or the
   * account's `is_hand_over_enabled` is off (feat-launch-ui-api-gaps 7-D4, 7-C4; no settings row →
   * on). The owner's message never stops a run (7-Q4); an echo that proves a team reply arrived stops
   * hers, as the reply's own settlement does (fix-inbox-truth-and-handover IH1).
   *
   * @remarks
   * Algorithm: the Meta-id look-up, her live contact (none → nothing stored), the lock-or-create,
   * the team reply check (`matchTeamReplyEcho`); an echo that cannot be told while a reply is
   * being sent is kept as the owner's at once, and that reply's settlement removes it when Meta's id
   * says it was the reply's (`removeEchoCopiesOfReply`) — an echo that moves our reply
   * to `sent` (from `sending`, or from a maybe-delivered `failed` its echo came after) makes that
   * reply's accepted-reply change here, in the same commit, exactly once (bug #42: a `failed` reply
   * made none, and one still `sending` has not been settled yet) — so a late echo stores no
   * `instagram_app` copy and the Instagram app never takes the conversation; then the insert, the
   * hand-over switch, the newest message; its kind and files are stored as the echo reader read
   * them, and the file copy is answered by the check her message's write and the copy job use
   * (`isCopyPending`: a file on Meta's link, not copied, not refused) — the intake enqueues it after
   * the commit (fix-lane-twelve-edge-cases AF1–AF2, #6). Failure
   * modes: a database error rolls the event back. Side effects: one message row and the
   * conversation row; for our reply's echo, the reply row, the conversation row and the day's
   * response count. Answers the file copy, or `null` (nothing stored, ours, or no file to copy).
   */
  async recordInstagramAppMessage(
    input: RecordInstagramAppConversationMessageInput,
  ): Promise<InboundConversationMessageFileCopy | null> {
    const messages = new InstagramConversationMessageRepository(input.databaseHandle);
    const existing = await messages.findIdByMetaMessageId({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      metaMessageId: input.metaMessageId,
    });
    if (existing !== null) return null;
    const conversations = new InstagramConversationRepository(input.databaseHandle);
    const contactId = await conversations.findLiveContactId({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactInstagramUserId: input.contactInstagramUserId,
    });
    if (contactId === null) return null;
    const isHandOverEnabled = await this.readIntakeHandOverSwitch(input);
    const replyWindow = {
      organizationId: input.organizationId,
      since: new Date(input.sentAt.getTime() - TEAM_REPLY_ECHO_GRACE_MILLISECONDS),
      kind: input.kind,
      text: input.text,
    };
    // An echo that proves a team reply arrived stops her automation, before the conversation lock.
    const stopRuns = () =>
      this.stopRunsForHandOver({
        databaseHandle: input.databaseHandle,
        organizationId: input.organizationId,
        contactId,
      });
    const isStopped =
      isHandOverEnabled && (await messages.hasTeamReplyToSettle({ ...replyWindow, contactId }));
    if (isStopped) await stopRuns();
    const conversation = await conversations.lockOrCreateForContact({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId,
      publicId: generatePublicId('instagramConversation'),
      firstMessageAt: input.sentAt,
      firstSenderType: 'instagram_app',
    });
    const echo = await messages.matchTeamReplyEcho({
      ...replyWindow,
      undecidedUntil: new Date(input.sentAt.getTime() + TEAM_REPLY_ECHO_GRACE_MILLISECONDS),
      conversationId: conversation.id,
      metaMessageId: input.metaMessageId,
    });
    if (echo.settled !== null) {
      // Its echo came before the reply's own settlement, or after a maybe-delivered failure
      // (fix-lane-twelve-edge-cases D14): Instagram took it, so the accepted reply's change is made
      // here, in the commit that moved it to `sent` (bug #42) — a settlement still to come finds it
      // settled and changes nothing, and a `failed` reply made no change.
      // The reply failed between the check above and the lock: stopped now. Her contact is locked by
      // the event already; a send in between that waits on this one is a deadlock the retry heals.
      if (isHandOverEnabled && !isStopped) await stopRuns();
      await this.applyAcceptedTeamReply({
        databaseHandle: input.databaseHandle,
        conversations,
        conversation,
        reply: {
          membershipId: echo.settled.sent_by_membership_id,
          text: echo.settled.text,
          sentAt: echo.settled.sent_at,
          isHandOverEnabled,
        },
      });
    }
    if (echo.isOurs) return null;
    const inserted = await messages.insert({
      public_id: generatePublicId('instagramConversationMessage'),
      organization_id: input.organizationId,
      instagram_conversation_id: conversation.id,
      channel_account_id: input.channelAccountId,
      contact_id: contactId,
      sender_type: 'instagram_app',
      // A photo sent from the app is a photo (fix-lane-twelve-edge-cases AF1–AF2, #6).
      kind: input.kind,
      text: input.text,
      attachments: echo.isUndecided
        ? input.attachments.map((file, index) =>
            index === 0 ? { ...file, is_undecided: true as const } : file,
          )
        : input.attachments,
      meta_message_id: input.metaMessageId,
      sent_at: input.sentAt,
    });
    if (inserted === null) return null;
    // The takeover (CV4, WC-4 — ROUTE row R11): the owner typed in the Instagram app, so every
    // automation DM to her waits; a member's hold stays theirs, and each new app message refreshes
    // the Instagram app's hold (the 24-hour idle release reads `taken_at`). With the account's
    // hand-over off nothing is taken (7-D4).
    // One that may still be a reply's own file changes nothing yet: the reply's end decides (IE3).
    await conversations.update({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      change: echo.isUndecided
        ? {}
        : instagramAppMessageChange({
            conversation,
            sentAt: input.sentAt,
            text: input.text,
            isHandOverEnabled,
          }),
    });
    // The copy job's own check (`isCopyPending`) — the one her message's write uses (AF2).
    const hasFileToCopy = inserted.attachments.some(isCopyPending);
    return hasFileToCopy ? { messagePublicId: inserted.public_id, sentAt: inserted.sent_at } : null;
  }

  /**
   * The account's hand-over switch read in the intake's unit (feat-launch-ui-api-gaps 7-D4):
   * `is_hand_over_enabled`, a missing settings row read as on (its column default).
   */
  private async readIntakeHandOverSwitch({
    databaseHandle,
    organizationId,
    channelAccountId,
  }: {
    databaseHandle: RecordInstagramAppConversationMessageInput['databaseHandle'];
    organizationId: number;
    channelAccountId: number;
  }): Promise<boolean> {
    const settings = await createWorkerInstagramAccountSettingsRepository(
      databaseHandle,
    ).findByChannelAccount({ organizationId, channelAccountId });
    return settings?.is_hand_over_enabled !== false;
  }

  /**
   * The sender's result save writing what it sent (CVC2, K1): an automation's or a broadcast's DM,
   * in the save's unit — once per Meta id.
   *
   * @remarks
   * Algorithm: the Meta-id look-up, the lock-or-create, the insert with the copies and what it sent
   * beyond the text (`sent_content`, A4 IX1 — dropped to `null` past the 16 KB check, so the save
   * never fails on it), the day counts, an automation's `messages_sent` (feat-launch-ui-api-gaps
   * 12-D3), the newest message. Failure modes: a database error rolls the result save back. Side
   * effects: one message row, the conversation row and the counts.
   */
  async recordSentMessage(input: RecordSentConversationMessageInput): Promise<void> {
    const messages = new InstagramConversationMessageRepository(input.databaseHandle);
    if (input.metaMessageId !== null) {
      const existing = await messages.findIdByMetaMessageId({
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
        metaMessageId: input.metaMessageId,
      });
      if (existing !== null) return;
    }
    const conversations = new InstagramConversationRepository(input.databaseHandle);
    const conversation = await conversations.lockOrCreateForContact({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      publicId: generatePublicId('instagramConversation'),
      firstMessageAt: input.sentAt,
      firstSenderType: input.senderType,
    });
    const inserted = await messages.insert({
      public_id: generatePublicId('instagramConversationMessage'),
      organization_id: input.organizationId,
      instagram_conversation_id: conversation.id,
      channel_account_id: input.channelAccountId,
      contact_id: input.contactId,
      sender_type: input.senderType,
      kind: input.kind,
      text: input.text,
      attachments:
        input.uploadPublicId === null
          ? []
          : [
              {
                type: input.kind,
                upload_id: input.uploadPublicId,
                meta_url: null,
                meta_url_expires_at: null,
              },
            ],
      // What we sent beyond the text (A4 IX1): written here only, from the composer's content.
      sent_content: boundedSentContent(input.sentContent),
      meta_message_id: input.metaMessageId,
      automation_id: input.automationId,
      automation_run_id: input.automationRunId,
      broadcast_id: input.broadcastId,
      instagram_outgoing_message_id: input.instagramOutgoingMessageId,
      sent_at: input.sentAt,
    });
    if (inserted === null) return;
    await this.dependencies.dayCounts?.({
      databaseHandle: input.databaseHandle,
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      automationId: input.automationId,
      broadcastId: input.broadcastId,
      automationRun:
        input.automationRunId === null ||
        input.automationRunStartedAt === null ||
        input.automationRunStartedAt === undefined
          ? null
          : { id: input.automationRunId, startedAt: input.automationRunStartedAt },
      counts: { dms_sent: 1 },
    });
    await this.countAutomationMessage(input);
    await conversations.update({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      change: newestMessageChange({
        conversation,
        sentAt: input.sentAt,
        senderType: input.senderType,
        text: input.text,
      }),
    });
  }

  /**
   * The automation's own all-time `messages_sent` +1 for a DM it sent (feat-launch-ui-api-gaps D11,
   * 12-D3), in the result save's unit — only the save that inserted the message calls it, so once per
   * Meta id. A broadcast's DM is the broadcast's, never counted to an automation (12-Q3).
   */
  private async countAutomationMessage(input: RecordSentConversationMessageInput): Promise<void> {
    if (
      input.senderType !== 'automation' ||
      input.automationId === null ||
      input.automationRunId === null
    ) {
      return;
    }
    await this.dependencies.automationMessageCountPort?.({
      databaseHandle: input.databaseHandle,
      organizationId: input.organizationId,
      automationId: input.automationId,
      automationRunId: input.automationRunId,
    });
  }

  /**
   * The intake's write of a change to a message the inbox holds, in its event transaction (WC-2,
   * CV9, K1 — ROUTE row R11): her edit replaces the text; her unsend erases the text and the files — and, for the
   * conversation's newest message, the list's line follows (fix-inbox-truth-and-handover IL1);
   * her read receipt marks our messages up to that one seen.
   *
   * @remarks
   * Algorithm: the message by Meta's id (none → nothing; a change to a message the inbox never held
   * — before the connect, I-D11 — is dropped); the conversation's lock (conversation, then message:
   * the order every writer keeps); then the change, and the conversation's `updated_at`
   * so route 157's poll sees it — with the preview of an edited or unsent newest message. Failure modes: a database error rolls the event back. Side effects:
   * the message row, the conversation row; an unsend answers our copies' upload ids for the caller
   * to remove after the commit. Never logs the text (K2).
   */
  async applyMessageChange(
    input: ApplyConversationMessageChangeInput,
  ): Promise<AppliedConversationMessageChange> {
    const none: AppliedConversationMessageChange = {
      isApplied: false,
      uploadPublicIdsToDelete: [],
    };
    const messages = new InstagramConversationMessageRepository(input.databaseHandle);
    const found = await messages.findIdByMetaMessageId({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      metaMessageId: input.change.metaMessageId,
    });
    if (found === null) return none;
    const row = await messages.findById({
      organizationId: input.organizationId,
      messageId: found.id,
      sentAt: found.sent_at,
    });
    if (row === null) return none;
    const key = { organizationId: input.organizationId, messageId: row.id, sentAt: row.sent_at };
    const conversations = new InstagramConversationRepository(input.databaseHandle);
    const conversationKey = {
      organizationId: input.organizationId,
      conversationId: row.instagram_conversation_id,
    };
    await conversations.lockById(conversationKey);
    /** The newest message's text once this change is applied; `undefined` when its text stays. */
    let changedText: string | null | undefined;
    let result: AppliedConversationMessageChange;
    if (input.change.type === 'edit') {
      const isApplied = await messages.applyEdit({
        ...key,
        text: input.change.text,
        editedAt: input.occurredAt,
      });
      changedText = input.change.text;
      result = { isApplied, uploadPublicIdsToDelete: [] };
    } else if (input.change.type === 'unsent') {
      changedText = null;
      const attachments = await messages.applyUnsent(key);
      result =
        attachments === null
          ? none
          : {
              isApplied: true,
              uploadPublicIdsToDelete: attachments
                .map((attachment) => attachment.upload_id)
                .filter((uploadId): uploadId is string => uploadId !== null),
            };
    } else {
      const marked = await messages.markSeenUpTo({
        organizationId: input.organizationId,
        conversationId: row.instagram_conversation_id,
        upToSentAt: row.sent_at,
        seenAt: input.occurredAt,
      });
      result = { isApplied: marked > 0, uploadPublicIdsToDelete: [] };
    }
    if (result.isApplied) {
      const isLineChanged =
        changedText !== undefined &&
        (await conversations.findNewestMessageId(conversationKey)) === row.id;
      await conversations.update({
        ...conversationKey,
        change: isLineChanged ? { last_message_preview: listPreview(changedText ?? null) } : {},
      });
    }
    return result;
  }

  /**
   * Removes our copies of an unsent message's files (WC-2 — R11) or of a lost copy race, after the
   * caller's commit; best-effort: a failure is logged and the 12-month retention removes what is left.
   *
   * @remarks
   * Algorithm: one unit through the caller's database slot tombstones the rows and answers their
   * keys; then, outside any unit, the objects are deleted — the database never waits on S3 (the
   * inbox pre-merge review). Failure modes: none thrown. Side effects: row tombstones, object
   * DELETEs.
   */
  async deleteCopiedFiles({
    scope,
    organizationId,
    uploadPublicIds,
    runInDatabaseSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    uploadPublicIds: readonly string[];
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<void> {
    const port = this.dependencies.inboundFilePort;
    if (port === undefined || uploadPublicIds.length === 0) return;
    try {
      const fileKeys = await runInDatabaseSlot(() =>
        withAppDatabaseContext({
          scope,
          callback: () =>
            port.tombstoneInboundMessageFiles({
              organizationId,
              organizationPublicId: scope.organizationPublicId,
              uploadPublicIds,
            }),
        }),
      );
      await port.deleteInboundMessageObjects(fileKeys);
    } catch (error) {
      logger.warn(
        {
          error,
          organizationPublicId: scope.organizationPublicId,
          fileCount: uploadPublicIds.length,
        },
        'app.instagram_conversation.copy_delete_failed',
      );
    }
  }

  /**
   * The copy job's work for one message (WC-6, I-D7 — ROUTE row R11): each of her files still on
   * Meta's link is downloaded and stored as an `instagram-inbound-media` upload, and the message
   * keeps our copy's upload id.
   *
   * @remarks
   * - **Algorithm:** a read unit (the message — gone or unsent → `skipped`); outside any unit, each
   *   file with a live Meta link and no copy is downloaded and stored through the upload port; a
   *   write unit merges the copies into the message's current files (an unsend in between keeps
   *   the message empty and the new copies are removed).
   * - **Failure modes:** an expired or refused link leaves that file on Meta's link (`partial`); a
   *   network or storage error propagates (the job retries; files already stored keep their ids
   *   only once the write unit runs — a retry stores them again, the duplicates are never linked).
   * - **Side effects:** downloads, object PUTs and upload rows; the message's `attachments`.
   * - **Notes:** never logs a link or the bytes (K2). Without the port → `skipped`.
   */
  async copyInboundFiles({
    scope,
    messagePublicId,
    sentAt,
    runInDatabaseSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    messagePublicId: string;
    sentAt: Date;
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<'copied' | 'partial' | 'skipped'> {
    const port = this.dependencies.inboundFilePort;
    if (port === undefined) return 'skipped';
    const read = await runInDatabaseSlot(() =>
      withAppDatabaseContext({
        scope,
        callback: async () => {
          const organization =
            await this.dependencies.organizationService.requireOrganizationByPublicId(
              scope.organizationPublicId,
            );
          const row = await new InstagramConversationMessageRepository().findByPublicId({
            organizationId: organization.id,
            publicId: messagePublicId,
            sentAt,
          });
          return { organizationId: organization.id, row };
        },
      }),
    );
    if (read.row === null || read.row.is_unsent) return 'skipped';
    const { copies, refused, isPartial } = await this.copyMessageFiles({
      scope,
      port,
      attachments: read.row.attachments,
      runInDatabaseSlot,
    });
    if (copies.size === 0 && refused.size === 0) return isPartial ? 'partial' : 'skipped';
    const isWritten = await runInDatabaseSlot(() =>
      this.writeCopiedFiles({
        scope,
        organizationId: read.organizationId,
        messagePublicId,
        sentAt,
        copies,
        refused,
      }),
    );
    if (!isWritten) {
      await this.deleteCopiedFiles({
        scope,
        organizationId: read.organizationId,
        uploadPublicIds: [...copies.values()],
        runInDatabaseSlot,
      });
      return 'skipped';
    }
    return isPartial ? 'partial' : 'copied';
  }

  /**
   * The copy job's downloads (WC-6): each file still on a live Meta link and not copied yet is
   * downloaded and stored; `isPartial` when one was expired or refused. Outside any database unit.
   */
  private async copyMessageFiles({
    scope,
    port,
    attachments,
    runInDatabaseSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    port: InstagramInboundFilePort;
    attachments: readonly InstagramConversationMessageAttachment[];
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<{ copies: Map<number, string>; refused: Set<number>; isPartial: boolean }> {
    const now = serverDate();
    const copies = new Map<number, string>();
    const refused = new Set<number>();
    let isPartial = false;
    for (const [index, attachment] of attachments.entries()) {
      if (!isCopyPending(attachment)) continue;
      const expiresAt =
        attachment.meta_url_expires_at === null ? null : new Date(attachment.meta_url_expires_at);
      if (expiresAt !== null && expiresAt <= now) {
        isPartial = true;
        continue;
      }
      const copy = await this.copyOneFile({
        scope,
        port,
        url: attachment.meta_url ?? '',
        runInDatabaseSlot,
      });
      if (copy.kind === 'stored') copies.set(index, copy.uploadPublicId);
      else {
        // Refused for good (host, size, type, content): recorded, so the upkeep never re-adds it.
        refused.add(index);
        isPartial = true;
      }
    }
    return { copies, refused, isPartial };
  }

  /**
   * The copy job's write (WC-6): the copies merged into the message's current files, in one unit;
   * `false` when the message is gone or was unsent meanwhile.
   */
  private async writeCopiedFiles({
    scope,
    organizationId,
    messagePublicId,
    sentAt,
    copies,
    refused,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    messagePublicId: string;
    sentAt: Date;
    copies: ReadonlyMap<number, string>;
    refused: ReadonlySet<number>;
  }): Promise<boolean> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const messages = new InstagramConversationMessageRepository();
        const current = await messages.findByPublicId({
          organizationId,
          publicId: messagePublicId,
          sentAt,
        });
        if (current === null || current.is_unsent) return false;
        const attachments: InstagramConversationMessageAttachment[] = current.attachments.map(
          (attachment, index) => ({
            ...attachment,
            upload_id: attachment.upload_id ?? copies.get(index) ?? null,
            ...(refused.has(index) && attachment.upload_id === null
              ? { copy_refused_at: serverDate().toISOString() }
              : {}),
          }),
        );
        return messages.setAttachments({
          organizationId,
          messageId: current.id,
          sentAt,
          attachments,
        });
      },
    });
  }

  /** One file's download and store; `null` when the link or the file is refused. */
  private async copyOneFile({
    scope,
    port,
    url,
    runInDatabaseSlot,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    port: InstagramInboundFilePort;
    url: string;
    runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  }): Promise<{ kind: 'stored'; uploadPublicId: string } | { kind: 'refused' }> {
    const download = this.dependencies.downloadInboundFile ?? downloadInstagramInboundFile;
    const file = await download({ url });
    if (file.kind === 'refused') {
      logger.info(
        { organizationPublicId: scope.organizationPublicId, reason: file.reason },
        'app.instagram_conversation.copy_refused',
      );
      return { kind: 'refused' };
    }
    const stored = await port.storeInboundMessageFile({
      scope,
      contentType: file.contentType,
      body: file.body,
      runInDatabaseSlot,
    });
    if (stored.kind === 'refused') {
      logger.info(
        { organizationPublicId: scope.organizationPublicId, reason: stored.reason },
        'app.instagram_conversation.copy_refused',
      );
      return { kind: 'refused' };
    }
    return { kind: 'stored', uploadPublicId: stored.uploadPublicId };
  }

  /**
   * The rows with their sending members' names — one resolver call for the page (`auth.users` is
   * FORCE RLS: a join under the organization context would show only the caller's own name).
   */
  private async nameSenders<TRow extends InstagramConversationMessageViewRow>(
    rows: readonly TRow[],
  ): Promise<
    Array<TRow & { sent_by_first_name: string | null; sent_by_last_name: string | null }>
  > {
    const userIds = rows
      .map((row) => row.sent_by_user_id)
      .filter((userId): userId is number => userId !== null);
    const names =
      await this.dependencies.organizationService.resolveUserNamesByInternalIds(userIds);
    return rows.map((row) => {
      const name = row.sent_by_user_id === null ? undefined : names.get(row.sent_by_user_id);
      return {
        ...row,
        sent_by_first_name: name?.first_name ?? null,
        sent_by_last_name: name?.last_name ?? null,
      };
    });
  }

  /** The names the rows' taps show (A4 IX5), inside the caller's unit — none read when no tap names one. */
  private readTapNames({
    organizationId,
    rows,
  }: {
    organizationId: number;
    rows: readonly { tap_payload: string | null }[];
  }): Promise<InstagramConversationMessageTapNames> {
    const { automationPublicIds, broadcastPublicIds } = tapPublicIdsOf(rows);
    return new InstagramConversationMessageRepository().findTapNames({
      organizationId,
      automationPublicIds,
      broadcastPublicIds,
    });
  }

  /**
   * Her newest reaction to each of the rows by its Meta id (fix-lane-twelve-edge-cases RE1–RE2,
   * D15–D16), inside the caller's unit: the rows that can carry one — not a reaction, not unsent,
   * with Meta's id — read from the oldest of them less `INSTAGRAM_ECHO_HOLD_MINUTES` on (an
   * automation's or a broadcast's copy is stored at its settle time, which a late send proof puts
   * up to that long after Meta delivered it, so her reaction can be older than its target's
   * `sent_at` — R2 review, D31); none read when no row can.
   */
  private readContactReactions({
    organizationId,
    conversationId,
    rows,
  }: {
    organizationId: number;
    conversationId: number;
    rows: readonly InstagramConversationMessageViewRow[];
  }): Promise<ReadonlyMap<string, string>> {
    const targets = rows.flatMap((row) =>
      row.kind === 'reaction' || row.is_unsent || row.meta_message_id === null
        ? []
        : [{ metaMessageId: row.meta_message_id, sentAt: row.sent_at }],
    );
    if (targets.length === 0) return Promise.resolve(new Map());
    const since = new Date(
      Math.min(...targets.map((target) => target.sentAt.getTime())) -
        INSTAGRAM_ECHO_HOLD_MINUTES * MILLISECONDS_PER_MINUTE,
    );
    return new InstagramConversationMessageRepository().findContactReactions({
      organizationId,
      conversationId,
      targetMetaMessageIds: targets.map((target) => target.metaMessageId),
      since,
    });
  }

  /** Route 164's links to our copies, by upload id, inside the caller's unit (R11). */
  private async readCopyLinks({
    organizationId,
    organizationPublicId,
    rows,
  }: {
    organizationId: number;
    organizationPublicId: string;
    rows: readonly { attachments: InstagramConversationMessageAttachment[]; is_unsent: boolean }[];
  }): Promise<Map<string, string>> {
    const port = this.dependencies.inboundFilePort;
    const uploadPublicIds = rows.flatMap((row) =>
      row.is_unsent
        ? []
        : row.attachments
            .map((attachment) => attachment.upload_id)
            .filter((uploadId): uploadId is string => uploadId !== null),
    );
    if (port === undefined || uploadPublicIds.length === 0) return new Map();
    return port.createInboundMessageFileReadUrls({
      organizationId,
      organizationPublicId,
      uploadPublicIds,
    });
  }

  /** The account's send access after the guards: stops (`409`), not sendable (`409`), usage (`429`). */
  private async readGuardedAccess({
    scope,
    conversation,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
  }): Promise<InstagramSendAccess> {
    // The account's access and its stop are independent reads: read side by side, checked in order.
    const [access, stop] = await Promise.all([
      this.dependencies.sendAccessService.readSendAccess({
        scope,
        channelAccountPublicId: conversation.channel_account_public_id,
      }),
      this.dependencies.laneService.readActiveStop({
        scope,
        organizationId: conversation.organization_id,
        channelAccountId: conversation.channel_account_id,
      }),
    ]);
    if (stop !== null && TEAM_REPLY_STOP_REASONS.has(stop.reason)) {
      throw sendingStoppedError(stop.reason);
    }
    if (!access.isSendable || access.encryptedAccessToken === null) {
      throw sendingStoppedError('login_expired');
    }
    const pace = await this.dependencies.sendAccessService.readSendPace({ scope, access });
    if (pace.pace === 'wait') throw metaUsageWaitError(pace.waitUntil);
    return access;
  }

  /** The file's Meta id and kind for a reply (`400` for an unusable upload, unless told otherwise). */
  private async resolveFile({
    scope,
    access,
    uploadPublicId,
    unusableError,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    uploadPublicId: string;
    /** The error for a file no longer usable; default the reply's `400` on `upload_id`. */
    unusableError?: (() => Error) | undefined;
  }): Promise<{ attachmentId: string; kind: TeamReplyFileKind }> {
    const unusable =
      unusableError ??
      (() =>
        fieldValidationError({
          field: 'upload_id',
          messageKey: 'errors:validation.instagramConversationUpload',
        }));
    const usable = await this.dependencies.filePort.findUsableMessageFile({
      scope,
      uploadPublicId,
    });
    const kind =
      usable === null ? undefined : INSTAGRAM_ATTACHMENT_TYPE_OF_CONTENT_TYPE[usable.content_type];
    if (kind === undefined) throw unusable();
    const outcome = await this.dependencies.attachmentService.findOrUploadAttachment({
      scope,
      access,
      uploadPublicId,
      requestId: INBOX_REQUEST_ID,
    });
    if (outcome.status === 'ready') return { attachmentId: outcome.attachmentId, kind };
    if (outcome.status === 'unusable') throw unusable();
    if (outcome.status === 'not_sendable') throw sendingStoppedError('login_expired');
    if (outcome.status === 'usage_wait') throw metaUsageWaitError(outcome.waitUntil);
    throw (
      (await this.readFailure({ scope, access, error: outcome.error })).error ??
      instagramUnavailableError(undefined)
    );
  }

  /** A reply's Meta sends: the file first, then the text, each one message (Meta takes one or the other). */
  private async sendReplyToMeta({
    access,
    recipientInstagramUserId,
    text,
    file,
    replyToMetaMessageId,
    recordUsage,
  }: {
    access: InstagramSendAccess;
    recipientInstagramUserId: string;
    text: string | null;
    file: { attachmentId: string; kind: TeamReplyFileKind } | null;
    replyToMetaMessageId: string | null;
    recordUsage: ReturnType<InstagramSendAccessService['buildUsageRecorder']>;
  }): Promise<SentTeamReplyParts & { metaMessageId: string | null }> {
    const send = (message: InstagramOutgoingMessage) =>
      this.metaClient.sendMessage({
        encryptedAccessToken: access.encryptedAccessToken ?? '',
        instagramUserId: access.instagramUserId,
        recipient: { id: recipientInstagramUserId },
        message,
        requestId: INBOX_REQUEST_ID,
        recordUsage,
      });
    const replyTo =
      replyToMetaMessageId === null ? {} : { reply_to: { mid: replyToMetaMessageId } };
    let lastId: string | null = null;
    let fileMetaMessageId: string | null = null;
    if (file !== null) {
      const sent = await send({
        attachment: { type: file.kind, payload: { attachment_id: file.attachmentId } },
        ...replyTo,
      });
      fileMetaMessageId = sent.messageId;
      lastId = sent.messageId;
    }
    if (text !== null && text.length > 0) {
      try {
        const sent = await send({ text, ...(file === null ? replyTo : {}) });
        lastId = sent.messageId ?? lastId;
      } catch (error) {
        // The file already reached her: the reply is delivered in part, never a failure to retry.
        if (file === null) throw error;
        return { metaMessageId: lastId, fileMetaMessageId, textFailure: error };
      }
    }
    return { metaMessageId: lastId, fileMetaMessageId, textFailure: null };
  }

  /**
   * The reply's parts read from the body: Meta's id of the message it answers (`reply_to_message_id`,
   * one of this conversation's with Meta's id, else `400`); its text — the typed one, or with
   * `saved_reply_id` the saved reply's when none is typed, `{first_name}` and `{username}` filled from
   * her (routes-final § 3 SR4, SR6); and the saved reply's internal id, whose use the commit counts.
   * A filled text that shows nothing (`isBlankText`) is the empty reply's `400` on `text`, "write a
   * message first" (bug #40) — never the byte message, which the fill's own limit already keeps.
   */
  private async resolveReplyParts({
    organizationId,
    conversation,
    input,
  }: {
    organizationId: number;
    conversation: InstagramConversationViewRow;
    input: InstagramTeamReplyInput;
  }): Promise<{
    replyToMetaMessageId: string | null;
    text: string | null;
    savedReplyId: number | null;
  }> {
    let replyToMetaMessageId: string | null = null;
    if (input.replyToMessagePublicId !== undefined) {
      const repliedTo = await new InstagramConversationMessageRepository().findViewByPublicId({
        organizationId,
        conversationId: conversation.id,
        messagePublicId: input.replyToMessagePublicId,
      });
      if (!repliedTo?.meta_message_id) {
        throw fieldValidationError({
          field: 'reply_to_message_id',
          messageKey: 'errors:validation.instagramConversationReplyTo',
        });
      }
      replyToMetaMessageId = repliedTo.meta_message_id;
    }
    if (input.savedReplyPublicId === undefined) {
      return { replyToMetaMessageId, text: input.text ?? null, savedReplyId: null };
    }
    const savedReply = await new SavedReplyRepository().findByPublicId({
      organizationId,
      savedReplyPublicId: input.savedReplyPublicId,
    });
    if (savedReply === null) throw savedReplyNotFoundError();
    const text = fillSavedReplyPlaceholders({
      text: input.text ?? savedReply.text,
      fullName: conversation.contact_full_name,
      username: conversation.contact_username,
      maxBytes: AUTOMATION_MESSAGE_TEXT_MAX_BYTES,
    });
    if (isBlankText(text)) {
      throw fieldValidationError({
        field: 'text',
        messageKey: 'errors:validation.instagramConversationReplyTextBlank',
      });
    }
    return { replyToMetaMessageId, text, savedReplyId: savedReply.id };
  }

  /**
   * Her message right after an automation's DM is that automation's `replied` (feat-automation-health
   * AO2), in the intake's commit — nothing when the conversation's last message was not an
   * automation's.
   */
  private async countAutomationReply({
    input,
    conversation,
    messages,
  }: {
    input: RecordInboundConversationMessageInput;
    conversation: { id: number; last_message_sender_type: string; last_message_at: Date };
    messages: InstagramConversationMessageRepository;
  }): Promise<void> {
    if (this.dependencies.dayCounts === undefined) return;
    if (conversation.last_message_sender_type !== 'automation') return;
    const automationId = await messages.findNewestAutomationId({
      organizationId: input.organizationId,
      conversationId: conversation.id,
      lastMessageAt: conversation.last_message_at,
    });
    if (automationId === null) return;
    await this.dependencies.dayCounts({
      databaseHandle: input.databaseHandle,
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactId: input.contactId,
      automationId,
      counts: {},
      outcomes: [{ outcome: 'replied', reason: '' }],
    });
  }

  /**
   * A team reply answering her (she wrote last, and the reply is the conversation's newest message)
   * is one response on the account's day, timed from her newest message (feat-instagram-insights AN1,
   * WC-4) — in the commit that settled it `sent` (bug #42). A reply settled after a newer message of
   * hers answers nothing: that message still waits on the team.
   */
  private async countTeamResponse({
    databaseHandle,
    conversation,
    sentAt,
    answeredAt,
  }: {
    databaseHandle: AnalyticsDayCountAdd['databaseHandle'];
    conversation: InstagramConversationRow;
    sentAt: Date;
    /** When she wrote the message the reply answers ({@link readReplyPlace}). */
    answeredAt: Date;
  }): Promise<void> {
    const waitedMilliseconds = sentAt.getTime() - answeredAt.getTime();
    await this.dependencies.dayCounts?.({
      databaseHandle,
      organizationId: conversation.organization_id,
      channelAccountId: conversation.channel_account_id,
      contactId: conversation.contact_id,
      counts: {
        responses: 1,
        response_seconds_total: Math.max(
          0,
          Math.floor(waitedMilliseconds / MILLISECONDS_PER_SECOND),
        ),
      },
    });
  }

  /** Counts a saved reply's use in the reply's commit (SR4) — nothing when the reply used none. */
  private async recordSavedReplyUse({
    organizationId,
    savedReplyId,
    usedAt,
  }: {
    organizationId: number;
    savedReplyId: number | null;
    usedAt: Date;
  }): Promise<void> {
    if (savedReplyId === null) return;
    await new SavedReplyRepository().recordUse({ organizationId, savedReplyId, usedAt });
  }

  /** A sender action through the account guards (163, 162). */
  private async sendSenderActionGuarded({
    scope,
    conversation,
    action,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
    action: InstagramSenderAction;
  }): Promise<void> {
    const access = await this.readGuardedAccess({ scope, conversation });
    const outcome = await this.callMeta({
      scope,
      access,
      call: async (recordUsage) => {
        await this.metaClient.sendSenderAction({
          encryptedAccessToken: access.encryptedAccessToken ?? '',
          instagramUserId: access.instagramUserId,
          recipientInstagramUserId: conversation.contact_instagram_user_id ?? '',
          action,
          requestId: INBOX_REQUEST_ID,
          recordUsage,
        });
        return null;
      },
    });
    if (outcome.kind === 'failed') throw outcome.error ?? instagramUnavailableError(undefined);
  }

  /** One Meta call and its reading: `sent` with Meta's id, or `failed` with its group and error. */
  private async callMeta({
    scope,
    access,
    call,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    call: (
      recordUsage: ReturnType<InstagramSendAccessService['buildUsageRecorder']>,
    ) => Promise<string | null>;
  }): Promise<MetaCallOutcome> {
    try {
      const metaMessageId = await call(
        this.dependencies.sendAccessService.buildUsageRecorder({ scope, access }),
      );
      return { kind: 'sent', metaMessageId };
    } catch (error) {
      const failure = await this.readFailure({ scope, access, error });
      return { kind: 'failed', group: failure.group, error: failure.error };
    }
  }

  /**
   * A failed Meta call read once (SN5's groups): a `190` breaks the connection, `account_not_shared`
   * the account (both `409`); Meta down or busy is `503`; anything else is the reply's own failure
   * (no error — the route answers the `failed` reply).
   */
  private async readFailure({
    scope,
    access,
    error,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
    error: unknown;
  }): Promise<{ group: string; error: Error | null }> {
    const reading = classifyInstagramSendError({ error, channel: 'direct' });
    if (reading.group === 'login_expired') {
      await this.markBrokenBestEffort(() =>
        this.dependencies.breakPort.markConnectionBroken({
          scope,
          channelConnection: access.channelConnection,
          lastCheckError: describeMetaGraphError(error),
          requestId: INBOX_REQUEST_ID,
        }),
      );
      return { group: reading.group, error: sendingStoppedError('login_expired') };
    }
    if (reading.group === 'account_not_shared') {
      await this.markBrokenBestEffort(() =>
        this.dependencies.breakPort.markAccountBroken({
          scope,
          ...access.channelAccount,
          requestId: INBOX_REQUEST_ID,
          stopReason: 'account_not_shared',
        }),
      );
      return { group: reading.group, error: sendingStoppedError('account_not_shared') };
    }
    if (reading.group === 'access_off') {
      return { group: reading.group, error: sendingStoppedError('access_off') };
    }
    if (reading.group === 'conversation_owned_elsewhere') {
      await this.recordRoutingOwnedElsewhere({ scope, access });
      return { group: reading.group, error: null };
    }
    if (UNAVAILABLE_GROUPS.has(reading.group)) {
      const retryAfterSeconds =
        reading.retryAfterMilliseconds === null
          ? undefined
          : Math.max(1, Math.ceil(reading.retryAfterMilliseconds / 1000));
      return { group: reading.group, error: instagramUnavailableError(retryAfterSeconds) };
    }
    return { group: reading.group, error: null };
  }

  /**
   * Marks the connection or the account broken after Meta's `190` / `account_not_shared`: best
   * effort — a failure is logged and the reply's answer stays as it was. Once a file of the reply
   * reached Meta, that answer is a `200` the idempotency key replays; a `500` here would free the key
   * and let a resend send the file twice. The next send or check marks it again.
   */
  private async markBrokenBestEffort(mark: () => Promise<unknown>): Promise<void> {
    try {
      await mark();
    } catch (error) {
      logger.warn(
        { error, requestId: INBOX_REQUEST_ID },
        'app.instagram_conversation.team_reply.mark_broken_failed',
      );
    }
  }

  /**
   * The account's routing fact after Meta refused a team reply with 100 / 2534037 (fix-loose-ends
   * R2): best effort — a failure is logged and the reply's answer stays as it was.
   */
  private async recordRoutingOwnedElsewhere({
    scope,
    access,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    access: InstagramSendAccess;
  }): Promise<void> {
    const routingPort = this.dependencies.routingPort;
    if (routingPort === undefined) return;
    try {
      await routingPort.recordRoutingOwnedElsewhere({
        scope,
        channelAccount: access.channelAccount,
        at: serverDate(),
      });
    } catch (error) {
      logger.warn(
        { error, requestId: INBOX_REQUEST_ID },
        'app.instagram_conversation.team_reply.routing_fact_failed',
      );
    }
  }

  /** `409 instagram_conversation_window_closed` unless her 24-hour window is open. */
  private assertWindowOpen(conversation: InstagramConversationViewRow): void {
    if (!isWindowOpen(conversation)) {
      throw windowClosedError(windowEndOf(conversation));
    }
  }

  /** The organization's internal id after the team check (a read's `404`, a write's `422`). */
  private async requireTeamOrganizationId({
    scope,
    isWrite,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    isWrite: boolean;
  }): Promise<number> {
    const organization = await this.dependencies.organizationService.requireOrganizationByPublicId(
      scope.organizationPublicId,
    );
    if (isWrite) assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
    else assertTeamOrganizationForRead({ organization });
    return organization.id;
  }

  /** The conversation's view row, or `404 instagram_conversation_not_found`. */
  private async readConversation({
    organizationId,
    conversationPublicId,
  }: {
    organizationId: number;
    conversationPublicId: string;
  }): Promise<InstagramConversationViewRow> {
    const row = await new InstagramConversationRepository().findViewByPublicId({
      organizationId,
      conversationPublicId,
    });
    if (row === null) throw conversationNotFoundError();
    return row;
  }

  /** The caller's active membership here, or `null` (an API key, or no membership). */
  private findCallerMembershipId({
    organizationId,
    caller,
  }: {
    organizationId: number;
    caller: InstagramConversationCaller;
  }): Promise<number | null> {
    if (caller.userPublicId === null) return Promise.resolve(null);
    return new InstagramConversationRepository().findActiveMembershipIdOfUser({
      organizationId,
      userPublicId: caller.userPublicId,
    });
  }
}

/** Whether her 24-hour window is open now (I-D12, 23 h 45 m). */
function isWindowOpen(conversation: InstagramConversationViewRow): boolean {
  return isInstagramChatWindowOpen({
    lastDirectMessageReceivedAt: conversation.last_direct_message_received_at,
    adConversationStartedAt: conversation.ad_conversation_started_at,
    now: serverDate(),
  });
}

/**
 * Whether a message sent at `sentAt` is the conversation's newest — at or after its newest message
 * (the same instant counts as newest). The one rule for the newest-message columns and for the state
 * an inbound message moves.
 */
function isNewestMessage({
  conversation,
  sentAt,
}: {
  conversation: Pick<InstagramConversationRow, 'last_message_at'>;
  sentAt: Date;
}): boolean {
  return sentAt >= conversation.last_message_at;
}

/** The newest-message columns when `sentAt` is at or after the conversation's newest message. */
function newestMessageChange({
  conversation,
  sentAt,
  senderType,
  text,
}: {
  conversation: InstagramConversationRow;
  sentAt: Date;
  senderType: string;
  text: string | null;
}): InstagramConversationChange {
  if (!isNewestMessage({ conversation, sentAt })) return {};
  return {
    last_message_at: sentAt,
    last_message_sender_type: senderType,
    last_message_preview: listPreview(text),
  };
}

/**
 * Shows a file of the owner's that was kept while a file reply was being sent, once that reply's end
 * is known (fix-inbox-truth-and-handover IE3): what the Instagram app's message does when it is the
 * owner's beyond doubt — the list line when it is the newest, and the Instagram app's take with
 * hand-over on and no member holding the chat.
 *
 * @remarks
 * - **Algorithm:** the newest file kept undecided since the echo grace before the reply, its mark
 *   taken off; none → nothing. No take on a chat closed, or answered by a team reply, since. Run behind the conversation lock, after the reply was settled, removed or given
 *   up (the settlement, and the upkeep's `worker_lost`).
 * - **Failure modes:** a database error rolls the caller's unit back.
 * - **Side effects:** the conversation row.
 * - **Notes:** a file still unclear when its reply's process died after the caption's echo settled it
 *   is not found by the upkeep: the photo is in the thread, the line follows with the next message.
 */
export async function showKeptOwnerFile({
  databaseHandle,
  organizationId,
  conversationId,
  replySentAt,
  isHandOverEnabled,
}: {
  databaseHandle: TeamReplyUnitHandle;
  organizationId: number;
  conversationId: number;
  /** The reply's `sent_at`: only a file that could have been taken for it counts. */
  replySentAt: Date;
  /** The account's `is_hand_over_enabled` (no settings row → `true`). */
  isHandOverEnabled: boolean;
}): Promise<void> {
  const key = { organizationId, conversationId };
  const conversations = new InstagramConversationRepository(databaseHandle);
  const conversation = await conversations.lockById(key);
  if (conversation === null) return;
  const messages = new InstagramConversationMessageRepository(databaseHandle);
  const kept = await messages.decideKeptFiles({
    ...key,
    since: new Date(replySentAt.getTime() - TEAM_REPLY_ECHO_GRACE_MILLISECONDS),
  });
  if (kept === null) return;
  // The team went on without it: a chat closed or answered since is never taken back.
  const newestReply = await messages.findNewest({ ...key, senderType: 'team_member' });
  const isTakeOver =
    isHandOverEnabled &&
    conversation.state !== 'closed' &&
    !(newestReply !== null && newestReply.sent_at > kept.sent_at);
  await conversations.update({
    ...key,
    change: instagramAppMessageChange({
      conversation,
      sentAt: kept.sent_at,
      text: kept.text,
      isHandOverEnabled: isTakeOver,
    }),
  });
}

/**
 * What the owner's message from the Instagram app changes on its conversation (CV4): the list line
 * when it is the newest, and — with hand-over on and no member holding it — the Instagram app's
 * take. Pure; the caller writes it.
 */
function instagramAppMessageChange({
  conversation,
  sentAt,
  text,
  isHandOverEnabled,
}: {
  conversation: InstagramConversationRow;
  sentAt: Date;
  text: string | null;
  isHandOverEnabled: boolean;
}): InstagramConversationChange {
  return {
    ...(!isHandOverEnabled || conversation.taken_by === 'team_member'
      ? {}
      : { taken_by: 'instagram_app', taken_by_membership_id: null, taken_at: sentAt }),
    ...newestMessageChange({ conversation, sentAt, senderType: 'instagram_app', text }),
  };
}

/** The list line's preview of a newest message's text (2.A.3), cut to its column. */
function listPreview(text: string | null): string | null {
  return conversationMessagePreview({
    text,
    maxCharacters: INSTAGRAM_CONVERSATION_PREVIEW_MAX_CHARACTERS,
  });
}

/**
 * Whether a team reply takes its conversation (the hand-over — feat-launch-ui-api-gaps D9, 7-D2):
 * the account's switch on, nobody holding it, and the reply has a member. Read by
 * {@link teamReplyChange} and by the settlement, which re-reads the member only when this holds.
 */
function isHandOverTake({
  conversation,
  membershipId,
  isHandOverEnabled,
}: {
  conversation: InstagramConversationRow;
  membershipId: number | null;
  isHandOverEnabled: boolean;
}): boolean {
  return isHandOverEnabled && conversation.taken_by === null && membershipId !== null;
}

/**
 * What a failed retry of a team reply saves on its row (A4 IX3, fix-lane-twelve-edge-cases D26–D27):
 * so the late echo of a send that may have reached her still finds the reply within its two minutes
 * (`matchTeamReplyEcho`) and confirms it, instead of storing an Instagram app copy and handing the
 * conversation over (bug #1).
 *
 * @remarks
 * Algorithm: a `sent` retry saves as it is, at the retry time. A `failed` retry that may have
 * reached her (`INSTAGRAM_SEND_MAYBE_DELIVERED_GROUPS`) keeps the retry time — its echo carries
 * that time — and its reason. One that reached nothing puts the first try's `sent_at` back (A4
 * IX3); when that first try may have reached her (`INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_REASONS`)
 * the first try's reason stays too — a retry's failure proves nothing about the first send — so
 * the Retry button still asks `confirm_resend` and that send's late echo still confirms the reply.
 * Failure modes: none (pure). Side effects: none — the caller saves it with `finishTeamReply`.
 */
function retrySave({
  settlement,
  previous,
}: {
  settlement: TeamReplySettlement;
  /** The failed reply as the retry read it — its first try's `sent_at` and reason. */
  previous: { sent_at: Date; failure_reason: string | null };
}): { settlement: TeamReplySettlement; restoreSentAt: Date | undefined } {
  if (settlement.sendStatus === 'sent') return { settlement, restoreSentAt: undefined };
  if (
    settlement.failureReason !== null &&
    INSTAGRAM_SEND_MAYBE_DELIVERED_GROUPS.has(settlement.failureReason)
  ) {
    return { settlement, restoreSentAt: undefined };
  }
  const isFirstTryMaybeDelivered =
    previous.failure_reason !== null &&
    INSTAGRAM_TEAM_REPLY_MAYBE_DELIVERED_REASONS.has(previous.failure_reason);
  return {
    settlement: isFirstTryMaybeDelivered
      ? { ...settlement, failureReason: previous.failure_reason }
      : settlement,
    restoreSentAt: previous.sent_at,
  };
}

/**
 * A team reply's change of its conversation once Instagram accepted it (CV5, CV6, bug #42): waiting
 * on her, the times, and — with the account's hand-over on (feat-launch-ui-api-gaps D9, 7-D2, 7-D3) —
 * taken by the replier when nobody holds it; with it off nothing is taken (a hold already there
 * stays).
 *
 * @remarks
 * Algorithm: the newest-message fields; `waiting_on_contact` (and the snooze cleared) only while
 * the reply is the conversation's newest message — a reply settled after a newer message of hers
 * leaves her `waiting_on_us`, the inbound rule's mirror (fix-late-inbound-reopen); the response
 * times, each only when the reply is not older than the stored one — a reply a late echo confirms
 * after a newer reply never moves them back (fix-lane-twelve-edge-cases D29); the take when on,
 * free and the reply has a member (`null` once the member's user was purged). Failure modes: none (pure). Side effects: none — the caller writes the change, in the
 * commit that settles the reply `sent`.
 */
export function teamReplyChange({
  conversation,
  membershipId,
  text,
  sentAt,
  isHandOverEnabled,
  isLastWord = isNewestMessage({ conversation, sentAt }),
}: {
  conversation: InstagramConversationRow;
  /**
   * The reply's member, or `null` once the member's user was purged, or `null` when its membership
   * ended before the reply settled (no take then).
   */
  membershipId: number | null;
  text: string | null;
  sentAt: Date;
  /** The account's `is_hand_over_enabled` (no settings row → `true`). */
  isHandOverEnabled: boolean;
  /** Nothing of hers came after the reply; absent → the reply is the newest message. */
  isLastWord?: boolean | undefined;
}): InstagramConversationChange {
  const isNobodyHolding = isHandOverTake({ conversation, membershipId, isHandOverEnabled });
  // A reply confirmed late (its echo, after a newer reply was sent) never moves these back.
  const isNotOlderThan = (stored: Date | null) =>
    stored === null || sentAt.getTime() >= stored.getTime();
  return {
    ...newestMessageChange({ conversation, sentAt, senderType: 'team_member', text }),
    ...(isLastWord ? { state: 'waiting_on_contact', snoozed_until: null } : {}),
    ...(isNotOlderThan(conversation.last_team_message_at) ? { last_team_message_at: sentAt } : {}),
    ...(isNotOlderThan(conversation.last_response_at) ? { last_response_at: sentAt } : {}),
    ...(conversation.first_response_at === null ? { first_response_at: sentAt } : {}),
    ...(isNobodyHolding
      ? { taken_by: 'team_member', taken_by_membership_id: membershipId, taken_at: sentAt }
      : {}),
  };
}
