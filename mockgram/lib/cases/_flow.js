// Shared helpers for the flow list (SINGLE-TEST-CASES.md, ids S-<GROUP>-<NN>). Not a case file (it starts with "_").
// Read _flow.md first: it lists every export with a one-line example.
//
// What is here:
//   1. small things      ids, mids, sha256, HMAC, unique words for one case run
//   2. webhook bodies    dmItem, messagingItem, changeItem, entryOf, deliveryOf
//   3. sending           signedPost (your own bytes, any signature), verifyGet (the setup check), expectOk / expectRefused
//   4. meepzo-be log     logMark, readLog, waitLog, expectLog (the test copy's own log file, read only)
//   5. metrics           readMetric (GET /metrics of the test copy)
//   6. database (read)   eventsByKeys, keyRows, countEvents, accountRow, waitSql, pollSql, runsOf, outgoingOf
//   7. database (write)  withOwnerDb / openOwnerSession: ONLY for the approved row-change tests (needs: ['db_row_change'])
//   8. Redis (read)      redisRead, intakeJob (BullMQ's waiting intake job of one account)
//   9. automations       stepsOf, automationBody, makeAutomation, stopAutomation, settingsOf, useSettings, baseSettings, TRIGGERS
//  10. fake helpers      callById, responseOf, actCall, startLive, newAd, appDmTo, userInWorld
//  11. results           expectFields, evText, notPossibleIfPassed
//
// Rules kept here (CASE-API.md): meepzo-be's normal routes only; database read-only except withOwnerDb; never port 3000
// or the database "meepzo"; every helper adds its checks with t.expect so a failed one shows what really happened.
import { createHash, createHmac, randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readdirSync, readFileSync, readSync, statSync } from 'node:fs';
import http from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { addUser } from '../actions.js';
import { readOnlySql } from '../case-report.js';
import { MEEPZO_DIR, ROOT, meepzoTestEnv } from '../env.js';
import { webhookUser } from '../webhooks.js';
import { dmsOf, guideSteps, statuses, waitUser } from './_helpers.js';

export const MIN = 60_000;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;
const APP = '/api/v1/app';

/* ================================================================== */
/* 1. small things                                                     */
/* ================================================================== */

export const sha256 = (text) => createHash('sha256').update(typeof text === 'string' ? text : Buffer.isBuffer(text) ? text : JSON.stringify(text), typeof text === 'string' ? 'utf8' : undefined).digest('hex');
/** meepzo-be's sha256Hex (instagram-webhook-event-classifier.util.ts): a string as it is, anything else as compact JSON. */
export const metaSha = (value) => sha256(typeof value === 'string' ? value : JSON.stringify(value ?? null) ?? 'null');
export const hmacHex = (body, secret, algo = 'sha256') => createHmac(algo, secret).update(body).digest('hex');
/** The right X-Hub-Signature-256 value for these exact bytes (Meta signs the raw body with the app secret). */
export const signatureOf = (t, body) => `sha256=${hmacHex(Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8'), t.env.META_APP_SECRET)}`;

const idOf = (u) => String(u && typeof u === 'object' ? u.id : u);
const slugOf = (t) => String(t.def?.id || 'case').toLowerCase().replace(/[^a-z0-9]/g, '');

/** A word unique to this case run: "shook12-k3f9-1", then "-2" … (use it in names, keywords, mids). */
export function uniq(t, tag = '') {
  t._flowN = (t._flowN || 0) + 1;
  if (!t._flowTag) t._flowTag = randomBytes(2).toString('hex');
  return `${slugOf(t)}-${t._flowTag}-${t._flowN}${tag ? `-${tag}` : ''}`;
}
/** A lowercase keyword unique to this case run (letters and digits only, e.g. "shook12k3f91"). */
export const uniqWord = (t, tag = '') => uniq(t, tag).replace(/[^a-z0-9]/g, '');
/** A message id (mid) unique to this run, e.g. "ti-shook12-k3f9-4-raw". meepzo-be takes any non-empty text. */
export const newMid = (t, tag = 'm') => `ti-${uniq(t, tag)}`;

let digitSeq = 0;
/** A digits-only Instagram-like id (17 digits) unique to this process: comment ids, media ids, story ids. */
export function digitsId(lead = '9') {
  digitSeq = (digitSeq + 1) % 1000;
  return `${lead}${String(Date.now()).slice(-10)}${String(digitSeq).padStart(3, '0')}${Math.floor(Math.random() * 1000).toString().padStart(3, '0')}`.slice(0, 17);
}

/** A time from SQL (text or Date) as ms, or null. */
export const ms = (v) => (v == null ? null : new Date(v).getTime());
/** "2026-12-13" (UTC) of a time in ms. */
export const utcDay = (t) => new Date(t).toISOString().slice(0, 10);

/* ================================================================== */
/* 2. webhook bodies (what Meta sends)                                 */
/* ================================================================== */

/** One messaging item: { sender, recipient, timestamp, ...rest }. from: a fake user (row or id); to: default the account. */
export function messagingItem(t, { from, to, timestamp, ...rest } = {}) {
  const item = {};
  if (from !== null) item.sender = { id: idOf(from ?? t.accountUserId) };
  if (to !== null) item.recipient = { id: idOf(to ?? t.accountUserId) };
  if (timestamp !== null) item.timestamp = timestamp ?? Date.now();
  return { ...item, ...rest };
}

/** One DM item: messaging[] { sender, recipient, timestamp, message: { mid, text, ...message } }. */
export function dmItem(t, { from, to, mid, text = 'hi', timestamp, message = {}, ...rest } = {}) {
  const m = { mid: mid ?? newMid(t, 'dm'), ...(text == null ? {} : { text }), ...message };
  return messagingItem(t, { from, to, timestamp, message: m, ...rest });
}

/** One changes[] item: { field, value }. */
export const changeItem = (field, value) => ({ field, value });

/**
 * One entry[] item for the account (or id). time: Unix seconds (default now; null leaves it out).
 * messaging / changes: lists (left out when not given). extra: more keys as they are.
 */
export function entryOf(t, { id, time, messaging, changes, ...extra } = {}) {
  const e = {};
  if (id !== null) e.id = id === undefined ? String(t.accountUserId) : id;
  if (time !== null) e.time = time ?? Math.floor(Date.now() / 1000);
  if (changes) e.changes = changes;
  if (messaging) e.messaging = messaging;
  return { ...e, ...extra };
}

/** The whole delivery: { object: 'instagram', entry: [...] }. object: null leaves it out. */
export function deliveryOf(entries, { object = 'instagram' } = {}) {
  const d = {};
  if (object !== null) d.object = object;
  d.entry = entries;
  return d;
}

/** One delivery with one DM entry for this account. Returns { body, mid, item }. */
export function dmDelivery(t, opts = {}) {
  const item = dmItem(t, opts);
  return { body: deliveryOf([entryOf(t, { messaging: [item] })]), mid: item.message.mid, item };
}

/* ================================================================== */
/* 3. sending: the webhook door of the test copy                       */
/* ================================================================== */

const keepAlive = new http.Agent({ keepAlive: true, maxSockets: 48 });

/**
 * One HTTP request with node:http (not fetch): a server that answers before it reads a big body (meepzo-be refuses an
 * unsigned 6 MiB body at once) is still read right. Returns { status, text, headers (lower-case), ms, error }.
 */
export function rawHttp({ method = 'GET', url, headers = {}, body = null, timeoutMs = 30_000, agent = keepAlive, pauseMs = 0 }) {
  return new Promise((resolve) => {
    const started = Date.now();
    let done = false;
    let resp = null;
    const chunks = [];
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ms: Date.now() - started, ...r });
    };
    let req;
    try {
      req = http.request(url, { method, headers, agent }, (res) => {
        resp = res;
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => finish({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8'), headers: lowerHeaders(res.headers) }));
        res.on('error', (e) => finish({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8'), headers: lowerHeaders(res.headers), error: e.message }));
      });
    } catch (e) {
      return resolve({ status: 0, text: `request failed: ${e.message}`, headers: {}, ms: 0, error: e.message });
    }
    const timer = setTimeout(() => {
      req.destroy(new Error('timeout'));
      finish({ status: resp ? resp.statusCode : 0, text: `no answer in ${timeoutMs} ms`, headers: resp ? lowerHeaders(resp.headers) : {}, error: 'timeout' });
    }, timeoutMs);
    req.on('error', (e) => {
      // The server may answer and close before it read the whole body (EPIPE / ECONNRESET while we still write).
      if (resp) return;
      finish({ status: 0, text: `meepzo-be did not answer: ${e.code || e.message}`, headers: {}, error: e.code || e.message });
    });
    // pauseMs: write the first 64 KiB, wait that long for an early answer (a server that refuses at the headers, e.g.
    // 413 from Content-Length, closes the socket; writing on would reset it and lose the answer), then the rest.
    const buf = body == null ? null : Buffer.isBuffer(body) ? body : Buffer.from(String(body), 'utf8');
    if (buf && pauseMs > 0 && buf.length > 65_536) {
      req.write(buf.subarray(0, 65_536));
      const until = Date.now() + pauseMs;
      const look = () => {
        if (done || resp) return; // answered early: the rest is never written
        if (Date.now() < until) return void setTimeout(look, 20);
        req.end(buf.subarray(65_536));
      };
      setTimeout(look, 20);
    } else if (buf != null) req.end(buf);
    else req.end();
  });
}
const lowerHeaders = (h) => Object.fromEntries(Object.entries(h || {}).map(([k, v]) => [k.toLowerCase(), Array.isArray(v) ? v.join(', ') : String(v)]));

/** The answer as the call log shows it (status, the useful headers, the body). */
function answerText(r) {
  if (!r.status) return r.text;
  const keep = ['content-type', 'x-request-id', 'retry-after', 'x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'];
  let s = `HTTP ${r.status}`;
  for (const k of keep) if (r.headers?.[k] != null) s += `\n${k}: ${r.headers[k]}`;
  if (r.text) s += `\n\n${r.text.length > 4000 ? `${r.text.slice(0, 4000)}…` : r.text}`;
  return s;
}
const shortSig = (v) => (v && v.length > 30 ? `${v.slice(0, 22)}…` : v);

/** Logs one of our own calls in this lane's fake call log (so the report shows it under webhooks). */
function logOwnCall(t, { code, method, path, summary, requestText, r, userId, checks = [] }) {
  try {
    const tripId = t.ctx.startTrip(summary, userId && t.ctx.user(userId) ? userId : undefined);
    return t.ctx.logCall({ tripId, direction: 'to_app', code, method, path, summary, request: requestText, status: r.status || null, response: answerText(r), checks, ms: r.ms, userId: userId && t.ctx.user(userId) ? userId : null });
  } catch {
    return null;
  }
}

/**
 * POSTs YOUR bytes to meepzo-be's webhook URL (route 61), like Meta. body: object (sent as compact JSON), string or
 * Buffer (sent exactly). opts:
 *   signature: 'good' (default: HMAC of the exact bytes) | 'bad' (sha256= + 64 zeros) | 'none' (no header) |
 *              'upper' (the right hex in upper case) | any other text (sent as the header value)
 *   contentType: default 'application/json' (null = no Content-Type) · headers: more headers · label: call log summary
 *   user: the fake user the call is about (default: read from the body) · timeoutMs (default 30 s)
 *   agent: false = a new connection (use it for huge bodies) · pauseMs: write 64 KiB, wait that long for an early
 *   answer, then the rest (for a body the server refuses at the headers, e.g. 413: the answer is not lost to a reset)
 * Returns { status, text, json, headers, requestId, ms, callId, bytes, raw, sentAt, answeredAt }.
 */
export async function signedPost(t, body, { signature = 'good', contentType = 'application/json', headers = {}, label, user, timeoutMs = 30_000, agent, pauseMs = 0 } = {}) {
  const raw = Buffer.isBuffer(body) ? body : Buffer.from(typeof body === 'string' ? body : JSON.stringify(body), 'utf8');
  const h = {};
  if (contentType != null) h['Content-Type'] = contentType;
  const right = signatureOf(t, raw);
  if (signature === 'good') h['X-Hub-Signature-256'] = right;
  else if (signature === 'bad') h['X-Hub-Signature-256'] = `sha256=${'0'.repeat(64)}`;
  else if (signature === 'upper') h['X-Hub-Signature-256'] = `sha256=${right.slice(7).toUpperCase()}`;
  else if (signature !== 'none' && signature != null) h['X-Hub-Signature-256'] = String(signature);
  Object.assign(h, headers);
  h['Content-Length'] = String(raw.length);
  const sentAt = Date.now();
  const r = await rawHttp({ method: 'POST', url: t.env.WEBHOOK_URL, headers: h, body: raw, timeoutMs, agent, pauseMs });
  const answeredAt = Date.now();
  let json = null;
  try {
    json = JSON.parse(r.text);
  } catch {}
  const text = raw.length > 20_000 ? `${raw.subarray(0, 3000).toString('utf8')}\n… (${raw.length} bytes in all)` : raw.toString('utf8');
  let uid = user != null ? idOf(user) : null;
  if (uid == null && raw.length <= 5 * 1024 * 1024) uid = webhookUser(t.ctx, raw.toString('utf8'));
  const sigText = h['X-Hub-Signature-256'] ? `signature ${signature === 'good' ? 'right' : signature === 'bad' ? 'wrong (zeros)' : signature === 'upper' ? 'right, upper-case hex' : shortSig(h['X-Hub-Signature-256'])}` : 'no signature header';
  const summary = label || `signed POST (${sigText}, ${raw.length} bytes${contentType !== 'application/json' ? `, Content-Type ${contentType ?? 'none'}` : ''})`;
  const reqHeaders = Object.entries(h).map(([k, v]) => `${k}: ${/signature/i.test(k) ? shortSig(v) : v}`).join('\n');
  const callId = logOwnCall(t, { code: 'A2', method: 'POST', path: t.env.WEBHOOK_PATH, summary, requestText: `POST ${t.env.WEBHOOK_URL}\n${reqHeaders}\n\n${text}`, r, userId: uid, checks: [{ ok: true, text: `Sent by the case itself (_flow.js signedPost): ${sigText}` }] });
  return { ...r, json, requestId: r.headers?.['x-request-id'] || null, callId, bytes: raw.length, raw, sentAt, answeredAt };
}

/** Adds the 3 checks of meepzo-be's delivery answer: 200, Content-Type text/plain; charset=utf-8, body OK. */
export function expectOk(t, r, label = 'The delivery') {
  const a = t.expect(`${label}: meepzo-be answered 200`, `${r.status}${r.status !== 200 ? ` ${String(r.text).slice(0, 200)}` : ''}`, r.status === 200);
  const b = t.expect(`${label}: Content-Type is text/plain; charset=utf-8`, r.headers?.['content-type'] || 'none', r.headers?.['content-type'] === 'text/plain; charset=utf-8');
  const c = t.expect(`${label}: the body is exactly OK`, JSON.stringify(String(r.text ?? '').slice(0, 120)), r.text === 'OK');
  return a && b && c;
}

/** Adds the check "status S and error.reason R" (reason null = any). */
export function expectRefused(t, r, status, reason, label = 'meepzo-be refused it') {
  const got = `${r.status} ${r.json?.error?.reason || r.json?.error?.code || String(r.text).slice(0, 160)}`;
  return t.expect(`${label}: ${status}${reason ? ` ${reason}` : ''}`, got, r.status === status && (!reason || r.json?.error?.reason === reason));
}

/** meepzo-be's error.errors[] fields of an answer (e.g. ['querystring.hub.challenge']). */
export const errorFields = (r) => (r.json?.error?.errors || []).map((e) => String(e.field || ''));

/** The fake's verify token (the one the test copy runs with). */
export const verifyToken = (t) => t.env.META_WEBHOOK_VERIFY_TOKEN;

/**
 * The webhook setup check (route 60, GET) with any params. params: an object (a key whose value is undefined is left
 * out; the right token: verifyToken(t)) or a raw query string (sent as it is, e.g. 'hub.challenge=a+b&…').
 * Logged as an A1 call. Returns { status, text, json, headers, requestId, ms, callId }.
 */
export async function verifyGet(t, params = {}, { label } = {}) {
  let q;
  if (typeof params === 'string') q = params;
  else {
    const sp = new URLSearchParams();
    for (const [k, v] of Object.entries(params)) if (v !== undefined) sp.append(k, v == null ? '' : String(v));
    q = sp.toString();
  }
  const url = `${t.env.WEBHOOK_URL}${q ? `?${q}` : ''}`;
  const r = await rawHttp({ method: 'GET', url });
  let json = null;
  try {
    json = JSON.parse(r.text);
  } catch {}
  const callId = logOwnCall(t, { code: 'A1', method: 'GET', path: t.env.WEBHOOK_PATH, summary: label || 'webhook setup check (sent by the case)', requestText: `GET ${url}`, r });
  return { ...r, json, requestId: r.headers?.['x-request-id'] || null, callId };
}

/* ================================================================== */
/* 4. meepzo-be's own log (the test copy's log file, read only)        */
/* ================================================================== */

/**
 * The test copy's log file: TI_TEST_COPY_LOG, else the newest Meepzo/test-run-* /logs/test-copy.log, else
 * mockgram/logs/test-copy.log. null when none is found (the log checks are then skipped with a note).
 */
export function logFile() {
  const env = process.env.TI_TEST_COPY_LOG;
  if (env && existsSync(env)) return env;
  const base = dirname(ROOT);
  let best = null;
  try {
    for (const d of readdirSync(base)) {
      if (!/^test-run-/.test(d)) continue;
      const f = join(base, d, 'logs', 'test-copy.log');
      if (!existsSync(f)) continue;
      const m = statSync(f).mtimeMs;
      if (!best || m > best.m) best = { f, m };
    }
  } catch {}
  if (best) return best.f;
  const local = join(ROOT, 'logs', 'test-copy.log');
  return existsSync(local) ? local : null;
}

/** Where the log is now: pass it to readLog / waitLog / expectLog to read only what came after. */
export function logMark() {
  const file = logFile();
  if (!file) return { file: null, offset: 0, at: Date.now() };
  return { file, offset: statSync(file).size, at: Date.now() };
}

const ANSI = /\u001b\[[0-9;]*m/g;
/**
 * The log lines after a mark, as objects ({ _src: 'api' | 'worker', msg, requestId, … }). filter: { msg (text or
 * RegExp), requestId, where: (line) => bool }.
 */
export function readLog(mark, filter = {}) {
  if (!mark?.file || !existsSync(mark.file)) return [];
  const size = statSync(mark.file).size;
  if (size <= mark.offset) return [];
  const fd = openSync(mark.file, 'r');
  let text;
  try {
    const len = Math.min(size - mark.offset, 64 * 1024 * 1024);
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, mark.offset);
    text = buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
  const out = [];
  for (const raw of text.split('\n')) {
    const line = raw.replace(ANSI, '');
    const i = line.indexOf('{');
    if (i < 0) continue;
    let o;
    try {
      o = JSON.parse(line.slice(i));
    } catch {
      continue;
    }
    o._src = /\[worker\]/.test(line.slice(0, i)) ? 'worker' : /\[api\]/.test(line.slice(0, i)) ? 'api' : '';
    if (filter.msg && !(filter.msg instanceof RegExp ? filter.msg.test(o.msg || '') : o.msg === filter.msg)) continue;
    if (filter.requestId && o.requestId !== filter.requestId) continue;
    if (filter.where && !filter.where(o)) continue;
    out.push(o);
  }
  return out;
}

/** Waits until readLog(mark, filter) gives at least `count` lines (default 1); returns them (maybe fewer at the end). */
export async function waitLog(t, mark, filter = {}, { timeout = 10_000, count = 1 } = {}) {
  const end = Date.now() + timeout;
  let lines = readLog(mark, filter);
  while (lines.length < count && Date.now() < end) {
    await t.sleep(300);
    lines = readLog(mark, filter);
  }
  return lines;
}

/** A log line as short text for a check's "got". */
export const logText = (lines) => (lines.length ? lines.map((o) => JSON.stringify(Object.fromEntries(Object.entries(o).filter(([k]) => !['level', 'time', 'pid', 'hostname', '_src'].includes(k))))).join(' | ').slice(0, 900) : 'no such line');

/**
 * Adds a check on meepzo-be's log: a line after `mark` matching filter (and test(line) when given). Skipped (a log
 * line and a note, no check) when the log file cannot be found. Returns the matching lines (or null when skipped).
 */
export async function expectLog(t, label, mark, filter, { test = () => true, timeout = 10_000, count = 1, none = false } = {}) {
  if (!mark?.file) {
    t.log(`API log not readable (no test-copy.log found; set TI_TEST_COPY_LOG): skipped "${label}"`);
    t.note = [t.note, 'The API log file was not found, so the log checks were skipped.'].filter(Boolean).join(' ');
    return null;
  }
  if (none) {
    await t.sleep(Math.min(timeout, 3000));
    const lines = readLog(mark, filter).filter(test);
    t.expect(label, lines.length ? logText(lines) : 'none', lines.length === 0);
    return lines;
  }
  const lines = (await waitLog(t, mark, { ...filter, where: (o) => (!filter.where || filter.where(o)) && test(o) }, { timeout, count })).filter(test);
  t.expect(label, logText(lines), lines.length >= count);
  return lines;
}

/* ================================================================== */
/* 5. metrics                                                           */
/* ================================================================== */

function metricsToken() {
  try {
    const text = readFileSync(join(MEEPZO_DIR, '.env.local'), 'utf8');
    const m = /^\s*METRICS_SCRAPE_TOKEN\s*=\s*"?([^"\n]*)"?\s*$/m.exec(text);
    return m ? m[1].trim() : '';
  } catch {
    return '';
  }
}

/** A counter of the test copy's GET /metrics (all its series added), or null when it cannot be read. */
export async function readMetric(t, name) {
  const token = metricsToken();
  const r = await rawHttp({ url: `${t.env.MEEPZO_API_URL}/metrics`, headers: token ? { Authorization: `Bearer ${token}` } : {} });
  if (r.status !== 200) return null;
  let sum = null;
  for (const line of r.text.split('\n')) {
    if (!line.startsWith(name)) continue;
    const rest = line.slice(name.length);
    if (rest && rest[0] !== '{' && rest[0] !== ' ') continue;
    const v = Number(line.trim().split(/\s+/).pop());
    if (Number.isFinite(v)) sum = (sum || 0) + v;
  }
  return sum;
}

/* ================================================================== */
/* 6. database (read only, magnozy_ti)                                   */
/* ================================================================== */

export const EVENT_COLS = 'e.event_kind, e.event_key, e.status, e.skip_reason, e.ignored_reason, e.contact_instagram_user_id, e.intake_group, e.error_message, e.attempt_count, e.next_attempt_at, e.occurred_at, e.request_id, e.created_at, e.processed_at, e.instagram_user_id';

/** Polls one read-only query (not kept in the report) until until(rows) is true or the time is up. Returns the last rows. */
export async function pollSql(t, sql, params, until, { timeout = 30_000, every = 1500 } = {}) {
  const end = Date.now() + timeout;
  let rows = null;
  for (;;) {
    const r = await readOnlySql(sql, params, { env: t.env });
    rows = r.rows || null;
    if (rows && (!until || until(rows))) return rows;
    if (Date.now() >= end) return rows;
    await t.sleep(every);
  }
}

/** pollSql, then the same query once more through t.sql (kept in the report under `label`). */
export async function waitSql(t, label, sql, params, until, opts) {
  if (until) await pollSql(t, sql, params, until, opts);
  return t.sql(label, sql, params);
}

/**
 * The event rows of these keys on this lane's account (or `account`). until(rows): wait for it first (e.g.
 * (r) => r.length === 2, or (r) => r.every((e) => e.status !== 'received')). withPayload: also the payload column.
 */
export function eventsByKeys(t, keys, { label = 'Event rows of these keys', until, timeout = 30_000, account, withPayload = false } = {}) {
  const sql = `SELECT ${EVENT_COLS}${withPayload ? ', e.payload' : ''} FROM app.instagram_webhook_events e
WHERE e.instagram_user_id = $1 AND e.event_key = ANY($2) ORDER BY e.created_at, e.id`;
  return waitSql(t, label, sql, [String(account ?? t.accountUserId), keys.map(String)], until, { timeout });
}

/** The event rows of these people (contact_instagram_user_id) since the case started (minus 1 min). */
export function eventsOfUsers(t, users, { label = 'Event rows of these people', until, timeout = 30_000, withPayload = false } = {}) {
  const sql = `SELECT ${EVENT_COLS}${withPayload ? ', e.payload' : ''} FROM app.instagram_webhook_events e
WHERE e.instagram_user_id = $1 AND e.contact_instagram_user_id = ANY($2) AND e.created_at >= $3::timestamptz ORDER BY e.created_at, e.id`;
  return waitSql(t, label, sql, [String(t.accountUserId), users.map(idOf), new Date(t.startedAt - MIN).toISOString()], until, { timeout });
}

/** The key rows (app.instagram_webhook_event_keys) of these keys on this lane's account. */
export function keyRows(t, keys, { label = 'Key rows (app.instagram_webhook_event_keys)', account } = {}) {
  return t.sql(
    label,
    `SELECT k.event_key, k.event_day::text AS event_day, k.received_at FROM app.instagram_webhook_event_keys k
JOIN app.channel_accounts ca ON ca.id = k.channel_account_id
WHERE ca.provider_account_id = $1 AND k.event_key = ANY($2) ORDER BY k.received_at`,
    [String(account ?? t.accountUserId), keys.map(String)],
  );
}

/** How many event rows this account has (all, or since a time in ms). Read-only, not kept in the report unless label. */
export async function countEvents(t, { since = null, label = null, account } = {}) {
  const sql = `SELECT count(*)::int AS n FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1${since ? ' AND e.created_at >= $2::timestamptz' : ''}`;
  const params = [String(account ?? t.accountUserId), ...(since ? [new Date(since).toISOString()] : [])];
  const rows = label ? await t.sql(label, sql, params) : (await readOnlySql(sql, params, { env: t.env })).rows;
  return rows && rows[0] ? rows[0].n : null;
}

/** The account's rows: app.channel_accounts + app.instagram_accounts (stamps, flags, hand-off). */
export async function accountRow(t, { label = 'The account (app.channel_accounts + app.instagram_accounts)', account } = {}) {
  const rows = await t.sql(
    label,
    `SELECT ca.public_id, ca.provider_account_id, ca.connection_status, ca.is_automation_enabled, ia.last_event_received_at, ia.webhooks_silent_since,
       ia.messages_webhook_seen_at, ia.messages_webhook_missing_at, ia.routing_owned_elsewhere_at, ia.last_handoff_reason, ia.webhook_subscribed_at
FROM app.channel_accounts ca LEFT JOIN app.instagram_accounts ia ON ia.channel_account_id = ca.id
WHERE ca.provider_account_id = $1 ORDER BY (ca.connection_status = 'connected') DESC, ca.id DESC LIMIT 1`,
    [String(account ?? t.accountUserId)],
  );
  return rows && rows[0] ? rows[0] : null;
}

/** The automation runs of these people on this account. */
export const runsOf = (t, users, label = 'Automation runs of these people') =>
  t.sql(
    label,
    `SELECT c.instagram_user_id AS user_id, a.name AS automation, r.trigger_type, r.status, r.current_step, r.waiting_for, r.cancel_reason, r.started_at
FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id JOIN app.automations a ON a.id = r.automation_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) ORDER BY r.started_at, r.id`,
    [String(t.accountUserId), users.map(idOf)],
  );

/** The messages meepzo-be planned for these people (type, status, reason, Meta's message id). */
export const outgoingOf = (t, users, label = 'Messages meepzo-be planned for these people') =>
  t.sql(
    label,
    `SELECT c.instagram_user_id AS user_id, o.message_type, o.status, o.reason, o.instagram_message_id, o.created_at
FROM app.instagram_outgoing_messages o JOIN app.contacts c ON c.id = o.contact_id JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) ORDER BY o.id`,
    [String(t.accountUserId), users.map(idOf)],
  );

/* ================================================================== */
/* 7. database WRITE: only the approved row-change tests                */
/* ================================================================== */

/** The owner login of the test database (DATABASE_MIGRATION_URL: meepzo-be's app login sees no rows through RLS). */
function ownerDbUrl() {
  const e = meepzoTestEnv();
  return e.DATABASE_MIGRATION_URL || e.DATABASE_URL;
}

/**
 * Opens ONE owner session on magnozy_ti (pg from meepzo-be's node_modules). Only for a case with needs:
 * ['db_row_change'] run with yes 'db_row_change'. Refuses unless current_database() is magnozy_ti. Returns the pg
 * client (query(sql, params)); call close() when done (also registered with t.onEnd, so it never stays open).
 */
export async function openOwnerSession(t, { label = 'owner session' } = {}) {
  if (!(t.def?.needs || []).includes('db_row_change')) throw new Error('openOwnerSession: the case must have needs: ["db_row_change"].');
  if (!t.yes?.has('db_row_change')) t.notPossible('Waits for the row-change block (yes db_row_change).');
  const dbName = String(t.env.TEST_DB_NAME || '');
  if (dbName !== 'magnozy_ti') throw new Error(`Refused: TEST_DB_NAME is "${dbName}", not magnozy_ti.`);
  const require = createRequire(join(MEEPZO_DIR, 'package.json'));
  const pg = require('pg');
  const client = new pg.Client({ connectionString: ownerDbUrl(), application_name: `ti-${slugOf(t)}-${label.replace(/\W+/g, '-')}` });
  await client.connect();
  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    try {
      await client.query('ROLLBACK').catch(() => {});
      await client.end();
    } catch {}
  };
  client.close = close;
  onEnd(t, close);
  const r = await client.query('SELECT current_database() AS db');
  if (r.rows[0]?.db !== 'magnozy_ti') {
    await close();
    throw new Error(`Refused: the session is on "${r.rows[0]?.db}", not magnozy_ti.`);
  }
  t.log(`DB write session open (${label}) on magnozy_ti as the owner login`);
  return client;
}

/** Runs fn(client) in one owner session and closes it after. */
export async function withOwnerDb(t, fn, opts) {
  const c = await openOwnerSession(t, opts);
  try {
    return await fn(c);
  } finally {
    await c.close();
  }
}

/* ================================================================== */
/* 8. Redis (read only): BullMQ's waiting jobs                           */
/* ================================================================== */

const READ_COMMANDS = new Set(['GET', 'EXISTS', 'HGET', 'HGETALL', 'HMGET', 'TTL', 'PTTL', 'TYPE', 'ZRANGE', 'ZSCORE', 'LRANGE', 'LLEN', 'ZCARD', 'SCAN']);
/** One read-only redis-cli command in meepzo-be's Redis container, on keys of the test copy's prefix only. Returns the text. */
export function redisRead(t, args) {
  const cmd = String(args[0] || '').toUpperCase();
  if (!READ_COMMANDS.has(cmd)) throw new Error(`redisRead: only read commands (${[...READ_COMMANDS].join(', ')}).`);
  const prefix = t.env.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
  if (cmd !== 'SCAN' && !String(args[1] || '').startsWith(prefix)) throw new Error(`redisRead: the key must start with ${prefix}.`);
  const container = t.env.MEEPZO_REDIS_CONTAINER || process.env.MEEPZO_REDIS_CONTAINER || 'magnozy-be-redis';
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    const child = spawn('docker', ['exec', container, 'redis-cli', '--no-raw', ...args.map(String)], { stdio: ['ignore', 'pipe', 'pipe'] });
    const timer = setTimeout(() => child.kill('SIGKILL'), 10_000);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => {
      clearTimeout(timer);
      resolve({ error: e.message });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve(code === 0 ? { text: out.trim() } : { error: (err || `redis-cli ended with ${code}`).trim() });
    });
  });
}

/**
 * The intake job meepzo-be queued for one kind group of this account (WH5): BullMQ's deduplication key
 * <prefix>bull:instagram-webhook:de:intake-<group>-<cha_…> and the job it names. Returns { key, jobId, name, error }.
 */
export async function intakeJob(t, group) {
  const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
  const prefix = t.env.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
  const key = `${prefix}bull:instagram-webhook:de:intake-${group}-${cha}`;
  const g = await redisRead(t, ['GET', key]);
  if (g.error) return { key, error: g.error };
  const jobId = g.text && g.text !== '(nil)' ? g.text.replace(/^"|"$/g, '') : null;
  if (!jobId) return { key, jobId: null, name: null };
  const n = await redisRead(t, ['HGET', `${prefix}bull:instagram-webhook:${jobId}`, 'name']);
  return { key, jobId, name: n.text ? n.text.replace(/^"|"$/g, '') : null };
}

/* ================================================================== */
/* 9. automations (meepzo-be's normal routes)                            */
/* ================================================================== */

/**
 * Every way to start an automation in meepzo-be (automation.constants.ts AUTOMATION_TRIGGER_TYPE_GROUPS) and how the
 * fake starts it (t.act type). needs: the fields go-live asks for (automation.validator.ts listTriggerProblems).
 */
export const TRIGGERS = {
  comment: { label: 'Comment', act: 'comment', scopes: ['any', 'specific', 'next', 'between', 'from_post'], keywords: true },
  live_comment: { label: 'Live comment', act: 'live_comment', scopes: ['any_live', 'next_live'], keywords: true },
  ad_comment: { label: 'Ad comment', act: 'ad_comment', needs: ['ad_id (null = any ad)'], keywords: true },
  story_reply: { label: 'Story reply', act: 'story_reply', scopes: ['any', 'specific', 'between'], keywords: true },
  story_mention: { label: 'Story mention', act: 'story_mention' },
  story_repost: { label: 'Story repost', act: 'story_repost' },
  mention: { label: '@mention', act: 'mention', needs: ['mention_sources'], untested: true },
  dm_keyword: { label: 'DM keyword', act: 'dm', keywords: true },
  first_message: { label: 'First DM', act: 'dm' },
  shared_post: { label: 'Shared post', act: 'share_post', scopes: ['any', 'specific'], keywords: true },
  starter_question: { label: 'Starter question', act: 'starter_tap', needs: ['starter_questions'] },
  ref_link: { label: 'ig.me link', act: 'ref_open', needs: ['ref_code'] },
  default_reply: { label: 'Default reply', act: 'dm', needs: ['default_reply_mode'] },
  ad_message: { label: 'Ad message', act: 'ad_dm', needs: ['ad_id (null = any ad)'] },
  tag_added: { label: 'Tag added', act: null, needs: ['trigger_tag'] },
  tag_removed: { label: 'Tag removed', act: null, needs: ['trigger_tag'] },
};
/** meepzo-be refuses go-live for these (instagram-sending.constants.ts APP_UNTESTED_META_TRIGGER_TYPES). */
export const UNTESTED_TRIGGERS = Object.keys(TRIGGERS).filter((k) => TRIGGERS[k].untested);

/** Texts the flow automations send by default ({name} is the automation's name). */
export const FLOW_TEXT = {
  hello: 'Want the free guide?',
  helloButton: 'Send me the link',
  follow: 'Please follow us first, then tap the button.',
  profile: 'Visit profile',
  following: "I'm following",
  email: 'Please share your email to continue!',
  phone: 'Please share your phone number to continue!',
  final: 'Here is your link!',
  finalButton: 'Open the link',
  finalUrl: 'https://example.com/flow',
  publicReply: 'Sent you a DM!',
};

/**
 * meepzo-be's steps object. Each part: false/undefined = off, true = on with the default text, or an object/list:
 *   hello:   true | { text, button | buttons: [{ title, action: 'next' | 'link', url }], wait: 'now'|'human'|'slow', nudge }
 *   follow:  true | { text, profile, following }
 *   email / phone: true | [wordings]
 *   message: text of the one final DM (default FLOW_TEXT.final + a link button), or messages: [text | { kind, … }]
 *            (a text item may carry link: { title, url } or buttons; kind: text|image|cards|quick_replies|audio|file|post)
 *   link:    false = the default final DM has no button
 *   tags:    ['tag', …] (the tags step: added when the run sends)
 * Parts not given are left out (meepzo-be reads them as off).
 */
export function stepsOf(spec = {}) {
  const s = {};
  if (spec.hello) {
    const h = spec.hello === true ? {} : spec.hello;
    const buttons = h.buttons || [{ title: h.button || FLOW_TEXT.helloButton, action: 'next' }];
    s.hello = { on: true, versions: [{ text: h.text || FLOW_TEXT.hello, buttons }] };
    if (h.wait) s.hello.wait = h.wait;
    if (h.nudge !== undefined) s.hello.nudge = !!h.nudge;
  } else if (spec.hello === false) s.hello = { on: false, versions: [{ text: FLOW_TEXT.hello, buttons: [{ title: FLOW_TEXT.helloButton, action: 'next' }] }] };
  if (spec.follow) {
    const f = spec.follow === true ? {} : spec.follow;
    s.follow = { on: true, versions: [{ text: f.text || FLOW_TEXT.follow, profile_button_title: f.profile || FLOW_TEXT.profile, following_button_title: f.following || FLOW_TEXT.following }] };
  }
  for (const part of ['email', 'phone']) {
    if (spec[part]) s[part] = { on: true, wordings: Array.isArray(spec[part]) ? spec[part] : [FLOW_TEXT[part]] };
  }
  const msgs = spec.messages || [spec.message ?? FLOW_TEXT.final];
  s.messages = msgs.map((m) => {
    if (typeof m !== 'string') return { wait_minutes: 0, ...m, kind: m.kind || 'text' };
    const one = { kind: 'text', wait_minutes: 0, text: m };
    if (spec.link !== false && (spec.messages ? false : true)) one.buttons = [{ title: spec.link?.title || FLOW_TEXT.finalButton, url: spec.link?.url || FLOW_TEXT.finalUrl }];
    return one;
  });
  if (spec.tags && spec.tags.length) s.tags = { on: true, list: spec.tags };
  return s;
}

/** A post / story given as a row, an id, or 'guide' (the GUIDE post): its media id, or null. */
const mediaIdOf = (t, x) => (x == null ? null : x === 'guide' ? t.guidePost()?.id || null : typeof x === 'object' ? String(x.id) : String(x));

/**
 * The POST /api/v1/app/automations body for one spec. spec:
 *   trigger (meepzo-be trigger_type, default 'comment') · label (name part; name = "TI <case id> <label>") · name (whole name)
 *   keywords: [..] (default one word unique to this run for keyword triggers; [] = any) · match: contains|exact|similar|any
 *   post: row | id | 'guide' (comment / shared_post: target that post) · scope: any|specific|next|between|from_post|any_live|next_live
 *   story: row | id (story_reply: that story) · startsAt / endsAt (scope between) · activeStartsAt / activeEndsAt
 *   publicReply: true | ['line', …] (comment / ad_comment) · likePerson (default false) · hide (hide comment after DM)
 *   replyHourLimit: 0|10|20|30|60|100 · mentionReply (bool) · alsoStartFrom: ['story_reply', 'dm'] (comment)
 *   ref (ref_link code; default unique) · starters: [questions] (starter_question; default one unique question)
 *   adId (ad_comment / ad_message; default null = any ad) · tag (tag_added / tag_removed; default unique)
 *   mentionSources: ['caption', 'comment'] (mention) · defaultMode: once_a_day | every_time (default_reply)
 *   steps: a full steps object, else the stepsOf parts given right in spec (hello, follow, email, phone, message, messages, tags, link)
 *   fields: more raw meepzo-be fields (win over everything above)
 */
export function automationBody(t, spec = {}) {
  const trigger = spec.trigger || 'comment';
  const def = TRIGGERS[trigger];
  if (!def) throw new Error(`Unknown trigger "${trigger}" (meepzo-be has: ${Object.keys(TRIGGERS).join(', ')}).`);
  const name = spec.name || `TI ${t.def?.id || 'case'} ${spec.label || trigger} ${uniq(t).split('-').slice(1).join('-')}`.slice(0, 120);
  const body = { name, trigger_type: trigger };
  if (def.keywords) body.keywords = spec.keywords ?? [uniqWord(t, 'kw')];
  else if (spec.keywords) body.keywords = spec.keywords;
  if (spec.match) body.keyword_match = spec.match;
  const post = mediaIdOf(t, spec.post);
  const story = mediaIdOf(t, spec.story);
  if (spec.scope) body.target_scope = spec.scope;
  else if ((trigger === 'comment' || trigger === 'shared_post') && post) body.target_scope = 'specific';
  else if (trigger === 'story_reply' && story) body.target_scope = 'specific';
  else if (trigger === 'live_comment') body.target_scope = 'any_live';
  else if (['comment', 'shared_post', 'story_reply'].includes(trigger)) body.target_scope = 'any';
  if (post && trigger !== 'story_reply') body.target_instagram_media_id = post;
  if (story) body.target_instagram_story_id = story;
  if (spec.startsAt) body.target_starts_at = new Date(spec.startsAt).toISOString();
  if (spec.endsAt) body.target_ends_at = new Date(spec.endsAt).toISOString();
  if (spec.activeStartsAt) body.active_starts_at = new Date(spec.activeStartsAt).toISOString();
  if (spec.activeEndsAt) body.active_ends_at = new Date(spec.activeEndsAt).toISOString();
  if (trigger === 'comment' || trigger === 'ad_comment') {
    body.is_public_reply_enabled = !!spec.publicReply;
    if (spec.publicReply) body.public_reply_texts = Array.isArray(spec.publicReply) ? spec.publicReply : [FLOW_TEXT.publicReply];
    if (spec.hide !== undefined) body.is_hide_comment_after_direct_message_enabled = !!spec.hide;
    if (spec.replyHourLimit !== undefined) body.public_reply_hour_limit = spec.replyHourLimit;
    if (spec.mentionReply !== undefined) body.is_public_reply_mention_enabled = !!spec.mentionReply;
  }
  // Always sent: on a plan with "Reply like a person", meepzo-be turns it on when it is not sent (lib/meepzo.js testAutomations).
  body.is_reply_like_person_enabled = !!spec.likePerson;
  if (spec.alsoStartFrom) body.also_start_from = spec.alsoStartFrom;
  if (trigger === 'ref_link') body.ref_code = spec.ref || `ti_${uniqWord(t, 'ref')}`.slice(0, 64);
  if (trigger === 'starter_question') body.starter_questions = spec.starters || [`TI question ${uniqWord(t)}`.slice(0, 80)];
  if (trigger === 'ad_comment' || trigger === 'ad_message') body.ad_id = spec.adId ?? null;
  if (trigger === 'tag_added' || trigger === 'tag_removed') body.trigger_tag = spec.tag || `ti-${uniqWord(t, 'tag')}`.slice(0, 50);
  if (trigger === 'mention') body.mention_sources = spec.mentionSources || ['caption', 'comment'];
  if (trigger === 'default_reply') body.default_reply_mode = spec.defaultMode || 'every_time';
  body.steps = spec.steps || stepsOf(spec);
  return { ...body, ...(spec.fields || {}) };
}

/** Registers a clean-up step that runs however the case ends (t.onEnd of the runner). */
export function onEnd(t, fn) {
  if (typeof t.onEnd === 'function') t.onEnd(fn);
  else (t._flowEnd ||= []).push(fn);
}

/** Puts an automation live; on meepzo-be's 10 s state-change cooldown it waits and tries again (3 tries). */
export async function goLive(t, id) {
  let r;
  // 409 "The resource is busy right now. Please retry in a moment." comes when other automations of the same
  // team go live at the same moment (other lanes): retry it after a short wait, like the cooldown.
  for (let i = 0; i < 8; i++) {
    r = await t.meepzo.call('POST', `${APP}/automations/${id}/go-live`, { idempotent: true });
    if (r.status === 200) return r;
    if (/cooldown|too_soon|state_change/i.test(r.text || '')) await t.sleep(11_000);
    else if (r.status === 409 && /busy|retry in a moment/i.test(r.text || '')) await t.sleep(2_000 + i * 1_000);
    else return r;
  }
  return r;
}

/** Stops one automation: 'delete' (default: runs cancelled, automation_deleted) or 'pause' (mode keep). Never throws. */
export async function stopAutomation(t, id, how = 'delete') {
  try {
    for (let i = 0; i < 3; i++) {
      const r =
        how === 'pause'
          ? await t.meepzo.call('POST', `${APP}/automations/${id}/pause`, { body: { mode: 'keep' }, idempotent: true })
          : await t.meepzo.call('DELETE', `${APP}/automations/${id}`);
      if (r.status < 300 || r.status === 404) return r;
      if (r.status === 409 && /busy|retry in a moment/i.test(r.text || '')) {
        await new Promise((res) => setTimeout(res, 3_000));
        continue;
      }
      if (!/cooldown|too_soon|state_change/i.test(r.text || '')) return r;
      await new Promise((res) => setTimeout(res, 11_000));
    }
  } catch (e) {
    return { status: 0, text: e.message };
  }
  return null;
}

/**
 * Makes one automation (POST /api/v1/app/automations) and, unless live: false, puts it live. It is deleted when the
 * case ends (cleanup: 'delete' default | 'pause' | false). A plan refusal ends the case not_possible (database change).
 * allowFail: true returns { ok: false, … } instead of failing the case (to test a refusal).
 * Returns { ok, id, name, keywords, body, automation, created, live, goLive }.
 */
export async function makeAutomation(t, spec = {}) {
  const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
  if (!cha) t.must('meepzo-be has this lane\'s channel account', 'none', false);
  const body = { channel_account_id: cha, ...automationBody(t, spec) };
  const lib = t.meepzo.lib;
  t.log(`automation "${body.name}" (${body.trigger_type}${body.keywords?.length ? `, keywords ${body.keywords.join(', ')}` : ''}): create${spec.live === false ? '' : ' and go live'}`);
  const created = await t.meepzo.call('POST', `${APP}/automations`, { body, idempotent: true });
  const out = { ok: false, id: null, name: body.name, keywords: body.keywords || [], body, automation: null, created, live: false, goLive: null };
  if (created.status !== 201 && created.status !== 200) {
    const plan = lib.planRefusal(created);
    if (plan && !spec.allowFail) t.notPossible(`Needs your yes: database change (the demo team's plan lacks ${plan.feature})`);
    if (spec.allowFail) return out;
    t.must(`The automation "${body.name}" is saved`, lib.brief(created).slice(0, 300), false);
  }
  out.automation = lib.dataOf(created);
  out.id = out.automation?.id;
  if (spec.cleanup !== false) onEnd(t, () => stopAutomation(t, out.id, spec.cleanup === 'pause' ? 'pause' : 'delete'));
  if (spec.live === false) return { ...out, ok: true };
  const live = await goLive(t, out.id);
  out.goLive = live;
  if (live.status !== 200) {
    const plan = lib.planRefusal(live);
    if (plan && !spec.allowFail) t.notPossible(`Needs your yes: database change (the demo team's plan lacks ${plan.feature})`);
    if (spec.allowFail) return out;
    t.must(`The automation "${body.name}" goes live`, lib.brief(live).slice(0, 300), false);
  }
  out.automation = lib.dataOf(live) || out.automation;
  out.live = true;
  out.ok = true;
  return out;
}

/* ---- the settings line of the run artifact (t.settings) ---- */

const startText = (t, body) => {
  const tr = TRIGGERS[body.trigger_type]?.label || body.trigger_type;
  const guide = t.guidePost()?.id;
  let where = '';
  if (body.trigger_type === 'comment') where = body.target_instagram_media_id ? (body.target_instagram_media_id === guide ? ' on the GUIDE post' : ` on post ${body.target_instagram_media_id}`) : body.target_scope === 'next' ? ' on the next post' : ' on any post';
  if (body.target_instagram_story_id) where = ` on story ${body.target_instagram_story_id}`;
  const kw = body.keywords?.length ? ` · Keyword: ${body.keywords.join(', ')}` : ['comment', 'story_reply', 'shared_post', 'live_comment', 'ad_comment'].includes(body.trigger_type) ? ' · Any text' : '';
  const extra = body.ref_code ? ` · ref ${body.ref_code}` : body.starter_questions ? ` · "${body.starter_questions.join('", "')}"` : body.trigger_tag ? ` · tag ${body.trigger_tag}` : body.default_reply_mode ? ` · ${body.default_reply_mode}` : '';
  return `${tr}${where}${kw}${extra}`;
};

/** { start, ticks } of an automation body (or the object makeAutomation returned): what it really has on. */
export function settingsOf(t, a) {
  const body = a?.body || a || {};
  const s = body.steps || {};
  const msgs = s.messages || [];
  const isComment = ['comment', 'ad_comment'].includes(body.trigger_type);
  const ticks = [
    ['Public reply', isComment && body.is_public_reply_enabled ? 1 : 0],
    ['Opening DM', s.hello?.on ? 1 : 0],
    ['Ask to follow', s.follow?.on ? 1 : 0],
    ['Ask for email', s.email?.on ? 1 : 0],
    ['Ask for phone', s.phone?.on ? 1 : 0],
    [`Messages (${msgs.length})`, msgs.length ? 1 : 0],
    ['Tags', s.tags?.on ? 1 : 0],
    ['Hide comment', isComment && body.is_hide_comment_after_direct_message_enabled ? 1 : 0],
    ['Reply like a person', body.is_reply_like_person_enabled ? 1 : 0],
  ];
  return { start: startText(t, body), ticks };
}

/** t.settings for one or more automations this case made (each a makeAutomation result or a body). */
export function useSettings(t, autos, note) {
  const list = (Array.isArray(autos) ? autos : [autos]).filter(Boolean).map((a) => settingsOf(t, a));
  if (!list.length) return;
  const one = list[0];
  t.settings({ start: list.map((x) => x.start).join(' + '), ticks: one.ticks, note: [list.length > 1 ? `${list.length} automations; ticks of the first` : null, note].filter(Boolean).join(' · ') || undefined });
}

/**
 * t.settings for one of the 3 base automations (setup.js): 'guide' (TI comment guide: read from meepzo-be, so the
 * ticks are what it really has), 'price' (TI DM price) or 'sale' (TI story sale).
 */
export async function baseSettings(t, which, note) {
  if (which === 'guide') {
    const st = await guideSteps(t);
    t.settings({
      start: 'Comment on the GUIDE post · Keyword: guide',
      ticks: [['Public reply', 1], ['Opening DM', st.hello ? 1 : 0], ['Ask to follow', st.follow ? 1 : 0], ['Ask for email', st.email ? 1 : 0], ['Ask for phone', st.phone ? 1 : 0], ['Messages (1)', 1], ['Tags', 0], ['Hide comment', 0], ['Reply like a person', 0]],
      note: ['base automation "TI comment guide"', note].filter(Boolean).join(' · '),
    });
    return st;
  }
  const start = which === 'price' ? 'DM keyword · Keyword: price' : 'Story reply · Keyword: sale';
  t.settings({
    start,
    ticks: [['Public reply', 0], ['Opening DM', 0], ['Ask to follow', 0], ['Ask for email', 0], ['Ask for phone', 0], ['Messages (1)', 1], ['Tags', 0], ['Hide comment', 0], ['Reply like a person', 0]],
    note: [`base automation "${which === 'price' ? 'TI DM price' : 'TI story sale'}"`, note].filter(Boolean).join(' · '),
  });
  return null;
}

/* ================================================================== */
/* 10. fake helpers                                                      */
/* ================================================================== */

/** One call row of this lane by id (checks parsed), or null. */
export function callById(t, id) {
  if (id == null) return null;
  const c = t.ctx.db.prepare('SELECT * FROM calls WHERE id = ?').get(id);
  return c ? { ...c, checks: typeof c.checks === 'string' ? JSON.parse(c.checks || '[]') : c.checks || [] } : null;
}

/** A call row's answer, read from its response text: { status, contentType, body }. */
export function responseOf(call) {
  const text = String(call?.response || '');
  const m = /^HTTP (\d+)/.exec(text);
  const ct = /^content-type:\s*(.+)$/im.exec(text);
  const i = text.indexOf('\n\n');
  return { status: m ? Number(m[1]) : call?.status ?? null, contentType: ct ? ct[1].trim() : null, body: i >= 0 ? text.slice(i + 2) : '' };
}

/** The JSON body the fake sent in a logged call (the text after the headers), or null. */
export function requestBodyOf(call) {
  const text = String(call?.request || '');
  const i = text.indexOf('\n\n');
  if (i < 0) return null;
  try {
    return JSON.parse(text.slice(i + 2));
  } catch {
    return null;
  }
}

/** The webhook call row of a t.act result (its call_id), with its answer: { call, ...responseOf }. */
export function actCall(t, r) {
  const call = callById(t, r?.call_id);
  return { call, ...responseOf(call) };
}

/** Adds the 3 checks of meepzo-be's answer to a fake action's webhook (200, text/plain; charset=utf-8, OK). */
export function expectActOk(t, r, label = 'The webhook') {
  const a = actCall(t, r);
  return expectOk(t, { status: a.status, headers: { 'content-type': a.contentType }, text: a.body.trim() === 'OK' ? 'OK' : a.body }, label);
}

/** Starts a Live on the fake (ended when the case ends). Returns the live row. */
export async function startLive(t, title) {
  const r = await t.fakeApi('POST', '/test/live', { on: true, title: title || `TI ${t.def?.id || ''} Live` });
  onEnd(t, () => t.fakeApi('POST', '/test/live', { on: false }).catch(() => {}));
  return r.live || r;
}

/** Makes an ad on the fake (for ad comments and ad DMs). Returns the ad row. */
export async function newAd(t, post) {
  const r = await t.fakeApi('POST', '/test/ads', { post_id: post ? mediaIdOf(t, post) : undefined, name: `TI ${t.def?.id || ''} ad` });
  return r.ad || r;
}

/**
 * Makes the app send a DM to this user (the user DMs "price", the base automation "TI DM price" answers) and returns
 * { message (the fake's row of the app's DM; its id is Meta's mid), calls }. A check that it came.
 */
export async function appDmTo(t, user, { text = 'price', timeout = 120_000 } = {}) {
  const since = t.lastCallId();
  await t.act('dm', { user, text });
  const cs = await waitUser(t, user, since, (x) => dmsOf(x).some((c) => c.status === 200), timeout);
  t.expect(`The app sent @${user.username} a DM (the "${text}" answer, B11 200)`, statuses(dmsOf(cs)), dmsOf(cs).some((c) => c.status === 200));
  const message = t.ctx.db.prepare("SELECT * FROM messages WHERE user_id = ? AND sender = 'app' ORDER BY created_at DESC, rowid DESC LIMIT 1").get(String(user.id));
  return { message, calls: cs };
}

/** A user in ANOTHER world (another fake account), made by name (for cases that use two accounts). */
export function userInWorld(world, username) {
  return world.ctx.userByName(username) || addUser(world.ctx, { username, follows: false });
}

/* ================================================================== */
/* 11. results                                                           */
/* ================================================================== */

/** "kind status/skip" per row, for a check's got. */
export const evText = (rows) => (rows || []).map((e) => `${e.event_key} → ${e.event_kind} ${e.status}${e.skip_reason ? `/${e.skip_reason}` : ''}${e.contact_instagram_user_id ? ` contact ${e.contact_instagram_user_id}` : ' no contact'}${e.intake_group ? ` [${e.intake_group}]` : ''}`).join(' · ') || 'none';

/**
 * One check that a row has these values. want: { column: value } (value null = NULL; a function = a test).
 * got shows the row's values of those columns. Returns pass.
 */
export function expectFields(t, label, row, want) {
  if (!row) return t.expect(label, 'no row', false);
  const bad = [];
  const shown = [];
  for (const [k, v] of Object.entries(want)) {
    const have = row[k];
    const ok = typeof v === 'function' ? !!v(have, row) : v === null ? have == null : String(have) === String(v);
    shown.push(`${k}=${have == null ? 'NULL' : typeof have === 'object' ? JSON.stringify(have) : have}`);
    if (!ok) bad.push(k);
  }
  return t.expect(label, `${shown.join(', ')}${bad.length ? `  (differs: ${bad.join(', ')})` : ''}`, bad.length === 0);
}

/** Ends the case not_possible with this reason ONLY when every check so far passed (a failed check keeps the fail). */
export function notPossibleIfPassed(t, reason) {
  if (t.checks.length && t.checks.every((c) => c.pass)) t.notPossible(reason);
  t.log(`Not covered (needs more than the fake can do now): ${reason}`);
}
