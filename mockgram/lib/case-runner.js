// The case engine: runs test cases (lib/cases/*.js) on the fake, in parallel lanes, and writes a proof
// report for each one (lib/case-report.js). The full API is in CASE-API.md.
//
// Lanes: one lane per fake account that meepzo-be has connected right now (its own world: database,
// call log, error switches). A lane runs one case at a time, so a case owns its account while it runs.
//   lane 'any'          any free lane
//   lane 'bulk'         any free lane, one case per lane (so never two bulk runs on one account); bulk cases
//                       side by side on different accounts. Taken before 'any' cases, the longest first.
//   lane 'own-account'  the last lane, kept for them while any is left (when there are 2+ lanes); after the
//                       last one, that lane takes 'bulk' and 'any' cases too if its account is still connected
//   lane 'alone'        at the end, one by one, with no other lane running (group L, then group K, last)
// def.exclusive: two cases with the same key never run at the same time (e.g. 'meta-errors').
// With one connected account everything runs one by one, and each report says so.
import { EventEmitter } from 'node:events';
import { ActionError, addUser, createPosts, createStory, runAction, runOwnerAction } from './actions.js';
import * as fakeLib from './fake.js';
import * as meepzo from './meepzo.js';
import { bulkToCaseReport, checkYourselfOf, collectFromDb, finishCaseRun, readOnlySql, runQueries, standardQueries, startCaseRun, allLatest as allLatestForDeps } from './case-report.js';
import { loadCases } from './cases/index.js';
import { caseLimitMs, loadMargin, needSec, outageSecOf, postBulkStart, readOpeningLimit, sizeFor, withStepFloor } from './bulk-time.js';
import { settle, waitNotesText } from './bulk-wait.js';

/** A fake feature another helper adds is not there (yet). The case fails with "fake feature missing: …". */
export class FeatureMissing extends Error {
  constructor(what) {
    super(`fake feature missing: ${what}`);
    this.what = what;
  }
}
/** The case cannot run here (meepzo-be blocks it, a plan, …). Result not_possible with this reason. */
export class NotPossible extends Error {}
/** t.must(...) failed: stop the case, result fail. */
export class CheckFailed extends Error {}
/** The user pressed Stop. */
export class Stopped extends Error {}

const DAY = 86_400_000;
const TIMELINE_MAX = 200;
const DEFAULT_TIMEOUT = 10 * 60_000;
/** After a case: the longest wait for its bulk run to stop, before the lane takes the next case. */
const BULK_STOP_WAIT_MS = 60_000;
/** Before a case: the longest wait until sending on the lane's account is ready. Then the case runs anyway. */
export const READY_MAX_MS = 30 * 60_000;
/** While waiting: how often the runner asks again if sending is ready. */
const READY_EVERY_MS = 25_000;
const sleepRaw = (ms) => new Promise((r) => setTimeout(r, ms));
const firstLine = (e) => String((e && e.message) || e || 'error').split('\n')[0].slice(0, 400);
/** Waits for p, at most ms. Never throws. */
const within = (p, ms) =>
  new Promise((resolve) => {
    const tm = setTimeout(resolve, ms);
    const end = () => {
      clearTimeout(tm);
      resolve();
    };
    Promise.resolve(p).then(end, end);
  });

/* ---------------- bulk runs a case leaves behind ---------------- */

/** The worlds of this list that still have a bulk run going. */
const bulkGoing = (list) => list.filter((x) => x && x.bulk && x.bulk.isRunning());

/**
 * Stops the bulk runs of these worlds and waits until they have ended (at most BULK_STOP_WAIT_MS), so
 * the next case finds the account free. why: the start of the note ("The case hit its time limit").
 * show(text) puts a step on the lane. Returns a short note for the report, or null when none was going.
 */
export async function stopBulkRuns(list, why, show = () => {}) {
  const going = bulkGoing(list);
  if (!going.length) return null;
  const names = going.map((x) => `@${x.acct.username}`).join(', ');
  show(`stopping the bulk run on ${names}`);
  const t0 = Date.now();
  for (const x of going) {
    try {
      x.bulk.stop();
    } catch {}
  }
  // stop() does nothing while a run is "finishing" (writing its report): that one ends by itself.
  let left = bulkGoing(going);
  while (left.length && Date.now() - t0 < BULK_STOP_WAIT_MS) {
    await sleepRaw(500);
    left = bulkGoing(going);
  }
  const sec = Math.round((Date.now() - t0) / 1000);
  if (left.length) return `${why} while a bulk run was still going on ${names}: the runner stopped it, but it was still running after ${sec} s (stop it on the Bulk page).`;
  return `${why} while a bulk run was still going on ${names}: the runner stopped it (it ended after ${sec} s).`;
}

/* ---------------- is sending ready before a case? ---------------- */

/**
 * Read-only: what keeps sending on one account (by its Instagram id) from being ready. Rows:
 *   kind 'stop'       a send lane of the account in an error stop (stop_reason set)
 *   kind 'left_over'  DMs an earlier case left: still waiting or sending, 3–60 minutes old (older ones
 *                     are stuck and ignored), due within 30 minutes (or with no "not before" time)
 */
export const READY_SQL = `SELECT 'stop' AS kind, l.lane, l.stop_reason AS reason, l.stop_until, l.stop_error_code AS code, NULL::bigint AS n, NULL::timestamptz AS oldest
FROM app.instagram_send_lanes l JOIN app.channel_accounts ca ON ca.id = l.channel_account_id
WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked' AND l.stop_reason IS NOT NULL
UNION ALL
SELECT 'left_over' AS kind, m.lane, m.status AS reason, NULL, NULL, count(*) AS n, min(m.created_at) AS oldest
FROM app.instagram_outgoing_messages m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked'
  AND m.status IN ('waiting', 'sending')
  AND m.created_at < now() - interval '3 minutes' AND m.created_at > now() - interval '60 minutes'
  AND (m.not_before IS NULL OR m.not_before < now() + interval '30 minutes')
GROUP BY m.lane, m.status
ORDER BY 1, 2`;

/**
 * The READY_SQL rows as simple reasons. waitEnd: when the wait ends (ms).
 * hopeless = waiting cannot help: every stopped lane stays stopped past waitEnd (or until the owner
 * acts), and every left-over DM sits on such a lane.
 */
export function readyReasons(rows, waitEnd, now = Date.now()) {
  const clock = (ms) => new Date(ms).toTimeString().slice(0, 8);
  const reasons = [];
  const stuck = new Set();
  let canEnd = false;
  for (const r of rows || []) {
    if (r.kind !== 'stop') continue;
    const until = r.stop_until ? Date.parse(r.stop_until) : null;
    reasons.push(`the ${r.lane} lane is stopped (${r.reason}${r.code ? `, error ${r.code}` : ''}) ${until ? `until ${clock(until)}` : 'until the owner acts'}`);
    if (!until || until > waitEnd) stuck.add(r.lane);
    else canEnd = true;
  }
  for (const r of rows || []) {
    if (r.kind !== 'left_over') continue;
    const n = Number(r.n) || 0;
    const age = r.oldest ? Math.round((now - Date.parse(r.oldest)) / 60_000) : null;
    reasons.push(`${n} DM${n === 1 ? '' : 's'} still ${r.reason} on the ${r.lane} lane from an earlier case${age != null ? ` (oldest ${age} min old)` : ''}`);
    if (!stuck.has(r.lane)) canEnd = true;
  }
  return { reasons, hopeless: reasons.length > 0 && !canEnd };
}

/** The group K cases TB-61 … TB-64 stop or restart parts of the system: they run only after the user's yes (confirm: true). */
export const CONFIRM_CASES = new Set(['TB-61', 'TB-62', 'TB-63', 'TB-64']);

/**
 * One plan switch from meepzo-be's entitlements answer. meepzo-be puts them under
 * features.feature_switches (email_ask, phone_ask, …); an older answer had them right in features.
 */
export function featureOn(ent, key) {
  const f = ent?.features;
  return !!(f?.feature_switches?.[key] ?? f?.[key]);
}

/**
 * What each "needs" key means. Each returns null when it is satisfied, else the reason shown.
 * A key may carry a number: 'more_accounts:3'. nc = { lanes, yes:Set, confirm, ent(), guide() }.
 */
export const NEEDS = {
  pro_plan: async (nc) => {
    const ent = await nc.ent();
    if (featureOn(ent, 'email_ask') && featureOn(ent, 'phone_ask')) return null;
    if (!ent) return "Could not read the demo team's plan from meepzo-be (GET /api/v1/billing/entitlements).";
    return `Needs your yes: database change (the demo team's plan${ent?.plan?.name ? ` "${ent.plan.name}"` : ''} has no email and phone steps; a PRO plan is needed)`;
  },
  more_accounts: async (nc, n = 2) => (nc.lanes >= n ? null : `Needs your yes: database change (a plan with ${n} or more connected accounts; now ${nc.lanes} connected)`),
  creator_plan: async (nc) => planIs(await nc.ent(), /creator|studio/i, 'Creator'),
  studio_plan: async (nc) => planIs(await nc.ent(), /studio/i, 'Studio'),
  restart_test_copy: async (nc) => (nc.yes.has('restart_test_copy') ? null : 'Needs your yes: restart the test copy (node mockgram/start-meepzo.js), then run it again with your yes'),
  meepzo_flags: async (nc) => (nc.yes.has('meepzo_flags') ? null : "Needs your yes: restart the test copy with meepzo-be's test flags on"),
  // Flow list (14 Dec 2026, user's yes): time moves in magnozy_ti (POST /test/meepzo/move-time) and the 5 row changes.
  move_time: async (nc) => (nc.yes.has('move_time') ? null : 'Waits for the time-jump block (moves stored times in magnozy_ti).'),
  db_row_change: async (nc) => (nc.yes.has('db_row_change') ? null : 'Waits for the row-change block (changes one row in magnozy_ti, then puts it back).'),
  system_confirm: async (nc) => (nc.confirm ? null : 'WAIT'),
  manual: async () => 'MANUAL',
};
function planIs(ent, re, name) {
  if (ent?.plan?.name && re.test(ent.plan.name)) return null;
  return `Needs your yes: database change (the demo team is on ${ent?.plan?.name ? `"${ent.plan.name}"` : 'an unknown plan'}; this needs the ${name} plan)`;
}

/**
 * The time limit of one case run. def.timeoutMs (default 10 min) was set for the SMALL size. A bulk case
 * (list 'bulk') gets at least the time its size needs (lib/bulk-time.js caseLimitMs: (need × 1.5 + 10 min),
 * need = max(arrivals, slow-lane opening DMs × 3600 ÷ the account's opening hour limit) + other DMs × 1.5 s);
 * with big: true, def.bigTimeoutMs when the case sets it. def.timeoutFor(t) → ms: the case's own rule
 * (TB-27 waits for midnight UTC). Never lower than def.timeoutMs. Never throws.
 * Returns { ms, why } (why: a line for the report, or null when it is just def.timeoutMs).
 */
export async function caseTimeout(def, t, { env, userId, token = null } = {}) {
  const base = def.timeoutMs || DEFAULT_TIMEOUT;
  try {
    if (typeof def.timeoutFor === 'function') {
      const ms = Number(await def.timeoutFor(t));
      if (ms > 0) return { ms: Math.max(base, ms), why: `the case's own rule (timeoutFor): ${Math.round(Math.max(base, ms) / 60_000)} min` };
    }
    if (def.list !== 'bulk') return { ms: base, why: null };
    const { size, big } = sizeFor(def, t.big === true);
    if (big && Number(def.bigTimeoutMs) > 0) return { ms: Math.max(base, Number(def.bigTimeoutMs)), why: `big size: the case's bigTimeoutMs, ${Math.round(Math.max(base, def.bigTimeoutMs) / 60_000)} min` };
    if (!size || !Object.keys(size).length) return { ms: base, why: null };
    const ol = await readOpeningLimit(env, token, userId);
    const ms = caseLimitMs(size, ol.limit, base, t.parallelLanes || 0);
    const n = needSec(size, ol.limit);
    const why = `${big ? 'big' : 'small'} size needs about ${Math.round(n.sec / 60)} min (arrivals ${Math.round(n.arrival / 60)} min, opening DMs ${Math.round(n.slow / 60)} min at one per ${n.gap} s = opening hour limit ${ol.limit} from ${ol.source}, other DMs ${Math.round(n.fast / 60)} min) × ${loadMargin(t.parallelLanes || 0)} → time limit ${Math.round(ms / 60_000)} min (the case's own: ${Math.round(base / 60_000)} min)`;
    return { ms, why: ms > base || big ? why : null };
  } catch (error) {
    return { ms: base, why: `time limit: the case's own ${Math.round(base / 60_000)} min (the size rule failed: ${firstLine(error)})` };
  }
}

/** Checks a case's needs. Returns { result, reason } when it cannot run, else null. */
export async function checkNeeds(def, nc) {
  if (def.blocked) return { result: 'not_possible', reason: def.blocked };
  // Flow list (14 Dec 2026): a test runs only after every test it depends on passed (their latest result).
  if (Array.isArray(def.dependsOn) && def.dependsOn.length) {
    const latest = allLatestForDeps();
    const bad = def.dependsOn.filter((id) => latest[id]?.result !== 'pass').map((id) => `${id} (${latest[id]?.result || 'not run yet'})`);
    if (bad.length) return { result: 'not_run', reason: `Blocked: needs ${bad.join(', ')} to pass first.` };
  }
  // Restart block: the case needs the test copy in a special mode; the run passes it as yes 'mode:<restartMode>'.
  if (def.restartMode && !nc.yes.has(`mode:${def.restartMode}`)) return { result: 'not_run', reason: `Waits for the restart block: the test copy must run in mode "${def.restartMode}".` };
  const needs = [...(def.needs || [])];
  if (CONFIRM_CASES.has(def.id) && !needs.includes('system_confirm')) needs.push('system_confirm');
  for (const raw of needs) {
    const [key, arg] = String(raw).split(':');
    const fn = NEEDS[key];
    if (!fn) return { result: 'not_possible', reason: `Needs "${raw}" (unknown need; see CASE-API.md)` };
    const r = await fn(nc, arg != null ? Number(arg) : undefined);
    if (r === 'WAIT') return { result: 'not_run', reason: 'Waiting for your yes: this test stops or restarts part of the system. Confirm it on the Tests page.' };
    if (r === 'MANUAL') return { result: 'not_run', reason: 'Manual test: follow the manual steps on the Tests page and save the result.' };
    if (r) return { result: 'not_possible', reason: r };
  }
  return null;
}

/**
 * Makes the runner. deps: { env, worlds } (worlds = { getWorld, worldByName, allWorlds }, from the route
 * api). Returns { run, stop, state, isRunning, on, lanesNow, cases }.
 */
export function createCaseRunner({ env, worlds }) {
  const events = new EventEmitter();
  events.setMaxListeners(50);
  let batch = null; // the batch running now (or the last one)
  // Cases that JOINED a running batch keep their own yes keys / confirm (the batch's opts are the first caller's).
  const joinedOpts = new WeakMap();
  let seq = 0;
  let timeline = [];
  let poller = null;

  /* ---------------- lanes ---------------- */

  /** The lanes possible now: fake accounts connected on both sides, with no bulk run on them. */
  async function lanesNow() {
    const fakeOk = worlds.allWorlds().filter((w) => {
      const a = w.ctx.account();
      return a && a.long_token && !a.app_removed && a.webhooks_on;
    });
    let connected;
    let token = null;
    try {
      token = (await meepzo.loginDemo(env, { allowSeed: false })).token;
      const list = await meepzo.listChannelAccounts(env, token);
      connected = new Map(list.filter((a) => a.connection_status === 'connected').map((a) => [a.instagram_user_id, a.id]));
    } catch (error) {
      return { lanes: [], note: `meepzo-be's test copy did not answer (${firstLine(error)}). Start it: node mockgram/start-meepzo.js`, token: null };
    }
    const lanes = fakeOk
      .filter((w) => connected.has(w.acct.user_id))
      .map((w, i) => ({ lane: i + 1, account: w.acct.username, userId: w.acct.user_id, channelAccountId: connected.get(w.acct.user_id), world: w, busy: w.bulk.isRunning() }));
    const free = lanes.filter((l) => !l.busy).map((l, i) => ({ ...l, lane: i + 1 }));
    let note = null;
    if (!free.length) note = lanes.length ? 'Every connected account has a bulk run going. Wait for it or stop it.' : 'No fake account is connected in meepzo-be. Run: node mockgram/setup.js';
    else if (free.length === 1) note = `Only one connected account (@${free[0].account}), so every case runs one by one.`;
    return { lanes: free, note, token };
  }

  /* ---------------- live timeline ---------------- */

  function pollCalls() {
    if (!batch) return;
    for (const l of batch.lanes) {
      let rows;
      try {
        rows = l.world.ctx.db.prepare('SELECT id, direction, code, method, path, status, summary, created_at, user_id FROM calls WHERE id > ? ORDER BY id LIMIT 300').all(l.lastCallId);
      } catch {
        continue;
      }
      for (const c of rows) {
        l.lastCallId = c.id;
        const item = { seq: ++seq, lane: l.lane, account: l.account, caseId: l.caseId, id: c.id, at: c.created_at, dir: c.direction === 'to_app' ? 'webhook' : 'meta', code: c.code, method: c.method, path: c.path, status: c.status, summary: c.summary, user: c.user_id };
        timeline.push(item);
        events.emit('call', item);
      }
    }
    if (timeline.length > TIMELINE_MAX) timeline = timeline.slice(-TIMELINE_MAX);
  }

  /* ---------------- state ---------------- */

  function laneView(l) {
    return { lane: l.lane, account: l.account, caseId: l.caseId || null, title: l.title || null, progress: l.progress ?? 0, step: l.step || null, reserved: !!l.reserved };
  }
  /** Live progress. since: only timeline items after this seq number. */
  function state(since = 0) {
    if (!batch) return { running: false, lanes: [], counts: { total: 0, done: 0, left: 0, failed: 0 }, results: [], timeline: [], lastSeq: seq };
    const r = batch.results;
    const count = (k) => r.filter((x) => x.result === k).length;
    return {
      running: batch.running,
      stopping: batch.stopping,
      joinable: !!(batch.running && !batch.stopping && batch.add),
      batchId: batch.id,
      startedAt: batch.startedAt,
      endedAt: batch.endedAt || null,
      note: batch.note,
      lanes: batch.lanes.map(laneView),
      counts: { total: batch.total, done: r.length, left: batch.total - r.length, passed: count('pass'), failed: count('fail'), notPossible: count('not_possible'), notRun: count('not_run') },
      current: batch.lanes.filter((l) => l.caseId).map((l) => l.caseId),
      queue: batch.queueView(),
      results: r,
      timeline: since ? timeline.filter((t) => t.seq > since) : timeline,
      lastSeq: seq,
    };
  }
  const emitState = () => events.emit('state', state());

  /* ---------------- is sending ready? (before each case) ---------------- */

  /**
   * Before each case on a lane: waits until meepzo-be's sending on the lane's account is ready, so one
   * case's pause or left-over DMs do not spoil the next one. Read-only SQL (READY_SQL) every
   * READY_EVERY_MS, at most READY_MAX_MS; no wait when waiting cannot help (a stop that lasts longer,
   * or until the owner acts). The case runs anyway after the wait. A case with `sends: false` skips it.
   * Also stops a bulk run still going on the account (left by an earlier case).
   * Never throws. Returns { readiness (for the report card), note, log: [{ at, text }] }.
   */
  async function waitUntilReady(def, lane) {
    const t0 = Date.now();
    const waitEnd = t0 + READY_MAX_MS;
    const log = [];
    const addLog = (text) => log.push({ at: Date.now(), text });
    const show = (text) => {
      lane.step = String(text).slice(0, 300);
      emitState();
    };
    const secs = () => Math.round((Date.now() - t0) / 1000);
    let bulkNote = null;
    try {
      bulkNote = await stopBulkRuns([lane.world], 'Before this case', show);
    } catch (error) {
      addLog(`Could not stop the bulk run left on this account: ${firstLine(error)}`);
    }
    if (bulkNote) addLog(bulkNote);
    if (def.sends === false) return { readiness: { waitedSec: secs(), readyAtStart: true, notReady: [], skipped: 'this case does not send (sends: false)' }, note: bulkNote, log };

    let first = null;
    let last = null;
    for (;;) {
      let r;
      try {
        r = await readOnlySql(READY_SQL, [String(lane.userId)], { env });
      } catch (error) {
        r = { error: firstLine(error) };
      }
      if (r.error) {
        // The check itself failed: say so in the report and run the case (never block on it).
        addLog(`Could not check if sending is ready (read-only SQL): ${r.error}`);
        const readiness = { waitedSec: secs(), readyAtStart: null, notReady: last ? last.reasons : [], error: r.error };
        if (first && first.reasons.length) readiness.waitedFor = first.reasons;
        return { readiness, note: bulkNote, log };
      }
      last = readyReasons(r.rows, waitEnd);
      if (!first) first = last;
      if (!last.reasons.length || last.hopeless || batch.stopping || Date.now() >= waitEnd) break;
      show(`waiting until sending is ready: ${last.reasons.join('; ')}`);
      const until = Math.min(waitEnd, Date.now() + READY_EVERY_MS);
      while (Date.now() < until && !batch.stopping) await sleepRaw(Math.min(1000, until - Date.now()));
    }

    const waitedSec = secs();
    const ready = !last.reasons.length;
    const readiness = { waitedSec, readyAtStart: ready, notReady: last.reasons };
    if (first.reasons.length && waitedSec > 0) readiness.waitedFor = first.reasons;
    if (!ready && last.hopeless) readiness.gaveUp = 'waiting cannot help: the stop lasts longer than the wait (or until the owner acts)';
    let note = bulkNote;
    if (ready) {
      if (first.reasons.length) addLog(`Waited ${waitedSec} s until sending was ready (before: ${first.reasons.join('; ')}).`);
    } else {
      const how = last.hopeless ? 'no wait, waiting would not help' : `waited ${Math.round(waitedSec / 60)} min`;
      const text = `Sending was not ready when this case started (${how}): ${last.reasons.join('; ')}.`;
      addLog(text);
      note = [bulkNote, text].filter(Boolean).join(' ');
    }
    return { readiness, note, log };
  }

  /* ---------------- one case ---------------- */

  async function runOne(def, lane) {
    const w = lane.world;
    const ctx = w.ctx;
    lane.caseId = def.id;
    lane.title = def.title;
    lane.progress = 0;
    lane.step = 'checking that sending is ready';
    emitState();
    // Before the case: sending on this account must be ready (no pause, no DMs left by an earlier case).
    const ready = await waitUntilReady(def, lane);
    if (batch.stopping) {
      // Stop was pressed while waiting: the case did not start, so it gets no report.
      lane.caseId = null;
      lane.title = null;
      lane.step = null;
      emitState();
      return null;
    }
    const startCallId = ctx.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM calls').get().m;
    const run = startCaseRun({
      caseId: def.id,
      title: def.title,
      list: def.list,
      group: def.group,
      lane: lane.lane,
      account: lane.account,
      mode: 'auto',
      runner: 'case-runner',
      command: `POST /test/cases/run {"ids":["${def.id}"]}`,
      steps: (def.manual?.steps || []).map((s) => s.text),
      parallelLanes: batch.lanes.length,
      laneRule: def.lane || 'any',
      batchId: batch.id,
      readiness: ready.readiness,
    });
    const active = { def, lane, otherLanes: 0 };
    batch.active.add(active);
    for (const a of batch.active) a.otherLanes = Math.max(a.otherLanes, batch.active.size - 1);
    lane.caseId = def.id;
    lane.title = def.title;
    lane.progress = 0;
    lane.step = 'starting';
    emitState();

    // The worlds whose bulk run this case may own: its lane's account (an 'alone' case may use every
    // account, nothing else runs then). A bulk run already going before the case is not its own.
    const bulkWorlds = def.lane === 'alone' ? worlds.allWorlds() : [w];
    const bulkBefore = new Set(bulkGoing(bulkWorlds));
    // caseOver: after the time limit, a run(t) that still goes on sees t.stopped (its waits end, its bulk run stops).
    let caseOver = false;
    const t = makeT({ def, lane, run, env, worlds, isStopped: () => batch.stopping || caseOver, isOver: () => caseOver, onState: emitState });
    t.logLines.push(...ready.log);
    // The user's choices for this run: confirm (TB-61–TB-64), yes keys ('db_change', 'restart_test_copy', …), big sizes.
    const own = joinedOpts.get(def);
    t.confirm = own ? own.confirm === true : batch.opts?.confirm === true;
    t.yes = new Set(own ? own.yes || [] : batch.opts?.yes || []);
    t.big = batch.opts?.big === true;
    // Lanes running side by side in this batch: from 8 the bulk step floor uses a 2× load margin (lib/bulk-time.js loadMargin).
    t.parallelLanes = batch.lanes.length;
    // The batch (group L reads a bulk run that finished in THIS batch first: bulk-l.js runGroupL).
    t.batchId = batch.id;
    t.batchStartedAt = batch.startedAt;
    const copy = (x) => (x === undefined ? undefined : JSON.parse(JSON.stringify(x)));
    const saved = { delivery: copy(ctx.delivery), usage: copy(ctx.usage), clock: ctx.clockOffset || 0 };
    // F15: an 'alone' case may start bulk runs on other accounts too (cases/bulk-l.js startOnWorld turns their
    // Meta-style retry on): put their delivery back at the end as well, like this lane's.
    const savedOther = bulkWorlds.filter((x) => x && x.ctx && x.ctx !== ctx).map((x) => ({ ctx: x.ctx, delivery: copy(x.ctx.delivery) }));
    // F22 (5 Dec): real Meta resends EVERY webhook meepzo-be does not answer 200 (its designed 503 load shedding),
    // not only the ones of the bulk run. A bulk case's own setup actions (TB-24: 5,000 "hi tb24" DMs; 37 got 503 and
    // were lost) get the same Meta-style retry from the case start. The checks are unchanged; ctx.delivery is put back
    // at case end (saved above). def.metaRetry: false = leave it off; a case that sets its own retry still wins.
    if (/^TB-/.test(def.id || '') && def.metaRetry !== false) {
      const dm = await optionalModule('delivery');
      if (dm && typeof dm.bulkRetryOn === 'function') {
        const mr = dm.bulkRetryOn(ctx);
        t.log(mr.changed ? `Meta-style retry on for this bulk case from its start (${JSON.stringify(mr.retry)}): a 5xx / no answer from meepzo-be is sent again, like Meta.` : `Meta-style retry already on (${JSON.stringify(mr.retry)}): kept.`);
      }
    }
    let outcome = {};
    const limit = await caseTimeout(def, t, { env, userId: lane.userId });
    const timeoutMs = limit.ms;
    if (limit.why) t.log(`Time limit: ${limit.why}`);
    // The waits of a big bulk case may go on while meepzo-be makes progress, up to this time limit minus a
    // margin (lib/bulk-wait.js hardEndOf).
    t.timeLimitMs = timeoutMs;
    t.caseEndsAt = Date.now() + timeoutMs;
    let timer;
    let timedOut = false;
    // F17: clean-up steps a case registers (e.g. TB-24 cancels its broadcast); run once at the end, however it ends.
    const endHooks = [];
    t.onEnd = (fn) => endHooks.push(fn);
    try {
      await Promise.race([
        Promise.resolve()
          .then(() => def.run(t))
          .then(() => {
            // F27b: a case that deferred the group L checks must have run them.
            if (t.runGroupL && !t.groupLDone) t.checks.push({ expect: 'The group L checks ran (the case deferred them to after its own steps)', got: 'not run', pass: false });
          }),
        new Promise((_, rej) => {
          timer = setTimeout(() => {
            timedOut = true;
            rej(new Error(`TIMEOUT`));
          }, timeoutMs);
        }),
      ]);
    } catch (error) {
      outcome = classify(error, timeoutMs);
    } finally {
      clearTimeout(timer);
      for (const fn of endHooks.splice(0)) {
        try {
          await Promise.race([Promise.resolve().then(fn), new Promise((r) => setTimeout(r, 30_000).unref?.())]);
        } catch (e) {
          try {
            t.log(`end step failed: ${e.message}`);
          } catch {}
        }
      }
      caseOver = true;
      // Leave the world as it was: no error switches, normal clock and delivery.
      try {
        ctx.db.exec('DELETE FROM switches');
      } catch {}
      ctx.clockOffset = saved.clock;
      if (saved.delivery !== undefined) ctx.delivery = saved.delivery;
      if (saved.usage !== undefined) ctx.usage = saved.usage;
      const dm = await optionalModule('delivery');
      if (dm && typeof dm.cancelRetries === 'function') {
        try {
          dm.cancelRetries(ctx);
        } catch {}
      }
      for (const o of savedOther) {
        if (o.delivery === undefined || JSON.stringify(o.ctx.delivery) === JSON.stringify(o.delivery)) continue;
        o.ctx.delivery = o.delivery;
        if (dm && typeof dm.cancelRetries === 'function') {
          try {
            dm.cancelRetries(o.ctx);
          } catch {}
        }
      }
    }
    // A bulk run of this case must not go on after it (time limit, Stop, an error): it keeps the account
    // busy, and the next case meets "a bulk run is already running". Stop it and wait (at most 60 s).
    const showStep = (text) => {
      lane.step = text;
      emitState();
    };
    if (t.bulkStarting) {
      showStep('waiting for the bulk run to start, to stop it');
      await within(t.bulkStarting, BULK_STOP_WAIT_MS);
    }
    const why = timedOut ? 'The case hit its time limit' : batch.stopping ? 'Stop was pressed' : 'The case ended';
    let bulkNote = null;
    try {
      bulkNote = await stopBulkRuns(bulkWorlds.filter((x) => !bulkBefore.has(x)), why, showStep);
    } catch (error) {
      bulkNote = `${why}; stopping its bulk run did not work: ${firstLine(error)}`;
    }
    if (bulkNote) t.log(bulkNote);
    if (t.notPossibleReason && !outcome.result) outcome = { result: 'not_possible', reason: t.notPossibleReason };
    lane.step = 'collecting proof';
    emitState();
    await sleepRaw(def.settleMs ?? 1000);
    const endCallId = ctx.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM calls').get().m;
    const proof = collectFromDb(ctx.db, { fromCallId: startCallId, toCallId: endCallId, fromMs: run.startedAt - 1000, userIds: t.users, maxCalls: t.bulkPart ? 200 : 2000 });
    const queries = def.dbProof === false ? [] : standardQueries({ accountUserId: lane.userId, userIds: t.users, startedAt: run.startedAt });
    const dbRows = queries.length ? await runQueries(queries, { env }) : [];
    const report = finishCaseRun(run, {
      result: outcome.result,
      reason: outcome.reason,
      checks: t.checks,
      webhooks: proof.webhooks,
      metaCalls: proof.metaCalls,
      chat: proof.chat,
      truncated: proof.truncated,
      db: { queries: [...dbRows, ...t.queries] },
      checkYourself: t.checkYourself || checkYourselfOf(queries, { account: lane.userId, users: t.users.slice(0, 50), trips: t.trips.slice(0, 50) }),
      bulk: t.bulkPart || undefined,
      log: t.logLines,
      note: [batch.lanes.length === 1 ? 'Only one connected account: every case ran one by one.' : null, ready.note, t.note, bulkNote, waitNotesText(t)].filter(Boolean).join(' ') || undefined,
      otherLanes: active.otherLanes,
      settings: t.automationSettings || undefined,
    });
    batch.active.delete(active);
    lane.caseId = null;
    lane.title = null;
    lane.progress = 0;
    lane.step = null;
    return report;
  }

  /** A thrown error as { result, reason }. */
  function classify(error, timeoutMs) {
    if (error instanceof NotPossible) return { result: 'not_possible', reason: error.message };
    if (error instanceof Stopped) return { result: 'not_run', reason: 'Stopped by you.' };
    if (error instanceof FeatureMissing) return { result: 'fail', reason: error.message };
    if (error instanceof CheckFailed) return { result: 'fail', reason: error.message };
    if (error && error.message === 'TIMEOUT') return { result: 'fail', reason: `Took longer than ${Math.round(timeoutMs / 60_000)} min (the case's time limit).` };
    if (error instanceof ActionError && /^Unknown action type: (.+)$/.test(error.message)) return { result: 'fail', reason: `fake feature missing: action type ${error.message.replace(/^Unknown action type: /, '')}` };
    return { result: 'fail', reason: `Error: ${firstLine(error)}` };
  }

  /** Writes the report of a case that does not run (blocked, needs, no lanes). */
  function skipReport(def, why) {
    const run = startCaseRun({ caseId: def.id, title: def.title, list: def.list, group: def.group, lane: null, account: null, mode: 'auto', runner: 'case-runner', steps: (def.manual?.steps || []).map((s) => s.text), batchId: batch.id });
    return finishCaseRun(run, { result: why.result, reason: why.reason, checks: [] });
  }

  /* ---------------- a batch ---------------- */

  /**
   * Runs cases. opts: { ids: ['TS-1', …] | group: 'SA' | all: true, confirm (the group K cases TB-61–TB-64), yes: ['restart_test_copy', …],
   * maxLanes }. Returns at once with the first state; the batch goes on in the background.
   */
  let starting = false; // set before the first await below, so two POSTs at the same moment cannot both start
  async function run(opts = {}) {
    const busy = () => {
      const e = new Error('Cases are running. Wait or press Stop.');
      e.status = 409;
      return e;
    };
    if (starting) throw busy();
    if (batch && batch.running) {
      // Join: the cases go into the running batch's queues; free lanes take them at once (14 Dec 2026, flow run:
      // one batch at a time left most lanes idle while one case waited for a meepzo-be cron).
      if (batch.stopping || !batch.add || opts.join === false) throw busy();
      starting = true;
      try {
        const { cases } = await loadCases();
        const picked = pickCases(cases, opts);
        await batch.add(picked, opts);
        return { ...state(), joined: true, ids: picked.map((d) => d.id) };
      } finally {
        starting = false;
      }
    }
    starting = true;
    try {
      return await runStart(opts);
    } finally {
      starting = false;
    }
  }
  /** The cases asked for (ids, group or all); 404 for an unknown id, 400 when nothing is said. */
  function pickCases(cases, opts) {
    let picked;
    if (opts.all) picked = cases;
    else if (opts.group) picked = cases.filter((c) => c.group === opts.group || c.group === String(opts.group).toUpperCase());
    else if (Array.isArray(opts.ids) && opts.ids.length) {
      const want = new Set(opts.ids.map(String));
      picked = cases.filter((c) => want.has(c.id));
      const unknown = [...want].filter((id) => !cases.some((c) => c.id === id));
      if (unknown.length) {
        const e = new Error(`No case definition for: ${unknown.join(', ')}`);
        e.status = 404;
        throw e;
      }
    } else {
      const e = new Error('Say which cases: ids, group or all.');
      e.status = 400;
      throw e;
    }
    return picked;
  }
  async function runStart(opts) {
    const { cases, errors } = await loadCases();
    const picked = pickCases(cases, opts);
    const found = await lanesNow();
    let lanes = found.lanes;
    if (opts.maxLanes) lanes = lanes.slice(0, Math.max(1, Number(opts.maxLanes)));
    for (const l of lanes) l.lastCallId = l.world.ctx.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM calls').get().m;
    batch = {
      opts: { confirm: opts.confirm === true, yes: opts.yes || [], big: opts.big === true },
      id: Date.now().toString(36),
      running: true,
      stopping: false,
      startedAt: Date.now(),
      lanes,
      total: picked.length,
      results: [],
      active: new Set(),
      note: found.note,
      loadErrors: errors,
      pending: [],
      queueView: () => [],
    };
    timeline = [];
    let entCache;
    const nc = {
      lanes: lanes.length,
      yes: new Set(opts.yes || []),
      confirm: opts.confirm === true,
      ent: async () => {
        if (entCache === undefined) entCache = found.token ? await meepzo.readEntitlements(env, found.token).catch(() => null) : null;
        return entCache;
      },
    };
    const any = [];
    const own = [];
    const bulkQ = [];
    const alone = [];
    const done = (def, report) => {
      batch.results.push({ id: def.id, result: report.result, reason: report.reason, file: report.file, lane: report.card.lane ?? null });
      events.emit('case', batch.results[batch.results.length - 1]);
      emitState();
    };
    for (const def of picked) {
      joinedOpts.delete(def); // a case started with this batch uses the batch's own yes keys
      const why = await checkNeeds(def, nc);
      if (why) {
        done(def, skipReport(def, why));
        continue;
      }
      if (!lanes.length) {
        done(def, skipReport(def, { result: 'not_run', reason: found.note || 'No lane.' }));
        continue;
      }
      (def.lane === 'alone' ? alone : def.lane === 'own-account' ? own : def.lane === 'bulk' ? bulkQ : any).push(def);
    }
    // 'bulk' cases: the longest first (they run side by side on the free lanes, so the batch ends sooner).
    // A case with its own time rule (timeoutFor, e.g. TB-27 waiting for midnight UTC) goes first.
    if (bulkQ.length > 1) {
      const ol = lanes.length ? await readOpeningLimit(env, found.token, lanes[0].userId) : { limit: 150 };
      const big = opts.big === true;
      const est = (d) => {
        if (typeof d.timeoutFor === 'function') return Infinity;
        try {
          const { size, big: isBig } = sizeFor(d, big);
          if (isBig && Number(d.bigTimeoutMs) > 0) return Number(d.bigTimeoutMs);
          return caseLimitMs(size || {}, ol.limit, d.timeoutMs || DEFAULT_TIMEOUT);
        } catch {
          return d.timeoutMs || DEFAULT_TIMEOUT;
        }
      };
      const key = new Map(bulkQ.map((d) => [d, est(d)]));
      bulkQ.sort((a, b) => key.get(b) - key.get(a));
    }
    // 'alone' order: every other alone case first, then group L (TB-66–TB-70: they check a bulk run of this
    // batch, so every bulk case must be done), then group K (system tests: they never hold back group L).
    const aloneRank = (d) => (d.list === 'bulk' && d.group === 'K' ? 2 : d.list === 'bulk' && d.group === 'L' ? 1 : 0);
    alone.sort((a, b) => aloneRank(a) - aloneRank(b));
    batch.queueView = () => [...bulkQ, ...any, ...own, ...alone].map((d) => d.id);
    // own-account: with 2+ lanes, the last lane is kept for them (no 'any' or 'bulk' case uses its account
    // while one is left).
    if (own.length && lanes.length >= 2) lanes[lanes.length - 1].reserved = true;
    // exclusive keys of the cases running now (def.exclusive: never two at the same time).
    const exclusiveNow = new Set();
    const WAIT = Symbol('wait');
    /** The first case of a queue whose exclusive key is free (taken out of the queue), or null. */
    const take = (q) => {
      const i = q.findIndex((d) => !d.exclusive || !exclusiveNow.has(d.exclusive));
      return i < 0 ? null : q.splice(i, 1)[0];
    };
    /** The next case for a lane: WAIT when only cases of a busy exclusive key are left. */
    const pick = (lane) => {
      if (lane.reserved) return own.shift() || null;
      // max_bulk_lanes: bulk cases use at most that many lanes while 'any' cases still wait, so single cases are not
      // starved behind hours of big bulk runs (a free lane still takes bulk when no 'any' case is left).
      const bulkNow = lanes.filter((l) => l.runningBulk).length;
      const bulkFirst = !(opts.maxBulkLanes > 0) || bulkNow < Number(opts.maxBulkLanes);
      const d = (bulkFirst ? take(bulkQ) : null) || take(any) || take(bulkQ) || (lanes.length === 1 ? own.shift() : null);
      if (d) return d;
      return bulkQ.length || any.length ? WAIT : null;
    };
    /** The reserved lane after the last own-account case: still connected on both sides? */
    const stillConnected = async (lane) => {
      const a = lane.world.ctx.account();
      if (!(a && a.long_token && !a.app_removed && a.webhooks_on)) return false;
      try {
        const { token } = await meepzo.loginDemo(env, { allowSeed: false });
        const ma = await meepzo.readAccount(env, token, lane.userId);
        if (ma && ma.connection_status === 'connected') {
          lane.channelAccountId = ma.id;
          return true;
        }
      } catch {}
      return false;
    };
    poller = setInterval(pollCalls, 1000);
    emitState();

    const worker = async (lane) => {
      for (;;) {
        if (batch.stopping) return;
        const def = pick(lane);
        if (def === WAIT) {
          await sleepRaw(3000);
          continue;
        }
        if (!def) {
          // The kept lane is free now: it helps with 'bulk' and 'any' cases if its account is still connected.
          if (lane.reserved && (bulkQ.length || any.length) && (await stillConnected(lane))) {
            lane.reserved = false;
            emitState();
            continue;
          }
          return;
        }
        if (def.exclusive) exclusiveNow.add(def.exclusive);
        lane.runningBulk = def.lane === 'bulk';
        try {
          // null = Stop was pressed while the case waited for sending to be ready (it never started).
          const report = await runOne(def, lane).catch((e) => skipReport(def, { result: 'fail', reason: `Runner error: ${firstLine(e)}` }));
          if (report) done(def, report);
        } finally {
          lane.runningBulk = false;
          if (def.exclusive) exclusiveNow.delete(def.exclusive);
        }
      }
    };
    // Lane workers. A worker ends when no case is left for its lane; cases that join later start the idle lanes again.
    // 'alone' cases run only when every lane is idle (nothing else running), one by one; joined cases go first.
    let workersActive = 0;
    let aloneRunning = false;
    let ended = false;
    const thisBatch = batch;
    const queued = () => bulkQ.length + any.length + own.length;
    const keepOwnLane = () => {
      if (own.length && lanes.length >= 2 && !lanes.some((l) => l.reserved)) lanes[lanes.length - 1].reserved = true;
    };
    const startWorker = (lane) => {
      if (lane.working) return;
      lane.working = true;
      workersActive++;
      worker(lane)
        .catch(() => {})
        .finally(() => {
          lane.working = false;
          workersActive--;
          if (workersActive === 0) setTimeout(drain, 0);
        });
    };
    const kick = () => {
      if (aloneRunning || ended) return;
      keepOwnLane();
      for (const l of lanes) startWorker(l);
    };
    const end = () => {
      if (ended) return;
      ended = true;
      pollCalls();
      clearInterval(poller);
      poller = null;
      thisBatch.running = false;
      thisBatch.endedAt = Date.now();
      emitState();
      events.emit('end', state());
    };
    async function drain() {
      if (aloneRunning || ended || workersActive > 0) return;
      if (!thisBatch.stopping && queued()) return kick();
      aloneRunning = true;
      try {
        while (alone.length && !thisBatch.stopping && !queued()) {
          const def = alone.shift();
          const report = await runOne(def, lanes[0]).catch((e) => skipReport(def, { result: 'fail', reason: `Runner error: ${firstLine(e)}` }));
          if (report) done(def, report);
        }
      } catch {
      } finally {
        aloneRunning = false;
      }
      if (!thisBatch.stopping && queued()) return kick();
      if (!thisBatch.stopping && alone.length) return drain();
      end();
    }
    batch.add = async (more, o = {}) => {
      const ncJ = { ...nc, yes: new Set(o.yes || []), confirm: o.confirm === true };
      thisBatch.total += more.length;
      for (const def of more) {
        joinedOpts.set(def, { yes: o.yes || [], confirm: o.confirm === true });
        if (!lanes.length) {
          done(def, skipReport(def, { result: 'not_run', reason: 'No lane.' }));
          continue;
        }
        const why = await checkNeeds(def, ncJ);
        if (why) {
          done(def, skipReport(def, why));
          continue;
        }
        (def.lane === 'alone' ? alone : def.lane === 'own-account' ? own : def.lane === 'bulk' ? bulkQ : any).push(def);
      }
      emitState();
      kick();
      if (workersActive === 0) setTimeout(drain, 0);
    };
    kick();
    if (workersActive === 0) setTimeout(drain, 0);
    return { ...state(), ids: picked.map((d) => d.id) };
  }

  function stop() {
    if (batch && batch.running) {
      batch.stopping = true;
      for (const l of batch.lanes) if (l.world.bulk.isRunning() && l.caseId) l.world.bulk.stop();
      emitState();
    }
    return state();
  }

  return {
    run,
    stop,
    state,
    lanesNow,
    isRunning: () => !!(batch && batch.running),
    on: (ev, fn) => events.on(ev, fn),
    off: (ev, fn) => events.off(ev, fn),
    cases: loadCases,
  };
}

/* ------------------------------------------------------------------ */
/* The test helper "t" given to run(t)                                 */
/* ------------------------------------------------------------------ */

// Modules other helpers add (lib/delivery.js, lib/clock.js): loaded when there, else FeatureMissing.
const optional = {};
async function optionalModule(name) {
  if (!(name in optional)) optional[name] = await import(`./${name}.js`).catch(() => null);
  return optional[name];
}

/**
 * Builds t for one case run. See CASE-API.md for every method.
 * isOver(): true once the runner has ended the case (its time limit): then steps only go to the log,
 * not to the lane (the lane may run the next case already).
 */
export function makeT({ def, lane, run, env, worlds, isStopped = () => false, isOver = () => false, onState = () => {} }) {
  const w = lane.world;
  const ctx = w.ctx;
  const db = ctx.db;
  const startedAt = run.startedAt;
  const since = db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM calls').get().m;
  const slug = def.id.toLowerCase().replace(/[^a-z0-9]/g, '');
  const runTag = run.card.runId.slice(-4);
  let userN = 0;
  let stepsDone = 0;
  let tokenCache = null;
  let tokenAt = 0;
  let channelCache = null;
  const users = [];
  const addUserId = (id) => {
    if (id && !users.includes(String(id))) users.push(String(id));
  };
  const userIdOf = (u) => (u && typeof u === 'object' ? u.id : u);

  const parseCall = (c) => ({ ...c, checks: typeof c.checks === 'string' ? JSON.parse(c.checks || '[]') : c.checks || [] });
  const matchCall = (c, f) => {
    if (typeof f === 'function') return f(c);
    if (!f) return true;
    if (f.code && c.code !== f.code) return false;
    if (f.dir && (f.dir === 'webhook' ? c.direction !== 'to_app' : c.direction !== 'from_app')) return false;
    if (f.user && c.user_id !== String(userIdOf(f.user))) return false;
    if (f.status != null && c.status !== f.status) return false;
    if (f.includes && !String(c.request || '').includes(f.includes)) return false;
    if (f.summary && !(f.summary instanceof RegExp ? f.summary.test(c.summary || '') : String(c.summary || '').includes(f.summary))) return false;
    if (f.after != null && c.id <= f.after) return false;
    return true;
  };

  const t = {
    def,
    ctx,
    world: w,
    env,
    worlds,
    lane: lane.lane,
    account: lane.account,
    accountUserId: lane.userId,
    channelAccountId: lane.channelAccountId || null,
    since,
    startedAt,
    users,
    trips: [],
    checks: [],
    queries: [],
    logLines: [],
    note: null,
    /** Flow list (14 Dec 2026): the automation settings this case used, set by t.settings({ start, ticks, note }). */
    automationSettings: null,
    settings(s) {
      this.automationSettings = { start: String(s?.start || ''), ticks: Array.isArray(s?.ticks) ? s.ticks.map(([k, v]) => [String(k), v ? 1 : 0]) : [], note: s?.note ? String(s.note) : undefined };
    },
    notPossibleReason: null,
    bulkPart: null,
    checkYourself: null,
    /** Extended waits of the big size (lib/bulk-wait.js addWaitNote): they go into the report note. */
    waitNotes: [],
    /** The case time limit (ms) and when it ends (set by the runner before run(t)). */
    timeLimitMs: null,
    caseEndsAt: null,
    /** While t.bulk's start call runs: its promise (the runner waits for it before it stops the run). */
    bulkStarting: null,
    DAY,
    get stopped() {
      return isStopped();
    },

    /* ---- steps and checks ---- */
    step(text) {
      if (isOver()) return t.log(text);
      stepsDone++;
      lane.step = String(text);
      if (def.expectSteps) lane.progress = Math.min(0.99, stepsDone / def.expectSteps);
      t.logLines.push({ at: Date.now(), text: String(text) });
      onState();
    },
    log(text) {
      t.logLines.push({ at: Date.now(), text: String(text) });
    },
    progress(x) {
      if (isOver()) return;
      lane.progress = Math.max(0, Math.min(1, Number(x) || 0));
      onState();
    },
    expect(label, got, pass) {
      t.checks.push({ expect: String(label), got: got === undefined ? '' : got, pass: !!pass });
      return !!pass;
    },
    must(label, got, pass) {
      if (!t.expect(label, got, pass)) throw new CheckFailed(`${label} (got ${typeof got === 'string' ? got : JSON.stringify(got)})`);
      return true;
    },
    notPossible(reason) {
      throw new NotPossible(String(reason));
    },
    featureMissing(what) {
      throw new FeatureMissing(String(what));
    },
    async sleep(ms) {
      const end = Date.now() + ms;
      while (Date.now() < end) {
        if (isStopped()) throw new Stopped('stopped');
        await sleepRaw(Math.min(250, end - Date.now()));
      }
    },

    /* ---- the fake world ---- */
    newUser({ follows = false, tag = '' } = {}) {
      const name = `${slug}_${runTag}_${++userN}${tag ? `_${tag}` : ''}`.toLowerCase().replace(/[^a-z0-9._]/g, '').slice(0, 30);
      const u = addUser(ctx, { username: name, follows: !!follows });
      addUserId(u.id);
      return u;
    },
    user: (id) => ctx.user(userIdOf(id)),
    setUser(user, { follows, last_message_hours_ago: h } = {}) {
      const u = ctx.user(userIdOf(user));
      if (!u) throw new Error('Unknown user.');
      if (follows !== undefined) db.prepare('UPDATE users SET follows = ? WHERE id = ?').run(follows ? 1 : 0, u.id);
      if (h !== undefined) db.prepare('UPDATE users SET last_message_at = ? WHERE id = ?').run(h == null ? null : ctx.now() - Number(h) * 3_600_000, u.id);
      return ctx.user(u.id);
    },
    post({ keyword = 'guide', ...rest } = {}) {
      const list = keyword ? createPosts(ctx, { count: 1, mode: 'same', keyword, ...rest }) : createPosts(ctx, { count: 0, no_keyword: 1 });
      return list[0];
    },
    story({ keyword = '', name = '' } = {}) {
      return createStory(ctx, { keyword, name });
    },
    guidePost: () => db.prepare("SELECT * FROM posts WHERE keyword = 'guide' ORDER BY created_at, id LIMIT 1").get(),
    liveStory: (keyword) => db.prepare(`SELECT * FROM stories WHERE created_at > ? ${keyword ? 'AND keyword = ?' : ''} ORDER BY created_at DESC LIMIT 1`).get(Date.now() - DAY, ...(keyword ? [keyword] : [])),

    /** A user action (runAction): t.act('comment', { user, post_id, text }). Returns { trip_id, sent, status, call_id, why, … }. */
    async act(type, fields = {}) {
      if (isStopped()) throw new Stopped('stopped');
      const { user, ...rest } = fields;
      const a = { type, ...rest };
      if (user !== undefined) a.user_id = userIdOf(user);
      addUserId(a.user_id);
      try {
        const r = await runAction(ctx, a);
        if (r && r.trip_id) t.trips.push(r.trip_id);
        return r;
      } catch (error) {
        if (error instanceof ActionError && /^Unknown action type/.test(error.message)) throw new FeatureMissing(`action type ${type}`);
        throw error;
      }
    },
    /** Owner actions: 'verify' (A1), 'remove' (A3), 'delete' (A4). */
    async owner(type, opts = {}) {
      const r = await runOwnerAction(ctx, type, opts);
      if (r && r.trip_id) t.trips.push(r.trip_id);
      return r;
    },

    /* ---- reading what happened (since the case started) ---- */
    calls(filter) {
      // F16 (5 Dec): the simple parts of an object filter (code, dir, user, status, after) go into the SQL, so a
      // check of one user or one code reads only those rows (indexes idx_calls_user, idx_calls_code_id), not every
      // call since the case started (SELECT * + JSON.parse on the loop: TB-7's 500 users × t.calls froze the fake
      // 27.6 s). matchCall still runs on every row, so the result is exactly the same as before.
      const where = ['id > ?'];
      const args = [since];
      if (filter && typeof filter === 'object') {
        if (typeof filter.code === 'string' && filter.code) {
          // With a user, her index (idx_calls_user: a few rows) is the better one: "+code" keeps SQLite off the code index.
          where.push(filter.user ? '+code = ?' : 'code = ?');
          args.push(filter.code);
        }
        if (filter.dir) {
          where.push('direction = ?');
          args.push(filter.dir === 'webhook' ? 'to_app' : 'from_app');
        }
        if (filter.user) {
          where.push('user_id = ?');
          args.push(String(userIdOf(filter.user)));
        }
        if (typeof filter.status === 'number' && Number.isFinite(filter.status)) {
          where.push('status = ?');
          args.push(filter.status);
        }
        if (typeof filter.after === 'number' && Number.isFinite(filter.after)) {
          where.push('id > ?');
          args.push(filter.after);
        }
      }
      return db.prepare(`SELECT * FROM calls WHERE ${where.join(' AND ')} ORDER BY id`).all(...args).map(parseCall).filter((c) => matchCall(c, filter));
    },
    lastCallId: () => db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM calls').get().m,
    messages({ user, from } = {}) {
      const rows = user
        ? db.prepare('SELECT * FROM messages WHERE user_id = ? AND created_at >= ? ORDER BY created_at, rowid').all(String(userIdOf(user)), startedAt - 1000)
        : db.prepare('SELECT * FROM messages WHERE created_at >= ? ORDER BY created_at, rowid').all(startedAt - 1000);
      return rows.filter((m) => !from || m.sender === from).map((m) => ({ ...m, buttons: m.buttons ? JSON.parse(m.buttons) : null, quick_replies: m.quick_replies ? JSON.parse(m.quick_replies) : null }));
    },
    /** Waits until pred({ calls, messages }) gives a truthy value; returns it, or null after the timeout. */
    async waitFor(pred, { timeout = 60_000, every = 500 } = {}) {
      const end = Date.now() + timeout;
      for (;;) {
        // F16 (5 Dec): calls / messages are read only when pred uses them (once per look). A pred that ignores them
        // (TB-35 waits for its bulk run every 1 s) read every call and message since the case started each time:
        // 1.4–4 s freezes 1 s apart.
        let calls;
        let messages;
        const seen = {
          get calls() {
            return (calls ??= t.calls());
          },
          get messages() {
            return (messages ??= t.messages());
          },
        };
        const r = await pred(seen);
        if (r) return r;
        if (Date.now() >= end) return null;
        await t.sleep(Math.min(every, Math.max(0, end - Date.now())));
      }
    },
    /** Waits for a call by code (B11, A2, …) and filter ({ user, status, includes, summary, dir, after } or a function). */
    waitCall(code, filter = {}, { timeout = 90_000 } = {}) {
      return t.waitFor(({ calls }) => calls.find((c) => (!code || c.code === code) && matchCall(c, filter)) || null, { timeout });
    },
    /** Waits for a DM from the app to this user whose text (or buttons) match. textRe: RegExp or text. */
    waitChat(user, textRe, { timeout = 90_000 } = {}) {
      const ok = (m) => {
        const all = `${m.text || ''} ${(m.buttons || []).map((b) => b.title).join(' ')} ${(m.quick_replies || []).map((q) => q.title || q.content_type).join(' ')}`;
        return !textRe || (textRe instanceof RegExp ? textRe.test(all) : all.includes(String(textRe)));
      };
      return t.waitFor(({ messages }) => messages.find((m) => m.sender === 'app' && m.user_id === String(userIdOf(user)) && ok(m)) || null, { timeout });
    },

    /* ---- error switches, delivery, clock ---- */
    /**
     * Turns an error switch on. target: call code (B11 …) when the kind fits more than one; user: a fake user
     * (object or id) — then the switch only fires on calls about that user (DM recipient / comment author,
     * see takeSwitch in lib/fake.js) and other users' calls pass by without using it up.
     * custom: the "custom" kind's answer {status, code, subcode, type, message, retry_after, headers, body}
     * (fakeLib.CUSTOM_FIELDS). delay_ms (or delayMs): wait first, 0–300000 ms. until_stopped (or untilStopped):
     * true = the switch never runs out (until the case ends or clearSwitches).
     */
    setSwitch(error, { times = 1, percent = null, mix = null, target = null, user = null, custom = null, delay_ms = null, delayMs = null, until_stopped = false, untilStopped = false } = {}) {
      const d = fakeLib.ERRORS[error];
      if (!d) throw new FeatureMissing(`error switch ${error}`);
      const codes = d.codes || [];
      const tgt = codes.includes('webhook') ? 'webhook' : codes.length === 1 ? codes[0] : String(target || 'any');
      const uid = user != null ? String(userIdOf(user)) : null;
      const wait = delay_ms ?? delayMs;
      const forever = !!(until_stopped || untilStopped);
      if (d.custom && custom == null) throw new Error('The custom switch needs custom: {status, code, subcode, type, message, retry_after, headers, body}.');
      if (custom != null && !d.custom) throw new Error('Only the "custom" switch takes custom.');
      if (percent != null || mix != null || uid != null || custom != null || wait != null || forever) {
        if (typeof fakeLib.ensureSwitchColumns === 'function') fakeLib.ensureSwitchColumns(db);
        const cols = db.prepare('PRAGMA table_info(switches)').all().map((c) => c.name);
        if ((percent != null && !cols.includes('percent')) || (mix != null && !cols.includes('mix'))) throw new FeatureMissing(mix != null ? 'mixed error switches' : 'percent mode for error switches');
        if (uid != null && !cols.includes('user_id')) throw new FeatureMissing('error switches for one user (switches.user_id)');
        if (custom != null && !cols.includes('custom')) throw new FeatureMissing('custom error switches (switches.custom)');
        if (wait != null && !cols.includes('delay_ms')) throw new FeatureMissing('error switches with their own wait (switches.delay_ms)');
        if (forever && !cols.includes('until_stopped')) throw new FeatureMissing('error switches that never run out (switches.until_stopped)');
        const pct = percent != null ? Math.max(1, Math.min(100, Number(percent))) : null;
        // A percent or until_stopped switch stays on (times_left is not counted down) until the case ends.
        const timesLeft = pct || forever ? 1_000_000 : Math.max(1, Math.min(1_000_000, Number(times) || 1));
        const row = { error, target: tgt, times_left: timesLeft, percent: pct, mix: mix != null ? JSON.stringify(mix) : null, user_id: uid, created_at: Date.now() };
        if (custom != null) row.custom = JSON.stringify(typeof fakeLib.cleanCustom === 'function' ? fakeLib.cleanCustom(custom) : custom);
        if (wait != null) row.delay_ms = typeof fakeLib.cleanDelay === 'function' ? fakeLib.cleanDelay(wait) : Math.max(0, Math.min(300_000, Math.round(Number(wait) || 0)));
        if (forever) row.until_stopped = 1;
        const keys = Object.keys(row);
        db.prepare(`INSERT INTO switches (${keys.join(', ')}) VALUES (${keys.map(() => '?').join(', ')})`).run(...keys.map((k) => row[k]));
      } else {
        db.prepare('INSERT INTO switches (error, target, times_left, created_at) VALUES (?, ?, ?, ?)').run(error, tgt, Math.max(1, Math.min(1_000_000, Number(times) || 1)), Date.now());
      }
      return db.prepare('SELECT * FROM switches ORDER BY id').all();
    },
    clearSwitches() {
      db.exec('DELETE FROM switches');
    },
    /** Delivery options for this world (lib/delivery.js): { echo, repeat, shuffle, delayMs, batch, retry }. */
    async delivery(opts = {}) {
      const mod = await optionalModule('delivery');
      if (!mod || typeof mod.setDelivery !== 'function') throw new FeatureMissing('delivery options (lib/delivery.js setDelivery)');
      return mod.setDelivery(ctx, opts);
    },
    /** Moves the FAKE's clock (never meepzo-be's): offset in ms from real time. 0 = normal. Put back after the case. */
    async clock(ms) {
      const mod = await optionalModule('clock');
      if (mod && typeof mod.setOffset === 'function') return mod.setOffset(ctx, Number(ms) || 0);
      if (typeof ctx.now !== 'function') throw new FeatureMissing('clock control (lib/clock.js)');
      ctx.clockOffset = Number(ms) || 0;
      return { now: ctx.now(), offset_ms: ctx.clockOffset };
    },
    /** Makes things OLD in the fake (meepzo-be's clock never moves): t.age('story', id, hours) · 'post' days · 'comment' hours · 'window' (a user's last DM) hours. */
    async age(kind, id, amount) {
      const mod = await optionalModule('clock');
      const fn = mod && { story: mod.ageStory, post: mod.agePost, comment: mod.ageComment, window: mod.ageUserWindow }[kind];
      if (typeof fn !== 'function') throw new FeatureMissing(`aging ${kind} (lib/clock.js)`);
      return fn(ctx, userIdOf(id), amount);
    },
    /** Calls one of the fake's own /test/* routes for this lane's account (e.g. POST /test/usage). Returns the JSON, throws on an error. */
    async fakeApi(method, path, body) {
      const sep = path.includes('?') ? '&' : '?';
      const r = await fetch(`${env.FAKE_URL}${path}${sep}account=${encodeURIComponent(lane.account)}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
      const j = await r.json().catch(() => ({}));
      if (r.status === 404 && /No test route/.test(j.error || '')) throw new FeatureMissing(`fake route ${method} ${path.split('?')[0]}`);
      if (!r.ok) throw new Error(`fake ${method} ${path}: ${j.error || r.status}`);
      return j;
    },

    /* ---- read-only SQL on magnozy_ti ---- */
    async sql(label, sql, params = []) {
      const r = await readOnlySql(sql, params, { env });
      t.queries.push(r.error ? { label: String(label), sql: r.sql || sql, error: r.error } : { label: String(label), sql: r.sql, rows: r.rows });
      return r.error ? null : r.rows;
    },

    /* ---- meepzo-be's normal API (demo team) ---- */
    meepzo: {
      lib: meepzo,
      async token(fresh = false) {
        // loginDemo keeps its token 4 minutes; asking it each time (not a case-long cache) avoids an expired token.
        if (!tokenCache || fresh || Date.now() - tokenAt > 3 * 60_000) {
          tokenCache = (await meepzo.loginDemo(env, { allowSeed: false, fresh })).token;
          tokenAt = Date.now();
        }
        return tokenCache;
      },
      loginDemo: (o = {}) => meepzo.loginDemo(env, { allowSeed: false, ...o }),
      async call(method, path, opts = {}) {
        const token = opts.token !== undefined ? opts.token : await t.meepzo.token();
        return meepzo.call(env, method, path, { ...opts, token });
      },
      /** meepzo-be's channel account of this lane's fake account ({ id, connection_status, … }). */
      async channelAccount(fresh = false) {
        if (!channelCache || fresh) channelCache = await meepzo.readAccount(env, await t.meepzo.token(), lane.userId);
        return channelCache;
      },
      has: (name) => typeof meepzo[name] === 'function',
      /** A lib/meepzo.js function by name, or FeatureMissing (for helpers other people add). */
      need(name) {
        if (typeof meepzo[name] !== 'function') throw new FeatureMissing(`lib/meepzo.js ${name}`);
        return meepzo[name];
      },
    },

    /* ---- bulk ---- */
    /**
     * Starts a bulk run on this lane's account (the same as the Bulk page), waits for it, then adds its
     * group L checks and proof to this report. options: the bulk settings (users, keyword, per_second, steps, …).
     */
    async bulk(options = {}) {
      // F53 (8 Dec): the case object that called this. Inside TB-65 a rep calls sub.bulk() (sub = Object.create(t),
      // bulk-k.js repT); what the rep sets on itself (TB-59: sub.erasedContacts) must reach its group L checks.
      const caseT = this && typeof this === 'object' && this.checks === t.checks ? this : t;
      // meepzo-be sends the opening DMs of commenters one per box (3600 ÷ the account's opening hour limit):
      // the bulk's step time limit must cover that queue (raised, never lowered: lib/bulk-time.js).
      let opts = options;
      const ol = await readOpeningLimit(env, null, lane.userId);
      // The floor also adds the case's known outage (its size's `case` options, which bulkOf strips before
      // this call: read from the size) and a 2× load margin with 8+ lanes at once (lib/bulk-time.js).
      const caseOpts = t.def ? sizeFor(t.def, t.big === true).size?.case : null;
      const f = withStepFloor(options, ol.limit, ol.source, { fullQueue: t.big === true, outageSec: outageSecOf(caseOpts || {}), lanes: t.parallelLanes || 1 });
      if (f.note) {
        opts = f.options;
        t.log(f.note);
      }
      // F15: real Meta sends a webhook again when meepzo-be does not answer 200 (e.g. its 503 load shedding,
      // "event_loop_overload", under a big run beside other lanes). Turn the fake's Meta-style retry on for this
      // lane like TB-27 does (a retry the case turned on itself stays as it is; def.metaRetry: false = leave it
      // off). The runner puts ctx.delivery back at case end. lib/bulk.js then lets a user whose action got a
      // 5xx / no answer wait for the resend instead of failing at once (the step time limit still applies).
      if (def.metaRetry !== false) {
        const dm = await optionalModule('delivery');
        if (dm && typeof dm.bulkRetryOn === 'function') {
          const mr = dm.bulkRetryOn(ctx);
          t.log(mr.changed ? `Meta-style retry on for this bulk run (${JSON.stringify(mr.retry)}): a 5xx / no answer from meepzo-be is sent again, like Meta.` : `Meta-style retry already on (${JSON.stringify(mr.retry)}): kept.`);
        }
      }
      // Another lane may be starting its own run this second: postBulkStart tries again on that 409.
      const starting = postBulkStart(env.FAKE_URL, lane.account, opts, { isStopped });
      // The runner can see the start call: a case that ends now (time limit) must still stop this run.
      t.bulkStarting = starting;
      const res = await starting;
      t.bulkStarting = null;
      const j = res.json || {};
      if (!res.ok) throw new Error(`The bulk run did not start: ${j.error || `HTTP ${res.status}`}`);
      t.step(`bulk run started: ${opts.long?.durationHours ? `a ${opts.long.durationHours} h long run` : `${opts.users ?? 10} users`}`);
      let st;
      for (;;) {
        st = w.bulk.status({ limit: 0 });
        if (st && ['done', 'stopped'].includes(st.state) && (st.reportFile || st.reportError)) break;
        if (isStopped() && st && st.state === 'running') w.bulk.stop();
        if (st && st.counts) t.progress(st.counts.total ? (st.counts.done + st.counts.failed + (st.counts.stopped || 0)) / st.counts.total : 0);
        await sleepRaw(1000);
      }
      if (!st.reportFile) throw new Error(`The bulk report was not saved: ${st.reportError}`);
      const br = w.bulk.readReport(st.reportFile);
      // TB-43: users who waited past the step limit because meepzo-be still sent their lane (lib/bulk.js STEP_EXTEND).
      if (br.stepExtend && br.stepExtend.users) t.log(`Bulk step limit: ${br.stepExtend.note}`);
      // F15: user actions meepzo-be answered 5xx / nothing first, that waited for Meta's retry.
      if (br.metaRetry && br.metaRetry.actions) {
        const m = br.metaRetry;
        t.log(`Meta retry: ${m.actions} user action${m.actions === 1 ? '' : 's'} got a 5xx / no answer first and waited for Meta's resend · delivered ${m.delivered} · gave up ${m.gaveUp} · dropped ${m.dropped} · cancelled ${m.cancelled} · still waiting ${m.waiting ?? 0}`);
      }
      // Big size: meepzo-be may still be working through this account's events (intake backlog of all lanes)
      // when the run ends. Before the group L checks, wait while it makes progress (lib/bulk-wait.js settle;
      // only for a run that ended by itself, not one that was stopped). The checks themselves stay as they are.
      const runGroupL = async () => {
        let settled = null;
        if (st.state === 'done' && !isStopped()) {
          settled = await settle(t, { label: 'before the group L checks: meepzo-be finishing this run', since: Math.min(startedAt, br.startedAt || startedAt), users: (br.users || []).filter((u) => u.id && u.status !== 'not started' && u.status !== 'pending').map((u) => u.id) });
        }
        t.step('group L checks (read-only SQL)');
        // t.erasedContacts: the contacts the case itself erased during the run ([{ userId, contactId }], e.g. TB-59);
        // TB-68 / TB-69 read the rows meepzo-be keeps on them (case-report.js ERASE_RULE). Other cases: none.
        const body = await bulkToCaseReport(br, def.id, { db, env, windowEndAt: settled?.extended || t.deferGroupL ? Date.now() : null, erased: caseT.erasedContacts || null, paused: caseT.pausedWindow || null });
        t.checks.push(...body.checks);
        t.queries.push(...body.db.queries);
        t.bulkPart = body.bulk;
        t.checkYourself = body.checkYourself;
        t.groupLDone = true;
        return body;
      };
      // F27b: a case that must finish its own steps first (TB-57: put the paused automations live again and let the
      // kept runs end) sets t.deferGroupL before the run ends and calls t.runGroupL() itself. The runner adds a
      // FAILED check if it never does (case end), so the group L checks are never skipped.
      if (t.deferGroupL) {
        t.runGroupL = runGroupL;
        t.log('group L checks deferred: the case runs them after its own steps (t.runGroupL)');
        if (isStopped()) throw new Stopped('stopped');
        return { bulk: { reportFile: st.reportFile }, checks: [], deferredGroupL: true };
      }
      const body = await runGroupL();
      if (isStopped()) throw new Stopped('stopped');
      return body;
    },
  };
  return t;
}
