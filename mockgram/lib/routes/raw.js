// Route plug-in "raw": webhooks the fake would never send on its own, for edge tests of magnozy-be's webhook door.
// api = { req, res, url, m, p, body, raw, w, ctx, bulk, db, env, send, worlds }
// Return a plain object to answer 200 JSON. Throw ActionError(msg, status) for a bad request.
//
//   POST /test/raw-webhook   { body: object | string, signature: 'good' | 'bad' | 'none' | '<header value>',
//                              content_type (default application/json; null = no Content-Type), pad_to_bytes (max 20 MB),
//                              headers: { ... }, expect_status, force, summary }
//                            ONE POST to magnozy-be's webhook URL, logged as an A2 call. No retry, no error switch,
//                            no delivery options; lastWebhookRaw is not changed.
//   POST /test/verify-check  { verify_token: 'right' | 'wrong' | '<text>' | null, mode (default 'subscribe'; null = left out),
//                              challenge (default random; null = left out), expect_status }
//                            Meta's webhook setup check (GET with hub.*), logged as an A1 call.
import { validateHeaderName, validateHeaderValue } from 'node:http';
import { ActionError } from '../actions.js';
import { logNotSent, postWebhook, sendVerify, signBody, webhookUser } from '../webhooks.js';

const MB = 1024 * 1024;
const MAX_PAD = 20 * MB;
// magnozy-be takes webhook bodies up to 5 MB (its WEBHOOK_INGRESS_BODY_LIMIT_BYTES = 5 * 1024 * 1024); more is a 413.
const MAGNOZY_BODY_LIMIT = 5 * MB;
const LOG_MAX = 200_000; // the call log keeps the first 200 000 characters of a big body
const NO_HEADERS = new Set(['content-length', 'transfer-encoding', 'connection', 'keep-alive', 'expect', 'upgrade', 'host']);

const need = (cond, message) => {
  if (!cond) throw new ActionError(message);
};
const noBreak = (v) => !/[\r\n]/.test(String(v));

/** Grows the body to "want" bytes: a "_padding" field in a JSON object, else spaces at the end (JSON stays JSON). */
function pad(body, text, want) {
  const have = Buffer.byteLength(text);
  if (have >= want) return { text, note: `pad_to_bytes ${want}: the body is already ${have} bytes (not padded)` };
  if (body && typeof body === 'object' && !Array.isArray(body)) {
    let key = '_padding';
    while (Object.hasOwn(body, key)) key = `_${key}`;
    const empty = Buffer.byteLength(JSON.stringify({ ...body, [key]: '' }));
    if (empty <= want) return { text: JSON.stringify({ ...body, [key]: 'x'.repeat(want - empty) }), note: `Padded to ${want} bytes with a "${key}" field` };
  }
  return { text: text + ' '.repeat(want - have), note: `Padded to ${want} bytes with spaces at the end` };
}

/** The status magnozy-be should answer, in the order its door checks (signature header, type, size, signature). */
function guessStatus({ text, bytes, signature, contentType, headers, secret }) {
  const lower = Object.fromEntries(Object.entries(headers || {}).map(([k, v]) => [k.toLowerCase(), v]));
  const type = Object.hasOwn(lower, 'content-type') ? lower['content-type'] : contentType;
  let sig = signature === 'none' ? null : signature === 'good' ? signBody(text, secret) : signature === 'bad' ? 'bad' : signature;
  if (Object.hasOwn(lower, 'x-hub-signature-256')) sig = lower['x-hub-signature-256'];
  if (sig == null || sig === '') return { status: 400, why: 'no signature header: 400 invalid_webhook_signature, before the body is read' };
  if (!/^application\/json\b/i.test(String(type || ''))) return { status: 415, why: `Content-Type ${type || '(none)'} is not application/json: magnozy-be's docs say 415` };
  if (bytes > MAGNOZY_BODY_LIMIT) return { status: 413, why: `${bytes} bytes is over magnozy-be's 5 MB limit (${MAGNOZY_BODY_LIMIT} bytes): 413` };
  if (sig !== signBody(text, secret)) return { status: 400, why: 'the signature is not the body\'s HMAC: 400 invalid_webhook_signature' };
  return { status: 200, why: 'signed right, JSON type, size within 5 MB: 200 OK' };
}

/** POST /test/raw-webhook */
async function rawWebhook(ctx, b) {
  const body = b.body === undefined ? { object: 'instagram', entry: [] } : b.body;
  need(typeof body === 'string' || (body && typeof body === 'object'), 'body is a JSON object (or array) or a string.');
  let text = typeof body === 'string' ? body : JSON.stringify(body);
  const notes = [];
  if (b.pad_to_bytes != null && b.pad_to_bytes !== '') {
    const want = Math.floor(Number(b.pad_to_bytes));
    need(Number.isFinite(want) && want > 0, 'pad_to_bytes is a number of bytes, e.g. 5452596 (5.2 MB).');
    need(want <= MAX_PAD, `pad_to_bytes is at most ${MAX_PAD} (20 MB).`);
    const padded = pad(body, text, want);
    text = padded.text;
    notes.push(padded.note);
  }
  const signature = b.signature == null || b.signature === '' ? 'good' : String(b.signature);
  need(noBreak(signature), 'signature cannot hold a line break.');
  const contentType = b.content_type === undefined ? 'application/json' : b.content_type === null || b.content_type === '' ? null : String(b.content_type);
  need(contentType == null || noBreak(contentType), 'content_type cannot hold a line break.');
  const headers = b.headers == null ? null : b.headers;
  need(headers == null || (typeof headers === 'object' && !Array.isArray(headers)), 'headers is an object: { "X-Name": "value" }.');
  for (const [k, v] of Object.entries(headers || {})) {
    need(/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(k) && noBreak(v), `Bad header: ${k}.`);
    // These make Node's fetch fail before anything is sent (it sets them itself), so the test would see a fake-side error.
    need(!NO_HEADERS.has(k.toLowerCase()), `headers cannot set ${k}: Node sets it, and fetch refuses it.`);
    try {
      validateHeaderName(k);
      validateHeaderValue(k, String(v));
    } catch {
      need(false, `headers: ${k} is not a valid header.`);
    }
  }
  const bytes = Buffer.byteLength(text);
  const guess = guessStatus({ text, bytes, signature, contentType, headers, secret: ctx.env.META_APP_SECRET });
  const given = b.expect_status != null && b.expect_status !== '';
  const expectStatus = given ? Number(b.expect_status) : guess.status;
  need(Number.isInteger(expectStatus) && expectStatus >= 100 && expectStatus <= 599, 'expect_status is an HTTP status, like 200 or 413.');
  const label = [`signature ${signature.length > 24 ? `${signature.slice(0, 24)}…` : signature}`, `${bytes} bytes`];
  if (contentType !== 'application/json') label.push(`Content-Type ${contentType ?? '(none)'}`);
  if (headers && Object.keys(headers).length) label.push(`+${Object.keys(headers).length} header(s)`);
  const summary = String(b.summary || `raw webhook (${label.join(', ')})`);
  const tripId = ctx.startTrip(summary);
  const userId = bytes <= MAGNOZY_BODY_LIMIT ? webhookUser(ctx, text) : null;
  const acc = ctx.account();
  const off = !acc.webhooks_on || acc.app_removed;
  const why = acc.app_removed ? 'the app was removed' : 'webhooks are off (connect first)';
  if (off && !b.force) {
    const shown = text.length > LOG_MAX ? `${text.slice(0, LOG_MAX)}\n… (${bytes} bytes in all)` : text;
    const callId = logNotSent(ctx, { body: shown, summary, tripId, userId, why });
    return { trip_id: tripId, sent: false, status: null, call_id: callId, why: `${why}; send force: true to send anyway`, bytes };
  }
  if (off) notes.push(`force: sent although real Instagram sends nothing now (${why})`);
  notes.push(`Body: ${bytes} bytes, Content-Type ${contentType ?? '(none)'}`);
  if (!given) notes.push(`Expected ${guess.status}: ${guess.why}`);
  const r = await postWebhook(ctx, { body: text, summary, tripId, userId, signature, contentType, extraHeaders: headers, expectStatus, notes, logMax: LOG_MAX });
  return {
    trip_id: tripId,
    sent: true,
    status: r.status || null,
    ok: r.ok,
    call_id: r.callId,
    expect_status: expectStatus,
    expect_why: given ? 'given by the test' : guess.why,
    bytes,
    signature,
    content_type: contentType,
    headers_sent: Object.fromEntries(Object.entries(r.headers).map(([k, v]) => [k, /signature/i.test(k) && String(v).length > 40 ? `${String(v).slice(0, 20)}…` : v])),
    answer: String(r.text || '').slice(0, 2000),
  };
}

/** POST /test/verify-check */
async function verifyCheck(ctx, b) {
  const opts = { verify_token: b.verify_token === undefined ? 'right' : b.verify_token };
  if (Object.hasOwn(b, 'mode')) opts.mode = b.mode;
  if (Object.hasOwn(b, 'challenge')) opts.challenge = b.challenge;
  for (const k of ['verify_token', 'mode', 'challenge']) {
    const v = opts[k];
    need(v === undefined || v === null || typeof v === 'string' || typeof v === 'number', `${k} is text (or null to leave it out).`);
  }
  if (b.expect_status != null && b.expect_status !== '') {
    opts.expect_status = Number(b.expect_status);
    need(Number.isInteger(opts.expect_status) && opts.expect_status >= 100 && opts.expect_status <= 599, 'expect_status is an HTTP status, like 200 or 400.');
  }
  const tripId = ctx.startTrip('webhook setup check (variant)');
  return { trip_id: tripId, ...(await sendVerify(ctx, opts)) };
}

export default async function routes(api) {
  const { m, p, body, ctx } = api;
  if (m === 'POST' && p === '/test/raw-webhook') return rawWebhook(ctx, body || {});
  if (m === 'POST' && p === '/test/verify-check') return verifyCheck(ctx, body || {});
  return undefined;
}
