import type { FastifyPluginAsync } from 'fastify';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT } from '@/shared/middlewares/rate-limit/rate-limit-presets.constants.js';
import { requireOrganizationPermission } from '@/shared/utils/auth/authorization.util.js';
import { APP_PERMISSIONS } from '@/domains/app/app.permissions.js';
import { channelAccountIdParamsDto } from '@/domains/app/sub-domains/channel-account/channel-account.dto.js';
import type { InstagramMediaService } from './instagram-media.service.js';
import { createInstagramMediaController } from './instagram-media.controller.js';
import {
  ListInstagramMediaQueryDto,
  ListInstagramPostsQueryDto,
  RefreshInstagramMediaDto,
} from './instagram-media.dto.js';

/**
 * Returns the Fastify plugin that registers the post and story pickers (routes-final § 2.C —
 * routes 13–14) and the collaborative-media list (feat-instagram-collabs-and-media route 3),
 * mounted under `/api/v1/app`: `GET /social/instagram/accounts/{channel_account_id}/media`, answered
 * from the stored posts, and its `POST …/media/refresh`, which reads them from Instagram;
 * `…/stories` and `…/collaborative-media`, each read live from Meta for the named account (IA15,
 * P47) behind a 60 s cache (IM7).
 *
 * @remarks
 * Gate: `instagram-account:read` on all four (2.C.4) — Owner, Admin, Editor and Viewer: whoever picks a
 * post may ask for the newest ones, as every open of the picker did before. The reads ride the global
 * limiter, as every plain authenticated read does; the refresh the organization-scoped one, as every
 * write. The query is `limit` 1–50 and `after`, strict; the post picker adds the optional `kind` and
 * `media_type` filters (IM4), or takes `instagram_media_ids` alone.
 */
export function instagramMediaRoutes(service: InstagramMediaService): FastifyPluginAsync {
  const controller = createInstagramMediaController(service);

  return async (app) => {
    const zodApplication = app.withTypeProvider<ZodTypeProvider>();
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/media',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List Instagram posts and reels',
          description:
            "Returns one page of the named Instagram account's posts and reels, newest first, from the stored posts — kind (post, reel, ad_post), type, product type, caption, media link (falling back to the thumbnail, then the permalink), thumbnail link (a carousel without one shows its first item's picture), permalink, publish time, comment and like counts, a carousel's items (each with its thumbnail link), the post's collaborators (up to 5, each with username and invite status accepted or pending — empty when the post has none, the connection lacks pages_read_engagement, or Meta refuses the read), and is_link_expired: true when Instagram's picture or video link has ended, so the post has to be read again before the picture loads. Instagram is called only when the stored posts cannot answer: an account whose posts were never read reads its newest 50 once, and a page past the oldest post read so far reads the 50 before it (a filtered page up to three times, so it may hold fewer than limit items while has_more is true). A post published since the last read shows after POST …/media/refresh. Optional filters kind (post, reel, ad_post) and media_type (image, video, carousel_album) may combine. instagram_media_ids (up to 50, comma-separated, alone) answers those stored posts in one page instead, never calls Instagram, and leaves out a post that is not stored. Paging: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. An after value from Instagram itself, held by a page opened before this change, is still read live. 400 for a kind or media_type outside its list, or instagram_media_ids with after or a filter. 404 channel_account_not_found for another organization's, a revoked or a non-Instagram account; 404 instagram_reconnect_required when the account or its connection is error, or Meta refuses its token (the connection and its accounts then need a reconnect); 503 instagram_unavailable (with Retry-After) when Instagram had to be read and is down or throttling, or — without calling Meta — when the account's Meta usage pace says wait (95 % or more, Retry-After = Meta's time to regain access), and no stored post can be shown. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: ListInstagramPostsQueryDto,
        },
      },
      controller.listInstagramMedia,
    );
    zodApplication.post<{ Params: { channel_account_id: string } }>(
      '/social/instagram/accounts/:channel_account_id/media/refresh',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT,
        config: {
          ...ORGANIZATION_SCOPED_AUTHED_RATE_LIMIT.config,
          planGate: {
            open: "reads the account's own posts from Instagram and stores them — no paid work",
          },
        },
        schema: {
          summary: 'Refresh Instagram posts and reels',
          description:
            "Reads the named account's posts from Instagram now and stores them, so the post list shows them: new posts are added, known ones updated, and ones Instagram no longer lists leave the list. Without a body it reads the newest posts — 50, or up to 200 when more were published since the last read; a refresh within 10 seconds of the last one answers the stored state without calling Instagram (is_from_instagram false), and two at the same time call it once. With instagram_media_ids (1–50) it reads only those posts, and only where the stored copy is missing or its links ended (is_link_expired) — for the pictures a page shows; a post Instagram answers nothing for is not asked about again for a day. Answers channel_account_id, refreshed_at (when the newest posts were last read; null when never), is_from_instagram and added_count (posts added to the list). No X-Idempotency-Key: a repeat lands in the same state. 400 for an empty or over-long list, a value that is not an Instagram media id, or a repeat. 404 channel_account_not_found for another organization's, a revoked or a non-Instagram account; 409 instagram_not_connected when the account or its connection needs a reconnect (a refused token breaks the connection first); 422 on a personal organization; 503 instagram_unavailable (with Retry-After) when Instagram is down or throttling, or the account's Meta usage pace says wait — nothing is stored then. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          body: RefreshInstagramMediaDto,
        },
      },
      controller.refreshInstagramMedia,
    );
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/stories',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List live Instagram stories',
          description:
            "Returns one page of the named Instagram account's stories that are live now, read live from Meta with its connection's token for the story picker — type, media and thumbnail links, permalink, publish time, and when each ends (24 hours after it was published). Stores each story read from Meta, so a story-reply automation's dates can match a reply to it; the same answer is served from a 60-second cache, cleared when the connection breaks, reconnects, disconnects or its accounts change. Paging is Meta's own cursor: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. 404 channel_account_not_found for another organization's, a revoked or a non-Instagram account; 404 instagram_reconnect_required when the account or its connection is error, or Meta refuses its token; 503 instagram_unavailable (with Retry-After) when Meta is down or throttling, or — without calling Meta — when the account's Meta usage pace says wait (95 % or more, Retry-After = Meta's time to regain access); each read records the connection's Meta usage, so browsing never uses up the budget DMs need. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: ListInstagramMediaQueryDto,
        },
      },
      controller.listInstagramStories,
    );
    zodApplication.get(
      '/social/instagram/accounts/:channel_account_id/collaborative-media',
      {
        onRequest: [app.authenticate],
        preHandler: [requireOrganizationPermission(APP_PERMISSIONS.INSTAGRAM_ACCOUNT_READ)],
        schema: {
          summary: 'List collab posts other creators own',
          description:
            "Returns one page of the collab posts other Instagram creators own that the named account was invited to, read live from Meta with its connection's token — read-only. Each item has the post's fields Meta gives (kind, type, product type, caption, media and thumbnail links, permalink, publish time, comment and like counts), the owner's username, and is_automatable false with not_automatable_reason not_owner: only a post's owner can reply to, hide or delete its comments, so these posts can never be an automation's target. Stores nothing; the same answer is served from a 60-second cache, cleared when the connection breaks, reconnects, disconnects or its accounts change. Paging is Meta's own cursor: limit 1–50 (default 25), after = the previous page's meta.pagination.next; no total. 404 channel_account_not_found for another organization's, a revoked or a non-Instagram account; 404 instagram_reconnect_required when the account or its connection is error, or Meta refuses its token; 503 instagram_unavailable (with Retry-After) when Meta is down or throttling, or — without calling Meta — when the account's Meta usage pace says wait (95 % or more, Retry-After = Meta's time to regain access); each read records the connection's Meta usage. Team organizations only. Requires INSTAGRAM_ACCOUNT_READ permission.",
          tags: ['Instagram account'],
          params: channelAccountIdParamsDto,
          querystring: ListInstagramMediaQueryDto,
        },
      },
      controller.listInstagramCollaborativeMedia,
    );
  };
}
