import { describe, expect, it } from 'vitest';
import {
  isInstagramMediaLinkEnded,
  readInstagramPostLink,
  readInstagramShortcodeCreatedAt,
} from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media-link.util.js';

/** Which post a shared link names (R4 #3). */
describe('readInstagramPostLink', () => {
  it.each([
    'https://www.instagram.com/p/DAbc-1_xYZ/',
    'https://www.instagram.com/p/DAbc-1_xYZ',
    'http://instagram.com/p/DAbc-1_xYZ/',
    'https://instagram.com/reel/DAbc-1_xYZ/?igsh=MWQ1ZGUxMzBkMA==',
    'https://www.instagram.com/reels/DAbc-1_xYZ/#top',
    'https://WWW.Instagram.com/tv/DAbc-1_xYZ/?utm_source=ig_web_copy_link',
    'https://instagr.am/p/DAbc-1_xYZ/',
  ])('reads the short code of %s', (link) => {
    expect(readInstagramPostLink(link)).toEqual({
      kind: 'shortcode',
      shortcode: 'DAbc-1_xYZ',
      username: null,
    });
  });

  it('reads the profile in the path beside the code', () => {
    expect(readInstagramPostLink('https://www.instagram.com/acme.shop/reel/DAbc/?x=1')).toEqual({
      kind: 'shortcode',
      shortcode: 'DAbc',
      username: 'acme.shop',
    });
  });

  it("reads the file id of Instagram's own file link", () => {
    expect(
      readInstagramPostLink(
        'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=17900000000000009&signature=Abc',
      ),
    ).toEqual({ kind: 'media_id', instagramMediaId: '17900000000000009' });
  });

  it.each([
    ['not a link', 'DAbc'],
    ['an empty text', ''],
    ['another scheme', 'javascript:https://www.instagram.com/p/DAbc/'],
    ['a lookalike host after', 'https://www.instagram.com.example.org/p/DAbc/'],
    ['a lookalike host before', 'https://notinstagram.com/p/DAbc/'],
    ['the name before an @', 'https://www.instagram.com@example.org/p/DAbc/'],
    ['the link inside another', 'https://example.org/?u=https://www.instagram.com/p/DAbc/'],
    ['a port', 'https://www.instagram.com:8443/p/DAbc/'],
    ['a profile', 'https://www.instagram.com/acme.shop/'],
    ['no code', 'https://www.instagram.com/p/'],
    ['a code of other characters', 'https://www.instagram.com/p/DA%25bc/'],
    ['a story', 'https://www.instagram.com/stories/acme.shop/17900000000000009/'],
    ["the app's share link", 'https://www.instagram.com/share/p/BAxyz/'],
    ['a file link with no file id', 'https://lookaside.fbsbx.com/ig_messaging_cdn/?signature=Abc'],
    ['a file id that is no id', 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=12ab'],
    ['another file path', 'https://lookaside.fbsbx.com/other/?asset_id=17900000000000009'],
    [
      'a lookalike file host',
      'https://lookaside.fbsbx.com.example.org/ig_messaging_cdn/?asset_id=1',
    ],
  ])('reads nothing from %s', (_case, link) => {
    expect(readInstagramPostLink(link)).toBeNull();
  });
});

/** When a short code's post was made, read from the code itself (R4 #3). */
describe('readInstagramShortcodeCreatedAt', () => {
  const sharedAt = new Date('2026-12-24T10:00:00.000Z');

  // Two public posts, whose codes were compared with their publish times.
  it.each([
    ['BsOGulcndj-', '2019-01-04T17:05:45.106Z'],
    ['CmUv48DLvxd', '2022-12-18T21:21:43.903Z'],
  ])('reads the creation time of %s', (shortcode, createdAt) => {
    expect(readInstagramShortcodeCreatedAt({ shortcode, sharedAt })?.toISOString()).toBe(createdAt);
  });

  it('takes a time up to a day after the share, not a later one', () => {
    const shortcode = 'CmUv48DLvxd';
    const read = (at: string) =>
      readInstagramShortcodeCreatedAt({ shortcode, sharedAt: new Date(at) });
    expect(read('2022-12-17T21:21:44.000Z')).not.toBeNull();
    expect(read('2022-12-17T21:21:43.000Z')).toBeNull();
  });

  it.each([
    ['an empty code', ''],
    ['another character', 'CmUv48DLvx!'],
    ['more than 11 characters (a private post)', 'CmUv48DLvxdCmUv48DLvxd'],
    ['a counted id, from before ids carried a time', 'C'],
    ['a short invented code', 'DStranger'],
    ['a code of leading zeros', 'AAAAAAAAAAB'],
    ['a time far ahead', '___________'],
  ])('reads no time from %s', (_case, shortcode) => {
    expect(readInstagramShortcodeCreatedAt({ shortcode, sharedAt })).toBeNull();
  });
});

/** Whether a stored post's picture has to be read again: Instagram's links name their own end. */
describe('isInstagramMediaLinkEnded', () => {
  const readAt = new Date('2026-12-28T10:00:00.000Z');
  const linkEnding = (at: string) =>
    `https://scontent.cdninstagram.com/v/post.jpg?_nc_cat=1&oe=${Math.floor(Date.parse(at) / 1000).toString(16)}&_nc_sid=2`;
  const isEnded = (links: (string | null)[], at: string) =>
    isInstagramMediaLinkEnded({ links, readAt, now: Date.parse(at) });

  it("goes by the link's own end, ten minutes early", () => {
    const link = linkEnding('2027-01-01T10:00:00.000Z');
    expect(isEnded([link], '2027-01-01T09:49:59.000Z')).toBe(false);
    expect(isEnded([link], '2027-01-01T09:50:00.000Z')).toBe(true);
  });

  it('is ended as soon as one of the links is — a video before its cover', () => {
    const links = [linkEnding('2027-01-02T10:00:00.000Z'), linkEnding('2026-12-29T22:00:00.000Z')];
    expect(isEnded(links, '2026-12-29T12:00:00.000Z')).toBe(false);
    expect(isEnded(links, '2026-12-30T00:00:00.000Z')).toBe(true);
  });

  it.each([
    ['no end in it', 'https://cdn.example.com/post.jpg'],
    ['an end that is no number', 'https://cdn.example.com/post.jpg?oe=soon'],
    ['no address', 'post.jpg'],
  ])('gives a link with %s one day from when it was read', (_case, link) => {
    expect(isEnded([link], '2026-12-29T09:49:59.000Z')).toBe(false);
    expect(isEnded([link], '2026-12-29T09:50:00.000Z')).toBe(true);
  });

  it('has nothing to end without a link', () => {
    expect(isEnded([null, null], '2027-12-28T10:00:00.000Z')).toBe(false);
  });
});
