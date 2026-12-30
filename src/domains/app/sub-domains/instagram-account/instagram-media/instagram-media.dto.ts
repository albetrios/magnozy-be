import { z } from 'zod';
import {
  INSTAGRAM_ID_MAX_LENGTH,
  INSTAGRAM_ID_REGEX,
} from '@/shared/constants/instagram.constants.js';
import {
  INSTAGRAM_MEDIA_CURSOR_MAX_LENGTH,
  INSTAGRAM_MEDIA_IDS_MAX_COUNT,
  INSTAGRAM_MEDIA_KINDS,
  INSTAGRAM_MEDIA_PAGE_SIZE,
  INSTAGRAM_MEDIA_TYPES,
} from './instagram-media.constants.js';

/**
 * Query of `GET /app/social/instagram/accounts/{channel_account_id}/stories` and
 * `…/collaborative-media` (routes 14 and feat-instagram-collabs-and-media route 3, routes-final
 * § 2.C.8): Meta's own paging.
 *
 * @remarks
 * `limit` 1–50, default 25; `after` is the previous page's `meta.pagination.next`, 1–1000 characters,
 * passed back untouched (never trimmed). A live list passes both on to Instagram. Strict: an unknown
 * query field is a `400`.
 */
export const ListInstagramMediaQueryDto = z
  .object({
    limit: z.coerce
      .number()
      .int()
      .min(1)
      .max(INSTAGRAM_MEDIA_PAGE_SIZE.maximum)
      .default(INSTAGRAM_MEDIA_PAGE_SIZE.default),
    after: z.string().min(1).max(INSTAGRAM_MEDIA_CURSOR_MAX_LENGTH).optional(),
  })
  .strict();

/** The parsed query of {@link ListInstagramMediaQueryDto}. */
export type ListInstagramMediaQueryInput = z.infer<typeof ListInstagramMediaQueryDto>;

/** Whether a list names 1–50 Instagram media ids (digits), each once. */
function areInstagramMediaIds(instagramMediaIds: readonly string[]): boolean {
  return (
    instagramMediaIds.length <= INSTAGRAM_MEDIA_IDS_MAX_COUNT &&
    new Set(instagramMediaIds).size === instagramMediaIds.length &&
    instagramMediaIds.every((instagramMediaId) => INSTAGRAM_ID_REGEX.test(instagramMediaId))
  );
}

/** The `instagram_media_ids` lookup: up to 50 Instagram media ids, comma-separated, each once. */
const instagramMediaIdsFilterSchema = z
  .string()
  .max(INSTAGRAM_MEDIA_IDS_MAX_COUNT * (INSTAGRAM_ID_MAX_LENGTH + 1))
  .refine((value) => areInstagramMediaIds(value.split(',')), {
    message: 'errors:validation.instagramMediaIds',
  })
  .meta({
    description: `Only these stored posts: up to ${INSTAGRAM_MEDIA_IDS_MAX_COUNT} Instagram media ids, comma-separated, each once. One page without a next one; a post that is not stored is left out. Not together with after, kind or media_type.`,
    example: '17895695668004550,17895695668004551',
  });

/** `instagram_media_ids` names the posts itself, so it takes neither a page nor a filter. */
function isMediaIdsLookupAlone(query: {
  instagram_media_ids?: string | undefined;
  after?: string | undefined;
  kind?: string | undefined;
  media_type?: string | undefined;
}): boolean {
  return (
    query.instagram_media_ids === undefined ||
    (query.after === undefined && query.kind === undefined && query.media_type === undefined)
  );
}

/**
 * Query of `GET /app/social/instagram/accounts/{channel_account_id}/media` — the post picker
 * (route 13; feat-instagram-collabs-and-media route 1, IM4): the paging of
 * {@link ListInstagramMediaQueryDto} plus the two optional filters, or the posts by their ids.
 *
 * @remarks
 * `kind` (`post` · `reel` · `ad_post`) and `media_type` (`image` · `video` · `carousel_album`), one
 * value each, may combine; a value outside its list is a `400` on that field. `instagram_media_ids`
 * with `after` or a filter is a `400` too. Strict.
 */
export const ListInstagramPostsQueryDto = ListInstagramMediaQueryDto.extend({
  kind: z.enum(INSTAGRAM_MEDIA_KINDS).optional(),
  media_type: z.enum(INSTAGRAM_MEDIA_TYPES).optional(),
  instagram_media_ids: instagramMediaIdsFilterSchema.optional(),
})
  .strict()
  .refine(isMediaIdsLookupAlone, {
    path: ['instagram_media_ids'],
    message: 'errors:validation.instagramMediaIdsAlone',
  });

/** The parsed query of {@link ListInstagramPostsQueryDto}. */
export type ListInstagramPostsQueryInput = z.infer<typeof ListInstagramPostsQueryDto>;

/**
 * Body of `POST /app/social/instagram/accounts/{channel_account_id}/media/refresh`: none (or `{}`) for
 * the newest posts, or `instagram_media_ids` — 1–50 posts of a page whose picture links ended or that
 * are not stored yet.
 *
 * @remarks
 * Digits, each id once; a repeat, an unknown field or an empty list is a `400`. Strict.
 */
export const RefreshInstagramMediaDto = z
  .object({
    instagram_media_ids: z
      .array(z.string().regex(INSTAGRAM_ID_REGEX))
      .min(1)
      .max(INSTAGRAM_MEDIA_IDS_MAX_COUNT)
      .refine((instagramMediaIds) => areInstagramMediaIds(instagramMediaIds), {
        message: 'errors:validation.eachValueOnce',
      })
      .optional(),
  })
  .strict()
  .nullish();

/** The parsed body of {@link RefreshInstagramMediaDto}. */
export type RefreshInstagramMediaInput = z.infer<typeof RefreshInstagramMediaDto>;
