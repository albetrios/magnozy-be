import type { FastifyReply, FastifyRequest } from 'fastify';
import { paginatedResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import type { BroadcastRecipientService } from './broadcast-recipient.service.js';
import { validateListBroadcastRecipientsQuery } from './broadcast-recipient.validator.js';

/** A request on one broadcast's recipients (11-R2). */
type BroadcastRecipientsRequest = FastifyRequest<{ Params: { broadcast_id: string } }>;

/**
 * Builds the handler map for the broadcast recipient report (feat-launch-ui-api-gaps § 11.B —
 * `GET /app/broadcasts/{broadcast_id}/recipients`, registered in `broadcast.routes.ts`): reads the
 * organization scope, validates the path id and query, calls {@link BroadcastRecipientService} and
 * shapes the page.
 *
 * @remarks
 * A read: no audit entry. The page's `meta` carries `recipients_kept_until` beside `pagination`
 * (11.B-D8).
 */
export function createBroadcastRecipientController(service: BroadcastRecipientService) {
  return {
    listBroadcastRecipients: async (request: BroadcastRecipientsRequest, _reply: FastifyReply) => {
      const page = await service.listRecipients({
        scope: requireOrganizationScope(request),
        broadcastPublicId: validatePublicIdParam({
          value: request.params.broadcast_id,
          fieldName: 'broadcast_id',
        }),
        query: validateListBroadcastRecipientsQuery(request.query),
      });
      return paginatedResponse({
        data: page.items,
        request_id: getRequestIdentifier(request),
        pagination: {
          per_page: page.limit,
          next: page.next_cursor,
          has_more: page.has_more,
        },
        extraMeta: { recipients_kept_until: page.recipients_kept_until },
      });
    },
  };
}
