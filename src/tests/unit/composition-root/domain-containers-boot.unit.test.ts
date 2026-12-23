/**
 * Boot test: `createDomainContainers()` assembles every domain at boot, wires the
 * two-phase offboarding services (user, organization) deterministically, and
 * returns the same shape across HTTP and worker entrypoints; both composition roots
 * (the worker's and the API's `domainContainersPlugin`) wire the membership leave step.
 *
 * Backs plan #53 (`p2-replace-attach`).
 */
import Fastify from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { domainContainersPlugin } from '@/domains/domain-containers.plugin.js';
import type { AppContainer } from '@/domains/app/app.container.js';
import type { TenancyContainer } from '@/domains/tenancy/tenancy.container.js';
import type { MembershipLeavePort } from '@/domains/tenancy/sub-domains/membership/membership.service.js';
import { createDomainContainers, createWorkerContainers } from '@/worker-containers.js';

/**
 * Ends a membership through the root's wired leave step and expects the app's conversation release
 * to receive it unchanged (fix-lane-nine-edge-cases C5) — never the unwired `null`.
 */
async function expectLeaveStepWiredToConversationRelease({
  tenancyDomain,
  appDomain,
}: {
  tenancyDomain: TenancyContainer;
  appDomain: AppContainer;
}): Promise<void> {
  const release = vi
    .spyOn(appDomain.instagramConversationService, 'releaseEndedMembership')
    .mockResolvedValue(undefined);
  const { leaveStep } = tenancyDomain.membershipService as unknown as {
    leaveStep: MembershipLeavePort | null;
  };
  const input = {
    scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: 'org_a1b2c3d4e5f6g7h8i9j0k' }),
    organizationId: 7,
    membershipId: 11,
  };

  expect(leaveStep).not.toBeNull();
  await leaveStep?.releaseEndedMembership(input);
  expect(release).toHaveBeenCalledWith(input);

  // A role change reaches the same release (fix-inbox-truth-and-handover MR1).
  const releaseHolds = vi
    .spyOn(appDomain.instagramConversationService, 'releaseMembershipHolds')
    .mockResolvedValue(undefined);
  const roleChange = { ...input, permissionCodes: ['contact:read'] };
  await leaveStep?.releaseMembershipHolds(roleChange);
  expect(releaseHolds).toHaveBeenCalledWith(roleChange);
}

describe('domain containers — boot composition root', () => {
  it('builds every domain container at boot', () => {
    const containers = createDomainContainers();

    expect(containers.userDomain.userService).toBeDefined();
    expect(containers.userDomain.userDataExportService).toBeDefined();
    expect(containers.userDomain.userSettingsService).toBeDefined();
    expect(containers.userDomain.userNotificationPreferencesService).toBeDefined();

    expect(containers.tenancyDomain.organizationService).toBeDefined();
    expect(containers.tenancyDomain.membershipService).toBeDefined();
    expect(containers.tenancyDomain.authorizationService).toBeDefined();
    expect(containers.tenancyDomain.permissionService).toBeDefined();

    expect(containers.authDomain.authService).toBeDefined();
    expect(containers.authDomain.authSessionService).toBeDefined();
    expect(containers.authDomain.authMethodService).toBeDefined();

    expect(containers.auditDomain.auditService).toBeDefined();
    expect(containers.billingDomain.stripeWebhookService).toBeDefined();
    expect(containers.notifyDomain.notificationService).toBeDefined();
    expect(containers.notifyDomain.webhookService).toBeDefined();
    expect(containers.uploadDomain.uploadService).toBeDefined();
    // The worker's Instagram account jobs (R40) and webhook processing use the app domain's account service.
    expect(containers.appDomain.instagramAccountService).toBeDefined();
  });

  it('wires user offboarding services on UserService at boot (no late attach)', () => {
    const containers = createDomainContainers();
    type WiredUserService = {
      authSessionService: unknown;
      authMethodService: unknown;
      offboardingUploadService: unknown;
    };
    const userService = containers.userDomain.userService as unknown as WiredUserService;

    expect(userService.authSessionService).toBe(containers.authDomain.authSessionService);
    expect(userService.authMethodService).toBe(containers.authDomain.authMethodService);
    expect(userService.offboardingUploadService).toBe(containers.uploadDomain.uploadService);
  });

  it('wires upload offboarding on OrganizationService at boot (no late attach)', () => {
    const containers = createDomainContainers();
    type WiredOrganizationService = { offboardingUploadService: unknown };
    const organizationService = containers.tenancyDomain
      .organizationService as unknown as WiredOrganizationService;

    expect(organizationService.offboardingUploadService).toBe(
      containers.uploadDomain.uploadService,
    );
  });

  it("wires the auth session service's place lookup into OrganizationService at boot (change-billing-and-team D3)", () => {
    const containers = createDomainContainers();
    type WiredOrganizationService = { placeLookup: unknown };
    const organizationService = containers.tenancyDomain
      .organizationService as unknown as WiredOrganizationService;

    // The one IP-to-place lookup sign-in uses — never a second file read, never the unwired default.
    expect(organizationService.placeLookup).toBe(containers.authDomain.authSessionService);
  });

  it("wires the membership leave step to the app's conversation release in the worker root (fix-lane-nine-edge-cases C5)", async () => {
    await expectLeaveStepWiredToConversationRelease(createWorkerContainers());
  });

  it("wires the membership leave step to the app's conversation release in the API root (fix-lane-nine-edge-cases C5)", async () => {
    const application = Fastify();
    try {
      await application.register(domainContainersPlugin);
      await application.ready();
      await expectLeaveStepWiredToConversationRelease(application);
    } finally {
      await application.close();
    }
  });

  it('createWorkerContainers and createDomainContainers expose the same domain keys', () => {
    const workerRoot = createWorkerContainers();
    const apiRoot = createDomainContainers();
    expect(Object.keys(workerRoot).sort()).toEqual(Object.keys(apiRoot).sort());
  });
});
