// Part B of the spec: magnozy-be calls Meta's Graph API (graph.facebook.com/v27.0, B1-B24), the fake
// checks each call and answers like Meta: exactly 200 + JSON for a success, Meta's error shape for an
// error. magnozy-be uses Meta's business login ("Unified Login"): the token belongs to a business, and
// the Instagram account id (the webhook entry id) is the id in every call path.
import { createHmac } from 'node:crypto';
import { existsSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { loadRegistry } from './accounts.js';
import { dbPathFor, ids } from './db.js';
import { DAY, ERRORS, HANG_MAX_MS, graphError, json, mergeHeaders, randomToken, sleep } from './fake.js';
import { entryBody, messagingBody, sendWebhook } from './webhooks.js';
import * as delivery from './delivery.js';

export const VERSION = 'v27.0';
const HOST = 'graph.facebook.com';
/** The permissions the business login grants. magnozy-be needs the first three. */
const PERMISSIONS = ['instagram_basic', 'instagram_manage_messages', 'instagram_manage_comments', 'business_management', 'pages_show_list', 'ads_read'];
/** The six webhook fields magnozy-be turns on for each account. */
const WEBHOOK_FIELDS = ['comments', 'live_comments', 'messages', 'messaging_postbacks', 'messaging_referral', 'message_reactions'];
// Button payloads magnozy-be sends: an automation's aut_…::run_…[::igm_…] or a broadcast's brc_…::igm_….
const PAYLOAD_RE = /^(aut_[a-z0-9]{21}::run_[a-z0-9]{21}(::igm_[a-z0-9]{21})?|brc_[a-z0-9]{21}::igm_[a-z0-9]{21})$/;
export const SUMMARY = {
  B1: 'login code → token',
  B2: 'read the business (/me)',
  B3: 'list the Instagram accounts',
  B4: 'turn webhooks on',
  B5: 'turn webhooks off',
  B6: 'read the permissions',
  B7: 'list posts',
  B8: 'list stories',
  B9: 'read one post',
  B10: 'read a profile (follow check)',
  B11: 'send a DM',
  B12: 'public reply',
  B13: 'read the account profile',
  B14: 'read the webhook fields',
  B15: 'starter questions (ice breakers)',
  B16: 'read the conversations',
  B17: 'list Lives',
  B18: 'list comments',
  B19: 'read one comment',
  B20: 'hide a comment',
  B21: 'upload a DM file',
  B22: 'list ad accounts',
  B23: 'list ads',
  B24: 'read one ad',
  B25: 'read a mention',
  B26: 'list replies of a comment',
  B27: 'read the business name',
};

const gerr = (status, code, sub, type, message) => json(status, graphError(code, sub, type, message));
/** The fake's clock (clock control moves it); Date.now() if an old context has none. */
const clock = (ctx) => (typeof ctx.now === 'function' ? ctx.now() : Date.now());
/** A comment that is not deleted (comment_delete marks it). */
const liveComment = (ctx, id) => {
  const c = ctx.comment(id);
  return c && !c.deleted ? c : undefined;
};
const liveRow = (ctx, id) => (id ? ctx.db.prepare('SELECT * FROM lives WHERE id = ?').get(String(id)) : undefined);
/** The fake ad account of an account: a fixed id made from the account. */
export const adAccountIdOf = (row) => `23${String(row.id).slice(-14)}`;
const ok = (body) => json(200, body);
const iso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, '+0000');
const cursor = (n) => Buffer.from(`offset:${n}`).toString('base64url');
const uncursor = (c) => {
  const m = /^offset:(\d+)$/.exec(Buffer.from(String(c || ''), 'base64url').toString());
  return m ? Number(m[1]) : null;
};
const short = (s, n = 48) => (s && s.length > n ? `${s.slice(0, n - 1)}…` : s || '');
const fieldsOf = (q) => (q.get('fields') || '').split(',').map((f) => f.trim()).filter(Boolean);
const notFound = (id, method = 'get') =>
  gerr(400, 100, 33, 'GraphMethodException', `Unsupported ${method} request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`);

/** The business the account belongs to, and the business login's own user: fixed ids made from the account. */
export const businessIdOf = (row) => `10${String(row.id).slice(-14)}`;
const loginUserIdOf = (row) => `61${String(row.id).slice(-14)}`;

function routeOf(method, path, q, ctx) {
  const m = /^\/(v\d+\.\d+)\/([^/]+)(?:\/([^/]+))?\/?$/.exec(path);
  if (!m) return { code: null };
  const [, version, id, edge] = m;
  const r = (code) => ({ code, version, id, edge });
  if (id === 'oauth' && edge === 'access_token') return r(method === 'GET' ? 'B1' : null);
  if (id === 'me') {
    if (!edge) return r(method === 'GET' ? 'B2' : null);
    if (edge === 'assigned_instagram_accounts') return r(method === 'GET' ? 'B3' : null);
    if (edge === 'permissions') return r(method === 'GET' ? 'B6' : null);
    if (edge === 'adaccounts') return r(method === 'GET' ? 'B22' : null);
    return r(null);
  }
  if (edge === 'subscribed_apps') return r({ POST: 'B4', DELETE: 'B5', GET: 'B14' }[method] || null);
  if (edge === 'media') return r(method === 'GET' ? 'B7' : null);
  if (edge === 'stories') return r(method === 'GET' ? 'B8' : null);
  if (edge === 'messages') return r(method === 'POST' ? 'B11' : null);
  if (edge === 'replies') return r({ POST: 'B12', GET: 'B26' }[method] || null);
  if (edge === 'messenger_profile') return r(method === 'POST' || method === 'DELETE' ? 'B15' : null);
  if (edge === 'conversations') return r(method === 'GET' ? 'B16' : null);
  if (edge === 'live_media') return r(method === 'GET' ? 'B17' : null);
  if (edge === 'comments') return r(method === 'GET' ? 'B18' : null);
  if (edge === 'message_attachments') return r(method === 'POST' ? 'B21' : null);
  if (edge === 'ads') return r(method === 'GET' ? 'B23' : null);
  if (edge) return r(null);
  if (method === 'POST') return r(ctx.comment(id) || q.has('hide') ? 'B20' : null);
  if (method !== 'GET') return r(null);
  const fields = q.get('fields') || '';
  if (fields.includes('mentioned_media') || fields.includes('mentioned_comment')) return r('B25');
  if (fields.includes('is_user_follow_business')) return r('B10');
  if (fields.includes('creative')) return r('B24');
  // The business id is made by businessIdOf (10 + 14 digits); only this read asks for the name alone.
  if (fields === 'name' && /^10\d{14}$/.test(id)) return r('B27');
  if (ctx.post(id)) return r('B9');
  if (ctx.comment(id)) return r('B19');
  if (ctx.user(id)) return r('B10');
  if (accountRowById(ctx, id) || fields.includes('followers_count') || fields.includes('biography')) return r('B13');
  return r('B9');
}

/* ---------- Tokens. A token belongs to one fake account; others may live in a database that is not shown now. ---------- */

const tokenMatches = (row, token) => !!row && !!token && (row.long_token === token || JSON.parse(row.old_tokens || '[]').includes(token));

/** Reads another fake account's row (read-only), or null. */
function readOtherAccount(acct) {
  const path = dbPathFor(acct);
  if (!existsSync(path)) return null;
  let db;
  try {
    db = new DatabaseSync(path, { readOnly: true });
    return db.prepare('SELECT * FROM account LIMIT 1').get() || null;
  } catch {
    return null;
  } finally {
    try {
      db?.close();
    } catch {}
  }
}

/** The fake account a token belongs to: { row, acct, active }, or null. */
function tokenOwner(ctx, token) {
  const acc = ctx.account();
  if (tokenMatches(acc, token)) return { row: acc, acct: ctx.acct, active: true };
  for (const a of loadRegistry().accounts) {
    if (a.username === ctx.acct.username) continue;
    const row = readOtherAccount(a);
    if (tokenMatches(row, token)) return { row, acct: a, active: false };
  }
  return null;
}

/** The account row with this Instagram account id: the shown one, or another fake account. */
function accountRowById(ctx, igId) {
  const acc = ctx.account();
  if (acc.user_id === igId) return acc;
  const a = loadRegistry().accounts.find((x) => x.user_id === igId);
  return a ? readOtherAccount(a) : null;
}

/**
 * Checks Authorization: Bearer and appsecret_proof on every call with a token.
 * Returns { error } (an answer to send back) or { owner }.
 */
function checkAuth(ctx, req, q, check) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  check(!q.has('access_token'), 'The token is not in the URL (only in the Authorization header)');
  if (!check(!!token, 'Authorization: Bearer token is sent')) {
    return { error: gerr(400, 190, null, 'OAuthException', 'An active access token must be used to query information about the current user.') };
  }
  const proof = q.get('appsecret_proof') || '';
  const want = createHmac('sha256', ctx.env.META_APP_SECRET).update(token).digest('hex');
  if (!check(proof === want, 'appsecret_proof is HMAC-SHA256 of the token, keyed by META_APP_SECRET')) {
    return { error: gerr(400, 100, null, 'GraphMethodException', proof ? 'Invalid appsecret_proof provided in the API argument' : 'API calls from the server require an appsecret_proof argument') };
  }
  const owner = tokenOwner(ctx, token);
  if (!owner) {
    check(false, 'Bearer is a token the fake gave at login (B1)');
    return { error: gerr(400, 190, null, 'OAuthException', 'Invalid OAuth access token - Cannot parse access token') };
  }
  if (owner.row.token_ends_at && owner.row.token_ends_at < Date.now()) {
    check(false, 'The token has not passed its end date');
    return { error: gerr(400, 190, 463, 'OAuthException', 'Error validating access token: Session has expired.') };
  }
  check(true, owner.active ? `Bearer is the token of @${owner.row.username}` : `Bearer is the token of @${owner.row.username} (not the account the fake shows now)`);
  return { owner };
}

/** For calls about the shown account's posts, users and chats: the path id and the token must be the shown account. */
function needShown(ctx, owner, check, pathId) {
  const acc = ctx.account();
  if (pathId !== undefined && !check(pathId === acc.user_id, `Path id is the Instagram account id ${acc.user_id} (got ${pathId})`)) return notFound(pathId);
  if (!check(owner.active, `The token is for @${acc.username}, the account the fake shows now (it is for @${owner.row.username})`)) {
    return gerr(400, 10, null, 'OAuthException', 'Application does not have permission for this action');
  }
  return null;
}

function checkVersion(route, check) {
  return check(route.version === VERSION, `API version is ${VERSION} (got ${route.version})`);
}

function mediaObject(ctx, p) {
  const base = ctx.env.FAKE_URL;
  const o = {
    id: p.id,
    caption: p.caption,
    media_type: p.media_type,
    media_product_type: p.product_type,
    media_url: `${base}/img/post/${p.id}.svg`,
    permalink: `https://www.instagram.com/${p.product_type === 'REELS' ? 'reel' : 'p'}/Fake${p.id.slice(-6)}/`,
    timestamp: iso(p.created_at),
    comments_count: ctx.db.prepare('SELECT COUNT(*) AS n FROM comments WHERE post_id = ? AND user_id IS NOT NULL AND deleted = 0').get(p.id).n,
    like_count: p.like_count,
  };
  if (p.media_type === 'VIDEO') o.thumbnail_url = `${base}/img/post/${p.id}-thumb.svg`;
  if (p.media_type === 'CAROUSEL_ALBUM') {
    o.children = {
      data: [
        { id: `${p.id}1`, media_type: 'IMAGE', media_url: `${base}/img/post/${p.id}-1.svg` },
        { id: `${p.id}2`, media_type: 'IMAGE', media_url: `${base}/img/post/${p.id}-2.svg` },
      ],
    };
  }
  return o;
}

/** A Live as Meta shows it in /live_media and GET /{media}. */
function liveObject(ctx, l) {
  const acc = ctx.account();
  return {
    id: l.id,
    media_type: 'BROADCAST',
    media_product_type: 'LIVE',
    caption: l.title || '',
    username: acc.username,
    owner: { id: acc.user_id },
    permalink: `https://www.instagram.com/${acc.username}/live/`,
    timestamp: iso(l.started_at),
  };
}

/** Only the asked fields (and id), like Meta. No fields asked: everything. */
function pickFields(obj, fields) {
  if (!fields || !fields.length) return obj;
  const o = { id: obj.id };
  for (const f of fields) {
    const k = f.replace(/\{.*$/, '');
    if (Object.hasOwn(obj, k)) o[k] = obj[k];
  }
  return o;
}

/** One page of a list, with Meta's cursors. max is the biggest limit Meta allows for this list. */
function page(rows, q, check, makeItem, nextPath, { max = 50, def = 25 } = {}) {
  const limit = q.has('limit') ? Number(q.get('limit')) : def;
  check(Number.isInteger(limit) && limit >= 1 && limit <= max, `limit is 1–${max} (got ${q.get('limit') ?? `none, ${def} used`})`);
  let offset = 0;
  if (q.has('after')) {
    offset = uncursor(q.get('after'));
    if (!check(offset !== null, 'after is a cursor the fake gave')) return gerr(400, 100, null, 'OAuthException', 'Invalid cursor');
  }
  const size = Math.min(Math.max(limit || def, 1), max);
  const slice = rows.slice(offset, offset + size);
  const body = { data: slice.map(makeItem) };
  if (rows.length) {
    body.paging = { cursors: { before: cursor(offset), after: cursor(offset + slice.length) } };
    if (offset + slice.length < rows.length) {
      const extra = q.get('fields') ? `fields=${encodeURIComponent(q.get('fields'))}&` : '';
      body.paging.next = `https://${HOST}/${VERSION}/${nextPath}?${extra}limit=${size}&after=${cursor(offset + slice.length)}`;
    }
  }
  return ok(body);
}

function checkButtons(bs, check, max = 3) {
  let good = check(bs.length >= 1 && bs.length <= max, `1 to ${max} buttons (got ${bs.length})`);
  bs.forEach((b, i) => {
    good = check(typeof b.title === 'string' && b.title.trim().length >= 1 && b.title.length <= 20, `Button ${i + 1} title is 1–20 characters (“${short(b.title, 24)}”)`) && good;
    if (b.type === 'postback') good = check(PAYLOAD_RE.test(b.payload || ''), `Button ${i + 1} payload is aut_…::run_… (got ${short(b.payload, 40)})`) && good;
    else if (b.type === 'web_url') good = check(/^https:\/\//.test(b.url || ''), `Button ${i + 1} url is https`) && good;
    else good = check(false, `Button ${i + 1} type is postback or web_url (got ${b.type})`) && good;
  });
  return good;
}

/** Which of Meta's message shapes this is, and is it valid. */
function classifyMessage(ctx, m, check) {
  if (!check(m && typeof m === 'object', 'Body has a message object')) return { ok: false, why: 'message missing' };
  if (m.attachment) {
    const a = m.attachment;
    const p = (a && a.payload) || {};
    if (a.type === 'template') {
      if (p.template_type === 'button') {
        let good = check(typeof p.text === 'string' && p.text.trim().length > 0 && p.text.length <= 640, 'Template text is 1–640 characters');
        const bs = Array.isArray(p.buttons) ? p.buttons : [];
        good = checkButtons(bs, check) && good;
        const hasPostback = bs.some((b) => b.type === 'postback');
        return { ok: good, why: 'bad button template', kind: hasPostback ? 'button' : 'links', text: p.text, buttons: bs, name: hasPostback ? 'button template' : 'link buttons' };
      }
      if (p.template_type === 'generic') {
        const els = Array.isArray(p.elements) ? p.elements : [];
        let good = check(els.length >= 1 && els.length <= 10, `1 to 10 cards (got ${els.length})`);
        const all = [];
        els.forEach((e, i) => {
          good = check(typeof e.title === 'string' && e.title.trim().length > 0 && e.title.length <= 80, `Card ${i + 1} title is 1–80 characters`) && good;
          if (e.subtitle != null) good = check(typeof e.subtitle === 'string' && e.subtitle.length <= 80, `Card ${i + 1} subtitle is up to 80 characters`) && good;
          if (Array.isArray(e.buttons) && e.buttons.length) {
            good = checkButtons(e.buttons, check) && good;
            all.push(...e.buttons);
          }
        });
        return { ok: good, why: 'bad cards', kind: 'cards', text: els.map((e) => e.title).join(' · '), buttons: all.length ? all : null, name: `cards (${els.length})` };
      }
      check(false, `template_type is button or generic (got ${p.template_type})`);
      return { ok: false, why: 'unknown template' };
    }
    if (['image', 'audio', 'video', 'file'].includes(a.type)) {
      const byId = typeof p.attachment_id === 'string' && p.attachment_id.length > 0;
      const byUrl = typeof p.url === 'string' && /^https?:\/\//.test(p.url);
      let good = check(byId || byUrl, `${a.type} is sent by attachment_id or url`);
      if (byId) good = check(!!ctx.db.prepare('SELECT 1 FROM attachments WHERE id = ?').get(p.attachment_id), `attachment_id ${p.attachment_id} was uploaded first (B21)`) && good;
      return { ok: good, why: `bad ${a.type}`, kind: a.type, text: `[${a.type}]`, name: a.type };
    }
    if (a.type === 'MEDIA_SHARE') {
      const good = check(!!ctx.post(p.id), `Shared post ${p.id} exists in the fake`);
      return { ok: good, why: 'unknown post', kind: 'post', text: `[post ${p.id}]`, name: 'shared post' };
    }
    check(false, `attachment type is template, image, audio, video, file or MEDIA_SHARE (got ${a.type})`);
    return { ok: false, why: 'bad attachment' };
  }
  if (Array.isArray(m.quick_replies)) {
    let good = check(typeof m.text === 'string' && m.text.trim().length > 0 && m.text.length <= 1000, 'Text is 1–1000 characters');
    const types = m.quick_replies.map((x) => x && x.content_type);
    good = check(m.quick_replies.length >= 1 && m.quick_replies.length <= 13, `1 to 13 quick replies (got ${m.quick_replies.length})`) && good;
    good = check(types.every((t) => ['user_email', 'user_phone_number', 'text'].includes(t)), `quick replies are text, user_email or user_phone_number (got ${types.join(', ')})`) && good;
    m.quick_replies.forEach((x, i) => {
      if (x && x.content_type === 'text') {
        good = check(typeof x.title === 'string' && x.title.length >= 1 && x.title.length <= 20, `Quick reply ${i + 1} title is 1–20 characters`) && good;
        good = check(typeof x.payload === 'string' && x.payload.length > 0, `Quick reply ${i + 1} has a payload`) && good;
      }
    });
    const ask = types.some((t) => t === 'user_email' || t === 'user_phone_number');
    return { ok: good, why: 'bad quick replies', kind: ask ? 'question' : 'choices', text: m.text, quickReplies: m.quick_replies, name: `${ask ? 'question' : 'choices'} (${types.join(', ')})` };
  }
  if (typeof m.text === 'string') {
    const good = check(m.text.trim().length > 0 && m.text.length <= 1000, 'Text is 1–1000 characters');
    return { ok: good, why: 'bad text', kind: 'text', text: m.text, name: 'plain text' };
  }
  check(false, 'Message is text, quick replies, a template, a file or a shared post');
  return { ok: false, why: 'unknown message' };
}

/** The 24 h window of a DM (7 days after an ad). Returns Meta's 2534022 answer when it is shut, else null. */
function windowShut(ctx, user, check) {
  const open = !!user.last_message_at && clock(ctx) - user.last_message_at < DAY;
  // A chat opened from an ad (ad DM or ad link) stays open 7 days.
  const adAt = ctx.db.prepare("SELECT MAX(created_at) AS t FROM messages WHERE user_id = ? AND sender = 'user' AND kind IN ('ad_dm', 'ad_ref')").get(user.id).t;
  const adOpen = !open && !!adAt && clock(ctx) - adAt < 7 * DAY;
  if (adOpen) check(true, `@${user.username} came from an ad in the last 7 days (ad window open)`);
  else if (!check(open, `@${user.username} wrote or tapped in the last 24 hours (window open)`)) {
    return gerr(400, 10, 2534022, 'OAuthException', 'This message is sent outside of allowed window.');
  }
  return null;
}

/** Instagram's sender actions on POST /{ig_id}/messages, and how the call log names them. */
const SENDER_ACTIONS = { mark_seen: 'mark seen', typing_on: 'typing on', typing_off: 'typing off', react: 'react', unreact: 'remove the reaction' };

/**
 * B11 with sender_action instead of message: {recipient: {id}, sender_action} (react / unreact also take
 * payload {message_id, reaction}). Same user and 24 h window rules as a DM. Answers 200 {recipient_id};
 * nothing is saved as a chat message and no echo comes back.
 */
function senderAction(ctx, body, check) {
  const action = body.sender_action;
  const shown = short(String(action), 30);
  if (!check(body.message === undefined, 'Body has message or sender_action, not both')) return gerr(400, 100, null, 'OAuthException', '(#100) Only one of message or sender_action can be sent');
  if (!check(typeof action === 'string' && Object.hasOwn(SENDER_ACTIONS, action), `sender_action is mark_seen, typing_on, typing_off, react or unreact (got ${shown})`)) {
    return gerr(400, 100, null, 'OAuthException', `(#100) Param sender_action must be one of {MARK_SEEN, TYPING_ON, TYPING_OFF, REACT, UNREACT} - got "${shown}"`);
  }
  const r = body.recipient || {};
  if (!check(typeof r.id === 'string' && r.id.length > 0 && r.comment_id === undefined, 'recipient is { id } (a sender action cannot go to a comment)')) return gerr(400, 100, null, 'OAuthException', 'Invalid parameter: recipient');
  const user = ctx.user(r.id);
  if (!check(!!user, `User ${r.id} exists`)) return gerr(400, 100, 2534014, 'IGApiException', 'No matching user found');
  const shut = windowShut(ctx, user, check);
  if (shut) return shut;
  let what = SENDER_ACTIONS[action];
  if (action === 'react' || action === 'unreact') {
    const p = body.payload || {};
    const m = typeof p.message_id === 'string' ? ctx.message(p.message_id) : undefined;
    if (!check(!!m && String(m.user_id) === String(user.id), `payload.message_id is a message of the chat with @${user.username} (got ${short(String(p.message_id), 40)})`)) {
      return gerr(400, 100, null, 'OAuthException', '(#100) Invalid parameter: payload.message_id');
    }
    if (action === 'react') {
      if (!check(typeof p.reaction === 'string' && p.reaction.trim().length > 0, `payload.reaction is given (got ${short(String(p.reaction), 20)})`)) return gerr(400, 100, null, 'OAuthException', '(#100) Invalid parameter: payload.reaction');
      what = `react “${short(p.reaction, 20)}”`;
    }
  }
  return { ...ok({ recipient_id: user.id }), summary: `${what} for @${user.username}` };
}

const handlers = {
  /** The code exchange of Meta's business login: GET /v27.0/oauth/access_token, no token. */
  B1(ctx, { q, check }) {
    const env = ctx.env;
    const acc = ctx.account();
    const idOk = check(q.get('client_id') === env.META_APP_ID, 'client_id matches META_APP_ID');
    const secretOk = check(q.get('client_secret') === env.META_APP_SECRET, 'client_secret matches META_APP_SECRET');
    const redirectOk = check(q.get('redirect_uri') === env.META_REDIRECT_URI, 'redirect_uri matches META_REDIRECT_URI');
    const code = String(q.get('code') || '');
    check(!code.endsWith('#_'), 'Trailing #_ was removed from the code');
    const codeOk = check(!!acc.login_code && code === acc.login_code && !acc.login_code_used, 'code is the one-time code from the fake, not used yet');
    if (!idOk) return gerr(400, 101, null, 'OAuthException', 'Error validating application. Invalid application ID.');
    if (!secretOk) return gerr(400, 1, null, 'OAuthException', 'Error validating client secret.');
    if (!redirectOk) return gerr(400, 100, 36008, 'OAuthException', 'Error validating verification code. Please make sure your redirect_uri is identical to the one you used in the OAuth dialog request');
    if (!codeOk) return gerr(400, 100, 36007, 'OAuthException', 'This authorization code has been used.');
    const old = JSON.parse(acc.old_tokens || '[]');
    if (acc.long_token) old.push(acc.long_token);
    const token = `EAAGfake${randomToken(36)}`;
    const expiresIn = acc.token_expires_in || 0;
    ctx.updateAccount({ login_code_used: 1, long_token: token, short_token: null, old_tokens: JSON.stringify(old.slice(-20)), token_ends_at: expiresIn ? Date.now() + expiresIn * 1000 : null, app_removed: 0 });
    const body = { access_token: token, token_type: 'bearer' };
    if (expiresIn) body.expires_in = expiresIn;
    return ok(body);
  },

  B2(ctx, { q, check, owner }) {
    const fields = fieldsOf(q);
    check(fields.includes('client_business_id'), 'fields include client_business_id');
    const body = { id: loginUserIdOf(owner.row) };
    if (fields.includes('client_business_id')) body.client_business_id = businessIdOf(owner.row);
    if (fields.includes('name')) body.name = `${owner.row.name} (business login)`;
    return ok(body);
  },

  B3(ctx, { q, check, owner }) {
    const fields = fieldsOf(q);
    check(fields.includes('id') && fields.includes('username'), 'fields include id, username');
    return page([owner.row], q, check, (a) => ({ id: a.user_id, username: a.username }), 'me/assigned_instagram_accounts', { max: 100, def: 25 });
  },

  B6(ctx, { sw }) {
    const missing = sw && sw.error === 'scopes_missing' ? 'instagram_manage_comments' : null;
    return ok({ data: PERMISSIONS.map((p) => ({ permission: p, status: p === missing ? 'declined' : 'granted' })) });
  },

  B4(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    const got = (q.get('subscribed_fields') || '').split(',').filter(Boolean);
    check(WEBHOOK_FIELDS.every((f) => got.includes(f)), `subscribed_fields has ${WEBHOOK_FIELDS.join(', ')} (got ${got.join(', ') || 'none'})`);
    const unknown = got.filter((f) => !WEBHOOK_FIELDS.includes(f) && !['message_edit', 'messaging_seen', 'messaging_handover', 'standby', 'mentions', 'story_insights'].includes(f));
    if (!check(unknown.length === 0, `Every field is an Instagram webhook field${unknown.length ? ` (unknown: ${unknown.join(', ')})` : ''}`)) {
      return gerr(400, 100, null, 'OAuthException', `(#100) Param subscribed_fields must be one of {${WEBHOOK_FIELDS.join(', ')}} - got "${unknown[0]}"`);
    }
    ctx.updateAccount({ webhooks_on: 1, app_removed: 0, subscribed_fields: JSON.stringify(got) });
    return ok({ success: true });
  },

  B5(ctx, { check, route, owner }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    ctx.updateAccount({ webhooks_on: 0, subscribed_fields: '[]' });
    return ok({ success: true });
  },

  B14(ctx, { check, route, owner }) {
    const row = accountRowById(ctx, route.id);
    if (!check(!!row && row.user_id === owner.row.user_id, `Path id is the token's Instagram account id ${owner.row.user_id}`)) return notFound(route.id);
    const fields = JSON.parse(row.subscribed_fields || '[]');
    if (!row.webhooks_on || row.app_removed || !fields.length) return ok({ data: [] });
    return ok({ data: [{ id: ctx.env.META_APP_ID, name: 'Magnozy (test app)', subscribed_fields: fields }] });
  },

  B13(ctx, { q, check, route, owner }) {
    const row = accountRowById(ctx, route.id);
    if (!check(!!row, `Instagram account ${route.id} exists in the fake`)) return notFound(route.id);
    if (!check(row.user_id === owner.row.user_id, `The token is for this account (@${owner.row.username})`)) {
      return gerr(400, 10, null, 'OAuthException', 'Application does not have permission for this action');
    }
    const fields = fieldsOf(q);
    check(fields.includes('id') && fields.includes('username'), 'fields include id, username');
    const shown = row.user_id === ctx.account().user_id;
    const all = {
      id: row.user_id,
      username: row.username,
      name: row.name,
      profile_picture_url: `${ctx.env.FAKE_URL}/img/account/${row.username}.svg`,
      followers_count: row.followers_count,
      follows_count: row.follows_count,
      media_count: shown ? ctx.db.prepare('SELECT COUNT(*) AS n FROM posts').get().n : 0,
      biography: row.biography,
      website: row.website,
    };
    const body = { id: all.id };
    for (const f of fields) if (Object.hasOwn(all, f)) body[f] = all[f];
    return ok(body);
  },

  B7(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    check(fieldsOf(q).includes('id'), 'fields include id');
    const rows = ctx.db.prepare('SELECT * FROM posts ORDER BY created_at DESC, id DESC').all();
    return page(rows, q, check, (p) => mediaObject(ctx, p), `${route.id}/media`);
  },

  B8(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    const acc = ctx.account();
    // A story lives 24 hours by the FAKE's clock (clock control can age it).
    const rows = ctx.db.prepare('SELECT * FROM stories WHERE created_at > ? ORDER BY created_at DESC, id DESC').all(clock(ctx) - DAY);
    const base = ctx.env.FAKE_URL;
    return page(
      rows,
      q,
      check,
      (s) => {
        const o = { id: s.id, media_type: s.media_type, media_url: `${base}/img/story/${s.id}.svg`, permalink: `https://www.instagram.com/stories/${acc.username}/${s.id}/`, timestamp: iso(s.created_at) };
        if (s.media_type === 'VIDEO') o.thumbnail_url = `${base}/img/story/${s.id}-thumb.svg`;
        return o;
      },
      `${route.id}/stories`,
    );
  },

  B17(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    const rows = ctx.db.prepare("SELECT * FROM lives WHERE status = 'live' ORDER BY started_at DESC").all();
    check(true, rows.length ? `${rows.length} Live on air` : 'No Live on air, so the list is empty (start one with POST /test/live)', !rows.length);
    const fields = fieldsOf(q);
    return page(rows, q, check, (l) => pickFields(liveObject(ctx, l), fields), `${route.id}/live_media`);
  },

  B9(ctx, { check, route, owner }) {
    const bad = needShown(ctx, owner, check);
    if (bad) return bad;
    const live = !ctx.post(route.id) && liveRow(ctx, route.id);
    if (live) {
      check(true, `Media ${route.id} is a Live (${live.status})`);
      return ok(liveObject(ctx, live));
    }
    const p = ctx.post(route.id);
    if (!check(!!p, `Post ${route.id} exists in the fake`)) return notFound(route.id);
    return ok(mediaObject(ctx, p));
  },

  B18(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check);
    if (bad) return bad;
    const p = ctx.post(route.id) || liveRow(ctx, route.id);
    if (!check(!!p, `Post or Live ${route.id} exists in the fake`)) return notFound(route.id);
    const fields = q.get('fields') || '';
    check(/(^|,)id(,|$)/.test(fields) && fields.includes('text'), 'fields include id, text');
    const withReplies = fields.includes('replies');
    const acc = ctx.account();
    const shape = (c) => {
      const u = c.user_id ? ctx.user(c.user_id) : null;
      const who = u ? { id: u.id, username: u.username } : { id: acc.user_id, username: acc.username };
      const o = { id: c.id, text: c.text, timestamp: iso(c.created_at), username: who.username, from: who };
      if (c.parent_comment_id) o.parent_id = c.parent_comment_id;
      if (fields.includes('hidden')) o.hidden = !!c.hidden;
      return o;
    };
    const rows = ctx.db.prepare('SELECT * FROM comments WHERE post_id = ? AND parent_comment_id IS NULL AND deleted = 0 ORDER BY created_at DESC, id DESC').all(p.id);
    return page(
      rows,
      q,
      check,
      (c) => {
        const o = shape(c);
        if (withReplies) {
          const kids = ctx.db.prepare('SELECT * FROM comments WHERE parent_comment_id = ? AND deleted = 0 ORDER BY created_at, id').all(c.id);
          if (kids.length) o.replies = { data: kids.map(shape) };
        }
        return o;
      },
      `${p.id}/comments`,
    );
  },

  B19(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check);
    if (bad) return bad;
    const c = liveComment(ctx, route.id);
    if (!check(!!c, `Comment ${route.id} exists in the fake (not deleted)`)) return notFound(route.id);
    const fields = fieldsOf(q);
    const acc = ctx.account();
    const u = c.user_id ? ctx.user(c.user_id) : null;
    const all = {
      id: c.id,
      text: c.text,
      timestamp: iso(c.created_at),
      hidden: !!c.hidden,
      username: u ? u.username : acc.username,
      from: u ? { id: u.id, username: u.username } : { id: acc.user_id, username: acc.username },
      media: { id: c.post_id },
    };
    if (c.parent_comment_id) all.parent_id = c.parent_comment_id;
    const body = { id: c.id };
    for (const f of fields) if (Object.hasOwn(all, f)) body[f] = all[f];
    return ok(body);
  },

  B20(ctx, { q, body, check, route, owner }) {
    const bad = needShown(ctx, owner, check);
    if (bad) return bad;
    const c = liveComment(ctx, route.id);
    if (!check(!!c, `Comment ${route.id} exists in the fake (not deleted)`)) return notFound(route.id, 'post');
    const raw = q.get('hide') ?? (body && body.hide);
    const hide = raw === true || raw === 'true';
    if (!check(raw !== undefined && raw !== null, 'hide=true or hide=false is sent')) return gerr(400, 100, null, 'OAuthException', '(#100) The parameter hide is required');
    ctx.db.prepare('UPDATE comments SET hidden = ? WHERE id = ?').run(hide ? 1 : 0, c.id);
    const u = c.user_id ? ctx.user(c.user_id) : null;
    return { ...ok({ success: true }), summary: `${hide ? 'hide' : 'show'} the comment of @${u ? u.username : 'the account'}` };
  },

  B10(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check);
    if (bad) return bad;
    const u = ctx.user(route.id);
    if (!check(!!u, `User ${route.id} exists in the fake`)) return notFound(route.id);
    check((q.get('fields') || '').includes('is_user_follow_business'), 'fields include is_user_follow_business');
    return ok({
      name: u.name,
      username: u.username,
      profile_pic: `${ctx.env.FAKE_URL}/img/user/${u.id}.svg`,
      follower_count: u.follower_count,
      is_user_follow_business: !!u.follows,
      is_business_follow_user: false,
      id: u.id,
    });
  },

  B16(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    check(q.get('platform') === 'instagram', 'platform is instagram');
    const fields = fieldsOf(q);
    const rows = ctx.db.prepare('SELECT user_id, MAX(created_at) AS t FROM messages GROUP BY user_id ORDER BY t DESC').all();
    return page(
      rows,
      q,
      check,
      (r) => {
        const o = { id: Buffer.from(`ig_conv:${owner.row.user_id}:${r.user_id}`).toString('base64url') };
        if (fields.includes('updated_time')) o.updated_time = iso(r.t);
        return o;
      },
      `${route.id}/conversations`,
      { max: 100, def: 25 },
    );
  },

  B15(ctx, { req, q, body, check, route, owner }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    const platform = (body && body.platform) || q.get('platform');
    check(platform === 'instagram', 'platform is instagram');
    if (req.method === 'DELETE') {
      const fields = (body && body.fields) || (q.get('fields') ? JSON.parse(q.get('fields')) : []);
      if (!check(Array.isArray(fields) && fields.includes('ice_breakers'), 'fields is ["ice_breakers"]')) return gerr(400, 100, null, 'OAuthException', '(#100) Invalid fields');
      ctx.updateAccount({ ice_breakers: null });
      return { ...ok({ result: 'success' }), summary: 'remove the starter questions' };
    }
    const list = body && Array.isArray(body.ice_breakers) ? body.ice_breakers : null;
    if (!check(!!list && list.length >= 1, 'Body has ice_breakers')) return gerr(400, 100, null, 'OAuthException', '(#100) Invalid ice_breakers');
    let good = true;
    let total = 0;
    for (const set of list) {
      const ctas = Array.isArray(set.call_to_actions) ? set.call_to_actions : [];
      total += ctas.length;
      ctas.forEach((c, i) => {
        good = check(typeof c.question === 'string' && c.question.length >= 1 && c.question.length <= 80, `Question ${i + 1} is 1–80 characters`) && good;
        good = check(typeof c.payload === 'string' && c.payload.length >= 1 && c.payload.length <= 1000, `Question ${i + 1} has a payload`) && good;
      });
    }
    good = check(total >= 1 && total <= 4 * list.length, `1 to 4 questions per language (got ${total})`) && good;
    if (!good) return gerr(400, 100, null, 'OAuthException', '(#100) Invalid ice_breakers');
    ctx.updateAccount({ ice_breakers: JSON.stringify(list) });
    return { ...ok({ result: 'success' }), summary: `set ${total} starter question${total > 1 ? 's' : ''}` };
  },

  B21(ctx, { body, check, route, owner }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    check(body && body.platform === 'instagram', 'platform is instagram');
    const a = body && body.message && body.message.attachment;
    const type = a && a.type;
    const url = a && a.payload && a.payload.url;
    let good = check(['image', 'audio', 'video', 'file'].includes(type), `attachment type is image, audio, video or file (got ${type})`);
    good = check(typeof url === 'string' && /^https?:\/\//.test(url), 'payload.url is a web address') && good;
    if (!good) return gerr(400, 100, null, 'OAuthException', '(#100) Invalid attachment');
    check(a.payload.is_reusable === true, 'is_reusable is true', !a.payload.is_reusable);
    const id = ids.attachment(ctx.db);
    ctx.db.prepare('INSERT INTO attachments (id, type, url, created_at) VALUES (?, ?, ?, ?)').run(id, type, url, Date.now());
    return { ...ok({ attachment_id: id }), summary: `upload a ${type} for DMs` };
  },

  B11(ctx, { body, check, route, owner, sw }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    const acc = ctx.account();
    if (!check(body && typeof body === 'object', 'Body is JSON')) return gerr(400, 100, null, 'OAuthException', 'Invalid parameter');
    if (body.sender_action !== undefined) return senderAction(ctx, body, check);
    const r = body.recipient || {};
    const hasId = typeof r.id === 'string' && r.id.length > 0;
    const hasComment = typeof r.comment_id === 'string' && r.comment_id.length > 0;
    if (!check(hasId !== hasComment, 'recipient is id or comment_id, not both')) return gerr(400, 100, null, 'OAuthException', 'Invalid parameter: recipient');
    let user;
    let comment;
    if (hasId) {
      user = ctx.user(r.id);
      if (!check(!!user, `User ${r.id} exists`)) return gerr(400, 100, 2534014, 'IGApiException', 'No matching user found');
      const shut = windowShut(ctx, user, check);
      if (shut) return shut;
    } else {
      comment = ctx.comment(r.comment_id);
      if (!check(!!comment && !!comment.user_id, `Comment ${r.comment_id} exists and is from a user`)) return gerr(400, 100, null, 'IGApiException', 'Invalid comment id');
      if (!check(!comment.deleted, `Comment ${r.comment_id} is not deleted`)) return gerr(400, 100, 33, 'GraphMethodException', `Unsupported post request. Object with ID '${comment.id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`);
      user = ctx.user(comment.user_id);
      if (!check(clock(ctx) - comment.created_at < 7 * DAY, 'Comment is under 7 days old')) {
        return gerr(400, 10, 2534022, 'OAuthException', 'This message is sent outside of allowed window.');
      }
      if (!check(!comment.private_reply_sent, 'No private reply sent to this comment yet (only one allowed)')) {
        return gerr(400, 10, 2534023, 'OAuthException', 'A private reply has already been sent to this comment.');
      }
    }
    const shape = classifyMessage(ctx, body.message, check);
    if (!shape.ok) return gerr(400, 100, null, 'IGApiException', `Invalid parameter: ${shape.why}`);
    check(true, `Message shape: ${shape.name}`);
    const mid = ids.mid(ctx.db);
    ctx.db
      .prepare(
        `INSERT INTO messages (id, user_id, sender, kind, text, buttons, quick_replies, comment_id, status, created_at)
         VALUES (?, ?, 'app', ?, ?, ?, ?, ?, 'sent', ?)`,
      )
      .run(mid, user.id, shape.kind, shape.text ?? null, shape.buttons ? JSON.stringify(shape.buttons) : null, shape.quickReplies ? JSON.stringify(shape.quickReplies) : null, comment ? comment.id : null, Date.now());
    if (comment) ctx.db.prepare('UPDATE comments SET private_reply_sent = 1 WHERE id = ?').run(comment.id);
    // Switch ok_no_message_id: the DM is saved and echoed as usual, but the answer leaves out message_id.
    const noMid = !!sw && sw.error === 'ok_no_message_id';
    if (noMid) check(true, `The answer leaves out message_id (the DM was saved as ${mid})`, true);
    return {
      ...ok(noMid ? { recipient_id: user.id } : { recipient_id: user.id, message_id: mid }),
      summary: `DM to @${user.username}${comment ? ' (private reply)' : ''}: ${short(shape.text, 40)}`,
      // Like Instagram: our own DM comes back as an echo, with the same message id magnozy-be got.
      after: () =>
        sendWebhook(ctx, {
          payload: messagingBody(ctx, { message: { mid, text: shape.text, is_echo: true } }, { from: acc.user_id, to: user.id }),
          summary: `echo of our DM to @${user.username}`,
          echo: true,
        }),
      echo: true,
    };
  },

  B12(ctx, { body, check, route, owner }) {
    const bad = needShown(ctx, owner, check);
    if (bad) return bad;
    const acc = ctx.account();
    const c = liveComment(ctx, route.id);
    if (!check(!!c && !!c.user_id, `Comment ${route.id} exists, is not deleted and is from a user`)) return notFound(route.id, 'post');
    const text = body && typeof body.message === 'string' ? body.message : '';
    if (!check(text.trim().length > 0, 'Body is { "message": "…" }, not empty')) return gerr(400, 100, null, 'OAuthException', 'Invalid parameter: message');
    const id = ids.reply(ctx.db);
    ctx.db.prepare('INSERT INTO comments (id, post_id, user_id, parent_comment_id, text, created_at) VALUES (?, ?, NULL, ?, ?, ?)').run(id, c.post_id, c.id, text, Date.now());
    const p = ctx.post(c.post_id);
    const u = ctx.user(c.user_id);
    return {
      ...ok({ id }),
      summary: `public reply to @${u ? u.username : c.user_id}: ${short(text, 40)}`,
      after: () =>
        sendWebhook(ctx, {
          payload: entryBody(ctx, {
            changes: [{ field: 'comments', value: { id, text, parent_id: c.id, from: { id: acc.user_id, username: acc.username }, media: { id: c.post_id, media_product_type: p ? p.product_type : 'FEED' }, timestamp: Math.floor(Date.now() / 1000) } }],
          }),
          summary: 'echo of our public reply',
          echo: true,
        }),
      echo: true,
    };
  },

  /** The one fake ad account of the business (ads come from POST /test/ads). */
  B22(ctx, { q, check, owner }) {
    const fields = fieldsOf(q);
    check(fields.includes('account_id'), 'fields include account_id');
    const id = adAccountIdOf(owner.row);
    return ok({ data: [pickFields({ id: `act_${id}`, account_id: id, name: `${owner.row.name} ads`, account_status: 1 }, fields.length ? [...fields] : [])], paging: { cursors: { before: cursor(0), after: cursor(1) } } });
  },

  B23(ctx, { q, check, route, owner }) {
    const want = `act_${adAccountIdOf(owner.row)}`;
    if (!check(route.id === want, `Path is the fake ad account ${want} (got ${route.id})`)) return notFound(route.id);
    const bad = needShown(ctx, owner, check);
    if (bad) return bad;
    const rows = ctx.db.prepare('SELECT * FROM ads ORDER BY created_at DESC, id DESC').all();
    if (!rows.length) check(true, 'The fake has no ads yet, so the list is empty (make one with POST /test/ads)', true);
    const acc = ctx.account();
    return page(rows, q, check, (ad) => ({
      id: ad.id,
      name: ad.name,
      effective_status: ad.status,
      created_time: iso(ad.created_at),
      creative: { id: `9${ad.id.slice(1)}`, effective_instagram_media_id: ad.post_id, instagram_user_id: acc.user_id, thumbnail_url: `${ctx.env.FAKE_URL}/img/post/${ad.post_id}-thumb.svg` },
    }), `${route.id}/ads`);
  },

  B24(ctx, { check, route, owner }) {
    const bad = needShown(ctx, owner, check);
    if (bad) return bad;
    const ad = ctx.db.prepare('SELECT * FROM ads WHERE id = ?').get(route.id);
    if (!check(!!ad, `Ad ${route.id} exists in the fake (POST /test/ads makes one)`)) return notFound(route.id);
    return ok({ id: ad.id, creative: { id: `9${ad.id.slice(1)}`, effective_instagram_media_id: ad.post_id } });
  },

  /** The caption or comment a user @mentioned the account in: mentioned_media / mentioned_comment. */
  B25(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check, route.id);
    if (bad) return bad;
    const f = q.get('fields') || '';
    const mm = /mentioned_media\.media_id\((\d+)\)/.exec(f);
    const mc = /mentioned_comment\.comment_id\((\d+)\)/.exec(f);
    if (!check(!!(mm || mc), 'fields is mentioned_media.media_id(<id>){…} or mentioned_comment.comment_id(<id>){…}')) {
      return gerr(400, 100, null, 'OAuthException', '(#100) Invalid fields');
    }
    const row = mm
      ? ctx.db.prepare('SELECT * FROM mentions WHERE media_id = ? ORDER BY created_at DESC LIMIT 1').get(mm[1])
      : ctx.db.prepare('SELECT * FROM mentions WHERE comment_id = ?').get(mc[1]);
    const what = mm ? `media ${mm[1]}` : `comment ${mc[1]}`;
    if (!check(!!row, `The account was @mentioned in ${what} (a mention event of the fake)`)) return notFound(mm ? mm[1] : mc[1]);
    const u = ctx.user(row.user_id) || { id: row.user_id, username: 'unknown' };
    if (mm) {
      const caption = row.kind === 'caption' ? row.text : `Photo by @${u.username}`;
      return ok({
        mentioned_media: { caption, username: u.username, timestamp: iso(row.created_at), permalink: `https://www.instagram.com/p/Fake${row.media_id.slice(-6)}/`, media_type: row.media_type || 'IMAGE', owner: { id: u.id }, id: row.media_id },
        id: route.id,
      });
    }
    return ok({ mentioned_comment: { text: row.text, username: u.username, timestamp: iso(row.created_at), from: { id: u.id, username: u.username }, id: row.comment_id }, id: route.id });
  },

  /** GET /{comment}/replies: the replies under a top comment. */
  B26(ctx, { q, check, route, owner }) {
    const bad = needShown(ctx, owner, check);
    if (bad) return bad;
    const c = liveComment(ctx, route.id);
    if (!check(!!c, `Comment ${route.id} exists in the fake (not deleted)`)) return notFound(route.id);
    const acc = ctx.account();
    const fields = fieldsOf(q);
    const rows = ctx.db.prepare('SELECT * FROM comments WHERE parent_comment_id = ? AND deleted = 0 ORDER BY created_at, id').all(c.id);
    return page(rows, q, check, (r) => {
      const u = r.user_id ? ctx.user(r.user_id) : null;
      const who = u ? { id: u.id, username: u.username } : { id: acc.user_id, username: acc.username };
      const all = { id: r.id, text: r.text, timestamp: iso(r.created_at), username: who.username, from: who, parent_id: c.id, hidden: !!r.hidden };
      return pickFields(all, fields);
    }, `${c.id}/replies`);
  },

  /** GET /{client_business_id}?fields=name: the name of the business (magnozy-be reads it at each connect). */
  B27(ctx, { check, route, owner }) {
    if (!check(route.id === businessIdOf(owner.row), `Business ${route.id} is the one this token belongs to`)) return notFound(route.id);
    return ok({ name: owner.row.name, id: route.id });
  },
};

/** The echo timing from lib/delivery.js, or normal when it is not there. */
function echoTimingOf(ctx) {
  try {
    return typeof delivery.echoTiming === 'function' ? delivery.echoTiming(ctx) || {} : {};
  } catch {
    return {};
  }
}

/** Calls that need no token: only the code exchange. */
const NO_TOKEN = new Set(['B1']);

function headerText(h) {
  return Object.entries(h)
    .filter(([, v]) => v != null)
    .map(([k, v]) => `\n${k}: ${v}`)
    .join('');
}

/** Waits until the socket is closed (true) or ms passed (false). */
function waitClose(sock, ms) {
  return new Promise((resolve) => {
    if (!sock || sock.closed) return resolve(true);
    const done = (v) => {
      clearTimeout(timer);
      sock.off('close', onClose);
      resolve(v);
    };
    const onClose = () => done(true);
    const timer = setTimeout(() => done(false), ms);
    sock.on('close', onClose);
  });
}

/**
 * Switches "cut" and "hang": no answer at all. cut destroys the socket now (the caller sees a reset or
 * "socket hang up"; the fake cannot make a refused connection, the socket is open already). hang holds
 * the call until the caller closes it, or HANG_MAX_MS, then destroys it. Waits for the close, so
 * server.js sees res.destroyed and writes nothing.
 */
async function dropCall(req, def, checks) {
  const sock = req.socket;
  const t0 = Date.now();
  if (def.net === 'hang') {
    if (await waitClose(sock, HANG_MAX_MS)) {
      checks.push({ ok: true, warn: true, text: `Error switch “${def.label}”: never answered; the caller closed the connection after ${((Date.now() - t0) / 1000).toFixed(1)} s` });
      return;
    }
    checks.push({ ok: true, warn: true, text: `Error switch “${def.label}”: never answered; cut the connection after ${HANG_MAX_MS / 1000} s` });
  } else {
    checks.push({ ok: true, warn: true, text: `Error switch “${def.label}”: cut the connection with no answer (the caller sees a reset, not a refused connection)` });
  }
  sock?.destroy();
  await waitClose(sock, 2000);
}

/** How long a switch waits first: its own delay_ms, else its kind's delay (slow 11 s, wait 5 s), else 0. */
function switchWait(sw, def) {
  if (!sw || !def) return 0;
  if (sw.delay_ms != null && sw.delay_ms !== '') return Math.max(0, Number(sw.delay_ms) || 0);
  return def.delay || 0;
}

/** Handles one call from magnozy-be. Returns { status, headers, payload }. */
export async function handleGraph(ctx, req, url, rawBody) {
  const started = Date.now();
  const q = url.searchParams;
  const host = req.headers['x-original-host'] || '(called the fake directly)';
  const route = routeOf(req.method, url.pathname, q, ctx);
  const checks = [];
  const check = (cond, text, warn) => {
    checks.push(warn ? { ok: true, warn: true, text } : { ok: !!cond, text });
    return !!cond;
  };

  let body = null;
  const contentType = req.headers['content-type'] || '';
  if (rawBody) {
    if (contentType.includes('application/json')) {
      try {
        body = JSON.parse(rawBody);
      } catch {
        body = undefined;
      }
    } else if (contentType.includes('application/x-www-form-urlencoded')) {
      body = Object.fromEntries(new URLSearchParams(rawBody));
    }
  }
  if (route.code) check(host === HOST, `Host is ${HOST} (got ${host})`);
  if (['B11', 'B12', 'B15', 'B21'].includes(route.code) && rawBody) check(contentType.includes('application/json'), 'Content-Type is application/json');

  const tripId = ctx.tripForIncoming(`magnozy-be called on its own (${route.code || 'unknown'})`);
  // The fake user this call is about (also shown in the call log): B10 the user, B12/B19/B20 the comment's
  // author, B11 the DM's recipient (recipient.id, or the author of recipient.comment_id). Null otherwise.
  // A switch made for one user (switches.user_id) only fires on calls whose info.userId is that user.
  let userId = null;
  if (route.code === 'B10') userId = route.id;
  else if (['B12', 'B19', 'B20'].includes(route.code)) userId = (ctx.comment(route.id) || {}).user_id || null;
  else if (route.code === 'B11' && body && body.recipient) userId = body.recipient.id || (ctx.comment(body.recipient.comment_id) || {}).user_id || null;
  const isB11 = route.code === 'B11' && !!body && typeof body === 'object';
  const info = {
    hasQuickReplies: !!(body && body.message && Array.isArray(body.message.quick_replies)),
    senderAction: isB11 && body.sender_action !== undefined, // B11 typing / seen / react, not a DM
    privateReply: isB11 && !!body.recipient && body.recipient.comment_id != null,
    userId: userId == null ? null : String(userId),
  };
  const sw = route.code ? ctx.takeSwitch(route.code, info) : null;
  const def = sw ? ERRORS[sw.error] : null;

  // What magnozy-be sent, as the call log shows it.
  const shownUrl = `${req.method} https://${host === '(called the fake directly)' ? HOST : host}${url.pathname}${url.search}`;
  const reqHeaders = headerText({
    Authorization: req.headers.authorization ? `Bearer ${short(req.headers.authorization.slice(7), 20)}` : undefined,
    'Content-Type': req.headers['content-type'],
    'X-Request-Id': req.headers['x-request-id'],
  });
  let shownBody = rawBody || '';
  if (body && contentType.includes('application/json')) shownBody = JSON.stringify(body, null, 2);
  const request = `${shownUrl}${reqHeaders}${shownBody ? `\n\n${shownBody}` : ''}`;

  let out;
  const waitMs = switchWait(sw, def);
  if (waitMs > 0) {
    checks.push({ ok: true, warn: true, text: `Error switch “${def.label}”: waited ${waitMs / 1000} s ${def.net ? 'first' : 'before answering'}` });
    await sleep(waitMs);
  }
  if (route.code) checkVersion(route, check);
  if (def && def.net) {
    // No answer at all: logged with status null.
    await dropCall(req, def, checks);
    ctx.logCall({
      tripId,
      userId,
      direction: 'from_app',
      code: route.code || '??',
      method: req.method,
      path: url.pathname,
      summary: `${route.code ? SUMMARY[route.code] : 'unknown call'} (no answer: ${def.net === 'hang' ? 'hung' : 'cut'})`,
      request,
      status: null,
      response: def.net === 'hang' ? '(no answer: the fake held the call until the connection closed)' : '(no answer: the fake cut the connection)',
      checks,
      ms: Date.now() - started,
    });
    // server.js writes nothing on a destroyed socket; this is only a fallback.
    return { status: 502, headers: {}, payload: '', dropped: true };
  }
  if (def && def.answer) {
    checks.push({ ok: true, warn: true, text: `Error switch “${def.label}” answered instead of a success` });
    out = def.answer(sw, info);
  } else if (route.code && handlers[route.code]) {
    let owner = null;
    if (!NO_TOKEN.has(route.code)) {
      const a = checkAuth(ctx, req, q, check);
      if (a.error) out = a.error;
      owner = a.owner;
    }
    if (!out) {
      if (def && def.modifies) checks.push({ ok: true, warn: true, text: `Error switch “${def.label}” changed the answer` });
      out = handlers[route.code](ctx, { req, url, q, body, rawBody, check, route, sw, owner });
    }
  } else {
    check(false, `Known Meta call (${req.method} ${url.pathname})`);
    out = gerr(400, 100, 33, 'GraphMethodException', `Unsupported ${req.method.toLowerCase()} request.`);
  }
  // Like Meta: every answer says how much of the app's hourly limit is used (low here, or what
  // the usage control in lib/fake.js says: ctx.usageHeaders replaces the fixed header).
  out.headers = { ...(out.headers || {}), 'x-app-usage': JSON.stringify({ call_count: 1, total_cputime: 1, total_time: 1 }) };
  if (typeof ctx.usageHeaders === 'function') {
    try {
      Object.assign(out.headers, ctx.usageHeaders(route.code));
    } catch {}
  }
  // A custom switch's own headers win over everything above.
  if (out.forceHeaders) mergeHeaders(out.headers, out.forceHeaders);
  const respBody = (() => {
    try {
      return JSON.stringify(JSON.parse(out.payload), null, 2);
    } catch {
      return out.payload;
    }
  })();
  ctx.logCall({
    tripId,
    userId,
    direction: 'from_app',
    code: route.code || '??',
    method: req.method,
    path: url.pathname,
    summary: out.summary || (route.code ? SUMMARY[route.code] : 'unknown call'),
    request,
    status: out.status,
    response: `HTTP ${out.status}${headerText(out.headers || {})}\n\n${respBody}`,
    checks,
    ms: Date.now() - started,
  });
  if (out.after && out.status === 200) {
    // Echo timing (lib/delivery.js): "early" starts our own echo BEFORE the answer goes back to magnozy-be
    // (not awaited, so a slow webhook never holds the answer). late / missing are handled inside sendWebhook.
    if (out.echo && echoTimingOf(ctx).before) out.after().catch(() => {});
    else setTimeout(() => out.after().catch(() => {}), 300);
  }
  return out;
}
