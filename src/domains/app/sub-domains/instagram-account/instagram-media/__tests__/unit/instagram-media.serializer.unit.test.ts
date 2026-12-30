import { describe, expect, it } from 'vitest';
import type { InstagramMediaRow } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.repository.js';
import { serverNow } from '@/shared/utils/infrastructure/server-clock.util.js';
import {
  readInstagramMediaKind,
  readInstagramMediaProductType,
  readInstagramMediaType,
  readInstagramTimestamp,
  serializeInstagramMediaItem,
  serializeInstagramStory,
  serializeStoredInstagramMediaItem,
} from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.serializer.js';

/**
 * The post and story picker objects (routes-final § 2.C.6, IA15, IA16): Meta's answer mapped key for
 * key — upper-case types lowered, `kind` from the product type, `media_url` falling back to the
 * thumbnail then the permalink, `timestamp` → `published_at`, `children.data` → `children`, a
 * story's `expires_at` 24 hours after it was published.
 */
describe('Instagram media serializers', () => {
  describe('a stored post', () => {
    const graphData = {
      id: '18030000000000002',
      caption: 'Behind the scenes',
      media_type: 'VIDEO',
      media_product_type: 'REELS',
      media_url: 'https://cdn.example.com/reel.mp4',
      thumbnail_url: 'https://cdn.example.com/reel.jpg',
      permalink: 'https://www.instagram.com/reel/AcmeReel/',
      timestamp: '2026-11-19T08:30:00+0000',
      comments_count: 4,
    };
    const collaborators = [
      {
        instagram_user_id: '17841400000000077',
        username: 'other.studio',
        invite_status: 'accepted' as const,
      },
    ];
    const storedPost = (overrides: Partial<InstagramMediaRow> = {}) =>
      ({
        instagram_media_id: graphData.id,
        graph_data: graphData,
        published_at: new Date('2026-11-19T08:30:00.000Z'),
        synced_at: new Date(serverNow()),
        collaborators,
        like_count: 0,
        ...overrides,
      }) as InstagramMediaRow;

    it('is the item a live read gives, with the stored collaborators; a hidden like count stays null', () => {
      expect(
        serializeStoredInstagramMediaItem({
          post: storedPost(),
          isCollaboratorsAccessGranted: true,
        }),
      ).toEqual({ ...serializeInstagramMediaItem(graphData), like_count: null, collaborators });
    });

    it('has no collaborators without the permission to read them (IM3)', () => {
      expect(
        serializeStoredInstagramMediaItem({
          post: storedPost(),
          isCollaboratorsAccessGranted: false,
        }).collaborators,
      ).toEqual([]);
    });

    it('says when its picture link ended; a post with only its page as media link never does', () => {
      const synced_at = new Date(serverNow() - 25 * 60 * 60_000);
      const isExpired = (post: InstagramMediaRow) =>
        serializeStoredInstagramMediaItem({ post, isCollaboratorsAccessGranted: true })
          .is_link_expired;
      expect(isExpired(storedPost({ synced_at }))).toBe(true);
      const { media_url: _mediaUrl, thumbnail_url: _thumbnailUrl, ...withoutPicture } = graphData;
      expect(isExpired(storedPost({ synced_at, graph_data: withoutPicture }))).toBe(false);
    });
  });

  it('shapes a carousel post: types lowered, timestamp as ISO, children flattened', () => {
    const item = serializeInstagramMediaItem({
      id: '18030000000000004',
      caption: 'Three colours, one price — comment SHOP',
      media_type: 'CAROUSEL_ALBUM',
      media_product_type: 'FEED',
      media_url: 'https://cdn.example.com/cover.jpg',
      permalink: 'https://www.instagram.com/p/AcmeCarousel/',
      timestamp: '2026-11-18T12:00:00+0000',
      comments_count: 31,
      like_count: 512,
      children: {
        data: [
          {
            id: '18030000000000005',
            media_type: 'IMAGE',
            media_url: 'https://cdn.example.com/red.jpg',
          },
          { id: '18030000000000006', media_type: 'VIDEO' },
        ],
      },
    });

    expect(item).toEqual({
      instagram_media_id: '18030000000000004',
      kind: 'post',
      caption: 'Three colours, one price — comment SHOP',
      media_type: 'carousel_album',
      media_product_type: 'feed',
      media_url: 'https://cdn.example.com/cover.jpg',
      // No top-level thumbnail: a carousel takes its first child's picture (IM5).
      thumbnail_url: 'https://cdn.example.com/red.jpg',
      permalink: 'https://www.instagram.com/p/AcmeCarousel/',
      published_at: '2026-11-18T12:00:00.000Z',
      comments_count: 31,
      like_count: 512,
      children: [
        {
          instagram_media_id: '18030000000000005',
          media_type: 'image',
          media_url: 'https://cdn.example.com/red.jpg',
          thumbnail_url: null,
        },
        {
          instagram_media_id: '18030000000000006',
          media_type: 'video',
          media_url: null,
          thumbnail_url: null,
        },
      ],
      collaborators: [],
      is_link_expired: false,
    });
  });

  it('shapes a reel without children, and leaves what Instagram omits null', () => {
    const item = serializeInstagramMediaItem({
      id: '18030000000000002',
      media_type: 'VIDEO',
      media_product_type: 'REELS',
      timestamp: '2026-11-19T08:30:00+0000',
    });

    expect(item).toMatchObject({
      instagram_media_id: '18030000000000002',
      kind: 'reel',
      caption: null,
      media_type: 'video',
      media_product_type: 'reels',
      media_url: null,
      permalink: null,
      published_at: '2026-11-19T08:30:00.000Z',
      comments_count: null,
      like_count: null,
      children: null,
    });
  });

  it('reads an unknown type, a missing timestamp and empty children as null', () => {
    const item = serializeInstagramMediaItem({
      id: '18030000000000007',
      media_type: 'HOLOGRAM',
      media_product_type: 'BILLBOARD',
      children: { data: [] },
    });

    expect(item.media_type).toBeNull();
    expect(item.media_product_type).toBeNull();
    expect(item.published_at).toBeNull();
    expect(item.children).toBeNull();
  });

  it.each([
    ['feed', 'post'],
    ['reels', 'reel'],
    ['ad', 'ad_post'],
    ['story', 'post'],
    [null, 'post'],
  ] as const)('reads the kind of a %s product type as %s (IA15)', (productType, kind) => {
    expect(readInstagramMediaKind(productType)).toBe(kind);
  });

  it('falls back to the thumbnail, then the permalink, when Meta sends no media_url (plan:L811)', () => {
    const base = { id: '18030000000000008', timestamp: '2026-11-19T08:30:00+0000' };

    expect(
      serializeInstagramMediaItem({
        ...base,
        thumbnail_url: 'https://cdn.example.com/thumb.jpg',
        permalink: 'https://www.instagram.com/p/A/',
      }).media_url,
    ).toBe('https://cdn.example.com/thumb.jpg');
    expect(
      serializeInstagramMediaItem({ ...base, permalink: 'https://www.instagram.com/p/A/' })
        .media_url,
    ).toBe('https://www.instagram.com/p/A/');
    expect(
      serializeInstagramMediaItem({
        ...base,
        media_url: 'https://cdn.example.com/full.jpg',
        thumbnail_url: 'https://cdn.example.com/thumb.jpg',
      }).media_url,
    ).toBe('https://cdn.example.com/full.jpg');
  });

  it('shapes a story that ends 24 hours after it was published', () => {
    expect(
      serializeInstagramStory({
        id: '17900000000000002',
        media_type: 'VIDEO',
        media_url: 'https://cdn.example.com/story.mp4',
        thumbnail_url: 'https://cdn.example.com/story.jpg',
        permalink: 'https://www.instagram.com/stories/acme.shop/17900000000000002/',
        timestamp: '2026-11-21T09:40:00+0000',
      }),
    ).toEqual({
      instagram_story_id: '17900000000000002',
      media_type: 'video',
      media_url: 'https://cdn.example.com/story.mp4',
      thumbnail_url: 'https://cdn.example.com/story.jpg',
      permalink: 'https://www.instagram.com/stories/acme.shop/17900000000000002/',
      published_at: '2026-11-21T09:40:00.000Z',
      expires_at: '2026-11-22T09:40:00.000Z',
    });
  });

  it('gives a story without a readable timestamp no end time, and never a carousel type', () => {
    expect(
      serializeInstagramStory({ id: '17900000000000003', media_type: 'CAROUSEL_ALBUM' }),
    ).toMatchObject({ media_type: null, published_at: null, expires_at: null });
  });

  it('reads the value lists and timestamps it maps', () => {
    expect(readInstagramMediaType('IMAGE')).toBe('image');
    expect(readInstagramMediaType(undefined)).toBeNull();
    expect(readInstagramMediaProductType('AD')).toBe('ad');
    expect(readInstagramMediaProductType('STORY')).toBe('story');
    expect(readInstagramMediaProductType('LIVE')).toBe('live');
    expect(readInstagramTimestamp('2026-11-20T10:00:00+0000')?.toISOString()).toBe(
      '2026-11-20T10:00:00.000Z',
    );
    expect(readInstagramTimestamp('not a time')).toBeNull();
    expect(readInstagramTimestamp(1_700_000_000)).toBeNull();
  });
});
