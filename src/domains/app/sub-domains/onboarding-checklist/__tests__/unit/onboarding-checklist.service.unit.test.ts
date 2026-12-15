import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import { NotFoundError } from '@/shared/errors/index.js';
import type { OnboardingChecklistRepository } from '@/domains/app/sub-domains/onboarding-checklist/onboarding-checklist.repository.js';
import { OnboardingChecklistService } from '@/domains/app/sub-domains/onboarding-checklist/onboarding-checklist.service.js';
import type { OnboardingChecklistRow } from '@/domains/app/sub-domains/onboarding-checklist/onboarding-checklist.types.js';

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

const ORGANIZATION_PUBLIC_ID = 'org_a1b2c3d4e5f6g7h8i9j0k';
const ORGANIZATION_ID = 7;
const scope = PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: ORGANIZATION_PUBLIC_ID });

/** The repository's four booleans, every step set to `value`, then the overrides. */
function checklistRow(
  value: boolean,
  overrides: Partial<OnboardingChecklistRow> = {},
): OnboardingChecklistRow {
  return {
    accountConnected: value,
    firstAutomationLive: value,
    firstInboxReply: value,
    firstBroadcastSent: value,
    ...overrides,
  };
}

/**
 * The onboarding checklist service's own decisions (feat-launch-ui-api-remainder route 13, 6-D1)
 * with the repository and the organization service mocked: one unit under the caller's scope, the
 * team check before any read, the repository asked by the organization's internal id, and its four
 * booleans answered as route 13's snake_case `data`.
 */
describe('OnboardingChecklistService', () => {
  let organizationType: string;
  let repository: { readChecklist: ReturnType<typeof vi.fn> };
  const organizationService = {
    requireOrganizationByPublicId: vi.fn(async () => ({
      id: ORGANIZATION_ID,
      type: organizationType,
    })),
  } as unknown as OrganizationService;

  beforeEach(() => {
    vi.clearAllMocks();
    organizationType = 'TEAM';
    repository = { readChecklist: vi.fn(async () => checklistRow(false)) };
  });

  function service(): OnboardingChecklistService {
    return new OnboardingChecklistService(
      repository as unknown as Pick<OnboardingChecklistRepository, 'readChecklist'>,
      organizationService,
    );
  }

  it("reads the caller's organization in one unit under the caller's scope", async () => {
    await service().readChecklist({ scope });

    expect(withAppDatabaseContext).toHaveBeenCalledTimes(1);
    expect(withAppDatabaseContext).toHaveBeenCalledWith(expect.objectContaining({ scope }));
    expect(organizationService.requireOrganizationByPublicId).toHaveBeenCalledWith(
      ORGANIZATION_PUBLIC_ID,
    );
    expect(repository.readChecklist).toHaveBeenCalledWith(ORGANIZATION_ID);
  });

  it('answers every step not done for a new organization', async () => {
    await expect(service().readChecklist({ scope })).resolves.toStrictEqual({
      account_connected: false,
      first_automation_live: false,
      first_inbox_reply: false,
      first_broadcast_sent: false,
    });
  });

  it('answers every step done once the organization has done them all', async () => {
    repository.readChecklist.mockResolvedValueOnce(checklistRow(true));

    await expect(service().readChecklist({ scope })).resolves.toStrictEqual({
      account_connected: true,
      first_automation_live: true,
      first_inbox_reply: true,
      first_broadcast_sent: true,
    });
  });

  it.each([
    ['accountConnected', 'account_connected'],
    ['firstAutomationLive', 'first_automation_live'],
    ['firstInboxReply', 'first_inbox_reply'],
    ['firstBroadcastSent', 'first_broadcast_sent'],
  ] as const)('answers %s alone as %s', async (stepName, fieldName) => {
    repository.readChecklist.mockResolvedValueOnce(checklistRow(false, { [stepName]: true }));

    const data = await service().readChecklist({ scope });

    expect(data[fieldName]).toBe(true);
    expect(Object.values(data).filter(Boolean)).toHaveLength(1);
  });

  it('answers 404 team_organization_required for a personal organization, before any read', async () => {
    organizationType = 'PERSONAL';

    const refused = service().readChecklist({ scope });

    await expect(refused).rejects.toBeInstanceOf(NotFoundError);
    await expect(refused).rejects.toMatchObject({
      statusCode: 404,
      reason: 'team_organization_required',
    });
    expect(repository.readChecklist).not.toHaveBeenCalled();
  });

  it('lets a missing organization fail as the organization service fails it', async () => {
    const missing = new NotFoundError('Organization');
    vi.mocked(organizationService.requireOrganizationByPublicId).mockRejectedValueOnce(missing);

    await expect(service().readChecklist({ scope })).rejects.toBe(missing);
    expect(repository.readChecklist).not.toHaveBeenCalled();
  });
});
