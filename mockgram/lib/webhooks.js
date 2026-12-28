// Part A of the spec: what the fake sends to magnozy-be (A1 setup check, A2 events, A3 remove app, A4 delete data).
// Edge tests (lib/routes/raw.js): postWebhook takes a signature mode, content type, extra headers and an expected
// status; sendVerify takes a token / mode / challenge variant. Called without them, both work exactly as before.
import { createHmac, randomBytes, randomInt } from 'node:crypto';
import { META_PATH_BASE } from './env.js';
import { deliver, deliveryFor, withTime } from './delivery.js';

// magnozy-be's Meta routes: the webhook, deauthorize and data deletion.
const PATH_BASE = META_PATH_BASE;
const WEBHOOK_PATH = `${PATH_BASE}/webhooks/instagram`;

export function signBody(raw, secret) {
  return `sha256=${createHmac('sha256', secret).update(raw, 'utf8').digest('hex')}`;
}

function httpText(method, url, headers, body) {
  let s = `${method} ${url}`;
  for (const [k, v] of Object.entries(headers || {})) s += `\n${k}: ${v}`;
  if (body != null && body !== '') s += `\n\n${body}`;
  return s;
}

function pretty(raw) {
  try {
    return JSON.stringify(JSON.parse(raw), null, 2);
  } catch {
    return raw;
  }
}

/** The body as the call log shows it. logMax: a big body is cut there (the log keeps only the start). */
function shownBody(body, logMax) {
  const text = Buffer.isBuffer(body) ? body.toString('utf8') : String(body ?? '');
  if (!logMax || text.length <= logMax) return pretty(text);
  return `${text.slice(0, logMax)}\n… (${Buffer.byteLength(text)} bytes in all; the log keeps the first ${logMax} characters)`;
}

/** Adds extra headers; a name given again in another case (content-type) replaces the old one. */
function mergeHeaders(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra || {})) {
    for (const old of Object.keys(out)) if (old.toLowerCase() === k.toLowerCase()) delete out[old];
    if (v != null) out[k] = String(v);
  }
  return out;
}

/** What a signature mode means, for the call log. */
function signatureText(sig) {
  if (sig === 'bad') return 'Signed with a wrong signature on purpose (sha256=000…)';
  if (sig === 'none') return 'No X-Hub-Signature-256 header, on purpose';
  return `X-Hub-Signature-256 set by the test to "${sig.length > 80 ? `${sig.slice(0, 80)}…` : sig}"`;
}

async function send(url, init) {
  const started = Date.now();
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(20_000) }); // Meta waits about 20 s for a webhook answer
    const text = await res.text();
    const headers = {};
    const ct = res.headers.get('content-type');
    if (ct) headers['Content-Type'] = ct;
    return { status: res.status, text, headers, ms: Date.now() - started };
  } catch (error) {
    return { status: 0, text: `magnozy-be did not answer: ${error.cause?.code || error.message}`, headers: {}, ms: Date.now() - started };
  }
}

function responseText(r) {
  if (!r.status) return r.text;
  let s = `HTTP ${r.status}`;
  for (const [k, v] of Object.entries(r.headers || {})) s += `\n${k}: ${v}`;
  if (r.text) s += `\n\n${pretty(r.text)}`;
  return s;
}

/** The fake's clock (ctx.now) when there is one. */
const nowMs = (ctx) => (typeof ctx.now === 'function' ? ctx.now() : Date.now());

/** The webhook envelope: one entry for our account. */
export function entryBody(ctx, item) {
  const acc = ctx.account();
  return { object: 'instagram', entry: [{ id: acc.user_id, time: Math.floor(nowMs(ctx) / 1000), ...item }] };
}

/** One messaging item (DM, story reply, tap, echo, read, reaction, edit, delete). */
export function messagingBody(ctx, item, { from, to }) {
  const acc = ctx.account();
  return entryBody(ctx, {
    messaging: [{ sender: { id: from }, recipient: { id: to ?? acc.user_id }, timestamp: nowMs(ctx), ...item }],
  });
}

/** Which test user a webhook is about: the person who acted, or the person an echo was sent to. */
export function webhookUser(ctx, body) {
  try {
    const p = typeof body === 'string' ? JSON.parse(body) : body;
    const e = p.entry && p.entry[0];
    const acc = ctx.account();
    const ch = e && e.changes && e.changes[0] && e.changes[0].value;
    if (ch) {
      const from = (ch.from && ch.from.id) || (ch.sender && ch.sender.id);
      if (from && from !== acc.user_id) return from;
      if (ch.parent_id) return (ctx.comment(ch.parent_id) || {}).user_id || null;
      return null;
    }
    const m = e && ((e.messaging && e.messaging[0]) || (e.standby && e.standby[0])); // standby: Meta's second channel
    if (m) return m.sender && m.sender.id !== acc.user_id ? m.sender.id : (m.recipient && m.recipient.id) || null;
  } catch {}
  return null;
}

/** Logs a webhook the fake did NOT send (webhooks off, app removed, echo dropped on purpose). Returns the call id. */
export function logNotSent(ctx, { body, summary, tripId, userId, why, plain = false }) {
  return ctx.logCall({
    tripId,
    direction: 'to_app',
    code: 'A2',
    userId,
    method: 'POST',
    path: WEBHOOK_PATH,
    summary: plain ? summary : `${summary} (not sent: ${why})`,
    request: httpText('POST', ctx.env.WEBHOOK_URL, { 'Content-Type': 'application/json' }, pretty(body)),
    status: null,
    response: null,
    checks: [{ ok: plain, text: plain ? `Not sent: ${why}.` : `Not sent: ${why}. Real Instagram sends nothing in this state.` }],
  });
}

/**
 * One POST of a webhook body to magnozy-be, logged as an A2 call. headers: reuse the exact headers of an
 * earlier POST (repeats and retries send the same bytes and signature). bad: wrong signature on purpose.
 * alsoLog: more worlds (ctx) that log the same call (one POST for many accounts).
 * Edge-test options (all optional; leave them out for today's behaviour):
 *   signature:    'good' (default) | 'bad' (sha256=000…) | 'none' (no header) | any other text (sent as the header value)
 *   contentType:  default 'application/json'; null or '' sends no Content-Type
 *   extraHeaders: more headers, added last (a name given again replaces the old one)
 *   expectStatus: the status the checks expect (else 200, or 400 for a signature that is not good)
 *   notes:        extra lines for the call log (shown as passed checks)
 *   logMax:       the call log keeps only the first logMax characters of a big body
 */
export async function postWebhook(ctx, { body, summary, tripId, userId, headers, bad = false, alsoLog = [], retryNo, signature, contentType = 'application/json', extraHeaders, expectStatus, notes = [], logMax }) {
  const url = ctx.env.WEBHOOK_URL;
  const sig = bad ? 'bad' : signature == null || signature === '' || signature === 'good' ? 'good' : String(signature);
  let h = headers;
  if (!h) {
    h = {};
    if (contentType != null && contentType !== '') h['Content-Type'] = String(contentType);
    if (sig === 'good') h['X-Hub-Signature-256'] = signBody(body, ctx.env.META_APP_SECRET);
    else if (sig === 'bad') h['X-Hub-Signature-256'] = `sha256=${'0'.repeat(64)}`;
    else if (sig !== 'none') h['X-Hub-Signature-256'] = sig;
    if (extraHeaders) h = mergeHeaders(h, extraHeaders);
  }
  // No Content-Type at all: send bytes, so fetch adds none of its own (it adds text/plain for a string).
  const typed = Object.keys(h).some((k) => k.toLowerCase() === 'content-type');
  const r = await send(url, { method: 'POST', headers: h, body: typed || typeof body !== 'string' ? body : Buffer.from(body, 'utf8') });
  const checks = [];
  if (retryNo) checks.push({ ok: true, text: `Meta retry #${retryNo}: the same bytes and signature as the first try` });
  for (const n of notes || []) if (n) checks.push({ ok: true, text: String(n) });
  if (expectStatus != null) {
    if (sig !== 'good') checks.push({ ok: true, text: bad ? 'Error switch: signed with a wrong signature on purpose' : signatureText(sig) });
    checks.push({ ok: r.status === expectStatus, text: `magnozy-be answered ${expectStatus}, as the test expects (got ${r.status || 'no answer'})` });
    if (expectStatus === 200 && r.status === 200) checks.push({ ok: r.text.trim() === 'OK', text: 'Answer body is OK (text/plain)' });
  } else if (sig !== 'good') {
    checks.push({ ok: true, text: bad ? 'Error switch: signed with a wrong signature on purpose' : signatureText(sig) });
    checks.push({ ok: r.status === 400 && r.text.includes('invalid_webhook_signature'), text: `magnozy-be refused it: 400 invalid_webhook_signature (got ${r.status || 'no answer'})` });
  } else {
    checks.push({ ok: r.status === 200, text: `magnozy-be answered 200 (got ${r.status || 'no answer'})` });
    if (r.status === 200) checks.push({ ok: r.text.trim() === 'OK', text: 'Answer body is OK (text/plain)' });
  }
  const call = {
    direction: 'to_app',
    code: 'A2',
    userId,
    method: 'POST',
    path: WEBHOOK_PATH,
    summary,
    request: httpText('POST', url, h, logMax ? shownBody(body, logMax) : pretty(body)),
    status: r.status || null,
    response: responseText(r),
    checks,
    ms: r.ms,
  };
  const callId = ctx.logCall({ ...call, tripId });
  for (const other of alsoLog) other.logCall({ ...call, userId: null });
  return { status: r.status, text: r.text, callId, ms: r.ms, headers: h, ok: checks.every((c) => c.ok) };
}

/**
 * A2: sends one webhook delivery to magnozy-be, signed with the app secret, exactly like Instagram.
 * Real Instagram sends nothing while webhooks are off or the app is removed, so the fake does the same.
 * opts: { payload | raw, summary, expect, tripId, echo, delivery, at_ms }.
 * delivery: per-call override of ctx.delivery (see lib/delivery.js). at_ms: event time override (old events).
 * Returns { sent, status, text, callId, expect } (or { sent:false, callId, why }) like before.
 */
export async function sendWebhook(ctx, { payload, raw, summary, expect = 'stored', tripId, echo = false, delivery, at_ms }) {
  const acc = ctx.account();
  const d = deliveryFor(ctx, delivery);
  let atMs = at_ms ?? d.at_ms;
  // A one-time event time set by a route (/test/old-webhook) for the next non-echo webhook.
  if (!echo && ctx.delivery && ctx.delivery.at_ms_once != null) {
    atMs = atMs ?? ctx.delivery.at_ms_once;
    const { at_ms_once, ...rest } = ctx.delivery;
    ctx.delivery = rest;
  }
  if (atMs != null && Number.isFinite(Number(atMs)) && !echo) {
    payload = withTime(raw != null ? JSON.parse(raw) : payload, Number(atMs));
    raw = undefined;
  }
  const body = raw ?? JSON.stringify(payload);
  const userId = webhookUser(ctx, body);
  if (!acc.webhooks_on || acc.app_removed) {
    const why = acc.app_removed ? 'the app was removed' : 'webhooks are off (connect first)';
    const id = logNotSent(ctx, { body, summary, tripId, userId, why });
    return { sent: false, callId: id, why };
  }
  return deliver(ctx, { body, summary, tripId: tripId ?? ctx.tripId, userId, expect, echo }, d);
}

/**
 * A1: the webhook setup check. opts (all optional; none = exactly as before):
 *   verify_token: 'right' (default) | 'wrong' (a random wrong one) | any text | null (left out)
 *   mode:         default 'subscribe'; null leaves it out
 *   challenge:    default a random number; null leaves it out
 *   expect_status: the status the checks expect. Without it: the right token + subscribe + a challenge expects
 *                 200 and the same challenge back; anything else expects a refusal (403 like Meta's sample code,
 *                 or 400: magnozy-be's docs answer 400 invalid_webhook_verify_token).
 */
export async function sendVerify(ctx, opts = {}) {
  const plain = !opts || Object.keys(opts).length === 0;
  const o = opts || {};
  const right = ctx.env.META_WEBHOOK_VERIFY_TOKEN;
  const tokenIn = o.verify_token === undefined ? 'right' : o.verify_token;
  const token = tokenIn === 'right' ? right : tokenIn === 'wrong' ? `wrong-${randomBytes(12).toString('hex')}` : tokenIn == null ? null : String(tokenIn);
  const mode = o.mode === undefined ? 'subscribe' : o.mode == null ? null : String(o.mode);
  const challenge = o.challenge === undefined ? String(randomInt(1_000_000_000, 2_000_000_000)) : o.challenge == null ? null : String(o.challenge);
  const q = new URLSearchParams();
  if (mode != null) q.set('hub.mode', mode);
  if (token != null) q.set('hub.verify_token', token);
  if (challenge != null) q.set('hub.challenge', challenge);
  const url = `${ctx.env.WEBHOOK_URL}?${q}`;
  const r = await send(url, { method: 'GET' });
  // magnozy-be's rule: hub.challenge is 1–256 characters with no spaces (instagram-webhook.dto.ts), else 400.
  const goodChallenge = challenge != null && /^\S{1,256}$/.test(challenge);
  const shouldPass = token === right && mode === 'subscribe' && goodChallenge;
  const expect = o.expect_status != null && o.expect_status !== '' ? Number(o.expect_status) : null;
  const variant = [];
  if (token !== right) variant.push(token == null ? 'no token' : tokenIn === 'wrong' ? 'wrong token' : 'other token');
  if (mode !== 'subscribe') variant.push(mode == null ? 'no mode' : `mode ${mode}`);
  if (challenge == null) variant.push('no challenge');
  else if (!goodChallenge) variant.push('bad challenge (empty, spaces or over 256 characters)');
  else if (o.challenge !== undefined) variant.push('own challenge');
  const checks = [];
  if (variant.length) checks.push({ ok: true, text: `Setup check variant: ${variant.join(', ')}` });
  if (expect != null) {
    checks.push({ ok: r.status === expect, text: `magnozy-be answered ${expect}, as the test expects (got ${r.status || 'no answer'})` });
    if (challenge != null) {
      if (expect === 200) checks.push({ ok: r.text === challenge, text: `Answer is the same challenge (${challenge})` });
      else checks.push({ ok: r.text !== challenge, text: 'Answer is not the challenge' });
    }
  } else if (shouldPass) {
    checks.push({ ok: r.status === 200, text: `magnozy-be answered 200 (got ${r.status || 'no answer'})` });
    checks.push({ ok: r.text === challenge, text: `Answer is the same challenge (${challenge})` });
  } else {
    checks.push({ ok: r.status === 403 || r.status === 400, text: `magnozy-be refused it: 403 (Meta's sample code) or 400 (magnozy-be's docs: invalid_webhook_verify_token) (got ${r.status || 'no answer'})` });
    if (challenge != null) checks.push({ ok: r.text !== challenge, text: 'Answer is not the challenge' });
  }
  const callId = ctx.logCall({
    direction: 'to_app',
    code: 'A1',
    method: 'GET',
    path: WEBHOOK_PATH,
    summary: variant.length ? `webhook setup check (${variant.join(', ')})` : 'webhook setup check',
    request: httpText('GET', url, {}, null),
    status: r.status || null,
    response: responseText(r),
    checks,
    ms: r.ms,
  });
  const ok = checks.every((c) => c.ok);
  if (plain) return { status: r.status, ok, callId };
  return { status: r.status, ok, callId, challenge, expect_status: expect ?? (shouldPass ? 200 : 'a refusal (400 or 403)'), answer: String(r.text || '').slice(0, 500) };
}

/**
 * A3 / A4: a signed_request form post, signed like Meta does. user_id is the Instagram account id
 * (magnozy-be also takes the business id there).
 */
export async function sendOwnerCallback(ctx, kind, { repeat = false } = {}) {
  const acc = ctx.account();
  ctx.lastOwner = ctx.lastOwner || {};
  let payloadJson = { algorithm: 'HMAC-SHA256', issued_at: Math.floor(nowMs(ctx) / 1000), user_id: acc.user_id };
  if (repeat && ctx.lastOwner[kind]) payloadJson = ctx.lastOwner[kind];
  ctx.lastOwner[kind] = payloadJson;
  const payload = Buffer.from(JSON.stringify(payloadJson)).toString('base64url');
  const sig = createHmac('sha256', ctx.env.META_APP_SECRET).update(payload).digest('base64url');
  const form = new URLSearchParams({ signed_request: `${sig}.${payload}` }).toString();
  const path = `${PATH_BASE}/${kind === 'remove' ? 'deauthorize' : 'data-deletion'}`;
  const url = `${ctx.env.MAGNOZY_API_URL}${path}`;
  const headers = { 'Content-Type': 'application/x-www-form-urlencoded' };
  const r = await send(url, { method: 'POST', headers, body: form });
  const checks = [{ ok: r.status === 200, text: `magnozy-be answered 200 (got ${r.status || 'no answer'})` }];
  let parsed = null;
  try {
    parsed = JSON.parse(r.text);
  } catch {}
  if (kind === 'remove') {
    checks.push({ ok: !!parsed && parsed.data === null, text: 'Answer is { data: null, meta }' });
  } else {
    checks.push({ ok: !!parsed && /^[0-9a-z]{21}$/.test(parsed.confirmation_code || ''), text: 'confirmation_code is 21 characters (0-9, a-z)' });
    checks.push({ ok: !!parsed && typeof parsed.url === 'string' && parsed.url.includes(parsed.confirmation_code || '#'), text: 'url carries the same code' });
  }
  const shown = `${form}\n\n# signed_request = <signature>.<payload>\n# payload (base64url) is:\n${JSON.stringify(payloadJson, null, 2)}`;
  const callId = ctx.logCall({
    direction: 'to_app',
    code: kind === 'remove' ? 'A3' : 'A4',
    method: 'POST',
    path,
    summary: kind === 'remove' ? 'owner removed the app' : 'owner asked to delete data',
    request: httpText('POST', url, headers, shown),
    status: r.status || null,
    response: responseText(r),
    checks,
    ms: r.ms,
  });
  return { status: r.status, body: parsed, ok: checks.every((c) => c.ok), callId };
}
