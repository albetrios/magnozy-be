// Sizes and time limits of the bulk cases, in one place (the case runner, bulk-a.js and bulk-l.js use it).
//
// Sizes: a bulk case has `small` and `big` (bulk-a … bulk-f: def.small / def.big; bulk-g … bulk-k:
// def.options.small / def.options.big). A batch with `big: true` uses small merged with big (the UI-only
// fields `note` and `bigNote` left out); otherwise small.
//
// magnozy-be's pace (magnozy-be instagram-sending.constants.ts:19-28, instagram-account-settings.serializer.ts
// resolveInstagramEffectiveLimits): opening DMs (private replies to comments) of ONE account go in boxes of
// 3600 ÷ the account's opening hour limit seconds. The limit is the owner's `opening_hour_limit` (1–700) when
// set, else 150 an hour for an account connected less than 7 days ago, else 600. The 1.5 s gap
// (SLOW_LANE_SETTINGS.minimumGapMilliseconds) is only a floor. Other DMs (follow, email, phone, final) are
// counted at 1.5 s each, to be safe.
import * as magnozy from './magnozy.js';

export const NEW_ACCOUNT_HOUR_LIMIT = 150;
export const OPENING_HOUR_LIMIT_DEFAULT = 600;
export const NEW_ACCOUNT_DAYS = 7;
/** magnozy-be's floor between two DMs of one account (seconds). */
export const FLOOR_GAP_SEC = 1.5;
/** The fake's highest bulk step time limit (server.js bulkSettings: 10–86400 s). */
const STEP_TIMEOUT_MAX = 86_400;
const MIN = 60_000;
const DAY = 86_400_000;
const UI_ONLY = ['note', 'bigNote'];
const SPEED_KEYS = ['per_second', 'per_minute', 'per_hour'];
const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));

/* ---------------- sizes ---------------- */

/**
 * small merged with big (a shallow merge: big's keys win, nested objects like steps are replaced whole;
 * a key big sets to null is removed, e.g. speed: null = no speed shape). UI-only fields are dropped. When big names a speed, small's other speeds are dropped (the fake takes
 * one speed only). confirm: true is set when the run starts more than 500 users (the fake asks for it).
 */
export function mergeBig(small = {}, big = {}) {
  const b = copy(big) || {};
  for (const k of UI_ONLY) delete b[k];
  const out = { ...(copy(small) || {}), ...b };
  for (const [k, v] of Object.entries(b)) if (v === null) delete out[k];
  if (SPEED_KEYS.some((k) => b[k] != null)) for (const k of SPEED_KEYS) if (b[k] == null) delete out[k];
  for (const k of UI_ONLY) delete out[k];
  if (usersOf(out) > 500 || out.long?.durationHours > 0) out.confirm = true;
  return out;
}

/** The small size of a case definition (bulk-a…f: def.small; bulk-g…k: def.options.small), or null. */
export const smallSizeOf = (def) => def?.small ?? def?.options?.small ?? null;
/** The raw big size of a case definition, or null. */
export const rawBigOf = (def) => def?.big ?? def?.options?.big ?? null;
/** small merged with big (see mergeBig), or null when the case has no big size. */
export function bigSizeOf(def) {
  const b = rawBigOf(def);
  return b ? mergeBig(smallSizeOf(def) || {}, b) : null;
}
/** The size a run uses: { size, big } — big only when the batch said big: true and the case has one. */
export function sizeFor(def, big) {
  const b = big === true ? bigSizeOf(def) : null;
  if (b) return { size: b, big: true };
  return { size: copy(smallSizeOf(def) || {}), big: false };
}

/* ---------------- the numbers of one bulk setting ---------------- */

/** Users a second (per_second | per_minute | per_hour; default 1). */
export function perSecondOf(o = {}) {
  if (o.per_second != null) return Number(o.per_second) || 1;
  if (o.per_minute != null) return (Number(o.per_minute) || 60) / 60;
  if (o.per_hour != null) return (Number(o.per_hour) || 3600) / 3600;
  return 1;
}
/** Users the run starts (a long run: hours × speed). */
export function usersOf(o = {}) {
  if (o.long?.durationHours > 0) return Math.ceil(o.long.durationHours * 3600 * perSecondOf(o)) + 1;
  return Number(o.users ?? 10) || 0;
}
/** Seconds until the last user has started. */
export function arrivalSec(o = {}) {
  if (o.long?.durationHours > 0) return o.long.durationHours * 3600;
  const n = usersOf(o);
  const sp = o.speed;
  if (sp && sp.mode === 'burst' && sp.burstAtSec != null && sp.burstRate) {
    const before = Math.min(n, (sp.from ?? perSecondOf(o)) * sp.burstAtSec);
    return (before >= n ? n / (sp.from ?? perSecondOf(o)) : sp.burstAtSec + (n - before) / sp.burstRate);
  }
  return n / perSecondOf(o);
}
const share = (v) => (v === 'off' ? 0 : v === 'half' ? 0.5 : 1);
/** Share of users who start with a comment (only they get a private reply: the slow lane). */
export function commentShare(o = {}) {
  if (String(o.start || 'comment') === 'dm') return 0;
  const tr = o.triggers || null;
  if (!tr) return 1;
  if (tr.comment != null) return Math.max(0, Math.min(100, Number(tr.comment))) / 100;
  const other = Object.entries(tr).filter(([k]) => k !== 'comment').reduce((a, [, v]) => a + (Number(v) || 0), 0);
  return Math.max(0, 100 - other) / 100;
}
/** Opening DMs on the slow lane (private replies): comment users with the opening step, repeat comments counted. */
export function slowOpenings(o = {}) {
  const st = o.steps || {};
  const open = st.opening === undefined ? 1 : share(st.opening);
  const re = o.reuse;
  const reuseF = re && re.percent ? 1 + (re.percent / 100) * (((Number(re.timesMin) || 1) + (Number(re.timesMax) || 1)) / 2 - 1) : 1;
  return usersOf(o) * commentShare(o) * open * reuseF;
}
/** Other DMs (fast lane): follow, email, phone, the final DM, and the opening DM of users who did not comment. */
export function fastDms(o = {}) {
  const st = o.steps || {};
  const open = st.opening === undefined ? 1 : share(st.opening);
  const per = (st.follow ? share(st.follow) : 0) + (st.email ? share(st.email) : 0) + (st.phone ? share(st.phone) : 0) + 1 + (1 - commentShare(o)) * open;
  return usersOf(o) * per;
}
/** The longest tap delay (seconds) of tap_delay "MIN-MAX" or { min, max }. */
function tapMaxSec(o = {}) {
  const td = o.tap_delay;
  if (td == null || td === 'off' || td === '') return 0;
  if (typeof td === 'object') return Number(td.max) || 0;
  const [a, b] = String(td).split('-').map(Number);
  return Number.isFinite(b) ? b : Number.isFinite(a) ? a : 0;
}
/** Seconds between two opening DMs of one account at this opening hour limit (never under the 1.5 s floor). */
export const openingGapSec = (limit) => Math.max(FLOOR_GAP_SEC, 3600 / Math.max(1, Number(limit) || NEW_ACCOUNT_HOUR_LIMIT));

/**
 * About how long one bulk run takes (seconds) on an account with this opening hour limit. The user stream,
 * the slow lane (openings × box) and the other DMs (× 1.5 s, to be safe) go side by side, so:
 * max(arrivals, slow lane, other DMs) + the longest tap delay + 60 s. Returns { sec, arrival, slow, fast, gap }.
 */
export function needSec(o = {}, openingLimit = NEW_ACCOUNT_HOUR_LIMIT) {
  const gap = openingGapSec(openingLimit);
  const arrival = arrivalSec(o);
  const slow = slowOpenings(o) * gap;
  const fast = fastDms(o) * FLOOR_GAP_SEC;
  const sec = Math.max(arrival, slow, fast) + tapMaxSec(o) + 60;
  return { sec: Math.ceil(sec), arrival: Math.round(arrival), slow: Math.round(slow), fast: Math.round(fast), gap: Math.round(gap * 100) / 100 };
}

/**
 * The case time limit (ms) for this size: never under base (the case's own timeoutMs).
 * (need × 1.5 + 10 min), see needSec.
 */
export function caseLimitMs(o, openingLimit, base = 10 * MIN, lanes = 0) {
  const n = needSec(o, openingLimit);
  // Same load margin as the step floor: with 8+ lanes at once one local magnozy-be worker sends slower than its box
  // (5 Dec: ~7.9 s instead of 5.14 s per opening DM), so TB-1 hit a 1.5× limit while still sending.
  return Math.max(base, Math.ceil((n.sec * loadMargin(lanes) + 600) * 1000));
}

/**
 * The longest wait (seconds) of one user for her opening DM: when the openings come faster than magnozy-be's
 * box (openings × box > arrivals), a queue builds and magnozy-be sends the newest comment first, so the oldest
 * user may wait for the whole queue (openings × box). Else the queue stays short: about 3 boxes.
 */
export function openingWaitSec(o = {}, openingLimit = NEW_ACCOUNT_HOUR_LIMIT) {
  const gap = openingGapSec(openingLimit);
  const slow = slowOpenings(o) * gap;
  return slow > arrivalSec(o) ? slow : slowOpenings(o) > 0 ? 3 * gap : 0;
}

/**
 * The wait for an opening DM the step floor covers: openingWaitSec, or with fullQueue (the big size, not a long
 * run) the whole slow-lane queue (every comment user's opening DM × the box) even when the users come slower
 * than the box: with many lanes at once magnozy-be sends slower than its limit, so a queue builds anyway.
 */
export const floorWaitSec = (o = {}, openingLimit = NEW_ACCOUNT_HOUR_LIMIT, { fullQueue = false } = {}) =>
  fullQueue && !(o.long?.durationHours > 0) ? Math.max(openingWaitSec(o, openingLimit), slowOpenings(o) * openingGapSec(openingLimit)) : openingWaitSec(o, openingLimit);

/** From this many lanes (accounts) at once, magnozy-be's one worker sends clearly slower than its box (TB-43, 4 Dec: ~7.9 s, not 5.14 s). */
export const MANY_LANES = 8;
/** The load margin of the step floor: 2× with MANY_LANES+ lanes at once, else 1.5×. */
// F26 (5 Dec, R5): with 9 big lanes the local worker sent TB-42's comment-DMs at ~307/h (496 in 97 min) against a
// 700/h box = 2.3× slower, so a 2× margin stopped users while magnozy-be was still sending. 3× from 8 lanes.
// Patience only: no check reads the time limit; a user still fails if magnozy-be stops making progress.
export const loadMargin = (lanes) => ((Number(lanes) || 0) >= MANY_LANES ? 3 : 1.5);

/**
 * The known outage (seconds) a case makes on purpose while its bulk runs, from its size's `case` options
 * (lib/cases: bulkOf strips them before the bulk starts, so the runner reads them from the size):
 * `outageSec` when the case says it; else an account problem (`problem`, e.g. TB-43's token switch) stops
 * sending for `waitSec` until the reconnect; else a disconnect stops it for `downSec`. Errors on only a part
 * of the calls (`percent` < 100, e.g. TB-47's bad gateway) are no full outage: 0.
 */
export function outageSecOf(c = {}) {
  if (!c || typeof c !== 'object') return 0;
  if (Number(c.outageSec) > 0) return Number(c.outageSec);
  if (c.problem && Number(c.waitSec) > 0) return Number(c.waitSec);
  if (Number(c.downSec) > 0) return Number(c.downSec);
  return 0;
}

/**
 * The bulk's own step time limit (`timeout`, seconds) must cover magnozy-be's opening queue (floorWaitSec).
 * Floor = (that wait + 60 s + the case's known outage, opts.outageSec) × the load margin (opts.lanes: lanes
 * running at once; 2× from MANY_LANES, else 1.5×). Never lower than the setting; 'off' stays off.
 * Returns { timeout, raised, floor, margin, outageSec }.
 */
export function stepTimeoutFloor(o = {}, openingLimit = NEW_ACCOUNT_HOUR_LIMIT, opts = {}) {
  const t = o.timeout;
  const margin = loadMargin(opts.lanes);
  const outageSec = Math.max(0, Number(opts.outageSec) || 0);
  if (t === 'off' || t === false || t === null) return { timeout: t, raised: false, floor: null, margin, outageSec };
  const set = t === undefined ? 120 : Number(t);
  const floor = Math.min(STEP_TIMEOUT_MAX, Math.ceil((floorWaitSec(o, openingLimit, opts) + 60 + outageSec) * margin));
  if (!(floor > set)) return { timeout: t, raised: false, floor, margin, outageSec };
  return { timeout: floor, raised: true, floor, margin, outageSec };
}

/**
 * The longest wait (seconds) for the LAST of n opening DMs that all wait at once (a batch: no arrival time),
 * with the same margin as the step floor: (n × box + 60 s) × 1.5. For waits a case does itself (bulk-a.js
 * waitDms with slow: true, e.g. TB-28's many_entries batch of comments).
 */
export const slowQueueSec = (n, openingLimit = NEW_ACCOUNT_HOUR_LIMIT) => Math.ceil(((Number(n) || 0) * openingGapSec(openingLimit) + 60) * 1.5);

/* ---------------- progress-based waits (lib/bulk-wait.js) ---------------- */

/** A wait of a big bulk case ends when magnozy-be made no progress for this long (then the check runs as before). */
export const PROGRESS_QUIET_MS = 5 * MIN;
/** Time kept free before the case time limit for what comes after a wait (the checks, group L, the proof). */
export const waitMarginMs = (limitMs) => Math.min(15 * MIN, Math.max(3 * MIN, Math.round((Number(limitMs) || 0) * 0.05)));
/**
 * The hard end of a progress-based wait: the case time limit (caseEndsAt, ms) minus waitMarginMs. Without a
 * known end (a case run outside the runner): 60 min from now.
 */
export function waitHardEndAt(caseEndsAt, limitMs) {
  if (!Number.isFinite(caseEndsAt)) return Date.now() + 60 * MIN;
  return caseEndsAt - waitMarginMs(limitMs);
}

/**
 * Bulk options with the step time limit raised to the floor (never lowered). opts.fullQueue: the big size (see
 * floorWaitSec); opts.outageSec: the case's known outage (outageSecOf); opts.lanes: lanes running at once
 * (loadMargin). Returns { options, note }.
 */
export function withStepFloor(options = {}, openingLimit = NEW_ACCOUNT_HOUR_LIMIT, source = '', opts = {}) {
  const f = stepTimeoutFloor(options, openingLimit, opts);
  if (!f.raised) return { options, note: null };
  const outage = f.outageSec ? ` + ${Math.round(f.outageSec)} s known outage of the case` : '';
  const why = f.margin === 2 ? ` (${opts.lanes} lanes at once: magnozy-be sends slower than its box under that load)` : '';
  const note = `Bulk step time limit raised from ${options.timeout ?? 120} s to ${f.timeout} s: the longest wait for an opening DM is about ${Math.round(floorWaitSec(options, openingLimit, opts))} s${opts.fullQueue ? ' (big size: the whole slow-lane queue)' : ''} (${Math.round(slowOpenings(options))} opening DMs on the slow lane, one per ${Math.round(openingGapSec(openingLimit) * 100) / 100} s at the opening hour limit ${openingLimit}${source ? `, ${source}` : ''}; + 60 s${outage}) × ${f.margin}${why}.`;
  return { options: { ...options, timeout: f.timeout }, note };
}

/* ---------------- magnozy-be (normal API, read only) ---------------- */

/**
 * The opening hour limit magnozy-be uses now for one account (GET channel account → instagram.settings
 * .effective_limits.opening_hour_limit). Without it: the owner limit, else 150 (connected < 7 days, or unknown),
 * else 600. Never throws. Returns { limit, source }.
 */
export async function readOpeningLimit(env, token, igUserId) {
  try {
    const tok = token || (await magnozy.loginDemo(env, { allowSeed: false })).token;
    const a = await magnozy.readAccount(env, tok, String(igUserId));
    const s = a?.raw?.instagram?.settings || a?.raw?.settings || {};
    const eff = Number(s.effective_limits?.opening_hour_limit);
    if (eff > 0) return { limit: eff, source: 'magnozy-be effective_limits' };
    if (Number(s.opening_hour_limit) > 0) return { limit: Number(s.opening_hour_limit), source: 'owner opening_hour_limit' };
    const at = Date.parse(a?.raw?.connected_at || a?.raw?.instagram?.connected_at || '');
    if (at && Date.now() - at >= NEW_ACCOUNT_DAYS * DAY) return { limit: OPENING_HOUR_LIMIT_DEFAULT, source: 'default (account connected 7+ days ago)' };
    return { limit: NEW_ACCOUNT_HOUR_LIMIT, source: at ? 'new account default (connected < 7 days)' : 'not readable: assumed a new account (150 an hour)' };
  } catch (error) {
    return { limit: NEW_ACCOUNT_HOUR_LIMIT, source: `not readable (${String(error?.message || error).slice(0, 80)}): assumed a new account (150 an hour)` };
  }
}

/* ---------------- starting a bulk run on the fake ---------------- */

/**
 * POST /test/bulk/start?account=… with a retry while the fake answers 409 "a bulk run is starting already"
 * (another lane is starting its run: the start takes a few seconds) or "an account switch is running".
 * At most waitMs. isStopped(): stop retrying. Returns { ok, status, json }.
 */
export async function postBulkStart(fakeUrl, account, body, { waitMs = 5 * MIN, isStopped = () => false } = {}) {
  const end = Date.now() + waitMs;
  for (;;) {
    let status = 0;
    let json = {};
    try {
      const r = await fetch(`${fakeUrl}/test/bulk/start?account=${encodeURIComponent(account)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
      status = r.status;
      json = await r.json().catch(() => ({}));
    } catch (e) {
      json = { error: e.message };
    }
    const busy = status === 409 && /starting already|account switch is running/i.test(String(json.error || ''));
    if (!busy || Date.now() >= end || isStopped()) return { ok: status >= 200 && status < 300, status, json };
    await new Promise((r) => setTimeout(r, 2000 + Math.floor(Math.random() * 1000)));
  }
}
