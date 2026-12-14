import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import type { OnboardingChecklistService } from './onboarding-checklist.service.js';

/**
 * Builds the handler map of the onboarding checklist (feat-launch-ui-api-remainder route 13): reads
 * the organization scope from the token, calls {@link OnboardingChecklistService.readChecklist} and
 * wraps the four booleans. A read — no audit entry.
 */
export function createOnboardingChecklistController(service: OnboardingChecklistService) {
  return {
    readChecklist: async (request: FastifyRequest, _reply: FastifyReply) => {
      const data = await service.readChecklist({ scope: requireOrganizationScope(request) });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
  };
}
