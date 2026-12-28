// What a test user (or the account owner) does on the fake. Each action saves a row in the fake's
// database and sends the same webhook real Instagram would send.
import { randomBytes } from 'node:crypto';
import { ids } from './db.js';
import { normalizeDelivery } from './delivery.js';
import { entryBody, messagingBody, sendOwnerCallback, sendVerify, sendWebhook } from './webhooks.js';

export class ActionError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const need = (cond, message) => {
  if (!cond) throw new ActionError(message);
};
const now = () => Date.now();
const sec = () => Math.floor(Date.now() / 1000);
/** The fake's clock (ctx.now), so clock control moves every new timestamp. */
const clock = (ctx) => (typeof ctx.now === 'function' ? ctx.now() : Date.now());
const DAY_MS = 86_400_000;

/** The event time: at_ms when given (an old webhook), else the fake's clock. */
function eventTime(ctx, a) {
  if (a.at_ms == null || a.at_ms === '') return clock(ctx);
  const t = Number(a.at_ms);
  need(Number.isFinite(t) && t > 1e11, 'at_ms is a time in milliseconds, e.g. Date.now() - 3600000.');
  return Math.floor(t);
}

/** Puts the event time on a webhook body: entry.time and change timestamps in seconds, messaging (and standby) timestamps in ms. */
function stamp(payload, ms) {
  const s = Math.floor(ms / 1000);
  for (const e of payload.entry || []) {
    e.time = s;
    for (const m of e.messaging || []) m.timestamp = ms;
    for (const m of e.standby || []) m.timestamp = ms;
    for (const c of e.changes || []) {
      if (c.value && Object.hasOwn(c.value, 'timestamp')) c.value.timestamp = c.field === 'messages' ? String(ms) : s;
    }
  }
  return payload;
}

/** Sends one action's webhook with its event time and per-call delivery options. */
function deliver(ctx, a, t, payload, summary) {
  // sendWebhook also gets at_ms (lib/delivery.js moves the times the same way, so both agree).
  return sendWebhook(ctx, { payload: stamp(payload, t), summary, delivery: a.delivery, at_ms: a.at_ms == null || a.at_ms === '' ? undefined : t });
}

/** Like deliver, but keeps the item times as given (custom items, your own change value). Only entry.time is set. */
function deliverAsIs(ctx, a, t, payload, summary) {
  for (const e of payload.entry || []) e.time = Math.floor(t / 1000);
  return sendWebhook(ctx, { payload, summary, delivery: a.delivery, at_ms: a.at_ms == null || a.at_ms === '' ? undefined : t });
}

function lastMessage(ctx, userId, sender, kinds) {
  const rows = ctx.db.prepare('SELECT * FROM messages WHERE user_id = ? AND sender = ? ORDER BY created_at DESC, rowid DESC').all(userId, sender);
  return rows.find((m) => !kinds || kinds.includes(m.kind));
}

/** Saves a message in the fake's chat. sender is user (default) or app (the account). */
function saveUserMessage(ctx, user, fields, opensWindow = true, t = clock(ctx)) {
  const mid = fields.id || ids.mid(ctx.db);
  ctx.db
    .prepare(
      `INSERT INTO messages (id, user_id, sender, kind, text, story_id, button_payload, media_url, extra, status, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'sent', ?)`,
    )
    .run(mid, user.id, fields.sender || 'user', fields.kind, fields.text ?? null, fields.story_id ?? null, fields.button_payload ?? null, fields.media_url ?? null, fields.extra ? JSON.stringify(fields.extra) : null, t);
  if (opensWindow) ctx.db.prepare('UPDATE users SET last_message_at = ? WHERE id = ?').run(t, user.id);
  return mid;
}

/* ---------- Fake file links (CDN). redirect.cjs sends these hosts to the fake's /cdn/... ---------- */
const CDN = {
  image: ['scontent.xx.fbcdn.net', 'png'],
  video: ['scontent.xx.fbcdn.net', 'mp4'],
  audio: ['cdn.fbsbx.com', 'wav'],
  file: ['cdn.fbsbx.com', 'pdf'],
  story: ['lookaside.fbsbx.com', 'png'],
  share: ['scontent.cdninstagram.com', 'png'],
  reel: ['scontent.cdninstagram.com', 'mp4'],
};
/** A Meta-looking https link to a small file the fake serves (GET /cdn/<kind>/<id>.<ext>). */
export function cdnUrl(ctx, kind, id, ext) {
  const [host, def] = CDN[kind] || CDN.image;
  const q = new URLSearchParams({ _nc_cat: '1', oh: randomBytes(8).toString('hex'), oe: Math.floor(clock(ctx) / 1000 + DAY_MS / 1000).toString(16) });
  if (ctx.acct && ctx.acct.username) q.set('account', ctx.acct.username);
  return `https://${host}/${kind}/${id}.${ext || def}?${q}`;
}

/*
 * File link options (attachment, story_mention, share_post, story_share). All opt-in; without them the link is cdnUrl's.
 *   host: any host name, or a shortcut: fbcdn, fbsbx, cdninstagram, outside
 *   dead: true → the link answers 404 (the fake's /cdn answers ?gone=1 with 404, like an expired Meta link)
 *   http: true → http:// instead of https://
 *   url:  any full link, used as-is (the other options are then ignored)
 *   force: true → allow a host outside Meta's file hosts (see below)
 * redirect.cjs sends only *.fbcdn.net, *.fbsbx.com and *.cdninstagram.com to the fake's /cdn. Any other host would make
 * magnozy-be call the real internet (or this machine), which is why 'outside' uses a .invalid name (it never resolves).
 * So a host or url outside those (and not *.invalid) needs force: true, and port 3000 (the REAL magnozy-be) is always refused.
 */
const FILE_HOSTS = { fbcdn: 'scontent.xx.fbcdn.net', fbsbx: 'cdn.fbsbx.com', cdninstagram: 'scontent.cdninstagram.com', outside: 'files.example.invalid' };
const yes = (v) => v === true || v === 1 || v === 'true' || v === '1';

/** The file link of one action: cdnUrl, changed by the action's host / dead / http / url options. */
function fileUrl(ctx, a, kind, id, ext) {
  if (a.url != null && a.url !== '') return safeLink(a, String(a.url));
  const base = cdnUrl(ctx, kind, id, ext);
  if (!a.host && !yes(a.dead) && !yes(a.http)) return base;
  const u = new URL(base);
  if (a.host) {
    const host = FILE_HOSTS[a.host] || String(a.host).trim().toLowerCase();
    need(/^[a-z0-9]([a-z0-9-]*[a-z0-9])?(\.[a-z0-9]([a-z0-9-]*[a-z0-9])?)*$/.test(host), `host is a host name (e.g. cdn.fbsbx.com) or one of ${Object.keys(FILE_HOSTS).join(', ')}.`);
    u.hostname = host;
  }
  if (yes(a.http)) u.protocol = 'http:';
  if (yes(a.dead)) u.searchParams.set('gone', '1');
  return safeLink(a, u.toString());
}

/** Meta's file hosts (redirect.cjs sends these to the fake) and names that never resolve. */
const SAFE_FILE_HOST = /(^|\.)(fbcdn\.net|fbsbx\.com|cdninstagram\.com)$|\.invalid$/;

/** The link, if magnozy-be's test copy may fetch it: never port 3000; outside Meta's hosts only with force: true. */
function safeLink(a, link) {
  let u;
  try {
    u = new URL(link);
  } catch {
    need(false, `url "${link}" is not a full link (https://…).`);
  }
  need(u.protocol === 'https:' || u.protocol === 'http:', 'url must start with https:// or http://.');
  need(u.port !== '3000', 'A file link on port 3000 is refused: that is the REAL magnozy-be.');
  if (!SAFE_FILE_HOST.test(u.hostname)) {
    need(yes(a.force), `${u.hostname} is not one of Meta's file hosts (*.fbcdn.net, *.fbsbx.com, *.cdninstagram.com) or a *.invalid name: magnozy-be's test copy would fetch it from the real internet or this machine. Send force: true if you mean that.`);
  }
  return link;
}

/** Words for the file link options, for a summary ("" when none). */
function fileNote(a) {
  if (a.url != null && a.url !== '') return ' (own link)';
  const parts = [];
  if (a.host) parts.push(`host ${FILE_HOSTS[a.host] || a.host}`);
  if (yes(a.dead)) parts.push('dead link (404)');
  if (yes(a.http)) parts.push('http://');
  return parts.length ? ` (${parts.join(', ')})` : '';
}

/* ---------- Helpers for the new events ---------- */
const BRC_RE = /^brc_[a-z0-9]{21}::igm_[a-z0-9]{21}$/;
const liveNow = (ctx) => ctx.db.prepare("SELECT * FROM lives WHERE status = 'live' ORDER BY started_at DESC LIMIT 1").get();
const latestPost = (ctx) => ctx.db.prepare('SELECT * FROM posts ORDER BY created_at DESC, id DESC LIMIT 1').get();
const latestStory = (ctx) => ctx.db.prepare('SELECT * FROM stories ORDER BY created_at DESC, id DESC LIMIT 1').get();

function findAd(ctx, adId) {
  if (adId) return ctx.db.prepare('SELECT * FROM ads WHERE id = ?').get(String(adId)) || { id: String(adId), post_id: null, name: `Ad ${String(adId).slice(-4)}`, unknown: true };
  const ad = ctx.db.prepare('SELECT * FROM ads ORDER BY created_at DESC, id DESC LIMIT 1').get();
  need(ad, 'Make an ad first (POST /test/ads or “Make ad” on the Play page), or give ad_id.');
  return ad;
}

/** Meta's referral of an ad (click-to-message). */
function adReferral(ctx, ad, ref) {
  const r = { ad_id: ad.id, source: 'ADS', type: 'OPEN_THREAD', ads_context_data: { ad_title: ad.name, photo_url: cdnUrl(ctx, 'image', `ad${ad.id}`), post_id: ad.post_id || undefined } };
  if (ref) r.ref = ref;
  return r;
}

/** The comment a user's action is about: the given id, else their last comment. */
function userComment(ctx, user, commentId) {
  const c = commentId ? ctx.comment(commentId) : ctx.db.prepare('SELECT * FROM comments WHERE user_id = ? AND deleted = 0 ORDER BY created_at DESC, rowid DESC LIMIT 1').get(user.id);
  need(c, commentId ? `No comment ${commentId} in the fake.` : 'This user has no comment yet.');
  return c;
}

/** The media of a comment: a post or a Live. */
function mediaOf(ctx, mediaId) {
  const p = ctx.post(mediaId);
  if (p) return { id: p.id, media_product_type: p.product_type };
  return { id: mediaId, media_product_type: 'LIVE' };
}

/** The last broadcast button or quick reply the app sent this user: { payload, title, via }. */
function lastBroadcastButton(ctx, user) {
  const rows = ctx.db.prepare("SELECT * FROM messages WHERE user_id = ? AND sender = 'app' ORDER BY created_at DESC, rowid DESC").all(user.id);
  for (const m of rows) {
    const bs = JSON.parse(m.buttons || '[]').filter((b) => b && BRC_RE.test(b.payload || ''));
    if (bs.length) return { payload: bs[0].payload, title: bs[0].title, via: 'postback' };
    const qs = JSON.parse(m.quick_replies || '[]').filter((x) => x && BRC_RE.test(x.payload || ''));
    if (qs.length) return { payload: qs[0].payload, title: qs[0].title, via: 'quick_reply' };
  }
  return null;
}

/** Every action that acts as a test user. */
const USER_TYPES = new Set([
  'comment', 'dm', 'dm_change', 'story_reply', 'tap', 'email', 'phone', 'react', 'read', 'edit', 'delete',
  'story_mention', 'share_post', 'starter_tap', 'ref_open', 'quick_reply', 'attachment', 'live_comment', 'mention',
  'ad_comment', 'ad_dm', 'unreact', 'comment_reply', 'comment_edit', 'comment_delete', 'owner_dm', 'story_repost', 'broadcast_tap',
  'pass_thread', 'take_thread', 'request_thread', 'standby', 'unsupported', 'unknown_item', 'story_share',
]);

/** Another app's id for handover tests: Meta's Page Inbox app (the id Meta's handover docs use). */
const OTHER_APP_ID = '263902037430900';
/** A name Meta could use for a field or item key: letters, digits and _. */
const KEY_RE = /^[A-Za-z0-9_]{1,64}$/;
const asList = (v) => (v == null ? [] : Array.isArray(v) ? v : [v]);

/**
 * Runs one user action. Returns { trip_id, sent, status, call_id, why, ... }.
 * Every action takes at_ms (the event time, for old webhooks) and delivery (per-call delivery options).
 */
export async function runAction(ctx, a) {
  const type = a.type;
  const user = ctx.user(a.user_id) || (a.username ? ctx.userByName(String(a.username).replace(/^@/, '')) : undefined);
  if (USER_TYPES.has(type)) need(user, 'Pick a user first (user_id).');
  const at = user ? `@${user.username}` : '';
  const t = eventTime(ctx, a);
  const acc = ctx.account();
  // A wrong per-call delivery option (e.g. bad_time 'foo') stops here, before the fake saves anything.
  if (a.delivery != null) {
    try {
      normalizeDelivery(a.delivery);
    } catch (error) {
      throw new ActionError(`delivery: ${error.message}`);
    }
  }

  switch (type) {
    case 'comment': {
      const post = ctx.post(a.post_id);
      need(post, 'Pick a post (post_id).');
      const text = String(a.text || '').trim();
      need(text, 'Type the comment text.');
      const id = ids.comment(ctx.db);
      ctx.db.prepare('INSERT INTO comments (id, post_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)').run(id, post.id, user.id, text, t);
      const tripId = ctx.startTrip(`${at} comments “${text}”`, user.id);
      const payload = entryBody(ctx, {
        changes: [{ field: 'comments', value: { id, text, from: { id: user.id, username: user.username }, media: { id: post.id, media_product_type: post.product_type }, timestamp: sec() } }],
      });
      const r = await deliver(ctx, a, t, payload, `comment “${text}” on post ${post.id}`);
      return { trip_id: tripId, comment_id: id, ...pick(r) };
    }
    case 'dm':
    case 'dm_change': {
      const text = String(a.text || '').trim();
      need(text, 'Type the DM text.');
      const mid = saveUserMessage(ctx, user, { kind: 'dm', text }, true, t);
      const tripId = ctx.startTrip(`${at} sends DM “${text}”`, user.id);
      const item = { message: { mid, text } };
      const payload =
        type === 'dm'
          ? messagingBody(ctx, item, { from: user.id })
          : entryBody(ctx, { changes: [{ field: 'messages', value: { sender: { id: user.id }, recipient: { id: acc.user_id }, timestamp: String(now()), ...item } }] });
      const r = await deliver(ctx, a, t, payload, type === 'dm' ? `DM “${text}”` : `DM “${text}” sent as a change (yellow)`);
      return { trip_id: tripId, message_id: mid, ...pick(r) };
    }
    case 'story_reply': {
      const story = ctx.story(a.story_id);
      need(story, 'Pick a story (story_id).');
      const text = String(a.text || '').trim();
      need(text, 'Type the reply text.');
      const mid = saveUserMessage(ctx, user, { kind: 'story_reply', text, story_id: story.id }, true, t);
      const tripId = ctx.startTrip(`${at} replies “${text}” to story ${story.name || story.id}`, user.id);
      const payload = messagingBody(ctx, { message: { mid, text, reply_to: { story: { id: story.id, url: `https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=${story.id}` } } } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `story reply “${text}”`);
      return { trip_id: tripId, message_id: mid, ...pick(r) };
    }
    case 'tap': {
      const msg = a.message_id ? ctx.message(a.message_id) : lastMessage(ctx, user.id, 'app', ['button']);
      need(msg && msg.user_id === user.id && msg.sender === 'app', 'No message with buttons from the app in this chat.');
      const buttons = JSON.parse(msg.buttons || '[]');
      const postbacks = buttons.map((b, i) => ({ ...b, i })).filter((b) => b.type === 'postback');
      const button = a.title ? postbacks.find((b) => b.title === a.title) : a.index != null ? buttons[a.index] : postbacks[0];
      need(button && button.type === 'postback', 'That button is a link, not a tap button.');
      const mid = saveUserMessage(ctx, user, { kind: 'tap', text: button.title, button_payload: button.payload }, true, t);
      const tripId = ctx.startTrip(`${at} taps “${button.title}”`, user.id);
      const payload = messagingBody(ctx, { postback: { mid, title: button.title, payload: button.payload } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `tap “${button.title}”`);
      return { trip_id: tripId, message_id: mid, ...pick(r) };
    }
    case 'email':
    case 'phone': {
      const fallback = type === 'email' ? `${user.username.replace(/[^a-z0-9]/gi, '') || 'user'}@example.com` : `+9198${user.id.slice(-8)}`;
      const value = String(a.value || fallback).trim();
      const mid = saveUserMessage(ctx, user, { kind: type, text: value }, true, t);
      const tripId = ctx.startTrip(`${at} shares ${type} ${value}`, user.id);
      const payload = messagingBody(ctx, { message: { mid, text: value, quick_reply: { payload: value } } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `shares ${type} (quick reply, shape is yellow)`);
      return { trip_id: tripId, message_id: mid, ...pick(r) };
    }
    case 'react':
    case 'read': {
      const target = lastMessage(ctx, user.id, 'app');
      need(target, 'There is no message from the app in this chat yet.');
      const tripId = ctx.startTrip(`${at} ${type === 'react' ? 'reacts ❤️ to' : 'reads'} the last DM`, user.id);
      if (type === 'react') saveUserMessage(ctx, user, { kind: 'reaction', text: '❤️' }, false, t);
      const item = type === 'react' ? { reaction: { mid: target.id, action: 'react', reaction: 'love', emoji: '❤️' } } : { read: { mid: target.id } };
      const r = await deliver(ctx, a, t, messagingBody(ctx, item, { from: user.id }), type === 'react' ? 'reaction ❤️' : 'read receipt');
      return { trip_id: tripId, ...pick(r) };
    }
    case 'edit': {
      const target = lastMessage(ctx, user.id, 'user', ['dm']);
      need(target, 'This user has sent no DM to edit.');
      const text = String(a.text || `${target.text} (edited)`).trim();
      ctx.db.prepare('UPDATE messages SET text = ? WHERE id = ?').run(text, target.id);
      const tripId = ctx.startTrip(`${at} edits a DM`, user.id);
      const r = await deliver(ctx, a, t, messagingBody(ctx, { message_edit: { mid: target.id, text, num_edit: 1 } }, { from: user.id }), 'edited DM');
      return { trip_id: tripId, ...pick(r) };
    }
    case 'delete': {
      const target = lastMessage(ctx, user.id, 'user', ['dm']);
      need(target, 'This user has sent no DM to delete.');
      ctx.db.prepare("UPDATE messages SET status = 'deleted' WHERE id = ?").run(target.id);
      const tripId = ctx.startTrip(`${at} deletes a DM`, user.id);
      const r = await deliver(ctx, a, t, messagingBody(ctx, { message: { mid: target.id, is_deleted: true } }, { from: user.id }), 'deleted DM');
      return { trip_id: tripId, ...pick(r) };
    }
    case 'resend_last': {
      need(ctx.lastWebhookRaw, 'No webhook was sent yet.');
      const tripId = ctx.startTrip('the same webhook again');
      const r = await sendWebhook(ctx, { raw: ctx.lastWebhookRaw, summary: 'the same delivery again (same bytes)', delivery: a.delivery, at_ms: a.at_ms == null || a.at_ms === '' ? undefined : t });
      return { trip_id: tripId, ...pick(r) };
    }

    /* ---------- New events (EVENTS). Each payload follows what magnozy-be's classifier reads. ---------- */

    // A user @mentions the account in their story → DM with an attachment of type story_mention.
    case 'story_mention': {
      const mid = ids.mid(ctx.db);
      const url = fileUrl(ctx, a, 'story', `sm${mid.slice(-6)}`);
      saveUserMessage(ctx, user, { id: mid, kind: 'story_mention', text: '[mentioned you in their story]', media_url: url }, true, t);
      const tripId = ctx.startTrip(`${at} mentions the account in their story`, user.id);
      const payload = messagingBody(ctx, { message: { mid, attachments: [{ type: 'story_mention', payload: { url } }] } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `story mention${fileNote(a)}`);
      return { trip_id: tripId, message_id: mid, payload, ...pick(r) };
    }
    // A user shares a post or reel into the DM → attachment share / ig_reel with the media id.
    case 'share_post': {
      const post = a.post_id ? ctx.post(a.post_id) : latestPost(ctx);
      const mediaId = post ? post.id : String(a.post_id || '');
      need(/^\d+$/.test(mediaId), 'Pick a post (post_id).');
      const kind = a.kind === 'ig_reel' || a.kind === 'reel' ? 'ig_reel' : 'share';
      const mid = ids.mid(ctx.db);
      const attachment =
        kind === 'ig_reel'
          ? { type: 'ig_reel', payload: { url: fileUrl(ctx, a, 'reel', mediaId), title: post ? post.caption : '', reel_video_id: mediaId } }
          : { type: 'share', payload: { url: fileUrl(ctx, a, 'share', mediaId), ig_post_media_id: mediaId } };
      saveUserMessage(ctx, user, { id: mid, kind: 'shared_post', text: `[shared ${kind === 'ig_reel' ? 'reel' : 'post'} ${mediaId}]`, media_url: attachment.payload.url, extra: { media_id: mediaId } }, true, t);
      const tripId = ctx.startTrip(`${at} shares ${kind === 'ig_reel' ? 'reel' : 'post'} ${mediaId} in a DM`, user.id);
      const payload = messagingBody(ctx, { message: { mid, attachments: [attachment] } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `shared ${kind} ${mediaId}${fileNote(a)}`);
      return { trip_id: tripId, message_id: mid, payload, ...pick(r) };
    }
    // A user taps a starter question (ice breaker) → postback with payload starter:<question>.
    case 'starter_tap': {
      const sets = JSON.parse(acc.ice_breakers || '[]');
      const ctas = (Array.isArray(sets) ? sets : []).flatMap((s) => (Array.isArray(s.call_to_actions) ? s.call_to_actions : []));
      const want = String(a.question || '').trim();
      const cta = want ? ctas.find((c) => String(c.question).toLowerCase() === want.toLowerCase()) : ctas[0];
      const question = cta ? cta.question : want;
      need(question, 'magnozy-be set no starter questions. Type a question.');
      const payloadText = cta ? cta.payload : `starter:${question}`;
      const mid = ids.mid(ctx.db);
      saveUserMessage(ctx, user, { id: mid, kind: 'starter', text: question, button_payload: payloadText }, true, t);
      const tripId = ctx.startTrip(`${at} taps the starter question “${question}”${cta ? '' : ' (not set by magnozy-be)'}`, user.id);
      const payload = messagingBody(ctx, { postback: { mid, title: question, payload: payloadText } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `starter question “${question}”`);
      return { trip_id: tripId, message_id: mid, payload, set_by_magnozy: !!cta, ...pick(r) };
    }
    // A user opens the chat from an ig.me link (or an ad) → top-level referral, no message.
    case 'ref_open': {
      const ref = String(a.ref ?? 'ti_link').trim();
      const ad = a.ad_id ? findAd(ctx, a.ad_id) : null;
      const referral = ad ? adReferral(ctx, ad, ref || undefined) : { ref, source: String(a.source || 'SHORTLINK'), type: 'OPEN_THREAD' };
      saveUserMessage(ctx, user, { kind: ad ? 'ad_ref' : 'referral', text: ad ? `[opened the chat from ad ${ad.id}]` : `[opened the chat from link ref=${ref}]`, extra: { referral } }, true, t);
      const tripId = ctx.startTrip(`${at} opens the chat from ${ad ? `ad ${ad.id}` : `link ref=${ref}`}`, user.id);
      const payload = messagingBody(ctx, { referral }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, ad ? `chat opened from ad ${ad.id}` : `chat opened from link ref=${ref}`);
      return { trip_id: tripId, payload, ...pick(r) };
    }
    // A user taps a quick reply → message text + quick_reply.payload.
    case 'quick_reply': {
      let qr = null;
      if (!a.payload) {
        const m = lastMessage(ctx, user.id, 'app', ['choices', 'question']);
        const list = m ? JSON.parse(m.quick_replies || '[]').filter((x) => x && x.content_type === 'text') : [];
        qr = a.text ? list.find((x) => x.title === a.text) || list[0] : list[0];
        need(qr, 'No quick reply from the app in this chat. Give payload and text.');
      }
      const payloadText = String(a.payload || qr.payload);
      const text = String(a.text || (qr && qr.title) || payloadText).trim();
      const mid = saveUserMessage(ctx, user, { kind: 'quick_reply', text, button_payload: payloadText }, true, t);
      const tripId = ctx.startTrip(`${at} taps the quick reply “${text}”`, user.id);
      const payload = messagingBody(ctx, { message: { mid, text, quick_reply: { payload: payloadText } } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `quick reply “${text}”`);
      return { trip_id: tripId, message_id: mid, payload, ...pick(r) };
    }
    // A user sends a photo, voice note, video or file → attachment with a Meta CDN link the fake serves.
    case 'attachment': {
      const kind = String(a.kind || 'image');
      need(['image', 'audio', 'video', 'file'].includes(kind), 'kind is image, audio, video or file.');
      const mid = ids.mid(ctx.db);
      const url = fileUrl(ctx, a, kind, `f${mid.slice(-6)}`, a.ext);
      saveUserMessage(ctx, user, { id: mid, kind: 'attachment', text: `[${kind}]`, media_url: url }, true, t);
      const tripId = ctx.startTrip(`${at} sends a ${kind}`, user.id);
      const payload = messagingBody(ctx, { message: { mid, attachments: [{ type: kind, payload: { url } }] } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `${kind} in a DM${fileNote(a)}`);
      return { trip_id: tripId, message_id: mid, url, payload, ...pick(r) };
    }
    // A user comments on the account's Live → change field live_comments.
    case 'live_comment': {
      const live = a.live_id ? ctx.db.prepare('SELECT * FROM lives WHERE id = ?').get(String(a.live_id)) : liveNow(ctx);
      need(live, a.live_id ? `No Live ${a.live_id}.` : 'Start a Live first (POST /test/live {on:true}).');
      const text = String(a.text || '').trim();
      need(text, 'Type the comment text.');
      const id = ids.comment(ctx.db);
      ctx.db.prepare('INSERT INTO comments (id, post_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)').run(id, live.id, user.id, text, t);
      const tripId = ctx.startTrip(`${at} comments “${text}” on the Live`, user.id);
      const payload = entryBody(ctx, {
        changes: [{ field: 'live_comments', value: { id, text, from: { id: user.id, username: user.username }, media: { id: live.id, media_product_type: 'LIVE' }, timestamp: sec() } }],
      });
      const r = await deliver(ctx, a, t, payload, `Live comment “${text}”`);
      return { trip_id: tripId, comment_id: id, live_id: live.id, payload, ...pick(r) };
    }
    // A user @mentions the account in their own post caption or in a comment → change field mentions.
    case 'mention': {
      const where = a.where === 'comment' ? 'comment' : 'caption';
      let text = String(a.text || '').trim() || `Love this @${acc.username}`;
      if (!text.includes(`@${acc.username}`)) text = `${text} @${acc.username}`;
      const mediaId = ids.mention(ctx.db);
      const commentId = where === 'comment' ? ids.comment(ctx.db) : null;
      ctx.db.prepare('INSERT INTO mentions (media_id, comment_id, user_id, kind, text, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(mediaId, commentId, user.id, where, text, t);
      saveUserMessage(ctx, user, { kind: 'mention', text: `[mentioned you in a ${where}] ${text}`, extra: { media_id: mediaId, comment_id: commentId } }, false, t);
      const tripId = ctx.startTrip(`${at} mentions the account in a ${where}`, user.id);
      const value = commentId ? { media_id: mediaId, comment_id: commentId } : { media_id: mediaId };
      const payload = entryBody(ctx, { changes: [{ field: 'mentions', value }] });
      const r = await deliver(ctx, a, t, payload, `@mention in a ${where}`);
      return { trip_id: tripId, media_id: mediaId, comment_id: commentId, payload, ...pick(r) };
    }
    // A user comments on an ad → comment change whose media has ad_id.
    case 'ad_comment': {
      const ad = findAd(ctx, a.ad_id);
      const post = ad.post_id ? ctx.post(ad.post_id) : null;
      need(post, `Ad ${ad.id} has no post in the fake. Make the ad with POST /test/ads.`);
      const text = String(a.text || '').trim();
      need(text, 'Type the comment text.');
      const id = ids.comment(ctx.db);
      ctx.db.prepare('INSERT INTO comments (id, post_id, user_id, text, ad_id, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, post.id, user.id, text, ad.id, t);
      const tripId = ctx.startTrip(`${at} comments “${text}” on ad ${ad.id}`, user.id);
      const payload = entryBody(ctx, {
        changes: [{ field: 'comments', value: { id, text, from: { id: user.id, username: user.username }, media: { id: post.id, ad_id: ad.id, ad_title: ad.name, original_media_id: post.id, media_product_type: post.product_type }, timestamp: sec() } }],
      });
      const r = await deliver(ctx, a, t, payload, `ad comment “${text}”`);
      return { trip_id: tripId, comment_id: id, ad_id: ad.id, payload, ...pick(r) };
    }
    // A user DMs from an ad (click-to-message) → message with referral.ad_id.
    case 'ad_dm': {
      const ad = findAd(ctx, a.ad_id);
      const text = String(a.text || '').trim();
      need(text, 'Type the DM text.');
      const referral = adReferral(ctx, ad, a.ref);
      const mid = saveUserMessage(ctx, user, { kind: 'ad_dm', text, extra: { referral } }, true, t);
      const tripId = ctx.startTrip(`${at} DMs “${text}” from ad ${ad.id}`, user.id);
      const payload = messagingBody(ctx, { message: { mid, text, referral } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `ad DM “${text}”`);
      return { trip_id: tripId, message_id: mid, ad_id: ad.id, payload, ...pick(r) };
    }
    // A user takes back a reaction → reaction action unreact (magnozy-be skips it: unsupported).
    case 'unreact': {
      const target = a.message_id ? ctx.message(a.message_id) : lastMessage(ctx, user.id, 'app');
      need(target, 'There is no message from the app in this chat yet.');
      saveUserMessage(ctx, user, { kind: 'unreact', text: '(took back ❤️)' }, false, t);
      const tripId = ctx.startTrip(`${at} takes back a reaction`, user.id);
      const payload = messagingBody(ctx, { reaction: { mid: target.id, action: 'unreact' } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, 'reaction taken back (unreact)');
      return { trip_id: tripId, payload, ...pick(r) };
    }
    // A user replies under a comment → comment change with parent_id (the top comment, like Instagram).
    case 'comment_reply': {
      let parent = a.parent_comment_id ? ctx.comment(a.parent_comment_id) : null;
      if (!a.parent_comment_id) {
        parent =
          ctx.db.prepare('SELECT r.* FROM comments r JOIN comments c ON c.id = r.parent_comment_id WHERE r.user_id IS NULL AND c.user_id = ? AND r.deleted = 0 ORDER BY r.created_at DESC LIMIT 1').get(user.id) ||
          ctx.db.prepare('SELECT * FROM comments WHERE user_id = ? AND parent_comment_id IS NULL AND deleted = 0 ORDER BY created_at DESC, rowid DESC LIMIT 1').get(user.id);
      }
      need(parent, a.parent_comment_id ? `No comment ${a.parent_comment_id} in the fake.` : 'No comment to reply to. Give parent_comment_id.');
      const topId = parent.parent_comment_id || parent.id;
      const text = String(a.text || '').trim();
      need(text, 'Type the reply text.');
      const id = ids.comment(ctx.db);
      ctx.db.prepare('INSERT INTO comments (id, post_id, user_id, parent_comment_id, text, created_at) VALUES (?, ?, ?, ?, ?, ?)').run(id, parent.post_id, user.id, topId, text, t);
      const tripId = ctx.startTrip(`${at} replies “${text}” under a comment`, user.id);
      const payload = entryBody(ctx, {
        changes: [{ field: 'comments', value: { id, text, parent_id: topId, from: { id: user.id, username: user.username }, media: mediaOf(ctx, parent.post_id), timestamp: sec() } }],
      });
      const r = await deliver(ctx, a, t, payload, `reply “${text}” under comment ${topId}`);
      return { trip_id: tripId, comment_id: id, parent_id: topId, payload, ...pick(r) };
    }
    // Meta documents no Instagram webhook for an edited comment. Best guess: the same comment id again
    // with the new text (magnozy-be keys comments by id, so it is a repeat: stored once).
    case 'comment_edit': {
      const c = userComment(ctx, user, a.comment_id);
      const text = String(a.text || `${c.text} (edited)`).trim();
      ctx.db.prepare('UPDATE comments SET text = ?, edited_at = ? WHERE id = ?').run(text, t, c.id);
      const tripId = ctx.startTrip(`${at} edits a comment`, user.id);
      const value = { id: c.id, text, from: { id: user.id, username: user.username }, media: mediaOf(ctx, c.post_id), timestamp: sec() };
      if (c.parent_comment_id) value.parent_id = c.parent_comment_id;
      const payload = entryBody(ctx, { changes: [{ field: 'comments', value }] });
      const r = await deliver(ctx, a, t, payload, 'edited comment (best guess: same id, new text)');
      return { trip_id: tripId, comment_id: c.id, payload, ...pick(r) };
    }
    // Meta documents no Instagram webhook for a deleted comment. Best guess (Facebook's feed style):
    // the same comment id with verb "remove". silent:true only deletes it in the fake (sends nothing).
    case 'comment_delete': {
      const c = userComment(ctx, user, a.comment_id);
      ctx.db.prepare('UPDATE comments SET deleted = 1 WHERE id = ?').run(c.id);
      const tripId = ctx.startTrip(`${at} deletes a comment`, user.id);
      if (a.silent) return { trip_id: tripId, comment_id: c.id, sent: false, status: null, call_id: null, why: 'silent: deleted in the fake only' };
      const value = { id: c.id, verb: 'remove', from: { id: user.id, username: user.username }, media: mediaOf(ctx, c.post_id) };
      if (c.parent_comment_id) value.parent_id = c.parent_comment_id;
      const payload = entryBody(ctx, { changes: [{ field: 'comments', value }] });
      const r = await deliver(ctx, a, t, payload, 'deleted comment (best guess: same id, verb remove)');
      return { trip_id: tripId, comment_id: c.id, payload, ...pick(r) };
    }
    // The owner types a DM by hand in the Instagram app → an echo whose mid magnozy-be never sent.
    case 'owner_dm': {
      const text = String(a.text || '').trim();
      need(text, 'Type the DM text.');
      const mid = saveUserMessage(ctx, user, { sender: 'app', kind: 'owner_dm', text }, false, t);
      const tripId = ctx.startTrip(`the owner types “${text}” to ${at} by hand`, user.id);
      const payload = messagingBody(ctx, { message: { mid, text, is_echo: true } }, { from: acc.user_id, to: user.id });
      const r = await deliver(ctx, a, t, payload, `owner's own DM “${text}” (echo)`);
      return { trip_id: tripId, message_id: mid, payload, ...pick(r) };
    }
    // A story's numbers (Meta sends them when the story ends) → change field story_insights.
    case 'story_insights': {
      const story = a.story_id ? ctx.story(a.story_id) : latestStory(ctx);
      need(story, 'Pick a story (story_id).');
      const num = (k, d) => (a[k] != null && Number.isSafeInteger(Number(a[k])) && Number(a[k]) >= 0 ? Number(a[k]) : d);
      const reach = num('reach', 40 + Math.floor(Math.random() * 200));
      const value = {
        media_id: story.id,
        impressions: num('impressions', reach + Math.floor(Math.random() * 60)),
        reach,
        taps_forward: num('taps_forward', Math.floor(reach / 3)),
        taps_back: num('taps_back', Math.floor(reach / 12)),
        exits: num('exits', Math.floor(reach / 8)),
        replies: num('replies', ctx.db.prepare("SELECT COUNT(*) AS n FROM messages WHERE story_id = ? AND sender = 'user'").get(story.id).n),
      };
      const tripId = ctx.startTrip(`story ${story.name || story.id} numbers (story insights)`);
      const payload = entryBody(ctx, { changes: [{ field: 'story_insights', value }] });
      const r = await deliver(ctx, a, t, payload, `story insights for ${story.id}`);
      return { trip_id: tripId, story_id: story.id, payload, ...pick(r) };
    }
    // A user reposts the account's story. Meta documents no webhook for it; best guess: a messaging
    // item with story_repost and no message (magnozy-be: kind unknown, skipped unsupported).
    case 'story_repost': {
      const story = a.story_id ? ctx.story(a.story_id) : latestStory(ctx);
      need(story, 'Pick a story (story_id).');
      saveUserMessage(ctx, user, { kind: 'story_repost', text: '[reposted your story]', story_id: story.id }, false, t);
      const tripId = ctx.startTrip(`${at} reposts story ${story.name || story.id}`, user.id);
      const payload = messagingBody(ctx, { story_repost: { story: { id: story.id, url: cdnUrl(ctx, 'story', story.id) } } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, 'story repost (best guess shape)');
      return { trip_id: tripId, story_id: story.id, payload, ...pick(r) };
    }
    // A user taps a broadcast message's button → its brc_…::igm_… payload, as a postback or a quick reply.
    case 'broadcast_tap': {
      const found = a.payload ? { payload: String(a.payload), title: a.title || 'Button', via: a.via === 'quick_reply' ? 'quick_reply' : 'postback' } : lastBroadcastButton(ctx, user);
      need(found, 'No broadcast message with a brc_…::igm_… button was sent to this user.');
      const mid = saveUserMessage(ctx, user, { kind: 'tap', text: found.title, button_payload: found.payload }, true, t);
      const tripId = ctx.startTrip(`${at} taps the broadcast button “${found.title}”`, user.id);
      const item = found.via === 'quick_reply' ? { message: { mid, text: found.title, quick_reply: { payload: found.payload } } } : { postback: { mid, title: found.title, payload: found.payload } };
      const payload = messagingBody(ctx, item, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `broadcast button “${found.title}” (${found.via})`);
      return { trip_id: tripId, message_id: mid, payload, ...pick(r) };
    }

    /* ---------- Rare, odd and future events (edge tests, all opt-in). "Best guess" where Meta documents no shape. ---------- */

    // Handover protocol (Meta's messaging_handovers, the Messenger shape Instagram shares): another app passes this
    // chat to our app, takes it from our app, or asks for it. metadata: null leaves it out.
    case 'pass_thread':
    case 'take_thread':
    case 'request_thread': {
      let item;
      let words;
      if (type === 'pass_thread') {
        const app = String(a.new_owner_app_id || ctx.env.META_APP_ID);
        item = { pass_thread_control: { new_owner_app_id: app } };
        words = `the chat is passed to app ${app}`;
      } else if (type === 'take_thread') {
        const app = String(a.previous_owner_app_id || ctx.env.META_APP_ID);
        item = { take_thread_control: { previous_owner_app_id: app } };
        words = `another app takes the chat from app ${app}`;
      } else {
        const app = String(a.requested_owner_app_id || OTHER_APP_ID);
        // Meta's docs show this id as a number (the other two as text).
        item = { request_thread_control: { requested_owner_app_id: /^\d{1,15}$/.test(app) ? Number(app) : app } };
        words = `app ${app} asks for the chat`;
      }
      const control = Object.values(item)[0];
      if (a.metadata !== null) control.metadata = String(a.metadata ?? 'set by the fake');
      saveUserMessage(ctx, user, { kind: 'handover', text: `[${words}]`, extra: item }, false, t);
      const tripId = ctx.startTrip(`${at}: ${words} (handover)`, user.id);
      const payload = messagingBody(ctx, item, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `handover: ${words} (${Object.keys(item)[0]})`);
      return { trip_id: tripId, payload, ...pick(r) };
    }
    // Meta's standby channel: while another app owns the chat, events come under entry.standby, not entry.messaging.
    // Default: a DM text. item: your own messaging item instead (its times are set to the event time).
    case 'standby': {
      let item;
      let mid = null;
      if (a.item && typeof a.item === 'object' && !Array.isArray(a.item)) {
        const { sender, recipient, timestamp, ...rest } = a.item;
        item = rest;
        saveUserMessage(ctx, user, { kind: 'standby', text: `[standby item: ${Object.keys(rest).join(', ') || 'empty'}]`, extra: rest }, false, t);
      } else {
        const text = String(a.text || 'hello (standby)').trim();
        mid = saveUserMessage(ctx, user, { kind: 'standby', text }, true, t);
        item = { message: { mid, text } };
      }
      const tripId = ctx.startTrip(`${at} sends a DM on the standby channel`, user.id);
      const payload = entryBody(ctx, { standby: [{ sender: { id: user.id }, recipient: { id: acc.user_id }, timestamp: t, ...item }] });
      const r = await deliver(ctx, a, t, payload, mid ? 'DM on the standby channel (entry.standby)' : `standby item ${Object.keys(item).join(', ')}`);
      return { trip_id: tripId, message_id: mid, payload, ...pick(r) };
    }
    // A message type the API does not support (Meta: message.is_unsupported). variant 'attachment' (best guess):
    // an attachment of type unsupported_type instead.
    case 'unsupported': {
      const variant = a.variant == null || a.variant === '' || a.variant === 'flag' ? 'flag' : String(a.variant);
      need(variant === 'flag' || variant === 'attachment', "variant is 'flag' (default: is_unsupported) or 'attachment'.");
      const mid = ids.mid(ctx.db);
      const message = variant === 'attachment' ? { mid, attachments: [{ type: 'unsupported_type' }] } : { mid, is_unsupported: true };
      saveUserMessage(ctx, user, { id: mid, kind: 'unsupported', text: '[a message the API does not support]', extra: { variant } }, true, t);
      const tripId = ctx.startTrip(`${at} sends a message the API does not support`, user.id);
      const payload = messagingBody(ctx, { message }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, variant === 'attachment' ? 'unsupported attachment (best guess: type unsupported_type)' : 'unsupported message (is_unsupported)');
      return { trip_id: tripId, message_id: mid, payload, ...pick(r) };
    }
    // A change with a field Meta may add later. value: your own value (sent as given); else a small made-up one.
    case 'unknown_field': {
      const field = String(a.field || 'some_new_field').trim();
      need(KEY_RE.test(field), 'field: letters, digits and _ (e.g. some_new_field).');
      const own = a.value !== undefined;
      const value = own ? a.value : { id: String(1e15 + Math.floor(Math.random() * 1e14)), text: 'a field Meta may add later', ...(user ? { from: { id: user.id, username: user.username } } : {}), timestamp: sec() };
      const tripId = ctx.startTrip(`a change with a new field “${field}”`, user ? user.id : undefined);
      const payload = entryBody(ctx, { changes: [{ field, value }] });
      const summary = `unknown change field “${field}” (best guess: a field Meta may add later)`;
      const r = own ? await deliverAsIs(ctx, a, t, payload, summary) : await deliver(ctx, a, t, payload, summary);
      return { trip_id: tripId, payload, ...pick(r) };
    }
    // A messaging item with a key Meta may add later (default new_thing). value: your own value.
    case 'unknown_item': {
      const key = String(a.key || 'new_thing').trim();
      need(KEY_RE.test(key) && !['sender', 'recipient', 'timestamp'].includes(key), 'key: letters, digits and _ (not sender, recipient or timestamp).');
      const value = a.value !== undefined ? a.value : { id: String(1e15 + Math.floor(Math.random() * 1e14)), text: 'a messaging item Meta may add later' };
      saveUserMessage(ctx, user, { kind: 'unknown_item', text: `[unknown item ${key}]`, extra: { [key]: value } }, false, t);
      const tripId = ctx.startTrip(`${at} sends an unknown messaging item “${key}”`, user.id);
      const payload = messagingBody(ctx, { [key]: value }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `unknown messaging item “${key}” (best guess: an item Meta may add later)`);
      return { trip_id: tripId, payload, ...pick(r) };
    }
    // YOUR item in the normal signed envelope: messaging: {...}, change: { field, value } or standby: {...} (each may be a
    // list). sender (the user), recipient (the account) and timestamp (the event time) are filled in when missing.
    // /test/batch runs runAction for each action, so a batch can mix any item.
    case 'custom_item': {
      const fill = (m, name) => {
        need(m && typeof m === 'object' && !Array.isArray(m), `${name} is an object (one ${name} item).`);
        const { sender, recipient, timestamp, ...rest } = m;
        need(sender || user, `Give ${name}.sender or pick a user (user_id).`);
        return { sender: sender || { id: user.id }, recipient: recipient || { id: acc.user_id }, timestamp: timestamp ?? t, ...rest };
      };
      const messaging = asList(a.messaging).map((m) => fill(m, 'messaging'));
      const standby = asList(a.standby).map((m) => fill(m, 'standby'));
      const changes = asList(a.change ?? a.changes).map((c) => {
        need(c && typeof c === 'object' && !Array.isArray(c) && c.field, 'change is { field, value }.');
        return { ...c, field: String(c.field) };
      });
      need(messaging.length + standby.length + changes.length > 0, 'Send messaging: {...}, change: { field, value } or standby: {...}.');
      const entry = {};
      if (messaging.length) entry.messaging = messaging;
      if (standby.length) entry.standby = standby;
      if (changes.length) entry.changes = changes;
      const keysOf = (m) => Object.keys(m).filter((k) => !['sender', 'recipient', 'timestamp'].includes(k)).join('+') || 'empty';
      const what = [...messaging.map((m) => `messaging ${keysOf(m)}`), ...standby.map((m) => `standby ${keysOf(m)}`), ...changes.map((c) => `change ${c.field}`)];
      const who = user ? user.id : (messaging[0] || standby[0] || {}).sender?.id;
      const tripId = ctx.startTrip(`custom item: ${what.join(', ')}`, who && ctx.user(who) ? who : undefined);
      const payload = entryBody(ctx, entry);
      const r = await deliverAsIs(ctx, a, t, payload, `custom item: ${what.join(', ')}`);
      return { trip_id: tripId, payload, ...pick(r) };
    }
    // The user sends the account's story into a DM. Meta documents no shape; best guess: an attachment of type
    // story_share with payload { url, story_id }. attachment_type changes the type name. File link options work.
    case 'story_share': {
      const story = a.story_id ? ctx.story(a.story_id) : latestStory(ctx);
      need(story, a.story_id ? `No story ${a.story_id} in the fake.` : 'Make a story first (POST /test/stories), or give story_id.');
      const attType = String(a.attachment_type || 'story_share').trim();
      need(KEY_RE.test(attType), 'attachment_type: letters, digits and _ (e.g. story_share).');
      const mid = ids.mid(ctx.db);
      const url = fileUrl(ctx, a, 'story', story.id);
      saveUserMessage(ctx, user, { id: mid, kind: 'story_share', text: `[shared your story ${story.name || story.id}]`, story_id: story.id, media_url: url }, true, t);
      const tripId = ctx.startTrip(`${at} shares story ${story.name || story.id} in a DM`, user.id);
      const payload = messagingBody(ctx, { message: { mid, attachments: [{ type: attType, payload: { url, story_id: story.id } }] } }, { from: user.id });
      const r = await deliver(ctx, a, t, payload, `story share (best guess: attachment ${attType})${fileNote(a)}`);
      return { trip_id: tripId, message_id: mid, story_id: story.id, url, payload, ...pick(r) };
    }
    default:
      throw new ActionError(`Unknown action type: ${type}`);
  }
}

const pick = (r) => ({ sent: r.sent, status: r.status ?? null, call_id: r.callId, why: r.why, held: r.held === true });

/** Owner actions: A1 setup check, A3 remove app, A4 delete data. */
export async function runOwnerAction(ctx, type, { repeat = false } = {}) {
  if (type === 'verify') {
    const tripId = ctx.startTrip('webhook setup check');
    return { trip_id: tripId, ...(await sendVerify(ctx)) };
  }
  if (type === 'remove' || type === 'delete') {
    const tripId = ctx.startTrip(`${type === 'remove' ? 'owner removes the app' : 'owner asks to delete data'}${repeat ? ' (same request again)' : ''}`);
    const r = await sendOwnerCallback(ctx, type, { repeat });
    if (r.status === 200) ctx.updateAccount({ app_removed: 1, webhooks_on: 0, long_token: null, short_token: null, old_tokens: '[]' });
    return { trip_id: tripId, ...r };
  }
  throw new ActionError(`Unknown owner action: ${type}`);
}

/** A one-time login code for connect. Instagram codes end with "#_"; magnozy-be removes it. */
export function newConnectCode(ctx) {
  const code = `AQB${randomBytes(18).toString('base64url')}`;
  ctx.updateAccount({ login_code: code, login_code_used: 0 });
  const tripId = ctx.startTrip('connect the account');
  return { trip_id: tripId, code: `${code}#_` };
}

/** Adds users. Ids are digits, like Instagram's IGSIDs. */
export function addUser(ctx, { username, follows = false, name }) {
  const clean = String(username || '').trim().replace(/^@/, '');
  need(/^[a-zA-Z0-9._]{1,30}$/.test(clean), 'Username: 1–30 letters, digits, dots or underscores.');
  need(!ctx.userByName(clean), `@${clean} already exists.`);
  const id = ids.user(ctx.db);
  ctx.db
    .prepare('INSERT INTO users (id, username, name, follows, follower_count, created_at) VALUES (?, ?, ?, ?, ?, ?)')
    .run(id, clean, String(name || clean.split(/[._\d]/)[0] || clean).replace(/^./, (c) => c.toUpperCase()), follows ? 1 : 0, 50, clock(ctx));
  return ctx.user(id);
}

const WORDS = 'lamp bowl mug tray vase rug mat jar cup plate candle cushion basket runner frame clock mirror shelf hook bell kite fan bead coaster pouch tote scarf shawl quilt lantern diya bangle anklet ring stole brush paint ink chalk clay brass cane jute silk wool'.split(' ');
const TOPICS = ['Diwali lamps', 'Brass bowls', 'Block print cushions', 'Clay mugs', 'Wall hangings', 'Rangoli mats', 'Cane baskets', 'Table runners'];

/** Makes posts: some with a keyword (random, the same, or your list) and some with none. */
export function createPosts(ctx, { count = 5, mode = 'random', keyword = 'guide', keywords = [], no_keyword = 0 }) {
  const n = Math.max(0, Math.min(100, Number(count) || 0));
  const plain = Math.max(0, Math.min(100, Number(no_keyword) || 0));
  need(n + plain > 0, 'Make at least one post.');
  const used = new Set(ctx.db.prepare('SELECT keyword FROM posts WHERE keyword IS NOT NULL').all().map((r) => r.keyword));
  const list = String(Array.isArray(keywords) ? keywords.join(',') : keywords).split(',').map((s) => s.trim()).filter(Boolean);
  if (mode === 'list') need(list.length > 0, 'Type your keywords, separated by commas.');
  const pickWord = (i) => {
    if (mode === 'same') return String(keyword).trim();
    if (mode === 'list') return list[i % list.length];
    const free = WORDS.filter((w) => !used.has(w));
    const w = free.length ? free[Math.floor(Math.random() * free.length)] : `${WORDS[i % WORDS.length]}${100 + Math.floor(Math.random() * 900)}`;
    used.add(w);
    return w;
  };
  const insert = ctx.db.prepare('INSERT INTO posts (id, caption, keyword, media_type, product_type, like_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
  const types = [['IMAGE', 'FEED'], ['VIDEO', 'REELS'], ['CAROUSEL_ALBUM', 'FEED']];
  const made = [];
  const total = n + plain;
  for (let i = 0; i < total; i++) {
    const kw = i < n ? pickWord(i) : null;
    const id = ids.post(ctx.db);
    const [mt, pt] = types[i % 3];
    const topic = TOPICS[Math.floor(Math.random() * TOPICS.length)];
    insert.run(id, kw ? `${topic}. Comment ${kw.toUpperCase()} and we will send it` : `${topic}, new this week`, kw, mt, pt, Math.floor(Math.random() * 500), clock(ctx) + i);
    made.push(ctx.post(id));
  }
  return made;
}

/** One post for a bulk test group, with its own caption. */
export function createBulkPost(ctx, { keyword, label }) {
  const id = ids.post(ctx.db);
  ctx.db
    .prepare('INSERT INTO posts (id, caption, keyword, media_type, product_type, like_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .run(id, `Bulk test: ${label}. Comment ${String(keyword).toUpperCase()}`, keyword, 'IMAGE', 'FEED', 0, clock(ctx));
  return ctx.post(id);
}

export function createStory(ctx, { keyword = '', name = '' }) {
  const id = ids.story(ctx.db);
  ctx.db.prepare('INSERT INTO stories (id, name, keyword, media_type, created_at) VALUES (?, ?, ?, ?, ?)').run(id, String(name || `Story ${id.slice(-4)}`), String(keyword || '').trim() || null, 'IMAGE', clock(ctx));
  return ctx.story(id);
}

/** Starts a Live (on) or ends every Live on air (off). GET /{id}/live_media lists the one on air. */
export function setLive(ctx, { on = true, title = '' } = {}) {
  const t = clock(ctx);
  if (!on) {
    const r = ctx.db.prepare("UPDATE lives SET status = 'ended', ended_at = ? WHERE status = 'live'").run(t);
    return { live: null, ended: Number(r.changes) };
  }
  const old = liveNow(ctx);
  if (old) return { live: old, ended: 0 };
  const id = ids.live(ctx.db);
  ctx.db.prepare("INSERT INTO lives (id, title, status, started_at) VALUES (?, ?, 'live', ?)").run(id, String(title || `Live ${id.slice(-4)}`), t);
  return { live: ctx.db.prepare('SELECT * FROM lives WHERE id = ?').get(id), ended: 0 };
}

/** Makes a fake ad that runs one post (the given one, else the newest). */
export function createAd(ctx, { post_id, name } = {}) {
  const post = post_id ? ctx.post(post_id) : latestPost(ctx);
  need(post, post_id ? `No post ${post_id} in the fake.` : 'Make a post first.');
  const id = ids.ad(ctx.db);
  ctx.db.prepare("INSERT INTO ads (id, post_id, name, status, created_at) VALUES (?, ?, ?, 'ACTIVE', ?)").run(id, post.id, String(name || `TI ad · ${post.keyword ? post.keyword.toUpperCase() : post.id.slice(-6)}`), clock(ctx));
  return ctx.db.prepare('SELECT * FROM ads WHERE id = ?').get(id);
}
