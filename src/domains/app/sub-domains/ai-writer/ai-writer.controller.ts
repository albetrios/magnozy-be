import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import type { AiWriterService } from './ai-writer.service.js';
import {
  validateAiBroadcastMessageBody,
  validateAiSuggestionsBody,
} from './ai-writer.validator.js';

/**
 * Builds the handler map for the AI writer routes (routes-final § 8 — routes 15, 16): reads the
 * organization scope, validates the body, calls {@link AiWriterService} and answers its output.
 * Nothing is written, so no audit entry.
 */
export function createAiWriterController(service: AiWriterService) {
  return {
    suggest: async (request: FastifyRequest, _reply: FastifyReply) => {
      const data = await service.suggest({
        caller: { scope: requireOrganizationScope(request) },
        input: validateAiSuggestionsBody(request.body),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    writeBroadcastMessage: async (request: FastifyRequest, _reply: FastifyReply) => {
      const data = await service.writeBroadcastMessage({
        caller: { scope: requireOrganizationScope(request) },
        input: validateAiBroadcastMessageBody(request.body),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
  };
}
