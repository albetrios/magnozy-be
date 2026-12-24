import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ChannelSendingPorts } from '@/domains/app/app.channel-ports.js';
import type { ChannelAccountEntitlementService } from '@/domains/app/sub-domains/channel-account/channel-account-entitlement.util.js';
import { entitlementServiceOf } from '@/domains/app/__tests__/factories/entitlement.factory.js';
import {
  AUTOMATION_DUPLICATE_NAME_SUFFIX,
  AUTOMATION_NAME_MAX_LENGTH,
  AUTOMATION_TRIGGER_TYPES,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import { serializeAutomationListRow } from '@/domains/app/sub-domains/automation/automation.serializer.js';
import type { AutomationChannelAccount } from '@/domains/app/sub-domains/channel-account/channel-account.types.js';
import type { AutomationCountService } from '@/domains/app/sub-domains/automation/automation-count.service.js';
import type { AutomationReplyStateService } from '@/domains/app/sub-domains/automation/automation-reply-state.service.js';
import type {
  AutomationRepository,
  AutomationWithAccountRow,
} from '@/domains/app/sub-domains/automation/automation.repository.js';
import {
  type AutomationChannelAccountPort,
  AutomationService,
} from '@/domains/app/sub-domains/automation/automation.service.js';
import type { AutomationListQuery } from '@/domains/app/sub-domains/automation/automation.types.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
} from '@/infrastructure/database/contexts/database-context.js';
import { ConflictError, NotFoundError, UnprocessableEntityError } from '@/shared/errors/index.js';
import {
  acquireResourceQuotaLock,
  RESOURCE_QUOTA_LOCK_NAMESPACE,
} from '@/infrastructure/database/resource-quota-lock.util.js';
import { CREATOR_PLAN_FEATURES } from '@/domains/billing/sub-domains/plan/seed/plan.reference.seed.js';
import type { PlanFeatures } from '@/domains/billing/sub-domains/plan/plan.types.js';

const { runEnqueueAfterCommit } = vi.hoisted(() => ({
  runEnqueueAfterCommit: vi.fn(async (enqueue: () => Promise<void>) => enqueue()),
}));

vi.mock('@/infrastructure/database/contexts/database-context.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return {
    ...actual,
    // The unit lane has no Postgres: the unit of work runs the callback directly.
    withAppDatabaseContext: vi.fn(
      async ({ callback }: { callback: (databaseHandle: unknown) => Promise<unknown> }) =>
        callback({}),
    ),
  };
});

// The save's advisory lock needs Postgres; the unit lane only checks what the save decides.
vi.mock('@/infrastructure/database/resource-quota-lock.util.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, acquireResourceQuotaLock: vi.fn(async () => undefined) };
});

vi.mock('@/core/events/event-bus.js', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return { ...actual, runEnqueueAfterCommit };
});

// The automation object's shape has its own test (`automation.serializer.unit.test.ts`).
vi.mock('@/domains/app/sub-domains/automation/automation.serializer.js', async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import('@/domains/app/sub-domains/automation/automation.serializer.js')
    >();
  return {
    serializeAutomation: vi.fn(({ automation }: { automation: AutomationWithAccountRow }) => ({
      id: automation.public_id,
      name: automation.name,
      status: automation.status,
      ref_code: automation.ref_code,
      target_starts_at: automation.target_starts_at,
    })),
    serializeAutomationListRow: vi.fn(
      ({ automation }: { automation: AutomationWithAccountRow }) => ({
        id: automation.public_id,
      }),
    ),
    // feat-launch-ui-api-gaps 12-D5: the suggestions' real shaping (pure).
    serializeAutomationSuggestions: actual.serializeAutomationSuggestions,
  };
});

/**
 * The automation service's own decisions (routes-final § 4.A — routes 27, 29, 31, 33–34; AU3,
 * AU10, AU14–AU16) with its repository, the count, organization, plan and channel-account services
 * and the later rows' ports faked: the team checks, an unknown account's empty page and the default
 * order, the pause's transitions and no-ops, the delete's cancel steps and the channel's
 * waiting-message cancel, what a duplicate copies and which automation a live save's keyword-shared
 * warning names (AUTO-3, #45) (route 35's answer: `automation-test.service.unit.test.ts`). Go-live
 * and the saves are in the integration test; the SQL in `automation.repository.db.unit.test.ts`.
 */

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const USER_PUBLIC_ID = 'usr_a1b2c3d4e5f6g7h8i9j0k';
const ACCOUNT_PUBLIC_ID = 'cha_k7x9m2pqr4w8n1v3a1b2c';
const ORGANIZATION_ID = 7;
const CREATED_AT = new Date('2026-11-20T09:00:00.000Z');
/** A stored post's publish time, as the stored-post port answers it. */
const STORED_POST_PUBLISHED_AT = new Date('2026-12-01T10:00:00.000Z');
const scope: OrganizationPrincipalDatabaseScope = PRINCIPAL_SCOPE.VERIFIED({
  organizationPublicId: ORGANIZATION_PUBLIC_ID,
});

function automationRow(
  overrides: Partial<AutomationWithAccountRow> = {},
): AutomationWithAccountRow {
  return {
    id: 11,
    public_id: 'aut_a1b2c3d4e5f6g7h8i9j0k',
    organization_id: ORGANIZATION_ID,
    channel_account_id: 5,
    channel_account_public_id: ACCOUNT_PUBLIC_ID,
    channel: 'instagram',
    name: 'Guide',
    status: 'live',
    trigger_type: 'comment',
    also_start_from: [],
    target_scope: 'any',
    target_instagram_media_id: null,
    target_instagram_story_id: null,
    target_starts_at: null,
    target_ends_at: null,
    next_post_status: null,
    next_post_linked_at: null,
    keywords: ['guide'],
    ref_code: null,
    starter_questions: [],
    ad_id: null,
    trigger_tag: null,
    mention_sources: ['caption', 'comment'],
    default_reply_mode: null,
    is_public_reply_enabled: false,
    public_reply_texts: [],
    is_public_reply_mention_enabled: true,
    is_reply_like_person_enabled: false,
    public_reply_hour_limit: null,
    is_hide_comment_after_direct_message_enabled: false,
    steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }] },
    stopped_reason: null,
    stopped_at: null,
    cancelled_before_at: null,
    last_triggered_at: null,
    created_by_user_id: null,
    updated_by_user_id: null,
    deleted_at: null,
    delete_reason: null,
    delete_note: null,
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides,
  } as AutomationWithAccountRow;
}

function listQuery(overrides: Partial<AutomationListQuery> = {}): AutomationListQuery {
  return {
    limit: 20,
    after: undefined,
    q: undefined,
    sort: undefined,
    order: undefined,
    channelAccountPublicId: ACCOUNT_PUBLIC_ID,
    statuses: [],
    healthStatuses: [],
    triggerTypes: [],
    ...overrides,
  };
}

function setup({
  organizationType = 'TEAM',
  stored = automationRow() as AutomationWithAccountRow | null,
  cancelSteps = [] as Array<() => Promise<number>>,
  withSendingPort = false,
  withStarterSync = false,
  planFeatures = null,
  otherLiveStarterQuestions = [],
  storedPostIds,
  unavailablePostIds = [],
}: {
  organizationType?: 'TEAM' | 'PERSONAL';
  planFeatures?: PlanFeatures | null;
  otherLiveStarterQuestions?: string[];
  /** The account's stored posts, through the stored-post port; `undefined` wires no port. */
  storedPostIds?: readonly string[];
  /** Stored posts an available-post read leaves out — reported gone, or a stored story (#51). */
  unavailablePostIds?: readonly string[];
  stored?: AutomationWithAccountRow | null;
  cancelSteps?: Array<() => Promise<number>>;
  withSendingPort?: boolean;
  withStarterSync?: boolean;
} = {}) {
  const automationRepository = {
    countLiveOfAccount: vi.fn(async () => ({
      channelAccountId: 5 as number | null,
      liveCount: 3,
      answeringCount: 2,
    })),
    list: vi.fn(async (_input: { query: Record<string, unknown> }) => ({
      items: [automationRow()],
      limit: 20,
      has_more: false,
      next_cursor: null,
    })),
    findLiveByPublicId: vi.fn(async () => stored),
    lockLiveByPublicId: vi.fn(async () => stored),
    changeState: vi.fn(async () => (stored === null ? null : { ...stored, status: 'paused' })),
    readStateChangeWaitSeconds: vi.fn(async () => 0),
    softDelete: vi.fn(async () => stored),
    insert: vi.fn(async ({ fields }: { fields: Record<string, unknown> }) => ({
      ...automationRow({ id: 12, public_id: 'aut_copy0000000000000000', status: 'draft' }),
      ...fields,
    })),
    findByPublicIdIncludingDeleted: vi.fn(async () => stored),
    update: vi.fn(async ({ fields }: { fields: Record<string, unknown> }) =>
      stored === null ? null : { ...stored, ...fields },
    ),
    findOtherWithRefCode: vi.fn(async () => null),
    listOtherLiveSharingKeywords: vi.fn(async () => []),
    listOtherLiveStarterQuestions: vi.fn(async () => otherLiveStarterQuestions),
    listLiveTriggerTypes: vi.fn(async () => ({
      channelAccountId: 5 as number | null,
      triggerTypes: ['comment', 'story_reply'] as string[],
    })),
  };
  const countService = {
    readCounts: vi.fn(async () => new Map()),
    readListCounts: vi.fn(async () => ({
      counts: new Map(),
      totals: new Map<number, { followersGained: number; messagesSent: number }>(),
    })),
    readAccountRunsStarted: vi.fn(async () => 42),
  };
  const organizationService = {
    requireOrganizationByPublicId: vi.fn(async () => ({
      id: ORGANIZATION_ID,
      public_id: ORGANIZATION_PUBLIC_ID,
      type: organizationType,
    })),
    resolveUserInternalIdByPublicId: vi.fn(async () => 41),
    resolveUserPublicIdsByInternalIds: vi.fn(async () => new Map<number, string>()),
  };
  const entitlementService = entitlementServiceOf({ features: planFeatures });
  const channelAccountPort = {
    readAutomationAccount: vi.fn(async (): Promise<AutomationChannelAccount | null> => null),
    listChannelAccountAutomationProblems: vi.fn(async () => []),
  };
  const cancelWaitingMessages = vi.fn(async () => 0);
  const cancelRemovedSteps = vi.fn(async () => 0);
  const enqueueStarterQuestionSync = vi.fn(async () => undefined);
  const readStoredPostPublishedAt = vi.fn(
    async ({ mediaId, isAvailablePostOnly }: { mediaId: string; isAvailablePostOnly: boolean }) => {
      if (storedPostIds?.includes(mediaId) !== true) return null;
      // A stored post Instagram reported gone, or a stored story (fix-lane-two #51): only an
      // available-post read leaves it out.
      if (isAvailablePostOnly && unavailablePostIds.includes(mediaId)) return null;
      return STORED_POST_PUBLISHED_AT;
    },
  );
  const service = new AutomationService(
    automationRepository as unknown as AutomationRepository,
    countService as unknown as AutomationCountService,
    {} as AutomationReplyStateService,
    channelAccountPort as unknown as AutomationChannelAccountPort,
    entitlementService as ChannelAccountEntitlementService,
    organizationService as unknown as OrganizationService,
    cancelSteps,
    {
      ...(withSendingPort
        ? {
            sendingPorts: {
              instagram: { cancelWaitingMessages },
            } as unknown as ChannelSendingPorts,
          }
        : {}),
      cancelRemovedSteps,
      ...(withStarterSync ? { starterQuestionSync: { enqueueStarterQuestionSync } } : {}),
      ...(storedPostIds === undefined ? {} : { storedPosts: { readStoredPostPublishedAt } }),
    },
  );
  return {
    service,
    automationRepository,
    countService,
    channelAccountPort,
    cancelWaitingMessages,
    cancelRemovedSteps,
    enqueueStarterQuestionSync,
    readStoredPostPublishedAt,
  };
}

const AUTOMATION_PUBLIC_ID = automationRow().public_id;

/** The connected account go-live and a live save's account checks read (fix B-01). */
const CONNECTED_ACCOUNT: AutomationChannelAccount = {
  id: 5,
  public_id: ACCOUNT_PUBLIC_ID,
  channel: 'instagram',
  connection_status: 'connected',
  channel_connection_status: 'connected',
  username: 'shop',
  is_private: false,
};

/** A save of these changes by the team's member, no `expected_updated_at`. */
function save(changes: Record<string, unknown>) {
  return {
    scope,
    automationPublicId: AUTOMATION_PUBLIC_ID,
    changes,
    expectedUpdatedAt: undefined,
    updatedByUserPublicId: USER_PUBLIC_ID,
  } as Parameters<AutomationService['updateAutomation']>[0];
}

/** A go-live by the team's member, with no guard snapshot (one resolve). */
function goLiveInput() {
  return {
    scope,
    automationPublicId: AUTOMATION_PUBLIC_ID,
    actingUserPublicId: USER_PUBLIC_ID,
  } as Parameters<AutomationService['goLiveAutomation']>[0];
}

beforeEach(() => {
  runEnqueueAfterCommit.mockClear();
});

describe('AutomationService.listAutomations (route 27)', () => {
  it("answers an empty page with zero totals for an account that isn't the organization's", async () => {
    const { service, automationRepository } = setup();
    automationRepository.countLiveOfAccount.mockResolvedValueOnce({
      channelAccountId: null,
      liveCount: 0,
      answeringCount: 0,
    });

    await expect(service.listAutomations({ scope, query: listQuery() })).resolves.toEqual({
      items: [],
      limit: 20,
      has_more: false,
      next_cursor: null,
      totals: { live_count: 0, answering_count: 0, runs_started: 0 },
    });
    expect(automationRepository.list).not.toHaveBeenCalled();
  });

  it('sorts newest first by default, and A→Z by name', async () => {
    const { service, automationRepository } = setup();

    await service.listAutomations({ scope, query: listQuery() });
    await service.listAutomations({ scope, query: listQuery({ sort: 'name' }) });

    expect(automationRepository.list.mock.calls.map(([input]) => input.query)).toEqual([
      expect.objectContaining({ sort: 'created_at', order: 'desc' }),
      expect.objectContaining({ sort: 'name', order: 'asc' }),
    ]);
  });

  it("totals the account's live count and all-time runs", async () => {
    const { service } = setup();

    const page = await service.listAutomations({ scope, query: listQuery() });

    expect(page.totals).toEqual({ live_count: 3, answering_count: 2, runs_started: 42 });
    expect(page.items).toEqual([{ id: AUTOMATION_PUBLIC_ID }]);
  });

  it('answers 404 team_organization_required to a personal organization', async () => {
    const { service } = setup({ organizationType: 'PERSONAL' });

    await expect(service.listAutomations({ scope, query: listQuery() })).rejects.toMatchObject({
      reason: 'team_organization_required',
    });
  });
});

describe('AutomationService.listAutomations — the two list counts (feat-launch-ui-api-gaps 12-D4, A-9)', () => {
  it("hands each row its followers and messages totals from the page's one count read", async () => {
    const { service, countService } = setup();
    countService.readListCounts.mockResolvedValueOnce({
      counts: new Map(),
      totals: new Map([[11, { followersGained: 2, messagesSent: 9 }]]),
    });

    await service.listAutomations({ scope, query: listQuery() });

    expect(countService.readListCounts).toHaveBeenCalledWith(
      expect.objectContaining({ organizationId: ORGANIZATION_ID, automationIds: [11] }),
    );
    expect(countService.readCounts).not.toHaveBeenCalled();
    expect(vi.mocked(serializeAutomationListRow)).toHaveBeenLastCalledWith(
      expect.objectContaining({ totals: { followersGained: 2, messagesSent: 9 } }),
    );
  });
});

describe('AutomationService.listSuggestions (feat-launch-ui-api-gaps 12-D5, A-17)', () => {
  it('answers every trigger type with no live automation on the account, in the list order', async () => {
    const { service, automationRepository } = setup();

    const suggestions = await service.listSuggestions({
      scope,
      channelAccountPublicId: ACCOUNT_PUBLIC_ID,
    });

    expect(automationRepository.listLiveTriggerTypes).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      channelAccountPublicId: ACCOUNT_PUBLIC_ID,
    });
    expect(suggestions.map((suggestion) => suggestion.trigger_type)).toEqual(
      AUTOMATION_TRIGGER_TYPES.filter((type) => type !== 'comment' && type !== 'story_reply'),
    );
    expect(suggestions.every((suggestion) => suggestion.reason === 'unused')).toBe(true);
  });

  it("answers 404 channel_account_not_found for an account that isn't the organization's (12-Q6)", async () => {
    const { service, automationRepository } = setup();
    automationRepository.listLiveTriggerTypes.mockResolvedValueOnce({
      channelAccountId: null,
      triggerTypes: [],
    });

    const failure = service.listSuggestions({ scope, channelAccountPublicId: ACCOUNT_PUBLIC_ID });

    await expect(failure).rejects.toBeInstanceOf(NotFoundError);
    await expect(failure).rejects.toMatchObject({ reason: 'channel_account_not_found' });
  });

  it('answers 404 team_organization_required to a personal organization, before any read', async () => {
    const { service, automationRepository } = setup({ organizationType: 'PERSONAL' });

    await expect(
      service.listSuggestions({ scope, channelAccountPublicId: ACCOUNT_PUBLIC_ID }),
    ).rejects.toMatchObject({ reason: 'team_organization_required' });
    expect(automationRepository.listLiveTriggerTypes).not.toHaveBeenCalled();
  });
});

describe('AutomationService.getAutomation (route 29)', () => {
  it('answers 404 automation_not_found for an absent or deleted automation', async () => {
    const { service } = setup({ stored: null });

    const failure = service.getAutomation({ scope, automationPublicId: AUTOMATION_PUBLIC_ID });

    await expect(failure).rejects.toBeInstanceOf(NotFoundError);
    await expect(failure).rejects.toMatchObject({ reason: 'automation_not_found' });
  });
});

describe('AutomationService.pauseAutomation (route 33)', () => {
  const pause = (mode: 'keep' | 'cancel') => ({
    scope,
    automationPublicId: AUTOMATION_PUBLIC_ID,
    mode,
    actingUserPublicId: USER_PUBLIC_ID,
  });

  it('answers 409 transition_not_allowed for a draft', async () => {
    const { service } = setup({ stored: automationRow({ status: 'draft' }) });

    const failure = service.pauseAutomation(pause('keep'));

    await expect(failure).rejects.toBeInstanceOf(ConflictError);
    await expect(failure).rejects.toMatchObject({ reason: 'transition_not_allowed' });
  });

  it.each(['keep', 'cancel'] as const)('pauses a live automation with mode %s', async (mode) => {
    const { service, automationRepository } = setup();

    const result = await service.pauseAutomation(pause(mode));

    expect(automationRepository.changeState).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      automationId: 11,
      change: { status: 'paused', isCancelledBeforeNow: mode === 'cancel' },
      updatedByUserId: 41,
    });
    expect(result.isChanged).toBe(true);
    expect(result.automation).toMatchObject({ status: 'paused' });
  });

  it('a pause with cancel ends its open runs `cancelled_by_owner` through the cancel steps; keep ends none (S-OFF-16)', async () => {
    const step = vi.fn(async () => 2);
    const { service } = setup({ cancelSteps: [step] });

    await service.pauseAutomation(pause('keep'));
    expect(step).not.toHaveBeenCalled();

    await service.pauseAutomation(pause('cancel'));
    expect(step).toHaveBeenCalledWith({
      scope,
      organizationId: ORGANIZATION_ID,
      automationId: 11,
      databaseHandle: expect.anything(),
      reason: 'cancelled_by_owner',
    });
  });

  it('answers 409 automation_recently_changed inside the 10-second lock (AL4)', async () => {
    const { service, automationRepository } = setup();
    automationRepository.readStateChangeWaitSeconds.mockResolvedValueOnce(7);

    const failure = service.pauseAutomation(pause('keep'));

    await expect(failure).rejects.toBeInstanceOf(ConflictError);
    await expect(failure).rejects.toMatchObject({
      reason: 'automation_recently_changed',
      retryAfterSeconds: 7,
    });
    expect(automationRepository.changeState).not.toHaveBeenCalled();
  });

  it('is a no-op for a paused automation with keep', async () => {
    const { service, automationRepository } = setup({
      stored: automationRow({ status: 'paused' }),
    });

    const result = await service.pauseAutomation(pause('keep'));

    expect(result.isChanged).toBe(false);
    expect(automationRepository.changeState).not.toHaveBeenCalled();
  });

  it('sets the cut-off when a kept pause is followed by cancel', async () => {
    const { service, automationRepository } = setup({
      stored: automationRow({ status: 'paused', cancelled_before_at: null }),
    });

    const result = await service.pauseAutomation(pause('cancel'));

    expect(result.isChanged).toBe(true);
    expect(automationRepository.changeState).toHaveBeenCalledWith(
      expect.objectContaining({ change: { status: 'paused', isCancelledBeforeNow: true } }),
    );
  });

  it('is a no-op for cancel when the waiting messages were already cancelled', async () => {
    const step = vi.fn(async () => 0);
    const { service, automationRepository } = setup({
      stored: automationRow({ status: 'paused', cancelled_before_at: CREATED_AT }),
      cancelSteps: [step],
    });

    const result = await service.pauseAutomation(pause('cancel'));

    expect(result.isChanged).toBe(false);
    expect(automationRepository.changeState).not.toHaveBeenCalled();
    expect(step).not.toHaveBeenCalled();
  });

  it("enqueues the account's starter-question sync after commit when a live starter one pauses", async () => {
    const { service, enqueueStarterQuestionSync } = setup({
      stored: automationRow({ trigger_type: 'starter_question' }),
      withStarterSync: true,
    });

    await service.pauseAutomation(pause('keep'));

    expect(runEnqueueAfterCommit).toHaveBeenCalledTimes(1);
    expect(enqueueStarterQuestionSync).toHaveBeenCalledWith({
      organizationPublicId: ORGANIZATION_PUBLIC_ID,
      channelAccountPublicId: ACCOUNT_PUBLIC_ID,
    });
  });

  it('answers 422 to a personal organization', async () => {
    const { service } = setup({ organizationType: 'PERSONAL' });

    await expect(service.pauseAutomation(pause('keep'))).rejects.toBeInstanceOf(
      UnprocessableEntityError,
    );
  });
});

describe('AutomationService.deleteAutomation (route 31)', () => {
  const deletion = {
    scope,
    automationPublicId: AUTOMATION_PUBLIC_ID,
    removal: { reason: null, note: null },
    deletedByUserPublicId: USER_PUBLIC_ID,
  };

  it('runs every open-run cancel step in order and sums the runs they cancelled', async () => {
    const order: string[] = [];
    const first = vi.fn(async () => {
      order.push('first');
      return 2;
    });
    const second = vi.fn(async () => {
      order.push('second');
      return 3;
    });
    const { service } = setup({ cancelSteps: [first, second] });

    const result = await service.deleteAutomation(deletion);

    expect(order).toEqual(['first', 'second']);
    expect(first).toHaveBeenCalledWith({
      // The delete route's own request scope, passed on to the run end's hook (B-08).
      scope,
      organizationId: ORGANIZATION_ID,
      automationId: 11,
      databaseHandle: expect.anything(),
    });
    expect(result).toEqual({ automationPublicId: AUTOMATION_PUBLIC_ID, cancelledRunCount: 5 });
  });

  it("cancels the channel's waiting messages when its sending port is wired", async () => {
    const { service, cancelWaitingMessages } = setup({ withSendingPort: true });

    await service.deleteAutomation(deletion);

    expect(cancelWaitingMessages).toHaveBeenCalledWith({
      organizationId: ORGANIZATION_ID,
      by: 'automation',
      id: 11,
      reason: 'automation_deleted',
    });
  });

  it('answers 404 and runs no step when a concurrent delete won', async () => {
    const step = vi.fn(async () => 1);
    const { service, automationRepository } = setup({ cancelSteps: [step] });
    automationRepository.softDelete.mockResolvedValueOnce(null);

    await expect(service.deleteAutomation(deletion)).rejects.toMatchObject({
      reason: 'automation_not_found',
    });
    expect(step).not.toHaveBeenCalled();
  });

  it('enqueues no starter-question sync for a deleted draft', async () => {
    const { service, enqueueStarterQuestionSync } = setup({
      stored: automationRow({ trigger_type: 'starter_question', status: 'draft' }),
      withStarterSync: true,
    });

    await service.deleteAutomation(deletion);

    expect(enqueueStarterQuestionSync).not.toHaveBeenCalled();
  });
});

describe('AutomationService.duplicateAutomation (route 34)', () => {
  const duplicate = {
    scope,
    automationPublicId: AUTOMATION_PUBLIC_ID,
    actingUserPublicId: USER_PUBLIC_ID,
  };

  it('copies onto the same account as "<name> (copy)", cutting a long name to fit', async () => {
    const longName = 'n'.repeat(AUTOMATION_NAME_MAX_LENGTH);
    const { service, automationRepository } = setup({ stored: automationRow({ name: longName }) });

    await service.duplicateAutomation(duplicate);

    const inserted = automationRepository.insert.mock.calls[0]?.[0] as unknown as {
      channelAccountId: number;
      createdByUserId: number;
      fields: { name: string; ref_code: string | null; keywords: string[] };
    };
    expect(inserted.channelAccountId).toBe(5);
    expect(inserted.createdByUserId).toBe(41);
    expect(inserted.fields.name).toHaveLength(AUTOMATION_NAME_MAX_LENGTH);
    expect(inserted.fields.name.endsWith(AUTOMATION_DUPLICATE_NAME_SUFFIX)).toBe(true);
    expect(inserted.fields.keywords).toEqual(['guide']);
    expect(inserted.fields.ref_code).toBeNull();
  });

  it('never splits an emoji when it cuts the name — the shared copy name (11.A-C2)', async () => {
    const name = `${'n'.repeat(AUTOMATION_NAME_MAX_LENGTH - AUTOMATION_DUPLICATE_NAME_SUFFIX.length - 1)}😀`;
    const { service, automationRepository } = setup({ stored: automationRow({ name }) });

    await service.duplicateAutomation(duplicate);

    const inserted = automationRepository.insert.mock.calls[0]?.[0] as unknown as {
      fields: { name: string };
    };
    expect(inserted.fields.name).toBe(
      `${'n'.repeat(AUTOMATION_NAME_MAX_LENGTH - AUTOMATION_DUPLICATE_NAME_SUFFIX.length - 1)}${AUTOMATION_DUPLICATE_NAME_SUFFIX}`,
    );
  });

  it('drops the next-post window and linked media of a "next post" automation', async () => {
    const { service, automationRepository } = setup({
      stored: automationRow({
        target_scope: 'next',
        target_starts_at: CREATED_AT,
        target_ends_at: CREATED_AT,
        target_instagram_media_id: '17900000000000001',
      }),
    });

    await service.duplicateAutomation(duplicate);

    expect(automationRepository.insert.mock.calls[0]?.[0]).toMatchObject({
      fields: {
        target_scope: 'next',
        target_starts_at: null,
        target_ends_at: null,
        target_instagram_media_id: null,
      },
    });
  });
});

describe('AutomationService — a lost ref-code race (fix-automation-ref-code-race R-D1, B-06)', () => {
  const duplicate = {
    scope,
    automationPublicId: AUTOMATION_PUBLIC_ID,
    actingUserPublicId: USER_PUBLIC_ID,
  };

  /** A node-postgres unique violation, wrapped in `cause` as Drizzle throws it. */
  function uniqueViolation(constraint: string): Error {
    return new Error('Failed query', {
      cause: Object.assign(new Error('duplicate key value violates unique constraint'), {
        code: '23505',
        constraint,
      }),
    });
  }

  it("answers 409 automation_ref_code_exists when the copy's free link name was taken meanwhile (AC-3)", async () => {
    const { service, automationRepository } = setup({
      stored: automationRow({ trigger_type: 'ref_link', ref_code: 'spring' }),
    });
    automationRepository.insert.mockRejectedValueOnce(
      uniqueViolation('idx_automations_account_ref_code'),
    );

    const refusal = await service.duplicateAutomation(duplicate).catch((error: unknown) => error);

    expect(refusal).toBeInstanceOf(ConflictError);
    expect(refusal).toMatchObject({
      reason: 'automation_ref_code_exists',
      message: 'errors:automationRefCodeTaken',
    });
  });

  it("leaves another index's unique violation alone (AC-4)", async () => {
    const { service, automationRepository } = setup({
      stored: automationRow({ trigger_type: 'ref_link', ref_code: 'spring' }),
    });
    const other = uniqueViolation('idx_automations_public_id');
    automationRepository.insert.mockRejectedValueOnce(other);

    await expect(service.duplicateAutomation(duplicate)).rejects.toBe(other);
  });
});

describe('AutomationService.findAutomationIdForFilter', () => {
  it("answers the automation's internal id, deleted ones included, or null", async () => {
    const found = setup({ stored: automationRow({ deleted_at: CREATED_AT }) });
    await expect(
      found.service.findAutomationIdForFilter({
        scope,
        organizationId: ORGANIZATION_ID,
        automationPublicId: AUTOMATION_PUBLIC_ID,
      }),
    ).resolves.toBe(11);

    const missing = setup({ stored: null });
    await expect(
      missing.service.findAutomationIdForFilter({
        scope,
        organizationId: ORGANIZATION_ID,
        automationPublicId: AUTOMATION_PUBLIC_ID,
      }),
    ).resolves.toBeNull();
  });
});

// fix-automation-delivery-and-builder #21 (D8, D9): the run engine is told what the save removed —
// never "everything of this automation".
describe('AutomationService.updateAutomation — what a save removes (#21)', () => {
  const text = (body: string) => ({ kind: 'text', wait_minutes: 0, text: body }) as const;
  const question = { on: true, wordings: ['What is it?'] };
  const steps = {
    email: question,
    phone: question,
    messages: [text('One'), text('Two'), text('Three')],
  };
  const stored = (status: 'live' | 'paused' | 'draft') => automationRow({ status, steps });
  const saved = (next: object) =>
    save({ steps: next } as Parameters<AutomationService['updateAutomation']>[0]['changes']);

  it.each(['live', 'paused'] as const)(
    'a %s one: names the steps turned off and how many messages are kept',
    async (status) => {
      const { service, cancelRemovedSteps, cancelWaitingMessages } = setup({
        stored: stored(status),
        withSendingPort: true,
        planFeatures: CREATOR_PLAN_FEATURES,
      });

      await service.updateAutomation(
        saved({ ...steps, email: { ...question, on: false }, messages: [text('One')] }),
      );

      expect(cancelRemovedSteps).toHaveBeenCalledTimes(1);
      expect(cancelRemovedSteps).toHaveBeenCalledWith({
        scope,
        databaseHandle: expect.anything(),
        organizationId: ORGANIZATION_ID,
        automationId: 11,
        channel: 'instagram',
        steps: ['email'],
        messagePlaces: [
          { number: 1, isKept: true, next: { number: 1, kind: 'text' } },
          { number: 2, isKept: false, next: null },
          { number: 3, isKept: false, next: null },
        ],
      });
      expect(cancelWaitingMessages).not.toHaveBeenCalled();
    },
  );

  it('a step turned off with every message kept removes no list message', async () => {
    const { service, cancelRemovedSteps } = setup({
      stored: stored('live'),
      planFeatures: CREATOR_PLAN_FEATURES,
    });

    await service.updateAutomation(saved({ ...steps, phone: { ...question, on: false } }));

    expect(cancelRemovedSteps).toHaveBeenCalledWith(
      expect.objectContaining({ steps: ['phone'], messagePlaces: null }),
    );
  });

  it('ends nothing when the save changes words, adds a message, or edits a draft', async () => {
    const live = setup({ stored: stored('live'), planFeatures: CREATOR_PLAN_FEATURES });
    await live.service.updateAutomation(
      saved({ ...steps, messages: [...steps.messages, text('Four')] }),
    );
    expect(live.cancelRemovedSteps).not.toHaveBeenCalled();

    const draft = setup({ stored: stored('draft'), planFeatures: CREATOR_PLAN_FEATURES });
    await draft.service.updateAutomation(saved({ messages: [text('One')] }));
    expect(draft.cancelRemovedSteps).not.toHaveBeenCalled();
  });
});

describe('AutomationService.updateAutomation — the starter-question sync (fix-starter-question-resync B-04)', () => {
  const QUESTIONS = ['Price?', 'Shipping?'];

  function starterRow(overrides: Partial<AutomationWithAccountRow> = {}) {
    return automationRow({
      trigger_type: 'starter_question',
      keywords: [],
      starter_questions: QUESTIONS,
      ...overrides,
    });
  }

  it('re-syncs Instagram when a live starter-question automation moves to ref_link (AC-3)', async () => {
    const { service, enqueueStarterQuestionSync } = setup({
      stored: starterRow(),
      withStarterSync: true,
      planFeatures: CREATOR_PLAN_FEATURES,
    });

    await service.updateAutomation(save({ trigger_type: 'ref_link', ref_code: 'promo' }));

    expect(enqueueStarterQuestionSync).toHaveBeenCalledTimes(1);
    expect(enqueueStarterQuestionSync).toHaveBeenCalledWith({
      organizationPublicId: ORGANIZATION_PUBLIC_ID,
      channelAccountPublicId: ACCOUNT_PUBLIC_ID,
    });
  });

  it('re-syncs when it moves back to starter_question with its stored questions (AC-3)', async () => {
    const { service, enqueueStarterQuestionSync } = setup({
      stored: starterRow({ trigger_type: 'ref_link', ref_code: 'promo' }),
      withStarterSync: true,
      planFeatures: CREATOR_PLAN_FEATURES,
    });

    await service.updateAutomation(save({ trigger_type: 'starter_question' }));

    expect(enqueueStarterQuestionSync).toHaveBeenCalledTimes(1);
  });

  it('queues no sync for a draft moved off starter_question (AC-3)', async () => {
    const { service, enqueueStarterQuestionSync } = setup({
      stored: starterRow({ status: 'draft' }),
      withStarterSync: true,
    });

    await service.updateAutomation(save({ trigger_type: 'ref_link', ref_code: 'promo' }));

    expect(enqueueStarterQuestionSync).not.toHaveBeenCalled();
  });

  it('refuses a live move to starter_question that takes the account past four questions (AC-6)', async () => {
    const { service, automationRepository, channelAccountPort, enqueueStarterQuestionSync } = setup(
      {
        stored: starterRow({ trigger_type: 'ref_link', ref_code: 'promo' }),
        withStarterSync: true,
        planFeatures: CREATOR_PLAN_FEATURES,
        otherLiveStarterQuestions: ['One?', 'Two?', 'Three?'],
      },
    );
    channelAccountPort.readAutomationAccount.mockResolvedValue(CONNECTED_ACCOUNT);

    const refused = service.updateAutomation(save({ trigger_type: 'starter_question' }));

    // D-1: go-live's account checks answer a live save — `409 automation_not_ready` (fix B-01).
    await expect(refused).rejects.toBeInstanceOf(ConflictError);
    await expect(refused).rejects.toMatchObject({
      reason: 'automation_not_ready',
      errorItems: [expect.objectContaining({ reason: 'starter_questions_over_limit' })],
    });
    expect(automationRepository.update).not.toHaveBeenCalled();
    expect(enqueueStarterQuestionSync).not.toHaveBeenCalled();
  });

  it('refuses a live starter-question edit that repeats another live question (AC-6)', async () => {
    const { service, automationRepository, channelAccountPort, enqueueStarterQuestionSync } = setup(
      {
        stored: starterRow(),
        withStarterSync: true,
        planFeatures: CREATOR_PLAN_FEATURES,
        otherLiveStarterQuestions: ['  price? '],
      },
    );
    channelAccountPort.readAutomationAccount.mockResolvedValue(CONNECTED_ACCOUNT);

    await expect(
      service.updateAutomation(save({ starter_questions: ['Price?', 'Returns?'] })),
    ).rejects.toMatchObject({
      reason: 'automation_not_ready',
      errorItems: [expect.objectContaining({ reason: 'starter_question_repeated' })],
    });
    expect(automationRepository.update).not.toHaveBeenCalled();
    expect(enqueueStarterQuestionSync).not.toHaveBeenCalled();
  });

  it('never blocks an unrelated live edit on the account-wide question checks (AC-6)', async () => {
    const { service, automationRepository, enqueueStarterQuestionSync } = setup({
      stored: starterRow(),
      withStarterSync: true,
      planFeatures: CREATOR_PLAN_FEATURES,
      otherLiveStarterQuestions: ['One?', 'Two?', 'Three?', 'Price?'],
    });

    await service.updateAutomation(save({ name: 'Renamed' }));

    expect(automationRepository.listOtherLiveStarterQuestions).not.toHaveBeenCalled();
    expect(automationRepository.update).toHaveBeenCalledTimes(1);
    expect(enqueueStarterQuestionSync).not.toHaveBeenCalled();
  });
});

describe('AutomationService — the keyword-shared warning names the one that answers (AUTO-3, #45)', () => {
  const POST = '17900000000000001';
  const OLDER = new Date('2026-11-20T09:00:00.000Z');
  const NEWER = new Date('2026-11-21T09:00:00.000Z');

  /** Another live automation of the account the clash read answers. */
  function clashRow(overrides: Record<string, unknown> = {}) {
    return {
      id: 21,
      public_id: 'aut_other000000000000000',
      name: 'Any post',
      keywords: ['qaauto'],
      keyword_match: 'contains',
      published_at: NEWER,
      trigger_type: 'comment',
      target_scope: 'any',
      ad_id: null,
      ...overrides,
    };
  }

  /** A live rename of the stored automation: its warnings, as the save answers them. */
  async function warningsOfLiveSave({
    stored,
    others,
  }: {
    stored: AutomationWithAccountRow;
    others: ReturnType<typeof clashRow>[];
  }) {
    const { service, automationRepository } = setup({ stored });
    automationRepository.listOtherLiveSharingKeywords.mockResolvedValueOnce(others as never);
    const saved = await service.updateAutomation({
      scope,
      automationPublicId: AUTOMATION_PUBLIC_ID,
      changes: { name: stored.name },
      expectedUpdatedAt: undefined,
      updatedByUserPublicId: USER_PUBLIC_ID,
    } as Parameters<AutomationService['updateAutomation']>[0]);
    return { warnings: saved.warnings, automationRepository };
  }

  it('an older one on one post answers there first; the newer "any post" one everywhere else', async () => {
    const { warnings, automationRepository } = await warningsOfLiveSave({
      stored: automationRow({
        name: 'On the post',
        keywords: ['qaauto'],
        target_scope: 'specific',
        target_instagram_media_id: POST,
        published_at: OLDER,
      } as Partial<AutomationWithAccountRow>),
      others: [clashRow()],
    });

    expect(automationRepository.listOtherLiveSharingKeywords).toHaveBeenCalledWith(
      expect.objectContaining({ exactTarget: { kind: 'media', id: POST } }),
    );
    expect(warnings).toEqual([
      {
        reason: 'keyword_shared',
        field: 'keywords',
        messageKey: 'errors:automationWarnings.keywordSharedOnTarget',
        messageParams: {
          keyword: 'qaauto',
          name: 'Any post',
          winner: 'On the post',
          broad: 'Any post',
        },
      },
    ]);
  });

  it('a broad save names the other one, set on its ad, as the one that answers there first', async () => {
    const { warnings, automationRepository } = await warningsOfLiveSave({
      stored: automationRow({
        name: 'Any ad',
        trigger_type: 'ad_comment',
        keywords: ['qaauto'],
        published_at: NEWER,
      } as Partial<AutomationWithAccountRow>),
      others: [
        clashRow({ name: 'One ad', trigger_type: 'ad_comment', ad_id: '23850000000000001' }),
      ],
    });

    expect(automationRepository.listOtherLiveSharingKeywords).toHaveBeenCalledWith(
      expect.objectContaining({ exactTarget: null }),
    );
    expect(warnings[0]).toMatchObject({
      messageKey: 'errors:automationWarnings.keywordSharedOnTarget',
      messageParams: { name: 'One ad', winner: 'One ad', broad: 'Any ad' },
    });
  });

  it('two broad ones keep the newest-go-live message', async () => {
    const { warnings } = await warningsOfLiveSave({
      stored: automationRow({
        name: 'Older any post',
        keywords: ['qaauto'],
        published_at: OLDER,
      } as Partial<AutomationWithAccountRow>),
      others: [clashRow()],
    });

    expect(warnings).toEqual([
      expect.objectContaining({
        messageKey: 'errors:automationWarnings.keywordShared',
        messageParams: { keyword: 'qaauto', name: 'Any post', winner: 'Any post' },
      }),
    ]);
  });
});

describe('AutomationService.goLiveAutomation — lock order (fix-starter-question-resync P-D6a)', () => {
  it("takes the organization's save lock before it locks the account, so a live save's question count and go-live take turns", async () => {
    const { service } = setup({ stored: automationRow({ status: 'draft' }) });
    const order: string[] = [];
    vi.mocked(acquireResourceQuotaLock).mockImplementationOnce(async () => {
      order.push('save lock');
    });
    const channelAccountPort = (
      service as unknown as {
        channelAccountPort: { readAutomationAccount: ReturnType<typeof vi.fn> };
      }
    ).channelAccountPort;
    channelAccountPort.readAutomationAccount.mockImplementationOnce(async () => {
      order.push('account lock');
      return null;
    });

    await expect(
      service.goLiveAutomation({
        scope,
        automationPublicId: AUTOMATION_PUBLIC_ID,
        actingUserPublicId: USER_PUBLIC_ID,
      } as Parameters<AutomationService['goLiveAutomation']>[0]),
    ).rejects.toBeInstanceOf(NotFoundError);

    expect(acquireResourceQuotaLock).toHaveBeenCalledWith(
      expect.objectContaining({
        namespace: RESOURCE_QUOTA_LOCK_NAMESPACE.AUTOMATION_NEXT_POST,
        key: ORGANIZATION_ID,
      }),
    );
    expect(order).toEqual(['save lock', 'account lock']);
  });
});

describe('AutomationService — a "specific" post is one of the account\'s stored posts (fix-lane-two D16, #51)', () => {
  const STORED_POST = '17900000000004242';
  const UNKNOWN_POST = '17900000000009999';
  const NOT_STORED = {
    field: 'target_instagram_media_id',
    reason: 'target_post_not_found',
    messageKey: 'errors:automationProblems.target_post_not_found',
  };

  function specificRow(overrides: Partial<AutomationWithAccountRow> = {}) {
    return automationRow({
      target_scope: 'specific',
      target_instagram_media_id: STORED_POST,
      ...overrides,
    });
  }

  /** The service over this row with the account connected and these posts stored. */
  function setupWith({
    stored,
    storedPostIds,
    unavailablePostIds = [],
  }: {
    stored: AutomationWithAccountRow;
    storedPostIds?: readonly string[];
    /** Stored, but gone or a story — an available-post read leaves them out (#51). */
    unavailablePostIds?: readonly string[];
  }) {
    const context = setup({
      stored,
      planFeatures: CREATOR_PLAN_FEATURES,
      unavailablePostIds,
      ...(storedPostIds === undefined ? {} : { storedPostIds }),
    });
    context.channelAccountPort.readAutomationAccount.mockResolvedValue(CONNECTED_ACCOUNT);
    return context;
  }

  describe('go-live', () => {
    it("refuses a post the account has not stored — another account's or a made-up id — with from_post's problem", async () => {
      const { service, automationRepository, readStoredPostPublishedAt } = setupWith({
        stored: specificRow({ status: 'draft', target_instagram_media_id: UNKNOWN_POST }),
        storedPostIds: [STORED_POST],
      });

      const refused = service.goLiveAutomation(goLiveInput());

      await expect(refused).rejects.toBeInstanceOf(ConflictError);
      await expect(refused).rejects.toMatchObject({
        reason: 'automation_not_ready',
        errorItems: [expect.objectContaining(NOT_STORED)],
      });
      expect(readStoredPostPublishedAt).toHaveBeenCalledWith({
        scope,
        organizationId: ORGANIZATION_ID,
        channelAccountId: 5,
        mediaId: UNKNOWN_POST,
        isAvailablePostOnly: true,
      });
      expect(automationRepository.changeState).not.toHaveBeenCalled();
    });

    it('refuses a stored post Instagram reported gone, or a stored story — only a post a comment automation can still target counts (#51)', async () => {
      const { service, automationRepository, readStoredPostPublishedAt } = setupWith({
        stored: specificRow({ status: 'draft' }),
        storedPostIds: [STORED_POST],
        unavailablePostIds: [STORED_POST],
      });

      const refused = service.goLiveAutomation(goLiveInput());

      await expect(refused).rejects.toMatchObject({
        reason: 'automation_not_ready',
        errorItems: [expect.objectContaining(NOT_STORED)],
      });
      expect(readStoredPostPublishedAt).toHaveBeenCalledWith(
        expect.objectContaining({ mediaId: STORED_POST, isAvailablePostOnly: true }),
      );
      expect(automationRepository.changeState).not.toHaveBeenCalled();
    });

    it('takes a stored post live', async () => {
      const { service, automationRepository, readStoredPostPublishedAt } = setupWith({
        stored: specificRow({ status: 'draft' }),
        storedPostIds: [STORED_POST],
      });

      await expect(service.goLiveAutomation(goLiveInput())).resolves.toMatchObject({
        isChanged: true,
      });
      expect(readStoredPostPublishedAt).toHaveBeenCalledTimes(1);
      expect(automationRepository.changeState).toHaveBeenCalledTimes(1);
    });

    it('a shared-post start is checked the same way', async () => {
      const { service } = setupWith({
        stored: specificRow({
          status: 'paused',
          trigger_type: 'shared_post',
          target_instagram_media_id: UNKNOWN_POST,
        }),
        storedPostIds: [STORED_POST],
      });

      await expect(service.goLiveAutomation(goLiveInput())).rejects.toMatchObject({
        reason: 'automation_not_ready',
        errorItems: [expect.objectContaining(NOT_STORED)],
      });
    });

    it('with no stored-post port wired, the post counts as not stored — as for from_post', async () => {
      const { service } = setupWith({ stored: specificRow({ status: 'draft' }) });

      await expect(service.goLiveAutomation(goLiveInput())).rejects.toMatchObject({
        reason: 'automation_not_ready',
        errorItems: [expect.objectContaining(NOT_STORED)],
      });
    });

    it("never looks up a story reply's story — a story is not kept as a post", async () => {
      const { service, readStoredPostPublishedAt } = setupWith({
        stored: specificRow({
          status: 'draft',
          trigger_type: 'story_reply',
          target_instagram_media_id: null,
          target_instagram_story_id: '17800000000000001',
        }),
        storedPostIds: [],
      });

      await expect(service.goLiveAutomation(goLiveInput())).resolves.toMatchObject({
        isChanged: true,
      });
      expect(readStoredPostPublishedAt).not.toHaveBeenCalled();
    });
  });

  describe('a save', () => {
    it('refuses a live save that moves the post to one not stored, and saves nothing', async () => {
      const { service, automationRepository } = setupWith({
        stored: specificRow(),
        storedPostIds: [STORED_POST],
      });

      const refused = service.updateAutomation(save({ target_instagram_media_id: UNKNOWN_POST }));

      await expect(refused).rejects.toBeInstanceOf(ConflictError);
      await expect(refused).rejects.toMatchObject({
        reason: 'automation_not_ready',
        errorItems: [expect.objectContaining(NOT_STORED)],
      });
      expect(automationRepository.update).not.toHaveBeenCalled();
    });

    it('refuses a live save that turns the target to a specific post not stored', async () => {
      const { service, automationRepository } = setupWith({
        stored: automationRow(),
        storedPostIds: [STORED_POST],
      });

      await expect(
        service.updateAutomation(
          save({ target_scope: 'specific', target_instagram_media_id: UNKNOWN_POST }),
        ),
      ).rejects.toMatchObject({
        reason: 'automation_not_ready',
        errorItems: [expect.objectContaining(NOT_STORED)],
      });
      expect(automationRepository.update).not.toHaveBeenCalled();
    });

    it('refuses a live save that moves the post to a stored one Instagram reported gone, or a stored story (#51)', async () => {
      const { service, automationRepository } = setupWith({
        stored: specificRow(),
        storedPostIds: [STORED_POST, UNKNOWN_POST],
        unavailablePostIds: [UNKNOWN_POST],
      });

      await expect(
        service.updateAutomation(save({ target_instagram_media_id: UNKNOWN_POST })),
      ).rejects.toMatchObject({
        reason: 'automation_not_ready',
        errorItems: [expect.objectContaining(NOT_STORED)],
      });
      expect(automationRepository.update).not.toHaveBeenCalled();
    });

    it("a from_post save still reads a gone post's time — only the specific check asks for a post still there (#51)", async () => {
      const { service, automationRepository, readStoredPostPublishedAt } = setupWith({
        stored: automationRow({ status: 'draft' }),
        storedPostIds: [STORED_POST],
        unavailablePostIds: [STORED_POST],
      });

      await service.updateAutomation(
        save({ target_scope: 'from_post', target_instagram_media_id: STORED_POST }),
      );

      expect(readStoredPostPublishedAt).toHaveBeenCalledWith(
        expect.objectContaining({ mediaId: STORED_POST, isAvailablePostOnly: false }),
      );
      expect(automationRepository.update).toHaveBeenCalledWith(
        expect.objectContaining({
          fields: expect.objectContaining({ target_starts_at: STORED_POST_PUBLISHED_AT }),
        }),
      );
    });

    it('saves a live move to a stored post', async () => {
      const { service, automationRepository } = setupWith({
        stored: automationRow(),
        storedPostIds: [STORED_POST],
      });

      await service.updateAutomation(
        save({ target_scope: 'specific', target_instagram_media_id: STORED_POST }),
      );

      expect(automationRepository.update).toHaveBeenCalledTimes(1);
    });

    it('never checks a live save that leaves the post as it is', async () => {
      const { service, automationRepository, readStoredPostPublishedAt } = setupWith({
        stored: specificRow({ target_instagram_media_id: UNKNOWN_POST }),
        storedPostIds: [],
      });

      await service.updateAutomation(save({ name: 'Renamed' }));

      expect(readStoredPostPublishedAt).not.toHaveBeenCalled();
      expect(automationRepository.update).toHaveBeenCalledTimes(1);
    });

    it.each(['draft', 'paused'] as const)(
      'a %s save keeps any id — only going live is checked',
      async (status) => {
        const { service, automationRepository, readStoredPostPublishedAt } = setupWith({
          stored: specificRow({ status }),
          storedPostIds: [],
        });

        await service.updateAutomation(save({ target_instagram_media_id: UNKNOWN_POST }));

        expect(readStoredPostPublishedAt).not.toHaveBeenCalled();
        expect(automationRepository.update).toHaveBeenCalledTimes(1);
      },
    );
  });
});

describe('AutomationService — a target id the scope does not use is forgotten (#17, C1)', () => {
  const POST = '17900000000004242';
  const STORY = '17800000000004242';
  const NONE = { target_instagram_media_id: null, target_instagram_story_id: null };
  const POST_ONLY = { ...NONE, target_instagram_media_id: POST };
  const STORY_ONLY = { ...NONE, target_instagram_story_id: STORY };
  const TARGET_DATES = {
    target_starts_at: new Date('2026-12-01T10:00:00.000Z'),
    target_ends_at: new Date('2100-01-01T10:00:00.000Z'),
  };
  const OPEN_END = { ...TARGET_DATES, target_ends_at: null };

  function setupConnected(stored: AutomationWithAccountRow) {
    const context = setup({ stored, planFeatures: CREATOR_PLAN_FEATURES, storedPostIds: [POST] });
    context.channelAccountPort.readAutomationAccount.mockResolvedValue(CONNECTED_ACCOUNT);
    return context;
  }

  it.each([
    [{ target_scope: 'any' }, NONE],
    [{ target_scope: 'between', ...TARGET_DATES }, NONE],
    [{ target_scope: 'next' }, NONE],
    [{ target_scope: 'specific' }, POST_ONLY],
    [{ target_scope: 'from_post', ...OPEN_END }, POST_ONLY],
    [{ target_scope: 'specific', trigger_type: 'story_reply' }, STORY_ONLY],
    [{ target_scope: 'any', trigger_type: 'live_comment' }, NONE],
    [{ target_scope: 'next_live', trigger_type: 'live_comment' }, NONE],
  ])(
    'go-live and a duplicate of a stored draft %o clear the ids it does not use',
    async (overrides, kept) => {
      const { service, automationRepository } = setupConnected(
        automationRow({
          status: 'draft',
          target_instagram_media_id: POST,
          target_instagram_story_id: STORY,
          ...overrides,
        }),
      );

      await service.goLiveAutomation(goLiveInput());
      await service.duplicateAutomation({
        scope,
        automationPublicId: AUTOMATION_PUBLIC_ID,
        actingUserPublicId: USER_PUBLIC_ID,
      });

      expect(automationRepository.changeState).toHaveBeenCalledWith(
        expect.objectContaining({ change: expect.objectContaining({ targetIds: kept }) }),
      );
      expect(automationRepository.insert.mock.calls[0]?.[0]).toMatchObject({ fields: kept });
    },
  );

  it('a linked "next post" keeps its post on a save and when it goes live again', async () => {
    const linked = automationRow({
      status: 'paused',
      target_scope: 'next',
      target_starts_at: CREATED_AT,
      next_post_status: 'linked',
      next_post_linked_at: CREATED_AT,
      target_instagram_media_id: POST,
    });
    const { service, automationRepository } = setupConnected(linked);

    await service.updateAutomation(save({ name: 'Renamed', target_instagram_story_id: STORY }));
    await service.goLiveAutomation(goLiveInput());

    expect(automationRepository.update).toHaveBeenCalledWith(
      expect.objectContaining({
        fields: expect.objectContaining(POST_ONLY),
        nextPost: { status: 'linked', linkedAt: CREATED_AT },
      }),
    );
    expect(automationRepository.changeState).toHaveBeenCalledWith(
      expect.objectContaining({
        change: { status: 'live', nextPost: undefined, targetIds: POST_ONLY },
      }),
    );
  });

  it('a linked "next post" still refuses another scope or post (409 next_post_already_linked)', async () => {
    const { service, automationRepository } = setupConnected(
      automationRow({
        target_scope: 'next',
        target_starts_at: CREATED_AT,
        next_post_status: 'linked',
        next_post_linked_at: CREATED_AT,
        target_instagram_media_id: POST,
      }),
    );

    for (const changes of [
      { target_scope: 'any' },
      { target_instagram_media_id: '17900000000009999' },
      { target_instagram_media_id: null },
    ]) {
      await expect(service.updateAutomation(save(changes))).rejects.toMatchObject({
        reason: 'next_post_already_linked',
      });
    }
    expect(automationRepository.update).not.toHaveBeenCalled();
  });
});
