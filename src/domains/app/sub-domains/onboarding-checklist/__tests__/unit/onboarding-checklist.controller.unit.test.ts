import type { FastifyReply, FastifyRequest } from 'fastify';
import { describe, expect, it, vi } from 'vitest';
import { ForbiddenError, UnauthorizedError } from '@/shared/errors/index.js';
import { createOnboardingChecklistController } from '@/domains/app/sub-domains/onboarding-checklist/onboarding-checklist.controller.js';
import type { OnboardingChecklistService } from '@/domains/app/sub-domains/onboarding-checklist/onboarding-checklist.service.js';

const scope = { organizationPublicId: 'org_aaaaaaaaaaaaaaaaaaaaa' };
const data = {
  account_connected: true,
  first_automation_live: false,
  first_inbox_reply: true,
  first_broadcast_sent: false,
};

function requestWith(principalScope: unknown): FastifyRequest {
  return { principalScope, id: 'request-1' } as unknown as FastifyRequest;
}

/**
 * The onboarding checklist controller (feat-launch-ui-api-remainder route 13): relays the
 * organization scope from the token, wraps the service's four booleans in the success envelope, and
 * refuses a caller without an organization before the service is asked.
 */
describe('createOnboardingChecklistController', () => {
  const service = {
    readChecklist: vi.fn(async () => data),
  } as unknown as OnboardingChecklistService;
  const controller = createOnboardingChecklistController(service);
  const reply = {} as FastifyReply;

  it('passes the organization scope and answers the four booleans in the envelope', async () => {
    const response = await controller.readChecklist(requestWith(scope), reply);

    expect(service.readChecklist).toHaveBeenCalledWith({ scope });
    expect(response).toStrictEqual({ data, meta: { request_id: 'request-1' } });
  });

  it('refuses a caller with no organization scope without reading', async () => {
    vi.mocked(service.readChecklist).mockClear();

    await expect(
      controller.readChecklist(requestWith({ userPublicId: 'usr_aaaaaaaaaaaaaaaaaaaaa' }), reply),
    ).rejects.toBeInstanceOf(ForbiddenError);
    expect(service.readChecklist).not.toHaveBeenCalled();
  });

  it('refuses an unauthenticated request without reading', async () => {
    vi.mocked(service.readChecklist).mockClear();

    await expect(controller.readChecklist(requestWith(undefined), reply)).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    expect(service.readChecklist).not.toHaveBeenCalled();
  });
});
