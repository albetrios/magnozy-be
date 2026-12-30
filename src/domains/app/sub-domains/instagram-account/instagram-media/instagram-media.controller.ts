import type { FastifyReply, FastifyRequest } from 'fastify';
import { paginatedResponse, successResponse } from '@/shared/utils/http/response.util.js';
import {
  getRequestIdentifier,
  requireOrganizationScope,
} from '@/shared/utils/http/request.util.js';
import { validateChannelAccountIdParam } from '@/domains/app/sub-domains/channel-account/channel-account.validator.js';
import type { InstagramMediaService } from './instagram-media.service.js';
import type { InstagramMediaPage } from './instagram-media.types.js';
import {
  validateListInstagramMediaQuery,
  validateListInstagramPostsQuery,
  validateRefreshInstagramMedia,
} from './instagram-media.validator.js';

/**
 * A picker page as the list envelope: `meta.pagination` = `{ per_page, next, has_more }`, no
 * `estimated_total` (IA16).
 */
function toPickerResponse<TItem>({
  page,
  request,
}: {
  page: InstagramMediaPage<TItem>;
  request: FastifyRequest;
}) {
  return paginatedResponse({
    data: page.items,
    request_id: getRequestIdentifier(request),
    pagination: {
      per_page: page.limit,
      next: page.nextCursor,
      has_more: page.nextCursor !== null,
    },
  });
}

/** A request with the `{channel_account_id}` path parameter (routes 13–14, collaborative media). */
type AccountMediaRequest = FastifyRequest<{ Params: { channel_account_id: string } }>;

/**
 * Builds the handler map for the post and story pickers (routes-final § 2.C — routes 13–14) and the
 * collaborative-media list (feat-instagram-collabs-and-media route 3), and the post list's refresh:
 * reads the organization scope and the account's id, validates the query or the body, calls
 * {@link InstagramMediaService} and shapes the answer. No audit entry: the refresh stores what
 * Instagram already shows, nobody's own change.
 */
export function createInstagramMediaController(service: InstagramMediaService) {
  return {
    listInstagramMedia: async (request: AccountMediaRequest, _reply: FastifyReply) => {
      const channelAccountPublicId = validateChannelAccountIdParam(
        request.params.channel_account_id,
      );
      const { limit, after, kind, media_type, instagram_media_ids } =
        validateListInstagramPostsQuery(request.query);
      const scope = requireOrganizationScope(request);
      if (instagram_media_ids !== undefined) {
        const page = await service.listMediaByIds({
          scope,
          channelAccountPublicId,
          instagramMediaIds: instagram_media_ids.split(','),
        });
        return toPickerResponse({ page, request });
      }
      const page = await service.listMedia({
        scope,
        channelAccountPublicId,
        limit,
        after,
        kind,
        mediaType: media_type,
        requestId: getRequestIdentifier(request),
      });
      return toPickerResponse({ page, request });
    },
    refreshInstagramMedia: async (request: AccountMediaRequest, _reply: FastifyReply) => {
      const channelAccountPublicId = validateChannelAccountIdParam(
        request.params.channel_account_id,
      );
      const body = validateRefreshInstagramMedia(request.body);
      const data = await service.refreshMedia({
        scope: requireOrganizationScope(request),
        channelAccountPublicId,
        instagramMediaIds: body?.instagram_media_ids,
        requestId: getRequestIdentifier(request),
      });
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
    listInstagramStories: async (request: AccountMediaRequest, _reply: FastifyReply) => {
      const channelAccountPublicId = validateChannelAccountIdParam(
        request.params.channel_account_id,
      );
      const { limit, after } = validateListInstagramMediaQuery(request.query);
      const page = await service.listStories({
        scope: requireOrganizationScope(request),
        channelAccountPublicId,
        limit,
        after,
        requestId: getRequestIdentifier(request),
      });
      return toPickerResponse({ page, request });
    },
    listInstagramCollaborativeMedia: async (request: AccountMediaRequest, _reply: FastifyReply) => {
      const channelAccountPublicId = validateChannelAccountIdParam(
        request.params.channel_account_id,
      );
      const { limit, after } = validateListInstagramMediaQuery(request.query);
      const page = await service.listCollaborativeMedia({
        scope: requireOrganizationScope(request),
        channelAccountPublicId,
        limit,
        after,
        requestId: getRequestIdentifier(request),
      });
      return toPickerResponse({ page, request });
    },
  };
}
