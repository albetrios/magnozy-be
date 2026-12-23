import { randomBytes } from 'node:crypto';
import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import { env } from '@/shared/config/env.config.js';
import {
  type AnalyticsDayCountPort,
  type ChannelActivityCursor,
  type ChannelFailedMessagesRetry,
  type ChannelSendingPort,
  type ChannelSendingPorts,
  emptyFailedMessagesSummary,
} from '@/domains/app/app.channel-ports.js';
import {
  type FailedMessagesRetryOutput,
  type FailedMessagesSummaryOutput,
  serializeFailedMessagesRetry,
  serializeFailedMessagesSummary,
} from '@/domains/app/app.failed-messages.serializer.js';
import { finishKeysetPage } from '@/shared/utils/http/list-query.util.js';
import { parseListCursor } from '@/shared/utils/http/pagination.util.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { WorkerDatabaseHandle } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import {
  ConflictError,
  NotFoundError,
  ServiceUnavailableError,
  UnprocessableEntityError,
} from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import { noteContactDetailsLeft } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import {
  ChannelAccountRepository,
  createWorkerChannelAccountRepository,
} from '@/domains/app/sub-domains/channel-account/channel-account.repository.js';
import { CHANNEL_ACCOUNT_STATUS } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import { assertRecordNotChangedSince } from '@/shared/utils/validation/record-fields.util.js';
import { dropLeadingAt } from '@/shared/utils/validation/validation.util.js';
import {
  CONTACT_BULK_ACTION_MATCH_MAX_COUNT,
  CONTACT_BULK_ACTION_PIECE_SIZE,
  CONTACT_BULK_DELETE_GRACE_SECONDS,
  CONTACT_BULK_DELETE_PIECE_SIZE,
  CONTACT_DEFAULT_SORT,
  CONTACT_FULL_NAME_MAX_LENGTH,
  CONTACT_INTERACTION_KIND,
  CONTACT_TAGS_MAX_COUNT,
  CONTACT_USERNAME_MAX_LENGTH,
  type ContactPauseReason,
  type ContactSortField,
} from './contact.constants.js';
import {
  type ContactBulkFilterSql,
  type ContactBulkPieceSelection,
  type ContactFilterWhere,
  type ContactProfileValues,
  type ContactRepository,
  type ContactRow,
  type ContactTagCountDelta,
  createWorkerContactRepository,
} from './contact.repository.js';
import {
  serializeContact,
  serializeContactBulkDeletionRestored,
  serializeContactDetail,
  serializeContactTagCount,
} from './contact.serializer.js';
import type { AutomationOutcomesOutput } from '@/domains/app/sub-domains/automation-outcome/automation-outcome.serializer.js';
import type { AutomationContactTraceOutput } from '@/domains/app/sub-domains/automation-outcome/automation-trace.types.js';
import type {
  ContactActivityItemOutput,
  ContactActivityPageOutput,
  ContactAutomationFilterResolver,
  ContactAutomationOutcomeReader,
  ContactAutomationTraceReader,
  ContactAudienceFilterPort,
  ContactBulkActionInput,
  ContactBulkActionJobInput,
  ContactBulkActionOutput,
  ContactBulkActionPieceInput,
  ContactBulkActionPieceResult,
  ContactBulkActionQueue,
  ContactBulkDeletionRestoreResult,
  ContactCallerMembershipResolver,
  ContactCollectedValueResult,
  ContactDeleteInput,
  ContactDetailOutput,
  ContactEngagementCounts,
  ContactExportPage,
  ContactFilter,
  ContactFilterSql,
  ContactErasureStep,
  ContactInteractionResult,
  ContactListQuery,
  ContactMessagesSentCounter,
  ContactPageOutput,
  ContactPauseStep,
  ContactProfileInput,
  ContactPropertyValueOutput,
  ContactPropertyValuesPort,
  ContactConversationSummaryReader,
  ContactLinkClickCounter,
  ContactRunEventReader,
  ContactSelection,
  ContactSendState,
  ContactTagChangeEvent,
  ContactTagCountOutput,
  ContactTagEventRecorder,
  ContactUpdateInput,
  ContactWorkerKey,
  ContactWorkerTarget,
  InboundContactEventResult,
  RecordContactInteractionInput,
  RecordInboundContactEventInput,
} from './contact.types.js';
import type { ContactFilterBody } from './contact.dto.js';
import {
  contactTagKey,
  mergeContactTags,
  normalizeContactEmail,
  normalizeContactPhone,
  readContactFilter,
  readStoredContactFilter,
  spellContactTags,
} from './contact.validator.js';
import { isContactTagLookAlike } from './contact-tag-spelling.util.js';
import {
  type ContactBulkActionLockedRow,
  ContactBulkActionRepository,
} from './contact-bulk-action/contact-bulk-action.repository.js';
import type {
  ContactTagJobPort,
  ContactTagPreparedJob,
  ContactTagService,
} from './contact-tag/contact-tag.service.js';
import {
  type SerializedContactTagListEntry,
  serializeContactTagListEntry,
} from './contact-tag/contact-tag.serializer.js';
import { INSTAGRAM_ID_REGEX } from '@/shared/constants/instagram.constants.js';
import { serverDate } from '@/shared/utils/infrastructure/server-clock.util.js';

/**
 * The normalized kinds that are a message in her chat — the first one sets `first_message_at`
 * (3.A.10, WH27); comments, taps and reactions never do.
 */
const INBOUND_CHAT_MESSAGE_KINDS: ReadonlySet<RecordInboundContactEventInput['kind']> = new Set([
  'message',
  'story_reply',
  'story_mention',
  'shared_post',
  'referral',
  'starter_question',
]);

/**
 * The ports later ROUTE rows fill (KICKOFF build-order rule): the pause steps (4.B now; 6 at its
 * row), the tag-event recorder (3.B, R11) and the bulk-action queue (WC-36, R46).
 *
 * @remarks
 * Notes: every port is optional — a missing pause step or recorder does nothing; a missing queue
 * makes route 21 answer `503 contact_bulk_action_unavailable`; a missing audience filter throws on
 * the list and the bulk routes, and a missing membership resolver on `assignee=me` (wiring errors —
 * the app container always passes both); a missing messages-sent counter reads `0` (the app
 * container always passes it).
 */
export interface ContactServicePorts {
  /** Run in the commit that pauses her or records her opt-out (routes-final § 3.10, CTC4). */
  pauseSteps?: readonly ContactPauseStep[];
  /** Writes one tag event per tag change in its commit (3.B, R11). */
  tagEventRecorder?: ContactTagEventRecorder;
  /** Enqueues route 21's job (R46 — the `contact-bulk-action` task). */
  bulkActionQueue?: ContactBulkActionQueue;
  /**
   * The channels' sending ports (AU35) — her messages (route 24) and the failed-message summary and
   * retry (routes 25–26) by the contact's `channel` (6, ROUTE row R19).
   */
  sendingPorts?: ChannelSendingPorts;
  /** Her runs' history (route 24) — the run engine's reader (4.B, R19). */
  runEventReader?: ContactRunEventReader;
  /** Her conversation's summary (route 19) — the channel inbox's reader (feat-instagram-inbox R7). */
  conversationSummaryReader?: ContactConversationSummaryReader;
  /** A new contact's `+1` on the account's day (feat-instagram-insights AN1, WC-4), in its commit. */
  dayCounts?: AnalyticsDayCountPort;
  /** Route 1's read (feat-automation-health AO6) — the automation outcomes' lookup. */
  automationOutcomeReader?: ContactAutomationOutcomeReader;
  /** Route 2's read of feat-never-silent (TR5) — the automation trace. */
  automationTraceReader?: ContactAutomationTraceReader;
  /**
   * The tag rows (feat-notifications-links-tags-and-inbox § 2, CG2): the tag list's rows and use,
   * the `rename_tag` source row's delete at its last piece, and the account's spelling of a name
   * for the three tag adds (feat-launch-ui-api-gaps 9-D5) — none wired → names stored as typed.
   */
  tagCatalog?: Pick<
    ContactTagService,
    'describeTagCounts' | 'deleteRenamedSourceRow' | 'resolveTagSpellings'
  >;
  /**
   * Routes 18–20's `counts.link_clicks` (feat-notifications-links-tags-and-inbox BT3) — the tracked
   * links' batched count for the page; none wired → every contact reads 0.
   */
  linkClickCounter?: ContactLinkClickCounter;
  /**
   * The one condition language (feat-audience CTC4): the list's, the bulk count's and the bulk
   * pieces' filter SQL — the segment folder's condition service, wired by the app container.
   */
  audienceFilter?: ContactAudienceFilterPort;
  /**
   * The caller's active membership for `assignee=me` (feat-audience CT4, CB2) — the inbox's
   * membership lookup, wired by the app container (AU-A9).
   */
  callerMembershipResolver?: ContactCallerMembershipResolver;
  /**
   * The detail's and the export's `messages_sent` (feat-audience CT10, CTC13) — the app-level inbox
   * reader's count of the stored messages sent to her, wired by the app container (AU-A9).
   */
  messagesSentCounter?: ContactMessagesSentCounter;
  /**
   * Her custom property values (feat-audience CTC15, CT15, CT16): the list's and the detail's
   * `properties` and the PATCH's writes — the property service, wired by the app container. Without
   * it every contact shows `properties: {}` and a PATCH `properties` is a wiring error.
   */
  propertyValues?: ContactPropertyValuesPort;
}

/**
 * What route 20 changed, for the controller's audit entries (CT10).
 *
 * @remarks
 * Notes: `changedFields` names fields only, never values (CT4); `pauseChange` drives the separate
 * WARNING entries of D71.
 */
export interface ContactUpdateResult {
  contact: ContactDetailOutput;
  /** The fields that changed — names only, never values (CT4). */
  changedFields: string[];
  /** `pause` / `resume` when the pause flipped, else `null`. */
  pauseChange: 'pause' | 'resume' | null;
}

/**
 * The caller of a contact route that writes or filters by `assignee`: its organization scope and
 * user.
 *
 * @remarks
 * Notes: the scope is the verified `org` claim; the user public id is empty for an API key (the
 * pause then names nobody, and `assignee=me` selects nobody — feat-audience CT4).
 */
export interface ContactCaller {
  scope: OrganizationPrincipalDatabaseScope;
  /** `usr_…` of the signed-in user; empty for an API key (the pause then names nobody). */
  userPublicId: string;
}

/**
 * The tags a contact holds after the owner's change, and what actually changed (CT5): a removed
 * name goes through the spelling step and takes off every held tag equal to it ignoring case —
 * "vip" removes "VIP" (fix-lane-three-and-five-edge-cases CT2, D12); an added one (already spelled)
 * is skipped when she holds it in any case (CT1, D11). A name in both lists in two spellings (the
 * body refuses one spelling in both) ends held, as removed-then-added would leave it, and writes no
 * change for it — no removed-and-added pair of tag events.
 */
function applyOwnerTagChange({
  heldTags,
  addTags,
  removeTags,
}: {
  heldTags: readonly string[];
  addTags: readonly string[];
  removeTags: readonly string[];
}): { tags: string[]; added: string[]; removed: string[] } {
  const addKeys = new Set(addTags.map(contactTagKey));
  const removeKeys = new Set(
    spellContactTags({ names: removeTags, spellings: new Map() })
      .map(contactTagKey)
      .filter((key) => !addKeys.has(key)),
  );
  const removed = heldTags.filter((tag) => removeKeys.has(contactTagKey(tag)));
  const kept = heldTags.filter((tag) => !removeKeys.has(contactTagKey(tag)));
  const keptKeys = new Set(kept.map(contactTagKey));
  const added = addTags.filter((tag) => !keptKeys.has(contactTagKey(tag)));
  return { tags: [...kept, ...added], added, removed };
}

/** The count deltas of one contact's tag change (S7). */
function tagCountDeltas({
  added,
  removed,
}: {
  added: readonly string[];
  removed: readonly string[];
}): ContactTagCountDelta[] {
  return [
    ...added.map((tag) => ({ tag, delta: 1 })),
    ...removed.map((tag) => ({ tag, delta: -1 })),
  ];
}

/** "What happened" shows our messages of about this many days (CT14 `meta.message_horizon_days`, P13). */
const CONTACT_MESSAGE_HORIZON_DAYS = 30;

/** An internal id no automation has (ids start at 1): an `aut_…` filter of none matches no entry. */
const NO_AUTOMATION_ID = 0;

/** `404 contact_not_found` — absent, another organization's, or already erased (K1, CT9). */
function contactNotFoundError(): NotFoundError {
  return new NotFoundError('Contact').withReason('contact_not_found');
}

/** `404 channel_account_not_found` — not an account of the organization (1B.5). */
function channelAccountNotFoundError(): NotFoundError {
  return new NotFoundError('Channel account').withReason('channel_account_not_found');
}

/** `503 contact_bulk_action_unavailable` — no bulk-action queue port is wired (a unit test). */
function bulkActionUnavailableError(): ServiceUnavailableError {
  return new ServiceUnavailableError('errors:contactBulkActionUnavailable').withReason(
    'contact_bulk_action_unavailable',
  );
}

/**
 * `404 contact_bulk_deletion_not_found` — no bulk delete of the organization has this public id (a
 * tag or pause action's id included — feat-launch-ui-api-gaps 10-D4).
 */
function contactBulkDeletionNotFoundError(): NotFoundError {
  return new NotFoundError('Contact bulk deletion').withReason('contact_bulk_deletion_not_found');
}

/**
 * `409 contact_bulk_deletion_started` — the bulk delete already erased from its snapshot, ended, or
 * its grace window is over (feat-launch-ui-api-gaps 10-D4, 10-Q2): it can no longer be undone.
 */
function contactBulkDeletionStartedError(): ConflictError {
  return new ConflictError('errors:contactBulkDeletionStarted', {
    seconds: CONTACT_BULK_DELETE_GRACE_SECONDS,
  }).withReason('contact_bulk_deletion_started');
}

/** `422 contact_bulk_too_many` when route 21's selection matches more than 100,000 contacts (P66). */
function assertBulkMatchCount(matchedCount: number): void {
  if (matchedCount > CONTACT_BULK_ACTION_MATCH_MAX_COUNT) {
    throw new UnprocessableEntityError('errors:contactBulkTooMany', {
      max: CONTACT_BULK_ACTION_MATCH_MAX_COUNT,
    }).withReason('contact_bulk_too_many');
  }
}

/** An empty first page — the list of an account the organization does not have (CT12). */
function emptyContactPage(limit: number): ContactPageOutput {
  return { items: [], limit, has_more: false, next_cursor: null, total: 0 };
}

/** The order a list without `order` uses: newest first for the two times, A→Z for `username` (CT6). */
function defaultContactOrder(sort: ContactSortField): 'asc' | 'desc' {
  return sort === 'username' ? 'asc' : 'desc';
}

/** A username as the column holds it: trimmed; `null` when empty or longer than the column. */
function normalizeContactUsername(username: string | null | undefined): string | null {
  const trimmed = username?.trim() ?? '';
  return trimmed === '' || trimmed.length > CONTACT_USERNAME_MAX_LENGTH ? null : trimmed;
}

/**
 * A profile read or follow check (CQ3) as the columns it sets: a field left `undefined` is not
 * touched; a username only when one is given (never blanked); a picture only on `https://`; a
 * follower count only when a whole number ≥ 0; a follow answer with its check time; whether the
 * account follows her only on a `true` / `false` — anything else leaves it as is, never blanked
 * (feat-audience CT11).
 */
function toContactProfileValues({
  profile,
  checkedAt,
}: {
  profile: ContactProfileInput;
  checkedAt: Date;
}): ContactProfileValues {
  const values: ContactProfileValues = {};
  const username = normalizeContactUsername(profile.username);
  if (username !== null) values.username = username;
  if (profile.fullName !== undefined) {
    const fullName = profile.fullName?.trim().slice(0, CONTACT_FULL_NAME_MAX_LENGTH) ?? '';
    values.full_name = fullName === '' ? null : fullName;
  }
  if (profile.profilePictureUrl !== undefined) {
    const url = profile.profilePictureUrl;
    values.profile_picture_url = url?.startsWith('https://') ? url : null;
  }
  if (profile.followersCount !== undefined) {
    const count = profile.followersCount;
    values.followers_count = count !== null && Number.isInteger(count) && count >= 0 ? count : null;
  }
  if (profile.isFollowingAccount !== undefined) {
    values.is_following_account = profile.isFollowingAccount;
    values.follow_checked_at = checkedAt;
  }
  if (typeof profile.isFollowedByAccount === 'boolean') {
    values.is_followed_by_account = profile.isFollowedByAccount;
  }
  return values;
}

/** The contact columns one bulk piece's changes read (WC-36). */
type BulkActionPiece = ReadonlyArray<
  Pick<ContactRow, 'id' | 'public_id' | 'tags' | 'automations_off_at'>
>;

/** The selection of a tag route's job: every live contact holding `tag` (CG3–CG5). */
function tagHoldersFilter(tag: string): ContactFilterBody {
  return { tags: tag };
}

/**
 * A tag route's job (fix-lane-nine-edge-cases D13, #56): a rename, merge or delete of a catalog row
 * — marked `isTagRoute` by {@link ContactService.recordTagJob} and its enqueue, or, for a job queued
 * before the marker, one on a look-alike name (`sale  2026`, which only a stored catalog row holds:
 * every typed name is single-spaced, route 21's `tag` too). Its filter matches `tags` as stored and
 * its removal compares the name as stored (any case), so deleting `sale 2026` never strips
 * `sale  2026` and deleting `sale  2026` never strips `sale 2026`.
 */
function isTagRouteJob({
  action,
  tag,
  isTagRoute,
}: {
  action: ContactBulkActionPieceInput['action'];
  tag: string | null;
  isTagRoute?: boolean | undefined;
}): boolean {
  if (action !== 'rename_tag' && action !== 'remove_tag') return false;
  return isTagRoute === true || (tag !== null && isContactTagLookAlike(tag));
}

/** What one worked bulk piece did before its row commit: the count, its last contact, whether last. */
interface BulkPieceWork {
  changedCount: number;
  /**
   * The last contact the piece read (`con_…`) — the next piece's cursor; `null` when it read none.
   */
  lastContactPublicId: string | null;
  isLastPiece: boolean;
}

/**
 * Why a piece touched nobody and fails its action: the stored filter no longer reads (feat-audience
 * CBC3), or a delete has no snapshot to erase from (AU-D34).
 */
interface BulkPieceRefusal {
  refusal: 'filter_unreadable' | 'snapshot_missing';
}

/** What the bulk start's unit hands on to its enqueue (route 21, the bulk-deletions route). */
interface StartedBulkAction {
  /** The count — or a delete's snapshot size, the set its pieces erase (AU-D34). */
  matchedCount: number;
  /** The action's tag — an `add_tag`'s as the account spells it (9-D5); `null` without one. */
  tag: string | null;
  /**
   * The click time (ISO, the database clock — CB5): when a delete's snapshot was taken, and the day a
   * filter's day windows count back from on every piece (fix-lane-fourteen #8).
   */
  selectedAt: string;
  organizationId: number;
  /** The action row's id; `null` without a row (a tag or pause action with the flag off). */
  bulkActionId: number | null;
  /** The action row's public id and `started_at` (the commit's `now()`); absent without a row. */
  row?: { publicId: string; startedAt: Date };
}

/**
 * The bulk start's answer (route 21, CT7; the bulk-deletions route, feat-audience CB9): a bulk
 * delete's adds its public id and `restore_until` — its `started_at` plus
 * {@link CONTACT_BULK_DELETE_GRACE_SECONDS} (feat-launch-ui-api-gaps 10-D3); route 21's never does.
 */
function bulkActionStartedOutput({
  action,
  started,
}: {
  action: ContactBulkActionInput['action'];
  started: StartedBulkAction;
}): ContactBulkActionOutput {
  const output = { action, matched_count: started.matchedCount, is_queued: true as const };
  if (action !== 'delete' || started.row === undefined) return output;
  const restoreUntil = started.row.startedAt.getTime() + CONTACT_BULK_DELETE_GRACE_SECONDS * 1000;
  return {
    ...output,
    id: started.row.publicId,
    restore_until: new Date(restoreUntil).toISOString(),
  };
}

/**
 * What a piece's locked row decides before any work (feat-launch-ui-api-gaps 10-D2, 10-D4): no
 * longer `running` (`done`, `failed`, or a delete restored in its grace window — `cancelled`) → an
 * empty last piece; a delete still before its `restore_until` → nobody erased, nothing committed,
 * the job goes back to the queue for the rest of the window; otherwise (or without a row) `null` —
 * work the piece.
 */
function pieceResultBeforeWork(
  bulkAction: ContactBulkActionLockedRow | null,
): ContactBulkActionPieceResult | null {
  if (bulkAction === null) return null;
  if (bulkAction.status !== 'running') {
    return { changedCount: 0, lastContactPublicId: bulkAction.cursor, isLastPiece: true };
  }
  if (bulkAction.delete_grace_remaining_milliseconds <= 0) return null;
  return {
    changedCount: 0,
    lastContactPublicId: bulkAction.cursor,
    isLastPiece: false,
    graceRemainingMilliseconds: bulkAction.delete_grace_remaining_milliseconds,
  };
}

/** The contact columns the erase body reads (CT11, feat-audience CTC16): her id, provider id and tags. */
type ErasableContact = Pick<ContactRow, 'id' | 'instagram_user_id' | 'tags'>;

/**
 * The contact service (routes-final § 3, 3.A): the routes 18–23 for the team, and the operations
 * event processing, the run engine, sending and broadcasts write contacts through (3.A.10, CT1).
 *
 * @remarks
 * Algorithm:
 * - Routes run in the caller's organization scope (`withAppDatabaseContext`, one transaction),
 *   team-only (3.5): reads answer `404 team_organization_required` on a personal organization
 *   (`assertTeamOrganizationForRead`), writes `422` (`assertTeamOrganization`) — the second line
 *   behind the permission gate. Every list names its channel account (CT2).
 * - The owner's change (route 20) locks the contact `FOR NO KEY UPDATE`, applies the note, the tags
 *   (≤ 50 held, else `422 contact_tag_limit`) and the pause, moves the account's tag counts (S7),
 *   hands each tag change to the tag-event port (3.B) and runs the pause steps — all in one commit.
 * - The worker operations run on the caller's organization-scoped job handle
 *   (`createWorkerContactRepository(databaseHandle)`), never open a context of their own, change a
 *   live contact only and answer `null` for an erased one, so the caller stops (CT9).
 * - The erase locks the live contact, runs every registered {@link ContactErasureStep}, anonymises
 *   the row, deletes its activity row and lowers the tag counts — one unit of work (CT11).
 *
 * Failure modes:
 * - `404 contact_not_found` / `channel_account_not_found`; `404 team_organization_required` /
 *   `422` on a personal organization; `409 record_changed`; `422 contact_tag_limit`,
 *   `contact_bulk_too_many`; `503 contact_bulk_action_unavailable` until the bulk job's row (R46).
 *
 * Side effects:
 * - Writes the three contact tables; the erase and the pause also run the registered steps' writes.
 *   The audit entries are the controller's, after commit (CT10).
 *
 * Notes:
 * - Only this service writes contacts (CT1). Nothing here logs a contact's personal data — log
 *   lines carry public ids and counts (CT4).
 */
export class ContactService implements ContactTagJobPort {
  private readonly pauseSteps: readonly ContactPauseStep[];

  /** The bulk action rows (fix-dm-engine-hardening R11) — inside the caller's unit of work. */
  private readonly bulkActionRepository = new ContactBulkActionRepository();

  constructor(
    private readonly contactRepository: ContactRepository,
    private readonly organizationService: OrganizationService,
    private readonly erasureSteps: readonly ContactErasureStep[],
    private readonly automationFilterResolver: ContactAutomationFilterResolver,
    private readonly ports: ContactServicePorts = {},
  ) {
    this.pauseSteps = ports.pauseSteps ?? [];
  }

  /**
   * One page of one account's live contacts (route 18, CT2, CT12), with the capped total on the
   * first page.
   *
   * @remarks
   * Algorithm: one unit of work — the team check; the account read back inside the organization
   * (an unknown one → an empty page); the filter built by the audience filter port (feat-audience
   * CT1–CT3): the flat filters by their twin conditions (an unknown `automation_id` or
   * `first_automation_id` → an empty page) AND the `conditions` tree, no audience exclusions; then
   * the repository list with `q` and the sort and order resolved (default
   * `last_message_received_at`, newest first; `username` A→Z), the page's set custom property
   * values in one more query (feat-audience CT15), and the page's `counts.link_clicks` in one
   * batched read (BT3). `assignee=me` (feat-audience CT4)
   * resolves the caller's active membership through the membership resolver port — an API key or a
   * caller without one gets an empty page. Failure modes: `404 team_organization_required` on a
   * personal organization; `400` at `querystring.conditions…` (not JSON, a tree error, another
   * account's automation); a search or a tree past the 2 s timeout fails the request (S6, CT13).
   * Side effects: none.
   */
  async listContacts({
    caller,
    query,
  }: {
    caller: ContactCaller;
    query: ContactListQuery;
  }): Promise<ContactPageOutput> {
    const { scope } = caller;
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        const channelAccountId = await this.contactRepository.findChannelAccountId({
          organizationId: organization.id,
          channelAccountPublicId: query.channelAccountPublicId,
        });
        if (channelAccountId === null) return emptyContactPage(query.limit);
        const filterWhere = await this.buildRequestFilterWhere({
          organizationId: organization.id,
          channelAccountId,
          filter: query,
          field: 'querystring',
          userPublicId: caller.userPublicId,
        });
        const sort = query.sort ?? CONTACT_DEFAULT_SORT;
        const page = await this.contactRepository.list({
          organizationId: organization.id,
          query: {
            ...query,
            filterWhere,
            sort,
            order: query.order ?? defaultContactOrder(sort),
            channelAccountId,
          },
        });
        const contactIds = page.items.map((row) => row.id);
        const propertyValues = await this.readPropertyValues({
          organizationId: organization.id,
          contactIds,
        });
        const linkClicks = await this.readLinkClicks({
          organizationId: organization.id,
          contactIds,
        });
        const now = serverDate();
        return {
          ...page,
          items: page.items.map((row) =>
            serializeContact({
              contact: row,
              now,
              link_clicks: linkClicks.get(row.id) ?? 0,
              properties: propertyValues.get(row.id),
            }),
          ),
        };
      },
    });
  }

  /**
   * Opens one contact (route 19, CT13): the Contact detail.
   *
   * @remarks
   * Algorithm: one unit of work — the team check, the detail read (her first automation's name and
   * open-run count in the same statement), her engagement counts (`readEngagementCounts`), her
   * `counts.link_clicks` (BT3), the pausing user's public id, her set custom property values
   * (feat-audience CT15). Failure modes: `404 contact_not_found`, `404 team_organization_required`.
   * Side effects: none.
   */
  async getContact({ scope, contactPublicId }: ContactDeleteInput): Promise<ContactDetailOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        return this.readDetail({ organizationId: organization.id, contactPublicId });
      },
    });
  }

  /**
   * Her live contact's id and her channel's sending port (routes 24–26): the team check (a read's
   * `404 team_organization_required`, a write's `422`), the live contact (`404 contact_not_found`).
   */
  private async resolveContactMessages({
    scope,
    contactPublicId,
    isWrite,
  }: {
    scope: ContactCaller['scope'];
    contactPublicId: string;
    isWrite: boolean;
  }): Promise<{ organizationId: number; contactId: number; port: ChannelSendingPort | undefined }> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        if (isWrite) assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        else assertTeamOrganizationForRead({ organization });
        const contact = await this.contactRepository.findLiveKeyByPublicId({
          organizationId: organization.id,
          contactPublicId,
        });
        if (contact === null) throw contactNotFoundError();
        return {
          organizationId: organization.id,
          contactId: contact.id,
          port: this.ports.sendingPorts?.[contact.channel as keyof ChannelSendingPorts],
        };
      },
    });
  }

  /**
   * "What happened" (route 24, CT14, D46, D50): our messages of about the last 30 days and her runs'
   * history, merged newest first — never her own text, never a collected value.
   *
   * @remarks
   * Algorithm: the contact read, then each source reads `limit + 1` after the keyset `(occurred_at,
   * source, id)`; the merge sorts and `finishKeysetPage` cuts and mints the next cursor (its
   * `sort_value` is the source). Failure modes: `404 contact_not_found`, `404
   * team_organization_required`. Side effects: none.
   */
  async listContactActivity({
    scope,
    contactPublicId,
    query,
  }: {
    scope: ContactCaller['scope'];
    contactPublicId: string;
    query: { limit: number; after: string | undefined };
  }): Promise<ContactActivityPageOutput> {
    const { organizationId, contactId, port } = await this.resolveContactMessages({
      scope,
      contactPublicId,
      isWrite: false,
    });
    const parsed = parseListCursor(query.after);
    const after: ChannelActivityCursor | null =
      parsed?.id !== undefined &&
      (parsed.sort_value === 'message' || parsed.sort_value === 'run_event')
        ? { occurredAt: parsed.created_at, source: parsed.sort_value, id: parsed.id }
        : null;
    const read = { scope, organizationId, contactId, after, limit: query.limit + 1 };
    const messages = (await port?.listContactMessages(read)) ?? [];
    const events = (await this.ports.runEventReader?.(read)) ?? [];
    type Entry = {
      id: number;
      cursor_created_at: string;
      source: 'message' | 'run_event';
      item: ContactActivityItemOutput;
    };
    const entries: Entry[] = [
      ...messages.map((message) => ({
        id: message.id,
        cursor_created_at: message.occurredAt,
        source: 'message' as const,
        item: {
          id: message.publicId,
          source: 'message' as const,
          occurred_at: message.occurredAt,
          automation: message.automation,
          automation_run_id: message.automationRunPublicId,
          broadcast_id: message.broadcastPublicId,
          message_type: message.messageType,
          message_number: message.messageNumber,
          status: message.status,
          reason: message.reason,
          channel: message.channel,
        },
      })),
      ...events.map((event) => ({
        id: event.id,
        cursor_created_at: event.cursor_created_at,
        source: 'run_event' as const,
        item: {
          id: null,
          source: 'run_event' as const,
          occurred_at: event.cursor_created_at,
          automation: { id: event.automation_public_id, name: event.automation_name },
          automation_run_id: event.automation_run_public_id,
          broadcast_id: null,
          event_type: event.event_type,
          status: event.status,
        },
      })),
    ];
    // Newest first: time, then `run_event` before `message`, then the higher id.
    entries.sort(
      (left, right) =>
        right.cursor_created_at.localeCompare(left.cursor_created_at) ||
        right.source.localeCompare(left.source) ||
        right.id - left.id,
    );
    const page = finishKeysetPage({
      rows: entries.slice(0, query.limit + 1),
      args: { limit: query.limit, sortValueFor: (entry) => entry.source },
    });
    return {
      items: page.items.map((entry) => entry.item),
      limit: page.limit,
      has_more: page.has_more,
      next_cursor: page.next_cursor,
      messageHorizonDays: CONTACT_MESSAGE_HORIZON_DAYS,
    };
  }

  /**
   * Her failed messages of about the last 30 days, counted (route 25, CT15) — changes nothing.
   *
   * @remarks
   * Algorithm: the contact read, then her channel's summary. Failure modes: `404
   * contact_not_found`. Side effects: none. Notes: a channel without a port counts nothing.
   */
  async summarizeContactFailedMessages({
    scope,
    contactPublicId,
  }: {
    scope: ContactCaller['scope'];
    contactPublicId: string;
  }): Promise<FailedMessagesSummaryOutput> {
    const { organizationId, contactId, port } = await this.resolveContactMessages({
      scope,
      contactPublicId,
      isWrite: false,
    });
    const target = {
      scope,
      organizationId,
      by: 'contact' as const,
      id: contactId,
      ownerPublicId: contactPublicId,
    };
    const summary = await port?.summarizeFailedMessages(target);
    return serializeFailedMessagesSummary(summary ?? emptyFailedMessagesSummary());
  }

  /**
   * Why she did — or didn't — get each automation's DM (feat-automation-health route 1, AO6): her
   * runs, automation messages, webhook events' ignores and comment logs, newest first, at most 100.
   *
   * @remarks
   * Algorithm: one unit — the team check (`404 team_organization_required`), the live contact
   * (`404 contact_not_found` — an erased one too), the optional automation by public id (one of
   * another organization or none matches no entry), then the reader. Failure modes: as above.
   * Side effects: none. Notes: the container always wires the reader; without it the route fails.
   */
  async listContactAutomationOutcomes({
    scope,
    contactPublicId,
    automationPublicId,
  }: {
    scope: ContactCaller['scope'];
    contactPublicId: string;
    automationPublicId: string | undefined;
  }): Promise<AutomationOutcomesOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        const contact = await this.contactRepository.findLiveKeyByPublicId({
          organizationId: organization.id,
          contactPublicId,
        });
        if (contact === null) throw contactNotFoundError();
        const reader = this.ports.automationOutcomeReader;
        if (reader === undefined)
          throw new Error('contact: the automation outcome reader is not wired');
        const automationId =
          automationPublicId === undefined
            ? undefined
            : ((await this.automationFilterResolver({
                scope,
                organizationId: organization.id,
                automationPublicId,
              })) ?? NO_AUTOMATION_ID);
        return reader({
          organizationId: organization.id,
          contactId: contact.id,
          channelAccountId: contact.channelAccountId,
          instagramUserId: contact.instagramUserId,
          automationId,
        });
      },
    });
  }

  /**
   * Her limits as an automation test reads them (feat-never-silent AT3, route 35): her id, paused,
   * opted out — or `null` when absent, another organization's or erased.
   *
   * @remarks
   * Algorithm: one read in the caller's unit (the test's `withAppDatabaseContext`). Failure modes:
   * none of its own. Side effects: none.
   */
  async readAutomationTestContact({
    organizationId,
    contactPublicId,
  }: {
    organizationId: number;
    contactPublicId: string;
  }): Promise<{ id: number; isPaused: boolean; isOptedOut: boolean } | null> {
    return this.contactRepository.findAutomationTestFlagsByPublicId({
      organizationId,
      contactPublicId,
    });
  }

  /**
   * Her recent traces (feat-never-silent route 2, TR5): why her comments and automation messages did
   * or did not get through, newest first, capped — read like route 1 of automation health.
   *
   * @remarks
   * Algorithm: the team check, her live contact (`404 contact_not_found`), the automation filter
   * (an `aut_…` of another organization or none matches no entry), then the trace reader. Failure
   * modes: as above. Side effects: none. Notes: the container always wires the reader.
   */
  async traceContact({
    scope,
    contactPublicId,
    automationPublicId,
  }: {
    scope: ContactCaller['scope'];
    contactPublicId: string;
    automationPublicId: string | undefined;
  }): Promise<AutomationContactTraceOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        const contact = await this.contactRepository.findLiveKeyByPublicId({
          organizationId: organization.id,
          contactPublicId,
        });
        if (contact === null) throw contactNotFoundError();
        const reader = this.ports.automationTraceReader;
        if (reader === undefined)
          throw new Error('contact: the automation trace reader is not wired');
        const automationId =
          automationPublicId === undefined
            ? undefined
            : ((await this.automationFilterResolver({
                scope,
                organizationId: organization.id,
                automationPublicId,
              })) ?? NO_AUTOMATION_ID);
        return reader({
          organizationId: organization.id,
          contactId: contact.id,
          contactPublicId,
          automationId,
        });
      },
    });
  }

  /**
   * Retries her failed messages (route 26, CT15, D72): the allowed ones go back to `waiting`, each at
   * most once; an opted-out or paused contact has none allowed, so nothing goes. Answers the object
   * and the press (the controller's audit counts).
   *
   * @remarks
   * Algorithm: the contact read (a write's team check), then her channel's retry. Failure modes:
   * `404 contact_not_found`, `422` for a personal organization. Side effects: the channel's.
   */
  async retryContactFailedMessages({
    caller,
    contactPublicId,
  }: {
    caller: ContactCaller;
    contactPublicId: string;
  }): Promise<{ data: FailedMessagesRetryOutput; retry: ChannelFailedMessagesRetry }> {
    const { organizationId, contactId, port } = await this.resolveContactMessages({
      scope: caller.scope,
      contactPublicId,
      isWrite: true,
    });
    const retry = (await port?.retryFailedMessages({
      scope: caller.scope,
      organizationId,
      by: 'contact',
      id: contactId,
      ownerPublicId: contactPublicId,
    })) ?? { summary: emptyFailedMessagesSummary(), expectedRetryCount: 0, isQueued: false };
    return { data: serializeFailedMessagesRetry(retry), retry };
  }

  /**
   * The owner's change of one contact (route 20, CT5, D46, D71, feat-audience CT16): note, tags,
   * pause, custom property values — in one commit with its tag counts, tag events and pause steps.
   *
   * @remarks
   * Algorithm: one unit of work — the team check (`422`); the live contact locked `FOR NO KEY
   * UPDATE` (`404 contact_not_found`); `expected_updated_at` older than the row → `409
   * record_changed`; the tags removed then added (a held tag is not added twice, an absent one not
   * removed; an added name takes the account's spelling of it in any case — "vip" → "VIP",
   * feat-launch-ui-api-gaps 9-D5 — read under the account's tag add lock, and two spellings of one
   * new name keep the first, fix-lane-three-and-five-edge-cases CT1; a removed name takes the tag
   * off in whatever capitals she holds it, CT2), more than 50 → `422 contact_tag_limit`; the note; the pause — on: `automations_off_at`
   * now and the user, then each pause step with `contact_excluded`; off: both cleared, nothing
   * restarted; `properties` through the property port (feat-audience CT16 — her account's
   * properties locked `FOR SHARE`, `422 contact_property_not_found` for an unknown key, then `422
   * contact_property_value_invalid` for a value its definition refuses, `null` clears; a changed
   * value names `properties` in the changed fields). A change writes the row once, moves the tag
   * counts (S7) and hands one event per tag change to the tag-event port (3.B, `source` `owner`). A
   * body that changes nothing writes nothing. Failure modes: as listed; a step that throws rolls
   * everything back. Side effects: the contact, the counts, the values, the steps' and the port's
   * writes.
   */
  async updateContact({
    caller,
    contactPublicId,
    input,
  }: {
    caller: ContactCaller;
    contactPublicId: string;
    input: ContactUpdateInput;
  }): Promise<ContactUpdateResult> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          caller.scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        const organizationId = organization.id;
        const contact = await this.contactRepository.lockLiveByPublicId({
          organizationId,
          contactPublicId,
          strength: 'no key update',
        });
        if (contact === null) throw contactNotFoundError();
        await assertRecordNotChangedSince({
          row: { updated_at: contact.updated_at, updated_by_user_id: null },
          expected: input.expectedUpdatedAt?.toISOString(),
          resolveUserPublicId: async () => null,
        });
        const tagChange = applyOwnerTagChange({
          heldTags: contact.tags,
          // 9-D5: "vip" is stored as the account's "VIP".
          addTags: await this.spellTagsForAccount({
            organizationId,
            channelAccountId: contact.channel_account_id,
            names: input.addTags,
          }),
          removeTags: input.removeTags,
        });
        if (tagChange.tags.length > CONTACT_TAGS_MAX_COUNT) {
          throw new UnprocessableEntityError('errors:contactTagLimit', {
            max: CONTACT_TAGS_MAX_COUNT,
          }).withReason('contact_tag_limit');
        }
        const changedFields: string[] = [];
        const values: {
          note?: string | null;
          tags?: string[];
          automations_off_at?: Date | null;
          automations_off_by_user_id?: number | null;
        } = {};
        if (input.note !== undefined && input.note !== contact.note) {
          values.note = input.note;
          changedFields.push('note');
        }
        if (tagChange.added.length > 0 || tagChange.removed.length > 0) {
          values.tags = tagChange.tags;
          changedFields.push('tags');
        }
        let pauseChange: ContactUpdateResult['pauseChange'] = null;
        const isPaused = contact.automations_off_at !== null;
        if (input.isAutomationsPaused === true && !isPaused) {
          values.automations_off_at = serverDate();
          values.automations_off_by_user_id =
            await this.organizationService.resolveUserInternalIdByPublicId(caller.userPublicId);
          pauseChange = 'pause';
        } else if (input.isAutomationsPaused === false && isPaused) {
          values.automations_off_at = null;
          values.automations_off_by_user_id = null;
          pauseChange = 'resume';
        }
        if (pauseChange !== null) changedFields.push('is_automations_paused');
        if (await this.writePropertyValues({ caller, contact, values: input.properties })) {
          changedFields.push('properties');
        }
        if (changedFields.length > 0) {
          await this.contactRepository.updateOwnerFields({
            organizationId,
            contactId: contact.id,
            values,
          });
        }
        await this.recordTagChanges({
          contact,
          added: tagChange.added,
          removed: tagChange.removed,
          source: 'owner',
          sourceAutomationId: null,
          chainNumber: 0,
        });
        if (pauseChange === 'pause') {
          await this.runPauseSteps({
            organizationId,
            contactId: contact.id,
            reason: 'contact_excluded',
          });
        }
        return {
          contact: await this.readDetail({ organizationId, contactPublicId }),
          changedFields,
          pauseChange,
        };
      },
    });
  }

  /**
   * One tag or pause on many contacts of one account (route 21, CT7, P66), or the erase of many
   * (`action: 'delete'` — the bulk-deletions route, feat-audience CB3, CB4, CB7): counts the
   * selection and queues the bulk job.
   *
   * @remarks
   * Algorithm: one unit of work — the team check (`422`); the account read back inside the
   * organization (`404 channel_account_not_found`); the filter built by the audience filter port as
   * the list builds it (feat-audience CB1 — tree errors `400` at `body.filter.conditions…`;
   * `assignee=me` is the caller's membership, CT4); the live contacts the ids or the filter select
   * counted up to 100,001 — more than 100,000 → `422 contact_bulk_too_many`. An `add_tag` takes the
   * account's spelling of its tag in any case (feat-launch-ui-api-gaps 9-D5) for its row and its
   * job, and each piece spells it again under the account's tag add lock
   * (fix-lane-three-and-five-edge-cases CT1); a `remove_tag` takes the tag off in whatever capitals
   * a contact holds it (CT2). A delete always writes
   * its `app.contact_bulk_actions` row, whatever `RESUME_SWEEPS_ENABLED` (feat-audience AU-D34): its
   * click time `selectedAt` on the database clock (CB5) and its snapshot — the matched contacts'
   * ids, ascending, at most 100,000, read and stored by the row's one `INSERT … ARRAY(SELECT …)` —
   * the only contacts its pieces erase; its `matched_count` is the snapshot's size. Then, after
   * commit, the job enqueued through the bulk-action port with the organization's and account's
   * public ids, the action, the selection — the filter as sent — and the click time. The job
   * works in pieces of 500, a delete in pieces of 100 ({@link applyBulkActionPiece}, WC-36, R46).
   * With `RESUME_SWEEPS_ENABLED` (fix-dm-engine-hardening R11, CT1) the tag and pause actions write
   * their row too; a row's first piece is enqueued under its fresh random token after the commit
   * ({@link enqueueFirstRowBackedPiece}). Failure modes: as listed; without a row (flag off, a tag
   * or pause action) an enqueue error propagates (nothing was changed); with one, see
   * {@link enqueueFirstRowBackedPiece}; `503 contact_bulk_action_unavailable` without a queue port
   * (a unit test). A delete's row gets its public id (`generatePublicId('contactBulkAction')`) and
   * its first piece is queued `CONTACT_BULK_DELETE_GRACE_SECONDS` delayed; its answer adds `id` and
   * `restore_until` (`started_at` + the grace — feat-launch-ui-api-gaps 10-D2, 10-D3), until which
   * {@link restoreBulkDeletion} cancels it. Side effects: one queued job; the action row (a delete's
   * with its snapshot).
   */
  async startBulkAction({
    caller,
    input,
  }: {
    caller: ContactCaller;
    input: ContactBulkActionInput;
  }): Promise<ContactBulkActionOutput> {
    const isDelete = input.action === 'delete';
    // A delete always keeps its row: the row holds the snapshot its pieces erase (AU-D34).
    const isRowBacked = isDelete || env.RESUME_SWEEPS_ENABLED;
    if (isRowBacked && this.ports.bulkActionQueue === undefined) {
      throw bulkActionUnavailableError();
    }
    const bulkActionToken = isRowBacked ? randomBytes(8).toString('hex') : undefined;
    const started = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async (): Promise<StartedBulkAction> => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          caller.scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        const channelAccountId = await this.contactRepository.findChannelAccountId({
          organizationId: organization.id,
          channelAccountPublicId: input.channelAccountPublicId,
        });
        if (channelAccountId === null) throw channelAccountNotFoundError();
        // 9-D5: an `add_tag` stores the account's spelling of its tag ("vip" → "VIP"). Read without
        // the account's tag add lock: each piece re-spells the tag under it before it stores, so the
        // click neither waits on nor holds up the account's tag adds across its count and insert.
        const tag =
          input.action === 'add_tag' && input.tag !== null
            ? ((
                await this.spellTagsForAccount({
                  organizationId: organization.id,
                  channelAccountId,
                  names: [input.tag],
                  lockAdds: false,
                })
              )[0] ?? input.tag)
            : input.tag;
        const filter = input.filter === null ? null : readContactFilter(input.filter);
        const selection = {
          organizationId: organization.id,
          channelAccountId,
          contactPublicIds: input.contactPublicIds,
          filter:
            filter === null
              ? null
              : {
                  where: await this.buildRequestFilterWhere({
                    organizationId: organization.id,
                    channelAccountId,
                    filter,
                    field: 'body.filter',
                    userPublicId: caller.userPublicId,
                  }),
                  q: filter.q,
                },
        };
        const count = await this.contactRepository.countBulkSelection({
          ...selection,
          cap: CONTACT_BULK_ACTION_MATCH_MAX_COUNT + 1,
        });
        // The click, on the database clock: a delete's snapshot time, a filter's "today" (#8).
        const selectedAt = await this.contactRepository.readDatabaseNow();
        const base = { tag, selectedAt, organizationId: organization.id };
        if (bulkActionToken === undefined) {
          return { ...base, matchedCount: count, bulkActionId: null };
        }
        assertBulkMatchCount(count);
        const row = await this.bulkActionRepository.insert({
          organizationId: organization.id,
          channelAccountId,
          publicId: generatePublicId('contactBulkAction'),
          token: bulkActionToken,
          action: input.action,
          tag,
          selection: {
            contactPublicIds: input.contactPublicIds,
            filter: input.filter,
            selectedAt,
          },
          selectedContactIds: isDelete
            ? this.contactRepository.bulkSelectionIdArray({
                ...selection,
                limit: CONTACT_BULK_ACTION_MATCH_MAX_COUNT,
              })
            : null,
          actorUserPublicId: caller.userPublicId === '' ? null : caller.userPublicId,
        });
        return {
          ...base,
          matchedCount: row.selectedContactCount ?? count,
          bulkActionId: row.id,
          row: { publicId: row.publicId, startedAt: row.startedAt },
        };
      },
    });
    assertBulkMatchCount(started.matchedCount);
    const queue = this.ports.bulkActionQueue;
    if (queue === undefined) throw bulkActionUnavailableError();
    const jobInput = {
      organizationPublicId: caller.scope.organizationPublicId,
      channelAccountPublicId: input.channelAccountPublicId,
      action: input.action,
      tag: started.tag,
      contactPublicIds: input.contactPublicIds,
      filter: input.filter,
      selectedAt: started.selectedAt,
      actorUserPublicId: caller.userPublicId,
      // 10-D2: a delete's first piece waits out the grace window in the queue.
      ...(isDelete
        ? { firstPieceDelayMilliseconds: CONTACT_BULK_DELETE_GRACE_SECONDS * 1000 }
        : {}),
    };
    if (bulkActionToken === undefined || started.bulkActionId === null) {
      await queue.enqueueContactBulkAction(jobInput);
    } else {
      await this.enqueueFirstRowBackedPiece({
        queue,
        jobInput: { ...jobInput, bulkActionToken },
        scope: caller.scope,
        organizationId: started.organizationId,
        bulkActionId: started.bulkActionId,
      });
    }
    return bulkActionStartedOutput({ action: input.action, started });
  }

  /**
   * Undoes a bulk delete inside its grace window
   * (`POST /app/contacts/bulk-deletions/{contact_bulk_deletion_id}/restore`, feat-launch-ui-api-gaps
   * routes-final § 10, 10-D4): the delete ends `cancelled` and nobody is erased.
   *
   * @remarks
   * - **Algorithm:** one unit of work — the team check (`422`); the delete's row locked `FOR UPDATE`
   *   by its public id inside the organization, the lock its pieces take, so the restore and the
   *   first piece take turns (no row, or not a delete → `404 contact_bulk_deletion_not_found`).
   *   Already `cancelled` → the same answer again (`isCancelledNow` false). `running`, still inside
   *   its grace window on the database clock (`now()` < `started_at` +
   *   {@link CONTACT_BULK_DELETE_GRACE_SECONDS}), no cursor and nothing done → `cancelled` with its
   *   `finished_at` (`isCancelledNow` true). Anything else — a piece committed, the row ended `done`
   *   or `failed`, or the window is over even though no piece ran yet (10-Q2) →
   *   `409 contact_bulk_deletion_started`.
   * - **Failure modes:** as listed; a database error rolls the unit back (the delete still runs).
   * - **Side effects:** the row's `status` and `finished_at`. The queued piece is left in the queue:
   *   it finds the row `cancelled` under the lock and ends, erasing nobody.
   */
  async restoreBulkDeletion({
    caller,
    contactBulkDeletionPublicId,
  }: {
    caller: ContactCaller;
    contactBulkDeletionPublicId: string;
  }): Promise<ContactBulkDeletionRestoreResult> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async (): Promise<ContactBulkDeletionRestoreResult> => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          caller.scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        const deletion = await this.bulkActionRepository.lockDeletionByPublicId({
          organizationId: organization.id,
          publicId: contactBulkDeletionPublicId,
          graceSeconds: CONTACT_BULK_DELETE_GRACE_SECONDS,
        });
        if (deletion === null) throw contactBulkDeletionNotFoundError();
        const restored = (cancelledAt: Date) =>
          serializeContactBulkDeletionRestored({
            public_id: deletion.public_id,
            matched_count: deletion.matched_count,
            cancelled_at: cancelledAt,
          });
        if (deletion.status === 'cancelled' && deletion.finished_at !== null) {
          return { output: restored(deletion.finished_at), isCancelledNow: false };
        }
        const isUndoable =
          deletion.status === 'running' &&
          deletion.is_in_grace_window &&
          deletion.cursor === null &&
          deletion.done_count === 0;
        if (!isUndoable) throw contactBulkDeletionStartedError();
        const cancelledAt = await this.bulkActionRepository.cancelDeletion({
          organizationId: organization.id,
          bulkActionId: deletion.id,
        });
        // The row is locked and matched the guard: a refusal here is not reachable.
        if (cancelledAt === null) throw contactBulkDeletionStartedError();
        return { output: restored(cancelledAt), isCancelledNow: true };
      },
    });
  }

  /**
   * A row-backed action's first piece, queued under its row's token after the row's commit (CT1):
   * with `RESUME_SWEEPS_ENABLED` an add error is logged — the row is the outbox and the resume duty
   * adds the piece within about 2 minutes (CT2); with the flag off (a delete — feat-audience AU-D34)
   * no duty would, so the row ends `failed` in a unit of its own — nobody was erased — and the add's
   * error propagates: the owner presses again, and the row never starts later. Should that `failed`
   * write fail too, it is logged (`app.contact.bulk_action.enqueue_failed`, both error names) and
   * the add's error still propagates; the row stays `running` with no cursor, and the resume duty —
   * once the flag is on — fails it past `CONTACT_BULK_DELETE_START_DEADLINE_SECONDS` instead of
   * starting it.
   */
  private async enqueueFirstRowBackedPiece({
    queue,
    jobInput,
    scope,
    organizationId,
    bulkActionId,
  }: {
    queue: ContactBulkActionQueue;
    jobInput: ContactBulkActionJobInput;
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    bulkActionId: number;
  }): Promise<void> {
    try {
      await queue.enqueueContactBulkAction(jobInput);
    } catch (error) {
      if (!env.RESUME_SWEEPS_ENABLED) {
        try {
          await withAppDatabaseContext({
            scope,
            callback: () => this.bulkActionRepository.markFailed({ organizationId, bulkActionId }),
          });
        } catch (markFailedError) {
          // The row stays `running` with no cursor: the resume duty fails it once it is past
          // CONTACT_BULK_DELETE_START_DEADLINE_SECONDS, never starts it. The owner gets the add's
          // error, not this one.
          logger.warn(
            {
              organizationPublicId: scope.organizationPublicId,
              error_name: (error as Error | null)?.name,
              mark_failed_error_name: (markFailedError as Error | null)?.name,
            },
            'app.contact.bulk_action.enqueue_failed',
          );
        }
        throw error;
      }
      logger.warn(
        {
          organizationPublicId: scope.organizationPublicId,
          error_name: (error as Error | null)?.name,
        },
        'app.contact.bulk_action.enqueue_failed',
      );
    }
  }

  /**
   * One piece of a bulk action (WC-36, CT7, P66 — the `contact-bulk-action` task of ROUTE row R46):
   * up to {@link CONTACT_BULK_ACTION_PIECE_SIZE} contacts of the selection after the cursor, each
   * changed as route 20 changes one contact — or, for a `delete`, up to
   * {@link CONTACT_BULK_DELETE_PIECE_SIZE} ids of its snapshot erased as the single delete erases
   * one (feat-audience CB3, CB6, AU-D34) — in one short commit.
   *
   * @remarks
   * Algorithm: one unit in the job's scope (the organization, and the acting user so the pause names
   * her): the account read back (gone → an empty last piece); the action row locked `FOR UPDATE` by
   * the job's `bulkActionToken` — a delete's always (its row holds its snapshot), a tag or pause
   * piece's with `RESUME_SWEEPS_ENABLED` (fix-dm-engine-hardening R11, CT1) — no longer `running`
   * (`done`, `failed`, or a delete restored in its grace window: `cancelled`,
   * feat-launch-ui-api-gaps 10-D4) → an empty last piece; a delete still before its `restore_until`
   * (`started_at` + {@link CONTACT_BULK_DELETE_GRACE_SECONDS}, the database clock, 10-D2) → nobody
   * erased, nothing committed, `graceRemainingMilliseconds` set so the job goes back to the queue;
   * its committed cursor replaces the job's, so a resumed or repeated piece
   * starts where the last commit ended and never redoes done work. A tag or pause piece
   * ({@link workBulkChangePiece}) re-reads the stored filter strictly and builds it by the audience
   * filter port (feat-audience CB1; `assignee=me` resolved on every piece for the acting user, CB2 —
   * an API key's selects nobody) — one that no longer reads, or names a reference that is gone,
   * fails the action and touches nobody (CBC3); the cursor's contact resolved (gone → from the
   * start: every change below is a no-op when already made); the piece locked in id order; then
   * per contact — `add_tag` (held in no case and under {@link CONTACT_TAGS_MAX_COUNT}; a contact at
   * the limit is left as she is — its tag spelled again under the account's tag add lock,
   * fix-lane-three-and-five-edge-cases CT1), `remove_tag` (held in any case — every such spelling
   * removed, CT2), `pause_automations` (not paused: the pause, the
   * acting user, every pause step with `contact_excluded`), `resume_automations` (paused). The tag
   * counts move once for the piece and one tag event is written per changed contact (3.B), as on
   * route 20. A `delete` ({@link workBulkDeletePiece}) never reads its filter: without its row or
   * its snapshot (one queued before the snapshot) it fails and erases nobody; else it erases the
   * snapshot's next ids that are still live ({@link eraseBulkDeletePiece}). With a row, the row's
   * cursor, `done_count` and `last_piece_at` (`done` on the last piece) in the same commit. A short
   * piece is the last — for the tag and pause actions also the named ids (one piece of at most
   * 500); a delete ends at its snapshot's end. A tag or pause job without a row (added before the
   * flag) follows its own cursor, as before. Failure modes: a database error rolls the piece back,
   * cursor included — the job's re-run finds the tag in place, the pause set or the contact erased
   * and writes nothing twice. Side effects: the contacts, the tag counts and events, the pause and
   * erasure steps' rows; the action row.
   */
  async applyBulkActionPiece({
    scope,
    input,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    input: ContactBulkActionPieceInput;
  }): Promise<ContactBulkActionPieceResult> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        const organizationId = organization.id;
        const channelAccountId = await this.contactRepository.findChannelAccountId({
          organizationId,
          channelAccountPublicId: input.channelAccountPublicId,
        });
        if (channelAccountId === null) {
          return { changedCount: 0, lastContactPublicId: null, isLastPiece: true };
        }
        // L-D41: a piece uses its row whenever one exists under its token — the tag routes' jobs
        // always write one; route 21 writes one only with RESUME_SWEEPS_ENABLED. A delete always
        // has a row (feat-audience). Looking the token up when it is present keeps both paths.
        const bulkAction =
          input.bulkActionToken !== undefined
            ? await this.bulkActionRepository.lockByToken({
                organizationId,
                token: input.bulkActionToken,
                deleteGraceSeconds: CONTACT_BULK_DELETE_GRACE_SECONDS,
              })
            : null;
        // Done, failed or cancelled (10-D4): nobody more; a delete in its grace window (10-D2):
        // nobody yet, the job goes back to the queue.
        const resultBeforeWork = pieceResultBeforeWork(bulkAction);
        if (resultBeforeWork !== null) return resultBeforeWork;
        const afterContactPublicId =
          bulkAction === null ? input.afterContactPublicId : bulkAction.cursor;
        const isDelete = input.action === 'delete';
        const work = isDelete
          ? await this.workBulkDeletePiece({
              organizationId,
              channelAccountId,
              bulkAction,
              afterContactPublicId,
            })
          : await this.workBulkChangePiece({
              organizationId,
              channelAccountId,
              input,
              afterContactPublicId,
            });
        if ('refusal' in work) {
          // The stored filter no longer reads (or names a reference that is gone), or a delete has
          // no snapshot: the action fails, nobody is touched — never a wider set (feat-audience CB1,
          // CBC3, AU-D34).
          if (bulkAction !== null) {
            await this.bulkActionRepository.markFailed({
              organizationId,
              bulkActionId: bulkAction.id,
            });
          }
          return {
            changedCount: 0,
            lastContactPublicId: afterContactPublicId,
            isLastPiece: true,
            ...(work.refusal === 'filter_unreadable'
              ? { isFilterUnreadable: true }
              : { isSnapshotMissing: true }),
          };
        }
        const result = {
          changedCount: work.changedCount,
          lastContactPublicId: work.lastContactPublicId ?? afterContactPublicId,
          isLastPiece: work.isLastPiece,
        };
        if (result.isLastPiece && input.action === 'rename_tag' && input.tag !== null) {
          await this.ports.tagCatalog?.deleteRenamedSourceRow({
            organizationId,
            channelAccountId,
            name: input.tag,
          });
        }
        if (bulkAction !== null) {
          await this.bulkActionRepository.commitPiece({
            organizationId,
            bulkActionId: bulkAction.id,
            cursor: result.lastContactPublicId,
            changedCount: result.changedCount,
            isLastPiece: result.isLastPiece,
          });
        }
        return result;
      },
    });
  }

  /** A bulk piece's cursor (`con_…`) as her internal id, erased included; `0` (the start) for none. */
  private async resolveBulkCursorContactId({
    organizationId,
    afterContactPublicId,
  }: {
    organizationId: number;
    afterContactPublicId: string | null;
  }): Promise<number> {
    if (afterContactPublicId === null) return 0;
    return (
      (await this.contactRepository.findIdByPublicId({
        organizationId,
        contactPublicId: afterContactPublicId,
      })) ?? 0
    );
  }

  /**
   * A tag or pause piece's work once its row is read (WC-36): the stored filter re-read
   * ({@link readStoredBulkFilter} — one that no longer reads refuses the piece, CBC3), the cursor's
   * contact resolved (gone → from the start: every change is a no-op when already made), then
   * {@link changeBulkPiece}.
   */
  private async workBulkChangePiece({
    organizationId,
    channelAccountId,
    input,
    afterContactPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    input: ContactBulkActionPieceInput;
    afterContactPublicId: string | null;
  }): Promise<BulkPieceWork | BulkPieceRefusal> {
    const filter = await this.readStoredBulkFilter({
      organizationId,
      channelAccountId,
      filter: input.filter,
      actorUserPublicId: input.actorUserPublicId,
      tagsAsStored: isTagRouteJob(input),
      startedAt: input.selectedAt === undefined ? undefined : new Date(input.selectedAt),
    });
    if (filter === 'unreadable') return { refusal: 'filter_unreadable' };
    const afterContactId = await this.resolveBulkCursorContactId({
      organizationId,
      afterContactPublicId,
    });
    return this.changeBulkPiece({
      selection: {
        organizationId,
        channelAccountId,
        contactPublicIds: input.contactPublicIds,
        filter,
        afterContactId,
      },
      input,
    });
  }

  /**
   * A delete piece's work once its row is read (feat-audience AU-D34): without its row or its
   * snapshot (a delete queued before the snapshot) it refuses — nobody is erased; else the cursor's
   * contact resolved and {@link eraseBulkDeletePiece}. The stored filter is never read.
   */
  private async workBulkDeletePiece({
    organizationId,
    channelAccountId,
    bulkAction,
    afterContactPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    bulkAction: ContactBulkActionLockedRow | null;
    afterContactPublicId: string | null;
  }): Promise<BulkPieceWork | BulkPieceRefusal> {
    if (bulkAction?.has_selected_contact_ids !== true) {
      return { refusal: 'snapshot_missing' };
    }
    const afterContactId = await this.resolveBulkCursorContactId({
      organizationId,
      afterContactPublicId,
    });
    return this.eraseBulkDeletePiece({
      organizationId,
      channelAccountId,
      bulkActionId: bulkAction.id,
      afterContactId,
    });
  }

  /**
   * A tag or pause piece (WC-36): up to {@link CONTACT_BULK_ACTION_PIECE_SIZE} contacts locked `FOR
   * NO KEY UPDATE`, each changed as route 20 changes one; the named ids are one piece.
   */
  private async changeBulkPiece({
    selection,
    input,
  }: {
    selection: Omit<ContactBulkPieceSelection, 'limit'>;
    input: ContactBulkActionPieceInput;
  }): Promise<BulkPieceWork> {
    const piece = await this.contactRepository.lockBulkPiece({
      ...selection,
      limit: CONTACT_BULK_ACTION_PIECE_SIZE,
    });
    const changedCount = await this.applyBulkChanges({
      organizationId: selection.organizationId,
      channelAccountId: selection.channelAccountId,
      input,
      piece,
    });
    return {
      changedCount,
      lastContactPublicId: piece.at(-1)?.public_id ?? null,
      isLastPiece: input.contactPublicIds !== null || piece.length < CONTACT_BULK_ACTION_PIECE_SIZE,
    };
  }

  /**
   * A bulk delete piece (feat-audience CB3, CB6, AU-D34): the next
   * {@link CONTACT_BULK_DELETE_PIECE_SIZE} ids of the row's snapshot after the cursor; of those, the
   * contacts still live and still of the organization and the account, locked `FOR UPDATE` (the
   * single erase's lock) — whether they match the filter now is never asked — each erased through
   * {@link eraseLockedContact}: her registered erasure steps join this unit through the pinned
   * context, as the pause steps do; then the account's tag counts lowered once, by the held tags
   * summed per tag (`{ tag, delta: −n }`), with `BILLING_PERIOD_COUNTERS_ENABLED` on or off. The
   * cursor is the last picked id's contact, erased or not, so the next piece starts past every id
   * this one read; a short pick is the snapshot's end — the last piece.
   */
  private async eraseBulkDeletePiece({
    organizationId,
    channelAccountId,
    bulkActionId,
    afterContactId,
  }: {
    organizationId: number;
    channelAccountId: number;
    bulkActionId: number;
    afterContactId: number;
  }): Promise<BulkPieceWork> {
    const picked = await this.bulkActionRepository.pickSelectedContacts({
      organizationId,
      bulkActionId,
      afterContactId,
      limit: CONTACT_BULK_DELETE_PIECE_SIZE,
    });
    const piece = await this.contactRepository.lockBulkDeletePiece({
      organizationId,
      channelAccountId,
      contactIds: picked.map((selected) => selected.id),
    });
    const removedCountByTag = new Map<string, number>();
    let erasedCount = 0;
    for (const contact of piece) {
      const heldTags = await this.eraseLockedContact({ organizationId, contact });
      if (heldTags === null) continue;
      erasedCount += 1;
      for (const tag of heldTags) {
        removedCountByTag.set(tag, (removedCountByTag.get(tag) ?? 0) + 1);
      }
    }
    if (removedCountByTag.size > 0) {
      await this.contactRepository.applyTagCountDeltas({
        organizationId,
        channelAccountId,
        deltas: [...removedCountByTag].map(([tag, removedCount]) => ({
          tag,
          delta: -removedCount,
        })),
      });
    }
    // A contact's row outlives her erase and her account (its key restricts), so the last picked id
    // has a public id; were none of the picked ids' rows there, the piece ends the chain rather than
    // read the same ids again.
    const lastContactPublicId =
      [...picked].reverse().find((selected) => selected.public_id !== null)?.public_id ?? null;
    return {
      changedCount: erasedCount,
      lastContactPublicId,
      isLastPiece: picked.length < CONTACT_BULK_DELETE_PIECE_SIZE || lastContactPublicId === null,
    };
  }

  /**
   * A bulk piece's stored filter (feat-audience CB1, CBC1): `null` = the named ids; otherwise the
   * wire filter re-read strictly and built by the audience filter port in stored mode — its SQL and
   * `q`, or `unreadable` when it no longer parses or names a reference that is gone. `assignee=me`
   * resolves on every piece for the action's acting user (CB2) — an API key's action selects nobody.
   */
  private async readStoredBulkFilter({
    organizationId,
    channelAccountId,
    filter,
    actorUserPublicId,
    tagsAsStored = false,
    startedAt,
  }: {
    organizationId: number;
    channelAccountId: number;
    filter: ContactBulkActionPieceInput['filter'];
    /** `usr_…` of the user who started the action; empty for an API key. */
    actorUserPublicId: string;
    /** A tag route's job ({@link isTagRouteJob}): `tags` as stored. */
    tagsAsStored?: boolean;
    /** When the action or export began — the day its day windows count back from; absent = now. */
    startedAt?: Date | undefined;
  }): Promise<ContactBulkFilterSql | null | 'unreadable'> {
    if (filter === null) return null;
    const read = readStoredContactFilter(filter);
    if (read === null) return 'unreadable';
    const filterSql = await this.buildFilterSql({
      organizationId,
      channelAccountId,
      filter: tagsAsStored ? { ...read, tagsAsStored: true } : read,
      field: null,
      userPublicId: actorUserPublicId,
      dayWindowAt: startedAt,
    });
    return filterSql.isReadable ? { where: filterSql.where, q: read.q } : 'unreadable';
  }

  /** One bulk piece's changes inside its unit (WC-36): each contact as on route 20; how many changed. */
  private async applyBulkChanges({
    organizationId,
    channelAccountId,
    input,
    piece,
  }: {
    organizationId: number;
    channelAccountId: number;
    input: ContactBulkActionPieceInput;
    piece: BulkActionPiece;
  }): Promise<number> {
    const { action, tag } = input;
    if (action === 'rename_tag') {
      const targetTag = input.targetTag ?? null;
      if (tag === null || targetTag === null) return 0;
      return this.applyBulkTagRenames({ organizationId, channelAccountId, tag, targetTag, piece });
    }
    if (action === 'add_tag' || action === 'remove_tag') {
      if (tag === null) return 0;
      return this.applyBulkTagChanges({
        organizationId,
        channelAccountId,
        action,
        tag,
        isAsStored: isTagRouteJob(input),
        piece,
      });
    }
    return this.applyBulkPauseChanges({ organizationId, input, piece });
  }

  /**
   * A bulk piece's tag add or removal (WC-36): the tags, their counts and the tag events. The add's
   * tag is spelled again under the account's tag add lock, so a save of another spelling made since
   * the click wins (fix-lane-three-and-five-edge-cases CT1, D11), and goes only to a contact that
   * holds it in no case; route 21's removal takes off every held tag equal to it ignoring case (CT2,
   * D12) and its spaces (C4), each spelling counted and recorded as it was held — a tag route's
   * delete (`isAsStored`, D13) only that name as stored, in any case: deleting `sale 2026` never
   * strips `sale  2026`, deleting `sale  2026` never strips `sale 2026`.
   */
  private async applyBulkTagChanges({
    organizationId,
    channelAccountId,
    action,
    tag,
    isAsStored,
    piece,
  }: {
    organizationId: number;
    channelAccountId: number;
    action: 'add_tag' | 'remove_tag';
    tag: string;
    /** A tag route's delete ({@link isTagRouteJob}): the removal compares the name as stored. */
    isAsStored: boolean;
    piece: BulkActionPiece;
  }): Promise<number> {
    const isAdd = action === 'add_tag';
    const spelledTag = isAdd
      ? ((await this.spellTagsForAccount({ organizationId, channelAccountId, names: [tag] }))[0] ??
        tag)
      : tag;
    const key = contactTagKey(spelledTag);
    // A tag route's delete takes off that catalog name as stored, in any case — `sale 2026` and
    // its look-alike `sale  2026` are two rows, each deleted alone (D13); route 21's removal goes
    // by the one key (CT2, D12, C4).
    const isStoredRemoval = !isAdd && isAsStored;
    const isThisTag = (held: string) =>
      isStoredRemoval ? held.toLowerCase() === tag.toLowerCase() : contactTagKey(held) === key;
    const changes = piece.flatMap((contact) => {
      const heldTags = contact.tags.filter(isThisTag);
      if (isAdd) {
        return heldTags.length === 0 && contact.tags.length < CONTACT_TAGS_MAX_COUNT
          ? [{ contact, tags: [...contact.tags, spelledTag], changedTags: [spelledTag] }]
          : [];
      }
      return heldTags.length === 0
        ? []
        : [
            {
              contact,
              tags: contact.tags.filter((held) => !isThisTag(held)),
              changedTags: heldTags,
            },
          ];
    });
    for (const change of changes) {
      await this.contactRepository.replaceTags({
        organizationId,
        contactId: change.contact.id,
        tags: change.tags,
      });
    }
    if (changes.length === 0) return 0;
    const deltaByTag = new Map<string, number>();
    for (const change of changes) {
      for (const changedTag of change.changedTags) {
        deltaByTag.set(changedTag, (deltaByTag.get(changedTag) ?? 0) + (isAdd ? 1 : -1));
      }
    }
    await this.contactRepository.applyTagCountDeltas({
      organizationId,
      channelAccountId,
      deltas: [...deltaByTag].map(([changedTag, delta]) => ({ tag: changedTag, delta })),
    });
    await this.ports.tagEventRecorder?.recordContactTagEvents({
      events: changes.flatMap((change) =>
        change.changedTags.map((changedTag) => ({
          organizationId,
          channelAccountId,
          contactId: change.contact.id,
          tag: changedTag,
          kind: isAdd ? ('added' as const) : ('removed' as const),
          source: 'owner' as const,
          sourceAutomationId: null,
          chainNumber: 0,
        })),
      ),
    });
    return changes.length;
  }

  /**
   * A `rename_tag` piece (feat-notifications-links-tags-and-inbox CG1, CG4, CG6): each contact
   * holding `tag` gets `targetTag` in its place — or just loses `tag` when she already holds
   * `targetTag`, so a tag is held once and a contact at 50 tags never goes over. The counts move by
   * the piece (`tag` down by every changed contact, `targetTag` up by those that did not hold it).
   * No tag event is written: a rename or merge must not start a `tag_added` automation (CG1). Only
   * a tag route queues it, so `tag` is compared exactly as stored, never by its key
   * (fix-lane-nine-edge-cases D13): renaming `sale 2026` leaves a held `sale  2026` as it is, and
   * the other way round. The case is exact too, so a new case of its own name (9-D6) on a contact
   * holding both cases renames the one and keeps the other.
   */
  private async applyBulkTagRenames({
    organizationId,
    channelAccountId,
    tag,
    targetTag,
    piece,
  }: {
    organizationId: number;
    channelAccountId: number;
    tag: string;
    targetTag: string;
    piece: BulkActionPiece;
  }): Promise<number> {
    const changed = piece.filter((contact) => contact.tags.includes(tag));
    let gainedCount = 0;
    for (const contact of changed) {
      const holdsTarget = contact.tags.includes(targetTag);
      if (!holdsTarget) gainedCount += 1;
      await this.contactRepository.replaceTags({
        organizationId,
        contactId: contact.id,
        tags: holdsTarget
          ? contact.tags.filter((held) => held !== tag)
          : contact.tags.map((held) => (held === tag ? targetTag : held)),
      });
    }
    if (changed.length === 0) return 0;
    await this.contactRepository.applyTagCountDeltas({
      organizationId,
      channelAccountId,
      deltas: [
        { tag, delta: -changed.length },
        ...(gainedCount === 0 ? [] : [{ tag: targetTag, delta: gainedCount }]),
      ],
    });
    return changed.length;
  }

  /**
   * The tag routes' job (feat-notifications-links-tags-and-inbox CG3–CG6, {@link ContactTagJobPort}),
   * inside the tag change's unit: counts the account's live contacts holding `tag` exactly as
   * stored — no cap (L-D27) — and, when any does, writes the job's action row under a fresh token
   * (always row-backed, L-D41), its selection marked `isTagRoute` (fix-lane-nine-edge-cases D13,
   * {@link isTagRouteJob}); `null` when no contact holds it.
   */
  async recordTagJob(input: {
    organizationId: number;
    organizationPublicId: string;
    channelAccountId: number;
    channelAccountPublicId: string;
    action: 'rename_tag' | 'remove_tag';
    tag: string;
    targetTag: string | null;
    actorUserPublicId: string;
  }): Promise<ContactTagPreparedJob | null> {
    const filter = tagHoldersFilter(input.tag);
    const filterSql = await this.readStoredBulkFilter({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      filter,
      actorUserPublicId: input.actorUserPublicId,
      tagsAsStored: true,
    });
    if (filterSql === 'unreadable' || filterSql === null) return null;
    const matchedCount = await this.contactRepository.countBulkSelection({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      contactPublicIds: null,
      filter: filterSql,
      cap: Number.MAX_SAFE_INTEGER,
    });
    if (matchedCount === 0) return null;
    const token = randomBytes(8).toString('hex');
    await this.bulkActionRepository.insert({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      publicId: generatePublicId('contactBulkAction'),
      token,
      action: input.action,
      tag: input.tag,
      targetTag: input.targetTag,
      selection: { contactPublicIds: null, filter, isTagRoute: true },
      selectedContactIds: null,
      actorUserPublicId: input.actorUserPublicId === '' ? null : input.actorUserPublicId,
    });
    return {
      organizationPublicId: input.organizationPublicId,
      channelAccountPublicId: input.channelAccountPublicId,
      token,
      action: input.action,
      tag: input.tag,
      targetTag: input.targetTag,
      actorUserPublicId: input.actorUserPublicId,
      matchedCount,
    };
  }

  /**
   * After the tag change's commit: enqueues its job's first piece under the row's token, marked
   * `isTagRoute` (D13, {@link ContactTagJobPort}). A failure is logged, not thrown — the row is the
   * outbox (L-D41): the resume duty re-adds it when it is on, and the row stops blocking changes
   * after 10 minutes.
   */
  async enqueueTagJob(job: ContactTagPreparedJob): Promise<void> {
    const queue = this.ports.bulkActionQueue;
    try {
      if (queue === undefined) throw bulkActionUnavailableError();
      await queue.enqueueContactBulkAction({
        organizationPublicId: job.organizationPublicId,
        channelAccountPublicId: job.channelAccountPublicId,
        action: job.action,
        tag: job.tag,
        targetTag: job.targetTag,
        contactPublicIds: null,
        filter: tagHoldersFilter(job.tag),
        isTagRoute: true,
        actorUserPublicId: job.actorUserPublicId,
        bulkActionToken: job.token,
      });
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: job.organizationPublicId,
          action: job.action,
          error_name: (error as Error | null)?.name,
        },
        'app.contact_tag.job_enqueue_failed',
      );
    }
  }

  /** A bulk piece's automation pause or resume (WC-36): the owner fields and the pause steps. */
  private async applyBulkPauseChanges({
    organizationId,
    input,
    piece,
  }: {
    organizationId: number;
    input: ContactBulkActionPieceInput;
    piece: BulkActionPiece;
  }): Promise<number> {
    const isPause = input.action === 'pause_automations';
    const changed = piece.filter((contact) => (contact.automations_off_at === null) === isPause);
    const actorUserId = isPause
      ? await this.organizationService.resolveUserInternalIdByPublicId(input.actorUserPublicId)
      : null;
    for (const contact of changed) {
      await this.contactRepository.updateOwnerFields({
        organizationId,
        contactId: contact.id,
        values: isPause
          ? { automations_off_at: serverDate(), automations_off_by_user_id: actorUserId }
          : { automations_off_at: null, automations_off_by_user_id: null },
      });
      if (isPause) {
        await this.runPauseSteps({
          organizationId,
          contactId: contact.id,
          reason: 'contact_excluded',
        });
      }
    }
    return changed.length;
  }

  /**
   * One account's tags with how many live contacts hold each (route 22, CT8, S7): most first, then
   * A→Z, up to `limit` — a tag no contact holds included with 0, so it comes last
   * (feat-launch-ui-api-gaps 9-D4).
   *
   * @remarks
   * Algorithm: one unit of work — the team check; the account read back inside the organization
   * (`404 channel_account_not_found`, CTQ1); one statement reading the account's tag rows
   * (`app.contact_tags`, each listed — 0 when nobody holds it) and the names its contacts hold —
   * `app.contact_tag_counts` plus the pending `app.contact_tag_count_deltas` (with
   * `BILLING_PERIOD_COUNTERS_ENABLED` a tag commit only appends a delta, folded within a minute —
   * fix-instagram-automation-test-run CT3), a name with no row at 0 or less left out — so a change
   * or a new tag shows at once, flag on or off (no cache: S7 replaces CT8's 60 s copy, P123); then
   * the tag catalog makes the rows a held name lacks and adds each tag's use. Failure modes: as
   * listed. Side effects: the catalog's on-demand rows.
   */
  async listContactTags({
    scope,
    channelAccountPublicId,
    limit,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    limit: number;
  }): Promise<ContactTagCountOutput[] | SerializedContactTagListEntry[]> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        const channelAccountId = await this.contactRepository.findChannelAccountId({
          organizationId: organization.id,
          channelAccountPublicId,
        });
        if (channelAccountId === null) throw channelAccountNotFoundError();
        const rows = await this.contactRepository.listTagCounts({
          organizationId: organization.id,
          channelAccountId,
          limit,
        });
        const catalog = this.ports.tagCatalog;
        if (catalog === undefined) return rows.map(serializeContactTagCount);
        const entries = await catalog.describeTagCounts({
          organizationId: organization.id,
          channelAccountId,
          counts: rows,
        });
        return entries.map(serializeContactTagListEntry);
      },
    });
  }

  /**
   * Erases one contact (route 23, CT11): locks the live contact, runs every registered erasure step,
   * then clears its personal data, deletes its activity row and lowers the account's tag counts —
   * all in one transaction. Returns the contact's public id for the controller's audit entry.
   *
   * @remarks
   * Algorithm: one unit of work — the team check (`422`), `SELECT … FOR UPDATE` of the live contact
   * (`404 contact_not_found`), then {@link eraseLockedContact} — the one erase body the bulk delete
   * shares (feat-audience CTC16): each step in registration order with `{ organizationId,
   * contactId, instagramUserId }` (4.B's run copies and cancels; 3.B's tag events and 6's waiting
   * messages register at their rows), the anonymising update — and the count deltas, −1 per held
   * tag. Failure modes: `404 contact_not_found` when absent, another organization's or already
   * erased (a repeat); a step that throws rolls everything back. Side effects: the contact rows, the
   * counts and the steps' writes. No restore: the data is gone.
   */
  async deleteContact({
    scope,
    contactPublicId,
  }: ContactDeleteInput): Promise<{ contactPublicId: string }> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
        const contact = await this.contactRepository.lockLiveByPublicId({
          organizationId: organization.id,
          contactPublicId,
        });
        if (contact === null) throw contactNotFoundError();
        const heldTags = await this.eraseLockedContact({
          organizationId: organization.id,
          contact,
        });
        if (heldTags === null) throw contactNotFoundError();
        await this.contactRepository.applyTagCountDeltas({
          organizationId: organization.id,
          channelAccountId: contact.channel_account_id,
          deltas: heldTags.map((tag) => ({ tag, delta: -1 })),
        });
        return { contactPublicId: contact.public_id };
      },
    });
  }

  /**
   * The one erase body (CT11, feat-audience CTC16, CB3) of the single delete and the bulk delete
   * piece, on a live contact the caller locked `FOR UPDATE` in its unit: every registered erasure
   * step in registration order, then the anonymising update and the activity row's delete. Answers
   * the tags she held — the caller lowers the tag counts (−1 each on the single delete, summed per
   * piece in bulk, CB6) — or `null` when she has no provider id or was already erased (nothing
   * written; the single delete answers `404`, a bulk piece passes over her).
   */
  private async eraseLockedContact({
    organizationId,
    contact,
  }: {
    organizationId: number;
    contact: ErasableContact;
  }): Promise<readonly string[] | null> {
    const instagramUserId = contact.instagram_user_id;
    if (instagramUserId === null) return null;
    for (const erasureStep of this.erasureSteps) {
      await erasureStep({ organizationId, contactId: contact.id, instagramUserId });
    }
    const erased = await this.contactRepository.erase({ organizationId, contactId: contact.id });
    return erased === null ? null : contact.tags;
  }

  /**
   * The engagement counts read from stored rows for each contact (feat-audience CT10, CTC13, AU-D13)
   * — the detail's `counts` and, batched, the export's columns — inside the caller's unit of work.
   *
   * @remarks
   * Algorithm: two grouped counts over the given contacts — her stored runs, every status
   * (`ContactRepository.countAutomationRunsByContact`, `idx_automation_runs_contact`), and the
   * messages sent to her through the `messagesSentCounter` port (the app-level inbox reader,
   * AU-A9); every contact id given answers both, `0` when there is nothing (never null). Failure
   * modes: a database error propagates to the caller's unit. Side effects: none — read only.
   * Notes: read at request time, so both shrink as their rows age out (runs after about 3–6
   * months, messages after 12 — accepted by AU-D13); `comments` is her row's `comment_count`, not
   * read here (AU-A23).
   */
  async readEngagementCounts({
    organizationId,
    contactIds,
  }: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<ReadonlyMap<number, ContactEngagementCounts>> {
    if (contactIds.length === 0) return new Map();
    const runCounts = await this.contactRepository.countAutomationRunsByContact({
      organizationId,
      contactIds,
    });
    const messagesSent =
      (await this.ports.messagesSentCounter?.({ organizationId, contactIds })) ??
      new Map<number, number>();
    return new Map(
      contactIds.map((contactId) => [
        contactId,
        {
          messagesSent: messagesSent.get(contactId) ?? 0,
          automationsTriggered: runCounts.get(contactId) ?? 0,
        },
      ]),
    );
  }

  /**
   * RC-7's filter check, inside the caller's unit (feat-audience CE1): the export's `filter` read as
   * the bulk routes read theirs — the flat filters and the `conditions` tree built by the audience
   * filter port with `assignee=me` for the caller.
   *
   * @remarks
   * Failure modes: `400` at `body.filter…` on a tree error or a reference that is not the account's
   * (another account's automation or property); a missing filter port is a wiring error. Side
   * effects: none — the SQL is built, never run.
   */
  async checkExportFilter({
    organizationId,
    channelAccountId,
    filter,
    userPublicId,
  }: {
    organizationId: number;
    channelAccountId: number;
    filter: NonNullable<ContactSelection['filter']>;
    /** `usr_…` of the requester. */
    userPublicId: string;
  }): Promise<void> {
    await this.buildRequestFilterWhere({
      organizationId,
      channelAccountId,
      filter: readContactFilter(filter),
      field: 'body.filter',
      userPublicId,
    });
  }

  /**
   * One page of the CSV export's build (feat-audience CE4, CE5, WC-5), inside the caller's unit: up
   * to `limit` live contacts of the account after `afterContactId`, in internal-key order, with her
   * engagement counts — or `unreadable` when the stored filter no longer reads.
   *
   * @remarks
   * - **Algorithm:** the stored filter re-read strictly and built by the audience filter port in
   *   stored mode, `assignee=me` for the requester on every page (as a bulk piece, CB1, CB2 — a
   *   requester gone selects nobody); the page through `ContactRepository.listExportPage` (the
   *   named ids, the filter and `q`, or the whole account — the list's set); then
   *   {@link readEngagementCounts} for the page's contacts (`comments` is her `comment_count`).
   * - **Failure modes:** `unreadable` for a filter that no longer parses or names a reference that
   *   is gone — never a wider set; a database error propagates to the caller's unit.
   * - **Side effects:** none — read only.
   * - **Notes:** `messages_sent` reads every stored message of the page's contacts' conversations
   *   (12 months) — the page size bounds that read.
   */
  async readExportPage({
    organizationId,
    channelAccountId,
    selection,
    requestedAt,
    requesterUserPublicId,
    afterContactId,
    limit,
  }: {
    organizationId: number;
    channelAccountId: number;
    selection: ContactSelection;
    /** When the export was asked for — the day the filter's day windows count back from. */
    requestedAt: Date;
    /** `usr_…` of the requester; empty when that user is gone. */
    requesterUserPublicId: string;
    afterContactId: number;
    limit: number;
  }): Promise<ContactExportPage | 'unreadable'> {
    const filter = await this.readStoredBulkFilter({
      organizationId,
      channelAccountId,
      filter: selection.filter,
      actorUserPublicId: requesterUserPublicId,
      startedAt: requestedAt,
    });
    if (filter === 'unreadable') return 'unreadable';
    const records = await this.contactRepository.listExportPage({
      organizationId,
      channelAccountId,
      contactPublicIds: selection.contactPublicIds,
      filter,
      afterContactId,
      limit,
    });
    const counts = await this.readEngagementCounts({
      organizationId,
      contactIds: records.map((record) => record.id),
    });
    return {
      contacts: records.map((record) => ({
        ...record,
        messagesSent: counts.get(record.id)?.messagesSent ?? 0,
        automationsTriggered: counts.get(record.id)?.automationsTriggered ?? 0,
      })),
      lastContactId: records.at(-1)?.id ?? null,
    };
  }

  /** The Contact detail of a live contact, inside the caller's unit (`404 contact_not_found`). */
  private async readDetail({
    organizationId,
    contactPublicId,
  }: {
    organizationId: number;
    contactPublicId: string;
  }): Promise<ContactDetailOutput> {
    const row = await this.contactRepository.findDetailByPublicId({
      organizationId,
      contactPublicId,
    });
    if (row === null) throw contactNotFoundError();
    const engagementCounts = await this.readEngagementCounts({
      organizationId,
      contactIds: [row.id],
    });
    const counts = engagementCounts.get(row.id);
    const conversation =
      (await this.ports.conversationSummaryReader?.({ organizationId, contactId: row.id })) ?? null;
    const linkClicks = await this.readLinkClicks({ organizationId, contactIds: [row.id] });
    const pausedBy = row.automations_off_by_user_id;
    const userPublicIds =
      pausedBy === null
        ? new Map<number, string>()
        : await this.organizationService.resolveUserPublicIdsByInternalIds([pausedBy]);
    const propertyValues = await this.readPropertyValues({ organizationId, contactIds: [row.id] });
    return serializeContactDetail({
      contact: {
        ...row,
        messages_sent: counts?.messagesSent ?? 0,
        automations_triggered: counts?.automationsTriggered ?? 0,
        instagram_conversation_public_id: conversation?.public_id ?? null,
        instagram_conversation_state: conversation?.state ?? null,
        instagram_conversation_taken_by: conversation?.taken_by ?? null,
        instagram_conversation_unread_count: conversation?.unread_count ?? null,
        instagram_conversation_last_message_at: conversation?.last_message_at ?? null,
      },
      automations_paused_by_user_public_id:
        pausedBy === null ? null : (userPublicIds.get(pausedBy) ?? null),
      now: serverDate(),
      link_clicks: linkClicks.get(row.id) ?? 0,
      properties: propertyValues.get(row.id),
    });
  }

  /** The page's `counts.link_clicks` by contact id (BT3) — one batched read, inside the caller's unit. */
  private async readLinkClicks(input: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<ReadonlyMap<number, number>> {
    if (this.ports.linkClickCounter === undefined || input.contactIds.length === 0) {
      return new Map();
    }
    return this.ports.linkClickCounter(input);
  }

  /**
   * The contacts' set custom property values through the property port (feat-audience CT15) — one
   * query for the whole page; an empty map without contacts or without the port (a unit test).
   */
  private async readPropertyValues({
    organizationId,
    contactIds,
  }: {
    organizationId: number;
    contactIds: readonly number[];
  }): Promise<ReadonlyMap<number, Readonly<Record<string, ContactPropertyValueOutput>>>> {
    if (contactIds.length === 0 || this.ports.propertyValues === undefined) return new Map();
    return this.ports.propertyValues.listValuesForContacts({ organizationId, contactIds });
  }

  /**
   * Route 20's `properties` (feat-audience CT16) through the property port, in the caller's unit:
   * `true` when a value changed; nothing is read when none was sent.
   */
  private async writePropertyValues({
    caller,
    contact,
    values,
  }: {
    caller: ContactCaller;
    /** The live contact, locked by the caller. */
    contact: ContactRow;
    values: ContactUpdateInput['properties'];
  }): Promise<boolean> {
    if (values === undefined) return false;
    const { changedKeys } = await this.requirePropertyValues().setContactValues({
      organizationId: contact.organization_id,
      channelAccountId: contact.channel_account_id,
      contactId: contact.id,
      values,
      updatedByUserId: await this.organizationService.resolveUserInternalIdByPublicId(
        caller.userPublicId,
      ),
    });
    return changedKeys.length > 0;
  }

  /** The property port for a PATCH `properties` (feat-audience CT16); a missing port is a wiring error. */
  private requirePropertyValues(): ContactPropertyValuesPort {
    if (this.ports.propertyValues === undefined) {
      throw new Error('contact: the property values port is not wired');
    }
    return this.ports.propertyValues;
  }

  /**
   * The filter's SQL through the audience filter port (feat-audience CTC4), inside the caller's unit:
   * `field` is the request path (`querystring`, `body.filter`) or `null` for a stored bulk filter;
   * `assignee=me` first resolves `userPublicId`'s active membership (CT4, CB2). A missing port is a
   * wiring error.
   */
  private async buildFilterSql({
    organizationId,
    channelAccountId,
    filter,
    field,
    userPublicId,
    dayWindowAt,
  }: {
    organizationId: number;
    channelAccountId: number;
    filter: ContactFilter;
    field: string | null;
    /** `usr_…` of the caller (or the bulk action's acting user); empty for an API key. */
    userPublicId: string;
    dayWindowAt?: Date | undefined;
  }): Promise<ContactFilterSql> {
    const port = this.ports.audienceFilter;
    if (port === undefined) throw new Error('contact: the audience filter port is not wired');
    const callerMembershipId =
      filter.assignee === 'me'
        ? await this.findCallerMembershipId({ organizationId, userPublicId })
        : null;
    return port.buildContactFilterSql({
      organizationId,
      channelAccountId,
      filter,
      field,
      callerMembershipId,
      dayWindowAt,
    });
  }

  /**
   * The caller's active membership for `assignee=me` (feat-audience CT4): `null` for an API key (no
   * user) or a user without one. A missing resolver port is a wiring error.
   */
  private async findCallerMembershipId({
    organizationId,
    userPublicId,
  }: {
    organizationId: number;
    userPublicId: string;
  }): Promise<number | null> {
    if (userPublicId === '') return null;
    const resolver = this.ports.callerMembershipResolver;
    if (resolver === undefined) {
      throw new Error('contact: the caller membership resolver port is not wired');
    }
    return resolver({ organizationId, userPublicId });
  }

  /**
   * A request's filter as its `WHERE` part (`undefined` = no filter): the port answers a bad tree or
   * a foreign reference with a 400 at `field`, so an unreadable answer here is a wiring error —
   * thrown, never read as "no filter" (the selection never widens, feat-audience CB1).
   */
  private async buildRequestFilterWhere(options: {
    organizationId: number;
    channelAccountId: number;
    filter: ContactFilter;
    field: string;
    /** `usr_…` of the caller; empty for an API key. */
    userPublicId: string;
  }): Promise<ContactFilterWhere> {
    const filterSql = await this.buildFilterSql(options);
    if (!filterSql.isReadable) {
      throw new Error('contact: the audience filter port read a request filter as unreadable');
    }
    return filterSql.where;
  }

  /**
   * The tags to add as the account spells them (feat-launch-ui-api-gaps 9-D5, 9-Q2): each name
   * normalized and two spellings of one name kept once, the first (fix-lane-three-and-five-edge-cases
   * CT1, D11), then mapped through the tag catalog to the account's tag of the same name in any
   * case — so "vip" lands as "VIP" and no count hides behind a name with no row. The catalog takes
   * the account's tag add lock (the one the tag create takes) and reads the spelling under it, so
   * two saves at once of "Sale" and "SALE" store one spelling: the second reads the first's. In the
   * caller's unit (on the job's handle when given); a caller that changes contacts locks them first,
   * so the contact row locks always come before this lock, which is held to the unit's end.
   * `lockAdds: false` reads without it — only for a spelling read again under it before it is
   * stored (the bulk `add_tag`'s click; its pieces re-spell). Without the catalog port the names are
   * only normalized.
   */
  private async spellTagsForAccount({
    organizationId,
    channelAccountId,
    names,
    databaseHandle,
    lockAdds = true,
  }: {
    organizationId: number;
    channelAccountId: number;
    names: readonly string[];
    databaseHandle?: WorkerDatabaseHandle;
    lockAdds?: boolean;
  }): Promise<string[]> {
    const normalized = spellContactTags({ names, spellings: new Map() });
    const catalog = this.ports.tagCatalog;
    if (catalog === undefined || normalized.length === 0) return normalized;
    const spellings = await catalog.resolveTagSpellings({
      organizationId,
      channelAccountId,
      names: normalized,
      lockAdds,
      ...(databaseHandle === undefined ? {} : { databaseHandle }),
    });
    return spellContactTags({ names: normalized, spellings });
  }

  /**
   * One contact's tag change in the caller's unit: the account's tag counts moved (S7) and one event
   * per tag handed to the tag-event port (3.B — `ContactTagEventService`, in the same unit).
   */
  private async recordTagChanges({
    contact,
    added,
    removed,
    source,
    sourceAutomationId,
    chainNumber,
    databaseHandle,
  }: {
    contact: Pick<ContactRow, 'id' | 'organization_id' | 'channel_account_id'>;
    added: readonly string[];
    removed: readonly string[];
    source: ContactTagChangeEvent['source'];
    sourceAutomationId: number | null;
    chainNumber: number;
    databaseHandle?: WorkerDatabaseHandle;
  }): Promise<void> {
    if (added.length === 0 && removed.length === 0) return;
    const repository =
      databaseHandle === undefined
        ? this.contactRepository
        : createWorkerContactRepository(databaseHandle);
    await repository.applyTagCountDeltas({
      organizationId: contact.organization_id,
      channelAccountId: contact.channel_account_id,
      deltas: tagCountDeltas({ added, removed }),
    });
    const toEvent = ({
      tag,
      kind,
    }: {
      tag: string;
      kind: ContactTagChangeEvent['kind'];
    }): ContactTagChangeEvent => ({
      organizationId: contact.organization_id,
      channelAccountId: contact.channel_account_id,
      contactId: contact.id,
      tag,
      kind,
      source,
      sourceAutomationId,
      chainNumber,
    });
    await this.ports.tagEventRecorder?.recordContactTagEvents({
      events: [
        ...added.map((tag) => toEvent({ tag, kind: 'added' })),
        ...removed.map((tag) => toEvent({ tag, kind: 'removed' })),
      ],
      ...(databaseHandle === undefined ? {} : { databaseHandle }),
    });
  }

  /** Every registered pause step, in registration order, inside the caller's unit (CTC4). */
  private async runPauseSteps(input: {
    organizationId: number;
    contactId: number;
    reason: ContactPauseReason;
    databaseHandle?: WorkerDatabaseHandle;
  }): Promise<void> {
    for (const pauseStep of this.pauseSteps) {
      await pauseStep(input);
    }
  }

  /**
   * Creates the contact of one processed comment, DM, story reply or button click, or touches the
   * live one (2.10, CT13) — says whether this event created it, so sub-domain 4 reads the Instagram
   * profile for a new contact only (CQ3).
   *
   * @remarks
   * Algorithm: one upsert on `(organization_id, channel_account_id, instagram_user_id)` on the
   * job's handle, then one on its activity row (S5): a new contact's first-seen and last-message
   * times are the event's; an existing one takes the event's username when it carries one and moves
   * its message times forward (`greatest`); every kind but `comment` also moves
   * `last_direct_message_received_at`. Failure
   * modes: throws on an Instagram user id that is not digits (a caller bug). Side effects: one
   * insert or update; a new contact also adds `new_contacts` to the account's day through the
   * `dayCounts` port (feat-instagram-insights AN1). An erased contact is never matched — its
   * Instagram user id is gone (CT9).
   */
  async recordContactInteraction(
    input: RecordContactInteractionInput,
  ): Promise<ContactInteractionResult> {
    if (!INSTAGRAM_ID_REGEX.test(input.instagramUserId)) {
      throw new Error('recordContactInteraction: the Instagram user id must be digits only');
    }
    const { contact, isInserted } = await createWorkerContactRepository(
      input.databaseHandle,
    ).upsertInteraction({
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      instagramUserId: input.instagramUserId,
      username: normalizeContactUsername(input.username),
      occurredAt: input.occurredAt,
      isDirectMessage: input.interactionKind !== CONTACT_INTERACTION_KIND.COMMENT,
    });
    if (isInserted) {
      // A new contact counts once, in the commit that creates her (feat-instagram-insights AN1).
      await this.ports.dayCounts?.({
        databaseHandle: input.databaseHandle,
        organizationId: input.organizationId,
        channelAccountId: input.channelAccountId,
        contactId: contact.id,
        counts: { new_contacts: 1 },
      });
    }
    return { contact, isNewContact: isInserted };
  }

  /**
   * The inbound seam's front door for contacts (routes-final § 3.A.10, CT18, WH27): one saved event
   * of a person, from any channel's intake — find or create her, her interaction and window, then
   * the kind's own counter. Answers her contact, whether this event created her and whether it is
   * her first message.
   *
   * @remarks
   * Algorithm: on the intake's handle (the event's one transaction, WH12) — the interaction upsert
   * ({@link recordContactInteraction}: a `comment` / `live_comment` / `mention` moves only the last
   * message time, every other kind also opens her window, a `reaction` only refreshes it); then a
   * comment adds to her comment count (a `mention` adds nothing more — change-instagram-ux-polish
   * MN2; a past-comments re-check (`isRecheck`) of a contact who already existed adds nothing either
   * — fix-lane-seven-edge-cases NA3, #19), a story reply or story mention moves `last_story_activity_at`, and a chat
   * message kind (`message`, `story_reply`, `story_mention`, `shared_post`, `referral`,
   * `starter_question`) sets `first_message_at` once. `isFirstMessage` — the welcome may start — is
   * read here, never settled: a typed DM still answers a waiting run first, so the run engine settles
   * it ({@link closeContactWelcome}, bug 46). Failure modes: throws on a person id that is
   * not digits (a caller bug). Side effects: the contact and its activity row. Contacts import no
   * channel sub-domain (CTC12): the kind is the seam's, never the channel's own.
   */
  async recordInboundContactEvent(
    input: RecordInboundContactEventInput,
  ): Promise<InboundContactEventResult> {
    const isComment = input.kind === 'comment' || input.kind === 'live_comment';
    const recorded = await this.recordContactInteraction({
      databaseHandle: input.databaseHandle,
      organizationId: input.organizationId,
      channelAccountId: input.channelAccountId,
      instagramUserId: input.providerUserId,
      username: input.username,
      occurredAt: input.occurredAt,
      // A mention is public like a comment: no chat window (MN2).
      interactionKind:
        isComment || input.kind === 'mention'
          ? CONTACT_INTERACTION_KIND.COMMENT
          : CONTACT_INTERACTION_KIND.DIRECT_MESSAGE,
    });
    const key = {
      databaseHandle: input.databaseHandle,
      organizationId: input.organizationId,
      contactId: recorded.contact.id,
      occurredAt: input.occurredAt,
    };
    let contact: ContactRow | null = recorded.contact;
    // A re-check of a comment already counted adds nothing — unless it is the event that made her
    // (an erased contact starts afresh, CT9) (fix-lane-seven-edge-cases NA3, #19).
    const isCountedComment = isComment && (input.isRecheck !== true || recorded.isNewContact);
    if (isCountedComment) contact = await this.recordContactComment(key);
    if (input.kind === 'story_reply' || input.kind === 'story_mention') {
      contact = await this.recordContactStoryActivity(key);
    }
    const isChatMessage = INBOUND_CHAT_MESSAGE_KINDS.has(input.kind);
    const isFirstInChat = isChatMessage && recorded.contact.first_message_at === null;
    if (isFirstInChat) contact = await this.recordContactFirstMessage(key);
    // The welcome waits for her first typed DM: a story reply, a mention or a tap answered by another
    // automation before it leaves the welcome due (bug 46).
    const isFirstMessage =
      isChatMessage &&
      recorded.contact.welcome_closed_at === null &&
      (isFirstInChat || input.isTypedMessage === true);
    return { ...recorded, contact: contact ?? recorded.contact, isFirstMessage, isFirstInChat };
  }

  /**
   * Intake's first lock of an event (WH26, the inbound seam): her live contact on this account,
   * `FOR UPDATE`, before the event is marked — two intake jobs of one person queue on it, and an
   * erase that holds her goes first (the event then starts her afresh, CT9 — or, with
   * `SCALED_SWEEPS_ENABLED`, is skipped `erased` when it happened before the erase, WH6). Answers
   * her live contact's id, or `null` when she has none.
   *
   * @remarks
   * Algorithm: one locking read on the intake's handle. Failure modes: none of its own. Side
   * effects: the row lock until the transaction ends.
   */
  async lockInboundContact({
    databaseHandle,
    organizationId,
    channelAccountId,
    providerUserId,
  }: ContactWorkerTarget & {
    channelAccountId: number;
    providerUserId: string;
  }): Promise<number | null> {
    return createWorkerContactRepository(databaseHandle).lockLiveIdByInstagramUserId({
      organizationId,
      channelAccountId,
      instagramUserId: providerUserId,
    });
  }

  /**
   * Saves what one Instagram profile read or follow check found (2.10, CQ3) on a live contact: the
   * fields given — username, full name, picture, followers — a follow answer with its check time,
   * and whether the account follows her (feat-audience CT11). Returns the contact, or `null` once
   * erased.
   *
   * @remarks
   * Algorithm: the given fields normalised (a username never blanked, a picture only on
   * `https://`, a count only when a whole number ≥ 0, `is_followed_by_account` only on a `true` /
   * `false` — never blanked when Meta says nothing), then one guarded update; nothing given → the
   * live contact as is. Failure modes: none of its own. Side effects: one update.
   */
  async recordContactProfile({
    databaseHandle,
    organizationId,
    contactId,
    profile,
    checkedAt,
  }: ContactWorkerKey & {
    profile: ContactProfileInput;
    checkedAt: Date;
  }): Promise<ContactRow | null> {
    const repository = createWorkerContactRepository(databaseHandle);
    const values = toContactProfileValues({ profile, checkedAt });
    if (Object.keys(values).length === 0) {
      return repository.findLiveById({ organizationId, contactId });
    }
    return repository.updateProfile({ organizationId, contactId, values });
  }

  /**
   * Saves the email a contact typed (the email step, 2.10, CT10) — or answers `invalid` so the run
   * asks again; `null` once the contact is erased.
   *
   * @remarks
   * Algorithm: the live contact first (`null` when erased); `normalizeContactEmail` (trimmed, lower
   * case, the real-world shape — labels, ending, lengths, no stray dot; plus addresses accepted); a
   * valid one saved with its time in one guarded update. Failure modes: none of its own. Side
   * effects: one update.
   */
  async recordContactEmail({
    databaseHandle,
    organizationId,
    contactId,
    email,
    collectedAt,
  }: ContactWorkerKey & {
    email: string;
    collectedAt: Date;
  }): Promise<ContactCollectedValueResult | null> {
    const repository = createWorkerContactRepository(databaseHandle);
    if ((await repository.findLiveById({ organizationId, contactId })) === null) return null;
    const normalized = normalizeContactEmail(email);
    if (normalized === null) return { outcome: 'invalid' };
    const contact = await repository.recordEmail({
      organizationId,
      contactId,
      email: normalized,
      collectedAt,
    });
    return contact === null ? null : { outcome: 'saved', contact };
  }

  /**
   * Notes, after the caller's commit, that a contact of the account left her email or phone — the
   * grouped "new contact details" note (feat-instagram-dm-sending UN13, WC-63): notify adds one
   * delayed note per account and hour.
   *
   * @remarks
   * Algorithm: the account's public id in the caller's unit, then notify's `noteContactDetailsLeft`
   * through `runEnqueueAfterCommit`. Failure modes: an enqueue failure is logged and dropped (the
   * note is a convenience; the contact's time is saved). Side effects: one read; one BullMQ job.
   */
  async noteContactDetailsLeft({
    databaseHandle,
    scope,
    organizationId,
    channelAccountId,
    at,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    at: Date;
  }): Promise<void> {
    const account = await createWorkerChannelAccountRepository(databaseHandle).findById({
      organizationId,
      channelAccountId,
    });
    if (account === null) return;
    await runEnqueueAfterCommit(async () => {
      try {
        await noteContactDetailsLeft({
          organizationPublicId: scope.organizationPublicId,
          channelAccountPublicId: account.public_id,
          at,
        });
      } catch (error) {
        logger.warn(
          {
            organizationPublicId: scope.organizationPublicId,
            channelAccountPublicId: account.public_id,
            errorName: error instanceof Error ? error.name : typeof error,
          },
          'app.contact.details_note_failed',
        );
      }
    });
  }

  /**
   * The grouped note's count (feat-instagram-dm-sending UN1, UN13) — the app's side of notify's
   * `NotificationContactDetailsPort`: the account's live contacts whose email or phone was saved in
   * `[since, until]`, and the account's username for the copy.
   *
   * @remarks
   * Algorithm: in the given organization scope (joining the job's unit): the organization, the live
   * account by public id, one count. Failure modes: read errors propagate. Side effects: none.
   * Notes: `null` when the organization or the account is gone (revoked).
   */
  async countContactsWithDetailsLeft({
    scope,
    channelAccountPublicId,
    since,
    until,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    channelAccountPublicId: string;
    since: Date;
    until: Date;
  }): Promise<{ count: number; username: string } | null> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.findOrganizationByPublicId(
          scope.organizationPublicId,
        );
        if (!organization) return null;
        const account = await new ChannelAccountRepository().findByPublicId({
          organizationId: organization.id,
          channelAccountPublicId,
        });
        if (account === null || account.connection_status === CHANNEL_ACCOUNT_STATUS.REVOKED) {
          return null;
        }
        const count = await this.contactRepository.countWithDetailsLeftBetween({
          organizationId: organization.id,
          channelAccountId: account.id,
          since,
          until,
        });
        return { count, username: dropLeadingAt(account.display_name) };
      },
    });
  }

  /**
   * Saves the phone number a contact typed (the phone step, 2.10, CT10) — or answers `invalid` so
   * the run keeps waiting; `null` once the contact is erased.
   *
   * @remarks
   * Algorithm: the live contact first (`null` when erased); spaces, dashes, dots and brackets
   * dropped, a leading `+` kept, then an optional `+` and 10–15 digits; a valid one saved with its
   * time in one guarded update. Failure modes: none of its own. Side effects: one update.
   */
  async recordContactPhone({
    databaseHandle,
    organizationId,
    contactId,
    phone,
    collectedAt,
  }: ContactWorkerKey & {
    phone: string;
    collectedAt: Date;
  }): Promise<ContactCollectedValueResult | null> {
    const repository = createWorkerContactRepository(databaseHandle);
    if ((await repository.findLiveById({ organizationId, contactId })) === null) return null;
    const normalized = normalizeContactPhone(phone);
    if (normalized === null) return { outcome: 'invalid' };
    const contact = await repository.recordPhone({
      organizationId,
      contactId,
      phone: normalized,
      collectedAt,
    });
    return contact === null ? null : { outcome: 'saved', contact };
  }

  /**
   * Adds a run's tags to a live contact (the tag step, 3.A.10, CT9): the ones it does not hold yet,
   * in order, up to 50 — past 50 a new tag is dropped and logged, and the run still completes. Moves
   * the account's tag counts and hands one tag event per added tag to the tag-event port (`source`
   * `automation`) in the same unit. Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: the live contact locked `FOR NO KEY UPDATE` first, then each new tag mapped to the
   * account's spelling of it in any case (feat-launch-ui-api-gaps 9-D5, on the job's handle — under
   * the account's tag add lock, taken after the contact's row lock as every tag add takes it,
   * fix-lane-three-and-five-edge-cases CT1), then
   * its tags read from that locked row and merged in memory (`mergeContactTags`), then one guarded
   * update when a tag was
   * added, the counts (S7) and the events (3.B, R11). The lock is the one the owner's change (routes
   * 20, 21) and a bulk piece take, so a tag change made meanwhile commits first and is merged, never
   * overwritten (B-03); another run of the same account cannot race it (D15). The run's update took
   * this row lock at this point already, so the lock order is unchanged. Route 23's erase
   * (`FOR UPDATE`) wins: the step then gets `null` and writes nothing. Failure modes: none of its
   * own — never fails the run. Side effects: the row lock, one update, the counts, the events; one
   * warning log line (counts and public ids only) when tags were dropped.
   */
  async addContactTags({
    databaseHandle,
    organizationId,
    contactId,
    tags,
    sourceAutomationId = null,
    chainNumber = 0,
  }: ContactWorkerKey & {
    tags: readonly string[];
    /** The automation of the tag step (`source_automation_id`). */
    sourceAutomationId?: number | null;
    /** How many tag starts led here (3.B's chain number). */
    chainNumber?: number;
  }): Promise<ContactRow | null> {
    const repository = createWorkerContactRepository(databaseHandle);
    const contact = await repository.lockLiveById({
      organizationId,
      contactId,
      strength: 'no key update',
    });
    if (contact === null) return null;
    // 9-D5: the account's spelling of each tag ("vip" → "VIP"), read on the job's handle.
    const spelled = await this.spellTagsForAccount({
      organizationId,
      channelAccountId: contact.channel_account_id,
      names: tags,
      databaseHandle,
    });
    const merged = mergeContactTags({ heldTags: contact.tags, newTags: spelled });
    if (merged.droppedTags.length > 0) {
      logger.warn(
        { contactPublicId: contact.public_id, droppedTagCount: merged.droppedTags.length },
        'app.contact.tags_dropped_over_limit',
      );
    }
    if (merged.addedTags.length === 0) return contact;
    const updated = await repository.replaceTags({ organizationId, contactId, tags: merged.tags });
    if (updated === null) return null;
    await this.recordTagChanges({
      contact,
      added: merged.addedTags,
      removed: [],
      source: 'automation',
      sourceAutomationId,
      chainNumber,
      databaseHandle,
    });
    return updated;
  }

  /**
   * Records a DM sent to a live contact (2.10): `last_message_sent_at` moves forward to `sentAt`
   * (`greatest`) — the 24-hour opening-DM rule reads it. Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one guarded update. Failure modes: none of its own. Side effects: one update.
   */
  async recordContactMessageSent({
    databaseHandle,
    organizationId,
    contactId,
    sentAt,
  }: ContactWorkerKey & { sentAt: Date }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).recordMessageSent({
      organizationId,
      contactId,
      sentAt,
    });
  }

  /**
   * Her stop word (CT6, D49): `opted_out_at` set (her latest stop word kept) and, in the same unit, every
   * pause step with reason `opted_out` — her waiting messages `skipped`, her open runs `cancelled`.
   * Called by intake (sub-domain 5) on the job's handle. Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one guarded update, then the steps. Failure modes: a step that throws rolls the
   * unit back. Side effects: the update and the steps' writes. No route sets or clears it (AC-5.10).
   */
  async recordContactOptOut({
    databaseHandle,
    organizationId,
    contactId,
    optedOutAt,
  }: ContactWorkerKey & { optedOutAt: Date }): Promise<ContactRow | null> {
    const contact = await createWorkerContactRepository(databaseHandle).setOptedOut({
      organizationId,
      contactId,
      at: optedOutAt,
    });
    if (contact === null) return null;
    await this.runPauseSteps({ organizationId, contactId, reason: 'opted_out', databaseHandle });
    return contact;
  }

  /**
   * Clears her opt-out (CT6) — only intake calls it, on her own new action of the kinds D49 lists,
   * in the commit that starts that run. Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one guarded update. Failure modes: none of its own. Side effects: one update.
   */
  async clearContactOptOut({
    databaseHandle,
    organizationId,
    contactId,
  }: ContactWorkerKey): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).setOptedOut({
      organizationId,
      contactId,
      at: null,
    });
  }

  /**
   * One comment of hers (3.A.10): `last_comment_at` moves forward, `comment_count` + 1 — on the
   * activity row (S5). Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one guarded update of the activity row. Failure modes: none. Side effects: one update.
   */
  async recordContactComment({
    databaseHandle,
    organizationId,
    contactId,
    occurredAt,
  }: ContactWorkerKey & { occurredAt: Date }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).recordActivity({
      organizationId,
      contactId,
      change: { kind: 'comment', at: occurredAt },
    });
  }

  /**
   * A story reply or mention of hers (3.A.10): `last_story_activity_at` moves forward. Returns the
   * contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one guarded update of the activity row. Failure modes: none. Side effects: one update.
   */
  async recordContactStoryActivity({
    databaseHandle,
    organizationId,
    contactId,
    occurredAt,
  }: ContactWorkerKey & { occurredAt: Date }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).recordActivity({
      organizationId,
      contactId,
      change: { kind: 'story', at: occurredAt },
    });
  }

  /**
   * Her first DM in the chat (3.A.10): `first_message_at`, set once. Returns the contact, or `null`
   * once erased.
   *
   * @remarks
   * Algorithm: one guarded update (`coalesce` keeps the first). Failure modes: none. Side effects:
   * one update.
   */
  async recordContactFirstMessage({
    databaseHandle,
    organizationId,
    contactId,
    occurredAt,
  }: ContactWorkerKey & { occurredAt: Date }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).recordActivity({
      organizationId,
      contactId,
      change: { kind: 'first_message', at: occurredAt },
    });
  }

  /**
   * Settles the welcome for her (fix-partly-fixed-bugs-final, bug 46): `welcome_closed_at`, set once
   * — by her first typed DM that no waiting run took, or by a welcome run started on another start.
   * No later message starts the welcome. Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one guarded update (`coalesce` keeps the first), in the event's commit. Failure
   * modes: none of its own. Side effects: one update.
   */
  async closeContactWelcome({
    databaseHandle,
    organizationId,
    contactId,
    occurredAt,
  }: ContactWorkerKey & { occurredAt: Date }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).recordActivity({
      organizationId,
      contactId,
      change: { kind: 'welcome_closed', at: occurredAt },
    });
  }

  /**
   * Her first message after a Click-to-Direct ad (feat-automation-health AW2): her standard window
   * then lasts up to 7 days from it — `ad_conversation_started_at` moves forward, in the event's
   * commit. Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one guarded update of the activity row. Failure modes: none of its own. Side
   * effects: one update.
   */
  async recordContactAdConversation({
    databaseHandle,
    organizationId,
    contactId,
    occurredAt,
  }: ContactWorkerKey & { occurredAt: Date }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).recordActivity({
      organizationId,
      contactId,
      change: { kind: 'ad_conversation', at: occurredAt },
    });
  }

  /**
   * Her first run (3.A.10, 4.B): `first_automation_id`, `came_in_via` and `came_in_ref`, once — a
   * contact that has them keeps them. Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one update guarded on `came_in_via IS NULL`, then the read. Failure modes: none of
   * its own. Side effects: at most one update.
   */
  async recordContactFirstRun({
    databaseHandle,
    organizationId,
    contactId,
    automationId,
    cameInVia,
    cameInRef,
  }: ContactWorkerKey & {
    automationId: number;
    cameInVia: string;
    cameInRef: string | null;
  }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).recordFirstRun({
      organizationId,
      contactId,
      automationId,
      cameInVia,
      cameInRef,
    });
  }

  /**
   * An opening DM to her `sent` or `unknown` (3.A.10, sub-domain 6) — a hello or any private reply to
   * her comment: `last_opening_message_at` moves forward. Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one guarded update of the activity row. Failure modes: none. Side effects: one update.
   */
  async recordContactOpeningMessage({
    databaseHandle,
    organizationId,
    contactId,
    sentAt,
  }: ContactWorkerKey & { sentAt: Date }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).recordActivity({
      organizationId,
      contactId,
      change: { kind: 'opening_message', at: sentAt },
    });
  }

  /**
   * A broadcast message to her `sent` (3.A.10, sub-domain 7): `last_broadcast_at` moves forward.
   * Returns the contact, or `null` once erased.
   *
   * @remarks
   * Algorithm: one guarded update of the activity row. Failure modes: none. Side effects: one update.
   */
  async recordContactBroadcastSent({
    databaseHandle,
    organizationId,
    contactId,
    sentAt,
  }: ContactWorkerKey & { sentAt: Date }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).recordActivity({
      organizationId,
      contactId,
      change: { kind: 'broadcast', at: sentAt },
    });
  }

  /**
   * What every send's gate re-reads (3.A.10): erased, opted out, paused and her last DM time.
   *
   * @remarks
   * Algorithm: one read on the job's handle; an erased or absent contact answers `isErased`.
   * Failure modes: none. Side effects: none.
   */
  async findContactSendState({
    databaseHandle,
    organizationId,
    contactId,
  }: ContactWorkerKey): Promise<ContactSendState> {
    const contact = await createWorkerContactRepository(databaseHandle).findLiveById({
      organizationId,
      contactId,
    });
    if (contact === null) {
      return {
        isErased: true,
        isOptedOut: false,
        isAutomationsPaused: false,
        lastDirectMessageReceivedAt: null,
      };
    }
    return {
      isErased: false,
      isOptedOut: contact.opted_out_at !== null,
      isAutomationsPaused: contact.automations_off_at !== null,
      lastDirectMessageReceivedAt: contact.last_direct_message_received_at,
    };
  }

  /**
   * The live contact, or `null` once erased (2.10) — read before each run step and each send, so a
   * run that raced an erase stops before it messages anyone (CT9).
   *
   * @remarks
   * Algorithm: one read on the job's handle. Failure modes: none of its own. Side effects: none.
   */
  async findLiveContact({
    databaseHandle,
    organizationId,
    contactId,
  }: ContactWorkerKey): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).findLiveById({
      organizationId,
      contactId,
    });
  }

  /**
   * The account's live contact with this Instagram username on a job's handle (feat-instagram-engage
   * IM1 — the mention intake links a mention to her when she is already a contact), or `null`.
   *
   * @remarks
   * Algorithm: one read on the job's handle (the oldest of a shared username). Failure modes: none of
   * its own. Side effects: none.
   */
  async findLiveContactByUsername({
    databaseHandle,
    organizationId,
    channelAccountId,
    username,
  }: {
    databaseHandle: WorkerDatabaseHandle;
    organizationId: number;
    channelAccountId: number;
    username: string;
  }): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).findLiveByUsername({
      organizationId,
      channelAccountId,
      username,
    });
  }

  /**
   * The organization's live contact with this public id on a job's handle (the profile-read task,
   * S11), or `null` when absent, another organization's or erased.
   *
   * @remarks
   * Algorithm: the key read, then the row. Failure modes: none of its own. Side effects: none.
   */
  async findLiveContactByPublicId({
    databaseHandle,
    organizationId,
    contactPublicId,
  }: ContactWorkerTarget & { contactPublicId: string }): Promise<ContactRow | null> {
    const repository = createWorkerContactRepository(databaseHandle);
    const key = await repository.findLiveKeyByPublicId({ organizationId, contactPublicId });
    return key === null ? null : repository.findLiveById({ organizationId, contactId: key.id });
  }

  /**
   * The live contact, locked until the caller's unit of work ends, or `null` once erased — the first
   * thing every unit of the run engine does, before it locks or writes a run or a comment log of the
   * contact, which copy what the person wrote (CT8, CT9).
   *
   * @remarks
   * Algorithm: one read on the job's handle, locked `FOR KEY SHARE`: an erase (route 10, which locks
   * the contact and then its runs) either waits for the unit and clears what it wrote, or went first
   * and the unit writes nothing — so no personal copy outlives an erase, and the two never block
   * each other. Failure modes: none of its own. Side effects: the row lock.
   */
  async lockLiveContact({
    databaseHandle,
    organizationId,
    contactId,
  }: ContactWorkerKey): Promise<ContactRow | null> {
    return createWorkerContactRepository(databaseHandle).lockLiveById({
      organizationId,
      contactId,
    });
  }
}
