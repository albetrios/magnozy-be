import { beforeEach, describe, expect, it, vi } from 'vitest';

const { exec, mget, set } = vi.hoisted(() => ({ exec: vi.fn(), mget: vi.fn(), set: vi.fn() }));
vi.mock('@/infrastructure/cache/redis.client.js', () => ({
  redisConnection: { mget, pipeline: () => ({ set, exec }) },
}));

import {
  rememberUnansweredMedia,
  withoutUnansweredMedia,
} from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media-unanswered.throttle.js';

const channelAccountPublicId = 'cha_1';

/** The posts Instagram answered nothing for: asked about once a day, not on every open of a page. */
describe('the unanswered-media throttle', () => {
  beforeEach(() => {
    for (const mock of [exec, mget, set]) mock.mockReset();
  });

  it('leaves out the posts it remembers', async () => {
    mget.mockResolvedValue([null, '1', null]);
    await expect(
      withoutUnansweredMedia({ channelAccountPublicId, instagramMediaIds: ['1', '2', '3'] }),
    ).resolves.toEqual(['1', '3']);
  });

  it('remembers each post for a day', async () => {
    await rememberUnansweredMedia({ channelAccountPublicId, instagramMediaIds: ['1', '2'] });
    expect(set.mock.calls).toEqual([
      ['app:instagram_media_unanswered:cha_1:1', '1', 'EX', 86_400],
      ['app:instagram_media_unanswered:cha_1:2', '1', 'EX', 86_400],
    ]);
    expect(exec).toHaveBeenCalledTimes(1);
  });

  it('asks Redis nothing for no posts', async () => {
    await expect(
      withoutUnansweredMedia({ channelAccountPublicId, instagramMediaIds: [] }),
    ).resolves.toEqual([]);
    await rememberUnansweredMedia({ channelAccountPublicId, instagramMediaIds: [] });
    expect(mget).not.toHaveBeenCalled();
    expect(exec).not.toHaveBeenCalled();
  });

  it('lets every post through when Redis is down, and never fails the refresh', async () => {
    mget.mockRejectedValue(new Error('redis down'));
    exec.mockRejectedValue(new Error('redis down'));
    await expect(
      withoutUnansweredMedia({ channelAccountPublicId, instagramMediaIds: ['1', '2'] }),
    ).resolves.toEqual(['1', '2']);
    await expect(
      rememberUnansweredMedia({ channelAccountPublicId, instagramMediaIds: ['1'] }),
    ).resolves.toBeUndefined();
  });
});
