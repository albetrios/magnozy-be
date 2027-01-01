import { withAppDatabaseContext } from '@/infrastructure/database/contexts/database-context.js';
import { assertTeamOrganizationForRead } from '@/domains/tenancy/sub-domains/organization/organization-capability.js';
import type { OrganizationService } from '@/domains/tenancy/sub-domains/organization/organization.service.js';
import type { OnboardingChecklistRepository } from './onboarding-checklist.repository.js';
import { serializeOnboardingChecklist } from './onboarding-checklist.serializer.js';
import type {
  OnboardingChecklistOutput,
  OnboardingChecklistReadInput,
} from './onboarding-checklist.types.js';

/**
 * The onboarding checklist (feat-launch-ui-api-remainder § 6, route 13): whether the organization
 * has done each first step — an account connected, an automation live, an inbox reply, a broadcast
 * sent.
 *
 * @remarks
 * A read model: no table, no cache, no writes, no audit entry. The repository and the organization
 * service are injected (the container passes the production instances, tests their fakes).
 */
export class OnboardingChecklistService {
  constructor(
    private readonly repository: Pick<OnboardingChecklistRepository, 'readChecklist'>,
    private readonly organizationService: Pick<
      OrganizationService,
      'requireOrganizationByPublicId'
    >,
  ) {}

  /**
   * Reads the organization's checklist (route 13, 6-D1).
   *
   * @remarks
   * Algorithm: one unit under the caller's RLS context — the organization, the team check, one
   * statement of four `EXISTS`. Failure modes: `404 team_organization_required` on a personal
   * organization. Side effects: none; no cache (6.10).
   */
  async readChecklist({ scope }: OnboardingChecklistReadInput): Promise<OnboardingChecklistOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationService.requireOrganizationByPublicId(
          scope.organizationPublicId,
        );
        assertTeamOrganizationForRead({ organization });
        return serializeOnboardingChecklist(await this.repository.readChecklist(organization.id));
      },
      readOnly: true,
    });
  }
}
