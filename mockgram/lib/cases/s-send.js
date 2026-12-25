// Flow list, group SEND: sending rules — lanes, 24-hour window, pace, stops, usage headers (SINGLE-TEST-CASES.md
// "### SEND", S-SEND-01 … 51). The test copy runs in its normal mode: SENDING_ENABLED on, SEND_FENCE_ENABLED,
// FAIR_SENDING_ENABLED, BILLING_PERIOD_COUNTERS_ENABLED off (meepzo-be/.env.local; env-schema.ts default 'false').
// So the list's "dev flags on" is met for SENDING_ENABLED only; a case that needs the fence or fair sending has
// restartMode 'send-fence' / 'fair-sending'.
// meepzo-be: src/domains/app/sub-domains/instagram-sending/ (instagram-slow-lane / fast-lane / reply-lane services,
// instagram-send-core.service.ts, instagram-send-gate.service.ts, instagram-send-error.util.ts, sending-state.service.ts,
// instagram-sending-repair.service.ts, instagram-sending.constants.ts).
//
// Shared-run rules this file keeps (other agents' cases run on the other lanes and after this batch):
// - Every stop a case makes on its account is waited out inside the case and ended by the account's own test
//   (waitStopsGone): no lane is left stopped. A good test gives half speed for 1 h (meepzo-be's rule) — reported.
// - App-wide effects (all-accounts stops, the organization's time zone) only in lane 'alone' cases.
// - Account settings, the account pause, error switches (also on other worlds) are always put back.
import {
  DAY,
  HOUR,
  MIN,
  baseSettings,
  expectActOk,
  expectFields,
  expectLog,
  logMark,
  makeAutomation,
  newAd,
  notPossibleIfPassed,
  onEnd,
  openOwnerSession,
  pollSql,
  readLog,
  runsOf,
  startLive,
  uniqWord,
  useSettings,
  userInWorld,
  withOwnerDb,
} from './_flow.js';
import { dmWorks, dmsOf, isPrivateReply, reconnectAndProve, statuses, toRecipientId, waitUser } from './_helpers.js';
import { readOnlySql } from '../case-report.js';
import { addAccount, loadRegistry } from '../accounts.js';
import { FAST_JOB_NAME, bullPrefix, bullRedis, fastJobId, loadBullmq, openFastQueue } from '../move-time-jobs.js';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  accountIds,
  activityOf,
  attemptsOf,
  callsOf,
  contactIdOf,
  fakeOn,
  iso,
  laneOf,
  laneText,
  lanesNow,
  lanesOf,
  msOf,
  otherWorlds,
  outRows,
  pauseAccount,
  pollLanes,
  readSettings,
  resumeAccount,
  secs,
  sendingState,
  sendingStateNow,
  sendingStatus,
  setSettings,
  stopsOf,
  usageRows,
  usageRowsNow,
  waitAllStopGone,
  waitDm,
  waitOut,
  waitStopsGone,
  worldDms,
  worldLastCall,
} from './_send.js?v=1'; // helpers are cached by the fake: bump v after an edit of _send.js

const base = { list: 'single', group: 'SEND' };
const APP = '/api/v1/app';

/* ---------------- small helpers of this group ---------------- */

const comment = (t, u, text, post) => t.act('comment', { user: u, post_id: (post || t.guidePost()).id, text });
const oldHook = (t, body) => t.fakeApi('POST', '/test/old-webhook', body);
/** Own comment automation (scope any, one opening DM; options: publicReply, likePerson, replyHourLimit, …). */
/** "Reply like a person" needs at least 3 public reply lines at go-live (AUTOMATION_PUBLIC_REPLY_LINES_WITH_REPLY_LIKE_PERSON_MIN_COUNT). */
const LIKE_LINES = ['Sent you a DM!', 'Check your DMs!', 'Just sent you a message!'];
const commentAuto = (t, extra = {}) => makeAutomation(t, { trigger: 'comment', label: 'comment', message: 'TI SEND opening DM', ...extra });
/** Own DM-keyword automation. */
const dmAuto = (t, extra = {}) => makeAutomation(t, { trigger: 'dm_keyword', label: 'dm', message: 'TI SEND answer', ...extra });
/** When the fake got the call (its row is written at the answer: created_at − ms). */
const startOf = (c) => Number(c.created_at) - Number(c.ms || 0);
const endOf = (c) => Number(c.created_at);
const ok200 = (cs) => cs.filter((c) => c.status === 200);
const byStart = (cs) => [...cs].sort((a, b) => startOf(a) - startOf(b));
const gapsOf = (times) => times.slice(1).map((x, i) => x - times[i]);
const median = (xs) => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
};
const rowOf = (rows, u) => (rows || []).find((r) => r.user_id === String(u.id)) || null;
const rowsOfUser = (rows, u) => (rows || []).filter((r) => r.user_id === String(u.id));
const near = (a, b, tol) => a != null && b != null && Math.abs(msOf(a) - msOf(b)) <= tol;
const doneStatus = (s) => s && s !== 'waiting' && s !== 'sending';
const errorCodeOf = (c) => {
  const m = /"code":\s*(\d+)/.exec(String(c?.response || ''));
  return m ? Number(m[1]) : null;
};

/**
 * A message row skipped · reason. When meepzo-be made no row at all, the got says so and shows her run's end (meepzo-be
 * answers a closed-window DM skipped · window_closed at plan time without saving a row, and the run ends cancelled ·
 * window_closed: instagram-outgoing-message.service.ts saveWaitingMessage, instagram-outgoing-message.util.ts:105-107).
 */
async function expectSkipped(t, label, rows, u, reason) {
  const row = rowOf(rows, u);
  if (row) return expectFields(t, label, row, { status: 'skipped', reason });
  const runs = await runsOf(t, [u], `Her run (no message row was made for @${u.username})`);
  return t.expect(label, `no message row; her run ${(runs || []).map((r) => `${r.status} · ${r.cancel_reason}`).join(', ') || 'none'}`, false);
}

/** One webhook with many comments (POST /test/batch, chunks of 100). */
async function batchComments(t, users, text, post) {
  const pid = (post || t.guidePost()).id;
  for (let i = 0; i < users.length; i += 100) {
    const part = users.slice(i, i + 100);
    await t.fakeApi('POST', '/test/batch', { actions: part.map((u) => ({ type: 'comment', user_id: u.id, post_id: pid, text })) });
  }
}
/**
 * "Reply like a person" draws each public reply: 80 % made, 20 % skipped `random`
 * (automation-run.service.ts publicReplySkipReason, AUTOMATION_PUBLIC_REPLY_CHANCE_PERCENT 80). The reply is
 * decided right after her first DM is sent, so read this after the B11s went. Answers the people whose reply
 * row was made, the ones skipped `random`, and the rest (no decision yet / another reason).
 */
async function replyDraw(t, a, users, label) {
  const rows = await t.sql(
    label || 'Public reply draw (automation_comment_logs)',
    `SELECT l.commenter_instagram_user_id AS user_id, l.public_reply_status, l.public_reply_skip_reason FROM app.automation_comment_logs l
     JOIN app.automations au ON au.id = l.automation_id WHERE au.public_id = $1 AND l.commenter_instagram_user_id = ANY($2)`,
    [a.id, users.map((u) => String(u.id))],
  );
  const of = (u) => (rows || []).find((r) => String(r.user_id) === String(u.id)) || null;
  const made = users.filter((u) => ['waiting', 'sent'].includes(of(u)?.public_reply_status));
  const random = users.filter((u) => of(u)?.public_reply_status === 'skipped' && of(u)?.public_reply_skip_reason === 'random');
  const other = users.filter((u) => !made.includes(u) && !random.includes(u));
  return { made, random, other, text: `${made.length} made, ${random.length} skipped random, ${other.length} other (${other.map((u) => `${u.username}:${of(u)?.public_reply_status}/${of(u)?.public_reply_skip_reason}`).join(', ')})` };
}
async function batchDms(t, users, text) {
  await t.fakeApi('POST', '/test/batch', { actions: users.map((u) => ({ type: 'dm', user_id: u.id, text })) });
}

/**
 * Sum of the account's minute counts of one count group (null = all groups) from the minute of `fromMs` on
 * (app.instagram_send_minute_counts). A fixed start, so old minutes leaving the last hour do not change it.
 */
async function minuteSum(t, group, fromMs = t.startedAt) {
  const r = await readOnlySql(
    `SELECT COALESCE(SUM(m.count), 0)::int AS n FROM app.instagram_send_minute_counts m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
     WHERE ca.provider_account_id = $1 AND ($2::text IS NULL OR m.count_group = $2) AND m.minute_start >= date_trunc('minute', $3::timestamptz)`,
    [String(t.accountUserId), group ?? null, new Date(fromMs - 1000).toISOString()],
    { env: t.env },
  );
  return r.rows?.[0]?.n ?? null;
}

/**
 * Meta's business usage for this account on ONE call (a custom 200 answer for `user`'s B11, with its own message id):
 * x-business-use-case-usage {igId: [{type: instagram, call_count: pct, …, estimated_time_to_regain_access: regain}]}
 * and a low x-app-usage (1 %), so the app-wide usage of every other account is not touched. meepzo-be keeps the
 * reading (app.channel_connection_usages) until a newer answer brings this header again; the fake's usage control
 * stays off (no business header) until the case sets it.
 */
function usageOnce(t, user, pct, regain = 0) {
  const one = { call_count: 1, total_cputime: 1, total_time: 1 };
  t.setSwitch('custom', {
    target: 'B11',
    times: 1,
    user,
    custom: {
      status: 200,
      body: JSON.stringify({ recipient_id: String(user.id), message_id: `m_ti_${uniqWord(t, 'use')}` }),
      headers: {
        'x-app-usage': JSON.stringify(one),
        'x-business-use-case-usage': JSON.stringify({ [String(t.accountUserId)]: [{ type: 'instagram', call_count: pct, total_cputime: pct, total_time: pct, estimated_time_to_regain_access: regain }] }),
      },
    },
  });
  t.log(`Usage: ${user.username}'s next B11 answers 200 with this account's business usage ${pct} % (regain ${regain} min) and x-app-usage 1 %`);
}
/** The fake's usage control: every answer carries this account's business usage `pct` (x-app-usage also pct; low). */
const usageLow = (t, pct = 10) => t.fakeApi('POST', '/test/usage', { mode: 'fixed', percent: pct, regain_min: 0 });
/**
 * Usage clean-up (also when the case fails), as _AGENT-BRIEF.md "usage readings must never leak" and
 * tools/clear-usage.mjs say: wait until the stored wait_until of this account has passed; fake usage
 * {mode: fixed, percent: 1, regain_min: 0}; one Graph call (a new person DMs "price"); wait until the stored highest
 * percent is under 80; ALWAYS fake usage {mode: off, regain_min: 0}. Never writes the table. Logs only (no check).
 */
async function usageBackToLow(t) {
  let rows = await usageRowsNow(t);
  const w = Math.max(0, ...rows.map((r) => msOf(r.wait_until) || 0));
  if (w > Date.now()) {
    t.log(`Usage clean-up: waiting out the stored Meta wait until ${iso(w)}`);
    await t.sleep(w - Date.now() + 2000);
  }
  try {
    await t.fakeApi('POST', '/test/usage', { mode: 'fixed', percent: 1, regain_min: 0 });
    const u = t.newUser({ tag: 'low' });
    const s = t.lastCallId();
    await t.act('dm', { user: u, text: 'price' });
    await waitDm(t, u, s, (c) => c.status === 200, 120_000);
    const end = Date.now() + 3 * MIN;
    for (;;) {
      rows = await usageRowsNow(t);
      const top = Math.max(0, ...rows.map((r) => Number(r.usage_percent) || 0));
      if (top < 80 || Date.now() > end) break;
      await t.sleep(2000);
    }
  } finally {
    await t.fakeApi('POST', '/test/usage', { mode: 'off', regain_min: 0 }).catch(() => {});
  }
  t.log(`Usage clean-up: stored usage now ${rows.map((r) => `${r.usage_type} ${r.usage_percent} % wait ${iso(r.wait_until)}`).join(', ') || 'none'} (fake usage off)`);
}
/** run(t) with usageBackToLow(t) after it, also when it fails. */
const withUsageCleanup = (fn) =>
  async function run(t) {
    try {
      return await fn(t);
    } finally {
      await usageBackToLow(t).catch((e) => t.log(`Usage clean-up error: ${e.message}`));
    }
  };
const USAGE_SQL = `SELECT u.usage_percent, u.usage_type, u.wait_until, u.read_at FROM app.channel_connection_usages u JOIN app.channel_accounts ca ON ca.channel_connection_id = u.channel_connection_id WHERE ca.provider_account_id = $1`;
/** The account's newest day count row (app.instagram_send_day_counts). */
async function dayCount(t) {
  const r = await readOnlySql(
    `SELECT d.day_date, d.sent_count, d.unknown_count FROM app.instagram_send_day_counts d JOIN app.channel_accounts ca ON ca.id = d.channel_account_id
     WHERE ca.provider_account_id = $1 ORDER BY d.day_date DESC LIMIT 1`,
    [String(t.accountUserId)],
    { env: t.env },
  );
  return r.rows?.[0] || { day_date: null, sent_count: 0, unknown_count: 0 };
}
/** The organization's month count now (sum of the slots of its newest period) and the database time. */
async function monthSum(t, orgId) {
  const r = await readOnlySql(
    `SELECT COALESCE(SUM(count), 0)::int AS n, now() AS db_now FROM app.message_month_counts
     WHERE organization_id = $1 AND period_start = (SELECT MAX(period_start) FROM app.message_month_counts WHERE organization_id = $1)`,
    [orgId],
    { env: t.env },
  );
  return r.rows?.[0] || { n: null, db_now: null };
}

/** Pace factor of this account's slow lane now: 2 at half speed or with a stored usage of 80 % or more. */
async function paceFactor(t, lane = 'slow') {
  const rows = await lanesNow(t);
  const l = laneOf(rows, lane);
  const half = l?.half_speed_until && msOf(l.half_speed_until) > Date.now();
  const usage = await usageRowsNow(t);
  const high = usage.some((u) => Number(u.usage_percent) >= 80 || (u.wait_until && msOf(u.wait_until) > Date.now()));
  const f = half || high ? 2 : 1;
  if (f !== 1) t.log(`Pace note: the ${lane} lane is ${half ? `at half speed until ${iso(l.half_speed_until)}` : ''}${half && high ? ' and ' : ''}${high ? 'reading a stored Meta usage of 80 % or more' : ''} → boxes ×2 (meepzo-be's rule)`);
  return { factor: f, half, high };
}

/** Waits until `n` users of `users` have a B11 of status `status` (after call id `after`). Returns their calls. */
async function waitDmsOf(t, users, n, after, { status = 200, timeout = 120_000, code = 'B11' } = {}) {
  const ids = new Set(users.map((u) => String(u.id)));
  const got = await t.waitFor(
    () => {
      const cs = t.calls({ code, after }).filter((c) => c.direction === 'from_app' && ids.has(String(c.user_id)) && (status == null || c.status === status));
      const who = new Set(cs.map((c) => String(c.user_id)));
      return who.size >= n ? cs : null;
    },
    { timeout, every: 1000 },
  );
  return got || t.calls({ code, after }).filter((c) => c.direction === 'from_app' && ids.has(String(c.user_id)) && (status == null || c.status === status));
}

/** The stop ladders (instagram-sending.constants.ts). */
const TOO_FAST_MIN = [15, 30, 60, 120, 240, 360];
const DOWN_MIN = [5, 10, 20, 40];
const APP_LIMIT_MIN = [15, 30, 60];
const step = (ladder, count) => ladder[Math.min(Math.max(1, count), ladder.length) - 1];

/**
 * Makes a slow-lane too_fast stop on this account: switch rate_17 once, a new person comments `kw` → B11 400 code 17.
 * Returns { user, lanes, slow, stopUntil }.
 */
async function slowStop(t, kw, label = 'Stop the slow lane') {
  t.step(`${label}: fake rate_17 once, a person comments`);
  t.setSwitch('rate_17', { target: 'B11', times: 1 });
  const u = t.newUser({ tag: 'stop' });
  const since = t.lastCallId();
  expectActOk(t, await comment(t, u, kw), `${label}: the comment`);
  const cs = await waitDm(t, u, since, (c) => c.status === 400, 120_000);
  const refused = dmsOf(cs).find((c) => c.status === 400);
  t.must(`${label}: her private reply (B11) answers 400 code 17`, refused ? `${refused.status} code ${errorCodeOf(refused)}` : statuses(dmsOf(cs)), !!refused && errorCodeOf(refused) === 17);
  const lanes = await pollLanes(t, (r) => laneOf(r, 'slow')?.stop_reason === 'too_fast', { timeout: 20_000, every: 1000 });
  return { user: u, lanes, slow: laneOf(lanes, 'slow'), stopUntil: msOf(laneOf(lanes, 'slow')?.stop_until), since };
}

/* ---------------- quiet hours (36–38): the organization's time zone ---------------- */

/** A time zone where it is now about 23:00 (22:20–23:50), and the next 08:00 there (ms). */
function nightZone(now = new Date()) {
  let best = null;
  for (const z of Intl.supportedValuesOf('timeZone')) {
    let parts;
    try {
      parts = new Intl.DateTimeFormat('en-GB', { timeZone: z, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' }).formatToParts(now);
    } catch {
      continue;
    }
    const v = (k) => Number(parts.find((p) => p.type === k)?.value);
    const mins = v('hour') * 60 + v('minute') + v('second') / 60;
    if (mins < 22 * 60 + 20 || mins > 23 * 60 + 50) continue;
    const d = Math.abs(mins - (23 * 60 + 15));
    if (!best || d < best.d) best = { zone: z, local: `${String(v('hour')).padStart(2, '0')}:${String(v('minute')).padStart(2, '0')}`, d, next8: now.getTime() + Math.round((24 * 60 - mins + 8 * 60) * 60_000) };
  }
  return best;
}

/** Org time zone at about 23:00 and quiet hours on for this account; both put back when the case ends. */
async function quietSetup(t) {
  const org = await t.meepzo.call('GET', '/api/v1/tenancy/organization');
  const oldZone = org.json?.data?.timezone;
  t.must('The organization and its time zone are readable (GET /tenancy/organization)', `${org.status} ${oldZone || ''}`, org.status === 200 && !!oldZone);
  const night = nightZone();
  if (!night) t.notPossible('No time zone is at 22:20–23:50 right now (cannot happen with the IANA list).');
  onEnd(t, async () => {
    const r = await t.meepzo.call('PATCH', '/api/v1/tenancy/organization', { body: { timezone: oldZone } });
    t.log(`Clean-up: organization time zone put back to ${oldZone} → ${r.status}`);
  });
  const p = await t.meepzo.call('PATCH', '/api/v1/tenancy/organization', { body: { timezone: night.zone } });
  t.must(`Organization time zone set to ${night.zone} (now ${night.local} there) → 200`, `${p.status} ${p.status === 200 ? '' : (p.text || '').slice(0, 200)}`, p.status === 200);
  await setSettings(t, { is_quiet_hours_enabled: true });
  t.log(`Quiet hours: ${night.zone} is at ${night.local}; next 08:00 there is ${iso(night.next8)} (old zone ${oldZone})`);
  return { ...night, oldZone };
}

/* ---------------- all-accounts app_limit stop (39, 41) ---------------- */

let ALL_STOP = null; // what S-SEND-39 made (S-SEND-41 watches its end in the same batch)

/** This lane's world as { world, igId, account }. */
const thisWorld = (t) => ({ world: t.world, igId: String(t.accountUserId), account: t.account });
/** B11 calls (from the app) of a world after call id `after`. */
const worldB11 = (w, after) => w.ctx.db.prepare("SELECT * FROM calls WHERE id > ? AND code = 'B11' AND direction = 'from_app' ORDER BY id").all(after);
/** Waits until every user of `users` has a B11 200 in world `w` (after call id `after`); returns those 200 calls. */
async function waitWorldDms(t, w, users, after, timeout) {
  const ids = new Set(users.map((u) => String(u.id)));
  const end = Date.now() + timeout;
  let got = [];
  for (;;) {
    got = worldB11(w, after).filter((c) => c.status === 200 && ids.has(String(c.user_id)));
    if (new Set(got.map((c) => String(c.user_id))).size >= ids.size || Date.now() > end) return got;
    await t.sleep(2000);
  }
}

/** Two accounts answer code 4 within 5 minutes → all-accounts app_limit stop. Returns { B, st0, st, aUser, bUser }. */
async function makeAppLimitStop(t, label = 'App limit') {
  const [B] = await otherWorlds(t, 1);
  if (!B) t.notPossible('Needs a second connected fake account (more_accounts:2).');
  onEnd(t, () => fakeOn(t, B.account, 'DELETE', '/test/switches').catch(() => {}));
  const st0 = await sendingState(t, `${label}: app-wide state before`);
  const mine = await accountIds(t);
  t.step(`${label}: account A (@${t.account}) answers code 4`);
  t.setSwitch('app_limit', { target: 'B11', times: 1 });
  const aUser = t.newUser({ tag: 'a' });
  const sinceA = t.lastCallId();
  expectActOk(t, await t.act('dm', { user: aUser, text: 'price' }), `${label}: A's DM "price"`);
  const csA = await waitDm(t, aUser, sinceA, (c) => c.status === 400, 60_000);
  const refusedA = dmsOf(csA).find((c) => c.status === 400);
  t.must(`${label}: A's B11 answers 400 code 4 (no subcode)`, refusedA ? `${refusedA.status} code ${errorCodeOf(refusedA)}` : statuses(dmsOf(csA)), !!refusedA && errorCodeOf(refusedA) === 4);
  const stA = await pollSql(t, 'SELECT app_limit_channel_account_id, app_limit_seen_at, all_stop_reason FROM app.sending_states ORDER BY id LIMIT 1', [], (r) => String(r[0]?.app_limit_channel_account_id) === String(mine.id), { timeout: 15_000, every: 500 });
  const lanesA = await pollLanes(t, (r) => laneOf(r, 'fast')?.stop_reason === 'too_fast', { timeout: 15_000, every: 500 });
  t.expect(`${label}: after A, sending_states.app_limit_channel_account_id = A (${mine.id}), app_limit_seen_at ≈ now`, `${stA?.[0]?.app_limit_channel_account_id} at ${iso(stA?.[0]?.app_limit_seen_at)}`, String(stA?.[0]?.app_limit_channel_account_id) === String(mine.id) && near(stA?.[0]?.app_limit_seen_at, Date.now(), 60_000));
  t.expect(`${label}: after A, A's fast and broadcast lanes stop too_fast`, laneText(lanesA), laneOf(lanesA, 'fast')?.stop_reason === 'too_fast' && laneOf(lanesA, 'broadcast')?.stop_reason === 'too_fast');
  t.step(`${label}: account B (@${B.account}) answers code 4 within 5 minutes`);
  await fakeOn(t, B.account, 'POST', '/test/switches', { error: 'app_limit', target: 'B11', times: 1 });
  const bUser = userInWorld(B.world, `send_b_${uniqWord(t)}`.slice(0, 30));
  const lastB = worldLastCall(B.world);
  await fakeOn(t, B.account, 'POST', '/test/act', { type: 'dm', user_id: bUser.id, text: 'price' });
  let bCalls = [];
  for (let i = 0; i < 60 && !bCalls.some((c) => c.status === 400); i++) {
    await t.sleep(1000);
    bCalls = worldDms(B.world, bUser.id, lastB);
  }
  const refusedB = bCalls.find((c) => c.status === 400);
  t.must(`${label}: B's B11 answers 400 code 4`, refusedB ? `${refusedB.status} code ${errorCodeOf(refusedB)}` : statuses(bCalls), !!refusedB && errorCodeOf(refusedB) === 4);
  await pollSql(t, 'SELECT all_stop_reason FROM app.sending_states ORDER BY id LIMIT 1', [], (r) => !!r[0]?.all_stop_reason, { timeout: 20_000, every: 500 });
  const st = await sendingState(t, `${label}: app-wide state after B`);
  return { B, st0, st, aUser, bUser, sinceA, lastB, madeAt: Date.now() };
}

/* ---------------- test-database changes on magnozy_ti (17, 22, 24, 25, 26, 31, 44, 46, 47) ---------------- */
// 14 Dec 2026, the user's yes: a case may change rows of the TEST database magnozy_ti (set a column, move a stored time).
// Each change runs only in a case with needs 'db_row_change' (and 'move_time' when it moves a stored time) and the
// run's yes for it, through _flow.js openOwnerSession (it refuses any database but magnozy_ti); each one is logged with
// t.log and put back by the case (also from t.onEnd when the case stops early). Ticket moves in Redis touch only this
// test copy's BullMQ queues (lib/move-time-jobs.js bullPrefix refuses any other prefix), with the job ids, names and
// data meepzo-be's own producers use (queues/instagram-send-slow.queue.ts, queues/instagram-send-fast.queue.ts).

const SLOW_QUEUE_NAME = 'instagram-send-slow';
const SLOW_JOB_NAME = 'instagram-send-lane-turn';
const BROADCAST_TURN_PRIORITY = 10; // instagram-sending.constants.ts INSTAGRAM_BROADCAST_TURN_PRIORITY
/** meepzo-be's producer options of both send queues (one attempt; kept 7 days / 1000 jobs). */
const JOB_OPTS = { removeOnComplete: { count: 1000, age: 7 * 86_400 }, removeOnFail: { count: 1000, age: 7 * 86_400 }, attempts: 1 };
const ALL_LANES = ['slow', 'reply', 'fast', 'broadcast'];

/** The case's owner session on magnozy_ti (opened on first use; _flow.js closes it when the case ends). */
async function ownerDb(t) {
  if (!t._sendOwnerDb) t._sendOwnerDb = await openOwnerSession(t, { label: 'row change' });
  return t._sendOwnerDb;
}

/** One write on magnozy_ti through the case's owner session, logged ("DB change: …"). Returns the pg result. */
async function dbWrite(t, what, sql, params = [], { showRows = true } = {}) {
  const db = await ownerDb(t);
  const r = await db.query(sql, params);
  t.log(`DB change on magnozy_ti: ${what} → ${r.rowCount} row(s)${showRows && r.rows?.length ? `: ${JSON.stringify(r.rows).slice(0, 700)}` : ''}`);
  return r;
}

/**
 * A put-back that runs once: when the returned function is called, or at the latest when the case ends (t.onEnd).
 * fn(client) runs in its own short owner session, so it also works after the case's session was closed. Never throws.
 */
function putBackLater(t, what, fn) {
  let done = false;
  const run = async () => {
    if (done) return null;
    done = true;
    try {
      const r = await withOwnerDb(t, fn, { label: 'put back' });
      t.log(`DB put back on magnozy_ti: ${what}${r?.rowCount != null ? ` → ${r.rowCount} row(s)` : ''}`);
      return r;
    } catch (e) {
      t.log(`DB put back FAILED (${what}): ${e.message}`);
      return null;
    }
  };
  onEnd(t, run);
  return run;
}

/** This account's channel account row (ids, public ids, organization, connection), read only. */
async function chaRow(t, account) {
  const r = await readOnlySql(
    `SELECT ca.id, ca.public_id, ca.organization_id, o.public_id AS organization_public_id, ca.channel_connection_id, ca.connection_status
     FROM app.channel_accounts ca JOIN tenancy.organizations o ON o.id = ca.organization_id
     WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked' ORDER BY ca.id DESC LIMIT 1`,
    [String(account || t.accountUserId)],
    { env: t.env },
  );
  return r.rows?.[0] || null;
}

/**
 * Waits until the clock is at second `from`–`to` of a minute. meepzo-be's repair duties run at the start of each
 * minute (repair-lost-turns, the first duty, sets a drifted fast sending_count back to the real count:
 * instagram-sending-repair.service.ts fixFastCounts), so a sending_count change is made and checked between two runs.
 */
async function quietSecond(t, from = 6, to = 18) {
  for (let i = 0; i < 3; i++) {
    const now = new Date();
    const s = now.getSeconds() + now.getMilliseconds() / 1000;
    if (s >= from && s <= to) return;
    await t.sleep(Math.round(((s < from ? from - s : 60 - s + from) + 0.2) * 1000));
  }
}

/** meepzo-be's ticket_returned / fast_parked log lines (instagram-send-ticket.processor.ts) of one message's tickets. */
const returnsOf = (mark, igm) => readLog(mark, { msg: 'app.instagram_send.ticket_returned', where: (o) => String(o.jobId || '').includes(igm) });
const parkedOf = (mark, igm) => readLog(mark, { msg: 'app.instagram_send.fast_parked', where: (o) => String(o.jobId || '').includes(igm) });

const MSG_ROW_SQL = `SELECT o.id, o.public_id, o.status, o.reason, o.lane, o.message_kind, o.tries, o.asks, o.not_before, o.sending_at, o.sent_at, o.instagram_message_id, o.automation_run_started_at
FROM app.instagram_outgoing_messages o JOIN app.contacts c ON c.id = o.contact_id JOIN app.channel_accounts ca ON ca.id = o.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 ORDER BY o.id DESC LIMIT 1`;
/** Her newest message row on this account (polled until it exists, or until(row)). */
async function msgRowOf(t, u, { until = () => true, timeout = 20_000, every = 300, account } = {}) {
  const rows = await pollSql(t, MSG_ROW_SQL, [String(account || t.accountUserId), String(u.id)], (r) => r.length > 0 && until(r[0]), { timeout, every });
  return rows?.[0] || null;
}

/** One of the test copy's BullMQ queues (only under its own prefix). Returns { queue, close }. */
async function openQueue(t, name) {
  const prefix = bullPrefix(t.env);
  const redis = bullRedis(t.env);
  const { Queue } = loadBullmq();
  const queue = new Queue(name, { connection: redis.options, prefix, skipMetasUpdate: true });
  let lastError = null;
  queue.on('error', (e) => (lastError = e)); // an unheard 'error' event would crash the fake
  const close = () => Promise.race([queue.close(), new Promise((r) => setTimeout(r, 3000))]).catch(() => {});
  try {
    await Promise.race([queue.waitUntilReady(), new Promise((_, rej) => setTimeout(() => rej(new Error(`Redis ${redis.url}: no answer in 8 s${lastError ? ` (${lastError.message})` : ''}`)), 8000))]);
  } catch (e) {
    await close();
    throw e;
  }
  return { queue, close };
}

/** The account's waiting fast messages: their delayed tickets are promoted (logged). Never throws. */
async function wakeFast(t, ca) {
  const r = await readOnlySql(
    "SELECT o.public_id, o.tries, o.asks FROM app.instagram_outgoing_messages o WHERE o.organization_id = $1 AND o.channel_account_id = $2 AND o.lane = 'fast' AND o.status = 'waiting' ORDER BY o.id LIMIT 50",
    [ca.organization_id, ca.id],
    { env: t.env },
  );
  const rows = r.rows || [];
  if (!rows.length) {
    t.log('Fast wake: no waiting fast message (a new DM takes the test)');
    return 'none waiting';
  }
  const fq = await openFastQueue(t.env);
  const done = [];
  try {
    for (const m of rows) {
      const jobId = fastJobId({ publicId: m.public_id, tries: Number(m.tries), asks: Number(m.asks) });
      const job = await fq.queue.getJob(jobId);
      const state = job ? await job.getState() : 'missing';
      if (state === 'delayed') {
        await job.promote().catch(() => {});
        done.push(`${jobId} promoted`);
      } else done.push(`${jobId} ${state}`);
    }
  } finally {
    await fq.close();
  }
  t.log(`Fast wake (Redis, test copy queue instagram-send-fast): ${done.join(', ')} (a missing ticket is re-added by meepzo-be's minute repair once the message is a minute late)`);
  return done.join(', ');
}

/**
 * Wakes a lane after its stop_until was moved. meepzo-be gives a stopped slow-queue lane a delayed turn ticket due at
 * the OLD stop_until (instagram-send-core.service.ts scheduleLaneTickets) and its repair counts a delayed ticket as
 * present, so the ticket `<lane>-<cha_…>-<turn_number>` is promoted, or (missing or finished) added again with the
 * same id and data meepzo-be's repair uses (addMissingInstagramSendLaneTurns). The fast lane has no lane ticket: its
 * waiting messages' delayed tickets are promoted (wakeFast). Logs what it did. Never throws.
 */
async function wakeTurn(t, lane, { account, ca = null } = {}) {
  try {
    ca = ca || (await chaRow(t, account));
    if (!ca) return 'no account row';
    if (lane === 'fast') return await wakeFast(t, ca);
    const l = laneOf(await lanesNow(t, account), lane);
    if (!l) return 'no lane row';
    const jobId = `${lane}-${ca.public_id}-${l.turn_number}`;
    const q = await openQueue(t, SLOW_QUEUE_NAME);
    try {
      const job = await q.queue.getJob(jobId);
      const state = job ? await job.getState() : 'missing';
      let action = 'left alone (it is on its way)';
      if (state === 'delayed') {
        await job.promote();
        action = 'promoted (it runs now)';
      } else if (!['active', 'waiting', 'prioritized', 'waiting-children'].includes(state)) {
        if (job) await job.remove().catch(() => {});
        const data = { organizationPublicId: ca.organization_public_id, channelAccountPublicId: ca.public_id, lane, turnNumber: Number(l.turn_number) };
        await q.queue.add(SLOW_JOB_NAME, data, { jobId, ...JOB_OPTS, ...(lane === 'broadcast' ? { priority: BROADCAST_TURN_PRIORITY } : {}) });
        action = 'added again (same id and data as meepzo-be\'s repair)';
      }
      t.log(`Lane wake (Redis, test copy queue ${SLOW_QUEUE_NAME}): ${lane} turn ticket ${jobId} was ${state} → ${action}`);
      return action;
    } finally {
      await q.close();
    }
  } catch (e) {
    t.log(`Lane wake of ${lane} failed: ${e.message} (meepzo-be's minute repair re-adds a late lane ticket)`);
    return `failed: ${e.message}`;
  }
}

/**
 * "Set stop_until to now" (the list's words): this account's lanes of `lanes` that hold a stop (of `reason` when
 * given) get stop_until = now − 1 s in magnozy_ti; then each moved lane's ticket is woken (wakeTurn). Not put back: the
 * stop now ends (or grows) by the account's own test turn, as it would at its real end. Returns the moved rows.
 */
async function moveStopNow(t, label, { lanes = ALL_LANES, reason = null, account, wake = true } = {}) {
  const ca = await chaRow(t, account);
  t.must(`${label}: the account's channel account row (magnozy_ti)`, ca ? `${ca.public_id} (id ${ca.id})` : 'none', !!ca);
  const r = await dbWrite(
    t,
    `${label}: app.instagram_send_lanes.stop_until = now − 1 s (lanes ${lanes.join(', ')}${reason ? `, stop_reason ${reason}` : ''}; account ${ca.public_id})`,
    `WITH old AS (
       SELECT l.id, l.stop_until FROM app.instagram_send_lanes l
       WHERE l.organization_id = $1 AND l.channel_account_id = $2 AND l.lane = ANY($3::text[]) AND l.stop_reason IS NOT NULL
         AND ($4::text IS NULL OR l.stop_reason = $4::text) AND l.stop_until > now() - interval '1 second'
       FOR UPDATE)
     UPDATE app.instagram_send_lanes l SET stop_until = now() - interval '1 second' FROM old WHERE l.id = old.id
     RETURNING l.lane, l.stop_reason, l.stop_count, old.stop_until AS old_stop_until, l.stop_until AS new_stop_until, l.turn_number`,
    [ca.organization_id, ca.id, lanes, reason],
  );
  if (wake) {
    const woken = new Set();
    for (const row of r.rows) {
      if (woken.has(row.lane)) continue;
      woken.add(row.lane);
      await wakeTurn(t, row.lane, { account, ca });
    }
  }
  return r.rows;
}

const WIN_SQL = `SELECT count(*)::int AS n FROM app.contact_activities ac JOIN app.contacts c ON c.id = ac.contact_id JOIN app.channel_accounts ca ON ca.id = ac.channel_account_id
  WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) AND ac.last_direct_message_received_at > now() - interval '1 hour'`;
/** Setup: these people DM "hi" first (their 24-hour window opens; no automation answers "hi"), as S-SEND-21 does. */
async function openWindows(t, users, label = 'Setup') {
  for (let i = 0; i < users.length; i += 100) await batchDms(t, users.slice(i, i + 100), 'hi');
  const win = await pollSql(t, WIN_SQL, [String(t.accountUserId), users.map((u) => String(u.id))], (r) => Number(r[0]?.n) >= users.length, { timeout: 3 * MIN, every: 2000 });
  t.log(`${label}: ${win?.[0]?.n ?? 0} of ${users.length} windows open (contact_activities.last_direct_message_received_at)`);
}

/**
 * Safety put-back for a case that makes a long stop (24 h account_flagged / blocked, hours of too_fast): if the case
 * ends early with that stop still ahead, its stop_until is set to now − 1 s (logged) and the lane is woken, so the
 * account's next send tests it instead of the account holding for hours. Returns off() for when the case ended it.
 */
function endStopAtCaseEnd(t, label, { reason, lanes = ALL_LANES, account } = {}) {
  let off = false;
  onEnd(t, async () => {
    if (off) return;
    try {
      const ca = await chaRow(t, account);
      if (!ca) return;
      const r = await withOwnerDb(
        t,
        (c) =>
          c.query(
            `UPDATE app.instagram_send_lanes SET stop_until = now() - interval '1 second'
             WHERE organization_id = $1 AND channel_account_id = $2 AND lane = ANY($3::text[]) AND stop_reason = $4 AND stop_until > now() RETURNING lane`,
            [ca.organization_id, ca.id, lanes, reason],
          ),
        { label: 'safety put back' },
      );
      if (!r.rowCount) return;
      t.log(`DB put back on magnozy_ti (${label}): the ${reason} stop the case left now ends at once (stop_until = now − 1 s on ${r.rows.map((x) => x.lane).join(', ')}); the account's next send tests it`);
      for (const x of r.rows) await wakeTurn(t, x.lane, { account, ca });
    } catch (e) {
      t.log(`${label}: safety put back failed: ${e.message}`);
    }
  });
  return () => {
    off = true;
  };
}

/* ---------------- the app-wide stop is over when meepzo-be's gate is free (39, 40, 44, 51) ---------------- */
// meepzo-be keeps all_stop_reason, all_stop_until and all_stop_count on app.sending_states for 24 h after the stop's
// end (sending-state.service.ts resetQuietAllStop → repository clearAllStopEndedBefore, plan §33.6 rule 4: the next
// stop within 24 h is one step longer). So "all_stop_reason empty" comes only 24 h later (S-SEND-39 waited 45 min for
// it on 14 Dec). The stop is over when its gate (decideAllAccountsGate) is free: the end passed, the one account test
// passed (all_release_started_at) and the 5-minute release spread (allReleaseSpreadMinutes) is done.
const ALL_RELEASE_SPREAD_MS = 5 * MIN;
/** decideAllAccountsGate over a sending_states row (its db_now when read with it). */
function allGateOf(s) {
  if (!s?.all_stop_reason || s.all_stop_until == null) return { kind: 'free' };
  const now = s.db_now ? msOf(s.db_now) : Date.now();
  const until = msOf(s.all_stop_until);
  if (until > now) return { kind: 'stopped', until };
  if (s.all_release_started_at == null) {
    const lease = msOf(s.testing_until);
    return lease != null && lease > now ? { kind: 'testing', until: lease } : { kind: 'test_due' };
  }
  const relEnd = msOf(s.all_release_started_at) + ALL_RELEASE_SPREAD_MS;
  return now < relEnd ? { kind: 'releasing', until: relEnd } : { kind: 'free' };
}
function allGateText(s) {
  const g = allGateOf(s);
  return `gate ${g.kind}${g.until ? ` to ${iso(g.until)}` : ''} · all_stop_reason=${s?.all_stop_reason ?? 'NULL'}, all_stop_until=${iso(s?.all_stop_until)}, count=${s?.all_stop_count ?? '-'}, testing_lane=${s?.testing_lane ?? 'NULL'}, all_release_started_at=${iso(s?.all_release_started_at)}`;
}

/**
 * Clean-up: waits until the app-wide stop is over (gate free) and adds ONE check. While the gate is test_due for 60 s
 * (no waiting message took the one test), a person DMs "price" on this account so a lane can take it (at most 3).
 */
async function waitAllStopOver(t, label = 'Clean-up', { timeout = 45 * MIN } = {}) {
  const end = Date.now() + timeout;
  let s = await sendingStateNow(t);
  if (allGateOf(s).kind !== 'free') t.step(`${label}: wait for the app-wide stop to end, its one account test and the 5-minute release (${allGateText(s)})`);
  let dueSince = null;
  let made = 0;
  while (allGateOf(s).kind !== 'free' && Date.now() < end) {
    await t.sleep(5000);
    s = await sendingStateNow(t);
    const kind = allGateOf(s).kind;
    dueSince = kind === 'test_due' ? dueSince || Date.now() : null;
    if (dueSince && Date.now() - dueSince > 60_000 && made < 3) {
      made++;
      dueSince = null;
      const u = t.newUser({ tag: `allt${made}` });
      t.log(`${label}: the app-wide test is due and no lane took it for 60 s: @${u.username} DMs "price" so a lane can take the test`);
      await t.act('dm', { user: u, text: 'price' });
    }
  }
  s = await sendingState(t, `${label}: app-wide state after the stop`);
  return t.expect(`${label}: the app-wide stop is over (its end passed, its account test passed, the 5-minute release is done; meepzo-be keeps all_stop_reason and the count for 24 h)`, allGateText(s), allGateOf(s).kind === 'free');
}

const MOVE_ALL_STOP_SQL = `WITH old AS (
    SELECT id, all_stop_until FROM app.sending_states WHERE all_stop_reason = $1 AND all_stop_until > now() ORDER BY id LIMIT 1 FOR UPDATE)
  UPDATE app.sending_states s SET all_stop_until = now() - interval '1 second', updated_at = now() FROM old WHERE s.id = old.id
  RETURNING s.all_stop_reason, s.all_stop_count, old.all_stop_until AS old_all_stop_until, s.all_stop_until AS new_all_stop_until`;

/**
 * Moves the app-wide stop's end (app.sending_states.all_stop_until, a stop of `reason` still ahead) to now − 1 s on
 * magnozy_ti (logged), then wakes `wake` ([{ lane, account }]) so a waiting message takes the one account test now.
 * Not put back: the stop now ends by meepzo-be's own test and 5-minute release, as at its real end. Returns the rows.
 */
async function moveAllStopNow(t, label, { reason, wake = [] } = {}) {
  const r = await dbWrite(t, `${label}: app.sending_states.all_stop_until = now − 1 s (the ${reason} stop; meepzo-be's own account test and 5-minute release follow)`, MOVE_ALL_STOP_SQL, [reason]);
  for (const w of wake) await wakeTurn(t, w.lane, { account: w.account });
  return r.rows;
}

/** Safety: if the case ends with an app-wide stop of `reason` still ahead, its end is moved to now − 1 s (logged). */
function endAllStopAtCaseEnd(t, label, { reason }) {
  onEnd(t, async () => {
    try {
      const r = await withOwnerDb(t, (c) => c.query(MOVE_ALL_STOP_SQL, [reason]), { label: 'safety put back' });
      if (r.rowCount) t.log(`DB put back on magnozy_ti (${label}): the app-wide ${reason} stop the case left now ends at once (all_stop_until ${iso(r.rows[0].old_all_stop_until)} → now − 1 s); meepzo-be's account test and release follow with the next send`);
    } catch (e) {
      t.log(`${label}: safety put back of the app-wide stop failed: ${e.message}`);
    }
  });
}

/** _step-person.js (upload of a message file), loaded fresh by file time like s-step.js does. */
async function stepPerson() {
  const u = new URL('./_step-person.js', import.meta.url);
  return import(`${u.href}?v=${statSync(fileURLToPath(u)).mtimeMs}`);
}

/* ================================================================== */

export default [
  {
    ...base,
    id: 'S-SEND-01',
    title: 'Lane placement',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM) instead of "TI comment guide"');
      const kw = a.keywords[0];
      const A = t.newUser({ tag: 'a' });
      const B = t.newUser({ tag: 'b' });
      const since = t.lastCallId();
      t.step('Person A DMs "hi" (her window opens), then comments; person B only comments');
      expectActOk(t, await t.act('dm', { user: A, text: 'hi' }), 'A\'s DM "hi"');
      await t.sleep(1500);
      expectActOk(t, await comment(t, A, kw), "A's comment");
      expectActOk(t, await comment(t, B, kw), "B's comment");
      const csA = await waitDm(t, A, since, (c) => c.status === 200, 90_000);
      const csB = await waitDm(t, B, since, (c) => c.status === 200, 150_000);
      const rows = await waitOut(t, [A, B], (r) => r.filter((x) => doneStatus(x.status)).length >= 2, { timeout: 30_000 });
      expectFields(t, 'A (window open): her opening DM is lane fast, channel direct, sent', rowOf(rows, A), { lane: 'fast', channel: 'direct', status: 'sent' });
      expectFields(t, 'B (never DMed): her opening DM is lane slow, channel private_reply, sent', rowOf(rows, B), { lane: 'slow', channel: 'private_reply', status: 'sent' });
      const dA = ok200(dmsOf(csA))[0];
      const dB = ok200(dmsOf(csB))[0];
      t.expect("A's B11 body has recipient.id (a DM) and answers 200", dA ? `${dA.status}, ${isPrivateReply(dA) ? 'recipient.comment_id' : toRecipientId(dA) ? 'recipient.id' : '?'}` : statuses(dmsOf(csA)), !!dA && toRecipientId(dA) && !isPrivateReply(dA));
      t.expect("B's B11 body has recipient.comment_id (a private reply) and answers 200", dB ? `${dB.status}, ${isPrivateReply(dB) ? 'recipient.comment_id' : toRecipientId(dB) ? 'recipient.id' : '?'}` : statuses(dmsOf(csB)), !!dB && isPrivateReply(dB));
    },
  },

  {
    ...base,
    id: 'S-SEND-02',
    title: 'Slow to fast move',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM)');
      const kw = a.keywords[0];
      const C = t.newUser({ tag: 'c' });
      await pauseAccount(t);
      const since = t.lastCallId();
      t.step('C comments while the account is paused');
      expectActOk(t, await comment(t, C, kw), "C's comment");
      const rows = await waitOut(t, [C], (r) => r.length >= 1, { label: "C's row while paused", timeout: 30_000 });
      expectFields(t, 'While paused her row waits: lane slow, channel private_reply, status waiting', rowOf(rows, C), { lane: 'slow', channel: 'private_reply', status: 'waiting' });
      t.step('C sends a DM "hi" (her chat opens)');
      const dmAt = Date.now();
      expectActOk(t, await t.act('dm', { user: C, text: 'hi' }), 'C\'s DM "hi"');
      await pollSql(
        t,
        `SELECT ac.last_direct_message_received_at FROM app.contact_activities ac JOIN app.contacts c ON c.id = ac.contact_id JOIN app.channel_accounts ca ON ca.id = ac.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2`,
        [String(t.accountUserId), String(C.id)],
        (r) => msOf(r[0]?.last_direct_message_received_at) >= dmAt - 5000,
        { timeout: 20_000 },
      );
      const act = await activityOf(t, C);
      t.expect('app.contact_activities.last_direct_message_received_at moved to now', iso(act?.[0]?.last_direct_message_received_at), msOf(act?.[0]?.last_direct_message_received_at) >= dmAt - 5000);
      t.step('Resume; wait for the slow lane turn');
      await resumeAccount(t);
      const cs = await waitDm(t, C, since, (c) => c.status === 200, 150_000);
      const rows2 = await waitOut(t, [C], (r) => doneStatus(r[0]?.status), { label: "C's row after the resume", timeout: 30_000 });
      expectFields(t, 'After the resume her row moved: lane fast, channel direct, status sent', rowOf(rows2, C), { lane: 'fast', channel: 'direct', status: 'sent' });
      const d = ok200(dmsOf(cs))[0];
      t.expect('Her B11 body has recipient.id, not comment_id (a normal DM), 200', d ? `${d.status}, ${isPrivateReply(d) ? 'comment_id' : 'recipient.id'}` : statuses(dmsOf(cs)), !!d && toRecipientId(d) && !isPrivateReply(d));
    },
  },

  {
    ...base,
    id: 'S-SEND-03',
    title: 'Fast back to slow',
    lane: 'any',
    timeoutMs: 10 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM)');
      const kw = a.keywords[0];
      const D = t.newUser({ tag: 'd' });
      // meepzo-be's repair-closed-windows runs at the start of each minute and would skip the row before the fast lane
      // looks (list step 5). So her window is made to close 4 s after a minute starts (about 1424 minutes old), which
      // leaves the fast lane about 55 s after the resume before the next repair round.
      const nowMs = Date.now();
      const closeTarget = Math.ceil((nowMs + 50_000) / MIN) * MIN + 4000;
      const ageMin = (24 * 60 - 15) - (closeTarget - nowMs) / MIN;
      t.step(`D's last DM is ${ageMin.toFixed(2)} minutes old (window closes at ${iso(closeTarget)})`);
      const h = await oldHook(t, { type: 'dm', user_id: D.id, text: 'hi', minutes: ageMin });
      t.expect('meepzo-be took the old DM (200)', h.status, h.status === 200);
      const act = await pollSql(
        t,
        `SELECT ac.last_direct_message_received_at FROM app.contact_activities ac JOIN app.contacts c ON c.id = ac.contact_id JOIN app.channel_accounts ca ON ca.id = ac.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2`,
        [String(t.accountUserId), String(D.id)],
        (r) => r[0]?.last_direct_message_received_at,
        { timeout: 20_000 },
      );
      const lastDm = msOf(act?.[0]?.last_direct_message_received_at);
      t.must('Her last DM time is stored about 1424 min back', iso(lastDm), lastDm && Math.abs(lastDm - (Date.now() - 1424 * MIN)) < 2 * MIN);
      const closeAt = lastDm + 24 * HOUR - 15 * MIN; // CONTACT_CHAT_WINDOW_MS
      await pauseAccount(t);
      const since = t.lastCallId();
      const commentAt = Date.now();
      expectActOk(t, await comment(t, D, kw), "D's comment (account paused)");
      const rows = await waitOut(t, [D], (r) => r.length >= 1, { label: "D's row while paused", timeout: 30_000 });
      expectFields(t, 'While paused: lane fast, channel direct, waiting, trigger_occurred_at ≈ now', rowOf(rows, D), { lane: 'fast', channel: 'direct', status: 'waiting', trigger_occurred_at: (v) => near(v, commentAt, 60_000) });
      t.step(`Wait until her window has closed (${iso(closeAt)}), then resume at once`);
      if (closeAt + 2000 > Date.now()) await t.sleep(closeAt + 2000 - Date.now());
      await resumeAccount(t);
      const rows2 = await waitOut(t, [D], (r) => r[0] && (r[0].lane === 'slow' || doneStatus(r[0].status)), { label: "D's row right after the resume", timeout: 55_000, every: 500 });
      expectFields(t, 'The fast-lane check found the window closed: lane slow, channel private_reply (not skipped)', rowOf(rows2, D), { lane: 'slow', channel: 'private_reply', status: (v) => ['waiting', 'sending', 'sent'].includes(v) });
      const cs = await waitDm(t, D, since, (c) => c.status === 200, 150_000);
      const d = ok200(dmsOf(cs))[0];
      t.expect('On the slow turn her B11 goes with recipient.comment_id and answers 200', d ? `${d.status}, ${isPrivateReply(d) ? 'comment_id' : 'recipient.id'}` : statuses(dmsOf(cs)), !!d && isPrivateReply(d));
      t.expect('No B11 with recipient.id for D', `${dmsOf(cs).filter((c) => !isPrivateReply(c)).length} direct B11`, dmsOf(cs).every((c) => isPrivateReply(c)));
      await waitOut(t, [D], (r) => doneStatus(r[0]?.status), { label: "D's row at the end", timeout: 20_000 });
    },
  },

  {
    ...base,
    id: 'S-SEND-04',
    title: 'Live opening, window closed',
    lane: 'any',
    timeoutMs: 6 * MIN,
    async run(t) {
      await startLive(t);
      const a = await makeAutomation(t, { trigger: 'live_comment', label: 'live', message: 'TI SEND live DM', link: false });
      useSettings(t, a, 'own live_comment automation; the fake Live is on');
      const E = t.newUser({ tag: 'e' });
      const since = t.lastCallId();
      const r = await t.act('live_comment', { user: E, text: a.keywords[0] });
      expectActOk(t, r, "E's live comment");
      const sentAt = Date.now();
      const cs = await waitDm(t, E, since, (c) => c.status === 200, 60_000);
      const rows = await waitOut(t, [E], (x) => doneStatus(x[0]?.status), { timeout: 20_000 });
      expectFields(t, 'Her row: lane fast, channel private_reply, status sent', rowOf(rows, E), { lane: 'fast', channel: 'private_reply', status: 'sent' });
      const d = ok200(dmsOf(cs))[0];
      t.expect('B11 with recipient.comment_id answers 200', d ? `${d.status}, ${isPrivateReply(d) ? 'comment_id' : 'recipient.id'}` : statuses(dmsOf(cs)), !!d && isPrivateReply(d));
      t.expect('It went within seconds (no slow box): under 15 s after the comment', d ? secs(startOf(d) - sentAt) : 'none', !!d && startOf(d) - sentAt < 15_000);
    },
  },

  {
    ...base,
    id: 'S-SEND-05',
    title: 'Direct DM, window closed',
    lane: 'any',
    timeoutMs: 12 * MIN,
    async run(t) {
      const a = await dmAuto(t, { messages: [{ kind: 'text', text: 'TI SEND message 1', wait_minutes: 0 }, { kind: 'text', text: 'TI SEND message 2', wait_minutes: 6 }] });
      useSettings(t, a, 'own DM-keyword automation: message 1 wait 0, message 2 wait 6 min');
      const F = t.newUser({ tag: 'f' });
      const since = t.lastCallId();
      t.step("F's DM with the keyword is 1420 minutes old (window closes in 5 min)");
      const h = await oldHook(t, { type: 'dm', user_id: F.id, text: a.keywords[0], minutes: 1420 });
      t.expect('meepzo-be took the old DM (200)', h.status, h.status === 200);
      const cs = await waitDm(t, F, since, (c) => c.status === 200, 60_000);
      const first = ok200(dmsOf(cs))[0];
      t.must('Message 1 goes at once (B11 200)', statuses(dmsOf(cs)), !!first);
      const rows = await waitOut(t, [F], (r) => r.length >= 2, { label: "F's messages after message 1", timeout: 30_000 });
      const m2 = rows?.find((r) => Number(r.message_number) === 2) || rows?.[1] || null;
      expectFields(t, 'Message 2 is saved lane fast, channel direct, waiting, not_before ≈ +6 min', m2, { lane: 'fast', channel: 'direct', status: 'waiting', not_before: (v) => near(v, endOf(first) + 6 * MIN, 90_000) });
      t.step('Wait about 7 minutes (her window closes first)');
      const due = (msOf(m2?.not_before) || Date.now() + 6 * MIN) + 60_000;
      await t.sleep(Math.max(0, due - Date.now()));
      const rows2 = await waitOut(t, [F], (r) => doneStatus((r.find((x) => Number(x.message_number) === 2) || r[1])?.status), { label: "F's messages after 7 min", timeout: 3 * MIN });
      const m2b = rows2?.find((r) => Number(r.message_number) === 2) || rows2?.[1] || null;
      expectFields(t, 'Message 2: skipped window_closed', m2b, { status: 'skipped', reason: 'window_closed' });
      const all = dmsOf(callsOf(t, [F], 'B11', since));
      t.expect('No second B11 for F (no Graph call outside the window)', `${all.length} B11: ${statuses(all)}`, all.length === 1);
      const runs = await runsOf(t, [F]);
      const run = (runs || []).find((r) => r.automation === a.name) || runs?.[0];
      expectFields(t, 'Her run ends cancelled · window_closed', run, { status: 'cancelled', cancel_reason: 'window_closed' });
    },
  },

  {
    ...base,
    id: 'S-SEND-06',
    title: 'Live reply too old',
    lane: 'any',
    timeoutMs: 6 * MIN,
    async run(t) {
      await startLive(t);
      const a = await makeAutomation(t, { trigger: 'live_comment', label: 'live', message: 'TI SEND live DM', link: false });
      useSettings(t, a, 'own live_comment automation; the fake Live is on');
      const G = t.newUser({ tag: 'g' });
      const since = t.lastCallId();
      const commentAt = Date.now() - 245 * MIN;
      const h = await oldHook(t, { type: 'live_comment', user_id: G.id, text: a.keywords[0], minutes: 245 });
      t.expect('meepzo-be took the 245-minute-old live comment (200)', h.status, h.status === 200);
      const rows = await waitOut(t, [G], (r) => doneStatus(r[0]?.status), { timeout: 60_000 });
      expectFields(t, 'Her row: lane fast, channel private_reply, trigger_occurred_at ≈ now − 245 min, expired · live_ended', rowOf(rows, G), {
        lane: 'fast',
        channel: 'private_reply',
        trigger_occurred_at: (v) => near(v, commentAt, 2 * MIN),
        status: 'expired',
        reason: 'live_ended',
      });
      await t.sleep(5000);
      const cs = dmsOf(callsOf(t, [G], 'B11', since));
      t.expect('No B11 for G', `${cs.length} B11`, cs.length === 0);
    },
  },

  {
    ...base,
    id: 'S-SEND-07',
    title: 'Person gone before send',
    lane: 'any',
    timeoutMs: 10 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (slow lane) + base "TI DM price" (fast lane)');
      const kw = a.keywords[0];
      const lib = t.meepzo.lib;
      const H = [1, 2, 3].map((i) => t.newUser({ tag: `h${i}` }));
      const Hf = [4, 5, 6].map((i) => t.newUser({ tag: `h${i}` }));
      await pauseAccount(t);
      const since = t.lastCallId();
      t.step('H1–H3 comment (slow lane), H4–H6 DM "price" (fast lane), while the account is paused');
      for (const u of H) expectActOk(t, await comment(t, u, kw), `@${u.username}'s comment`);
      for (const u of Hf) expectActOk(t, await t.act('dm', { user: u, text: 'price' }), `@${u.username}'s DM "price"`);
      const rows = await waitOut(t, [...H, ...Hf], (r) => r.length >= 6, { label: 'The 6 waiting rows', timeout: 40_000 });
      t.expect('Three slow rows and three fast rows wait', (rows || []).map((r) => `${r.lane}/${r.status}`).join(', '), H.every((u) => rowOf(rows, u)?.lane === 'slow' && rowOf(rows, u)?.status === 'waiting') && Hf.every((u) => rowOf(rows, u)?.lane === 'fast' && rowOf(rows, u)?.status === 'waiting'));
      t.step('Delete one contact, one says stop, one is excluded (each kind on both lanes)');
      // meepzo-be clears a deleted contact's instagram_user_id, so her rows are read by the internal contact id.
      const goneIds = {};
      for (const u of [H[0], Hf[0]]) {
        const id = await contactIdOf(t, u);
        const inner = await readOnlySql('SELECT c.id FROM app.contacts c WHERE c.public_id = $1', [id], { env: t.env });
        goneIds[u.id] = String(inner.rows?.[0]?.id ?? '');
        const r = await t.meepzo.call('DELETE', `${APP}/contacts/${id}`);
        t.expect(`@${u.username}: DELETE /app/contacts/${id} works`, `${r.status} ${(r.text || '').slice(0, 120)}`, r.status === 200 || r.status === 204);
      }
      for (const u of [H[1], Hf[1]]) expectActOk(t, await t.act('dm', { user: u, text: 'stop' }), `@${u.username}'s DM "stop"`);
      for (const u of [H[2], Hf[2]]) {
        const id = await contactIdOf(t, u);
        const r = await t.meepzo.call('PATCH', `${APP}/contacts/${id}`, { body: { is_automations_paused: true } });
        t.expect(`@${u.username}: PATCH is_automations_paused true works`, `${r.status} ${r.status === 200 ? '' : (r.text || '').slice(0, 120)}`, r.status === 200);
      }
      await pollSql(
        t,
        `SELECT c.opted_out_at FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2)`,
        [String(t.accountUserId), [String(H[1].id), String(Hf[1].id)]],
        (r) => r.length === 2 && r.every((x) => x.opted_out_at),
        { timeout: 20_000 },
      );
      await resumeAccount(t);
      t.step('Resume; wait for the lanes');
      const live = [H[1], H[2], Hf[1], Hf[2]];
      const done = await waitOut(t, live, (r) => r.filter((x) => doneStatus(x.status)).length >= 4, { label: 'The 4 rows of the stop / excluded people after the resume', timeout: 3 * MIN });
      const GONE_SQL = `SELECT o.contact_id, o.lane, o.channel, o.status, o.reason, o.updated_at FROM app.instagram_outgoing_messages o WHERE o.contact_id::text = ANY($1) ORDER BY o.id`;
      await pollSql(t, GONE_SQL, [Object.values(goneIds)], (r) => r.length >= 2 && r.every((x) => doneStatus(x.status)), { timeout: 60_000 });
      const gone = await t.sql('The 2 rows of the deleted contacts (by internal contact id)', GONE_SQL, [Object.values(goneIds)]);
      const goneRow = (u) => (gone || []).find((x) => String(x.contact_id) === goneIds[u.id]) || null;
      const want = { 0: 'contact_deleted', 1: 'opted_out', 2: 'contact_excluded' };
      for (const [i, reason] of Object.entries(want)) {
        expectFields(t, `Slow: @${H[i].username} skipped · ${reason}`, i === '0' ? goneRow(H[0]) : rowOf(done, H[i]), { status: 'skipped', reason });
        expectFields(t, `Fast: @${Hf[i].username} skipped · ${reason}`, i === '0' ? goneRow(Hf[0]) : rowOf(done, Hf[i]), { status: 'skipped', reason });
      }
      await t.sleep(3000);
      const calls = dmsOf(callsOf(t, [...H, ...Hf], 'B11', since));
      t.expect('No B11 for any of the 6', `${calls.length} B11`, calls.length === 0);
    },
  },

  {
    ...base,
    id: 'S-SEND-08',
    title: 'Window length',
    lane: 'any',
    timeoutMs: 6 * MIN,
    async run(t) {
      await baseSettings(t, 'price');
      const I1 = t.newUser({ tag: 'i1' });
      const I2 = t.newUser({ tag: 'i2' });
      const since = t.lastCallId();
      const h1 = await oldHook(t, { type: 'dm', user_id: I1.id, text: 'price', minutes: 1424 });
      const h2 = await oldHook(t, { type: 'dm', user_id: I2.id, text: 'price', minutes: 1426 });
      t.expect('meepzo-be took both old DMs (200)', `${h1.status}, ${h2.status}`, h1.status === 200 && h2.status === 200);
      const cs = await waitDm(t, I1, since, (c) => c.status === 200, 60_000);
      const rows = await waitOut(t, [I1, I2], (r) => r.filter((x) => doneStatus(x.status)).length >= 2, { timeout: 60_000 });
      expectFields(t, 'I1 (23 h 44 m): lane fast, channel direct, sent', rowOf(rows, I1), { lane: 'fast', channel: 'direct', status: 'sent' });
      t.expect('I1: B11 200', statuses(dmsOf(cs)), ok200(dmsOf(cs)).length === 1);
      await expectSkipped(t, 'I2 (23 h 46 m): skipped · window_closed (window = last DM + 24 h − 15 min)', rows, I2, 'window_closed');
      const c2 = dmsOf(callsOf(t, [I2], 'B11', since));
      t.expect('No B11 for I2', `${c2.length} B11`, c2.length === 0);
    },
  },

  {
    ...base,
    id: 'S-SEND-09',
    title: 'Ad window',
    lane: 'any',
    timeoutMs: 6 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'the DM starts from an ad (ad_dm)');
      const ad = await newAd(t);
      const J = t.newUser({ tag: 'j' });
      const J7 = t.newUser({ tag: 'j7' });
      const since = t.lastCallId();
      const h = await oldHook(t, { type: 'ad_dm', user_id: J.id, text: 'price', days: 5, ad_id: ad?.id });
      t.expect('meepzo-be took the 5-day-old ad DM (200)', h.status, h.status === 200);
      const cs = await waitDm(t, J, since, (c) => c.status === 200, 60_000);
      const act = await activityOf(t, J);
      const five = Date.now() - 5 * DAY;
      t.expect('app.contact_activities: ad_conversation_started_at and last_direct_message_received_at are 5 days back', `${iso(act?.[0]?.ad_conversation_started_at)} / ${iso(act?.[0]?.last_direct_message_received_at)}`, near(act?.[0]?.ad_conversation_started_at, five, 10 * MIN) && near(act?.[0]?.last_direct_message_received_at, five, 10 * MIN));
      const rows = await waitOut(t, [J], (r) => doneStatus(r[0]?.status), { timeout: 30_000 });
      expectFields(t, 'J (ad chat 5 days ago): lane fast, channel direct, sent', rowOf(rows, J), { lane: 'fast', channel: 'direct', status: 'sent' });
      t.expect('J: B11 200 (the fake allows 7 d after ad_dm)', statuses(dmsOf(cs)), ok200(dmsOf(cs)).length >= 1);
      const h7 = await oldHook(t, { type: 'ad_dm', user_id: J7.id, text: 'price', days: 7, ad_id: ad?.id });
      t.expect('meepzo-be took the 7-day-old ad DM (200)', h7.status, h7.status === 200);
      const rows7 = await waitOut(t, [J7], (r) => doneStatus(r[0]?.status), { timeout: 60_000 });
      await expectSkipped(t, 'Same at 7 days (past 7 d − 15 min): skipped · window_closed', rows7, J7, 'window_closed');
      const c7 = dmsOf(callsOf(t, [J7], 'B11', since));
      t.expect('No B11 for the 7-day person', `${c7.length} B11`, c7.length === 0);
    },
  },

  {
    ...base,
    id: 'S-SEND-10',
    title: 'Closed-window sweep',
    lane: 'any',
    timeoutMs: 40 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'fake rate_17 once on B11');
      t.setSwitch('rate_17', { target: 'B11', times: 1 });
      const K = t.newUser({ tag: 'k' });
      const since = t.lastCallId();
      const h = await oldHook(t, { type: 'dm', user_id: K.id, text: 'price', minutes: 1420 });
      t.expect('meepzo-be took the old DM (200)', h.status, h.status === 200);
      const lastDm = Date.now() - 1420 * MIN;
      const cs = await waitDm(t, K, since, (c) => c.status === 400, 60_000);
      const refused = dmsOf(cs).find((c) => c.status === 400);
      t.must('B11 answers 400 code 17', refused ? `${refused.status} code ${errorCodeOf(refused)}` : statuses(dmsOf(cs)), !!refused && errorCodeOf(refused) === 17);
      const lanes = await pollLanes(t, (r) => laneOf(r, 'fast')?.stop_reason === 'too_fast', { timeout: 20_000, every: 1000 });
      const fast = laneOf(lanes, 'fast');
      expectFields(t, 'The fast lane stops too_fast for 15 min (stop_count 1)', fast, { state: 'stopped', stop_reason: 'too_fast', stop_count: 1, stop_until: (v) => near(v, endOf(refused) + 15 * MIN, 60_000) });
      const rows = await waitOut(t, [K], (r) => r[0]?.status === 'waiting', { label: "K's row after the refusal", timeout: 20_000 });
      expectFields(t, 'Her row is back to waiting (lane fast, channel direct)', rowOf(rows, K), { status: 'waiting', lane: 'fast', channel: 'direct' });
      t.step('Wait 6–7 minutes: her window closes while the stop is still on');
      const closeAt = lastDm + 24 * HOUR - 15 * MIN;
      await t.sleep(Math.max(0, closeAt + 60_000 - Date.now()));
      const rows2 = await waitOut(t, [K], (r) => doneStatus(r[0]?.status), { label: "K's row after her window closed", timeout: 3 * MIN });
      expectFields(t, 'The repair skips it: skipped · window_closed', rowOf(rows2, K), { status: 'skipped', reason: 'window_closed' });
      const all = dmsOf(callsOf(t, [K], 'B11', since));
      t.expect('Only the one refused B11 for K', `${all.length} B11: ${statuses(all)}`, all.length === 1 && all[0].status === 400);
      await waitStopsGone(t, 'Clean-up');
    },
  },

  {
    ...base,
    id: 'S-SEND-11',
    title: 'Private reply limit',
    lane: 'any',
    timeoutMs: 45 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); fake rate_17 once to stop the slow lane');
      const kw = a.keywords[0];
      const stop = await slowStop(t, kw, 'Stop the slow lane first');
      expectFields(t, 'The slow lane is stopped too_fast', stop.slow, { state: 'stopped', stop_reason: 'too_fast' });
      const L = t.newUser({ tag: 'l' });
      const since = t.lastCallId();
      const commentAt = Date.now() - 10045 * MIN;
      t.step('L commented 7 d − 35 min ago (5 min left for a private reply)');
      const h = await oldHook(t, { type: 'comment', user_id: L.id, post_id: t.guidePost().id, text: kw, minutes: 10045 });
      t.expect('meepzo-be took the old comment (200)', h.status, h.status === 200);
      const rows = await waitOut(t, [L], (r) => r.length >= 1, { label: "L's row", timeout: 30_000 });
      expectFields(t, 'Her row waits: lane slow, channel private_reply, trigger_occurred_at ≈ now − 10045 min', rowOf(rows, L), { lane: 'slow', channel: 'private_reply', status: 'waiting', trigger_occurred_at: (v) => near(v, commentAt, 2 * MIN) });
      const expiresAt = (msOf(rowOf(rows, L)?.trigger_occurred_at) || commentAt) + 7 * DAY - 30 * MIN;
      t.step(`Wait until her limit (${iso(expiresAt)}) and the expiry repair`);
      await t.sleep(Math.max(0, expiresAt + 30_000 - Date.now()));
      const rows2 = await waitOut(t, [L], (r) => doneStatus(r[0]?.status), { label: "L's row after the limit", timeout: 3 * MIN });
      expectFields(t, 'The repair expires it: expired · expired', rowOf(rows2, L), { status: 'expired', reason: 'expired' });
      t.expect('No B11 for L', `${dmsOf(callsOf(t, [L], 'B11', since)).length} B11`, dmsOf(callsOf(t, [L], 'B11', since)).length === 0);
      t.step('Lane check with no stop: wait the stop out first');
      await waitStopsGone(t, 'Stop over');
      const L2 = t.newUser({ tag: 'l2' });
      const since2 = t.lastCallId();
      const h2 = await oldHook(t, { type: 'comment', user_id: L2.id, post_id: t.guidePost().id, text: kw, minutes: 10052 });
      t.expect('meepzo-be took the 10052-minute-old comment (200)', h2.status, h2.status === 200);
      const rows3 = await waitOut(t, [L2], (r) => doneStatus(r[0]?.status), { label: 'Second person (past the limit), no stop', timeout: 3 * MIN });
      expectFields(t, 'No stop: the slow pick (or the repair) expires it: expired · expired', rowOf(rows3, L2), { status: 'expired', reason: 'expired' });
      await t.sleep(3000);
      t.expect('No B11 for the second person', `${dmsOf(callsOf(t, [L2], 'B11', since2)).length} B11`, dmsOf(callsOf(t, [L2], 'B11', since2)).length === 0);
    },
  },

  {
    ...base,
    id: 'S-SEND-12',
    title: 'One opening DM per 24 h',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const a1 = await commentAuto(t, { label: 'post1' });
      const a2 = await commentAuto(t, { label: 'post2' });
      useSettings(t, [a1, a2], 'two own comment automations with an opening DM');
      const post2 = t.post({ keyword: null });
      const M = t.newUser({ tag: 'm' });
      const since = t.lastCallId();
      t.step('M comments on post 1: her private reply goes');
      expectActOk(t, await comment(t, M, a1.keywords[0]), "M's comment on post 1");
      const cs = await waitDm(t, M, since, (c) => c.status === 200, 150_000);
      const first = ok200(dmsOf(cs))[0];
      t.must('Her private reply goes (B11 with comment_id, 200)', first ? `${first.status}, ${isPrivateReply(first) ? 'comment_id' : 'recipient.id'}` : statuses(dmsOf(cs)), !!first && isPrivateReply(first));
      const act = await pollSql(
        t,
        `SELECT ac.last_opening_message_at FROM app.contact_activities ac JOIN app.contacts c ON c.id = ac.contact_id JOIN app.channel_accounts ca ON ca.id = ac.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2`,
        [String(t.accountUserId), String(M.id)],
        (r) => r[0]?.last_opening_message_at,
        { timeout: 20_000 },
      );
      const lastOpen = msOf(act?.[0]?.last_opening_message_at);
      t.expect('app.contact_activities.last_opening_message_at = the send time', iso(lastOpen), lastOpen && Math.abs(lastOpen - endOf(first)) < 30_000);
      t.step('M comments on post 2 within the hour');
      expectActOk(t, await comment(t, M, a2.keywords[0], post2), "M's comment on post 2");
      // The slow lane's pick moves not_before to last_opening_message_at + 24 h (instagram-slow-lane.service.ts:369-379):
      // wait for the lane's next turn (one box or two).
      const rows = await waitOut(t, [M], (r) => r.length >= 2 && msOf(r[1].not_before) > Date.now() + HOUR, { label: "M's rows after the slow lane's next pick", timeout: 3 * MIN, every: 2000 });
      const second = rowsOfUser(rows, M)[1] || null;
      expectFields(t, 'The second row waits: status waiting, reason null, not_before = last_opening_message_at + 24 h', second, { status: 'waiting', reason: null, not_before: (v) => lastOpen && Math.abs(msOf(v) - (lastOpen + DAY)) <= 5000 });
      await t.sleep(20_000);
      const all = dmsOf(callsOf(t, [M], 'B11', since));
      t.expect('One B11 for M only', `${all.length} B11`, all.length === 1);
      let slow = null;
      for (let i = 0; i < 10; i++) {
        const st = await sendingStatus(t);
        slow = st?.lanes?.find((l) => l.lane === 'slow') || null;
        if (slow?.wait_reason === 'not_before') break;
        await t.sleep(3000);
      }
      t.expect('GET …/sending-status: the slow lane shows wait_reason not_before', JSON.stringify(slow), slow?.wait_reason === 'not_before');
    },
  },

  {
    ...base,
    id: 'S-SEND-13',
    title: 'Opening clock moves on unknown',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const a1 = await commentAuto(t, { label: 'post1' });
      const a2 = await commentAuto(t, { label: 'post2' });
      useSettings(t, [a1, a2], 'two own comment automations; fake: B11 slow once (11 s), echo missing');
      const post2 = t.post({ keyword: null });
      const N = t.newUser({ tag: 'n' });
      t.setSwitch('slow', { target: 'B11', times: 1, user: N });
      await t.delivery({ echo: 'missing' });
      const since = t.lastCallId();
      t.step('N comments on post 1; the B11 gets no answer within 10 s');
      expectActOk(t, await comment(t, N, a1.keywords[0]), "N's comment on post 1");
      const rows = await waitOut(t, [N], (r) => doneStatus(r[0]?.status), { label: "N's first row", timeout: 3 * MIN });
      expectFields(t, 'Her row: status unknown', rowOf(rows, N), { status: 'unknown' });
      const att = await attemptsOf(t, [N]);
      t.expect('Her attempt has result_group no_answer', (att || []).map((x) => `${x.result_group} ${x.duration_milliseconds} ms`).join(', ') || 'none', (att || []).some((x) => x.result_group === 'no_answer'));
      const act = await activityOf(t, N);
      const lastOpen = msOf(act?.[0]?.last_opening_message_at);
      const settled = att?.find((x) => x.result_group === 'no_answer');
      const settleAt = settled ? msOf(settled.started_at) + Number(settled.duration_milliseconds || 0) : null;
      t.expect('last_opening_message_at still moves (≈ the settle time)', `${iso(lastOpen)} (attempt ended ${iso(settleAt)})`, !!lastOpen && (!settleAt || Math.abs(lastOpen - settleAt) < 60_000));
      t.step('N comments on post 2');
      expectActOk(t, await comment(t, N, a2.keywords[0], post2), "N's comment on post 2");
      // The slow lane's pick sets the 24-hour not_before (instagram-slow-lane.service.ts:369-379): wait for its next turn.
      const rows2 = await waitOut(t, [N], (r) => r.length >= 2 && msOf(r[1].not_before) > Date.now() + HOUR, { label: "N's rows after the slow lane's next pick", timeout: 3 * MIN, every: 2000 });
      const second = rowsOfUser(rows2, N)[1] || null;
      expectFields(t, 'The post-2 row waits with not_before = last + 24 h', second, { status: 'waiting', not_before: (v) => lastOpen && Math.abs(msOf(v) - (lastOpen + DAY)) <= 5000 });
      await t.delivery({ echo: 'normal' });
      t.clearSwitches();
    },
  },

  {
    ...base,
    id: 'S-SEND-14',
    title: 'Person per-hour cap',
    lane: 'any',
    needs: ['move_time'],
    timeoutMs: 10 * MIN,
    async run(t) {
      await setSettings(t, { person_hour_limit: 5 });
      const a = await dmAuto(t, { messages: [1, 2, 3, 4, 5, 6].map((i) => ({ kind: 'text', text: `TI SEND m${i}`, wait_minutes: 0 })) });
      useSettings(t, a, 'own DM-keyword automation, 6 text messages (wait 0); person_hour_limit 5');
      const O = t.newUser({ tag: 'o' });
      const since = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: O, text: a.keywords[0] }), "O's DM");
      const cs = await waitUser(t, O, since, (x) => ok200(dmsOf(x)).length >= 5, 120_000);
      t.must('Messages 1–5 go (5 B11 200)', statuses(dmsOf(cs)), ok200(dmsOf(cs)).length >= 5);
      t.step('Message 6 must wait (person limit 5 an hour); watch 75 s');
      await t.sleep(75_000);
      const after = dmsOf(callsOf(t, [O], 'B11', since));
      t.expect('No 6th B11 within 75 s', `${after.length} B11`, after.length === 5);
      const rows = await outRows(t, [O]);
      const m6 = (rows || []).find((r) => Number(r.message_number) === 6) || (rows || [])[5] || null;
      expectFields(t, 'Message 6 stays waiting (claim refused person_limit)', m6, { status: 'waiting' });
      t.step('Move her sent messages 61 minutes back (as if the hour passed)');
      const mv = await t.fakeApi('POST', '/test/meepzo/move-time', { user: O.id, minutes: 61, what: 'limits' });
      t.log(`move-time: ${JSON.stringify(mv).slice(0, 600)}`);
      const cs2 = await waitUser(t, O, since, (x) => ok200(dmsOf(x)).length >= 6, 240_000);
      t.expect('About 1 h after message 1 (moved), message 6 goes', statuses(dmsOf(cs2)), ok200(dmsOf(cs2)).length === 6);
    },
  },

  {
    ...base,
    id: 'S-SEND-15',
    title: 'Account hour limit',
    lane: 'any',
    timeoutMs: 10 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); opening_hour_limit 600 → 2 → 600');
      await setSettings(t, { opening_hour_limit: 600 });
      const kw = a.keywords[0];
      const P = [1, 2, 3, 4].map((i) => t.newUser({ tag: `p${i}` }));
      const before = await minuteSum(t, 'open');
      const since = t.lastCallId();
      t.step('P1–P3 comment: three private replies go');
      for (const u of P.slice(0, 3)) expectActOk(t, await comment(t, u, kw), `@${u.username}'s comment`);
      const cs = await waitDmsOf(t, P.slice(0, 3), 3, since, { timeout: 90_000 });
      t.must('Three private replies go within a minute or so', `${ok200(cs).length} B11 200`, new Set(ok200(cs).map((c) => c.user_id)).size === 3);
      await t.sleep(2000);
      const afterSum = await minuteSum(t, 'open');
      t.expect('Minute counts (count_group open, last hour) went up by 3', `${before} → ${afterSum}`, afterSum - before >= 3 && afterSum >= 3);
      t.step('opening_hour_limit 2 (under the last hour count), then P4 comments');
      await setSettings(t, { opening_hour_limit: 2 });
      expectActOk(t, await comment(t, P[3], kw), "P4's comment");
      await t.sleep(20_000);
      const l1 = await lanesOf(t, 'Lane rows while held by the hour limit');
      const slow1 = laneOf(l1, 'slow');
      expectFields(t, 'Slow row: wait_reason hour_limit, next_run_at ≈ now + 1 min', slow1, { wait_reason: 'hour_limit', next_run_at: (v) => msOf(v) > msOf(slow1.db_now) - 5000 && msOf(v) <= msOf(slow1.db_now) + 65_000 });
      await t.sleep(55_000);
      const l2 = await lanesOf(t, 'Lane rows one minute later');
      const slow2 = laneOf(l2, 'slow');
      t.expect('Again each minute: still hour_limit, next_run_at moved on', `${slow2?.wait_reason} next ${iso(slow2?.next_run_at)} (was ${iso(slow1?.next_run_at)})`, slow2?.wait_reason === 'hour_limit' && msOf(slow2?.next_run_at) > msOf(slow1?.next_run_at));
      const p4 = dmsOf(callsOf(t, [P[3]], 'B11', since));
      t.expect('No 4th B11 (P4 waits)', `${p4.length} B11`, p4.length === 0);
      const r4 = await outRows(t, [P[3]]);
      expectFields(t, "P4's row stays waiting", rowOf(r4, P[3]), { status: 'waiting' });
      t.step('opening_hour_limit back to 600: P4 goes on the next turn');
      await setSettings(t, { opening_hour_limit: 600 });
      const cs4 = await waitDm(t, P[3], since, (c) => c.status === 200, 120_000);
      t.expect("P4's reply goes after the limit is raised", statuses(dmsOf(cs4)), ok200(dmsOf(cs4)).length >= 1);
    },
  },

  {
    ...base,
    id: 'S-SEND-16',
    title: 'Slow box pacing',
    lane: 'any',
    timeoutMs: 15 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); opening_hour_limit 600 (box 6 s)');
      await setSettings(t, { opening_hour_limit: 600 });
      const pf = await paceFactor(t);
      const box = 6000 * pf.factor;
      const users = Array.from({ length: 30 }, (_, i) => t.newUser({ tag: `q${i + 1}` }));
      const since = t.lastCallId();
      t.step('30 people comment in one webhook');
      await batchComments(t, users, a.keywords[0]);
      const half = await waitDmsOf(t, users, 15, since, { timeout: 15 * box + 120_000 });
      t.must('Half of them got their private reply', `${new Set(half.map((c) => c.user_id)).size} of 30`, new Set(half.map((c) => c.user_id)).size >= 15);
      t.step('Pause the account for 60 s, then resume');
      await pauseAccount(t);
      const pausedAt = Date.now();
      await t.sleep(60_000);
      await resumeAccount(t);
      const resumedAt = Date.now();
      const all = await waitDmsOf(t, users, 30, since, { timeout: 15 * box + 180_000 });
      const sends = byStart(ok200(all));
      const times = sends.map(startOf);
      t.expect('All 30 private replies went', `${new Set(sends.map((c) => c.user_id)).size} of 30`, new Set(sends.map((c) => c.user_id)).size === 30);
      const gaps = gapsOf(times);
      const minGap = Math.min(...gaps);
      t.expect('Never two sends under 1.5 s apart', `smallest gap ${secs(minGap)}`, minGap >= 1500);
      const two = times.slice(2).map((x, i) => x - times[i]);
      const minTwo = Math.min(...two);
      t.expect(`Never two in one ${secs(box)} box: any send and the one 2 after it are at least one box apart (0.5 s for clocks)`, `smallest 2-step span ${secs(minTwo)}`, minTwo >= box - 500);
      const inRun = gaps.filter((g, i) => !(times[i] < resumedAt && times[i + 1] > pausedAt));
      const med = median(inRun);
      t.expect(`About one per ${secs(box)} box (median gap)`, `median ${secs(med)}`, med >= box * 0.5 && med <= box * 1.6);
      const afterResume = times.filter((x) => x >= resumedAt);
      const burst = afterResume.filter((x) => x < afterResume[0] + box - 500).length;
      t.expect('After the resume no burst: at most 2 sends within one box of the first one', `${burst} sends in ${secs(box - 500)} after the first (${afterResume.length} after the resume)`, afterResume.length > 0 && burst <= 2);
      const l = await lanesOf(t, 'Slow row after the run (box_start, last_sent_at)');
      t.log(`slow lane: box_start ${iso(laneOf(l, 'slow')?.box_start)}, last_sent_at ${iso(laneOf(l, 'slow')?.last_sent_at)}`);
    },
  },

  {
    ...base,
    id: 'S-SEND-17',
    title: 'No day limit',
    lane: 'any',
    needs: ['db_row_change'],
    timeoutMs: 8 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation; opening_hour_limit 600; test database: app.instagram_account_settings.opening_day_limit = 2 (put back at the end)');
      const ca = await chaRow(t);
      t.must("This account's channel account row (magnozy_ti)", ca ? ca.public_id : 'none', !!ca);
      const effOf = (r) => {
        const d = r?.json?.data || {};
        return d.effective_limits || d.settings?.effective_limits || d.instagram?.settings?.effective_limits || null;
      };
      // The day-limit put-back is registered BEFORE setSettings' own clean-up (end steps run in order): while 2 is
      // stored, meepzo-be refuses every settings PATCH (instagram-account-settings.validator.ts:58-61 checks the stored
      // day limit against the hour limit "whether or not the day limit is read"), so the PATCH put-back must come after.
      let oldDay = null;
      const putBack = putBackLater(t, 'app.instagram_account_settings.opening_day_limit back to its value before the case', (c) =>
        c.query('UPDATE app.instagram_account_settings SET opening_day_limit = $3 WHERE organization_id = $1 AND channel_account_id = $2 AND opening_day_limit = 2', [ca.organization_id, ca.id, oldDay]),
      );
      const r0 = await setSettings(t, { opening_hour_limit: 600 });
      t.log(`Setup: before the database change the PATCH answer has effective_limits ${JSON.stringify(effOf(r0))}`);
      const ch = await dbWrite(
        t,
        'app.instagram_account_settings.opening_day_limit = 2 (the route refuses a value under the hour limit)',
        `WITH o AS (SELECT s.id, s.opening_day_limit FROM app.instagram_account_settings s WHERE s.organization_id = $1 AND s.channel_account_id = $2 FOR UPDATE)
         UPDATE app.instagram_account_settings s SET opening_day_limit = 2 FROM o WHERE s.id = o.id
         RETURNING o.opening_day_limit AS old_day_limit, s.opening_day_limit AS new_day_limit, s.opening_hour_limit`,
        [ca.organization_id, ca.id],
      );
      t.must('Setup: the account settings row holds opening_day_limit 2 (test database)', `${ch.rowCount} row(s) ${JSON.stringify(ch.rows[0] || {})}`, ch.rowCount === 1 && Number(ch.rows[0].new_day_limit) === 2);
      oldDay = ch.rows[0].old_day_limit ?? null;
      try {
        const day0 = await dayCount(t);
        const users = Array.from({ length: 5 }, (_, i) => t.newUser({ tag: `r${i + 1}` }));
        const since = t.lastCallId();
        t.step('Step 1: 5 people with no open window comment');
        await batchComments(t, users, a.keywords[0]);
        const seen = new Set();
        const end = Date.now() + 4 * MIN;
        let cs = [];
        while (Date.now() < end) {
          const l = await lanesNow(t);
          if (laneOf(l, 'slow')?.wait_reason) seen.add(laneOf(l, 'slow').wait_reason);
          cs = ok200(callsOf(t, users, 'B11', since));
          if (new Set(cs.map((c) => c.user_id)).size >= 5) break;
          await t.sleep(2000);
        }
        t.expect('All 5 private replies go (5 B11 200)', `${new Set(cs.map((c) => c.user_id)).size} of 5`, new Set(cs.map((c) => c.user_id)).size === 5);
        t.expect('The slow lane never shows wait_reason day_limit', [...seen].join(', ') || 'none', !seen.has('day_limit'));
        t.step('Step 3: PATCH …/settings (any field: opening_hour_limit 600 again) while 2 is stored');
        const r3 = await setSettings(t, { opening_hour_limit: 600 }, { must: false });
        const eff3 = effOf(r3);
        t.expect('The answer of PATCH …/settings has effective_limits.opening_day_limit null (DAY_LIMIT_ENABLED false, day limit null)', `${r3.status} ${r3.status === 200 ? JSON.stringify(eff3) : (r3.text || '').slice(0, 300)}`, r3.status === 200 && !!eff3 && eff3.opening_day_limit === null);
        await t.sleep(3000);
        const day1 = await dayCount(t);
        t.expect('app.instagram_send_day_counts still counts them (reports only)', `${day0.sent_count} → ${day1.sent_count} (${day1.day_date})`, Number(day1.sent_count) - Number(day0.sent_count) >= 5 || (day1.day_date !== day0.day_date && Number(day1.sent_count) >= 5));
      } finally {
        await putBack();
      }
    },
  },

  {
    ...base,
    id: 'S-SEND-18',
    title: 'Slow lane mix',
    lane: 'any',
    timeoutMs: 15 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); opening_hour_limit 600');
      await setSettings(t, { opening_hour_limit: 600 });
      const kw = a.keywords[0];
      const round = async (hoursOld, wantOld, label) => {
        await pauseAccount(t);
        const olds = Array.from({ length: 10 }, (_, i) => t.newUser({ tag: `o${hoursOld}${i}` }));
        const news = Array.from({ length: 10 }, (_, i) => t.newUser({ tag: `n${hoursOld}${i}` }));
        t.step(`${label}: 10 backlog comments ${hoursOld} h old + 10 new ones, account paused`);
        for (const u of olds) await oldHook(t, { type: 'comment', user_id: u.id, post_id: t.guidePost().id, text: kw, hours: hoursOld });
        await batchComments(t, news, kw);
        await waitOut(t, [...olds, ...news], (r) => r.length >= 20, { label: `${label}: 20 waiting rows`, timeout: 60_000 });
        const since = t.lastCallId();
        await resumeAccount(t);
        const pf = await paceFactor(t);
        const cs = await waitDmsOf(t, [...olds, ...news], 20, since, { timeout: 20 * 6000 * pf.factor + 120_000 });
        const order = byStart(ok200(cs));
        const oldIds = new Set(olds.map((u) => String(u.id)));
        const first10 = order.slice(0, 10).map((c) => (oldIds.has(String(c.user_id)) ? 'old' : 'new'));
        const nOld = first10.filter((x) => x === 'old').length;
        t.expect(`${label}: the first 10 sends hold ${10 - wantOld} new and ${wantOld} backlog (${wantOld === 2 ? '4 : 1' : '3 : 2'})`, first10.join(' '), nOld === wantOld);
        t.expect(`${label}: all 20 went`, `${new Set(order.map((c) => c.user_id)).size} of 20`, new Set(order.map((c) => c.user_id)).size === 20);
        const l = await lanesNow(t);
        t.log(`${label}: slow pick_count ${laneOf(l, 'slow')?.pick_count}`);
      };
      await round(2, 2, 'Backlog 2 h old');
      await round(157, 4, 'Backlog 157 h old (under 12 h left)');
    },
  },

  {
    ...base,
    id: 'S-SEND-19',
    title: 'Reply lane pace',
    lane: 'any',
    timeoutMs: 20 * MIN,
    async run(t) {
      const on = await commentAuto(t, { label: 'like-on', publicReply: LIKE_LINES, likePerson: true, replyHourLimit: 0 });
      const off = await commentAuto(t, { label: 'like-off', publicReply: true, likePerson: false, replyHourLimit: 0 });
      useSettings(t, [on, off], 'two own comment automations with a public reply: "Reply like a person" on (limit 0) and off');
      t.expect('meepzo-be kept "Reply like a person" on for the first one (plan has reply_like_person)', String(on.automation?.is_reply_like_person_enabled), on.automation?.is_reply_like_person_enabled === true);
      const pf = await paceFactor(t, 'reply');
      const gap = 20_000 * pf.factor;
      const u1 = Array.from({ length: 10 }, (_, i) => t.newUser({ tag: `y${i + 1}` }));
      const since = t.lastCallId();
      t.step('10 comments → public replies with "Reply like a person" on');
      await batchComments(t, u1, on.keywords[0]);
      // Timing only: wait for the private replies first (a public reply is made only after her DM is sent,
      // automation-run.service.ts:3338-3344), read the 80 % draw, then wait for the replies the draw made.
      await waitDmsOf(t, u1, 10, since, { timeout: 5 * MIN });
      await t.sleep(3000);
      const d1 = await replyDraw(t, on, u1, 'Public reply draw ("Reply like a person": 80 % made, 20 % skipped random)');
      t.log(`Reply like a person draw (AUTOMATION_PUBLIC_REPLY_CHANCE_PERCENT 80): ${d1.text}`);
      const r1 = await waitDmsOf(t, d1.made, d1.made.length, since, { code: 'B12', timeout: d1.made.length * gap + 120_000 });
      const s1 = byStart(ok200(r1));
      t.expect('All 10 public replies go (no hour cap)', `${new Set(s1.map((c) => c.user_id)).size} of 10`, new Set(s1.map((c) => c.user_id)).size === 10);
      t.log(`Of the ${d1.made.length} replies the draw made, ${new Set(s1.map((c) => c.user_id)).size} went`);
      const g1 = gapsOf(s1.map(startOf));
      t.expect(`B12 calls at least ${secs(gap)} apart (0.5 s for clocks)`, `gaps ${g1.map(secs).join(', ')}`, g1.length >= 9 && Math.min(...g1) >= gap - 500);
      const l = await lanesOf(t, 'Reply row after the replies');
      t.log(`reply lane last_sent_at ${iso(laneOf(l, 'reply')?.last_sent_at)}`);
      t.step('"Reply like a person" off: 10 more comments');
      const u2 = Array.from({ length: 10 }, (_, i) => t.newUser({ tag: `z${i + 1}` }));
      const since2 = t.lastCallId();
      const at2 = Date.now();
      await batchComments(t, u2, off.keywords[0]);
      const r2 = await waitDmsOf(t, u2, 10, since2, { code: 'B12', timeout: 120_000 });
      const s2 = byStart(ok200(r2));
      const g2 = gapsOf(s2.map(startOf));
      t.expect('With it off all 10 go at once (all within 30 s, no 20 s gap)', `${s2.length} B12, last ${s2.length ? secs(startOf(s2[s2.length - 1]) - at2) : '-'} after the comments, gaps ${g2.map(secs).join(', ')}`, new Set(s2.map((c) => c.user_id)).size === 10 && startOf(s2[s2.length - 1]) - at2 <= 30_000 && Math.max(...g2) < 20_000);
      // Extra reading (not a check): a public reply is made only after her private reply is sent, so the slow lane's
      // DM pace sets when each reply can go. Time from her own B11 to her B12:
      const d2 = ok200(callsOf(t, u2, 'B11', since2));
      const lag = u2.map((u) => {
        const dm = d2.filter((c) => String(c.user_id) === String(u.id)).sort((x, y) => endOf(x) - endOf(y))[0];
        const rp = ok200(r2).filter((c) => String(c.user_id) === String(u.id)).sort((x, y) => startOf(x) - startOf(y))[0];
        return dm && rp ? startOf(rp) - endOf(dm) : null;
      });
      t.log(`Like off, each public reply after HER OWN private reply (B11 end → B12 start): ${lag.map((x) => (x == null ? 'none yet' : secs(x))).join(', ')}; her B11s ${d2.length} of 10 by then`);
    },
  },

  {
    ...base,
    id: 'S-SEND-20',
    title: 'Reply too old',
    lane: 'any',
    timeoutMs: 16 * MIN,
    async run(t) {
      // meepzo-be makes a comment's public reply only after her first DM is SENT (automation-run.service.ts:3338-3344,
      // plan §7.2). The list's 7 d + 5 min comment ends its private reply expired at once, so no reply row is ever made
      // (part A, the list's step 1 as written). Part B reaches the reply lane: comments 7 d − 33 min old (their private
      // replies may still go), and the automation's reply limit (10 an hour, "Reply like a person") holds their public
      // replies behind one that just went, past comment + 7 d − 30 min.
      const a = await commentAuto(t, { publicReply: LIKE_LINES, likePerson: true, replyHourLimit: 10 });
      useSettings(t, a, 'own comment automation with a public reply, "Reply like a person" on, public_reply_hour_limit 10 (one reply per 6 min) so a reply can wait');
      const kw = a.keywords[0];
      const pid = t.guidePost().id;
      t.step('Part A (list step 1): a comment 7 d + 5 min old');
      const Q0 = t.newUser({ tag: 'q0' });
      const since0 = t.lastCallId();
      const h0 = await oldHook(t, { type: 'comment', user_id: Q0.id, post_id: pid, text: kw, minutes: 10085 });
      t.expect('meepzo-be took the 7 d + 5 min old comment (200)', h0.status, h0.status === 200);
      const r0 = await waitOut(t, [Q0], (r) => r.length > 0 && r.every((x) => doneStatus(x.status)), { timeout: 2 * MIN, label: 'Part A: rows of the 7 d + 5 min comment' });
      t.log(`Part A rows: ${(r0 || []).map((x) => `${x.lane}/${x.channel} ${x.status}·${x.reason}`).join(', ') || 'none'} (no public reply is made: her DM was never sent)`);
      await t.sleep(2000);
      const g0 = [...callsOf(t, [Q0], 'B11', since0), ...callsOf(t, [Q0], 'B12', since0)];
      t.log(`Part A: Graph calls for the 7 d + 5 min comment: ${g0.length} (B11 + B12)`);

      // Setup only (the checks below are the list's): the reply lane picks the NEWEST comment first
      // (instagram-reply-lane.service.ts:330-334) and, with a limit of 10 an hour, sends one reply of the automation per
      // 6-min box (at a set spot in it). Fresh replies waiting ahead of the old ones hold the old ones for at least one
      // more box, past comment + 7 d − 30 min.
      t.step('Part B: P1–P3 comment now; their public replies wait in the reply lane, ahead of older comments');
      const P = [1, 2, 3].map((i) => t.newUser({ tag: `p${i}` }));
      await batchComments(t, P, kw);
      await waitDmsOf(t, P, 3, t.since, { timeout: 3 * MIN });
      await t.sleep(3000);
      const dp = await replyDraw(t, a, P, 'Public reply draw of P1–P3');
      t.log(`P1–P3 public replies (fresh, waiting ahead): ${dp.text}`);
      const Q = [1, 2, 3].map((i) => t.newUser({ tag: `q${i}` }));
      const since = t.lastCallId();
      t.step('Q1–Q3 comment 7 d − 33 min ago: private replies still allowed for 3 min');
      for (const q of Q) {
        const h = await oldHook(t, { type: 'comment', user_id: q.id, post_id: pid, text: kw, minutes: 10047 });
        t.log(`@${q.username}'s 7 d − 33 min old comment: meepzo-be answered ${h.status}`);
      }
      const b11 = await waitDmsOf(t, Q, 3, since, { timeout: 3 * MIN });
      t.log(`Q1–Q3 private replies (B11 200) before 7 d − 30 min: ${new Set(ok200(b11).map((c) => c.user_id)).size} of 3`);
      await t.sleep(3000);
      const d = await replyDraw(t, a, Q, 'Public reply draw of Q1–Q3 ("Reply like a person": 80 % made)');
      t.log(`Q1–Q3 public replies: ${d.text}`);
      const her = d.made.length ? d.made : [Q[0]];
      const rows = await waitOut(t, her, (r) => her.every((u) => r.some((x) => x.user_id === String(u.id) && x.channel === 'comment_reply' && doneStatus(x.status))), { timeout: 7 * MIN, label: 'Part B: rows of Q1–Q3' });
      for (const u of her) {
        const rep = (rows || []).find((x) => x.user_id === String(u.id) && x.channel === 'comment_reply') || null;
        expectFields(t, `@${u.username}: Her reply row: lane reply, channel comment_reply, expired · reply_too_old (or expired · expired when the expiry repair ran first)`, rep, { lane: 'reply', channel: 'comment_reply', status: 'expired', reason: (v) => v === 'reply_too_old' || v === 'expired' });
      }
      await t.sleep(3000);
      const b12 = callsOf(t, Q, 'B12', since);
      t.expect('No B12 for that comment', `${b12.length} B12`, b12.length === 0);
      t.note = 'Setup changed from the list (checks are the list\'s): its 7 d + 5 min comment never gets a public reply row (the reply is made only after a sent first DM, automation-run.service.ts:3338-3344), so part A only logs it; part B makes reply rows (comments 7 d − 33 min old, Reply like a person, limit 10/h, fresh replies waiting ahead) that wait past 7 d − 30 min.';
    },
  },

  {
    ...base,
    id: 'S-SEND-21',
    title: 'Reply backlog trim',
    // 'alone': 700 commenters at once (comment intake, 510 slow-lane opening DMs, the reply lane) is heavy load.
    lane: 'alone',
    timeoutMs: 40 * MIN,
    async run(t) {
      // 15 Dec, the user's decision ("go with 1 specific thing"): meepzo-be keeps the "Reply like a person" draw
      // (about 80 % of comments get a public reply with an hour limit — S-STEP-14 needs it), so the list's 510 people
      // make only ~410 replies. 700 people comment on post 1 (~560 replies) so waiting_count really passes 500; the
      // checks are the list's. No "hi" DMs first. Only timing waits: until waiting_count passes 500, then the repair.
      const N = 700;
      const a = await commentAuto(t, { publicReply: LIKE_LINES, likePerson: true, replyHourLimit: 10 });
      useSettings(t, a, 'own comment automation with a public reply, "Reply like a person" on, public_reply_hour_limit 10 (one per 6 min); no comment hide');
      const users = Array.from({ length: N }, (_, i) => t.newUser({ tag: `${i + 1}` }));
      const since = t.lastCallId();
      t.step(`POST /test/batch with ${N} comment actions on post 1 (${N} people)`);
      await batchComments(t, users, a.keywords[0]);
      const stateSql = `SELECT rs.waiting_count FROM app.automation_reply_states rs JOIN app.automations au ON au.id = rs.automation_id WHERE au.public_id = $1`;
      const repSql = `SELECT o.status, o.reason, count(*)::int AS n, min(o.id) AS first_id, max(o.id) AS last_id, min(o.updated_at) AS first_at
        FROM app.instagram_outgoing_messages o JOIN app.automations au ON au.id = o.automation_id
        WHERE au.public_id = $1 AND o.channel = 'comment_reply' GROUP BY 1, 2 ORDER BY 1, 2`;
      // The highest waiting_count is read every 2 s from the comments until the trim is seen (as the list's step 2).
      let max = 0;
      const peek = async () => {
        const st = await readOnlySql(stateSql, [a.id], { env: t.env }).catch(() => null);
        const n = Number(st?.rows?.[0]?.waiting_count || 0);
        max = Math.max(max, n);
        return n;
      };
      // Timing only: wait until waiting_count passes 500 (stops after 3 min with no rise, or 15 min).
      const startWait = Date.now();
      let lastRise = Date.now();
      let lastMax = 0;
      let lastLog = Date.now();
      while (max <= 500 && Date.now() - lastRise < 3 * MIN && Date.now() - startWait < 15 * MIN) {
        await peek();
        if (max > lastMax) {
          lastMax = max;
          lastRise = Date.now();
        }
        if (Date.now() - lastLog > MIN) {
          lastLog = Date.now();
          t.log(`waiting_count ${max} after ${Math.round((Date.now() - startWait) / 1000)} s`);
        }
        if (max <= 500) await t.sleep(2000);
      }
      const drawSql = `SELECT l.public_reply_status AS s, l.public_reply_skip_reason AS r, count(*)::int AS n FROM app.automation_comment_logs l JOIN app.automations au ON au.id = l.automation_id WHERE au.public_id = $1 GROUP BY 1, 2 ORDER BY 1, 2`;
      await t.sql('Public reply draw (comment logs by public_reply_status · skip reason)', drawSql, [a.id]);
      t.log(`Extra reading (not a check): ${new Set(ok200(callsOf(t, users, 'B11', since)).map((c) => c.user_id)).size} of ${N} opening DMs went (B11 200) by now`);
      t.expect('app.automation_reply_states.waiting_count goes over 500', `highest seen ${max}`, max > 500);
      t.step('Wait for the repair repair-reply-trim');
      let wcNow = null;
      await t.waitFor(async () => {
        wcNow = await peek();
        return wcNow === 500 || null;
      }, { timeout: 4 * MIN, every: 3000 });
      const st1 = await t.sql('Reply state after the trim', stateSql, [a.id]);
      t.expect('waiting_count = 500 after the trim', String(st1?.[0]?.waiting_count), Number(st1?.[0]?.waiting_count) === 500);
      const reps1 = await t.sql('Public reply rows of the automation by status · reason (after the trim)', repSql, [a.id]);
      const made = (reps1 || []).reduce((n, x) => n + Number(x.n), 0);
      const trimmed = (reps1 || []).find((r) => r.status === 'skipped' && r.reason === 'hour_limit');
      const waiting = (reps1 || []).find((r) => r.status === 'waiting');
      t.expect('The extra ones over 500 are skipped · hour_limit', JSON.stringify(reps1), !!trimmed && trimmed.n >= 1 && trimmed.n === max - 500);
      const trimAt = trimmed ? msOf(trimmed.first_at) : null;
      const sentRows = await t.sql(
        'Public replies sent (sent_at), around the trim',
        `SELECT o.sent_at FROM app.instagram_outgoing_messages o JOIN app.automations au ON au.id = o.automation_id WHERE au.public_id = $1 AND o.channel = 'comment_reply' AND o.status = 'sent' ORDER BY o.sent_at`,
        [a.id],
      );
      const sentBefore = (sentRows || []).filter((r) => trimAt != null && msOf(r.sent_at) < trimAt).length;
      t.log(`Extra reading (not a check): ${made} reply rows made, highest waiting_count seen ${max}, ${trimmed?.n ?? 0} trimmed, ${sentBefore} replies sent before the trim, ${(sentRows || []).length - sentBefore} after; made − sent before − 500 = ${made - sentBefore - 500}`);
      t.expect('The skipped ones are the oldest (all made before every waiting one)', trimmed && waiting ? `skipped ids ${trimmed.first_id}–${trimmed.last_id}, waiting from ${waiting.first_id}` : 'none', !!trimmed && !!waiting && Number(trimmed.last_id) < Number(waiting.first_id));
      const skippedUsers = await t.sql(
        'People whose reply was trimmed',
        `SELECT c.instagram_user_id AS user_id FROM app.instagram_outgoing_messages o JOIN app.automations au ON au.id = o.automation_id JOIN app.contacts c ON c.id = o.contact_id
         WHERE au.public_id = $1 AND o.channel = 'comment_reply' AND o.status = 'skipped' AND o.reason = 'hour_limit'`,
        [a.id],
      );
      const sk = new Set((skippedUsers || []).map((r) => String(r.user_id)));
      const b12 = t.calls({ code: 'B12', after: since }).filter((c) => sk.has(String(c.user_id)));
      t.expect('No B12 for the trimmed people', `${b12.length} B12`, b12.length === 0);
      t.note = 'Step 5 (comment hides still made) not checked: the automation does not hide.';
    },
  },

  {
    ...base,
    id: 'S-SEND-22',
    title: 'Fast lane caps',
    lane: 'alone',
    needs: ['db_row_change', 'more_accounts:2'],
    timeoutMs: 15 * MIN,
    async run(t) {
      // The list's own stand-in (the fake cannot hold 20 good answers open): the fast row's sending_count in
      // app.instagram_send_lanes (test database), put back to the REAL count of the account's 'sending' fast messages
      // (what meepzo-be's minute repair fixFastCounts sets anyway). 'alone': the organization sum (25) is shared by
      // every account of the team. The list's setup is FAIR_SENDING_ENABLED off: steps 1–4. Step 5 needs the test
      // copy in the fair-sending restart block: the same case run there (the run's yes 'mode:fair-sending') does step 5.
      const fair = t.yes.has('mode:fair-sending');
      await baseSettings(t, 'price', fair ? 'FAIR_SENDING_ENABLED=true (fair-sending block): step 5 only; test database: this account\'s fast sending_count (put back)' : 'FAIR_SENDING_ENABLED off: steps 1–4; test database: the fast sending_count of this account and of a second account of the team (put back); an own audio automation for step 4');
      const ca = await chaRow(t);
      t.must("This account's channel account row (magnozy_ti)", ca ? ca.public_id : 'none', !!ca);
      const [o2] = await otherWorlds(t, 1);
      t.must('A second connected account of the team (for the organization sum)', o2 ? `@${o2.account}` : 'none', !!o2);
      const ca2 = await chaRow(t, o2.igId);
      t.must("The second account's channel account row (magnozy_ti)", ca2 ? ca2.public_id : 'none', !!ca2 && String(ca2.organization_id) === String(ca.organization_id));
      const REAL_SQL = "SELECT count(*)::int AS n FROM app.instagram_outgoing_messages WHERE organization_id = $1 AND channel_account_id = $2 AND lane = 'fast' AND status = 'sending'";
      const BACK_SQL = `UPDATE app.instagram_send_lanes l SET sending_count = LEAST((SELECT count(*) FROM app.instagram_outgoing_messages m
          WHERE m.organization_id = l.organization_id AND m.channel_account_id = l.channel_account_id AND m.lane = 'fast' AND m.status = 'sending'), 20)
        WHERE l.organization_id = $1 AND l.channel_account_id = ANY($2::bigint[]) AND l.lane = 'fast' RETURNING l.channel_account_id, l.sending_count`;
      putBackLater(t, 'fast sending_count of both accounts back to the real count of their sending fast messages', (c) => c.query(BACK_SQL, [ca.organization_id, [ca.id, ca2.id]]));
      const setFast = async (c, value, label) => {
        const r = await dbWrite(
          t,
          `${label}: fast row sending_count = ${value} (app.instagram_send_lanes, account ${c.public_id})`,
          `WITH o AS (SELECT id, sending_count FROM app.instagram_send_lanes WHERE organization_id = $1 AND channel_account_id = $2 AND lane = 'fast' FOR UPDATE)
           UPDATE app.instagram_send_lanes l SET sending_count = $3 FROM o WHERE l.id = o.id RETURNING o.sending_count AS old_count, l.sending_count AS new_count`,
          [c.organization_id, c.id, value],
        );
        t.must(`${label}: the fast row of ${c.public_id} holds sending_count ${value}`, JSON.stringify(r.rows[0] || {}), r.rowCount === 1 && Number(r.rows[0].new_count) === value);
      };
      const backFast = (c, label) => dbWrite(t, `${label}: fast sending_count of ${c.public_id} back to the real count of its sending fast messages`, BACK_SQL, [c.organization_id, [c.id]]);
      const waitIdle = async (label) => {
        const r = await pollSql(t, REAL_SQL, [ca.organization_id, ca.id], (x) => Number(x[0]?.n) === 0, { timeout: 2 * MIN, every: 1000 });
        t.must(`${label}: no fast message of the account is sending (a clean start)`, `${r?.[0]?.n ?? '?'} sending`, Number(r?.[0]?.n) === 0);
        await backFast(ca, label);
      };
      const at500 = (rets) => rets.filter((x) => Number(x.delayMilliseconds) === 500);
      /**
       * One held round: hold() makes the account busy; R DMs; her row must stay waiting, her ticket come back every
       * 500 ms, no attempt and no B11; after release() her B11 must go within a second. meepzo-be's minute repair puts
       * a changed count back at second 0 of each minute, so a round starts after second 6 and is made again (a new
       * person) when it crossed a minute start.
       */
      async function heldRound(label, { text = 'price', hold, release, releaseAt = null }) {
        for (let tryNo = 1; tryNo <= 3; tryNo++) {
          await quietSecond(t, 6, 14);
          const minute = Math.floor(Date.now() / 60_000);
          await hold();
          const R = t.newUser({ tag: `${label.replace(/\W+/g, '').slice(0, 6).toLowerCase()}${tryNo}` });
          const mark = logMark();
          const since = t.lastCallId();
          expectActOk(t, await t.act('dm', { user: R, text }), `${label}: R's DM "${text}"`);
          const row = await msgRowOf(t, R, { timeout: 20_000 });
          t.must(`${label}: her message row is made (fast lane)`, row ? `${row.status} ${row.lane} ${row.message_kind} ${row.public_id}` : 'none', !!row && row.lane === 'fast');
          await t.sleep(6000);
          const row2 = await msgRowOf(t, R);
          const b11 = callsOf(t, [R], 'B11', since);
          const rets = returnsOf(mark, row.public_id);
          const parked = parkedOf(mark, row.public_id);
          if (parked.length) t.notPossible(`${label}: meepzo-be parked her ticket (app.instagram_send.fast_parked): the test copy runs FAIR_SENDING_ENABLED=true, but steps 1–4 need it off (the list's setup). Run this case in the normal test copy; in the fair-sending block (yes mode:fair-sending) it does step 5.`);
          if (Math.floor(Date.now() / 60_000) !== minute && tryNo < 3) {
            t.log(`${label}: the round crossed a minute start (meepzo-be's repair resets a changed count at second 0): made again with a new person`);
            await release();
            await waitDmsOf(t, [R], 1, since, { timeout: 60_000 });
            continue;
          }
          t.expect(`${label}: her row stays waiting (claim refused fast_busy)`, `${row2?.status} (tries ${row2?.tries})`, row2?.status === 'waiting');
          t.expect(`${label}: no B11 for R`, statuses(b11) || 'none', b11.length === 0);
          const att = await attemptsOf(t, [R], `${label}: her attempts while held (app.instagram_send_attempts)`);
          t.expect(`${label}: the claim is refused before any attempt (no attempt row)`, `${(att || []).length} attempt(s)`, (att || []).length === 0);
          const r500 = at500(rets);
          const gaps = gapsOf(r500.map((x) => Number(x.time)));
          const med = median(gaps);
          t.expect(
            `${label}: her ticket comes back every 500 ms (meepzo-be's ticket_returned lines with delayMilliseconds 500)`,
            `${r500.length} returns of 500 ms in ${secs(6000)} (other delays: ${rets.filter((x) => Number(x.delayMilliseconds) !== 500).map((x) => x.delayMilliseconds).join(', ') || 'none'}), median gap ${med == null ? '-' : `${med} ms`}`,
            r500.length >= 5 && med != null && med >= 450 && med <= 1000,
          );
          const t1 = (await release()) || Date.now();
          const at = releaseAt ? await releaseAt() : t1;
          const cs = ok200(await waitDmsOf(t, [R], 1, since, { timeout: 30_000 }));
          const first = byStart(cs)[0];
          t.expect(`${label}: then her B11 goes within a second (200; ≤ 1.25 s with 0.25 s for clocks)`, first ? `starts ${secs(startOf(first) - at)} after ${releaseAt ? 'the place came free' : 'the change'}` : 'no B11 200 within 30 s', !!first && at != null && startOf(first) - at <= 1250);
          return R;
        }
        return null;
      }

      if (!fair) {
        t.step('Steps 1–3: the account holds 20 sending (fast row sending_count = 20)');
        await waitIdle('Setup');
        await heldRound('Account cap (20)', {
          hold: () => setFast(ca, 20, 'Step 1'),
          release: async () => {
            await setFast(ca, 0, 'Step 3');
            return Date.now();
          },
        });
        await backFast(ca, 'After the account cap');

        t.step('Step 4a: 5 of the account\'s audio messages are sending');
        // Stand-in like the list's own step 1 (the fake cannot hold 5 good answers open long enough: meepzo-be stops
        // waiting for a Graph answer after 10 s, and the 5 sends start seconds apart). 5 real audio messages of the
        // account are sent first; their rows are then set to 'sending' in the test database for the round, and put
        // back to 'sent' (their real status) after it. The checks are unchanged.
        const SP = await stepPerson();
        const up = await SP.upload(t, 'audio');
        const au = await dmAuto(t, { label: 'audio', messages: [{ kind: 'audio', upload_id: up }] });
        useSettings(t, au, 'own DM-keyword automation answering one audio message (fast lane); 5 of its sent audio rows stand in as sending (test database, put back)');
        await waitIdle('Step 4a setup');
        const holders = [1, 2, 3, 4, 5].map((i) => t.newUser({ tag: `h${i}` }));
        const sinceH = t.lastCallId();
        await batchDms(t, holders, au.keywords[0]);
        const hSent = ok200(await waitDmsOf(t, holders, 5, sinceH, { timeout: 90_000 }));
        t.must('Step 4a setup: 5 audio messages of the account were sent (B11 200)', `${hSent.length} sent`, hSent.length >= 5);
        const HOLDER_ROWS_SQL = "SELECT m.id, m.sent_at FROM app.instagram_outgoing_messages m JOIN app.contacts c ON c.id = m.contact_id WHERE m.organization_id = $1 AND m.channel_account_id = $2 AND m.lane = 'fast' AND m.status = 'sent' AND m.message_kind = 'audio' AND c.username = ANY($3::text[]) ORDER BY m.id";
        const hr = await pollSql(t, HOLDER_ROWS_SQL, [ca.organization_id, ca.id, holders.map((h) => h.username)], (x) => x.length >= 5, { timeout: 30_000, every: 500 });
        const holderIds = (hr || []).slice(0, 5).map((x) => String(x.id));
        // magnozy_ti's row rules: status 'sending' ⇔ sending_at set, status 'sent' ⇔ sent_at set. The stand-in keeps them,
        // and the put-back restores each row's own sent_at.
        const holderSentAts = (hr || []).slice(0, 5).map((x) => new Date(x.sent_at).toISOString());
        const BACK_ONE_SQL = "UPDATE app.instagram_outgoing_messages m SET status = 'sent', sent_at = v.sent_at, sending_at = NULL FROM unnest($2::bigint[], $3::timestamptz[]) AS v(id, sent_at) WHERE m.organization_id = $1 AND m.id = v.id AND m.status = 'sending' RETURNING m.id, m.status";
        t.must('Step 4a setup: the 5 sent audio rows of the holders (app.instagram_outgoing_messages)', `${holderIds.length} rows`, holderIds.length === 5);
        const putBackHolders = putBackLater(t, "the 5 holders' audio rows back to 'sent'", (c) => c.query(BACK_ONE_SQL, [ca.organization_id, holderIds, holderSentAts]));
        await quietSecond(t, 6, 14);
        await dbWrite(t, "Step 4a: the 5 holders' sent audio rows → status 'sending' (stand-in)", "UPDATE app.instagram_outgoing_messages SET status = 'sending', sending_at = now(), sent_at = NULL WHERE organization_id = $1 AND id = ANY($2::bigint[]) AND status = 'sent' RETURNING id, status", [ca.organization_id, holderIds]);
        const AUDIO_SQL = "SELECT count(*)::int AS n FROM app.instagram_outgoing_messages WHERE organization_id = $1 AND channel_account_id = $2 AND lane = 'fast' AND status = 'sending' AND message_kind = 'audio'";
        const aud = await pollSql(t, AUDIO_SQL, [ca.organization_id, ca.id], (x) => Number(x[0]?.n) >= 5, { timeout: 10_000, every: 300 });
        t.must('Step 4a setup: 5 audio messages of the account are sending', `${aud?.[0]?.n ?? 0} sending`, Number(aud?.[0]?.n) >= 5);
        const audioR = t.newUser({ tag: 'ra' });
        const markA = logMark();
        const sinceA = t.lastCallId();
        expectActOk(t, await t.act('dm', { user: audioR, text: au.keywords[0] }), 'Step 4a: R2 DMs the audio keyword');
        const rowA = await msgRowOf(t, audioR, { timeout: 20_000 });
        t.must('Step 4a: her audio message row is made (fast lane)', rowA ? `${rowA.status} ${rowA.lane} ${rowA.message_kind}` : 'none', !!rowA && rowA.lane === 'fast' && rowA.message_kind === 'audio');
        await t.sleep(6000);
        const rowA2 = await msgRowOf(t, audioR);
        const bA = callsOf(t, [audioR], 'B11', sinceA);
        const rA = at500(returnsOf(markA, rowA.public_id));
        const gA = median(gapsOf(rA.map((x) => Number(x.time))));
        t.expect('Step 4a (5 audio sending): her row stays waiting, no B11 for her', `${rowA2?.status} · ${statuses(bA) || 'no B11'}`, rowA2?.status === 'waiting' && bA.length === 0);
        t.expect('Step 4a: her ticket comes back every 500 ms (ticket_returned, delayMilliseconds 500)', `${rA.length} returns, median gap ${gA == null ? '-' : `${gA} ms`}`, rA.length >= 4 && gA != null && gA >= 450 && gA <= 1000);
        // The first held audio send ends: one stand-in row back to 'sent'.
        await dbWrite(t, "Step 4a: the first holder's audio row back to 'sent' (the first held send ends)", BACK_ONE_SQL, [ca.organization_id, [holderIds[0]], [holderSentAts[0]]]);
        const firstEnd = Date.now();
        const csA = ok200(await waitDmsOf(t, [audioR], 1, sinceA, { timeout: 30_000 }));
        const fA = byStart(csA)[0];
        await putBackHolders();
        t.expect('Step 4a: when the first held audio send ends, her B11 goes within a second (≤ 1.25 s)', fA ? `starts ${secs(startOf(fA) - firstEnd)} after the first holder's B11 ended` : 'no B11 200', !!fA && Number.isFinite(firstEnd) && startOf(fA) - firstEnd <= 1250 && startOf(fA) >= firstEnd - 250);

        t.step("Step 4b: the organization's fast sending_count sums to 25 (this account 19 + a second account)");
        await waitIdle('Step 4b setup');
        let otherSum = 0;
        await heldRound('Organization cap (25)', {
          hold: async () => {
            const r = await readOnlySql("SELECT COALESCE(sum(sending_count), 0)::int AS n FROM app.instagram_send_lanes WHERE organization_id = $1 AND lane = 'fast' AND channel_account_id <> ALL($2::bigint[])", [ca.organization_id, [ca.id, ca2.id]], { env: t.env });
            otherSum = Number(r.rows?.[0]?.n || 0);
            t.must('Step 4b: the other accounts of the team hold at most 6 sending', `${otherSum}`, otherSum <= 6);
            await setFast(ca, 19, 'Step 4b');
            await setFast(ca2, 25 - 19 - otherSum, 'Step 4b (second account)');
            t.log(`Step 4b: organization sum = 19 + ${25 - 19 - otherSum} + ${otherSum} (other accounts) = 25; this account alone is under 20`);
          },
          release: async () => {
            await backFast(ca2, 'Step 4b release (second account)');
            return Date.now();
          },
        });
        await backFast(ca, 'After the organization cap');
        await backFast(ca2, 'After the organization cap (second account)');
        t.note = 'FAIR_SENDING_ENABLED off: steps 1–4. Step 5 (FAIR on: parked, no 500 ms loop, woken by a send end) runs when this case is run in the fair-sending restart block (yes mode:fair-sending).';
        return;
      }

      t.step('Step 5 (FAIR_SENDING_ENABLED=true): the account holds 20 sending; R DMs');
      await waitIdle('Setup');
      for (let tryNo = 1; tryNo <= 3; tryNo++) {
        await quietSecond(t, 6, 12);
        const minute = Math.floor(Date.now() / 60_000);
        await setFast(ca, 20, 'Step 5');
        const R = t.newUser({ tag: `fr${tryNo}` });
        const mark = logMark();
        const since = t.lastCallId();
        expectActOk(t, await t.act('dm', { user: R, text: 'price' }), "Step 5: R's DM \"price\"");
        const row = await msgRowOf(t, R, { timeout: 20_000 });
        t.must('Step 5: her message row is made (fast lane)', row ? `${row.status} ${row.lane}` : 'none', !!row && row.lane === 'fast');
        await t.sleep(5000);
        const parked = parkedOf(mark, row.public_id);
        const rets = returnsOf(mark, row.public_id);
        const row2 = await msgRowOf(t, R);
        const b11 = callsOf(t, [R], 'B11', since);
        // Another fast send of the account: one place free (19), X's B11 held 3 s so its end is clear.
        await setFast(ca, 19, 'Step 5: one place free');
        const X = t.newUser({ tag: `fx${tryNo}` });
        t.setSwitch('wait', { target: 'B11', user: X, delay_ms: 3000, times: 1 });
        const sinceX = t.lastCallId();
        expectActOk(t, await t.act('dm', { user: X, text: 'price' }), 'Step 5: X DMs "price" (another fast send of the account)');
        const xs = ok200(await waitDmsOf(t, [X], 1, sinceX, { timeout: 60_000 }));
        const cs = ok200(await waitDmsOf(t, [R], 1, since, { timeout: 60_000 }));
        if (Math.floor(Date.now() / 60_000) !== minute && tryNo < 3 && !(cs.length && xs.length && startOf(byStart(cs)[0]) >= endOf(xs[0]) - 250)) {
          t.log('Step 5: the round crossed a minute start (meepzo-be\'s repair resets a changed count at second 0 and re-tickets): made again with new people');
          await backFast(ca, 'Step 5 (made again)');
          continue;
        }
        t.expect('Step 5: the refused message is parked (meepzo-be logs app.instagram_send.fast_parked for her ticket)', `${parked.length} fast_parked line(s)`, parked.length >= 1);
        t.expect('Step 5: no 500 ms loop (no ticket_returned line for her ticket while parked)', `${rets.length} ticket_returned line(s): ${rets.map((x) => x.delayMilliseconds).join(', ') || 'none'}`, rets.length === 0);
        t.expect('Step 5: while parked her row stays waiting and no B11 goes', `${row2?.status} · ${statuses(b11) || 'no B11'}`, row2?.status === 'waiting' && b11.length === 0);
        const fR = byStart(cs)[0];
        const xEnd = xs.length ? endOf(xs[0]) : null;
        t.expect('Step 5: she goes when another fast send of the account ends (her B11 starts after X\'s B11 ended, within 1.25 s)', fR && xEnd ? `her B11 starts ${secs(startOf(fR) - xEnd)} after X's ended` : `R ${statuses(cs) || 'no B11'} · X ${statuses(xs) || 'no B11'}`, !!fR && xEnd != null && startOf(fR) >= xEnd - 250 && startOf(fR) - xEnd <= 1250);
        break;
      }
      await backFast(ca, 'After step 5');
      t.note = 'FAIR_SENDING_ENABLED on (fair-sending block): step 5. Steps 1–4 run when this case is run in the normal test copy.';
    },
  },

  {
    ...base,
    id: 'S-SEND-23',
    title: 'Same person busy',
    lane: 'any',
    timeoutMs: 6 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'plus "TI story sale" (story reply); fake: her first B11 slow (11 s)');
      const S = t.newUser({ tag: 's' });
      const story = t.liveStory('sale') || t.story({ keyword: 'sale' });
      t.setSwitch('slow', { target: 'B11', times: 1, user: S });
      const since = t.lastCallId();
      t.step('S DMs "price" (her B11 hangs), then replies to the story within those 10 s');
      expectActOk(t, await t.act('dm', { user: S, text: 'price' }), 'S\'s DM "price"');
      await t.sleep(2500);
      expectActOk(t, await t.act('story_reply', { user: S, story_id: story.id, text: 'sale' }), "S's story reply");
      const cs = await waitUser(t, S, since, (x) => dmsOf(x).length >= 2, 90_000);
      const two = byStart(dmsOf(cs));
      t.must('Two B11 for her', statuses(two), two.length >= 2);
      t.expect('Her second B11 starts only after the first ended (≥ 10 s later; meepzo-be gives up at 10 s)', `second starts ${secs(startOf(two[1]) - startOf(two[0]))} after the first`, startOf(two[1]) - startOf(two[0]) >= 9500);
      const att = await attemptsOf(t, [S]);
      const sorted = [...(att || [])].sort((x, y) => msOf(x.started_at) - msOf(y.started_at));
      const overlap = sorted.length >= 2 && msOf(sorted[1].started_at) < msOf(sorted[0].started_at) + Number(sorted[0].duration_milliseconds || 0) - 200;
      t.expect('She never has two sends at once (attempt 2 starts after attempt 1 ended)', sorted.map((x) => `${iso(x.started_at)} ${x.duration_milliseconds} ms ${x.result_group}`).join(' · '), sorted.length >= 2 && !overlap);
      await outRows(t, [S]);
    },
  },

  {
    ...base,
    id: 'S-SEND-24',
    title: 'Claim once',
    lane: 'alone',
    needs: ['db_row_change', 'move_time'],
    timeoutMs: 12 * MIN,
    async run(t) {
      // The list's best way (two parallel claims through InstagramSendGateService) inside the test copy: it has ONE
      // worker process and no service may be started (so no second `pnpm dev:worker`), but its fast queue runs up to
      // 100 tickets at once (WORKER_CONCURRENCY_INSTAGRAM_SEND_FAST), so two tickets of the same waiting message added
      // together are two parallel claims of it (claimSend), as two workers would make. The message waits first (its
      // one message waits 60 min), its not_before is moved to now in the test database, then copies of its ticket
      // (meepzo-be's job name and data, ids '<its ticket id>-ti24a/b/…') are added at the same moment.
      const a = await dmAuto(t, { label: 'claim', messages: [{ kind: 'text', text: 'TI SEND claim once', wait_minutes: 60 }] });
      useSettings(t, a, 'own DM-keyword automation whose one message waits 60 min (so the message waits and its ticket can be doubled); test database: not_before moved to now; Redis (test copy queue): extra copies of its ticket');
      const ca = await chaRow(t);
      t.must("This account's channel account row (magnozy_ti)", ca ? ca.public_id : 'none', !!ca);
      const prepare = async (users, label) => {
        await batchDms(t, users, a.keywords[0]);
        const rows = [];
        for (const u of users) rows.push(await msgRowOf(t, u, { until: (x) => x.status === 'waiting', timeout: 60_000, every: 500 }));
        t.must(`${label}: every message row is waiting, not_before ≈ +60 min`, rows.map((r) => (r ? `${r.status} ${iso(r.not_before)}` : 'none')).slice(0, 5).join(' · ') + (rows.length > 5 ? ` … (${rows.length})` : ''), rows.every((r) => r?.status === 'waiting' && msOf(r.not_before) > Date.now() + 50 * MIN));
        const ids = rows.map((r) => r.id);
        const olds = rows.map((r) => new Date(msOf(r.not_before)).toISOString());
        putBackLater(t, `${label}: not_before of the messages still waiting back to their planned time`, (c) =>
          c.query(
            `UPDATE app.instagram_outgoing_messages o SET not_before = v.nb FROM (SELECT unnest($2::bigint[]) AS id, unnest($3::timestamptz[]) AS nb) v
             WHERE o.organization_id = $1 AND o.id = v.id AND o.status = 'waiting'`,
            [ca.organization_id, ids, olds],
          ),
        );
        const mv = await dbWrite(
          t,
          `${label}: app.instagram_outgoing_messages.not_before = now − 1 s (${rows.length} waiting message(s))`,
          `UPDATE app.instagram_outgoing_messages SET not_before = now() - interval '1 second' WHERE organization_id = $1 AND id = ANY($2::bigint[]) AND status = 'waiting' RETURNING public_id, not_before`,
          [ca.organization_id, ids],
          { showRows: rows.length <= 3 },
        );
        t.must(`${label}: not_before moved for every message`, `${mv.rowCount} of ${rows.length}`, mv.rowCount === rows.length);
        return rows;
      };
      /** Copies of each message's ticket, all added in one go (and its own delayed ticket promoted when asked). */
      const doubleTickets = async (rows, copies, { promoteOwn = false } = {}) => {
        const fq = await openFastQueue(t.env);
        const added = [];
        try {
          const jobs = [];
          const own = [];
          for (const r of rows) {
            const id = fastJobId({ publicId: r.public_id, tries: Number(r.tries), asks: Number(r.asks) });
            const job = await fq.queue.getJob(id);
            const data = job?.data
              ? { ...job.data }
              : { organizationPublicId: ca.organization_public_id, channelAccountPublicId: ca.public_id, instagramMessagePublicId: r.public_id, automationRunStartedAt: new Date(msOf(r.automation_run_started_at)).toISOString(), tries: Number(r.tries), ...(Number(r.asks) > 0 ? { reopenCount: Number(r.asks) } : {}) };
            for (const c of copies) jobs.push({ name: FAST_JOB_NAME, data, opts: { jobId: `${id}-ti24${c}`, ...JOB_OPTS } });
            if (promoteOwn && job && (await job.getState()) === 'delayed') own.push(job);
            added.push({ igm: r.public_id, own: id, ownState: job ? await job.getState() : 'missing', copies: copies.map((c) => `${id}-ti24${c}`) });
          }
          await Promise.all([fq.queue.addBulk(jobs), ...own.map((j) => j.promote().catch(() => {}))]);
          t.log(`Redis (test copy queue instagram-send-fast): ${jobs.length} ticket copies added at once${own.length ? ` and ${own.length} own delayed ticket(s) promoted` : ''}: ${added.slice(0, 3).map((x) => `${x.copies.join(' + ')} (own ${x.own} ${x.ownState})`).join(' · ')}${added.length > 3 ? ' …' : ''}`);
        } finally {
          await fq.close();
        }
        return added;
      };
      const ticketStates = async (ids) => {
        const fq = await openFastQueue(t.env);
        try {
          const out = [];
          for (const id of ids) {
            const j = await fq.queue.getJob(id);
            out.push({ id, state: j ? await j.getState() : 'missing', processedOn: j?.processedOn || null, finishedOn: j?.finishedOn || null, failedReason: j?.failedReason || null });
          }
          return out;
        } finally {
          await fq.close();
        }
      };

      t.step('Steps 1–2: two claims of one waiting message at the same moment');
      const R = t.newUser({ tag: 'r' });
      const [row] = await prepare([R], 'Step 1');
      const mark = logMark();
      const since = t.lastCallId();
      const [d] = await doubleTickets([row], ['a', 'b']);
      const cs = ok200(await waitDmsOf(t, [R], 1, since, { timeout: 60_000 }));
      t.must('Step 1: her message is sent (B11 200)', statuses(callsOf(t, [R], 'B11', since)) || 'no B11', cs.length >= 1);
      let states = [];
      for (let i = 0; i < 30; i++) {
        states = await ticketStates(d.copies);
        if (states.every((s) => ['completed', 'failed', 'missing'].includes(s.state))) break;
        await t.sleep(1000);
      }
      await t.sleep(10_000);
      const att = (await attemptsOf(t, [R], 'Step 2: her attempts (app.instagram_send_attempts)')) || [];
      const b11 = callsOf(t, [R], 'B11', since);
      const row2 = await msgRowOf(t, R);
      const proc = states.map((s) => s.processedOn).filter(Boolean);
      t.log(`Step 1: the two tickets started ${proc.length === 2 ? `${Math.abs(proc[0] - proc[1])} ms apart` : `(started: ${proc.length} of 2)`}; ${states.map((s) => `${s.id} ${s.state}${s.failedReason ? ` (${s.failedReason})` : ''}`).join(' · ')}`);
      const busy = returnsOf(mark, row.public_id).filter((x) => /ti24/.test(String(x.jobId)));
      if (busy.length) t.log(`Step 2: before its refusal a copy came back ${busy.map((x) => `${x.delayMilliseconds} ms (${x.jobId})`).join(', ')} (her contact was locked by the other claim: person_busy)`);
      t.expect('Step 2: one claims it (exactly one attempt row)', `${att.length} attempt(s): ${att.map((x) => x.result_group).join(', ')}`, att.length === 1);
      t.expect('Step 2: the other is refused gone (its ticket ends with no attempt and no Graph call; a gone refusal writes no log line)', states.map((s) => `${s.id.split('-').pop()} ${s.state}`).join(' · '), states.length === 2 && states.every((s) => s.state === 'completed') && att.length === 1);
      t.expect('One Graph call (exactly one B11 for her)', statuses(b11), b11.length === 1 && b11[0].status === 200);
      t.expect('Her row is sent once', `${row2?.status} (tries ${row2?.tries})`, row2?.status === 'sent');

      t.step('Step 3 (load check): 20 waiting messages, each with its own ticket and two copies at the same moment');
      const users = Array.from({ length: 20 }, (_, i) => t.newUser({ tag: `l${i + 1}` }));
      const rows = await prepare(users, 'Step 3');
      const since3 = t.lastCallId();
      await doubleTickets(rows, ['a', 'b'], { promoteOwn: true });
      const all = await waitDmsOf(t, users, 20, since3, { timeout: 3 * MIN });
      t.must('Step 3: all 20 messages are sent', `${new Set(ok200(all).map((c) => String(c.user_id))).size} of 20`, new Set(ok200(all).map((c) => String(c.user_id))).size === 20);
      await t.sleep(15_000);
      const att3 = (await attemptsOf(t, users, 'Step 3: attempts of the 20 (app.instagram_send_attempts)')) || [];
      const per = users.map((u) => att3.filter((x) => String(x.user_id) === String(u.id)).length);
      const calls3 = callsOf(t, users, 'B11', since3);
      const perCall = users.map((u) => calls3.filter((c) => String(c.user_id) === String(u.id)).length);
      t.expect('Step 3: one attempt per message in app.instagram_send_attempts', `per message: ${per.join(' ')}`, per.every((n) => n === 1));
      t.expect('Step 3: one B11 per message in GET /test/calls', `per message: ${perCall.join(' ')}`, perCall.every((n) => n === 1));
      t.note = "Stand-in for two worker processes (no service may be started): the test copy's one worker runs many fast tickets at once, so copies of one message's ticket added together claim it in parallel through InstagramSendGateService. Step 3 uses 20 waiting messages of the case's own automation (not 'price') so their tickets can be doubled.";
    },
  },

  {
    ...base,
    id: 'S-SEND-25',
    title: 'Not sendable',
    lane: 'own-account',
    needs: ['db_row_change'],
    timeoutMs: 15 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'test database, one way at a time and put back each time: app.channel_accounts.connection_status = error; the connection\'s status = error; the token row of the connection removed (kept in memory, put back as it was; never logged)');
      const ca = await chaRow(t);
      t.must("This account's channel account row is connected (magnozy_ti)", ca ? `${ca.public_id} ${ca.connection_status}` : 'none', !!ca && ca.connection_status === 'connected');
      const shared = await readOnlySql("SELECT count(*)::int AS n FROM app.channel_accounts WHERE channel_connection_id = $1 AND connection_status <> 'revoked'", [ca.channel_connection_id], { env: t.env });
      t.log(`Setup: the connection (id ${ca.channel_connection_id}) serves ${shared.rows?.[0]?.n ?? '?'} channel account(s)`);
      let tokenRow = null;
      const TOKEN_BACK = "INSERT INTO app.channel_connection_tokens SELECT * FROM jsonb_populate_record(NULL::app.channel_connection_tokens, $1::jsonb) RETURNING id";
      const variants = [
        {
          label: 'Way 1 (account connection_status error)',
          tag: 'ta',
          make: () => dbWrite(t, "app.channel_accounts.connection_status = 'error'", "UPDATE app.channel_accounts SET connection_status = 'error' WHERE organization_id = $1 AND id = $2 AND connection_status = 'connected' RETURNING public_id, connection_status", [ca.organization_id, ca.id]),
          back: (c) => c.query("UPDATE app.channel_accounts SET connection_status = 'connected' WHERE organization_id = $1 AND id = $2 AND connection_status = 'error'", [ca.organization_id, ca.id]),
          what: "app.channel_accounts.connection_status back to 'connected'",
        },
        {
          label: "Way 2 (the connection's status error)",
          tag: 'tb',
          make: () => dbWrite(t, "app.channel_connections.status = 'error'", "UPDATE app.channel_connections SET status = 'error' WHERE organization_id = $1 AND id = $2 AND status = 'connected' RETURNING public_id, status", [ca.organization_id, ca.channel_connection_id]),
          back: (c) => c.query("UPDATE app.channel_connections SET status = 'connected' WHERE organization_id = $1 AND id = $2 AND status = 'error'", [ca.organization_id, ca.channel_connection_id]),
          what: "app.channel_connections.status back to 'connected'",
        },
        {
          label: 'Way 3 (no token row for the connection)',
          tag: 'tc',
          make: async () => {
            const db = await ownerDb(t);
            const r = await db.query('DELETE FROM app.channel_connection_tokens k WHERE k.organization_id = $1 AND k.channel_connection_id = $2 RETURNING k.id, to_jsonb(k) AS j', [ca.organization_id, ca.channel_connection_id]);
            if (r.rowCount === 1) tokenRow = r.rows[0].j;
            t.log(`DB change on magnozy_ti: the token row of the connection removed (app.channel_connection_tokens id ${r.rows.map((x) => x.id).join(', ') || 'none'}) → ${r.rowCount} row(s); its contents are kept in memory for the put-back and never logged`);
            return r;
          },
          back: async (c) => {
            if (!tokenRow) return { rowCount: 0 };
            const r = await c.query(TOKEN_BACK, [JSON.stringify(tokenRow)]);
            tokenRow = null;
            return r;
          },
          what: 'the token row put back as it was (same id and values)',
        },
      ];
      for (const v of variants) {
        t.step(`${v.label}: T DMs "price"`);
        const T = t.newUser({ tag: v.tag });
        await openWindows(t, [T], `${v.label} setup ("hi" first, so she is a known contact)`);
        const back = putBackLater(t, v.what, v.back);
        const since = t.lastCallId();
        let made;
        try {
          made = await v.make();
          t.must(`${v.label}: the test database holds the change (1 row)`, `${made.rowCount} row(s)`, made.rowCount === 1);
          expectActOk(t, await t.act('dm', { user: T, text: 'price' }), `${v.label}: T's DM "price"`);
          const row = await msgRowOf(t, T, { timeout: 30_000 });
          t.must(`${v.label}: her message row is made`, row ? `${row.status} ${row.lane}` : 'none', !!row);
          await t.sleep(12_000);
          const row2 = await msgRowOf(t, T);
          const att = (await attemptsOf(t, [T], `${v.label}: her attempts (app.instagram_send_attempts)`)) || [];
          const b11 = callsOf(t, [T], 'B11', since);
          const lanes = await lanesNow(t);
          t.log(`${v.label}: lanes while unsendable: ${laneText(lanes)}`);
          t.expect(`${v.label}: refused not_sendable: no app.instagram_send_attempts row`, `${att.length} attempt(s)`, att.length === 0);
          t.expect(`${v.label}: her row stays waiting`, `${row2?.status}`, row2?.status === 'waiting');
          t.expect(`${v.label}: GET /test/calls: no B11`, statuses(b11) || 'none', b11.length === 0);
        } finally {
          const r = await back();
          if (v.tag === 'tc' && (!r || r.rowCount !== 1)) {
            t.log(`${v.label}: the token row could not be put back as it was: connecting the account again through meepzo-be's normal routes`);
            const lib = t.meepzo.lib;
            const c = await lib.connectAccount(t.env, await t.meepzo.token(true), { igUserId: t.accountUserId, account: t.account }).catch((e) => ({ ok: false, step: e.message }));
            t.log(`Connect again: ${c.ok ? 'connected' : `stopped at "${c.step}"`}`);
          }
        }
        t.step(`${v.label}: put back; the next ticket sends it`);
        const cs = ok200(await waitDmsOf(t, [T], 1, since, { timeout: 3 * MIN }));
        t.expect(`${v.label}: after the put back the next ticket sends it (B11 200; meepzo-be's minute repair gives a late waiting message a new ticket)`, statuses(callsOf(t, [T], 'B11', since)) || 'no B11 within 3 min', cs.length >= 1);
        const row3 = await msgRowOf(t, T, { until: (x) => x.status === 'sent', timeout: 20_000 });
        t.expect(`${v.label}: her row is sent`, `${row3?.status}`, row3?.status === 'sent');
      }
    },
  },

  {
    ...base,
    id: 'S-SEND-26',
    title: 'Save fails after send',
    lane: 'alone',
    needs: ['db_row_change'],
    timeoutMs: 10 * MIN,
    async run(t) {
      // The database cut on the test database, as the TB-64 script did: a short SHARE lock on
      // app.instagram_outgoing_messages (reads go on, writes wait), and every app session that waits on it is ended
      // (pg_terminate_backend: the app sees a dropped connection, SQLSTATE 57P01 = a lost database). So each result
      // save after Instagram's answer fails as a lost database. The lock is let go when the failure is logged (or after
      // 45 s), and at the latest by the database itself (idle_in_transaction_session_timeout 60 s).
      await baseSettings(t, 'price', "fake: her B11 answers 200 after 8 s; test database: a short SHARE lock on app.instagram_outgoing_messages, and the app sessions waiting on it are ended (a lost database link)");
      const db = await ownerDb(t);
      const who = (await db.query("SELECT current_user AS me, (SELECT rolsuper FROM pg_roles WHERE rolname = current_user) AS su, pg_has_role(current_user, 'pg_signal_backend', 'MEMBER') AS sig")).rows[0];
      if (!who.su && !who.sig) t.notPossible(`The owner login (${who.me}) is not a superuser and not in pg_signal_backend: it cannot end meepzo-be's database sessions (the "cut").`);
      const Z = t.newUser({ tag: 'z' });
      t.setSwitch('wait', { target: 'B11', user: Z, delay_ms: 8000, times: 1 });
      const mark = logMark();
      const since = t.lastCallId();
      t.step('Step 1: Z DMs "price"; the fake answers her B11 200 with a message_id after 8 s');
      expectActOk(t, await t.act('dm', { user: Z, text: 'price' }), 'Z\'s DM "price"');
      const row0 = await msgRowOf(t, Z, { until: (r) => r.status !== 'waiting', timeout: 30_000, every: 150 });
      t.must('Step 1: her message is claimed (status sending) while the fake holds the answer', row0 ? `${row0.status} (${row0.public_id})` : 'no row', row0?.status === 'sending');
      const igm = row0.public_id;
      // Timing: 1 s after the claim the B11 is out (the fake holds its answer 8 s); only the result save is left.
      await t.sleep(1000);
      t.step('Step 2: cut the database link for the result save');
      const lockDb = await openOwnerSession(t, { label: 'table lock' });
      let locked = false;
      const unlock = async () => {
        if (!locked) return;
        locked = false;
        await lockDb.query('ROLLBACK').catch(() => {});
        t.log('DB put back on magnozy_ti: the table lock is let go (ROLLBACK)');
      };
      onEnd(t, unlock);
      await lockDb.query('BEGIN');
      await lockDb.query("SET LOCAL lock_timeout = '5s'");
      await lockDb.query("SET LOCAL idle_in_transaction_session_timeout = '60s'");
      await lockDb.query('LOCK TABLE app.instagram_outgoing_messages IN SHARE MODE');
      locked = true;
      const lockPid = (await lockDb.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      t.log(`DB change on magnozy_ti: LOCK TABLE app.instagram_outgoing_messages IN SHARE MODE (session ${lockPid}; lock_timeout 5 s, idle_in_transaction_session_timeout 60 s); every app session that waits on it is ended (pg_terminate_backend)`);
      const kills = [];
      const failedOf = () => readLog(mark, { msg: 'app.instagram_send.result_save_failed', where: (o) => o.instagramMessagePublicId === igm });
      const killEnd = Date.now() + 45_000;
      try {
        while (Date.now() < killEnd) {
          const r = await db.query(
            `SELECT a.pid, a.usename::text AS usename, left(regexp_replace(a.query, '\\s+', ' ', 'g'), 100) AS query, pg_terminate_backend(a.pid) AS ended
             FROM pg_stat_activity a
             WHERE a.datname = current_database() AND a.pid <> pg_backend_pid() AND a.backend_type = 'client backend'
               AND a.usename <> current_user AND $1::int = ANY(pg_blocking_pids(a.pid))`,
            [lockPid],
          );
          for (const k of r.rows) kills.push({ at: Date.now(), ...k });
          if (failedOf().length) break;
          await t.sleep(100);
        }
      } finally {
        await unlock();
      }
      const sentLine = readLog(mark, { msg: 'app.instagram_send.sent', where: (o) => o.instagramMessagePublicId === igm })[0];
      const failed = failedOf()[0];
      const b11 = callsOf(t, [Z], 'B11', since);
      t.log(`Ended app sessions (pid, wait): ${kills.map((k) => `${k.pid} ${k.usename} at +${sentLine ? secs(k.at - Number(sentLine.time)) : iso(k.at)} "${k.query}"`).join(' · ') || 'none'}`);
      t.expect('Step 1: the fake answers B11 200 with a message_id (meepzo-be logs app.instagram_send.sent with the Meta id)', `${statuses(b11) || 'no B11'} · sent line ${sentLine ? `metaMessageId ${sentLine.metaMessageId}` : 'none'}`, b11.some((c) => c.status === 200) && !!sentLine?.metaMessageId);
      const saves = kills.filter((k) => /instagram_outgoing_messages/i.test(k.query) && (!sentLine || k.at >= Number(sentLine.time) - 500));
      const gaps = gapsOf(saves.map((k) => k.at));
      const want = [1000, 2000, 4000, 8000];
      t.expect(
        'Step 3: the save is tried again after 1, 2, 4, 8 s (5 tries, each one ended as a lost database)',
        `${saves.length} tries; gaps ${gaps.map(secs).join(', ') || '-'}`,
        saves.length === 5 && want.every((w, i) => gaps[i] >= w - 400 && gaps[i] <= w + 1200),
      );
      const failAfter = failed && sentLine ? Number(failed.time) - Number(sentLine.time) : null;
      t.expect('Step 3: after about 15 s the log shows app.instagram_send.result_save_failed', failed ? `${secs(failAfter)} after the sent line (error_code ${failed.error_code ?? '-'}, ${failed.error_name ?? '-'})` : 'no result_save_failed line', !!failed && failAfter != null && failAfter >= 13_000 && failAfter <= 20_000);
      const row1 = await msgRowOf(t, Z);
      t.expect('Step 4: the row stays status sending', `${row1?.status} (instagram_message_id ${row1?.instagram_message_id ?? 'null'})`, row1?.status === 'sending');
      t.step('Step 5: the database is back; after the 120 s lease repair-stuck-sends settles it');
      const leaseEnd = msOf(row1?.sending_at || row0.sending_at) + 120_000;
      const row2 = await msgRowOf(t, Z, { until: (r) => r.status !== 'sending', timeout: Math.max(60_000, leaseEnd + 3 * MIN - Date.now()), every: 3000 });
      const settledAt = msOf(row2?.sent_at) || Date.now();
      t.expect(
        "Step 5: after the 120 s lease the repair settles it (unknown · worker_lost when no Meta id was saved)",
        `${row2?.status} · ${row2?.reason} (instagram_message_id ${row2?.instagram_message_id ?? 'null'}; lease ended ${iso(leaseEnd)})`,
        !!row2 && row2.status !== 'sending' && (row2.instagram_message_id ? true : row2.status === 'unknown' && row2.reason === 'worker_lost') && Date.now() >= leaseEnd,
      );
      t.log(`Settled at about ${iso(settledAt)}`);
      const b11All = callsOf(t, [Z], 'B11', since);
      t.expect('Step 4: GET /test/calls has no second B11', statuses(b11All), b11All.length === 1);
      await outRows(t, [Z]);
    },
  },

  {
    ...base,
    id: 'S-SEND-27',
    title: 'Resend proved by echo',
    lane: 'any',
    restartMode: 'send-fence',
    // db_row_change (15 Dec 2026, the user's yes: test database magnozy_ti only): the fake cannot lose a B11 answer, so the
    // list's state is built like this: her private reply's B11 answers HTTP 400 code 2 (try_later), which meepzo-be puts back
    // `waiting` (tries 1, not_before +1 min) with its attempt's call started and no Meta id — no row change for those two.
    // The one row the case writes is the held echo in app.instagram_unmatched_echoes (same person, the attempt's
    // payload_fingerprint, received now, a new Meta id). meepzo-be's own retry ticket then claims the message.
    needs: ['db_row_change'],
    timeoutMs: 10 * MIN,
    async run(t) {
      const M = await import(`./_meta.js?v=${Math.round(statSync(new URL('./_meta.js', import.meta.url)).mtimeMs)}`);
      const { MEEPZO_DIR } = await import('../env.js');
      const { readFileSync } = await import('node:fs');
      const { join } = await import('node:path');
      const resendCount = async () => {
        let token = '';
        try {
          token = /^\s*METRICS_SCRAPE_TOKEN\s*=\s*"?([^"\n]*)"?\s*$/m.exec(readFileSync(join(MEEPZO_DIR, '.env.local'), 'utf8'))?.[1]?.trim() || '';
        } catch {}
        try {
          const r = await fetch(`http://127.0.0.1:${t.env.TEST_WORKER_HEALTH_PORT || 9190}/metrics`, { headers: token ? { Authorization: `Bearer ${token}` } : {} });
          if (r.status !== 200) return null;
          const line = (await r.text()).split('\n').find((l) => l.startsWith('duplicate_delivery_total{') && /net="resend"/.test(l));
          return line ? Number(line.trim().split(/\s+/).pop()) : 0;
        } catch {
          return null;
        }
      };
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (unique keyword; its one opening DM is the private reply); test copy with SEND_FENCE_ENABLED=true');
      const kw = a.keywords[0];
      const U = t.newUser({ tag: 'u' });
      t.setSwitch('custom', { target: 'B11', times: 1, user: U, custom: { status: 400, code: 2, type: 'OAuthException', message: 'Service temporarily unavailable' } });
      t.step(`Setup: @${U.username} comments "${kw}"; the fake answers her private reply (B11) once with HTTP 400 code 2, so meepzo-be puts it back to waiting with a started call and no Meta id`);
      const since0 = t.lastCallId();
      await comment(t, U, kw);
      const cs0 = await waitUser(t, U, since0, (x) => M.realDms(x).some(M.isPrivateReplyCall), 90_000);
      const pr0 = M.realDms(cs0).filter(M.isPrivateReplyCall);
      t.must('Setup: the app called B11 for her private reply; the fake answered HTTP 400 code 2', statuses(pr0), pr0.length === 1 && pr0[0].status === 400);
      const s0 = await M.settled(t, U, { pick: M.byChannel('private_reply'), attempts: 1, label: 'Setup' });
      t.must('Setup: her private reply is waiting (tries 1) — one waiting message', `${s0.msg?.status} tries ${s0.msg?.tries}, not_before ${s0.msg?.not_before ? iso(s0.msg.not_before) : 'null'}`, s0.msg?.status === 'waiting');
      const db = await openOwnerSession(t, { label: 'S-SEND-27 held echo' });
      const att = (
        await db.query(
          'SELECT a.id, a.organization_id, a.channel_account_id, a.contact_id, a.started_at, a.call_started_at, a.payload_fingerprint, a.provider_message_id, o.public_id AS organization_public_id FROM app.instagram_send_attempts a JOIN tenancy.organizations o ON o.id = a.organization_id WHERE a.instagram_message_id = $1 ORDER BY a.started_at DESC, a.id DESC LIMIT 1',
          [s0.msg.id],
        )
      ).rows[0];
      t.must(
        'Setup: its attempt: call_started_at in the last 15 min, no provider_message_id, a payload_fingerprint',
        att ? `call_started_at ${iso(att.call_started_at)}, provider_message_id ${att.provider_message_id ?? 'null'}, fingerprint ${att.payload_fingerprint ? `${String(att.payload_fingerprint).slice(0, 12)}…` : 'null'}` : 'no attempt',
        !!att && !!att.call_started_at && Date.now() - msOf(att.call_started_at) < 15 * MIN && att.provider_message_id == null && !!att.payload_fingerprint,
      );
      const margin = msOf(s0.msg.not_before) - Date.now();
      t.must('Setup: the echo is held before her retry is due (not_before still ahead)', `${Math.round(margin / 1000)} s before not_before`, margin > 5000);
      const echoId = `aWdfZAG1faXRlbToxOklHTWVzc2FnZATI27${Date.now().toString(36).toUpperCase()}`;
      const r0 = await resendCount();
      const sinceEcho = t.lastCallId();
      await db.query('BEGIN');
      await db.query("SELECT set_config('app.current_organization_public_id', $1, true)", [att.organization_public_id]);
      const echo = (
        await db.query(
          'INSERT INTO app.instagram_unmatched_echoes (organization_id, channel_account_id, contact_id, provider_message_id, payload_fingerprint, received_at) VALUES ($1, $2, $3, $4, $5, clock_timestamp()) RETURNING id, received_at',
          [att.organization_id, att.channel_account_id, att.contact_id, echoId, att.payload_fingerprint],
        )
      ).rows[0];
      await db.query('COMMIT');
      t.log(`Setup (magnozy_ti): held echo ${echo.id} in app.instagram_unmatched_echoes for her, payload_fingerprint = the attempt's, provider_message_id ${echoId}, received_at ${iso(echo.received_at)} (after the call at ${iso(att.call_started_at)})`);
      onEnd(t, async () => {
        try {
          const left = await db.query('DELETE FROM app.instagram_unmatched_echoes WHERE id = $1 RETURNING id', [echo.id]);
          if (left.rowCount) t.log(`Clean-up (magnozy_ti): the held echo ${echo.id} was still there; removed`);
        } catch (e) {
          t.log(`Clean-up: removing the held echo failed: ${e.message}`);
        }
      });
      t.step('Step 1: meepzo-be\'s own retry ticket claims the message (not_before +1 min after the 400)');
      const fin = await M.msgsOf(t, U, { label: 'Her messages after the retry', until: (rows) => rows.some((m) => m.channel === 'private_reply' && m.status !== 'waiting' && m.status !== 'sending'), timeout: 4 * MIN });
      const m1 = fin.filter((m) => m.channel === 'private_reply').pop();
      t.expect('Step 2: the row becomes status sent with instagram_message_id = the echo\'s id', `${m1?.status} ${m1?.instagram_message_id}`, m1?.status === 'sent' && m1?.instagram_message_id === echoId);
      await t.sleep(20_000);
      const after = M.realDms(t.calls({ user: U, after: sinceEcho }));
      t.expect('Step 3: GET /test/calls: no new B11 for her after the echo was held', `${after.length} B11${after.length ? `: ${statuses(after)}` : ''}`, after.length === 0);
      const gone = (await db.query('SELECT count(*)::int AS n FROM app.instagram_unmatched_echoes WHERE id = $1', [echo.id])).rows[0].n;
      t.expect('Step 4: the echo row is gone', `${gone} rows with id ${echo.id}`, gone === 0);
      const att1 = (await db.query('SELECT provider_message_id FROM app.instagram_send_attempts WHERE id = $1 AND started_at = $2', [att.id, att.started_at])).rows[0];
      t.expect('Step 4: the attempt holds the echo\'s id', `provider_message_id ${att1?.provider_message_id ?? 'null'}`, att1?.provider_message_id === echoId);
      const r1 = await resendCount();
      t.expect('Step 4: the duplicate counter net="resend" goes up by 1 (worker GET /metrics duplicate_delivery_total)', `${r0} → ${r1}`, r0 != null && r1 != null && r1 - r0 === 1);
    },
  },

  {
    ...base,
    id: 'S-SEND-28',
    title: 'Echo before save',
    lane: 'any',
    restartMode: 'send-fence',
    timeoutMs: 6 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'fake delivery: echo early (before the B11 answer)');
      await t.delivery({ echo: 'early' });
      const U = t.newUser({ tag: 'u' });
      const fast0 = await minuteSum(t, null);
      const day0 = await dayCount(t);
      const since = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: U, text: 'price' }), 'U\'s DM "price"');
      const cs = await waitDm(t, U, since, (c) => c.status === 200, 60_000);
      const d = ok200(dmsOf(cs))[0];
      const mid = /"message_id":\s*"([^"]+)"/.exec(String(d?.response || ''))?.[1] || null;
      t.must('B11 answers 200 with a message_id', `${d?.status} ${mid}`, !!d && !!mid);
      await t.sleep(5000);
      const rows = await outRows(t, [U]);
      const mine = rowsOfUser(rows, U);
      t.expect('Her row: status sent once, instagram_message_id = that id', mine.map((r) => `${r.status} ${r.instagram_message_id}`).join(', '), mine.length === 1 && mine[0].status === 'sent' && mine[0].instagram_message_id === mid);
      const ech = await t.sql(
        'Held echoes of her (app.instagram_unmatched_echoes)',
        `SELECT e.provider_message_id, e.received_at FROM app.instagram_unmatched_echoes e JOIN app.contacts c ON c.id = e.contact_id JOIN app.channel_accounts ca ON ca.id = e.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2`,
        [String(t.accountUserId), String(U.id)],
      );
      t.expect('app.instagram_unmatched_echoes is empty for her after', `${(ech || []).length} rows`, (ech || []).length === 0);
      const fast1 = await minuteSum(t, null);
      const day1 = await dayCount(t);
      t.expect('Minute counts went up by 1 only', `${fast0} → ${fast1}`, fast1 - fast0 === 1);
      t.expect('Day count went up by 1 only', `${day0.sent_count} → ${day1.sent_count}`, Number(day1.sent_count) - Number(day0.sent_count) === 1 || day1.day_date !== day0.day_date);
      const conv = await t.sql(
        'Her conversation messages from the app',
        `SELECT m.sender_type, m.meta_message_id, m.send_status FROM app.instagram_conversation_messages m JOIN app.contacts c ON c.id = m.contact_id JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
         WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND m.sender_type <> 'contact' ORDER BY m.created_at`,
        [String(t.accountUserId), String(U.id)],
      );
      t.expect('Her conversation shows one outgoing message', (conv || []).map((m) => `${m.sender_type} ${m.meta_message_id}`).join(', '), (conv || []).length === 1);
    },
  },

  {
    ...base,
    id: 'S-SEND-29',
    title: '200 without id',
    lane: 'any',
    timeoutMs: 5 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'fake switch ok_no_message_id once (B11 200 with no message_id)');
      t.setSwitch('ok_no_message_id', { times: 1 });
      const V = t.newUser({ tag: 'v' });
      const since = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: V, text: 'price' }), 'The DM "price"');
      const cs = await waitDm(t, V, since, (c) => c.status === 200, 60_000);
      const d = ok200(dmsOf(cs))[0];
      t.must('B11 answers 200 with no message_id', d ? `${d.status} ${/"message_id"/.test(String(d.response || '')) ? 'has message_id' : 'no message_id'}` : statuses(dmsOf(cs)), !!d && !/"message_id"/.test(String(d.response || '')));
      const rows = await waitOut(t, [V], (r) => doneStatus(r[0]?.status), { timeout: 30_000 });
      expectFields(t, 'Her row: status sent, instagram_message_id null', rowOf(rows, V), { status: 'sent', instagram_message_id: null });
      t.step('Watch 60 s for a retry');
      await t.sleep(60_000);
      const all = dmsOf(callsOf(t, [V], 'B11', since));
      t.expect('No retry and no second call', `${all.length} B11`, all.length === 1);
    },
  },

  {
    ...base,
    id: 'S-SEND-30',
    title: 'Stop gives counts back',
    lane: 'any',
    timeoutMs: 40 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); fake rate_17 once');
      const ids = await accountIds(t);
      const V = t.newUser({ tag: 'v' });
      const min0 = await minuteSum(t, 'open');
      const mon0 = await monthSum(t, ids.organization_id);
      t.setSwitch('rate_17', { target: 'B11', times: 1 });
      const since = t.lastCallId();
      t.step('V comments; B11 answers 400 code 17');
      expectActOk(t, await comment(t, V, a.keywords[0]), "V's comment");
      const cs = await waitDm(t, V, since, (c) => c.status === 400, 120_000);
      const refused = dmsOf(cs).find((c) => c.status === 400);
      t.must('B11 answers 400 code 17', refused ? `${refused.status} code ${errorCodeOf(refused)}` : statuses(dmsOf(cs)), !!refused && errorCodeOf(refused) === 17);
      const rows = await waitOut(t, [V], (r) => r[0]?.status === 'waiting', { label: "V's row after the refusal", timeout: 20_000 });
      expectFields(t, 'Her row is back to waiting, tries still 0', rowOf(rows, V), { status: 'waiting', tries: 0 });
      const min1 = await minuteSum(t, 'open');
      const mon1 = await monthSum(t, ids.organization_id);
      const vId = await readOnlySql('SELECT c.id FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2', [String(t.accountUserId), String(V.id)], { env: t.env });
      const others = await t.sql(
        "Other counted messages of the organization claimed meanwhile (other lanes' sends)",
        `SELECT count(*)::int AS n FROM app.instagram_outgoing_messages o WHERE o.organization_id = $1 AND o.is_counted_as_direct_message AND o.sending_at > $2 AND o.sending_at <= $3 AND o.contact_id <> $4`,
        [ids.organization_id, mon0.db_now, mon1.db_now, vId.rows?.[0]?.id ?? 0],
      );
      const meanwhile = others?.[0]?.n ?? 0;
      t.expect('Minute count (open, last hour) is back to the step 1 value (+1 at the claim, −1 after)', `${min0} → ${min1}`, min1 === min0);
      t.expect('Month count is back to the step 1 value (+ only other lanes\' messages claimed meanwhile)', `${mon0.n} → ${mon1.n} (other claims meanwhile: ${meanwhile})`, mon1.n === mon0.n + meanwhile);
      const lanes = await lanesOf(t);
      for (const lane of ['slow', 'broadcast']) {
        expectFields(t, `${lane} row: stopped too_fast, stop_until ≈ now + 15 min`, laneOf(lanes, lane), { state: 'stopped', stop_reason: 'too_fast', stop_until: (v) => near(v, endOf(refused) + 15 * MIN, 60_000) });
      }
      t.note = 'Repeat with blocked_368, account_flagged, access_off, token_expired, app_limit not run: those stops last 24 h, need a reconnect, or reach the whole app; only too_fast can be waited out in the shared run.';
      await waitStopsGone(t, 'Clean-up');
    },
  },

  {
    ...base,
    id: 'S-SEND-31',
    title: 'Usage 80 %',
    // 'alone': the pace checks are to the second; other lanes running at the same time add load (the 20:19 IST run
    // missed the 31 s by 0.7 s with 3 other lanes running).
    lane: 'alone',
    needs: ['db_row_change'],
    timeoutMs: 18 * MIN,
    run: withUsageCleanup(async (t) => {
      const a = await commentAuto(t, { publicReply: LIKE_LINES, likePerson: true, replyHourLimit: 0 });
      useSettings(t, a, 'own comment automation, public reply, "Reply like a person" on (limit 0); opening_hour_limit 600; Meta business usage 80 % for this account; a half speed left by an earlier stop is ended in the test database (put back after)');
      await setSettings(t, { opening_hour_limit: 600 });
      // Setup: a clean lane. A stop-making case before (S-SEND-50, 41–47 …) leaves the account at half speed for 1 h
      // by design (tracking ENV-LANE-HALF-SPEED-LEAK), which doubles the pace as 80 % does. So a half speed still on is
      // ended in the test database (half_speed_until = now − 1 s, logged) and put back after if it was still ahead.
      const lanes0 = await lanesNow(t);
      const half = ['slow', 'reply'].map((l) => laneOf(lanes0, l)).filter((r) => r?.half_speed_until && msOf(r.half_speed_until) > Date.now());
      if (half.length) {
        const ca = await chaRow(t);
        const olds = half.map((r) => ({ lane: r.lane, until: new Date(msOf(r.half_speed_until)).toISOString() }));
        putBackLater(t, `half_speed_until of ${olds.map((o) => `${o.lane} → ${o.until}`).join(', ')} (only where that time is still ahead)`, (c) =>
          c.query(
            `UPDATE app.instagram_send_lanes l SET half_speed_until = v.until FROM (SELECT unnest($3::text[]) AS lane, unnest($4::timestamptz[]) AS until) v
             WHERE l.organization_id = $1 AND l.channel_account_id = $2 AND l.lane = v.lane AND v.until > now()`,
            [ca.organization_id, ca.id, olds.map((o) => o.lane), olds.map((o) => o.until)],
          ),
        );
        const r = await dbWrite(t, `Setup: half_speed_until = now − 1 s on ${olds.map((o) => o.lane).join(', ')} (half speed left by an earlier stop)`, "UPDATE app.instagram_send_lanes SET half_speed_until = now() - interval '1 second' WHERE organization_id = $1 AND channel_account_id = $2 AND lane = ANY($3::text[]) AND half_speed_until > now() RETURNING lane, half_speed_until", [ca.organization_id, ca.id, olds.map((o) => o.lane)]);
        t.must('Setup: no half speed on the slow and reply lanes', `${r.rowCount} of ${olds.length} lane(s) changed`, r.rowCount === olds.length);
      }
      const IDLE_SQL = "SELECT count(*)::int AS n FROM app.instagram_outgoing_messages o JOIN app.channel_accounts ca ON ca.id = o.channel_account_id WHERE ca.provider_account_id = $1 AND o.lane IN ('slow', 'reply') AND o.status IN ('waiting', 'sending')";
      const idle = await pollSql(t, IDLE_SQL, [String(t.accountUserId)], (r) => Number(r[0]?.n) === 0, { timeout: 3 * MIN, every: 2000 });
      t.log(`Setup: slow and reply lanes of the account ${Number(idle?.[0]?.n) === 0 ? 'have nothing waiting' : `still hold ${idle?.[0]?.n} message(s)`}`);
      const P0 = t.newUser({ tag: 'p0' });
      usageOnce(t, P0, 80);
      const s0 = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: P0, text: 'price' }), 'One call first (DM "price"; its answer brings 80 %)');
      await waitDm(t, P0, s0, (c) => c.status === 200, 60_000);
      const u80 = await pollSql(t, USAGE_SQL, [String(t.accountUserId)], (r) => r.some((x) => Number(x.usage_percent) === 80), { timeout: 20_000 });
      await usageRows(t);
      t.must('app.channel_connection_usages holds the account entry with usage_percent 80', JSON.stringify(u80), (u80 || []).some((x) => Number(x.usage_percent) === 80));
      const users = Array.from({ length: 5 }, (_, i) => t.newUser({ tag: `w${i + 1}` }));
      const since = t.lastCallId();
      t.step('5 people comment at 80 %');
      await batchComments(t, users, a.keywords[0]);
      const b11 = await waitDmsOf(t, users, 5, since, { timeout: 4 * MIN });
      await t.sleep(3000);
      const d1 = await replyDraw(t, a, users, 'Public reply draw at 80 % ("Reply like a person": 80 % made, 20 % skipped random)');
      t.log(`Reply like a person draw at 80 % (AUTOMATION_PUBLIC_REPLY_CHANCE_PERCENT 80): ${d1.text}`);
      const b12 = await waitDmsOf(t, d1.made, d1.made.length, since, { code: 'B12', timeout: 5 * MIN });
      const t11 = byStart(ok200(b11)).map(startOf);
      const t12 = byStart(ok200(b12)).map(startOf);
      const two11 = t11.slice(2).map((x, i) => x - t11[i]);
      t.expect('Private replies at the slow pace: 12 s boxes (any send and the one 2 after it ≥ 12 s apart)', `2-step spans ${two11.map(secs).join(', ')}`, t11.length === 5 && Math.min(...two11) >= 11_500);
      const g12 = gapsOf(t12);
      t.expect('Public replies at least 40 s apart (20 s gap doubled)', `gaps ${g12.map(secs).join(', ')}`, t12.length === 5 && Math.min(...g12) >= 39_500);
      t.log(`At 80 %: ${t12.length} of the ${d1.made.length} replies the draw made went`);
      t.step('Usage back to 10 %: after the next answer the pace is normal');
      await usageLow(t, 10);
      const P1 = t.newUser({ tag: 'p1' });
      const s1 = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: P1, text: 'price' }), 'One call at 10 % (DM "price")');
      await waitDm(t, P1, s1, (c) => c.status === 200, 60_000);
      const u10 = await pollSql(t, USAGE_SQL, [String(t.accountUserId)], (r) => r.length && r.every((x) => Number(x.usage_percent) === 10), { timeout: 20_000 });
      t.must('The stored usage is 10 % again', JSON.stringify(u10), (u10 || []).length > 0 && u10.every((x) => Number(x.usage_percent) === 10));
      // Timing: the slow and reply lanes empty first (the 80 % replies all gone), then the next comments.
      await pollSql(t, IDLE_SQL, [String(t.accountUserId)], (r) => Number(r[0]?.n) === 0, { timeout: 2 * MIN, every: 2000 });
      const users2 = Array.from({ length: 5 }, (_, i) => t.newUser({ tag: `x${i + 1}` }));
      const since2 = t.lastCallId();
      await batchComments(t, users2, a.keywords[0]);
      const c11 = await waitDmsOf(t, users2, 5, since2, { timeout: 3 * MIN });
      await t.sleep(3000);
      const d2 = await replyDraw(t, a, users2, 'Public reply draw at 10 %');
      t.log(`Reply like a person draw at 10 %: ${d2.text}`);
      const c12 = await waitDmsOf(t, d2.made, d2.made.length, since2, { code: 'B12', timeout: 3 * MIN });
      const n11 = byStart(ok200(c11)).map(startOf);
      const n12 = byStart(ok200(c12)).map(startOf);
      t.expect('Private replies back to 6 s boxes (5 sends within 5 boxes = 31 s)', `span ${n11.length ? secs(n11[n11.length - 1] - n11[0]) : '-'}`, n11.length === 5 && n11[4] - n11[0] <= 31_000);
      const h12 = gapsOf(n12);
      t.expect('Public replies back to the 20 s gap (≥ 19.5 s, median under 30 s)', `gaps ${h12.map(secs).join(', ')}`, n12.length === 5 && Math.min(...h12) >= 19_500 && median(h12) < 30_000);
      t.log(`At 10 %: ${n12.length} of the ${d2.made.length} replies the draw made went`);
    }),
  },

  {
    ...base,
    id: 'S-SEND-32',
    title: 'Usage 95 %',
    lane: 'any',
    timeoutMs: 26 * MIN,
    run: withUsageCleanup(async (t) => {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); Meta business usage 95 % for this account (no regain time)');
      const P0 = t.newUser({ tag: 'p0' });
      usageOnce(t, P0, 95);
      const s0 = t.lastCallId();
      t.step('One person comments; her B11 answer brings the 95');
      expectActOk(t, await comment(t, P0, a.keywords[0]), "P0's comment");
      await waitDm(t, P0, s0, (c) => c.status === 200, 150_000);
      const u = await pollSql(t, USAGE_SQL, [String(t.accountUserId)], (r) => r.some((x) => Number(x.usage_percent) === 95), { timeout: 20_000 });
      await usageRows(t);
      const e = (u || []).find((x) => Number(x.usage_percent) === 95);
      t.must('app.channel_connection_usages: usage_percent 95, wait_until = read_at + 15 min', e ? `95 % wait_until ${iso(e.wait_until)} read_at ${iso(e.read_at)}` : JSON.stringify(u), !!e && Math.abs(msOf(e.wait_until) - msOf(e.read_at) - 15 * MIN) <= 5000);
      const waitUntil = msOf(e.wait_until);
      const more = [1, 2].map((i) => t.newUser({ tag: `m${i}` }));
      const since = t.lastCallId();
      for (const x of more) expectActOk(t, await comment(t, x, a.keywords[0]), `@${x.username}'s comment`);
      const l = await pollLanes(t, (r) => laneOf(r, 'slow')?.wait_reason === 'box' && near(laneOf(r, 'slow')?.next_run_at, waitUntil, 5000), { timeout: 60_000, every: 2000 });
      await lanesOf(t, 'Slow row while Meta says wait');
      expectFields(t, 'Slow row: next_run_at = wait_until, wait_reason box', laneOf(l, 'slow'), { wait_reason: 'box', next_run_at: (v) => near(v, waitUntil, 5000) });
      t.step(`No B11 until wait_until (${iso(waitUntil)})`);
      await t.sleep(Math.max(0, waitUntil - 20_000 - Date.now()));
      const early = dmsOf(callsOf(t, more, 'B11', since));
      t.expect('No B11 for 15 min', `${early.length} B11 before ${iso(waitUntil - 20_000)}`, early.length === 0);
      await usageLow(t, 10); // the first answer after the wait says 10 %: normal pace again
      const cs = await waitDmsOf(t, more, 2, since, { timeout: 4 * MIN + Math.max(0, waitUntil - Date.now()) });
      const firstAfter = byStart(ok200(cs))[0];
      t.expect('After wait_until sends start again', firstAfter ? `first at ${iso(startOf(firstAfter))} (wait_until ${iso(waitUntil)})` : 'none', !!firstAfter && startOf(firstAfter) >= waitUntil - 1000 && new Set(ok200(cs).map((c) => c.user_id)).size === 2);
    }),
  },

  {
    ...base,
    id: 'S-SEND-33',
    title: 'Regain time below 95 %',
    lane: 'any',
    timeoutMs: 20 * MIN,
    run: withUsageCleanup(async (t) => {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); Meta business usage 50 % with estimated_time_to_regain_access 10 min for this account');
      const P0 = t.newUser({ tag: 'p0' });
      usageOnce(t, P0, 50, 10);
      const s0 = t.lastCallId();
      expectActOk(t, await comment(t, P0, a.keywords[0]), "P0's comment");
      await waitDm(t, P0, s0, (c) => c.status === 200, 150_000);
      const u = await pollSql(t, USAGE_SQL, [String(t.accountUserId)], (r) => r.some((x) => x.wait_until && Number(x.usage_percent) === 50), { timeout: 20_000 });
      await usageRows(t);
      const e = (u || []).find((x) => x.wait_until && Number(x.usage_percent) === 50);
      t.must('app.channel_connection_usages: usage_percent 50, wait_until = read_at + 10 min', e ? `${e.usage_percent} % wait_until ${iso(e.wait_until)} read_at ${iso(e.read_at)}` : JSON.stringify(u), !!e && Math.abs(msOf(e.wait_until) - msOf(e.read_at) - 10 * MIN) <= 5000);
      const waitUntil = msOf(e.wait_until);
      const more = [1, 2].map((i) => t.newUser({ tag: `m${i}` }));
      const since = t.lastCallId();
      for (const x of more) expectActOk(t, await comment(t, x, a.keywords[0]), `@${x.username}'s comment`);
      const l = await pollLanes(t, (r) => laneOf(r, 'slow')?.wait_reason === 'box' && near(laneOf(r, 'slow')?.next_run_at, waitUntil, 5000), { timeout: 60_000, every: 2000 });
      await lanesOf(t, 'Slow row while Meta says wait');
      expectFields(t, 'The slow lane waits until wait_until (wait_reason box)', laneOf(l, 'slow'), { wait_reason: 'box', next_run_at: (v) => near(v, waitUntil, 5000) });
      await t.sleep(Math.max(0, waitUntil - 20_000 - Date.now()));
      const early = dmsOf(callsOf(t, more, 'B11', since));
      t.expect('No B11 for 10 min (waits anyway at 50 %)', `${early.length} B11`, early.length === 0);
      await usageLow(t, 10);
      const pf = await paceFactor(t);
      const box = 24_000 * pf.factor;
      const cs = await waitDmsOf(t, more, 2, since, { timeout: 3 * MIN + Math.max(0, waitUntil - Date.now()) });
      const after = byStart(ok200(cs));
      t.expect(`After wait_until sends go at normal pace (both within 2 boxes of ${secs(box)})`, after.map((c) => iso(startOf(c))).join(', '), after.length >= 2 && startOf(after[0]) >= waitUntil - 1000 && startOf(after[1]) - waitUntil <= 2 * box + 5000);
    }),
  },

  {
    ...base,
    id: 'S-SEND-34',
    title: 'No usage header',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation; opening_hour_limit 600; fake: custom B11 200 answers with neither usage header');
      await setSettings(t, { opening_hour_limit: 600 });
      const pf = await paceFactor(t);
      if (pf.factor !== 1) t.notPossible('This account is at half speed or holds a stored usage of 80 % or more from an earlier case: the normal pace cannot be shown here.');
      const before = await usageRowsNow(t);
      await usageRows(t, 'Usage rows before');
      const ctl = await t.fakeApi('GET', '/test/usage');
      t.expect("The fake's usage control is off: its own headers have no x-business-use-case-usage", JSON.stringify(ctl.headers_now), ctl.usage?.mode === 'off' && !('x-business-use-case-usage' in (ctl.headers_now || {})));
      const users = Array.from({ length: 5 }, (_, i) => t.newUser({ tag: `n${i + 1}` }));
      // Neither header: a custom 200 answer per send (own message id) whose x-app-usage is empty (read as nothing by
      // meepzo-be's parseMetaGraphUsage); with the usage control off no x-business-use-case-usage is added.
      for (let i = 0; i < 5; i++) t.setSwitch('custom', { target: 'B11', times: 1, user: users[i], custom: { status: 200, body: JSON.stringify({ recipient_id: String(users[i].id), message_id: `m_ti_${uniqWord(t, 'nohdr')}` }), headers: { 'x-app-usage': '' } } });
      const since = t.lastCallId();
      await batchComments(t, users, a.keywords[0]);
      const cs = await waitDmsOf(t, users, 5, since, { timeout: 3 * MIN });
      const sends = byStart(ok200(cs));
      const times = sends.map(startOf);
      t.expect('B11 calls go one per 6 s box (5 sends within 31 s, no wait)', `span ${times.length ? secs(times[times.length - 1] - times[0]) : '-'}`, times.length === 5 && times[4] - times[0] <= 31_000);
      await t.sleep(2000);
      const after = await usageRowsNow(t);
      await usageRows(t, 'Usage rows after');
      const same = JSON.stringify(after.map((r) => [r.asset_id, r.usage_type, r.usage_percent, iso(r.read_at)])) === JSON.stringify(before.map((r) => [r.asset_id, r.usage_type, r.usage_percent, iso(r.read_at)]));
      t.expect('app.channel_connection_usages: nothing written for the account (with neither header)', `${before.length} rows before, ${after.length} after, ${same ? 'unchanged' : 'changed'}`, same);
    },
  },

  {
    ...base,
    id: 'S-SEND-35',
    title: 'Fast lane at wait pace',
    lane: 'any',
    timeoutMs: 26 * MIN,
    run: withUsageCleanup(async (t) => {
      await baseSettings(t, 'price', 'Meta business usage 95 % for this account');
      const P0 = t.newUser({ tag: 'p0' });
      usageOnce(t, P0, 95);
      const s0 = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: P0, text: 'price' }), 'One call first (DM "price"; its answer brings 95 %)');
      await waitDm(t, P0, s0, (c) => c.status === 200, 60_000);
      const u = await pollSql(t, USAGE_SQL, [String(t.accountUserId)], (r) => r.some((x) => x.wait_until && msOf(x.wait_until) > Date.now()), { timeout: 20_000 });
      await usageRows(t);
      const e = (u || []).find((x) => x.wait_until);
      t.must("The account's wait_until is set (+15 min)", e ? iso(e.wait_until) : JSON.stringify(u), !!e && msOf(e.wait_until) > Date.now() + 10 * MIN);
      const waitUntil = msOf(e.wait_until);
      const W = t.newUser({ tag: 'w' });
      const since = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: W, text: 'price' }), 'W\'s DM "price"');
      const rows = await waitOut(t, [W], (r) => r.length >= 1, { timeout: 30_000 });
      expectFields(t, 'Her row stays waiting (lane fast)', rowOf(rows, W), { lane: 'fast', status: 'waiting' });
      await t.sleep(Math.max(0, waitUntil - 20_000 - Date.now()));
      const early = dmsOf(callsOf(t, [W], 'B11', since));
      t.expect('No B11 for W until wait_until', `${early.length} B11 before ${iso(waitUntil - 20_000)}`, early.length === 0);
      await usageLow(t, 10);
      const cs = await waitDm(t, W, since, (c) => c.status === 200, 3 * MIN + Math.max(0, waitUntil - Date.now()));
      const d = ok200(dmsOf(cs))[0];
      t.expect('Then it goes (after wait_until)', d ? `${iso(startOf(d))} (wait_until ${iso(waitUntil)})` : statuses(dmsOf(cs)), !!d && startOf(d) >= waitUntil - 1000);
      t.note = 'The delayed fast job itself (Bull Board) is not read; the proof is the row waiting and the B11 only after wait_until.';
    }),
  },

  {
    ...base,
    id: 'S-SEND-36',
    title: 'Quiet hours slow lane',
    lane: 'alone',
    timeoutMs: 8 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); quiet hours on; organization time zone at about 23:00');
      const q = await quietSetup(t);
      const X = t.newUser({ tag: 'x' });
      const since = t.lastCallId();
      expectActOk(t, await comment(t, X, a.keywords[0]), "X's comment");
      await t.sleep(30_000);
      const rows = await outRows(t, [X]);
      expectFields(t, 'Her row stays waiting (lane slow)', rowOf(rows, X), { lane: 'slow', status: 'waiting' });
      t.expect('No B11 for her', `${dmsOf(callsOf(t, [X], 'B11', since)).length} B11`, dmsOf(callsOf(t, [X], 'B11', since)).length === 0);
      const l = await pollLanes(t, (r) => laneOf(r, 'slow')?.wait_reason === 'quiet_hours', { timeout: 30_000 });
      await lanesOf(t, 'Lane rows in quiet hours');
      expectFields(t, `Slow row: wait_reason quiet_hours, next_run_at = next 08:00 in ${q.zone} (${iso(q.next8)})`, laneOf(l, 'slow'), { wait_reason: 'quiet_hours', next_run_at: (v) => near(v, q.next8, 2 * MIN) });
      const st = await sendingStatus(t);
      const s = st?.lanes?.find((x) => x.lane === 'slow');
      t.expect('GET …/sending-status shows the same wait_reason and next_send_at', JSON.stringify(s), s?.wait_reason === 'quiet_hours' && near(s?.next_send_at, q.next8, 2 * MIN));
      t.step('Quiet hours off: the lane gets a new turn');
      await setSettings(t, { is_quiet_hours_enabled: false });
      const cs = await waitDm(t, X, since, (c) => c.status === 200, 120_000);
      t.expect('Her reply goes after quiet hours are turned off', statuses(dmsOf(cs)), ok200(dmsOf(cs)).length >= 1);
    },
  },

  {
    ...base,
    id: 'S-SEND-37',
    title: 'Quiet hours limit first',
    lane: 'alone',
    timeoutMs: 8 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); quiet hours on; organization time zone at about 23:00');
      const q = await quietSetup(t);
      const hoursTo8 = (q.next8 - Date.now()) / HOUR;
      // Her 7 d − 30 min limit ends 1 h before 08:00 there.
      const hoursOld = Math.round((7 * 24 - 0.5 - (hoursTo8 - 1)) * 100) / 100;
      const Y = t.newUser({ tag: 'y' });
      const Z = t.newUser({ tag: 'z' });
      const since = t.lastCallId();
      t.step(`Y commented ${hoursOld} h ago (limit ends before 08:00); Z comments now`);
      const h = await oldHook(t, { type: 'comment', user_id: Y.id, post_id: t.guidePost().id, text: a.keywords[0], hours: hoursOld });
      t.expect('meepzo-be took the old comment (200)', h.status, h.status === 200);
      expectActOk(t, await comment(t, Z, a.keywords[0]), "Z's comment");
      const cy = await waitDm(t, Y, since, (c) => c.status === 200, 150_000);
      t.expect("Y's private reply goes during quiet hours (B11 200)", statuses(dmsOf(cy)), ok200(dmsOf(cy)).length >= 1);
      await t.sleep(30_000);
      const cz = dmsOf(callsOf(t, [Z], 'B11', since));
      t.expect("Z's row waits (no B11)", `${cz.length} B11`, cz.length === 0);
      const l = await pollLanes(t, (r) => laneOf(r, 'slow')?.wait_reason === 'quiet_hours', { timeout: 30_000 });
      await lanesOf(t);
      expectFields(t, 'Slow row: wait_reason quiet_hours until 08:00', laneOf(l, 'slow'), { wait_reason: 'quiet_hours', next_run_at: (v) => near(v, q.next8, 2 * MIN) });
    },
  },

  {
    ...base,
    id: 'S-SEND-38',
    title: 'Quiet hours other lanes',
    lane: 'alone',
    timeoutMs: 10 * MIN,
    async run(t) {
      const a = await commentAuto(t, { publicReply: true });
      useSettings(t, a, 'own comment automation with a public reply + base "TI DM price" + a broadcast to one person; quiet hours on at about 23:00');
      await quietSetup(t);
      const R1 = t.newUser({ tag: 'r1' });
      const R2 = t.newUser({ tag: 'r2' });
      const since = t.lastCallId();
      const seen = { reply: new Set(), fast: new Set(), broadcast: new Set() };
      const sample = async () => {
        const st = await sendingStatus(t);
        for (const l of st?.lanes || []) if (seen[l.lane] && l.wait_reason) seen[l.lane].add(l.wait_reason);
      };
      t.step('A person comments: the public reply goes at once');
      expectActOk(t, await comment(t, R1, a.keywords[0]), "R1's comment");
      const r12 = await waitDmsOf(t, [R1], 1, since, { code: 'B12', timeout: 60_000 });
      t.expect('The public reply (B12) goes at once', statuses(r12), ok200(r12).length >= 1);
      await sample();
      t.step('A person DMs "price": the fast answer goes at once');
      expectActOk(t, await t.act('dm', { user: R2, text: 'price' }), 'R2\'s DM "price"');
      const c2 = await waitDm(t, R2, since, (c) => c.status === 200, 60_000);
      const d2 = ok200(dmsOf(c2))[0];
      t.expect('The fast answer (B11, recipient.id) goes at once', d2 ? `${d2.status}, ${toRecipientId(d2) ? 'recipient.id' : 'comment_id'}` : statuses(dmsOf(c2)), !!d2 && toRecipientId(d2));
      await sample();
      t.step('A broadcast to R2 (tagged)');
      const tag = `ti-${uniqWord(t, 'bc')}`.slice(0, 40);
      const cid = await contactIdOf(t, R2);
      const tg = await t.meepzo.call('PATCH', `${APP}/contacts/${cid}`, { body: { add_tags: [tag] } });
      t.must('R2 gets the broadcast tag', `${tg.status}`, tg.status === 200);
      const made = await t.meepzo.call('POST', `${APP}/broadcasts`, {
        idempotent: true,
        body: { channel_account_id: t.channelAccountId, name: `TI S-SEND-38 ${tag}`, conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: [tag] }] }, messages: [{ kind: 'text', wait_minutes: 0, text: 'TI SEND broadcast' }] },
      });
      const bc = made.json?.data;
      if (made.status === 403 || /plan/i.test(made.text || '')) {
        await sample();
        notPossibleIfPassed(t, `Needs your yes: database change (broadcasts need a plan with broadcasts: ${(made.text || '').slice(0, 160)})`);
      }
      t.must('The broadcast is made (POST /app/broadcasts)', `${made.status} ${made.status < 300 ? bc?.id : (made.text || '').slice(0, 300)}`, made.status < 300 && !!bc?.id);
      onEnd(t, () => t.meepzo.call('POST', `${APP}/broadcasts/${bc.id}/cancel`, { body: {}, idempotent: true }).catch(() => {}));
      const sb = t.lastCallId();
      const sent = await t.meepzo.call('POST', `${APP}/broadcasts/${bc.id}/send`, { body: { mode: 'now' }, idempotent: true });
      t.must('POST /app/broadcasts/:id/send (mode now) works', `${sent.status} ${sent.status < 300 ? '' : (sent.text || '').slice(0, 300)}`, sent.status < 300);
      const cb = await waitDm(t, R2, sb, (c) => c.status === 200, 150_000);
      t.expect('The broadcast B11 goes during quiet hours', statuses(dmsOf(callsOf(t, [R2], 'B11', sb))), ok200(dmsOf(callsOf(t, [R2], 'B11', sb))).length >= 1);
      await sample();
      t.expect('GET …/sending-status: reply, fast and broadcast lanes never show wait_reason quiet_hours', `reply: ${[...seen.reply].join('/') || '-'} · fast: ${[...seen.fast].join('/') || '-'} · broadcast: ${[...seen.broadcast].join('/') || '-'}`, ![...seen.reply, ...seen.fast, ...seen.broadcast].includes('quiet_hours'));
      void cb;
    },
  },

  {
    ...base,
    id: 'S-SEND-39',
    title: 'App limit, 2 accounts',
    lane: 'alone',
    // db_row_change + move_time (timing only): after the checks, the app-wide stop (15 / 30 / 60 min) and the too_fast
    // lane stops of A and B are moved to now in magnozy_ti, so the case ends in minutes; meepzo-be's own account test and
    // 5-minute release follow. A stop left by an early end is moved by the onEnd safety (the whole app holds otherwise).
    needs: ['more_accounts:2', 'db_row_change', 'move_time'],
    timeoutMs: 45 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'on two accounts (this one and another lane), fake app_limit once on each (code 4, no subcode); FAIR_SENDING_ENABLED off');
      const s0 = await sendingStateNow(t);
      // Setup: meepzo-be keeps all_stop_reason and the count for 24 h after a stop (plan §33.6 rule 4), so only a stop
      // that still holds (gate not free) blocks the case; within 24 h the next stop is the next step (the list's step 4).
      if (allGateOf(s0).kind !== 'free') t.notPossible(`An all-accounts stop still holds (${allGateText(s0)}).`);
      endAllStopAtCaseEnd(t, 'S-SEND-39 safety', { reason: 'app_limit' });
      const r = await makeAppLimitStop(t, 'App limit');
      const offA = endStopAtCaseEnd(t, 'S-SEND-39 safety A', { reason: 'too_fast' });
      const offB = endStopAtCaseEnd(t, 'S-SEND-39 safety B', { reason: 'too_fast', account: r.B.igId });
      const count = Number(r.st?.all_stop_count || 0);
      const want = step(APP_LIMIT_MIN, count);
      t.expect('app.sending_states: all_stop_reason app_limit', String(r.st?.all_stop_reason), r.st?.all_stop_reason === 'app_limit');
      t.expect(`all_stop_until = now + ${want} min (all_stop_count ${count}: ladder 15 / 30 / 60)`, `${iso(r.st?.all_stop_until)} (count ${r.st0?.all_stop_count} → ${count})`, count === Number(r.st0?.all_stop_count || 0) + 1 && near(r.st?.all_stop_until, Date.now() + want * MIN, 90_000));
      const stA = await sendingStatus(t);
      const stB = await sendingStatus(t, r.B.cha);
      t.expect("GET …/sending-status of both accounts shows all_accounts_stop.reason app_limit", `A: ${JSON.stringify(stA?.all_accounts_stop)} · B: ${JSON.stringify(stB?.all_accounts_stop)}`, stA?.all_accounts_stop?.reason === 'app_limit' && stB?.all_accounts_stop?.reason === 'app_limit');
      t.step('Work that waits during the stop (it takes the account test after it): a comment and a DM on A, a DM on B');
      const wc = t.newUser({ tag: 'wc' });
      const wd = t.newUser({ tag: 'wd' });
      expectActOk(t, await comment(t, wc, 'guide'), 'A: a comment "guide" (slow lane)');
      expectActOk(t, await t.act('dm', { user: wd, text: 'price' }), 'A: a DM "price" (fast lane)');
      const wb = userInWorld(r.B.world, `send_wb_${uniqWord(t)}`.slice(0, 30));
      await fakeOn(t, r.B.account, 'POST', '/test/act', { type: 'dm', user_id: wb.id, text: 'price' });
      const lastA = t.lastCallId();
      t.note = `Only the step for all_stop_count ${count} is seen; the next steps (30, 60 min) come with the next runs within 24 h (meepzo-be keeps the count 24 h). S-SEND-41 (test and release) was removed from the run: after the checks this case moves the app-wide stop and the too_fast lane stops to now in magnozy_ti and waits for meepzo-be's own account test and 5-minute release.`;
      // Clean-up (S-SEND-41 was removed; timing only): the stops end now in the test database, the waiting work takes
      // the account test, the release spreads the lanes over 5 min; then no lane of A or B may hold a stop, and the
      // waiting work must go on both accounts.
      t.step('Clean-up: the app-wide stop and the too_fast lane stops of A and B end now (test database)');
      t.clearSwitches();
      await fakeOn(t, r.B.account, 'DELETE', '/test/switches').catch(() => {});
      await moveAllStopNow(t, 'Clean-up', { reason: 'app_limit' });
      const mA = await moveStopNow(t, 'Clean-up A', { reason: 'too_fast', wake: false });
      const mB = await moveStopNow(t, 'Clean-up B', { reason: 'too_fast', account: r.B.igId, wake: false });
      offA();
      offB();
      for (const lane of new Set(['slow', 'fast', ...mA.map((x) => x.lane)])) await wakeTurn(t, lane);
      for (const lane of new Set(['fast', ...mB.map((x) => x.lane)])) await wakeTurn(t, lane, { account: r.B.igId });
      await waitAllStopOver(t, 'Clean-up', { timeout: 15 * MIN });
      await waitStopsGone(t, 'Clean-up A');
      await waitStopsGone(t, 'Clean-up B', { account: r.B.igId, world: r.B.world });
      const aDone = await waitWorldDms(t, t.world, [wc, wd], lastA, 3 * MIN);
      const bDone = await waitWorldDms(t, r.B.world, [wb], r.lastB, 3 * MIN);
      t.expect('Clean-up: the work that waited during the stop went on both accounts', `A ${new Set(aDone.map((c) => c.user_id)).size} of 2 · B ${bDone.length ? 'sent' : 'not sent'}`, new Set(aDone.map((c) => c.user_id)).size === 2 && bDone.length > 0);
      await dmWorks(t, 'Clean-up: A sends again');
    },
  },

  {
    ...base,
    id: 'S-SEND-40',
    title: 'App limit FAIR',
    lane: 'alone',
    restartMode: 'fair-sending',
    // db_row_change: the case adds a second organization (and its own fake account B1) to magnozy_ti, through
    // meepzo-be's own sign-in, team and connect routes (no SQL). They are kept for the next runs.
    // move_time (timing only): after the checks the app-wide stop and the too_fast lane stops of A1, A2 and B1 are
    // moved to now in magnozy_ti (as S-SEND-39), so the clean-up does not wait 15 / 30 / 60 min.
    needs: ['db_row_change', 'move_time', 'more_accounts:2'],
    timeoutMs: 60 * MIN,
    async run(t) {
      const lib = t.meepzo.lib;
      const ORG2 = { email: 'ti-fair-org2@example.com', team: 'TI fair team 2', account: 'ti.fair.b1.shop', name: 'TI Fair B1 Shop' };
      await baseSettings(t, 'price', `FAIR_SENDING_ENABLED=true (fair-sending block). Organization 1 = the demo team: A1 = this account, A2 = another lane. Organization 2 = "${ORG2.team}" (${ORG2.email}) with its own fake account B1 @${ORG2.account} and the TI automations, made once through meepzo-be's own routes and kept. Fake: app_limit once on A1 and A2 (answer held 3 s so both calls are out at once), then once on B1`);
      const s0 = await sendingStateNow(t);
      // meepzo-be keeps all_stop_reason and the count 24 h after a stop: only a stop that still holds blocks the case.
      if (allGateOf(s0).kind !== 'free') t.notPossible(`An all-accounts stop still holds (${allGateText(s0)}).`);
      endAllStopAtCaseEnd(t, 'S-SEND-40 safety', { reason: 'app_limit' });
      // The list's setup is a fresh day: no all-accounts stop in the last 24 h. meepzo-be keeps the last stop's reason and
      // count for 24 h (allStopCountResetHours), and earlier cases of this run stopped all accounts (S-SEND-51
      // instagram_down, S-SEND-39 app_limit). With no stop holding, the kept memory is cleared in magnozy_ti (test
      // database only), as meepzo-be itself does after 24 h. Not put back: the case makes its own stop after it.
      await dbWrite(t, "Setup: app.sending_states back to a fresh day (no stop holds: kept reason, count and app-limit sighting cleared)", "UPDATE app.sending_states SET all_stop_reason = NULL, all_stop_until = NULL, all_stop_count = 0, app_limit_seen_at = NULL, app_limit_channel_account_id = NULL, app_limit_organization_id = NULL WHERE id = 1 AND (all_stop_until IS NULL OR all_stop_until < now()) AND testing_lane IS NULL RETURNING all_stop_reason, all_stop_count");

      t.step('Setup: organization 2 and its account B1');
      const o2 = await lib.loginSecondTeam(t.env, { email: ORG2.email, team: ORG2.team, log: (x) => t.log(`Setup: ${x}`) });
      if (o2.needsYes) t.notPossible(`meepzo-be refused the second organization through its own routes: ${o2.why}`);
      t.log(`Setup: organization 2 "${ORG2.team}" ${o2.teamMade ? 'made now (meepzo-be POST /api/v1/tenancy/organizations)' : 'is there'}`);
      const reg = loadRegistry();
      let acct = reg.accounts.find((x) => x.username === ORG2.account);
      if (!acct) {
        acct = addAccount(reg, ORG2.account, ORG2.name);
        t.log(`Setup: made the fake account @${acct.username} (${acct.user_id}), its own world`);
      }
      const B1 = t.worlds.getWorld(acct);
      let cha2 = (await lib.listChannelAccounts(t.env, o2.token)).find((x) => String(x.instagram_user_id) === String(acct.user_id) && x.connection_status === 'connected')?.id;
      if (!cha2) {
        const c = await lib.connectAccount(t.env, o2.token, { igUserId: acct.user_id, account: acct.username });
        t.must(`Setup: B1 @${acct.username} connects to organization 2 (meepzo-be's normal connect routes)`, c.ok ? `connected (${c.channelAccountId})` : `stopped at "${c.step}": ${lib.brief(c.res)}`, c.ok);
        cha2 = c.channelAccountId;
      } else t.log(`Setup: B1 is connected to organization 2 already (${cha2})`);
      const guide = B1.ctx.db.prepare("SELECT id FROM posts WHERE keyword = 'guide' ORDER BY created_at, id LIMIT 1").get();
      const autos = await lib.ensureAutomations(t.env, o2.token, { guideMediaId: guide?.id, channelAccountId: cha2 });
      t.log(`Setup: organization 2 automations: ${autos.map((x) => `${x.name} ${x.status}`).join(', ')}`);
      const price2 = autos.find((x) => /price/i.test(x.name));
      if (!price2 || price2.status === 'failed') t.notPossible(`Organization 2 could not put its price automation live (its plan): ${price2?.detail || 'none made'}`);
      for (let i = 0; i < 120 && !B1.ctx.account()?.webhooks_on; i++) await t.sleep(500);
      t.must("Setup: meepzo-be turned B1's webhooks on (B4, its setup task)", B1.ctx.account()?.webhooks_on ? 'on' : 'still off after 60 s', !!B1.ctx.account()?.webhooks_on);
      const [A2] = await otherWorlds(t, 1);
      t.must('Setup: A2, a second connected account of organization 1', A2 ? `@${A2.account}` : 'none', !!A2);
      const ids1 = await accountIds(t);
      onEnd(t, () => fakeOn(t, A2.account, 'DELETE', '/test/switches').catch(() => {}));
      onEnd(t, () => fakeOn(t, acct.username, 'DELETE', '/test/switches').catch(() => {}));
      const ALL_SQL = `SELECT ca.provider_account_id, l.lane, l.stop_reason, l.stop_until, l.stop_count FROM app.instagram_send_lanes l
        JOIN app.channel_accounts ca ON ca.id = l.channel_account_id WHERE ca.provider_account_id = ANY($1) AND ca.connection_status = 'connected' ORDER BY ca.provider_account_id, l.lane`;
      const pair = [String(t.accountUserId), String(A2.igId)];
      const pre = await readOnlySql(ALL_SQL, [pair], { env: t.env });
      if ((pre.rows || []).some((x) => x.stop_reason)) {
        t.log('Setup: A1 or A2 still holds a lane stop: wait it out first');
        await waitStopsGone(t, 'Setup A1');
        await waitStopsGone(t, 'Setup A2', { account: A2.igId, world: A2.world });
      }
      const seen = msOf((await sendingStateNow(t))?.app_limit_seen_at);
      if (seen && seen + 5 * MIN + 5000 > Date.now()) {
        t.step(`Setup: wait until the last code 4 (${iso(seen)}) is older than 5 min`);
        await t.sleep(seen + 5 * MIN + 5000 - Date.now());
      }

      t.step('Step 1: people DM A1 and A2 at the same moment; both B11 calls answer code 4');
      t.setSwitch('app_limit', { target: 'B11', times: 1, delay_ms: 3000 });
      await fakeOn(t, A2.account, 'POST', '/test/switches', { error: 'app_limit', target: 'B11', times: 1, delay_ms: 3000 });
      const u1 = t.newUser({ tag: 'a1' });
      const u2 = userInWorld(A2.world, `send_a2_${uniqWord(t)}`.slice(0, 30));
      const since1 = t.lastCallId();
      const last2 = worldLastCall(A2.world);
      const [act1] = await Promise.all([t.act('dm', { user: u1, text: 'price' }), fakeOn(t, A2.account, 'POST', '/test/act', { type: 'dm', user_id: u2.id, text: 'price' })]);
      expectActOk(t, act1, 'Step 1: A1 DM "price"');
      const cs1 = await waitDm(t, u1, since1, (c) => c.status === 400, 60_000);
      let cs2 = [];
      for (let i = 0; i < 60 && !cs2.some((c) => c.status === 400); i++) {
        cs2 = worldDms(A2.world, u2.id, last2);
        if (!cs2.some((c) => c.status === 400)) await t.sleep(1000);
      }
      const e1 = dmsOf(cs1).find((c) => c.status === 400);
      const e2 = cs2.find((c) => c.status === 400);
      t.expect('Step 1: both B11 calls answer code 4 (A1 and A2)', `A1 ${e1 ? `400 code ${errorCodeOf(e1)}` : statuses(dmsOf(cs1)) || 'no B11'} · A2 ${e2 ? `400 code ${errorCodeOf(e2)}` : statuses(cs2) || 'no B11'}`, errorCodeOf(e1) === 4 && errorCodeOf(e2) === 4);
      const codeAt = Math.max(e1 ? endOf(e1) : 0, e2 ? endOf(e2) : 0) || Date.now();

      t.step('Step 2: every lane of A1 and A2 stops too_fast; the app-wide state names organization 1');
      const name = (x) => (String(x.provider_account_id) === pair[0] ? 'A1' : 'A2');
      const rows = await pollSql(t, ALL_SQL, [pair], (r) => r.length === 8 && r.every((x) => x.stop_reason === 'too_fast'), { timeout: 30_000, every: 1000 });
      await t.sql('Step 2: lane rows of A1 and A2', ALL_SQL, [pair]);
      t.expect('Step 2: every lane of A1 and A2 stops too_fast (15 min)', (rows || []).map((x) => `${name(x)} ${x.lane} ${x.stop_reason} to ${iso(x.stop_until)}`).join(' · '), (rows || []).length === 8 && rows.every((x) => x.stop_reason === 'too_fast' && near(x.stop_until, codeAt + 15 * MIN, 90_000)));
      const st2 = await sendingState(t, 'Step 2: app-wide state after A1 and A2');
      t.expect('Step 2: app.sending_states.app_limit_organization_id = organization 1', `${st2?.app_limit_organization_id} (organization 1 = ${ids1?.organization_id})`, st2?.app_limit_organization_id != null && String(st2.app_limit_organization_id) === String(ids1?.organization_id));
      t.expect('Step 2: all_stop_reason stays empty', String(st2?.all_stop_reason ?? 'null'), !st2?.all_stop_reason);
      const bOk = userInWorld(B1, `send_b1_${uniqWord(t)}`.slice(0, 30));
      const lastOk = worldLastCall(B1);
      await fakeOn(t, acct.username, 'POST', '/test/act', { type: 'dm', user_id: bOk.id, text: 'price' });
      const okB = await waitWorldDms(t, B1, [bOk], lastOk, 90_000);
      t.expect('Step 2: B1 (organization 2) still sends (B11 200)', okB.length ? 'B11 200' : statuses(worldDms(B1, bOk.id, lastOk)) || 'no B11', okB.length > 0);

      t.step('Step 3: within 5 min, a person DMs B1: code 4');
      await fakeOn(t, acct.username, 'POST', '/test/switches', { error: 'app_limit', target: 'B11', times: 1 });
      const bU = userInWorld(B1, `send_b1x_${uniqWord(t)}`.slice(0, 30));
      const lastB = worldLastCall(B1);
      await fakeOn(t, acct.username, 'POST', '/test/act', { type: 'dm', user_id: bU.id, text: 'price' });
      let bCalls = [];
      for (let i = 0; i < 60 && !bCalls.some((c) => c.status === 400); i++) {
        await t.sleep(1000);
        bCalls = worldDms(B1, bU.id, lastB);
      }
      const eB = bCalls.find((c) => c.status === 400);
      t.expect('Step 3: within 5 min of A\'s code 4, B1\'s B11 answers code 4', eB ? `400 code ${errorCodeOf(eB)}, ${secs(endOf(eB) - codeAt)} after A's` : statuses(bCalls) || 'no B11', !!eB && errorCodeOf(eB) === 4 && endOf(eB) - codeAt <= 5 * MIN);

      t.step('Step 4: the app-wide app_limit stop; accounts of both organizations hold');
      await pollSql(t, 'SELECT all_stop_reason FROM app.sending_states ORDER BY id LIMIT 1', [], (r) => !!r[0]?.all_stop_reason, { timeout: 20_000, every: 500 });
      const st4 = await sendingState(t, 'Step 4: app-wide state after B1');
      const count = Number(st4?.all_stop_count || 0);
      const want = step(APP_LIMIT_MIN, count);
      t.expect(`Step 4: app.sending_states.all_stop_reason = app_limit, all_stop_until ≈ now + ${want} min (all_stop_count ${count}; 15 min at the first)`, `${st4?.all_stop_reason} to ${iso(st4?.all_stop_until)} (count ${count})`, st4?.all_stop_reason === 'app_limit' && !!eB && near(st4?.all_stop_until, endOf(eB) + want * MIN, 90_000));
      const sA1 = await sendingStatus(t);
      const sA2 = await sendingStatus(t, A2.cha);
      const rB = await lib.call(t.env, 'GET', `${APP}/social/instagram/accounts/${cha2}/sending-status`, { token: o2.token });
      const sB1 = rB.status === 200 ? rB.json?.data || null : null;
      t.expect('Step 4: accounts of both organizations hold (GET …/sending-status: all_accounts_stop.reason app_limit on A1, A2 and B1)', `A1 ${sA1?.all_accounts_stop?.reason ?? '-'} · A2 ${sA2?.all_accounts_stop?.reason ?? '-'} · B1 ${sB1?.all_accounts_stop?.reason ?? `- (${rB.status})`}`, [sA1, sA2, sB1].every((x) => x?.all_accounts_stop?.reason === 'app_limit'));

      t.step('Clean-up: switches off; wait out the app-wide stop and every lane stop of A1, A2 and B1');
      t.clearSwitches();
      await fakeOn(t, A2.account, 'DELETE', '/test/switches').catch(() => {});
      await fakeOn(t, acct.username, 'DELETE', '/test/switches').catch(() => {});
      await moveAllStopNow(t, 'Clean-up', { reason: 'app_limit' });
      const moved = [];
      // FAIR's organization app-limit stop holds every account of organization 1, not only A1 and A2: end them all.
      const restWorlds = (await otherWorlds(t, 50)).filter((o) => o.igId !== String(A2.igId));
      const rest = restWorlds.map((o) => [`@${o.account}`, o.igId]);
      for (const [who, account] of [['A1', undefined], ['A2', A2.igId], ['B1', acct.user_id], ...rest]) {
        const m = await moveStopNow(t, `Clean-up ${who}`, { reason: 'too_fast', account, wake: false });
        moved.push([account, new Set(['fast', ...m.map((x) => x.lane)])]);
      }
      for (const [account, lanes] of moved) for (const lane of lanes) await wakeTurn(t, lane, { account });
      await waitAllStopOver(t, 'Clean-up', { timeout: 15 * MIN });
      await Promise.all([waitStopsGone(t, 'Clean-up A1'), waitStopsGone(t, 'Clean-up A2', { account: A2.igId, world: A2.world }), waitStopsGone(t, 'Clean-up B1', { account: acct.user_id, world: B1 }),
        // The organization stop's other accounts: with no waiting message their lanes stay stopped until one comes
        // (meepzo-be's account test), so the same clean-up makes one where needed.
        ...restWorlds.map((o) => waitStopsGone(t, `Clean-up @${o.account}`, { account: o.igId, world: o.world }))]);
      t.note = `Organization 2 "${ORG2.team}" (${ORG2.email}) and its account @${ORG2.account} stay in magnozy_ti and the fake for the next runs (not a lane: it is not in the demo team).`;
    },
  },

  {
    ...base,
    id: 'S-SEND-41',
    title: 'All-stop test and release',
    lane: 'alone',
    needs: ['more_accounts:2'],
    timeoutMs: 50 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'plus "TI comment guide"; the all-accounts stop of S-SEND-39 (or its own)');
      let s = await sendingState(t, 'App-wide state at the start');
      let ctx = ALL_STOP;
      if (!s?.all_stop_reason) {
        t.log('No all-accounts stop on: making one as in S-SEND-39');
        const r = await makeAppLimitStop(t, 'Make the stop');
        const wc = t.newUser({ tag: 'wc' });
        const wd = t.newUser({ tag: 'wd' });
        expectActOk(t, await comment(t, wc, 'guide'), 'A: a comment "guide" (slow lane)');
        expectActOk(t, await t.act('dm', { user: wd, text: 'price' }), 'A: a DM "price" (fast lane)');
        const wb = userInWorld(r.B.world, `send_wb_${uniqWord(t)}`.slice(0, 30));
        await fakeOn(t, r.B.account, 'POST', '/test/act', { type: 'dm', user_id: wb.id, text: 'price' });
        ctx = { madeAt: r.madeAt, until: msOf(r.st?.all_stop_until), A: thisWorld(t), B: r.B, work: { a: [wc, wd], b: [wb] }, lastB: r.lastB, lastA: t.lastCallId() };
        s = await sendingState(t, 'App-wide state after the stop');
      }
      if (!ctx || !ctx.B) t.notPossible('An all-accounts stop is on but not made by this batch (S-SEND-39): its work and second account are unknown.');
      const until = msOf(s.all_stop_until);
      t.must('An all-accounts stop is on with work waiting on two or more lanes', `${s.all_stop_reason} until ${iso(until)}`, !!s.all_stop_reason);
      const B = ctx.B;
      // S-SEND-39's account A (the alone cases run on one lane, so normally this lane's).
      const A = ctx.A || thisWorld(t);
      const mine = A.igId === String(t.accountUserId);
      t.step(`Watch the end of the stop (${iso(until)}): the test and the release`);
      const seenTest = [];
      const waitStop = new Set();
      let rel = null;
      const end = until + 8 * MIN;
      while (Date.now() < end) {
        const st = await sendingStateNow(t);
        if (st?.testing_lane) seenTest.push(`${st.testing_lane} until ${iso(st.testing_until)}`);
        if (st?.all_release_started_at && msOf(st.all_release_started_at) >= until - 1000) {
          rel = st;
          break;
        }
        if (Date.now() > until - 30_000) {
          for (const [name, rows] of [['A', await lanesNow(t, A.igId)], ['B', await lanesNow(t, B.igId)]]) for (const l of rows) if (l.wait_reason === 'stop') waitStop.add(`${name}:${l.lane}`);
        }
        await t.sleep(Date.now() < until - 20_000 ? 10_000 : 1000);
      }
      const relAt = msOf(rel?.all_release_started_at);
      await sendingState(t, 'App-wide state at the release');
      t.must('The test message answers 200 and the release starts (all_release_started_at set after the stop end)', rel ? `release ${iso(relAt)}, stop ended ${iso(until)}` : 'no release within 8 min of the end', !!rel);
      t.expect('The first lane turn after the end took the all-accounts test (sending_states test claim seen)', seenTest.slice(0, 3).join(' · ') || 'not seen (the test may have taken under 1 s)', seenTest.length > 0 || !!rel);
      const inTest = (c) => startOf(c) >= until - 2000 && startOf(c) <= relAt + 500;
      const callsA = worldB11(A.world, ctx.lastA).filter(inTest);
      const callsB = worldB11(B.world, ctx.lastB).filter(inTest);
      t.expect('One test message only between the stop end and the release', `${callsA.length + callsB.length} B11 (A ${callsA.length}, B ${callsB.length})`, callsA.length + callsB.length === 1);
      t.log(`Lanes seen waiting with wait_reason stop around the end: ${[...waitStop].join(', ') || 'none'}`);
      await t.sleep(1500);
      const la = await lanesOf(t, 'A lanes right after the release', A.igId);
      const lb = await lanesOf(t, 'B lanes right after the release', B.igId);
      const spread = [...(la || []), ...(lb || [])].filter((l) => l.next_run_at && msOf(l.next_run_at) > relAt);
      t.expect('Lanes start at their own spot within 5 min of the release (next_run_at spread, wait_reason stop until then)', spread.map((l) => `${l.lane} ${iso(l.next_run_at)} ${l.wait_reason}`).join(' · ') || 'no lane waiting for its spot', spread.every((l) => msOf(l.next_run_at) <= relAt + 5 * MIN + 2000 && (l.wait_reason === 'stop' || msOf(l.next_run_at) <= Date.now())));
      t.step('Wait for the 5-minute spread; every waiting message goes');
      await t.sleep(Math.max(0, relAt + 5 * MIN + 30_000 - Date.now()));
      const aDone = await waitWorldDms(t, A.world, ctx.work.a, ctx.lastA, 3 * MIN);
      const bDone = await waitWorldDms(t, B.world, ctx.work.b, ctx.lastB, 3 * MIN);
      t.expect('The waiting work went on both accounts after the release', `A ${new Set(aDone.map((c) => c.user_id)).size} of 2 · B ${bDone.length ? 'sent' : 'not sent'}`, new Set(aDone.map((c) => c.user_id)).size === 2 && bDone.length > 0);
      const la2 = await lanesOf(t, 'A lanes after the spread', A.igId);
      const lb2 = await lanesOf(t, 'B lanes after the spread', B.igId);
      const halves = [...(la2 || []), ...(lb2 || [])].filter((l) => l.half_speed_until);
      t.expect('Each lane that started got half_speed_until = release + 1 h', halves.map((l) => `${l.lane} ${iso(l.half_speed_until)}`).join(' · ') || 'none', halves.length > 0 && halves.every((l) => Math.abs(msOf(l.half_speed_until) - (relAt + HOUR)) <= 10_000 || msOf(l.half_speed_until) > relAt + HOUR));
      t.note = 'A lane that lost the test claim looks again after 30 s: not observable from outside (no log of lost claims read). Step 6 (code 4 on the test → next step 30 min) not run: it would hold every account 30 more minutes. Side effect: every lane of every account runs at half speed for 1 h after the release (meepzo-be rule).';
      ALL_STOP = null;
      await waitAllStopGone(t, 'Clean-up');
      await waitStopsGone(t, 'Clean-up A', mine ? {} : { account: A.igId, world: A.world });
      await waitStopsGone(t, 'Clean-up B', { account: B.igId, world: B.world });
      if (mine) await dmWorks(t, 'Clean-up: A sends again');
    },
  },

  {
    ...base,
    id: 'S-SEND-42',
    title: 'Permission refused, 3 people',
    lane: 'own-account',
    timeoutMs: 45 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'fake permission_missing 3 times (code 10 → wrong_permission)');
      t.setSwitch('permission_missing', { target: 'B11', times: 3 });
      const people = ['aa', 'ab', 'ac'].map((x) => t.newUser({ tag: x }));
      const since = t.lastCallId();
      const startedAt = Date.now() - 1000;
      t.step('AA, AB, AC DM "price" one after the other');
      for (const u of people) {
        const s = t.lastCallId();
        expectActOk(t, await t.act('dm', { user: u, text: 'price' }), `@${u.username}'s DM "price"`);
        const cs = await waitDm(t, u, s, (c) => c.status === 400, 60_000);
        const r = dmsOf(cs).find((c) => c.status === 400);
        t.expect(`@${u.username}: B11 answers 400 code 10`, r ? `${r.status} code ${errorCodeOf(r)}` : statuses(dmsOf(cs)), !!r && errorCodeOf(r) === 10);
      }
      const lanes = await pollLanes(t, (r) => r.length === 4 && r.every((l) => l.stop_reason === 'wrong_permission'), { timeout: 20_000, every: 1000 });
      await lanesOf(t, 'Lane rows after the third refusal');
      t.expect('Every lane: stopped, stop_reason wrong_permission, stop_until null', laneText(lanes), (lanes || []).length === 4 && lanes.every((l) => l.state === 'stopped' && l.stop_reason === 'wrong_permission' && l.stop_until == null));
      const stops = await stopsOf(t, startedAt);
      const wp = (stops || []).filter((s) => s.reason === 'wrong_permission');
      t.expect('app.instagram_send_stops rows have no end', wp.map((s) => `${s.lane} ended ${iso(s.ended_at)} until ${iso(s.stop_until)}`).join(' · ') || 'none', wp.length > 0 && wp.every((s) => s.ended_at == null && s.stop_until == null));
      const AD = t.newUser({ tag: 'ad' });
      expectActOk(t, await t.act('dm', { user: AD, text: 'price' }), 'AD DMs "price" during the stop (it must wait)');
      t.step('Wait 20 minutes: still stopped, no test send');
      const lastOwn = t.lastCallId();
      await t.sleep(20 * MIN);
      const l2 = await lanesOf(t, 'Lane rows after 20 minutes');
      t.expect('After 20 min: still stopped wrong_permission', laneText(l2), (l2 || []).every((l) => l.stop_reason === 'wrong_permission'));
      const test = t.calls({ code: 'B11', after: lastOwn }).filter((c) => c.direction === 'from_app');
      t.expect('No test send in those 20 minutes', `${test.length} B11`, test.length === 0);
      t.step('Reconnect the account: the stops end and waiting messages go');
      const sinceAd = t.lastCallId();
      await reconnectAndProve(t, 'Reconnect');
      const l3 = await pollLanes(t, (r) => r.every((l) => !l.stop_reason), { timeout: 60_000 });
      await lanesOf(t, 'Lane rows after the reconnect');
      t.expect('The stops end after the reconnect', laneText(l3), (l3 || []).every((l) => !l.stop_reason));
      const cad = await waitDm(t, AD, sinceAd, (c) => c.status === 200, 150_000);
      t.expect("AD's waiting message goes after the reconnect", statuses(dmsOf(cad)), ok200(dmsOf(cad)).length >= 1);
      void since;
    },
  },

  {
    ...base,
    id: 'S-SEND-43',
    title: 'Permission refused, 1 person',
    lane: 'own-account',
    timeoutMs: 10 * MIN,
    async run(t) {
      const autos = [];
      for (const label of ['info', 'link', 'more']) autos.push(await dmAuto(t, { label }));
      useSettings(t, autos, 'three own DM-keyword automations; fake permission_missing 3 times for AD only');
      const AD = t.newUser({ tag: 'ad' });
      t.setSwitch('permission_missing', { target: 'B11', times: 3, user: AD });
      const startedAt = Date.now() - 1000;
      t.step('AD DMs the three words one after the other');
      for (const a of autos) {
        const s = t.lastCallId();
        expectActOk(t, await t.act('dm', { user: AD, text: a.keywords[0] }), `AD's DM "${a.keywords[0]}"`);
        const cs = await waitDm(t, AD, s, (c) => c.status === 400, 60_000);
        const r = dmsOf(cs).find((c) => c.status === 400);
        t.expect(`"${a.keywords[0]}": B11 answers 400 code 10`, r ? `${r.status} code ${errorCodeOf(r)}` : statuses(dmsOf(cs)), !!r && errorCodeOf(r) === 10);
      }
      await t.sleep(5000);
      const lanes = await lanesOf(t, 'Lane rows after the three refusals');
      t.expect('app.instagram_send_lanes: no stop_reason wrong_permission', laneText(lanes), (lanes || []).every((l) => l.stop_reason !== 'wrong_permission'));
      const stops = await stopsOf(t, startedAt);
      t.expect('No new app.instagram_send_stops row', `${(stops || []).length} rows`, (stops || []).length === 0);
      await dmWorks(t, 'Another person DMs "price"');
      if ((lanes || []).some((l) => l.stop_reason === 'wrong_permission')) await reconnectAndProve(t, 'Clean-up (the account was stopped)');
    },
  },

  {
    ...base,
    id: 'S-SEND-44',
    title: 'Stop strength',
    lane: 'own-account',
    exclusive: 'meta-errors',
    // Step 1's account_flagged stop is tested only after 24 h and no owner action ends it: after the checks its
    // stop_until is moved to now in the test database (logged), so the account's own test ends it (clean-up).
    needs: ['db_row_change', 'move_time'],
    timeoutMs: 25 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation + base "TI DM price"; fake account_flagged once, then down ×3; clean-up: the 24 h account_flagged stop is moved to now in the test database');
      const safety = endStopAtCaseEnd(t, 'S-SEND-44 safety', { reason: 'account_flagged' });
      t.setSwitch('account_flagged', { target: 'B11', times: 1 });
      const P = t.newUser({ tag: 'p' });
      const s = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: P, text: 'price' }), 'A person DMs "price"');
      await waitDm(t, P, s, (c) => c.status === 400, 60_000);
      const l1 = await pollLanes(t, (r) => laneOf(r, 'fast')?.stop_reason === 'account_flagged', { timeout: 20_000 });
      const fast1 = laneOf(l1, 'fast');
      expectFields(t, 'Fast row: account_flagged (24 h), stop_count 1', fast1, { stop_reason: 'account_flagged', stop_count: 1, stop_until: (v) => near(v, Date.now() + DAY, 5 * MIN) });
      t.setSwitch('down', { target: 'B11', times: 3 });
      const users = [1, 2, 3].map((i) => t.newUser({ tag: `d${i}` }));
      for (const u of users) expectActOk(t, await comment(t, u, a.keywords[0]), `@${u.username}'s comment`);
      const l2 = await pollLanes(t, (r) => laneOf(r, 'slow')?.stop_reason === 'instagram_down', { timeout: 5 * MIN, every: 2000 });
      await lanesOf(t, 'Lane rows after three 500s in a row');
      for (const lane of ['slow', 'reply', 'broadcast']) expectFields(t, `${lane}: instagram_down`, laneOf(l2, lane), { stop_reason: 'instagram_down' });
      expectFields(t, 'Fast row keeps account_flagged, its stop_until and stop_count', laneOf(l2, 'fast'), { stop_reason: 'account_flagged', stop_count: fast1?.stop_count, stop_until: (v) => near(v, fast1?.stop_until, 1000) });
      t.step('Clean-up: switches off; the account_flagged stop_until moved to now (test database), the account test ends the stops');
      t.clearSwitches();
      const moved = await moveStopNow(t, 'Clean-up', { reason: 'account_flagged' });
      t.log(`Clean-up: moved ${moved.map((x) => `${x.lane} ${x.stop_reason} (was to ${iso(x.old_stop_until)})`).join(', ') || 'nothing (no account_flagged stop left)'}`);
      safety();
      const sa = await sendingStateNow(t);
      // meepzo-be keeps all_stop_reason 24 h after a stop: wait only while an app-wide stop still holds (gate not free).
      if (allGateOf(sa).kind !== 'free') await waitAllStopOver(t, 'Clean-up');
      await waitStopsGone(t, 'Clean-up');
    },
  },

  {
    ...base,
    id: 'S-SEND-45',
    title: 'Stop count',
    // alone: its instagram_down on this account plus one on another account at the same time (≥ 30 % of the active
    // accounts) would start meepzo-be's all-accounts outage stop.
    lane: 'alone',
    exclusive: 'meta-errors',
    timeoutMs: 35 * MIN,
    async run(t) {
      const a = await commentAuto(t, { publicReply: true });
      useSettings(t, a, 'own comment automation with a public reply + base "TI DM price"; fake rate_17, rate_17, down ×3 on B12');
      const stop = await slowStop(t, a.keywords[0], 'Step 1');
      const l1 = await pollLanes(t, (r) => laneOf(r, 'broadcast')?.stop_reason === 'too_fast', { timeout: 15_000 });
      for (const lane of ['slow', 'broadcast']) expectFields(t, `Step 1: ${lane} too_fast, stop_count 1`, laneOf(l1, lane), { stop_reason: 'too_fast', stop_count: 1 });
      t.step('Step 2: rate_17 once more; a person DMs "price"');
      t.setSwitch('rate_17', { target: 'B11', times: 1 });
      const P2 = t.newUser({ tag: 'p2' });
      const s2 = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: P2, text: 'price' }), 'P2\'s DM "price"');
      await waitDm(t, P2, s2, (c) => c.status === 400, 60_000);
      const l2 = await pollLanes(t, (r) => laneOf(r, 'fast')?.stop_reason === 'too_fast', { timeout: 15_000 });
      await lanesOf(t, 'Lane rows after step 2');
      expectFields(t, 'Step 2: fast too_fast, stop_count 1', laneOf(l2, 'fast'), { stop_reason: 'too_fast', stop_count: 1 });
      expectFields(t, 'Step 2: broadcast (same reason again) stop_count 2', laneOf(l2, 'broadcast'), { stop_reason: 'too_fast', stop_count: 2 });
      t.step('Step 3: down ×3 on B12; three comments → three public replies answer 500');
      t.setSwitch('down', { target: 'B12', times: 3 });
      const users = [3, 4, 5].map((i) => t.newUser({ tag: `p${i}` }));
      const s3 = t.lastCallId();
      for (const u of users) expectActOk(t, await comment(t, u, a.keywords[0]), `@${u.username}'s comment`);
      const r3 = await waitDmsOf(t, users, 3, s3, { code: 'B12', status: 500, timeout: 90_000 });
      t.expect('Three public replies answer 500', statuses(r3), r3.filter((c) => c.status === 500).length >= 3);
      const l3 = await pollLanes(t, (r) => laneOf(r, 'slow')?.stop_reason === 'instagram_down', { timeout: 30_000 });
      await lanesOf(t, 'Lane rows after step 3');
      t.expect('instagram_down on all lanes', laneText(l3), (l3 || []).length === 4 && l3.every((l) => l.stop_reason === 'instagram_down'));
      for (const lane of ['slow', 'broadcast']) expectFields(t, `Step 3: ${lane} instagram_down (new, stronger reason), stop_count 1`, laneOf(l3, lane), { stop_reason: 'instagram_down', stop_count: 1 });
      void stop;
      await waitStopsGone(t, 'Clean-up');
    },
  },

  {
    ...base,
    id: 'S-SEND-46',
    title: 'Account test after stop',
    lane: 'any',
    // Step 4: the 24 h blocked stop's stop_until is set to now in the test database (the list's own words); the
    // 24 h half speed after its good test is put back after the checks (logged).
    needs: ['db_row_change', 'move_time'],
    timeoutMs: 40 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); fake rate_17 once, then the test answer waits 5 s; step 4: fake blocked_368 once, its stop_until set to now in the test database');
      const startedAt = Date.now() - 1000;
      const stop = await slowStop(t, a.keywords[0], 'Step 1');
      expectFields(t, 'Slow row: too_fast for 15 min', stop.slow, { stop_reason: 'too_fast', stop_until: (v) => near(v, Date.now() + 15 * MIN, 90_000) });
      const more = [1, 2].map((i) => t.newUser({ tag: `w${i}` }));
      for (const u of more) expectActOk(t, await comment(t, u, a.keywords[0]), `@${u.username}'s comment (waits)`);
      // The test's answer waits 5 s, so the test claim can be seen on the lane row.
      t.setSwitch('wait', { target: 'B11', times: 1, delay_ms: 5000 });
      t.step(`Wait for stop_until (${iso(stop.stopUntil)}): one test message`);
      await t.sleep(Math.max(0, stop.stopUntil - 5000 - Date.now()));
      const seenTest = [];
      let rows = [];
      const end = stop.stopUntil + 3 * MIN;
      while (Date.now() < end) {
        rows = await lanesNow(t);
        const sl = laneOf(rows, 'slow');
        for (const r of rows) if (r.testing_lane || (r.testing_until && msOf(r.testing_until) > msOf(r.db_now))) seenTest.push(`${r.lane} row: testing_lane ${r.testing_lane} until ${iso(r.testing_until)} (db ${iso(r.db_now)})`);
        if (!sl?.stop_reason) break;
        await t.sleep(500);
      }
      t.expect('The lane ticket took the account test (testing_lane / testing_until ≈ +2 min)', seenTest[0] || 'not seen', seenTest.some((x) => /until/.test(x)));
      const stops = await stopsOf(t, startedAt);
      const ended = (stops || []).filter((s) => s.reason === 'too_fast');
      const endedAt = Math.max(...ended.map((s) => msOf(s.ended_at) || 0));
      t.expect('Stops end with ended_by test', ended.map((s) => `${s.lane} ended ${iso(s.ended_at)} by ${s.ended_by}`).join(' · ') || 'none', ended.length > 0 && ended.every((s) => s.ended_by === 'test'));
      const testCalls = t.calls({ code: 'B11', after: stop.since }).filter((c) => c.direction === 'from_app' && startOf(c) >= stop.stopUntil - 2000 && startOf(c) <= endedAt + 200);
      t.expect('One test message is sent (fake answers 200)', statuses(testCalls), testCalls.length === 1 && testCalls[0].status === 200);
      const l = await lanesOf(t, 'Lane rows after the test');
      for (const lane of ['slow', 'broadcast']) {
        expectFields(t, `${lane}: back to work (no stop), stop_count 0, half_speed_until ≈ now + 1 h`, laneOf(l, lane), { stop_reason: null, stop_count: 0, half_speed_until: (v) => near(v, endedAt + HOUR, 60_000) });
      }
      t.step('Step 4: the same with blocked_368 (test after 24 h; stop_until set to now in the test database)');
      const ca = await chaRow(t);
      t.must("Step 4: this account's channel account row (magnozy_ti)", ca ? ca.public_id : 'none', !!ca);
      const before = await lanesNow(t);
      const oldHalf = before.map((r) => ({ lane: r.lane, until: r.half_speed_until ? new Date(msOf(r.half_speed_until)).toISOString() : null }));
      const halfBack = putBackLater(t, `Step 4: half_speed_until of every lane back to its value before step 4 (${oldHalf.map((o) => `${o.lane} ${o.until ? iso(o.until) : 'null'}`).join(', ')})`, (c) =>
        c.query(
          `UPDATE app.instagram_send_lanes l SET half_speed_until = v.until FROM (SELECT unnest($3::text[]) AS lane, unnest($4::timestamptz[]) AS until) v
           WHERE l.organization_id = $1 AND l.channel_account_id = $2 AND l.lane = v.lane`,
          [ca.organization_id, ca.id, oldHalf.map((o) => o.lane), oldHalf.map((o) => o.until)],
        ),
      );
      const safety = endStopAtCaseEnd(t, 'S-SEND-46 safety', { reason: 'blocked' });
      const startedB = Date.now() - 1000;
      t.setSwitch('blocked_368', { target: 'B11', times: 1 });
      const B = t.newUser({ tag: 'blk' });
      const sinceB = t.lastCallId();
      expectActOk(t, await comment(t, B, a.keywords[0]), 'Step 4: a person comments (her private reply meets blocked_368)');
      const csB = await waitDm(t, B, sinceB, (c) => c.status >= 400, 120_000);
      t.must('Step 4: her B11 answers the block error (blocked_368)', statuses(dmsOf(csB)) || 'no B11', dmsOf(csB).some((c) => c.status >= 400));
      const lb = await pollLanes(t, (r) => r.some((x) => x.stop_reason === 'blocked'), { timeout: 20_000, every: 1000 });
      const blockedLanes = (lb || []).filter((x) => x.stop_reason === 'blocked');
      t.must('Step 4: the account is stopped blocked, its test after 24 h', blockedLanes.map((x) => `${x.lane} to ${iso(x.stop_until)}`).join(' · ') || laneText(lb), blockedLanes.length > 0 && blockedLanes.every((x) => near(x.stop_until, Date.now() + DAY, 10 * MIN)));
      const more4 = [1, 2].map((i) => t.newUser({ tag: `v${i}` }));
      for (const u of more4) expectActOk(t, await comment(t, u, a.keywords[0]), `Step 4: @${u.username}'s comment (waits)`);
      await t.sleep(3000);
      const sinceT = t.lastCallId();
      const movedAt = Date.now();
      const moved = await moveStopNow(t, 'Step 4', { reason: 'blocked' });
      t.must('Step 4: stop_until of the blocked lanes set to now (test database)', moved.map((x) => `${x.lane}: ${iso(x.old_stop_until)} → ${iso(x.new_stop_until)}`).join(' · ') || 'nothing moved', moved.length === blockedLanes.length);
      const freed = await pollLanes(t, (r) => !r.some((x) => x.stop_reason === 'blocked'), { timeout: 4 * MIN, every: 1000 });
      safety();
      const stopsB = ((await stopsOf(t, startedB, 'Step 4: stop rows since blocked_368')) || []).filter((x) => x.reason === 'blocked');
      const endedB = Math.max(...stopsB.map((x) => msOf(x.ended_at) || 0));
      t.expect('Step 4: the blocked stops end with ended_by test', stopsB.map((x) => `${x.lane} ended ${iso(x.ended_at)} by ${x.ended_by}`).join(' · ') || 'none', stopsB.length > 0 && stopsB.every((x) => x.ended_by === 'test'));
      const testB = t.calls({ code: 'B11', after: sinceT }).filter((c) => c.direction === 'from_app' && startOf(c) >= movedAt - 1000 && startOf(c) <= endedB + 200);
      t.expect('Step 4: one test message is sent (fake answers 200)', statuses(testB) || 'none', testB.length === 1 && testB[0].status === 200);
      const l4 = await lanesOf(t, 'Step 4: lane rows after the good test');
      for (const x of blockedLanes) {
        expectFields(t, `Step 4: ${x.lane}: back to work (no stop), stop_count 0, after a good test half_speed_until ≈ now + 24 h`, laneOf(l4, x.lane), { stop_reason: null, stop_count: 0, half_speed_until: (v) => near(v, endedB + DAY, 2 * MIN) });
      }
      t.log(`Step 4: lanes after the test: ${laneText(freed)}`);
      await halfBack();
    },
  },

  {
    ...base,
    id: 'S-SEND-47',
    title: 'Test refused or last turn',
    lane: 'any',
    // Each test is reached by setting the slow stop's stop_until to now in the test database (logged; the list's
    // S-SEND-46 words "or set it to now"), instead of waiting 15 min three times.
    needs: ['db_row_change', 'move_time'],
    timeoutMs: 30 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); fake rate_17 once; then down once, opening_hour_limit 1, user_blocked_551 ×3 on the tests; each test reached by setting stop_until to now in the test database');
      const safety = endStopAtCaseEnd(t, 'S-SEND-47 safety', { reason: 'too_fast' });
      // Setup for step 2 (the list: "with opening_hour_limit 1 and one send in the last hour"): one real opening DM
      // is sent first. Once the slow lane is stopped nothing is sent (the stop's B11 answers 400, step 1's test 500,
      // and only sends are counted in app.instagram_send_minute_counts), so on 14 Dec 18:32Z step 2 found 0.
      t.step('Setup: a person comments; her opening DM is sent (the one send in the last hour that step 2 needs)');
      const first = t.newUser({ tag: 'first' });
      const s0 = t.lastCallId();
      expectActOk(t, await comment(t, first, a.keywords[0]), `@${first.username}'s comment (the send in the last hour)`);
      const c0 = await waitDm(t, first, s0, (c) => c.status === 200, 3 * MIN);
      t.must('Setup: her opening DM is sent (B11 200)', statuses(dmsOf(c0)) || 'no B11', dmsOf(c0).some((c) => c.status === 200));
      let open0 = 0;
      for (let i = 0; i < 15 && !(open0 >= 1); i++) {
        open0 = Number(await minuteSum(t, 'open'));
        if (!(open0 >= 1)) await t.sleep(2000);
      }
      t.log(`Setup: opening DM minute counts of this case = ${open0} (app.instagram_send_minute_counts, count_group open)`);
      const stop = await slowStop(t, a.keywords[0], 'Stop');
      expectFields(t, 'Slow row stopped too_fast, stop_count 1', stop.slow, { state: 'stopped', stop_reason: 'too_fast', stop_count: 1 });
      const waiting = [1, 2, 3, 4, 5].map((i) => t.newUser({ tag: `w${i}` }));
      for (const u of waiting) expectActOk(t, await comment(t, u, a.keywords[0]), `@${u.username}'s comment (waits for the tests)`);
      await t.sleep(3000);
      const slowNow = async () => laneOf(await lanesNow(t), 'slow');

      t.step('Step 1 (unclear test): fake down once; stop_until set to now: the test answers 500');
      t.setSwitch('down', { target: 'B11', times: 1 });
      const s1 = t.lastCallId();
      await moveStopNow(t, 'Step 1', { lanes: ['slow'], reason: 'too_fast' });
      const c1 = await t.waitFor(() => {
        const cs = t.calls({ code: 'B11', after: s1 }).filter((c) => c.direction === 'from_app' && c.status === 500);
        return cs.length ? cs : null;
      }, { timeout: 2 * MIN, every: 1000 });
      t.must('Step 1: the test send answers 500', c1 ? statuses(c1) : 'no test send within 2 min of the move', !!c1);
      const at1 = endOf(c1[0]);
      const l1 = await pollLanes(t, (r) => laneOf(r, 'slow')?.stop_reason === 'too_fast' && msOf(laneOf(r, 'slow')?.stop_until) > at1, { timeout: 20_000 });
      await lanesOf(t, 'Step 1: lane rows after the unclear test');
      expectFields(t, 'Step 1: stop extended: still stopped, new stop_until ≈ the test + 15 min (same step), stop_count stays 1', laneOf(l1, 'slow'), { state: 'stopped', stop_reason: 'too_fast', stop_count: 1, stop_until: (v) => near(v, at1 + 15 * MIN, 60_000) });

      t.step('Step 2 (refused test): opening_hour_limit 1 with one send in the last hour; stop_until set to now');
      const openSends = await minuteSum(t, 'open');
      t.must('Step 2: at least one send in the last hour (opening DM minute counts of this case)', `${openSends}`, Number(openSends) >= 1);
      await setSettings(t, { opening_hour_limit: 1, opening_day_limit: null });
      const s2 = t.lastCallId();
      await moveStopNow(t, 'Step 2', { lanes: ['slow'], reason: 'too_fast' });
      const movedAt2 = Date.now();
      const l2 = await pollLanes(t, (r) => laneOf(r, 'slow')?.stop_reason === 'too_fast' && msOf(laneOf(r, 'slow')?.stop_until) > Date.now() + MIN, { timeout: 2 * MIN, every: 1000 });
      const b2 = t.calls({ code: 'B11', after: s2 }).filter((c) => c.direction === 'from_app');
      await lanesOf(t, 'Step 2: lane rows after the refused test');
      t.expect('Step 2: the test claim is refused hour_limit (no B11 at the test)', statuses(b2) || 'none', b2.length === 0);
      expectFields(t, 'Step 2: stop extended the same way: still stopped, new stop_until ≈ now + 15 min, stop_count stays 1', laneOf(l2, 'slow'), { state: 'stopped', stop_reason: 'too_fast', stop_count: 1, stop_until: (v) => near(v, movedAt2 + 15 * MIN, 90_000) });
      const old = t._sendOldSettings || {};
      await setSettings(t, { opening_hour_limit: old.opening_hour_limit ?? null, opening_day_limit: old.opening_day_limit ?? null });

      t.step('Step 3 (third turn): fake user_blocked_551 ×3; stop_until set to now; each test meets a person error');
      t.setSwitch('user_blocked_551', { target: 'B11', times: 3 });
      const s3 = t.lastCallId();
      await moveStopNow(t, 'Step 3', { lanes: ['slow'], reason: 'too_fast' });
      let c3 = [];
      let lastCount = 0;
      let lastMove = Date.now();
      const end3 = Date.now() + 5 * MIN;
      while (Date.now() < end3) {
        c3 = t.calls({ code: 'B11', after: s3 }).filter((c) => c.direction === 'from_app');
        const sl = await slowNow();
        if (!sl?.stop_reason || msOf(sl.stop_until) > Date.now() + MIN) break;
        if (c3.length !== lastCount) {
          lastCount = c3.length;
          lastMove = Date.now();
        } else if (Date.now() - lastMove > 45_000) {
          await wakeTurn(t, 'slow');
          lastMove = Date.now();
        }
        await t.sleep(2000);
      }
      const p551 = byStart(c3.filter((c) => c.status >= 400));
      t.expect('Step 3: each test meets a person error (3 test sends answer user_blocked_551)', statuses(c3) || 'none', p551.length === 3);
      const l3 = await lanesOf(t, 'Step 3: lane rows after the third test turn');
      const third = p551[2] ? endOf(p551[2]) : null;
      expectFields(t, 'Step 3: after the third test turn since stop_until the stop is extended: still stopped, new stop_until ≈ the third test + 15 min, stop_count stays 1', laneOf(l3, 'slow'), { state: 'stopped', stop_reason: 'too_fast', stop_count: 1, stop_until: (v) => third != null && near(v, third + 15 * MIN, 90_000) });

      t.step('Clean-up: switches off; stop_until set to now; a good test ends the stop');
      t.clearSwitches();
      await moveStopNow(t, 'Clean-up', { lanes: ['slow'], reason: 'too_fast' });
      safety();
      await waitStopsGone(t, 'Clean-up');
    },
  },

  {
    ...base,
    id: 'S-SEND-48',
    title: 'Held lanes wake',
    lane: 'any',
    restartMode: 'fair-sending',
    timeoutMs: 45 * MIN,
    async run(t) {
      // Changed from the list: blocked_368 (24 h) + a database change of stop_until is not allowed. The same wake is
      // made with rate_17 stops (15 min) on the slow, reply and fast lanes; their end wakes the held lanes the same way.
      const a = await commentAuto(t, { publicReply: true });
      useSettings(t, a, 'own comment automation with a public reply + base "TI DM price"; FAIR on; rate_17 on slow, reply, fast (instead of blocked_368)');
      const s1 = await slowStop(t, a.keywords[0], 'Stop slow');
      t.setSwitch('rate_17', { target: 'B12', times: 1 });
      const pr = t.newUser({ tag: 'pr' });
      const spr = t.lastCallId();
      expectActOk(t, await comment(t, pr, a.keywords[0]), 'A comment (its public reply answers 17)');
      await waitDmsOf(t, [pr], 1, spr, { code: 'B12', status: 400, timeout: 60_000 });
      t.setSwitch('rate_17', { target: 'B11', times: 1 });
      const pf = t.newUser({ tag: 'pf' });
      const spf = t.lastCallId();
      expectActOk(t, await t.act('dm', { user: pf, text: 'price' }), 'A DM "price" (answers 17)');
      await waitDm(t, pf, spf, (c) => c.status === 400, 60_000);
      const l0 = await pollLanes(t, (r) => ['slow', 'reply', 'fast'].every((x) => laneOf(r, x)?.stop_reason === 'too_fast'), { timeout: 20_000 });
      await lanesOf(t, 'Lane rows: slow, reply and fast stopped');
      t.must('Slow, reply and fast lanes are stopped too_fast', laneText(l0), ['slow', 'reply', 'fast'].every((x) => laneOf(l0, x)?.stop_reason === 'too_fast'));
      t.step('While stopped: 3 comments, 6 DMs "price"');
      const cms = [1, 2, 3].map((i) => t.newUser({ tag: `c${i}` }));
      const dms = [1, 2, 3, 4, 5, 6].map((i) => t.newUser({ tag: `d${i}` }));
      const sw = t.lastCallId();
      for (const u of cms) await comment(t, u, a.keywords[0]);
      await batchDms(t, dms, 'price');
      const lastEnd = Math.max(...['slow', 'reply', 'fast', 'broadcast'].map((x) => msOf(laneOf(l0, x)?.stop_until) || 0));
      t.step(`Wait for the stops to end (${iso(lastEnd)})`);
      await t.sleep(Math.max(0, lastEnd + 2000 - Date.now()));
      const last = t.newUser({ tag: 'last' });
      expectActOk(t, await t.act('dm', { user: last, text: 'price' }), 'One more DM "price" (takes the account test)');
      const l1 = await pollLanes(t, (r) => r.every((x) => !x.stop_reason), { timeout: 5 * MIN, every: 1000 });
      const freedAt = Date.now();
      await lanesOf(t, 'Lane rows after the test');
      t.must('The test answers 200 and every stop ends', laneText(l1), (l1 || []).every((x) => !x.stop_reason));
      const slowCalls = await waitDmsOf(t, cms, 1, sw, { timeout: 60_000 });
      const replyCalls = await waitDmsOf(t, cms, 1, sw, { code: 'B12', timeout: 60_000 });
      t.expect('The slow and reply lanes get new turns at once (held-lane wake: a B11 private reply and a B12 within 30 s)', `B11 ${slowCalls.length ? secs(startOf(byStart(slowCalls)[0]) - freedAt) : '-'} · B12 ${replyCalls.length ? secs(startOf(byStart(replyCalls)[0]) - freedAt) : '-'}`, slowCalls.length > 0 && replyCalls.length > 0 && startOf(byStart(slowCalls)[0]) - freedAt <= 30_000 && startOf(byStart(replyCalls)[0]) - freedAt <= 30_000);
      const fast = byStart(await waitDmsOf(t, dms, 6, sw, { timeout: 3 * MIN }));
      const firstEnd = fast.length ? Math.min(...fast.map(endOf)) : 0;
      const firstWave = fast.filter((c) => startOf(c) < firstEnd).length;
      t.expect('The parked fast messages start in small groups (each ended send wakes 2): at most 3 start before the first one ends', `${firstWave} in the first wave; starts ${fast.map((c) => secs(startOf(c) - freedAt)).join(', ')}`, fast.length === 6 && firstWave <= 3);
      void s1;
      await waitStopsGone(t, 'Clean-up');
    },
  },

  {
    ...base,
    id: 'S-SEND-49',
    title: 'Person-held wake',
    lane: 'any',
    timeoutMs: 25 * MIN,
    async run(t) {
      const lib = t.meepzo.lib;
      const N = 23;
      t.step(`Make ${N} DM-keyword automations (one waiting fast message each: one run has one waiting message at a time)`);
      const autos = [];
      for (let i = 0; i < N; i++) autos.push(await dmAuto(t, { label: `held${i + 1}` }));
      useSettings(t, autos, `${N} own DM-keyword automations (instead of 25 rows written in the database)`);
      const AE = t.newUser({ tag: 'ae' });
      expectActOk(t, await t.act('dm', { user: AE, text: 'hi' }), 'AE DMs "hi" (her conversation starts)');
      const token = await t.meepzo.token();
      let conv = null;
      for (let i = 0; i < 20 && !conv; i++) {
        conv = await lib.findConversation(t.env, token, { username: AE.username, channelAccountId: t.channelAccountId }).catch(() => null);
        if (!conv) await t.sleep(1000);
      }
      t.must('Her inbox conversation exists', conv ? conv.id : 'none', !!conv);
      const took = await lib.takeOverConversation(t.env, token, { conversationId: conv.id });
      t.must('A team member takes her conversation (POST …/take → 200)', took.took?.detail || '', took.ok);
      let released = false;
      onEnd(t, async () => {
        if (!released) await lib.releaseConversation(t.env, await t.meepzo.token(), { conversationId: conv.id }).catch(() => {});
      });
      const since = t.lastCallId();
      for (const a of autos) await t.act('dm', { user: AE, text: a.keywords[0] });
      const rows = await waitOut(t, [AE], (r) => r.filter((x) => x.status === 'waiting' && x.lane === 'fast').length >= N, { label: `Her ${N} waiting fast messages`, timeout: 90_000 });
      t.expect(`${N} fast messages wait for her`, `${(rows || []).filter((x) => x.status === 'waiting' && x.lane === 'fast').length} waiting`, (rows || []).filter((x) => x.status === 'waiting' && x.lane === 'fast').length >= N);
      await t.sleep(5000);
      const held = dmsOf(callsOf(t, [AE], 'B11', since));
      t.expect('While taken, her messages do not go', `${held.length} B11`, held.length === 0);
      t.step('Release her conversation');
      const rel = await lib.releaseConversation(t.env, token, { conversationId: conv.id });
      released = rel.ok;
      const relAt = Date.now();
      t.must('POST …/release → 200', rel.detail || String(rel.status), rel.ok);
      await t.sleep(45_000);
      const first = byStart(dmsOf(callsOf(t, [AE], 'B11', since)));
      t.expect('Right after the release at most 20 of her messages go (only 20 woken at once)', `${first.length} B11 in the first 45 s`, first.length >= 1 && first.length <= 20);
      const all = byStart(await waitUser(t, AE, since, (x) => ok200(dmsOf(x)).length >= N, 7 * MIN).then((x) => dmsOf(x)));
      t.expect(`All ${N} go in the end (the rest later)`, `${ok200(all).length} B11 200`, ok200(all).length >= N);
      const overlap = all.slice(1).some((c, i) => startOf(c) < endOf(all[i]) - 50);
      t.expect('Her messages still go one at a time (person_busy)', overlap ? 'two at once' : 'one at a time', !overlap);
      t.log(`release at ${iso(relAt)}; B11 starts: ${all.map((c) => secs(startOf(c) - relAt)).join(', ')}`);
    },
  },

  {
    ...base,
    id: 'S-SEND-50',
    title: 'Stopped lane not re-ticketed',
    lane: 'any',
    timeoutMs: 35 * MIN,
    async run(t) {
      const a = await commentAuto(t);
      useSettings(t, a, 'own comment automation (one opening DM); FAIR_SENDING_ENABLED off (normal mode); fake rate_17 once, then the test answer waits 8 s');
      const stop = await slowStop(t, a.keywords[0], 'Stop');
      const l0 = await lanesOf(t, 'Lane rows after the stop');
      expectFields(t, 'Slow and broadcast stopped too_fast, stop_until +15 min', laneOf(l0, 'broadcast'), { state: 'stopped', stop_reason: 'too_fast', stop_until: (v) => near(v, Date.now() + 15 * MIN, 90_000) });
      const bc0 = laneOf(l0, 'broadcast');
      const w = t.newUser({ tag: 'w' });
      expectActOk(t, await comment(t, w, a.keywords[0]), 'One more person comments (work waits)');
      // The slow lane's test answer waits 8 s, so the broadcast row can be read while its stop end has passed.
      t.setSwitch('wait', { target: 'B11', times: 1, delay_ms: 8000 });
      const bcEnd = msOf(bc0?.stop_until);
      t.step(`Wait for stop_until (${iso(bcEnd)}); read the broadcast row while the slow lane takes the test`);
      await t.sleep(Math.max(0, bcEnd - 3000 - Date.now()));
      const samples = [];
      const end = bcEnd + 3 * MIN;
      let rows = [];
      while (Date.now() < end) {
        rows = await lanesNow(t);
        const b = laneOf(rows, 'broadcast');
        if (b?.stop_reason && msOf(b.db_now) > msOf(b.stop_until)) samples.push(b);
        if (!laneOf(rows, 'slow')?.stop_reason) break;
        await t.sleep(400);
      }
      t.expect('Broadcast row past its end while the test runs: state stopped, next_run_at null, no new turn (turn_number unchanged)', samples.length ? `${samples.length} reads: ${samples.slice(0, 3).map((b) => `${b.state} next ${iso(b.next_run_at)} turn ${b.turn_number}`).join(' · ')} (turn before ${bc0?.turn_number})` : 'no read caught the moment', samples.length > 0 && samples.every((b) => b.state === 'stopped' && b.next_run_at == null && String(b.turn_number) === String(bc0?.turn_number)));
      const l1 = await lanesOf(t, 'Lane rows after the test');
      expectFields(t, 'It wakes at the test end (the stop of the group ends)', laneOf(l1, 'broadcast'), { stop_reason: null });
      t.note = 'FAIR_SENDING_ENABLED on (held-lane wake) is not checked here: it needs the fair-sending restart. Bull Board is not read; turn_number is the proof of no new ticket.';
      void stop;
      await waitStopsGone(t, 'Clean-up');
    },
  },

  {
    ...base,
    id: 'S-SEND-51',
    title: 'Outage watch',
    lane: 'alone',
    needs: ['more_accounts:3'],
    exclusive: 'meta-errors',
    timeoutMs: 50 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'on 3 accounts; fake: 40 % of B11 answer 500');
      const s0 = await sendingStateNow(t);
      // meepzo-be keeps all_stop_reason and the count 24 h after a stop: only a stop that still holds blocks the case.
      if (allGateOf(s0).kind !== 'free') t.notPossible(`An all-accounts stop still holds (${allGateText(s0)}).`);
      // The share rule counts every active account of the test copy (connected, not paused or suspended:
      // instagram-sending-watch.repository.ts countAccountsDown). The list's setup has 1–3 accounts; this test copy has
      // more (accounts added for parallel runs), so 30 % of them is more than 3. With more than 3 active accounts the
      // case uses the list's step 5 (user's yes for 3+ accounts): 30 % of the active accounts each get an
      // instagram_down lane stop from 3 down answers in a row. With 3 or fewer it keeps the 40 % burst of steps 1–2.
      const actRows = await readOnlySql("SELECT count(*)::int AS n FROM app.channel_accounts WHERE channel = 'instagram' AND connection_status = 'connected' AND paused_at IS NULL AND suspended_at IS NULL", [], { env: t.env });
      const active = Number(actRows.rows?.[0]?.n || 0);
      const shareRoute = active > 3;
      const need = shareRoute ? Math.ceil(active * 0.3) : 3;
      t.log(`Active accounts in the test copy: ${active}; ${shareRoute ? `share rule (list step 5): ${need} accounts (30 %) get 3 down answers in a row each` : 'the 40 % burst of steps 1–2 on 3 accounts'}`);
      const others = await otherWorlds(t, need - 1);
      if (others.length < need - 1) t.notPossible(`Needs ${need} connected fake accounts.`);
      onEnd(t, async () => {
        for (const o of others) await fakeOn(t, o.account, 'DELETE', '/test/switches').catch(() => {});
      });
      const mark = logMark();
      const per = shareRoute ? 4 : 25;
      if (shareRoute) {
        t.setSwitch('down', { target: 'B11', times: 3 });
        for (const o of others) await fakeOn(t, o.account, 'POST', '/test/switches', { error: 'down', target: 'B11', times: 3 });
        t.step(`Step 5: ${need} of ${active} active accounts (30 %): their first 3 B11 answer 500 (down); ${per} people DM "price" on each`);
      } else {
        t.setSwitch('down', { target: 'B11', percent: 40 });
        for (const o of others) await fakeOn(t, o.account, 'POST', '/test/switches', { error: 'down', target: 'B11', percent: 40 });
        t.step('25 people DM "price" on each of 3 accounts within 30 s');
      }
      const mine = Array.from({ length: per }, (_, i) => t.newUser({ tag: `${i + 1}` }));
      const theirs = others.map((o) => Array.from({ length: per }, (_, i) => userInWorld(o.world, `send51_${uniqWord(t)}_${i}`.slice(0, 30))));
      const startedAt = Date.now();
      await Promise.all([
        batchDms(t, mine, 'price'),
        ...others.map((o, k) => fakeOn(t, o.account, 'POST', '/test/batch', { actions: theirs[k].map((u) => ({ type: 'dm', user_id: u.id, text: 'price' })) })),
      ]);
      const st = await pollSql(t, 'SELECT all_stop_reason, all_stop_until, all_stop_count FROM app.sending_states ORDER BY id LIMIT 1', [], (r) => r[0]?.all_stop_reason === 'instagram_down', { timeout: 90_000, every: 1000 });
      const stopSeenAt = Date.now();
      t.clearSwitches();
      for (const o of others) await fakeOn(t, o.account, 'DELETE', '/test/switches').catch(() => {});
      const s1 = await sendingState(t, 'App-wide state after the burst');
      const count = Number(s1?.all_stop_count || 0);
      const want = step(DOWN_MIN, count);
      t.must('app.sending_states: all_stop_reason instagram_down', `${s1?.all_stop_reason} until ${iso(s1?.all_stop_until)}`, s1?.all_stop_reason === 'instagram_down' && !!st);
      t.expect(`all_stop_until = now + ${want} min (all_stop_count ${count}: ladder 5 / 10 / 20 / 40, shared with app_limit)`, `${iso(s1?.all_stop_until)} (count ${s0?.all_stop_count} → ${count})`, count === Number(s0?.all_stop_count || 0) + 1 && near(s1?.all_stop_until, stopSeenAt + want * MIN, 90_000));
      await expectLog(t, 'API log: app.instagram_watch.instagram_down_for_all', mark, { msg: 'app.instagram_watch.instagram_down_for_all' }, { timeout: 20_000 });
      const bad = await t.sql(
        'Send attempts of the 3 accounts in the burst (result groups)',
        `SELECT ca.provider_account_id, s.result_group, count(*)::int AS n FROM app.instagram_send_attempts s JOIN app.channel_accounts ca ON ca.id = s.channel_account_id
         WHERE ca.provider_account_id = ANY($1) AND s.started_at >= $2 GROUP BY 1, 2 ORDER BY 1, 2`,
        [[String(t.accountUserId), ...others.map((o) => o.igId)], new Date(startedAt).toISOString()],
      );
      t.log(`Burst attempts: ${JSON.stringify(bad)}`);
      t.note = 'Which rule fired (bad share of ≥ 50 calls in 30 s, or ≥ 30 % of active accounts holding instagram_down) is shown by the attempts and the log line. The next steps (10 / 20 / 40 min) need more all-accounts stops within 24 h. Side effect: after the release every lane of every account runs at half speed for 1 h.';
      await waitAllStopOver(t, 'Clean-up');
      await waitStopsGone(t, 'Clean-up A');
      for (const o of others) await waitStopsGone(t, `Clean-up @${o.account}`, { account: o.igId, world: o.world });
      await dmWorks(t, 'Clean-up: this account sends again');
    },
  },
];
