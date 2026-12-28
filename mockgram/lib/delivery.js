// "Act like real Meta" when the fake delivers webhooks: many events in one POST, many accounts in one POST,
// repeats, shuffle, delay, reorder, Meta-style retries, echo timing and old / resent events.
//
// Settings live in ctx.delivery (one world). Per call: sendWebhook(ctx, { ..., delivery: { ... } }).
//   echo:        'normal' | 'early' | 'late' | 'missing'   (echoLateMs: how late, default 5000)
//   repeat:      1..5      send the same bytes N times (TB-32)
//   shuffle:     true      mix the order of the items inside a batch
//   delayMs:     [min,max] wait a random time before each POST
//   reorder:     true      hold the next event, send the one after it first, then the held one (TB-31). One time only.
//   batch:       { size, waitMs, mode: 'one_entry' | 'many_entries' | 'separate', order: 'reverse' }
//                while on, events wait and go out together as one POST (TB-28, TB-29)
//   retry:       { on, speed }  resend like Meta when magnozy-be does not answer 200 (speed 60 = 1 min becomes 1 s)
//   bad_time:    'none' | 'missing' | 'text' | 'zero' | 'negative' | 'future' | 'ms_as_seconds' | 'seconds_as_ms'
//                breaks the times on purpose, LAST, right before the POST (after at_ms / withTime). future_ms: how far
//                ahead for 'future' (default 1 day). Echoes keep their real time. See applyBadTime below.
// With the defaults (echo normal, repeat 1, no batch, no delay, no reorder, retry off, bad_time none) sendWebhook works exactly as before.
//
// ECHO TIMING (for lib/graph.js, B11 send message / B12 public reply):
//   const t = echoTiming(ctx);   // { mode, before, delayMs, drop }
//   if (t.before) sendWebhook(ctx, { ...echo, echo: true });   // 'early': start the echo now, BEFORE the B11 answer goes back
//   else after = () => sendWebhook(ctx, { ...echo, echo: true }); // as today (300 ms after the answer)
// sendWebhook itself does the rest when echo:true: 'late' waits echoLateMs, 'missing' sends nothing (logs "echo dropped on purpose").
// graph.js may skip the echo when t.drop is true, but it does not have to: sendWebhook drops it anyway.
import { sleep } from './fake.js';
import { logNotSent, postWebhook, sendWebhook } from './webhooks.js';

export const DEFAULT_DELIVERY = {
  echo: 'normal',
  echoLateMs: 5000,
  repeat: 1,
  shuffle: false,
  delayMs: null,
  reorder: false,
  reorderWaitMs: 10_000,
  batch: null,
  retry: { on: false, speed: 1 },
  bad_time: null,
};
const ECHO_MODES = ['normal', 'early', 'late', 'missing'];
export const BAD_TIME_MODES = ['missing', 'text', 'zero', 'negative', 'future', 'ms_as_seconds', 'seconds_as_ms'];
const DAY_MS = 86_400_000;
const BATCH_MODES = ['one_entry', 'many_entries', 'separate'];
const MAX_MESSAGING_PER_ENTRY = 1000;

const MIN = 60_000;
const HOUR = 60 * MIN;
/** Meta's retry gaps: at once, then slower and slower, for up to 36 hours in all. */
export const RETRY_GAPS_MS = [0, 15_000, MIN, 5 * MIN, 15 * MIN, HOUR, 2 * HOUR, 4 * HOUR, 8 * HOUR, 8 * HOUR, 8 * HOUR];
export const RETRY_TOTAL_MS = 36 * HOUR;

/** Ready-made "old event" ages (TS-49: 9 days is past magnozy-be's 8-day limit). */
export const OLD_PRESETS = { hours_3: 3 * HOUR, hours_25: 25 * HOUR, days_7: 7 * 24 * HOUR, days_9: 9 * 24 * HOUR };

const nowOf = (ctx) => (typeof ctx.now === 'function' ? ctx.now() : Date.now());
const clampInt = (v, lo, hi, dflt) => {
  const n = Math.round(Number(v));
  return Number.isFinite(n) ? Math.max(lo, Math.min(hi, n)) : dflt;
};

/** Cleans one delivery settings object (missing fields get the defaults). Throws on bad values. */
export function normalizeDelivery(input = {}) {
  const d = { ...DEFAULT_DELIVERY, ...input };
  const out = {};
  if (!ECHO_MODES.includes(d.echo)) throw new Error(`echo must be one of ${ECHO_MODES.join(', ')}`);
  out.echo = d.echo;
  out.echoLateMs = clampInt(d.echoLateMs, 0, 10 * MIN, DEFAULT_DELIVERY.echoLateMs);
  out.repeat = clampInt(d.repeat, 1, 5, 1);
  out.shuffle = !!d.shuffle;
  if (d.delayMs == null || d.delayMs === false) out.delayMs = null;
  else {
    const pair = Array.isArray(d.delayMs) ? d.delayMs : [d.delayMs, d.delayMs];
    const a = clampInt(pair[0], 0, 10 * MIN, 0);
    const b = clampInt(pair[1] ?? pair[0], 0, 10 * MIN, a);
    out.delayMs = [Math.min(a, b), Math.max(a, b)];
  }
  out.reorder = !!d.reorder;
  out.reorderWaitMs = clampInt(d.reorderWaitMs, 0, 10 * MIN, DEFAULT_DELIVERY.reorderWaitMs);
  if (!d.batch) out.batch = null;
  else {
    const b = d.batch === true ? {} : d.batch;
    const mode = b.mode || 'one_entry';
    if (!BATCH_MODES.includes(mode)) throw new Error(`batch.mode must be one of ${BATCH_MODES.join(', ')}`);
    out.batch = { size: clampInt(b.size, 1, 5000, 10), waitMs: clampInt(b.waitMs, 0, 10 * MIN, 2000), mode, order: b.order === 'reverse' ? 'reverse' : 'normal', echoes: !!b.echoes };
  }
  const r = d.retry === true ? { on: true } : d.retry || {};
  out.retry = { on: !!r.on, speed: Math.max(1, Math.min(1_000_000, Number(r.speed) || 1)) };
  // bad_time: 'future' or { mode: 'future', future_ms }. 'none', '', null or false = no change.
  const bt = d.bad_time && typeof d.bad_time === 'object' ? d.bad_time : { mode: d.bad_time, future_ms: d.future_ms };
  const btMode = bt.mode == null || bt.mode === false || bt.mode === '' || bt.mode === 'none' ? null : String(bt.mode);
  if (btMode && !BAD_TIME_MODES.includes(btMode)) throw new Error(`bad_time must be one of none, ${BAD_TIME_MODES.join(', ')}`);
  out.bad_time = btMode;
  if (btMode === 'future') out.future_ms = clampInt(bt.future_ms ?? d.future_ms, 1000, 3650 * DAY_MS, DAY_MS);
  if (d.at_ms != null && d.at_ms !== '') out.at_ms = Number(d.at_ms);
  return out;
}

/** The settings for one call: the world's settings plus the per-call override. */
export function deliveryFor(ctx, override) {
  return normalizeDelivery({ ...(ctx.delivery || {}), ...(override || {}) });
}

/** Changes the world's settings (merge). reset:true goes back to the defaults. Returns the new settings. */
export function setDelivery(ctx, patch = {}) {
  const { reset, ...rest } = patch;
  const base = reset ? {} : ctx.delivery || {};
  const merged = { ...base, ...rest };
  if (rest.retry && typeof rest.retry === 'object') merged.retry = { ...(base.retry || {}), ...rest.retry };
  delete merged.at_ms; // event time is per call only
  const clean = normalizeDelivery(merged);
  delete clean.at_ms;
  ctx.delivery = clean;
  return clean;
}

/** F15: the retry a bulk case run uses: like real Meta (resend at once, then slower and slower, up to 36 h). */
export const BULK_META_RETRY = { on: true, speed: 1 };

/**
 * F15: turns Meta-style retry on for this world before a bulk case starts its run (case-runner.js t.bulk,
 * cases/bulk-l.js startOnWorld), so a 503 / no answer from magnozy-be is sent again like real Meta does.
 * A retry that is on already stays as it is (the case's own speed wins: TB-27, TB-33, TB-61–TB-64).
 * The case runner puts the world's delivery back at case end. Returns { changed, retry }.
 */
export function bulkRetryOn(ctx) {
  const now = deliveryFor(ctx).retry;
  if (now.on) return { changed: false, retry: now };
  return { changed: true, retry: setDelivery(ctx, { retry: { ...BULK_META_RETRY } }).retry };
}

/** For graph.js: should the echo go before the B11 answer? See the note at the top of this file. */
export function echoTiming(ctx, override) {
  const d = deliveryFor(ctx, override);
  return { mode: d.echo, before: d.echo === 'early', delayMs: d.echo === 'late' ? d.echoLateMs : 0, drop: d.echo === 'missing' };
}

// ---------------------------------------------------------------- time (old and resent webhooks)

const isMs = (v) => Number(v) >= 1e11;

/** Every timestamp in a payload: entry.time (s), messaging[].timestamp (ms), changes[].value.timestamp (s, or ms). */
function latestMs(payload) {
  let best = null;
  const see = (v, secondsUnlessBig) => {
    if (v == null || v === '' || !Number.isFinite(Number(v))) return;
    const ms = isMs(v) || !secondsUnlessBig ? Number(v) : Number(v) * 1000;
    if (best == null || ms > best) best = ms;
  };
  for (const e of payload.entry || []) {
    for (const m of e.messaging || []) see(m.timestamp, false);
    for (const m of e.standby || []) see(m.timestamp, false);
    for (const c of e.changes || []) see(c.value && c.value.timestamp, true);
  }
  if (best == null) for (const e of payload.entry || []) see(e.time, true);
  return best;
}

/** Moves one timestamp by deltaMs and keeps its unit (s or ms) and its type (number or string). */
function shiftOne(v, deltaMs, secondsUnlessBig) {
  if (v == null || v === '' || !Number.isFinite(Number(v))) return v;
  const ms = isMs(v) || !secondsUnlessBig;
  const n = ms ? Number(v) + deltaMs : Math.floor((Number(v) * 1000 + deltaMs) / 1000);
  return typeof v === 'string' ? String(n) : n;
}

/** Moves every timestamp in a webhook payload by deltaMs (keeps the gaps between items). Returns a new object. */
export function shiftTimes(payload, deltaMs) {
  const p = JSON.parse(JSON.stringify(payload));
  for (const e of p.entry || []) {
    if (e.time != null) e.time = shiftOne(e.time, deltaMs, true);
    for (const m of e.messaging || []) if (m.timestamp != null) m.timestamp = shiftOne(m.timestamp, deltaMs, false);
    for (const m of e.standby || []) if (m.timestamp != null) m.timestamp = shiftOne(m.timestamp, deltaMs, false);
    for (const c of e.changes || []) if (c.value && c.value.timestamp != null) c.value.timestamp = shiftOne(c.value.timestamp, deltaMs, true);
  }
  return p;
}

/**
 * The same payload as if it happened at "ms" (the newest item gets that time, the others keep their gaps).
 * Rules (MAGNOZY-FACTS): entry.time and changes value.timestamp in seconds, messaging timestamp in ms;
 * a value that was already ms (>= 1e11, like a DM sent as a change) stays ms.
 */
export function withTime(payload, ms) {
  const p = typeof payload === 'string' ? JSON.parse(payload) : payload;
  const latest = latestMs(p);
  if (latest == null) return JSON.parse(JSON.stringify(p));
  return shiftTimes(p, Math.round(Number(ms)) - latest);
}

// ---------------------------------------------------------------- bad times (on purpose)

const BAD_TIME_TEXT = {
  missing: 'entry.time and every timestamp removed',
  text: 'every time is the text "not-a-time"',
  zero: 'every time is 0',
  negative: 'every time is below zero',
  future: 'every time is in the future',
  ms_as_seconds: 'messaging timestamps in seconds (Meta sends ms there)',
  seconds_as_ms: 'entry.time and change timestamps in ms (Meta sends seconds there)',
};

/** The bad time of one delivery settings object: { mode, future_ms } or null. */
export function badTimeOf(d) {
  return d && d.bad_time ? { mode: d.bad_time, future_ms: d.future_ms ?? DAY_MS } : null;
}
const withBadTime = (d, bt) => ({ ...d, bad_time: bt ? bt.mode : null, future_ms: bt ? bt.future_ms : undefined });
const sameBadTime = (a, b) => (a ? `${a.mode}|${a.future_ms}` : '') === (b ? `${b.mode}|${b.future_ms}` : '');

/**
 * Breaks one time field. unit: 's' or 'ms' (what Meta puts there). Only a field that is there is changed.
 * Every mode can run twice with the same result (a value already in the "wrong" unit is left as it is).
 */
function breakTime(obj, key, unit, bt, nowMs) {
  if (!obj || typeof obj !== 'object' || !Object.hasOwn(obj, key)) return;
  const v = obj[key];
  const n = Number(v);
  const keep = (x) => (typeof v === 'string' ? String(x) : x); // a string time stays a string
  switch (bt.mode) {
    case 'missing':
      delete obj[key];
      return;
    case 'text':
      obj[key] = 'not-a-time';
      return;
    case 'zero':
      obj[key] = keep(0);
      return;
    case 'negative':
      obj[key] = keep(Number.isFinite(n) && n !== 0 ? -Math.abs(n) : unit === 'ms' ? -nowMs : -Math.floor(nowMs / 1000));
      return;
    case 'future': {
      const t = nowMs + bt.future_ms;
      obj[key] = keep(unit === 'ms' ? t : Math.floor(t / 1000));
      return;
    }
    case 'ms_as_seconds':
      if (unit === 'ms' && Number.isFinite(n) && isMs(n)) obj[key] = keep(Math.floor(n / 1000));
      return;
    case 'seconds_as_ms':
      if (unit === 's' && Number.isFinite(n) && n !== 0 && !isMs(Math.abs(n))) obj[key] = keep(n * 1000);
      return;
    default:
  }
}

/**
 * Breaks the times of a webhook body (a JSON string) on purpose. bt = { mode, future_ms }.
 * Where Meta puts times: entry.time (s), messaging[] / standby[] timestamp (ms), changes[].value.timestamp
 * (s; ms for a DM sent as a change, field messages). Returns { body, note } (note: one line for the call log).
 */
export function applyBadTime(body, bt, nowMs = Date.now()) {
  if (!bt) return { body, note: null };
  let p;
  try {
    p = JSON.parse(body);
  } catch {
    return { body, note: `Bad time ${bt.mode} not applied: the body is not JSON` };
  }
  if (!p || !Array.isArray(p.entry)) return { body, note: `Bad time ${bt.mode} not applied: the body has no entry list` };
  for (const e of p.entry) {
    if (!e || typeof e !== 'object') continue;
    breakTime(e, 'time', 's', bt, nowMs);
    for (const list of [e.messaging, e.standby]) for (const m of Array.isArray(list) ? list : []) breakTime(m, 'timestamp', 'ms', bt, nowMs);
    for (const c of Array.isArray(e.changes) ? e.changes : []) {
      const v = c && c.value;
      if (v && typeof v === 'object') breakTime(v, 'timestamp', c.field === 'messages' || isMs(Math.abs(Number(v.timestamp))) ? 'ms' : 's', bt, nowMs);
    }
  }
  const ahead = bt.mode === 'future' ? ` (${Math.round(bt.future_ms / 60_000)} min ahead)` : '';
  return { body: JSON.stringify(p), note: `Bad time on purpose: ${bt.mode}, ${BAD_TIME_TEXT[bt.mode]}${ahead}` };
}

/**
 * The bad time for one packed POST of queued items (batch, multi). Every item the same (or no item says) →
 * once on the whole POST: { whole }. Mixed → each item gets its own before packing: fix(items), whole null
 * (entry.time then comes from the packing: the first item's entry time, or the batch time when removed).
 */
function packBadTime(things, fallback, nowMs) {
  const tagged = things.filter((t) => t && typeof t === 'object' && Object.hasOwn(t, 'badTime'));
  if (!tagged.length) return { whole: fallback, fix: (list) => list, note: null };
  if (tagged.length === things.length && tagged.every((t) => sameBadTime(t.badTime, tagged[0].badTime))) return { whole: tagged[0].badTime, fix: (list) => list, note: null };
  const broken = tagged.filter((t) => t.badTime);
  return {
    whole: null,
    fix: (list) => list.map((t) => (t && t.badTime && typeof t.body === 'string' ? { ...t, body: applyBadTime(t.body, t.badTime, nowMs).body } : t)),
    note: broken.length ? `Bad time on purpose for ${broken.length} of ${things.length} events (${[...new Set(broken.map((t) => t.badTime.mode))].join(', ')})` : null,
  };
}

/** The time for an "old" event: { hours } or { days } or { preset: 'hours_3' | 'days_9' | ... } before the fake's now. */
export function oldTime(ctx, { hours, days, minutes, preset } = {}) {
  let back = 0;
  if (preset) {
    if (!OLD_PRESETS[preset]) throw new Error(`preset must be one of ${Object.keys(OLD_PRESETS).join(', ')}`);
    back = OLD_PRESETS[preset];
  } else back = (Number(days) || 0) * 24 * HOUR + (Number(hours) || 0) * HOUR + (Number(minutes) || 0) * MIN;
  if (!(back > 0)) throw new Error('Say how old: hours, days, minutes or preset.');
  return nowOf(ctx) - back;
}

/** TS-50: sends the last webhook again with every timestamp moved to now (same ids, new times). */
export async function resendWithNewTime(ctx, { summary, delivery } = {}) {
  if (!ctx.lastWebhookRaw) return { sent: false, why: 'No webhook was sent yet.' };
  const payload = withTime(JSON.parse(ctx.lastWebhookRaw), nowOf(ctx));
  return sendWebhook(ctx, { payload, summary: summary || 'the last webhook again, all times moved to now', delivery });
}

// ---------------------------------------------------------------- packing items into entries

/**
 * Turns anything into pieces { accountId, time, kind: 'messaging' | 'changes' | 'standby', item }.
 * Accepts a whole payload { object, entry }, an entry { id?, time?, messaging?, changes?, standby? },
 * a change { field, value } or a messaging item { sender, recipient, timestamp, message | postback | ... }.
 */
export function toPieces(things, accountId, timeSec) {
  const out = [];
  const add = (x, acc, time) => {
    if (x == null) return;
    if (typeof x === 'string') return add(JSON.parse(x), acc, time);
    if (x.payload && !x.entry && !x.field && !x.sender) return add(x.payload, acc, time); // a queued item
    if (typeof x.body === 'string' && !x.entry && !x.field && !x.sender) return add(x.body, acc, time); // a queued sendWebhook job
    if (Array.isArray(x.entry)) return x.entry.forEach((e) => add(e, acc, time));
    if (Array.isArray(x.messaging) || Array.isArray(x.changes) || Array.isArray(x.standby)) {
      const id = x.id || acc;
      const t = x.time ?? time;
      for (const m of x.messaging || []) out.push({ accountId: id, time: t, kind: 'messaging', item: m });
      for (const c of x.changes || []) out.push({ accountId: id, time: t, kind: 'changes', item: c });
      for (const m of x.standby || []) out.push({ accountId: id, time: t, kind: 'standby', item: m }); // Meta's standby channel
      return;
    }
    if (x.field && 'value' in x) return out.push({ accountId: acc, time, kind: 'changes', item: x });
    out.push({ accountId: acc, time, kind: 'messaging', item: x });
  };
  for (const t of things) add(t, accountId, timeSec);
  return out;
}

export function shuffled(list) {
  const a = list.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

/**
 * Packs pieces into entries. one_entry: Meta groups by account (messaging items together, up to 1000 per
 * entry; changes together; standby items together). many_entries: one entry per piece.
 */
export function packEntries(pieces, mode = 'one_entry') {
  if (mode === 'many_entries') return pieces.map((p) => ({ id: p.accountId, time: p.time, [p.kind]: [p.item] }));
  const entries = [];
  const open = new Map();
  for (const p of pieces) {
    const key = `${p.accountId}|${p.kind}`;
    let e = open.get(key);
    if (!e || (p.kind === 'messaging' && e.messaging.length >= MAX_MESSAGING_PER_ENTRY)) {
      e = { id: p.accountId, time: p.time, [p.kind]: [] };
      open.set(key, e);
      entries.push(e);
    }
    if (p.time > e.time) e.time = p.time;
    e[p.kind].push(p.item);
  }
  return entries;
}

// ---------------------------------------------------------------- sending

/** F15c: ids of the calls whose Meta retry chain ended delivered (kept for the life of the account context). */
function deliveredSet(ctx) {
  if (!ctx._retryDelivered) ctx._retryDelivered = new Set();
  return ctx._retryDelivered;
}
/** F15c: true when this call (a first try or a resend) belongs to a Meta retry chain that finally got 200. */
export function wasRetryDelivered(ctx, callId) {
  return callId != null && !!ctx._retryDelivered && ctx._retryDelivered.has(callId);
}

function retryState(ctx) {
  if (!ctx._retries) ctx._retries = { seq: 0, list: [] };
  return ctx._retries;
}

/**
 * Sends one body: delay, the POST, the repeats (same bytes), then a retry when magnozy-be did not answer 200.
 * job = { body, summary, tripId, userId, expect, echo, alsoLog, notes? }. Returns sendWebhook's shape.
 * d.bad_time breaks the times LAST, right before the POST; repeats, retries and lastWebhookRaw use the broken bytes.
 */
export async function deliverBody(ctx, job, d) {
  if (d.delayMs) {
    const [a, b] = d.delayMs;
    const wait = a + Math.floor(Math.random() * (b - a + 1));
    if (wait > 0) await sleep(wait);
  }
  const bt = job.echo ? null : badTimeOf(d); // echoes keep their real time (like at_ms)
  const notes = [...(job.notes || [])];
  if (bt) {
    const b = applyBadTime(job.body, bt, nowOf(ctx));
    job = { ...job, body: b.body, summary: `${job.summary} (bad time: ${bt.mode})` };
    if (b.note) notes.push(b.note);
  }
  if (notes.length) job = { ...job, notes };
  const bad = !!ctx.takeSwitch('webhook');
  const first = await postWebhook(ctx, { ...job, bad, summary: d.repeat > 1 ? `${job.summary} (copy 1 of ${d.repeat})` : job.summary });
  if (!job.echo) ctx.lastWebhookRaw = job.body;
  for (let i = 2; i <= d.repeat; i++) {
    await postWebhook(ctx, { ...job, headers: first.headers, bad, summary: `${job.summary} (copy ${i} of ${d.repeat}, same bytes)` });
  }
  if (d.retry.on && first.status !== 200) queueRetry(ctx, job, first, d);
  return { sent: true, status: first.status, text: first.text, callId: first.callId, expect: job.expect };
}

/** Meta keeps the failed POST (same bytes, same signature) and tries again later. */
function queueRetry(ctx, job, first, d) {
  const st = retryState(ctx);
  const r = {
    id: ++st.seq,
    summary: job.summary,
    body: job.body,
    headers: first.headers,
    tripId: job.tripId,
    userId: job.userId,
    speed: d.retry.speed,
    attempt: 0,
    firstAt: Date.now(),
    lastStatus: first.status || null,
    state: 'waiting',
    nextAt: null,
    timer: null,
    calls: [first.callId],
    listeners: [],
  };
  st.list.push(r);
  if (st.list.length > 200) st.list.splice(0, st.list.length - 200);
  scheduleRetry(ctx, r);
  return r;
}

function scheduleRetry(ctx, r) {
  const gap = RETRY_GAPS_MS[r.attempt];
  const usedMs = RETRY_GAPS_MS.slice(0, r.attempt + 1).reduce((s, g) => s + g, 0);
  if (gap == null || usedMs > RETRY_TOTAL_MS) {
    endRetry(r, 'gave_up');
    return;
  }
  const wait = Math.round(gap / r.speed);
  r.nextAt = Date.now() + wait;
  r.timer = setTimeout(() => runRetry(ctx, r).catch(() => {}), wait);
  if (r.timer.unref) r.timer.unref();
}

async function runRetry(ctx, r) {
  r.timer = null;
  if (r.state !== 'waiting') return;
  const acc = ctx.account();
  if (!acc.webhooks_on || acc.app_removed) {
    r.why = acc.app_removed ? 'the app was removed' : 'webhooks are off';
    endRetry(r, 'dropped');
    logNotSent(ctx, { body: r.body, summary: `Meta retry #${r.attempt + 1}: ${r.summary}`, tripId: r.tripId, userId: r.userId, why: acc.app_removed ? 'the app was removed' : 'webhooks are off' });
    return;
  }
  r.attempt += 1;
  const res = await postWebhook(ctx, { body: r.body, headers: r.headers, summary: `Meta retry #${r.attempt}: ${r.summary}`, tripId: r.tripId, userId: r.userId, retryNo: r.attempt });
  r.calls.push(res.callId);
  r.lastStatus = res.status || null;
  if (res.status === 200) {
    endRetry(r, 'delivered', ctx);
    return;
  }
  scheduleRetry(ctx, r);
}

/** What a listener of onRetryEnd gets. */
const endView = (r) => ({ id: r.id, state: r.state, attempts: r.attempt, lastStatus: r.lastStatus, why: r.why || null, callIds: r.calls.slice() });

/** One retry is over (delivered, gave_up, dropped or cancelled): tell its listeners once. */
function endRetry(r, state, ctx) {
  r.state = state;
  r.nextAt = null;
  // F15c: every call of a chain Meta finally delivered (200) — the first try and the failed resends.
  if (state === 'delivered' && ctx) for (const id of r.calls) if (id != null) deliveredSet(ctx).add(id);
  const list = r.listeners || [];
  r.listeners = [];
  for (const fn of list) {
    try {
      fn(endView(r));
    } catch {}
  }
}

/**
 * F15: calls fn({ state, attempts, lastStatus, why, callIds }) once when the Meta retry of the POST with this
 * call id ends: 'delivered' (a resend got 200), 'gave_up' (36 h of Meta's gaps, scaled by speed, all non-200),
 * 'dropped' (webhooks off / app removed meanwhile) or 'cancelled' (cancelRetries, e.g. at case end).
 * Already over: fn runs on the next tick. Returns false when no retry was queued for that call (retry off,
 * or an old one past the last 200 kept), so the caller knows Meta will NOT send it again.
 */
export function onRetryEnd(ctx, callId, fn) {
  if (callId == null) return false;
  const r = retryState(ctx).list.find((x) => x.calls[0] === callId);
  if (!r) return false;
  if (r.state !== 'waiting') setImmediate(() => fn(endView(r)));
  else (r.listeners ||= []).push(fn);
  return true;
}

/** What is waiting to be retried, and what was retried before. */
export function retryQueueState(ctx) {
  const st = retryState(ctx);
  const show = (r) => ({
    id: r.id,
    summary: r.summary,
    state: r.state,
    attempts: r.attempt,
    last_status: r.lastStatus,
    next_at: r.nextAt,
    next_in_ms: r.nextAt ? Math.max(0, r.nextAt - Date.now()) : null,
    speed: r.speed,
    first_at: r.firstAt,
    call_ids: r.calls,
  });
  return {
    waiting: st.list.filter((r) => r.state === 'waiting').map(show),
    finished: st.list.filter((r) => r.state !== 'waiting').map(show),
    gaps_ms: RETRY_GAPS_MS,
    total_ms: RETRY_TOTAL_MS,
  };
}

/** Stops every waiting retry. Returns how many were stopped. */
export function cancelRetries(ctx) {
  let n = 0;
  for (const r of retryState(ctx).list) {
    if (r.state !== 'waiting') continue;
    if (r.timer) clearTimeout(r.timer);
    r.timer = null;
    endRetry(r, 'cancelled');
    n++;
  }
  return n;
}

// ---------------------------------------------------------------- batch collector

function collector(ctx) {
  if (!ctx._collector) ctx._collector = { items: [], timer: null, opts: null, hook: null, expect: null };
  return ctx._collector;
}

function queueForBatch(ctx, job, d) {
  const c = collector(ctx);
  c.opts = d;
  return new Promise((resolve) => {
    c.items.push({ ...job, resolve });
    const size = c.expect ?? d.batch.size;
    if (c.items.length >= size) flushBatch(ctx);
    else if (!c.timer) {
      c.timer = setTimeout(() => flushBatch(ctx), d.batch.waitMs);
      if (c.timer.unref) c.timer.unref();
    }
  });
}

/** One fewer item will come (an action failed before it sent). Flushes when the rest are here. */
export function batchShrink(ctx) {
  const c = collector(ctx);
  if (c.expect == null) return;
  c.expect = Math.max(0, c.expect - 1);
  if (c.items.length && c.items.length >= c.expect) flushBatch(ctx);
}

/** Sends whatever the collector holds now. */
export async function flushBatch(ctx) {
  const c = collector(ctx);
  if (c.timer) clearTimeout(c.timer);
  c.timer = null;
  const items = c.items;
  c.items = [];
  if (!items.length) return;
  try {
    if (c.hook) await c.hook(ctx, items, c.opts);
    else await sendQueued(ctx, items, c.opts);
  } catch (error) {
    for (const it of items) it.resolve({ sent: false, status: null, callId: null, why: `batch failed: ${error.message}` });
  }
}

/** The normal batch flush: one POST (or one POST per item for mode "separate"). */
async function sendQueued(ctx, items, d) {
  let list = d.shuffle ? shuffled(items) : items;
  if (d.batch.mode === 'separate') {
    if (d.batch.order === 'reverse') list = list.slice().reverse();
    // Each POST gets its own item's bad time (a queued item carries it as badTime).
    for (const it of list) it.resolve(await deliverBody(ctx, it, Object.hasOwn(it, 'badTime') ? withBadTime(d, it.badTime) : d));
    return;
  }
  const bt = packBadTime(list, badTimeOf(d), nowOf(ctx));
  const r = await sendPieces(ctx, bt.fix(list), withBadTime(d, bt.whole), { mode: d.batch.mode, notes: bt.note ? [bt.note] : [] });
  for (const it of items) it.resolve({ ...r, expect: it.expect, batch: items.length });
}

/** Builds and sends one POST from queued items / pieces of one account. */
async function sendPieces(ctx, things, d, { mode, summary, tripId, notes } = {}) {
  const acc = ctx.account();
  let pieces = toPieces(things, acc.user_id, Math.floor(nowOf(ctx) / 1000));
  if (d.shuffle) pieces = shuffled(pieces);
  const body = JSON.stringify({ object: 'instagram', entry: packEntries(pieces, mode) });
  const first = things.find((t) => t && t.summary);
  const names = things.filter((t) => t && t.summary).map((t) => t.summary);
  const sum = summary || `${pieces.length} events in one POST (${mode}): ${names.slice(0, 5).join('; ')}${names.length > 5 ? '; …' : ''}`;
  return deliverBody(ctx, { body, summary: sum, tripId: tripId ?? (first && first.tripId), userId: first && first.userId, expect: 'stored', ...(notes && notes.length ? { notes } : {}) }, d);
}

/**
 * TB-28 / TB-29: many events in one POST for this account. items: payloads, entries, changes or messaging items.
 * opts: { mode: 'one_entry' | 'many_entries', shuffle, summary, tripId, delivery }.
 */
export async function sendBatch(ctx, items, opts = {}) {
  const d = deliveryFor(ctx, { ...(opts.delivery || {}), ...(opts.shuffle != null ? { shuffle: opts.shuffle } : {}) });
  const acc = ctx.account();
  if (!acc.webhooks_on || acc.app_removed) {
    const why = acc.app_removed ? 'the app was removed' : 'webhooks are off (connect first)';
    const body = JSON.stringify({ object: 'instagram', entry: packEntries(toPieces(items, acc.user_id, Math.floor(nowOf(ctx) / 1000)), opts.mode || 'one_entry') });
    const callId = logNotSent(ctx, { body, summary: opts.summary || `${items.length} events in one POST`, tripId: opts.tripId, why });
    return { sent: false, callId, why };
  }
  return sendPieces(ctx, items, d, { mode: opts.mode || 'one_entry', summary: opts.summary, tripId: opts.tripId });
}

/**
 * TB-30: one POST with entries for many accounts (all worlds share the app secret).
 * worlds: [world | ctx]; itemsByWorld: array in the same order, or { username: items }.
 * The call is logged in every world's call log. Retries (if on) are kept by the first world.
 */
export async function sendMultiAccount(worlds, itemsByWorld, opts = {}) {
  const ctxs = worlds.map((w) => (w && w.ctx ? w.ctx : w));
  const itemsFor = (c, i) => (Array.isArray(itemsByWorld) ? itemsByWorld[i] : itemsByWorld[c.account().username] || itemsByWorld[c.acct && c.acct.username]) || [];
  const on = [];
  const skipped = [];
  const lists = [];
  ctxs.forEach((c, i) => {
    const acc = c.account();
    const items = itemsFor(c, i);
    if (!items.length) return;
    if (!acc.webhooks_on || acc.app_removed) return skipped.push(`@${acc.username}`);
    on.push(c);
    lists.push({ c, acc, items });
  });
  if (!on.length) return { sent: false, callId: null, why: `no account can get webhooks${skipped.length ? ` (off: ${skipped.join(', ')})` : ''}` };
  const main = on[0];
  const d = deliveryFor(main, opts.delivery);
  // bad_time: the same for every item → once on the whole POST; mixed → per item before packing.
  const bt = packBadTime(lists.flatMap((x) => x.items), badTimeOf(d), nowOf(main));
  let pieces = [];
  for (const x of lists) pieces = pieces.concat(toPieces(bt.fix(x.items), x.acc.user_id, Math.floor(nowOf(x.c) / 1000)));
  if (d.shuffle) pieces = shuffled(pieces);
  const body = JSON.stringify({ object: 'instagram', entry: packEntries(pieces, opts.mode || 'one_entry') });
  const who = on.map((c) => `@${c.account().username}`).join(', ');
  const summary = opts.summary || `${pieces.length} events for ${on.length} accounts in one POST (${who})${skipped.length ? `, skipped (webhooks off): ${skipped.join(', ')}` : ''}`;
  const r = await deliverBody(main, { body, summary, tripId: opts.tripId, expect: 'stored', alsoLog: on.slice(1), ...(bt.note ? { notes: [bt.note] } : {}) }, withBadTime(d, bt.whole));
  return { ...r, accounts: on.map((c) => c.account().username), skipped };
}

// ---------------------------------------------------------------- the main path (called by sendWebhook)

/**
 * Everything sendWebhook does after the "webhooks off" check. job = { body, payload, summary, tripId,
 * userId, expect, echo }. d = deliveryFor(ctx, override).
 */
export async function deliver(ctx, job, d) {
  if (job.echo) {
    if (d.echo === 'missing') {
      const callId = logNotSent(ctx, { ...job, why: 'echo dropped on purpose', summary: `${job.summary} (echo dropped on purpose)`, plain: true });
      return { sent: false, status: null, callId, why: 'echo dropped on purpose', expect: job.expect };
    }
    if (d.echo === 'late' && d.echoLateMs > 0) await sleep(d.echoLateMs);
  }
  // A queued item keeps its own bad time (badTime); the batch POST applies it (sendQueued / sendMultiAccount).
  if (d.batch && (!job.echo || d.batch.echoes)) return queueForBatch(ctx, { ...job, badTime: job.echo ? null : badTimeOf(d) }, d);
  if (d.reorder && !ctx._held) return holdForReorder(ctx, job, d);
  const r = await deliverBody(ctx, job, d);
  await releaseHeld(ctx);
  return r;
}

/** TB-31: keeps this event back; the next one goes first. Answers at once (status null, held true). */
function holdForReorder(ctx, job, d) {
  if (ctx.delivery) ctx.delivery = { ...ctx.delivery, reorder: false }; // one time only
  const held = { job, d: { ...d, reorder: false }, timer: null };
  held.timer = setTimeout(() => releaseHeld(ctx).catch(() => {}), d.reorderWaitMs);
  if (held.timer.unref) held.timer.unref();
  held.done = new Promise((resolve) => (held.resolve = resolve));
  ctx._held = held;
  return { sent: true, status: null, callId: null, held: true, expect: job.expect, why: 'held back: sent after the next event' };
}

async function releaseHeld(ctx) {
  const h = ctx._held;
  if (!h) return;
  ctx._held = null;
  clearTimeout(h.timer);
  const r = await deliverBody(ctx, { ...h.job, summary: `${h.job.summary} (held back, sent after a later event)` }, h.d);
  h.resolve(r);
}

/** For callers that want the held event's real answer. */
export function heldEvent(ctx) {
  return ctx._held ? ctx._held.done : null;
}

/**
 * Runs fn() with the batch collector on (routes /test/batch and /test/multi). size = how many events to wait for.
 * hook (optional) gets the queued items instead of sending them.
 */
export async function withBatch(ctx, batch, fn, hook = null) {
  const before = ctx.delivery;
  const c = collector(ctx);
  ctx.delivery = { ...(before || {}), batch: { ...batch } };
  c.expect = batch.size;
  c.hook = hook;
  try {
    return await fn();
  } finally {
    await flushBatch(ctx);
    c.expect = null;
    c.hook = null;
    ctx.delivery = { ...(ctx.delivery || {}), batch: before && before.batch ? before.batch : null };
    if (!(before && before.batch)) delete ctx.delivery.batch;
  }
}
