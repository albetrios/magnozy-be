import { describe, expect, it } from 'vitest';
import { readInstagramPostLink } from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media-link.util.js';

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
