// Route plug-in "events": the fake file CDN (/cdn/...), Lives, ads and the list of new event types.
// api = { req, res, url, m, p, body, raw, w, ctx, bulk, db, env, send, worlds }
// Return a plain object to answer 200 JSON, or { __handled: true } after you answered with api.send / api.res.
//
//   GET  /cdn/<kind>/<id>.<ext>    a small file of the right type (?gone=1 answers 404, an expired Meta link)
//   GET  /test/events/catalog      every runAction type below, with its fields (the Tests page reads it)
//   POST /test/live  { on, title } · GET /test/live      start / end a Live, list Lives
//   POST /test/ads   { post_id, name } · GET /test/ads   make a fake ad, list ads
// Edge tests (raw webhooks, setup-check variants) live in lib/routes/raw.js.
import { createAd, setLive } from '../actions.js';

/* ---------- Small valid files. magnozy-be checks the first bytes match the type (magic bytes). ---------- */
const PNG = Buffer.from('89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c4890000000d4944415478da63f8cfc0f01f0005000201a5d1e1a40000000049454e44ae426082', 'hex');
const GIF = Buffer.from('47494638396101000100800000000000ffffff21f90401000000002c00000000010001000002024401003b', 'hex');
const JPG = Buffer.from(
  'ffd8ffe000104a46494600010100000100010000ffdb004300080606070605080707070909080a0c140d0c0b0b0c1912130f141d1a1f1e1d1a1c1c20242e2720222c231c1c2837292c30313434341f27393d38323c2e333432ffc0000b080001000101011100ffc4001f0000010501010101010100000000000000000102030405060708090a0bffc400b5100002010303020403050504040000017d01020300041105122131410613516107227114328191a1082342b1c11552d1f02433627282090a161718191a25262728292a3435363738393a434445464748494a535455565758595a636465666768696a737475767778797a838485868788898a92939495969798999aa2a3a4a5a6a7a8a9aab2b3b4b5b6b7b8b9bac2c3c4c5c6c7c8c9cad2d3d4d5d6d7d8d9dae1e2e3e4e5e6e7e8e9eaf1f2f3f4f5f6f7f8f9faffda0008010100003f00fbd3ffd9',
  'hex',
);
/** A WAV with 0.1 s of silence (8 kHz, 8-bit mono). */
function wav() {
  const n = 800;
  const b = Buffer.alloc(44 + n, 0x80);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n, 4);
  b.write('WAVEfmt ', 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(8000, 24);
  b.writeUInt32LE(8000, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write('data', 36);
  b.writeUInt32LE(n, 40);
  return b;
}
/** An ISO media file start: an ftyp box (the bytes magnozy-be checks for mp4 / m4a). */
const ftyp = (brand) => Buffer.concat([Buffer.from('00000018', 'hex'), Buffer.from(`ftyp${brand}`), Buffer.from('00000200', 'hex'), Buffer.from(`${brand}mp41`), Buffer.from('0000000866726565', 'hex')]);
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/MediaBox[0 0 72 72]>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

const FILES = {
  png: ['image/png', () => PNG],
  jpg: ['image/jpeg', () => JPG],
  jpeg: ['image/jpeg', () => JPG],
  gif: ['image/gif', () => GIF],
  wav: ['audio/wav', wav],
  m4a: ['audio/mp4', () => ftyp('M4A ')],
  mp4: ['video/mp4', () => ftyp('isom')],
  pdf: ['application/pdf', () => PDF],
};
const KIND_EXT = { image: 'png', story: 'png', share: 'png', audio: 'wav', video: 'mp4', reel: 'mp4', file: 'pdf' };

/** GET /cdn/<kind>/<id>.<ext>: a small file of the right type. ?gone=1 answers 404 (an expired Meta link). */
function serveCdn(api) {
  const { url, res, ctx, req } = api;
  const parts = url.pathname.replace(/^\/cdn\//, '').split('/').filter(Boolean);
  const last = parts[parts.length - 1] || '';
  const extMatch = /\.([a-z0-9]+)$/i.exec(last);
  const ext = (extMatch ? extMatch[1] : KIND_EXT[parts[0]] || 'png').toLowerCase();
  const file = FILES[ext] || FILES.png;
  const gone = url.searchParams.get('gone') === '1';
  const status = gone ? 404 : 200;
  const body = gone ? Buffer.from('URL signature expired') : file[1]();
  const type = gone ? 'text/plain' : file[0];
  try {
    ctx.logCall({
      direction: 'from_app',
      code: 'CDN',
      method: req.method,
      path: url.pathname,
      summary: `download a file (${type})`,
      request: `${req.method} https://${req.headers['x-original-host'] || 'cdn (called the fake directly)'}${url.pathname}${url.search}`,
      status,
      response: `HTTP ${status}\nContent-Type: ${type}\nContent-Length: ${body.length}\n\n(${body.length} bytes)`,
      checks: [{ ok: !!req.headers['x-original-host'], text: `Came through redirect.cjs from a Meta file host (got ${req.headers['x-original-host'] || 'none'})` }],
    });
  } catch {}
  res.writeHead(status, { 'Content-Type': type, 'Content-Length': body.length, 'Cache-Control': 'no-store' });
  res.end(req.method === 'HEAD' ? undefined : body);
  return { __handled: true };
}

/**
 * File link options of attachment, story_mention, share_post and story_share (lib/actions.js fileUrl).
 * redirect.cjs sends only *.fbcdn.net, *.fbsbx.com, *.cdninstagram.com to the fake; 'outside' is a .invalid name.
 */
const FILE_FIELDS = {
  host: "optional: a host name, or 'fbcdn' | 'fbsbx' | 'cdninstagram' | 'outside' (files.example.invalid, never resolves)",
  dead: 'optional true: the link answers 404 (adds gone=1)',
  http: 'optional true: http:// instead of https://',
  url: 'optional: any full link, used as-is',
};

/** The new runAction types, their fields and what each one sends (the Tests page reads this). */
export const EVENT_CATALOG = [
  { type: 'story_mention', fields: { ...FILE_FIELDS }, about: 'User @mentions the account in their story: DM attachment type story_mention (payload.url on the fake CDN).', magnozy_kind: 'story_mention' },
  { type: 'share_post', fields: { post_id: 'post id (default: newest post)', kind: "'share' | 'ig_reel'", ...FILE_FIELDS }, about: 'User shares a post or reel in a DM: attachment share (ig_post_media_id) or ig_reel (reel_video_id).', magnozy_kind: 'shared_post' },
  { type: 'starter_tap', fields: { question: 'starter question (default: the first one magnozy-be set)' }, about: 'User taps a starter question: postback payload starter:<question>, title = question.', magnozy_kind: 'ice_breaker' },
  { type: 'ref_open', fields: { ref: 'ref text (default ti_link)', source: 'default SHORTLINK', ad_id: 'optional: an ad id makes it an ad referral' }, about: 'User opens the chat from an ig.me link (or an ad): top-level referral, no message.', magnozy_kind: 'referral' },
  { type: 'quick_reply', fields: { payload: 'payload (default: first quick reply of the last app message)', text: 'shown text' }, about: 'User taps a quick reply: message text + quick_reply.payload.', magnozy_kind: 'message' },
  { type: 'attachment', fields: { kind: "'image' | 'audio' | 'video' | 'file'", ext: 'optional: png, jpg, gif, wav, m4a, mp4, pdf', ...FILE_FIELDS }, about: 'User sends a file: attachment with an https Meta CDN link the fake serves (/cdn/...).', magnozy_kind: 'message' },
  { type: 'live_comment', fields: { text: 'comment text', live_id: 'optional (default: the Live on air)' }, about: 'User comments on the Live: change field live_comments, media = the Live.', magnozy_kind: 'live_comment' },
  { type: 'mention', fields: { where: "'caption' | 'comment'", text: 'text (the @account is added)' }, about: 'User @mentions the account: change field mentions {media_id[, comment_id]}; the fake answers the mentioned_media / mentioned_comment read (B25).', magnozy_kind: 'mention' },
  { type: 'ad_comment', fields: { text: 'comment text', ad_id: 'optional (default: newest ad)' }, about: 'User comments on an ad: comment change with media.ad_id.', magnozy_kind: 'comment (ad_comment)' },
  { type: 'ad_dm', fields: { text: 'DM text', ad_id: 'optional (default: newest ad)' }, about: 'User DMs from an ad: message with referral {ad_id, source ADS}. Opens a 7-day window in the fake.', magnozy_kind: 'referral (ad_message)' },
  { type: 'unreact', fields: {}, about: 'User takes back a reaction: reaction action unreact.', magnozy_kind: 'reaction (skipped unsupported)' },
  { type: 'comment_reply', fields: { parent_comment_id: 'comment to reply under (default: our last reply to this user, else their last comment)', text: 'reply text' }, about: 'User replies under a comment: comment change with parent_id (the top comment).', magnozy_kind: 'comment' },
  { type: 'comment_edit', fields: { comment_id: 'default: their last comment', text: 'new text' }, about: 'Best guess (Meta documents none): the same comment id again with the new text. magnozy-be sees a repeat.', magnozy_kind: 'comment (duplicate)' },
  { type: 'comment_delete', fields: { comment_id: 'default: their last comment', silent: 'true: delete in the fake only, send nothing' }, about: 'Best guess (Meta documents none): the same comment id with verb remove. Graph answers hide the comment.', magnozy_kind: 'comment (duplicate)' },
  { type: 'owner_dm', fields: { text: 'DM text' }, about: 'The owner types a DM by hand: echo (is_echo) from the account with a mid magnozy-be never sent.', magnozy_kind: 'echo' },
  { type: 'story_insights', fields: { story_id: 'default: newest story', reach: 'optional numbers: impressions, reach, taps_forward, taps_back, exits, replies' }, about: "A story's numbers: change field story_insights {media_id, impressions, reach, ...}. No user needed.", magnozy_kind: 'story_insight' },
  { type: 'story_repost', fields: { story_id: 'default: newest story' }, about: 'Best guess (Meta documents none): messaging item with story_repost and no message.', magnozy_kind: 'unknown (skipped unsupported)' },
  { type: 'broadcast_tap', fields: { payload: 'optional brc_…::igm_… (default: the last one the app sent this user)', via: "'postback' | 'quick_reply'" }, about: "User taps a broadcast message's button: postback (or quick reply) with its brc_…::igm_… payload.", magnozy_kind: 'postback' },
  // Rare, odd and future events (edge tests).
  { type: 'pass_thread', fields: { new_owner_app_id: 'default: our META_APP_ID', metadata: 'text (null: left out)' }, about: 'Handover: another app passes the chat to an app: messaging item pass_thread_control {new_owner_app_id, metadata}.', magnozy_kind: 'unknown (handover)' },
  { type: 'take_thread', fields: { previous_owner_app_id: 'default: our META_APP_ID', metadata: 'text (null: left out)' }, about: 'Handover: another app takes the chat from an app: messaging item take_thread_control {previous_owner_app_id, metadata}.', magnozy_kind: 'unknown (handover)' },
  { type: 'request_thread', fields: { requested_owner_app_id: 'default: 263902037430900 (Meta Page Inbox)', metadata: 'text (null: left out)' }, about: 'Handover: another app asks for the chat: messaging item request_thread_control {requested_owner_app_id, metadata}.', magnozy_kind: 'unknown (handover)' },
  { type: 'standby', fields: { text: 'DM text (default: hello (standby))', item: 'optional: your own messaging item instead of the DM' }, about: "Meta's standby channel (another app owns the chat): the item comes under entry.standby, not entry.messaging.", magnozy_kind: 'unknown (standby)' },
  { type: 'unsupported', fields: { variant: "'flag' (default) | 'attachment'" }, about: "A message type the API does not support: message.is_unsupported true; variant attachment (best guess): attachments [{type:'unsupported_type'}].", magnozy_kind: 'message (unsupported)' },
  { type: 'unknown_field', fields: { field: 'default some_new_field', value: 'optional: your own value, sent as given' }, about: 'A change with a field Meta may add later (best guess). User optional (adds from).', magnozy_kind: 'unknown field' },
  { type: 'unknown_item', fields: { key: 'default new_thing', value: 'optional: your own value' }, about: 'A messaging item with a key Meta may add later (best guess), no message.', magnozy_kind: 'unknown item' },
  { type: 'custom_item', fields: { messaging: 'a messaging item {...} (or a list)', change: '{ field, value } (or a list)', standby: 'a standby item {...} (or a list)' }, about: 'YOUR item in the normal signed envelope; sender / recipient / timestamp filled in when missing, your times kept. Mix any item in /test/batch.', magnozy_kind: 'any' },
  { type: 'story_share', fields: { story_id: 'default: newest story', attachment_type: 'default story_share', ...FILE_FIELDS }, about: "Best guess (Meta documents none): the user sends the account's story in a DM: attachments [{type:'story_share', payload:{url, story_id}}].", magnozy_kind: 'unknown (best guess)' },
];
export const EVENT_COMMON_FIELDS = {
  user_id: 'the test user (or username)',
  at_ms: 'event time in ms (old webhooks)',
  delivery:
    "per-call delivery options (lib/delivery.js), e.g. { bad_time: 'missing' | 'text' | 'zero' | 'negative' | 'future' (+ future_ms) | 'ms_as_seconds' | 'seconds_as_ms' }: times broken on purpose, right before the POST",
};

export default async function routes(api) {
  const { m, p, body, ctx } = api;
  if (p.startsWith('/cdn/')) return m === 'GET' || m === 'HEAD' ? serveCdn(api) : undefined;
  if (m === 'GET' && p === '/test/events/catalog') return { common: EVENT_COMMON_FIELDS, types: EVENT_CATALOG };
  if (m === 'POST' && p === '/test/live') return setLive(ctx, { on: body.on !== false && body.on !== 'false', title: body.title });
  if (m === 'GET' && p === '/test/live') return { lives: ctx.db.prepare('SELECT * FROM lives ORDER BY started_at DESC').all() };
  if (m === 'POST' && p === '/test/ads') return { ad: createAd(ctx, { post_id: body.post_id, name: body.name }) };
  if (m === 'GET' && p === '/test/ads') return { ads: ctx.db.prepare('SELECT * FROM ads ORDER BY created_at DESC').all() };
  return undefined;
}
