import { INSTAGRAM_ID_REGEX } from '@/shared/constants/instagram.constants.js';
import { INSTAGRAM_MEDIA_SHORTCODE_MAX_LENGTH } from './instagram-media.constants.js';

/** The hosts of a post's own page. A lookalike (`instagram.com.example`) or another subdomain is none. */
const INSTAGRAM_POST_HOSTS: ReadonlySet<string> = new Set([
  'instagram.com',
  'www.instagram.com',
  'm.instagram.com',
  'instagr.am',
  'www.instagr.am',
]);

/** The path part that names a post by its short code: a post, a reel (two spellings), an old video. */
const INSTAGRAM_POST_PATHS: ReadonlySet<string> = new Set(['p', 'reel', 'reels', 'tv']);

/** `/share/p/<code>`: the app's share link, whose code is not the post's. */
const INSTAGRAM_SHARE_LINK_PATH = 'share';

/** A post's short code: letters, digits, `-` and `_`. */
const INSTAGRAM_SHORTCODE_REGEX = new RegExp(
  `^[A-Za-z0-9_-]{1,${INSTAGRAM_MEDIA_SHORTCODE_MAX_LENGTH}}$`,
);

/** The link Instagram puts on a message's file: `https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=…`. */
const INSTAGRAM_MESSAGE_FILE_HOST = 'lookaside.fbsbx.com';
const INSTAGRAM_MESSAGE_FILE_PATH = /^\/ig_messaging_cdn\/?$/;

/** What a link to a post says: the post's short code, or a file id that may be the post's media id. */
export type InstagramPostLink =
  | {
      kind: 'shortcode';
      shortcode: string;
      /** The profile in the path (`/<username>/p/<code>`), when it has one — never proof of the owner. */
      username: string | null;
    }
  | { kind: 'media_id'; instagramMediaId: string };

/** The parsed `http(s)` link, or `null` — also with a port of its own, which Instagram never has. */
function readWebLink(link: string): URL | null {
  if (!URL.canParse(link)) return null;
  const parsed = new URL(link);
  const isWeb = parsed.protocol === 'https:' || parsed.protocol === 'http:';
  return isWeb && parsed.port === '' ? parsed : null;
}

/**
 * Which post a link names (R4 #3): a post's page on Instagram by its short code, or Instagram's own
 * file link by its `asset_id`. `null` for anything else — another host, a profile, a story, the app's
 * `/share/` link.
 *
 * @remarks
 * - **Algorithm:** the host is compared whole; the short code stands after `/p/`, `/reel/`,
 *   `/reels/` or `/tv/`, with or without the profile before it; the query, the fragment and a
 *   trailing slash say nothing.
 * - **Failure modes:** none — an unreadable link answers `null`. **Side effects:** none — pure.
 * - **Notes:** a link proves nothing about the owner: the caller matches it to the account's own
 *   posts. That a shared post can arrive with only a link, and whether `asset_id` is ever a media id,
 *   needs a real Instagram check.
 */
export function readInstagramPostLink(link: string): InstagramPostLink | null {
  const parsed = readWebLink(link);
  if (parsed === null) return null;
  if (parsed.hostname === INSTAGRAM_MESSAGE_FILE_HOST) {
    const assetId = parsed.searchParams.get('asset_id') ?? '';
    return INSTAGRAM_MESSAGE_FILE_PATH.test(parsed.pathname) && INSTAGRAM_ID_REGEX.test(assetId)
      ? { kind: 'media_id', instagramMediaId: assetId }
      : null;
  }
  if (!INSTAGRAM_POST_HOSTS.has(parsed.hostname)) return null;
  const [first = '', second = '', third = ''] = parsed.pathname.split('/').filter(Boolean);
  const isWithUsername = !INSTAGRAM_POST_PATHS.has(first);
  if (isWithUsername && (first === INSTAGRAM_SHARE_LINK_PATH || !INSTAGRAM_POST_PATHS.has(second)))
    return null;
  const shortcode = isWithUsername ? third : second;
  return INSTAGRAM_SHORTCODE_REGEX.test(shortcode)
    ? { kind: 'shortcode', shortcode, username: isWithUsername ? first : null }
    : null;
}
