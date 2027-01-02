import { runEnqueueAfterCommit } from '@/core/events/event-bus.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  type OrganizationPrincipalDatabaseScope,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  assertTeamOrganization,
  assertTeamOrganizationForRead,
} from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import {
  ConflictError,
  ForbiddenError,
  MISSING_PERMISSION_REASON,
  NotFoundError,
  fieldValidationError,
} from '@/shared/errors/index.js';
import { encodeListCursor, parseListCursor } from '@/shared/utils/http/pagination.util.js';
import { assertRecordNotChangedSince } from '@/shared/utils/validation/record-fields.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import {
  INSTAGRAM_CONVERSATION_CHANGES_MAX_AGE_HOURS,
  INSTAGRAM_CONVERSATION_CHANGES_PAGE_SIZE,
  INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS,
} from './instagram-conversation.constants.js';
import type {
  InstagramConversationChange,
  InstagramConversationRepository,
  InstagramConversationViewRow,
} from './instagram-conversation.repository.js';
import {
  serializeInstagramConversation,
  serializeInstagramConversationCounts,
} from './instagram-conversation.serializer.js';
import type {
  InstagramConversationCaller,
  InstagramConversationChangesOutput,
  InstagramConversationCountsOutput,
  InstagramConversationListQuery,
  InstagramConversationOutput,
  InstagramConversationPageOutput,
  InstagramConversationUpdateInput,
  InstagramConversationUpdateResult,
} from './instagram-conversation.types.js';
import { serverDate } from '@/shared/utils/infrastructure/server-clock.util.js';

/** One hour in milliseconds. */
const HOUR_MILLISECONDS = 60 * 60 * 1000;

/** `404 instagram_conversation_not_found` — another organization's, or its contact erased (2.9). */
function conversationNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation').withReason('instagram_conversation_not_found');
}

/** `404 instagram_conversation_message_not_found` — not a message of this conversation (2.A.9). */
function conversationMessageNotFoundError(): NotFoundError {
  return new NotFoundError('Instagram conversation message').withReason(
    'instagram_conversation_message_not_found',
  );
}

/** `403 membership_required` — an API key holds no membership, so it cannot take a conversation. */
function membershipRequiredError(): ForbiddenError {
  return new ForbiddenError('errors:forbidden').withReason('membership_required');
}

/**
 * `403 missing_permission` — the route gate's answer, for a member who lost the right to answer chats
 * after the gate let them in (fix-inbox-truth-and-handover D14).
 */
function missingPermissionError(): ForbiddenError {
  return new ForbiddenError('errors:insufficientOrganizationPermissions').withReason(
    MISSING_PERMISSION_REASON,
  );
}

/**
 * What a held-message wake reads of a released conversation: its organization, account and contact
 * — a locked row of a route's release, or the keys a membership's release returned (C5, MR1).
 */
type HeldMessageWakeKeys = Pick<
  InstagramConversationViewRow,
  'organization_id' | 'channel_account_id' | 'channel_account_public_id' | 'contact_id'
>;

/** The parsed route 157 cursor: the change time (microsecond text) and the id after it. */
interface ChangesCursor {
  changedAfter: string;
  afterId: number;
}

/**
 * Route 157's `since`: an opaque cursor this route minted, or — for the first poll — an ISO 8601
 * time (the moment the list was loaded). Anything else → `400 invalid_field` on `since`.
 */
function parseChangesCursor(since: string): ChangesCursor {
  const cursor = parseListCursor(since);
  // A horizon cursor names no row yet: its id is left out (the cursor schema takes positive ids).
  if (cursor !== null) return { changedAfter: cursor.created_at, afterId: cursor.id ?? 0 };
  const time = new Date(since);
  if (/^\d{4}-\d{2}-\d{2}T/.test(since) && !Number.isNaN(time.getTime())) {
    return { changedAfter: time.toISOString(), afterId: 0 };
  }
  throw fieldValidationError({
    field: 'since',
    messageKey: 'errors:validation.instagramConversationCursor',
  });
}

/**
 * Route 162's mark seen on open, sent by the message service's guarded direct call (R8).
 *
 * @remarks
 * Notes: called after the read's commit; it never throws — a refusal or Meta's failure is logged.
 */
export interface InstagramConversationMarkSeenSender {
  sendMarkSeenOnOpen(input: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: InstagramConversationViewRow;
  }): Promise<unknown>;
}

/**
 * Wakes a contact's held messages once her conversation is released (fix-instagram-automation-test-run
 * IA2): her fast messages a `conversation_taken` hold delayed, and the account's lanes — the send
 * lane service's `wakeContactHeldMessages` (SN7).
 *
 * @remarks
 * Notes: structural, so a test can stub it; `InstagramSendLaneService` satisfies it. Called after
 * the release's commit; it never throws — a failed wake is logged and the hold's delay or the send
 * repair still sends them.
 */
export interface InstagramConversationHeldMessageWaker {
  wakeContactHeldMessages(input: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    channelAccountId: number;
    channelAccountPublicId: string;
    contactId: number;
    /** Wraps each of the wake's database units (a worker's database slot); absent, run as is. */
    runInDatabaseSlot?: (<T>(callback: () => Promise<T>) => Promise<T>) | undefined;
  }): Promise<void>;
}

/**
 * Route 157's cursor as the opaque list cursor — a horizon cursor (id 0, no row yet) leaves the id
 * out, as the shared cursor schema takes positive ids only.
 */
function encodeChangesCursor(cursor: { cursor_created_at: string; id: number }): string {
  return encodeListCursor({
    created_at: cursor.cursor_created_at,
    ...(cursor.id > 0 ? { id: cursor.id } : {}),
  });
}

/**
 * Route 157's settle horizon: `now` − `INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS`, the newest
 * moment a cursor may stand at, so a change still committing is read again. The next cursor of a
 * page and of a reload both trail by it (fix-lane-nine-edge-cases C3).
 */
function changesSettleHorizon(now: Date): Date {
  return new Date(now.getTime() - INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS * 1_000);
}

/**
 * Route 157's next cursor: past the last row while the page was full (more wait), else the last row
 * or the settle horizon ({@link changesSettleHorizon}), whichever is earlier, so a change still
 * committing is read again — never before the cursor it was given.
 */
function nextChangesCursor({
  cursor,
  last,
  isPageFull,
  now,
}: {
  cursor: { changedAfter: string; afterId: number };
  last: { cursor_updated_at: string; id: number } | undefined;
  isPageFull: boolean;
  now: Date;
}): { cursor_created_at: string; id: number } {
  if (last !== undefined && isPageFull)
    return { cursor_created_at: last.cursor_updated_at, id: last.id };
  const horizon = changesSettleHorizon(now).getTime();
  const given = { cursor_created_at: cursor.changedAfter, id: cursor.afterId };
  if (new Date(cursor.changedAfter).getTime() >= horizon) return given;
  if (last !== undefined && new Date(last.cursor_updated_at).getTime() < horizon) {
    return { cursor_created_at: last.cursor_updated_at, id: last.id };
  }
  return { cursor_created_at: new Date(horizon).toISOString(), id: 0 };
}

/**
 * The team inbox's conversations (feat-instagram-inbox routes-final § 2.A, routes 155–162; mark
 * unread and the counts' account filter — feat-launch-ui-api-gaps § 8): the list, the badge counts,
 * the changes poll, one conversation, its change, take, release, read and unread; and the release of
 * the conversations of a membership that ended (tenancy's leave step — fix-lane-nine-edge-cases C5)
 * or lost the right to answer chats (fix-inbox-truth-and-handover MR1).
 *
 * @remarks
 * - **Algorithm:** each route is one `withAppDatabaseContext` unit: the team check (a read's
 *   `404 team_organization_required`, a write's `422`), then the repository; a write locks the
 *   conversation row (`FOR UPDATE`) before deciding, so take and release race safely. A holder is
 *   an active member who may answer chats (`contact:update` — fix-inbox-truth-and-handover IT1):
 *   the take and the assign read them under a `FOR SHARE` lock on their membership, taken before
 *   the conversation's — the order of a membership's ending and of a role change (membership, then
 *   the conversations it holds), so none of them deadlock.
 * - **Failure modes:** `404 instagram_conversation_not_found` (another organization's, or the
 *   contact erased); take `409 instagram_conversation_taken` (another member holds it — assign
 *   through route 159); release `409 instagram_conversation_not_taken`; route 159 `409
 *   record_changed` and `400` for a member who is not an active member here or may not answer
 *   chats; route 162 `404
 *   instagram_conversation_message_not_found`; an API key taking a conversation `403
 *   membership_required`, a member who lost the right to answer meanwhile `403 missing_permission`.
 * - **Side effects:** the writes change one conversation row and bump its `updated_at` (route
 *   157's poll reads it). Mark unread (8-R1) sends nothing to Meta (D23). Route 162's mark seen
 *   on open reaches Meta through the message service
 *   ({@link InstagramConversationMarkSeenSender}); typing is the message routes' (ROUTE row R8).
 *   A release — route 161, route 159 unassigning or closing a held one, or the holder's
 *   membership ending ({@link InstagramConversationService.releaseEndedMembership}, C5) or losing
 *   the right to answer ({@link InstagramConversationService.releaseMembershipHolds}, MR1) — wakes
 *   her held messages after the commit ({@link InstagramConversationHeldMessageWaker}, IA2).
 * - **Notes:** a conversation held by the Instagram app (CV4) may be taken by a member — it is not
 *   another member's.
 */
export class InstagramConversationService {
  constructor(
    private readonly conversationRepository: InstagramConversationRepository,
    private readonly organizationService: OrganizationService,
    /** Route 162's mark seen on open — the message service's direct call (ROUTE row R8). */
    private readonly markSeenSender?: InstagramConversationMarkSeenSender | undefined,
    /** A release's wake of her held messages — the send lane service (IA2). */
    private readonly heldMessageWaker?: InstagramConversationHeldMessageWaker | undefined,
  ) {}

  /**
   * Her conversation's summary for the contact detail (route 19) — the contact service's channel
   * reader (`ContactServicePorts.conversationSummaryReader`, CTC12).
   *
   * @remarks
   * Algorithm: one read of the 1:1 conversation row. Failure modes: none of its own — it runs inside
   * the contact's unit and its errors are that unit's. Side effects: none.
   */
  async findContactSummary(input: { organizationId: number; contactId: number }) {
    return this.conversationRepository.findSummaryByContactId(input);
  }

  /**
   * One page of the organization's conversations (route 155), newest message first.
   *
   * @remarks
   * Algorithm: one unit — the team check; `assignee` resolved (`me` → the caller's membership, a
   * `mem_…` → that membership; an unknown one, or `me` for an API key, gives an empty page); an
   * unknown `channel_account_id` gives an empty page; the window-closing moment (`now`) for the
   * shared closing condition (fix-automation-leftovers L-D5). Failure modes:
   * `404 team_organization_required`. Side effects: none.
   */
  async listConversations({
    caller,
    query,
  }: {
    caller: InstagramConversationCaller;
    query: InstagramConversationListQuery;
  }): Promise<InstagramConversationPageOutput> {
    const empty = { items: [], limit: query.limit, has_more: false, next_cursor: null };
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: false,
        });
        let takenByMembershipId: number | 'none' | undefined;
        if (query.assignee === 'none') takenByMembershipId = 'none';
        else if (query.assignee !== undefined) {
          const membershipId =
            query.assignee === 'me'
              ? await this.findCallerMembershipId({ organizationId, caller })
              : await this.conversationRepository.findActiveMembershipId({
                  organizationId,
                  membership: { publicId: query.assignee },
                });
          if (membershipId === null) return empty;
          takenByMembershipId = membershipId;
        }
        const channelAccountId = await this.resolveChannelAccountFilter({
          organizationId,
          channelAccountPublicId: query.channelAccountPublicId,
        });
        if (channelAccountId === null) return empty;
        const now = serverDate();
        const page = await this.conversationRepository.list({
          organizationId,
          query: {
            state: query.state,
            takenByMembershipId,
            isUnread: query.isUnread,
            windowClosing: query.isWindowClosing === true ? { at: now } : undefined,
            channelAccountId,
            tag: query.tag,
            q: query.q,
            limit: query.limit,
            after: query.after,
          },
        });
        return {
          items: page.items.map((row) => serializeInstagramConversation({ row, now })),
          limit: page.limit,
          has_more: page.has_more,
          next_cursor: page.next_cursor,
        };
      },
    });
  }

  /**
   * The inbox badge counts (route 156): unread, mine, unassigned, waiting on us — of one account
   * with `channelAccountPublicId` (feat-launch-ui-api-gaps 8-D3), else of the whole organization.
   *
   * @remarks
   * Algorithm: one unit — the team check; the account filter resolved as the list resolves it (an
   * unknown or another organization's `cha_…` answers all four 0, as the list answers an empty page
   * — 8-Q2); the caller's membership (none for an API key: `mine` is 0); one counting statement.
   * Failure modes: `404 team_organization_required`. Side effects: none.
   */
  async getCounts({
    caller,
    channelAccountPublicId,
  }: {
    caller: InstagramConversationCaller;
    /** `cha_…` — count only that account's conversations; `undefined` for every account. */
    channelAccountPublicId?: string | undefined;
  }): Promise<InstagramConversationCountsOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: false,
        });
        const [channelAccountId, callerMembershipId] = await Promise.all([
          this.resolveChannelAccountFilter({ organizationId, channelAccountPublicId }),
          this.findCallerMembershipId({ organizationId, caller }),
        ]);
        if (channelAccountId === null) {
          return serializeInstagramConversationCounts({
            unread: 0,
            mine: 0,
            unassigned: 0,
            waiting_on_us: 0,
          });
        }
        return serializeInstagramConversationCounts(
          await this.conversationRepository.counts({
            organizationId,
            callerMembershipId,
            channelAccountId,
          }),
        );
      },
      readOnly: true,
    });
  }

  /**
   * What changed since a cursor (route 157, CV7): the changed conversations, oldest change first,
   * at most 100, and the next cursor.
   *
   * @remarks
   * Algorithm: one unit — the team check, the cursor (or a first poll's ISO time); a cursor older
   * than 24 hours, or later than the server's now (a device clock running ahead —
   * fix-lane-nine-edge-cases C3, no tolerance), answers `is_full_reload_needed` with no list and a
   * fresh cursor at the server's now (`serverDate()`) minus the settle window
   * (`INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS`), so a change committing during the reload is
   * polled again; otherwise the page and `next_since` — past
   * its last row while more pages wait, else trailing the newest change by the settle horizon
   * (`INSTAGRAM_CONVERSATION_CHANGES_SETTLE_SECONDS`), never back.
   * Failure modes: `400 invalid_field` on `since`; `404 team_organization_required`. Side effects:
   * none.
   */
  async listChanges({
    caller,
    since,
  }: {
    caller: InstagramConversationCaller;
    since: string;
  }): Promise<InstagramConversationChangesOutput> {
    const cursor = parseChangesCursor(since);
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: false,
        });
        const now = serverDate();
        const oldest =
          now.getTime() - INSTAGRAM_CONVERSATION_CHANGES_MAX_AGE_HOURS * HOUR_MILLISECONDS;
        const changedAfter = new Date(cursor.changedAfter).getTime();
        // Too old, or later than the server's now (a device clock ahead — fix-lane-nine-edge-cases
        // C3, D20: no tolerance; clamping would drop the changes made since the list loaded). The
        // reload's cursor trails by the settle window, as a page's does: a change committing while
        // the website refetches is polled again (the website merges rows by id).
        if (changedAfter < oldest || changedAfter > now.getTime()) {
          return {
            items: [],
            next_since: encodeChangesCursor({
              cursor_created_at: changesSettleHorizon(now).toISOString(),
              id: 0,
            }),
            is_full_reload_needed: true,
          };
        }
        const rows = await this.conversationRepository.listChangedAfter({
          organizationId,
          changedAfter: cursor.changedAfter,
          afterId: cursor.afterId,
          limit: INSTAGRAM_CONVERSATION_CHANGES_PAGE_SIZE,
        });
        return {
          items: rows.map((row) => serializeInstagramConversation({ row, now })),
          next_since: encodeChangesCursor(
            nextChangesCursor({
              cursor,
              last: rows.at(-1),
              isPageFull: rows.length >= INSTAGRAM_CONVERSATION_CHANGES_PAGE_SIZE,
              now,
            }),
          ),
          is_full_reload_needed: false,
        };
      },
    });
  }

  /**
   * One conversation (route 158).
   *
   * @remarks
   * Algorithm: one unit — the team check and the read. Failure modes: `404
   * instagram_conversation_not_found`, `404 team_organization_required`. Side effects: none.
   */
  async getConversation({
    caller,
    conversationPublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
  }): Promise<InstagramConversationOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: false,
        });
        const row = await this.conversationRepository.findViewByPublicId({
          organizationId,
          conversationPublicId,
        });
        if (row === null) throw conversationNotFoundError();
        return serializeInstagramConversation({ row, now: serverDate() });
      },
    });
  }

  /**
   * Changes a conversation's state, holder or snooze (route 159).
   *
   * @remarks
   * Algorithm: one unit — the team check, a `mem_…` holder read and locked `FOR SHARE`, the locked
   * row, `expected_updated_at` (→ `409 record_changed`), a new holder who is no active member or may
   * not answer chats → `400`, then the write of the fields that differ. Assigning sets `taken_by: team_member` and `taken_at`; `null` clears the
   * holder. Failure modes: as the class lists. Side effects: one row when something changed; when
   * the holder was cleared (unassigned, or closed while held), her held messages woken after the
   * commit, after the response (fix-instagram-automation-test-run IA2 — never fails the route).
   */
  async updateConversation({
    caller,
    conversationPublicId,
    input,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    input: InstagramConversationUpdateInput;
  }): Promise<InstagramConversationUpdateResult> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        // Locked FOR SHARE: the new holder's removal or role change in flight is waited for (C5, IT1)
        // — before the conversation is locked, as that change goes on to conversations.
        const newHolderMembershipId =
          typeof input.takenByMemberPublicId === 'string'
            ? await this.conversationRepository.findActiveMembershipId({
                organizationId,
                membership: { publicId: input.takenByMemberPublicId },
                isShareLocked: true,
              })
            : null;
        const locked = await this.lockConversation({ organizationId, conversationPublicId });
        await assertRecordNotChangedSince({
          row: { updated_at: locked.updated_at, updated_by_user_id: null },
          expected: input.expectedUpdatedAt,
          resolveUserPublicId: (userInternalId) =>
            this.organizationService.resolveUserPublicIdByInternalId(userInternalId),
        });
        const now = serverDate();
        const change: InstagramConversationChange = {};
        const changedFields: string[] = [];
        if (input.state !== undefined && input.state !== locked.state) {
          change.state = input.state;
          changedFields.push('state');
        }
        // Closing ends the hand-off hold (I-D3, CV4): the automations resume for her — unless the same
        // change names a holder, which then wins.
        const isClosing =
          input.state === 'closed' &&
          locked.state !== 'closed' &&
          input.takenByMemberPublicId === undefined;
        const isReleased =
          (input.takenByMemberPublicId === null || isClosing) && locked.taken_by !== null;
        if (isReleased) {
          Object.assign(change, { taken_by: null, taken_by_membership_id: null, taken_at: null });
          changedFields.push('taken_by_member_id');
        } else if (
          !isClosing &&
          typeof input.takenByMemberPublicId === 'string' &&
          input.takenByMemberPublicId !== locked.taken_by_membership_public_id
        ) {
          if (newHolderMembershipId === null) {
            throw fieldValidationError({
              field: 'taken_by_member_id',
              messageKey: 'errors:validation.instagramConversationMember',
            });
          }
          Object.assign(change, {
            taken_by: 'team_member',
            taken_by_membership_id: newHolderMembershipId,
            taken_at: now,
          });
          changedFields.push('taken_by_member_id');
        }
        if (
          input.snoozedUntil !== undefined &&
          input.snoozedUntil?.getTime() !== locked.snoozed_until?.getTime()
        ) {
          change.snoozed_until = input.snoozedUntil;
          changedFields.push('snoozed_until');
        }
        if (changedFields.length > 0) {
          await this.conversationRepository.update({
            organizationId,
            conversationId: locked.id,
            change,
          });
        }
        if (isReleased) {
          await this.wakeHeldMessagesAfterCommit({ scope: caller.scope, conversation: locked });
        }
        return {
          conversation: await this.readConversation({
            organizationId,
            conversationPublicId,
            now,
          }),
          changedFields,
        };
      },
    });
  }

  /**
   * Takes a conversation (route 160): the caller holds it and every automation DM to the contact
   * waits (CV4).
   *
   * @remarks
   * Algorithm: one unit — the team check, the caller's membership (`403 membership_required` for an
   * API key, `403 missing_permission` for a member who lost `contact:update` since the route's gate),
   * the locked row: already the caller's → unchanged (`200`, safe to repeat); another
   * member's → `409 instagram_conversation_taken`; nobody's or the Instagram app's → taken now.
   * Failure modes: as the class lists. Side effects: one row. Answers the conversation and whether
   * it changed (the audit entry's).
   */
  async takeConversation({
    caller,
    conversationPublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
  }): Promise<{ conversation: InstagramConversationOutput; isChanged: boolean }> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        // Locked FOR SHARE: the caller's removal or role change in flight is waited for (C5, IT1).
        const membershipId = await this.findCallerMembershipId({
          organizationId,
          caller,
          isShareLocked: true,
        });
        if (membershipId === null) {
          // Still an active member: refused for the right to answer, lost since the route's gate.
          const isMember = (await this.findCallerMembershipId({ organizationId, caller })) !== null;
          throw isMember ? missingPermissionError() : membershipRequiredError();
        }
        const locked = await this.lockConversation({ organizationId, conversationPublicId });
        const now = serverDate();
        if (locked.taken_by === 'team_member' && locked.taken_by_membership_id === membershipId) {
          return {
            conversation: serializeInstagramConversation({ row: locked, now }),
            isChanged: false,
          };
        }
        if (locked.taken_by === 'team_member') {
          throw new ConflictError('errors:instagramConversationTaken').withReason(
            'instagram_conversation_taken',
          );
        }
        await this.conversationRepository.update({
          organizationId,
          conversationId: locked.id,
          change: { taken_by: 'team_member', taken_by_membership_id: membershipId, taken_at: now },
        });
        return {
          conversation: await this.readConversation({ organizationId, conversationPublicId, now }),
          isChanged: true,
        };
      },
    });
  }

  /**
   * Releases a conversation (route 161): nobody holds it and the automations resume (CV4).
   *
   * @remarks
   * Algorithm: one unit — the team check, the locked row: nobody holds it → `409
   * instagram_conversation_not_taken`; else the holder cleared (any member with `contact:update`
   * may release — cover); after the commit her held messages are woken (fix-instagram-automation-test-run
   * IA2 — an after-commit task, run after the response). Failure modes: as the class lists — a failed wake is logged, never the route's error.
   * Side effects: one row; her held fast tickets promoted and the account's lanes woken.
   */
  async releaseConversation({
    caller,
    conversationPublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
  }): Promise<InstagramConversationOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const locked = await this.lockConversation({ organizationId, conversationPublicId });
        if (locked.taken_by === null) {
          throw new ConflictError('errors:instagramConversationNotTaken').withReason(
            'instagram_conversation_not_taken',
          );
        }
        await this.conversationRepository.update({
          organizationId,
          conversationId: locked.id,
          change: { taken_by: null, taken_by_membership_id: null, taken_at: null },
        });
        await this.wakeHeldMessagesAfterCommit({ scope: caller.scope, conversation: locked });
        return this.readConversation({ organizationId, conversationPublicId, now: serverDate() });
      },
    });
  }

  /**
   * Releases every conversation an ended membership holds (fix-lane-nine-edge-cases C5, #58) —
   * tenancy's leave step (`MembershipLeavePort`), wired in both composition roots, so a removed,
   * departed or deleted member's chats become unassigned and the messages they held go out.
   *
   * @remarks
   * - **Algorithm:** one `withAppDatabaseContext` in the ending organization's `scope` — the same
   *   organization as the ending's own unit, so it joins that transaction and commits or rolls
   *   back with it; one write clears the holder, its membership and the taken time of every
   *   conversation the membership holds and moves their change time; each released
   *   conversation's held messages woken after the commit (IA2's after-commit wake).
   * - **Failure modes:** a database error propagates and rolls the whole ending back (the port's
   *   contract); a failed wake is logged, never the ending's error.
   * - **Side effects:** the held conversations' rows (route 157's poll reports them, the counts
   *   read them unassigned); after the commit, her held fast tickets promoted and the account's
   *   lanes woken — never on a rollback.
   * - **Notes:** no team check — an ending in any organization runs it, and an invited membership
   *   or a personal organization holds nothing, so nothing changes. The Instagram app's holds and
   *   other members' stay; `take` keeps its rule (D18).
   */
  async releaseEndedMembership({
    scope,
    organizationId,
    membershipId,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    membershipId: number;
  }): Promise<void> {
    await withAppDatabaseContext({
      scope,
      callback: async () => {
        const released = await this.conversationRepository.releaseHeldByMembership({
          organizationId,
          membershipId,
        });
        for (const keys of released) {
          await this.wakeHeldMessagesAfterCommit({
            scope,
            conversation: { organization_id: organizationId, ...keys },
          });
        }
      },
    });
  }

  /**
   * Releases every conversation a member holds once their roles no longer let them answer chats
   * (fix-inbox-truth-and-handover MR1, bug #5) — tenancy's `MembershipLeavePort`, called when a
   * member's roles change or a former owner moves to another role, so the messages their chats held
   * go out instead of waiting for the idle release.
   *
   * @remarks
   * - **Algorithm:** nothing while `contact:update` is among `permissionCodes` (the codes held after
   *   the change); else {@link InstagramConversationService.releaseEndedMembership}'s release, in
   *   the role change's own transaction.
   * - **Failure modes:** as that release — a database error rolls the role change back; a failed
   *   wake is logged.
   * - **Side effects:** as that release.
   * - **Notes:** a suspended member keeps their conversations (D13): a status change alone never
   *   gets here.
   */
  async releaseMembershipHolds({
    permissionCodes,
    ...membership
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    organizationId: number;
    membershipId: number;
    permissionCodes: readonly string[];
  }): Promise<void> {
    if (permissionCodes.includes(APP_PERMISSIONS.CONTACT_UPDATE)) return;
    await this.releaseEndedMembership(membership);
  }

  /**
   * Marks a conversation read (route 162): unread 0, or the contact's messages after
   * `up_to_message_id` stay unread.
   *
   * @remarks
   * Algorithm: one unit — the write check (`contact:read` at the route, a team organization — a
   * personal one answers `422` like every conversation write), the locked row,
   * the message's `sent_at` (`404 instagram_conversation_message_not_found` when not this
   * conversation's), the unread count and `last_read_at` written. Failure modes: as the class
   * lists. Side effects: one row; after the commit, Meta's `mark_seen` through the message service
   * when `is_mark_seen_on_open_enabled` is on (best-effort, never fails the read — ROUTE row R8).
   */
  async markConversationRead({
    caller,
    conversationPublicId,
    upToMessagePublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
    upToMessagePublicId: string | undefined;
  }): Promise<InstagramConversationOutput> {
    const read = await withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const locked = await this.lockConversation({ organizationId, conversationPublicId });
        let unreadCount = 0;
        if (upToMessagePublicId !== undefined) {
          const upTo = await this.conversationRepository.findMessageSentAt({
            organizationId,
            conversationId: locked.id,
            messagePublicId: upToMessagePublicId,
          });
          if (upTo === null) throw conversationMessageNotFoundError();
          unreadCount = await this.conversationRepository.countContactMessagesAfter({
            organizationId,
            conversationId: locked.id,
            upTo,
          });
        }
        const now = serverDate();
        await this.conversationRepository.update({
          organizationId,
          conversationId: locked.id,
          change: { unread_count: unreadCount, last_read_at: now },
        });
        return {
          locked,
          output: await this.readConversation({ organizationId, conversationPublicId, now }),
        };
      },
    });
    // Meta's mark seen after the commit, best-effort: the read never fails on it (CV8); the sender
    // logs its own outcome. Awaited — it is never sent while `mark_seen` waits for its Meta test.
    await this.markSeenSender
      ?.sendMarkSeenOnOpen({ scope: caller.scope, conversation: read.locked })
      .catch((error: unknown) => {
        logger.warn(
          {
            organizationPublicId: caller.scope.organizationPublicId,
            errorName: (error as Error | null)?.name,
          },
          'app.instagram_conversation.mark_seen_failed',
        );
      });
    return read.output;
  }

  /**
   * Marks a conversation unread for the team (feat-launch-ui-api-gaps 8-R1, D23): its unread count
   * becomes at least 1; nothing goes to Meta.
   *
   * @remarks
   * Algorithm: one unit — the write check as route 162 (`contact:read` at the route, a team
   * organization — a personal one answers `422`), the locked row (`FOR UPDATE`), then the unread
   * count written as `greatest(unread_count, 1)` (8-D1) — computed on the locked row, so an
   * already-unread conversation keeps its count (8-Q3); `last_read_at` stays the last real read
   * (8-D2). Failure modes: `404 instagram_conversation_not_found` (another organization's, or the
   * contact erased); `422` on a personal organization. Side effects: one row; `updated_at` bumped,
   * so route 157's poll reports it. No Meta call, no audit entry (as route 162). Safe to repeat.
   */
  async markConversationUnread({
    caller,
    conversationPublicId,
  }: {
    caller: InstagramConversationCaller;
    conversationPublicId: string;
  }): Promise<InstagramConversationOutput> {
    return withAppDatabaseContext({
      scope: caller.scope,
      callback: async () => {
        const organizationId = await this.requireTeamOrganizationId({
          scope: caller.scope,
          isWrite: true,
        });
        const locked = await this.lockConversation({ organizationId, conversationPublicId });
        await this.conversationRepository.update({
          organizationId,
          conversationId: locked.id,
          change: { unread_count: Math.max(locked.unread_count, 1) },
        });
        return this.readConversation({ organizationId, conversationPublicId, now: serverDate() });
      },
    });
  }

  /**
   * Her held messages woken once the release's unit commits (IA2): registered as an after-commit
   * task (`runEnqueueAfterCommit`), so over HTTP it runs in the request's `onResponse` flush, after
   * the answer is sent, and never when the unit rolls back. The send lane service then promotes her
   * fast tickets a `conversation_taken` hold delayed and wakes the account's lanes. Best-effort —
   * the waker logs its own failures; anything it still throws is logged here, never the route's.
   */
  private async wakeHeldMessagesAfterCommit({
    scope,
    conversation,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: HeldMessageWakeKeys;
  }): Promise<void> {
    if (this.heldMessageWaker === undefined) return;
    await runEnqueueAfterCommit(() => this.wakeHeldMessages({ scope, conversation }));
  }

  /** The wake itself, after the commit: see {@link wakeHeldMessagesAfterCommit}. */
  private async wakeHeldMessages({
    scope,
    conversation,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    conversation: HeldMessageWakeKeys;
  }): Promise<void> {
    await this.heldMessageWaker
      ?.wakeContactHeldMessages({
        scope,
        organizationId: conversation.organization_id,
        channelAccountId: conversation.channel_account_id,
        channelAccountPublicId: conversation.channel_account_public_id,
        contactId: conversation.contact_id,
      })
      .catch((error: unknown) => {
        logger.warn(
          {
            organizationPublicId: scope.organizationPublicId,
            channelAccountPublicId: conversation.channel_account_public_id,
            errorName: (error as Error | null)?.name,
          },
          'app.instagram_conversation.held_wake_failed',
        );
      });
  }

  /** The organization's internal id after the team check (a read's `404`, a write's `422`). */
  private async requireTeamOrganizationId({
    scope,
    isWrite,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    isWrite: boolean;
  }): Promise<number> {
    const organization = await this.organizationService.requireOrganizationByPublicId(
      scope.organizationPublicId,
    );
    if (isWrite) assertTeamOrganization({ organization, capability: 'INSTAGRAM' });
    else assertTeamOrganizationForRead({ organization });
    return organization.id;
  }

  /**
   * The account filter of the list (155) and the counts (156): `undefined` with no filter, the
   * account's internal id, or `null` when the `cha_…` is not one of this organization's (the caller
   * answers an empty page or zeros).
   */
  private async resolveChannelAccountFilter({
    organizationId,
    channelAccountPublicId,
  }: {
    organizationId: number;
    channelAccountPublicId: string | undefined;
  }): Promise<number | null | undefined> {
    if (channelAccountPublicId === undefined) return undefined;
    return this.conversationRepository.findChannelAccountId({
      organizationId,
      channelAccountPublicId,
    });
  }

  /**
   * The caller's active membership here, or `null` (an API key, or no membership); `isShareLocked`
   * for a write that stores it (the take — C5), which also answers `null` for a member who may not
   * answer chats (IT1).
   */
  private findCallerMembershipId({
    organizationId,
    caller,
    isShareLocked = false,
  }: {
    organizationId: number;
    caller: InstagramConversationCaller;
    isShareLocked?: boolean;
  }): Promise<number | null> {
    if (caller.userPublicId === null) return Promise.resolve(null);
    return this.conversationRepository.findActiveMembershipIdOfUser({
      organizationId,
      userPublicId: caller.userPublicId,
      isShareLocked,
    });
  }

  /** The conversation locked for a change, or `404 instagram_conversation_not_found`. */
  private async lockConversation({
    organizationId,
    conversationPublicId,
  }: {
    organizationId: number;
    conversationPublicId: string;
  }): Promise<InstagramConversationViewRow> {
    const row = await this.conversationRepository.findViewByPublicId({
      organizationId,
      conversationPublicId,
      lock: true,
    });
    if (row === null) throw conversationNotFoundError();
    return row;
  }

  /** The conversation read back after a write, serialized. */
  private async readConversation({
    organizationId,
    conversationPublicId,
    now,
  }: {
    organizationId: number;
    conversationPublicId: string;
    now: Date;
  }): Promise<InstagramConversationOutput> {
    const row = await this.conversationRepository.findViewByPublicId({
      organizationId,
      conversationPublicId,
    });
    if (row === null) throw conversationNotFoundError();
    return serializeInstagramConversation({ row, now });
  }
}
