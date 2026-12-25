// Helpers for group META (S-META-01 … 60: Instagram / Graph API error answers). Not a case file (it starts with "_").
// Owned by the META case writer; _flow.js is someone else's (never edited here).
//
// What is here:
//   1. read-only SQL of one person / the account: messages, send attempts, lanes, stop history, connection, sending state
//   2. small actions: a DM / a comment from a new person, wait for the B11 calls, a good DM
//   3. checks: a time near another, the lanes' stops, no stop, still connected
//   4. putBack(t): puts the account back after a case (switches off, reconnect after a 190, access check after access_off,
//      wait for a short stop to end by meepzo-be's own test turn, or end a long stop with the "strongest stop" trick:
//      a 190 on the access check (login_expired, the strongest stop, replaces every weaker one on all 4 lanes) and a
//      reconnect (meepzo-be ends login_expired on every lane: instagram-send-lane.service.ts endLoginStops)).
//   5. the circuit breakers (GET /internal/ops/circuit-breakers with the test copy's METRICS_SCRAPE_TOKEN, read only)
//
// Rules (CASE-API.md): meepzo-be's normal routes only, database read-only (t.sql / readOnlySql), test copy only.
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { runAction } from '../actions.js';
import { readOnlySql } from '../case-report.js';
import { MEEPZO_DIR } from '../env.js';
import { dmsOf, statuses, waitUser } from './_helpers.js';
import { logFile } from './_flow.js';

export const MIN = 60_000;
export const APP = '/api/v1/app';
const acct = (t) => String(t.accountUserId);
export const uidOf = (u) => String(u && typeof u === 'object' ? u.id : u);
export const msOf = (v) => (v == null ? null : new Date(v).getTime());
const iso = (ms) => new Date(ms).toISOString();
const rawSleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const clock = (ms) => (ms == null ? 'null' : new Date(ms).toISOString().slice(11, 19));
export const LANES = ['slow', 'reply', 'fast', 'broadcast'];
export const RECONNECT_STOPS = ['login_expired', 'account_not_shared', 'wrong_permission'];

/* ================================================================== */
/* 1. read-only SQL                                                     */
/* ================================================================== */

export const MSG_SQL = `SELECT m.id, m.message_type, m.lane, m.channel, m.status, m.reason, m.tries, m.connection_failures, m.not_before,
  m.error_code, m.error_subcode, m.instagram_message_id, m.created_at, m.sending_at, m.sent_at, m.updated_at
FROM app.instagram_outgoing_messages m
JOIN app.contacts c ON c.id = m.contact_id
JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2
ORDER BY m.id`;

export const ATT_SQL = `SELECT a.id, a.instagram_message_id AS message_id, m.message_type, m.channel, a.lane, a.count_group, a.result_group,
  a.http_status, a.error_code, a.error_subcode, a.started_at, a.call_started_at, a.duration_milliseconds
FROM app.instagram_send_attempts a
JOIN app.contacts c ON c.id = a.contact_id
JOIN app.channel_accounts ca ON ca.id = a.channel_account_id
LEFT JOIN app.instagram_outgoing_messages m ON m.id = a.instagram_message_id AND m.organization_id = a.organization_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND a.started_at >= $3::timestamptz
ORDER BY a.started_at, a.id`;

export const LANES_SQL = `SELECT l.lane, l.state, l.wait_reason, l.stop_reason, l.stop_until, l.stop_count, l.stop_error_code, l.stop_error_subcode,
  l.half_speed_until, l.next_run_at, l.stop_cleared_at
FROM app.instagram_send_lanes l
JOIN app.channel_accounts ca ON ca.id = l.channel_account_id
WHERE ca.id = (SELECT c2.id FROM app.channel_accounts c2 WHERE c2.provider_account_id = $1 AND c2.connection_status <> 'revoked' ORDER BY c2.id DESC LIMIT 1)
ORDER BY array_position(ARRAY['slow','reply','fast','broadcast']::text[], l.lane::text)`;

export const STOPS_SQL = `SELECT s.id, s.lane, s.reason, s.error_code, s.error_subcode, s.started_at, s.stop_until, s.ended_at, s.ended_by,
  round(extract(epoch FROM (s.stop_until - s.started_at)) / 60.0, 1) AS minutes
FROM app.instagram_send_stops s
JOIN app.channel_accounts ca ON ca.id = s.channel_account_id
WHERE ca.provider_account_id = $1 AND s.started_at >= $2::timestamptz
ORDER BY s.started_at, s.id`;

export const CONN_SQL = `SELECT ca.id AS channel_account_internal_id, ca.public_id, ca.connection_status, cc.public_id AS connection_public_id,
  cc.status AS connection, cc.last_check_error, cc.status_changed_at, ia.message_access, ia.message_access_checked_at, ia.routing_owned_elsewhere_at
FROM app.channel_accounts ca
JOIN app.channel_connections cc ON cc.id = ca.channel_connection_id
LEFT JOIN app.instagram_accounts ia ON ia.channel_account_id = ca.id
WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked'
ORDER BY ca.id DESC LIMIT 1`;

export const STATE_SQL = `SELECT all_stop_reason, all_stop_until, all_stop_count, app_limit_channel_account_id, app_limit_seen_at,
  app_limit_organization_id, app_usage_percent, app_usage_read_at, testing_lane, testing_until
FROM app.sending_states`;

export const USAGE_SQL = `SELECT u.usage_type, u.asset_id, u.usage_percent, u.wait_until, u.read_at, u.updated_at
FROM app.channel_connection_usages u
JOIN app.channel_accounts ca ON ca.channel_connection_id = u.channel_connection_id
WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked'
ORDER BY u.read_at DESC NULLS LAST`;

export const COMMENT_LOG_SQL = `SELECT l.commenter_instagram_user_id AS user_id, l.automation_name, l.opening_dm_status, l.public_reply_status,
  l.public_reply_skip_reason, l.hide_status, l.hide_skip_reason, l.overall_status, l.failed_step, l.error_type, l.error_code,
  l.error_subcode, l.error_reason, l.error_message, l.updated_at
FROM app.automation_comment_logs l
JOIN app.automations a ON a.id = l.automation_id
JOIN app.channel_accounts ca ON ca.id = a.channel_account_id
WHERE ca.provider_account_id = $1 AND l.commenter_instagram_user_id = $2
ORDER BY l.id`;

export const RUNS_SQL = `SELECT c.instagram_user_id AS user_id, a.name AS automation, r.trigger_type, r.status, r.current_step, r.waiting_for,
  r.cancel_reason, r.error_message, r.started_at, r.ended_at
FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id JOIN app.automations a ON a.id = r.automation_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2
ORDER BY r.started_at, r.id`;

/** One read-only query, not kept in the report. Returns rows ([] on an error). */
export async function quiet(t, sql, params = []) {
  const r = await readOnlySql(sql, params, { env: t.env });
  return r.rows || [];
}

/** Polls (quietly) until until(rows) or the time is up, then reads once more through t.sql (kept, with label). */
async function pollKeep(t, label, sql, params, until, timeout, every = 1500) {
  if (until) {
    const end = Date.now() + timeout;
    for (;;) {
      const rows = await quiet(t, sql, params);
      if (until(rows) || Date.now() >= end || t.stopped) break;
      await rawSleep(every);
    }
  }
  return (await t.sql(label, sql, params)) || [];
}

const startIso = (t) => iso((t.startedAt || Date.now()) - 2 * MIN);

export const msgsOf = (t, u, { label = 'Her messages (app.instagram_outgoing_messages)', until, timeout = 30_000 } = {}) =>
  pollKeep(t, label, MSG_SQL, [acct(t), uidOf(u)], until, timeout);
export const attemptsOf = (t, u, { label = 'Her send attempts (app.instagram_send_attempts)', until, timeout = 30_000 } = {}) =>
  pollKeep(t, label, ATT_SQL, [acct(t), uidOf(u), startIso(t)], until, timeout);
export const lanesOf = (t, { label = 'The account\'s send lanes (app.instagram_send_lanes)', until, timeout = 30_000 } = {}) =>
  pollKeep(t, label, LANES_SQL, [acct(t)], until, timeout);
export const stopsSince = (t, sinceMs, { label = 'Stop history since then (app.instagram_send_stops)', until, timeout = 30_000 } = {}) =>
  pollKeep(t, label, STOPS_SQL, [acct(t), iso(sinceMs - 5000)], until, timeout);
export const commentLogOf = (t, u, { label = 'Her comment log (app.automation_comment_logs)', until, timeout = 30_000 } = {}) =>
  pollKeep(t, label, COMMENT_LOG_SQL, [acct(t), uidOf(u)], until, timeout);
export const runsOfUser = (t, u, { label = 'Her automation runs (app.automation_runs)', until, timeout = 30_000 } = {}) =>
  pollKeep(t, label, RUNS_SQL, [acct(t), uidOf(u)], until, timeout);
export async function connOf(t, { label = 'The account and its connection (channel_accounts, channel_connections, instagram_accounts)', until, timeout = 20_000 } = {}) {
  const rows = await pollKeep(t, label, CONN_SQL, [acct(t)], until ? (r) => r[0] && until(r[0]) : null, timeout);
  return rows[0] || null;
}
export async function stateOf(t, { label = 'The sending state (app.sending_states, one row for the app)', until, timeout = 20_000 } = {}) {
  const rows = await pollKeep(t, label, STATE_SQL, [], until ? (r) => r[0] && until(r[0]) : null, timeout);
  return rows[0] || null;
}
export const quietLanes = (t) => quiet(t, LANES_SQL, [acct(t)]);
export const quietConn = async (t) => (await quiet(t, CONN_SQL, [acct(t)]))[0] || null;

/* ---- short texts for a check's got ---- */
export const msgText = (m) => (m ? `#${m.id} ${m.message_type}/${m.channel || '-'}/${m.lane}: ${m.status}${m.reason ? ` (${m.reason})` : ''}, tries ${m.tries}${m.connection_failures ? `, connection_failures ${m.connection_failures}` : ''}${m.not_before ? `, not_before ${clock(msOf(m.not_before))}` : ''}` : 'no message');
export const attText = (a) => (a ? `${a.result_group} (http ${a.http_status ?? 'null'}, code ${a.error_code ?? 'null'}${a.error_subcode != null ? `/${a.error_subcode}` : ''}, ${a.lane}, count ${a.count_group}) at ${clock(msOf(a.started_at))}` : 'no attempt');
export const lanesText = (rows) => (rows || []).map((l) => `${l.lane}: ${l.stop_reason ? `${l.stop_reason} #${l.stop_count} until ${l.stop_until ? clock(msOf(l.stop_until)) : 'null'}` : 'no stop'}`).join(' · ') || 'no lanes';
export const stopsText = (rows) => (rows || []).map((s) => `${s.lane}:${s.reason}${s.error_code ? `(${s.error_code}${s.error_subcode ? `/${s.error_subcode}` : ''})` : ''} ${s.minutes ?? '∞'} min${s.ended_by ? ` ended_by ${s.ended_by}` : ' open'}`).join(', ') || 'no stop rows';
export const laneMap = (rows) => Object.fromEntries((rows || []).map((l) => [l.lane, l]));

/* ================================================================== */
/* 2. small actions                                                     */
/* ================================================================== */

/** B11 calls that are real sends (not typing / seen sender actions). */
export const realDms = (cs) => dmsOf(cs).filter((c) => !/"sender_action"/.test(c.request || ''));
/** Is this B11 a private reply (recipient.comment_id)? */
export const isPrivateReplyCall = (c) => /"comment_id"\s*:/.test(c.request || '');

/** The person DMs text. Returns { since, r }. */
export async function dmFrom(t, u, text = 'price') {
  const since = t.lastCallId();
  const r = await t.act('dm', { user: u, text });
  return { since, r };
}
/** The person comments text on a post (default the GUIDE post). Returns { since, r }. */
export async function commentFrom(t, u, { post, text = 'guide' } = {}) {
  const since = t.lastCallId();
  const p = post || t.guidePost();
  const r = await t.act('comment', { user: u, post_id: p.id, text });
  return { since, r };
}
/** Waits until she has at least n real B11 calls after `since`; returns them. */
export async function waitDms(t, u, since, n = 1, timeout = 90_000) {
  const cs = await waitUser(t, u, since, (x) => realDms(x).length >= n, timeout);
  return realDms(cs);
}
/** Calls of one code about her after since. */
export const callsOf = (t, u, since, code) => t.calls({ user: u, after: since }).filter((c) => c.direction === 'from_app' && (!code || c.code === code));

/** A new person DMs "price" and the price DM must come (B11 200). Returns pass. */
export async function goodDm(t, label = 'A good DM') {
  const u = t.newUser({ tag: 'ok' });
  const { since } = await dmFrom(t, u, 'price');
  const cs = await waitDms(t, u, since, 1, 120_000);
  return t.expect(`${label}: a new person DMs "price" and the DM goes (B11 200)`, statuses(cs), cs.some((c) => c.status === 200));
}

/**
 * Waits until the message (pick(rows)) has at least `attempts` attempts and is no longer `sending`; then reads both
 * once more into the report. Returns { msgs, atts, msg, att (her last attempt), errAtt (her first non-sent attempt) }.
 */
export async function settled(t, u, { pick = (rows) => rows[rows.length - 1], attempts = 1, timeout = 45_000, label = '' } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const ms = await quiet(t, MSG_SQL, [acct(t), uidOf(u)]);
    const as = await quiet(t, ATT_SQL, [acct(t), uidOf(u), startIso(t)]);
    const m = pick(ms);
    const n = m ? as.filter((a) => String(a.message_id) === String(m.id)).length : 0;
    if ((m && n >= attempts && m.status !== 'sending') || Date.now() >= end || t.stopped) break;
    await rawSleep(1000);
  }
  const msgs = await msgsOf(t, u, { label: `${label ? `${label}: ` : ''}her messages (app.instagram_outgoing_messages)` });
  const atts = await attemptsOf(t, u, { label: `${label ? `${label}: ` : ''}her send attempts (app.instagram_send_attempts)` });
  const msg = pick(msgs) || null;
  const mine = msg ? atts.filter((a) => String(a.message_id) === String(msg.id)) : [];
  return { msgs, atts, msg, att: mine[mine.length - 1] || null, errAtt: mine.find((a) => a.result_group !== 'sent') || null, mine };
}
/** Picks the message of one channel ('direct', 'private_reply', 'comment_reply', 'comment_hide'). */
export const byChannel = (ch) => (rows) => rows.filter((m) => m.channel === ch).pop();

/* ================================================================== */
/* 3. checks                                                            */
/* ================================================================== */

/** One check: got ≈ want ± tol (ms). Shows both as clock times and the gap in seconds. */
export function expectNear(t, label, gotMs, wantMs, tolMs) {
  const ok = gotMs != null && wantMs != null && Math.abs(gotMs - wantMs) <= tolMs;
  return t.expect(label, gotMs == null ? 'null' : `${clock(gotMs)} (${Math.round((gotMs - (wantMs ?? gotMs)) / 1000)} s from ${clock(wantMs)})`, ok);
}

/**
 * Checks the lanes: stopped = { lane: reason } (with optional untilMs ± tolMs for those lanes, or untilNull),
 * free = lanes with no stop. Returns the lanes.
 */
export function expectLanes(t, label, lanes, { stopped = {}, free = [], untilMs = null, tolMs = 90_000, untilNull = false, count = null } = {}) {
  const m = laneMap(lanes);
  const bad = [];
  for (const [ln, reason] of Object.entries(stopped)) {
    const l = m[ln];
    if (!l || l.stop_reason !== reason) bad.push(`${ln} not ${reason}`);
    else if (untilNull && l.stop_until != null) bad.push(`${ln} stop_until not null`);
    else if (untilMs != null && (l.stop_until == null || Math.abs(msOf(l.stop_until) - untilMs) > tolMs)) bad.push(`${ln} until ${l.stop_until ? clock(msOf(l.stop_until)) : 'null'} (want ≈ ${clock(untilMs)})`);
    else if (count != null && Number(l.stop_count) !== count) bad.push(`${ln} stop_count ${l.stop_count} (want ${count})`);
  }
  for (const ln of free) if (m[ln]?.stop_reason) bad.push(`${ln} stopped (${m[ln].stop_reason})`);
  return t.expect(label, `${lanesText(lanes)}${bad.length ? `  (differs: ${bad.join('; ')})` : ''}`, bad.length === 0);
}

/** "No lane of the account is stopped." */
export async function expectNoStop(t, label = 'No lane stop on the account') {
  const lanes = await lanesOf(t, { label: `${label} (lanes)` });
  return t.expect(label, lanesText(lanes), lanes.length === 4 && lanes.every((l) => !l.stop_reason));
}

/** "The account and its connection are still connected." */
export async function expectConnected(t, label = 'The connection stays connected') {
  const c = await connOf(t, { label: `${label} (rows)` });
  return t.expect(label, c ? `channel_connections.status ${c.connection}, channel_accounts.connection_status ${c.connection_status}${c.last_check_error ? `, last_check_error ${c.last_check_error}` : ''}` : 'no row', !!c && c.connection === 'connected' && c.connection_status === 'connected');
}

/** Her run(s): want(row) on the last one. */
export async function expectRun(t, u, label, want, { timeout = 30_000 } = {}) {
  const rows = await runsOfUser(t, u, { until: (r) => r.length && want(r[r.length - 1]), timeout });
  const last = rows[rows.length - 1];
  return t.expect(label, last ? `${last.automation}: ${last.status}${last.cancel_reason ? ` (${last.cancel_reason})` : ''}, step ${last.current_step ?? '-'}` : 'no run', !!last && want(last));
}

/** meepzo-be's sending status of the account (normal route, read only). */
export async function sendingStatus(t) {
  const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
  const r = await t.meepzo.call('GET', `${APP}/social/instagram/accounts/${cha}/sending-status`);
  return r.status === 200 ? t.meepzo.lib.dataOf(r) : null;
}

/* ================================================================== */
/* 4. the message-access check, reconnect, putBack                      */
/* ================================================================== */

/**
 * POST …/message-access-checks (route 154) with the demo token: no idempotency key (the route takes none), so a 503
 * is not tried again. Returns { status, json, text, retryAfter, reason }.
 */
export async function accessCheck(t) {
  const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
  const token = await t.meepzo.token();
  let res;
  try {
    res = await fetch(`${t.env.MEEPZO_API_URL}${APP}/social/instagram/accounts/${cha}/message-access-checks`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    return { status: 0, json: null, text: `no answer: ${e.cause?.code || e.message}`, retryAfter: null, reason: null };
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, retryAfter: res.headers.get('retry-after'), reason: json?.error?.reason || json?.error?.code || null, data: json?.data || null };
}
export const accessText = (r) => `${r.status}${r.reason ? ` ${r.reason}` : ''}${r.data ? ` ${JSON.stringify(r.data)}` : ''}${r.retryAfter != null ? ` · Retry-After ${r.retryAfter}` : ''}`;

/** Waits (raw) until the last stored message-access answer is older than 62 s (the route's 60-second rule). */
export async function waitAccessFree(t) {
  const c = await quietConn(t);
  const at = msOf(c?.message_access_checked_at);
  if (at && Date.now() - at < 62_000) {
    t.log(`waiting ${Math.round((62_000 - (Date.now() - at)) / 1000)} s: the last message-access answer (${clock(at)}) is under 60 s old`);
    await rawSleep(62_000 - (Date.now() - at));
  }
}

/** Connects this lane's account again (meepzo-be's normal connect), makes the base automations, waits for the webhooks. */
export async function reconnect(t, label = 'reconnect') {
  const lib = t.meepzo.lib;
  const token = await t.meepzo.token(true);
  const c = await lib.connectAccount(t.env, token, { igUserId: t.accountUserId, account: t.account });
  if (!c.ok) {
    t.log(`${label}: connect stopped at "${c.step}": ${lib.brief(c.res)}`);
    return { ok: false, text: `connect stopped at "${c.step}": ${lib.brief(c.res)}` };
  }
  const cha = c.channelAccountId || (await t.meepzo.channelAccount(true))?.id;
  let autos = [];
  try {
    autos = await lib.ensureAutomations(t.env, token, { guideMediaId: t.guidePost()?.id, channelAccountId: cha });
  } catch (e) {
    t.log(`${label}: ensureAutomations failed: ${e.message}`);
  }
  const until = Date.now() + 60_000;
  while (!t.ctx.account()?.webhooks_on && Date.now() < until) await rawSleep(500);
  const webhooks = !!t.ctx.account()?.webhooks_on;
  t.log(`${label}: connected again (${c.steps.join(' → ')}); automations ${autos.map((a) => `${a.name} ${a.status}`).join(', ') || 'none'}; webhooks ${webhooks ? 'on' : 'still off'}`);
  return { ok: webhooks && !autos.some((a) => a.status === 'failed'), text: `connected; automations ${autos.map((a) => `${a.name} ${a.status}/${a.live || ''}`).join(', ')}; webhooks ${webhooks ? 'on' : 'off'}`, autos };
}

/** Waits (raw, quiet) until pred(lanes) or the time is up. Returns the lanes. */
async function waitLanesRaw(t, pred, ms) {
  const end = Date.now() + ms;
  let lanes = await quietLanes(t);
  while (!pred(lanes) && Date.now() < end) {
    await rawSleep(3000);
    lanes = await quietLanes(t);
  }
  return lanes;
}

/** A fake action that works even after Stop / the time limit (runAction on the world, the user kept for the proof). */
async function actRaw(t, type, fields) {
  const { user, ...rest } = fields;
  return runAction(t.ctx, { type, ...rest, user_id: uidOf(user) });
}

/**
 * The "strongest stop" trick, to end a stop that would last hours (blocked / account_flagged 24 h, app_not_approved
 * 60 min): a 190 on the message-access probe (B16) breaks the connection → meepzo-be stops all 4 lanes
 * `login_expired` (the strongest stop group: instagram-sending.constants.ts INSTAGRAM_SEND_STOP_REASONS, it replaces
 * every weaker stop: instagram-send-lane.repository.ts startStop) → a reconnect ends login_expired on every lane
 * (instagram-send-lane.service.ts endLoginStops). Normal routes and a fake switch only. Returns { ok, text }.
 */
export async function forceClear(t, why) {
  t.log(`clean-up: ending the long stop with a 190 on the access probe + a reconnect (${why})`);
  const c0 = await quietConn(t);
  if (c0 && c0.connection === 'connected' && c0.connection_status === 'connected') {
    await waitAccessFree(t);
    t.setSwitch('token_dead', { target: 'B16', times: 1 });
    const r = await accessCheck(t);
    t.log(`clean-up: access check with a 190 on B16 → ${accessText(r)}`);
    t.clearSwitches();
    await waitLanesRaw(t, (ls) => ls.length === 4 && ls.every((l) => l.stop_reason === 'login_expired'), 15_000);
  }
  const rc = await reconnect(t, 'clean-up reconnect');
  const lanes = await waitLanesRaw(t, (ls) => ls.every((l) => !l.stop_reason), 30_000);
  return { ok: rc.ok && lanes.every((l) => !l.stop_reason), text: `${rc.text}; lanes ${lanesText(lanes)}` };
}

/** Sends a message on a stopped lane so meepzo-be's test turn has something to send (raw actions). */
async function feedStoppedLanes(t, lanes, fed) {
  const stopped = new Set(lanes.filter((l) => l.stop_reason).map((l) => l.lane));
  if ((stopped.has('fast') || (stopped.has('broadcast') && !stopped.has('slow'))) && !fed.has('fast')) {
    fed.add('fast');
    const u = t.newUser({ tag: 'pb' });
    t.log(`clean-up: @${u.username} DMs "price" (a fast-lane message for the stop's test turn)`);
    await actRaw(t, 'dm', { user: u, text: 'price' }).catch((e) => t.log(`clean-up DM failed: ${e.message}`));
  }
  if ((stopped.has('slow') || stopped.has('reply')) && !fed.has('slow')) {
    fed.add('slow');
    const u = t.newUser({ tag: 'pb' });
    t.log(`clean-up: @${u.username} comments "guide" (a slow / reply lane message for the stop's test turn)`);
    await actRaw(t, 'comment', { user: u, post_id: t.guidePost().id, text: 'guide' }).catch((e) => t.log(`clean-up comment failed: ${e.message}`));
  }
}

/** Ms left before the case's time limit (less a margin), or a big number when the runner gave none. */
export const msLeft = (t, marginMs = 15_000) => (t.caseEndsAt ? t.caseEndsAt - marginMs - Date.now() : 6 * 3_600_000);
const FORCE_MS = 150_000; // the longest forceClear takes (60 s access rule + check + reconnect)

/**
 * Puts the account back after a case. opts:
 *   waitMaxMs   wait at most this long for short stops to end by meepzo-be's own test turn (default 20 min);
 *               a stop that lasts longer is ended with forceClear
 *   usage       true: the case changed the fake's usage headers (set back to off)
 * It never goes past the case's time limit (the runner does not wait for run(t) after it): what does not fit is
 * left and said in the check. After Stop it only turns the switches off. Adds one check "Clean-up (not part of the
 * list's Expect): …". Never throws.
 */
export async function putBack(t, { waitMaxMs = 20 * MIN, usage = false } = {}) {
  const notes = [];
  const label = 'Clean-up (not part of the list\'s Expect): the account is connected and no lane is stopped';
  try {
    t.clearSwitches();
    if (usage) await t.fakeApi('POST', '/test/usage', { mode: 'off', regain_min: 0 }).catch(() => {});
    if (t.stopped) {
      t.log('clean-up: Stop was pressed or the time limit passed: only the switches were turned off');
      return false;
    }
    let conn = await quietConn(t);
    let lanes = await quietLanes(t);
    const broken = !conn || conn.connection !== 'connected' || conn.connection_status !== 'connected';
    if ((broken || lanes.some((l) => RECONNECT_STOPS.includes(l.stop_reason))) && msLeft(t) > 100_000) {
      const rc = await reconnect(t, 'clean-up reconnect');
      notes.push(`reconnected (${rc.ok ? 'ok' : rc.text})`);
      lanes = await waitLanesRaw(t, (ls) => !ls.some((l) => RECONNECT_STOPS.includes(l.stop_reason)), 30_000);
      conn = await quietConn(t);
    }
    if (lanes.some((l) => l.stop_reason === 'access_off') && msLeft(t) > 100_000) {
      await waitAccessFree(t);
      const r = await accessCheck(t);
      notes.push(`access check → ${accessText(r)}`);
      lanes = await waitLanesRaw(t, (ls) => !ls.some((l) => l.stop_reason === 'access_off'), 20_000);
    }
    if (lanes.some((l) => l.stop_reason)) {
      const until = Math.max(...lanes.filter((l) => l.stop_reason).map((l) => msOf(l.stop_until) ?? Infinity));
      const end = Math.max(until, Date.now()) + 6 * MIN;
      if (until - Date.now() <= waitMaxMs && end - Date.now() < msLeft(t) - FORCE_MS) {
        notes.push(`waited for the stop (${lanesText(lanes)}) to end by meepzo-be's test turn`);
        const fed = new Set();
        while (lanes.some((l) => l.stop_reason) && Date.now() < end && msLeft(t) > FORCE_MS) {
          const due = lanes.filter((l) => l.stop_reason).every((l) => msOf(l.stop_until) != null && msOf(l.stop_until) < Date.now() - 60_000);
          if (due) await feedStoppedLanes(t, lanes, fed);
          await rawSleep(5000);
          lanes = await quietLanes(t);
        }
      }
      if (lanes.some((l) => l.stop_reason)) {
        if (msLeft(t) > FORCE_MS) {
          const f = await forceClear(t, lanesText(lanes));
          notes.push(`force-cleared: ${f.text}`);
          lanes = await quietLanes(t);
        } else notes.push('no time left in the case to end the stop');
      }
    }
    let usageOk = true;
    if (usage) {
      if (msLeft(t) > 75_000) {
        const r = await restoreUsage(t);
        usageOk = r.ok;
        notes.push(`usage: ${r.text}`);
      } else {
        usageOk = false;
        notes.push('usage: no time left to put the stored usage reading back');
      }
    }
    conn = await quietConn(t);
    const ok = usageOk && !!conn && conn.connection === 'connected' && conn.connection_status === 'connected' && lanes.length === 4 && lanes.every((l) => !l.stop_reason);
    const got = `${conn ? `connection ${conn.connection}, account ${conn.connection_status}` : 'no account row'}; ${lanesText(lanes)}${notes.length ? ` · ${notes.join(' · ')}` : ''}`;
    t.log(`clean-up: ${got}`);
    t.expect(label, got, ok);
    if (!ok) t.note = [t.note, `CLEAN-UP NOT DONE: ${got}`].filter(Boolean).join(' ');
    return ok;
  } catch (e) {
    t.log(`clean-up failed: ${e.message}`);
    t.expect(label, `error: ${e.message}`, false);
    return false;
  }
}

/**
 * Puts the account's stored Meta usage reading back low (the brief's rule "usage readings must never leak", the steps
 * of tools/clear-usage.mjs): meepzo-be keeps the last reading until a Graph answer WITH a usage header replaces it,
 * and the fake's mode 'off' sends no per-account header. When a stored reading is >= 50 %: fake usage fixed 1 %
 * (regain 0), one Graph call (a new user DMs "price"), wait until every stored reading is < 50 %, then usage off.
 * (A wait_until in the future is not waited for here: a case in this file only sets 50 %, which starts no wait.)
 */
export async function restoreUsage(t, { maxMs = 60_000 } = {}) {
  const high = async () => (await quiet(t, USAGE_SQL, [acct(t)])).filter((u) => Number(u.usage_percent) >= 50);
  let rows = await high();
  if (!rows.length) {
    await t.fakeApi('POST', '/test/usage', { mode: 'off', regain_min: 0 }).catch(() => {});
    return { ok: true, text: 'every stored reading is under 50 %' };
  }
  try {
    await t.fakeApi('POST', '/test/usage', { mode: 'fixed', percent: 1, regain_min: 0 });
    const u = t.newUser({ tag: 'pu' });
    t.log(`clean-up: @${u.username} DMs "price" with usage 1 % (the stored reading: ${rows.map((x) => `${x.usage_type} ${x.usage_percent} %`).join(', ')})`);
    await actRaw(t, 'dm', { user: u, text: 'price' });
    const end = Date.now() + maxMs;
    while ((rows = await high()).length && Date.now() < end) await rawSleep(3000);
  } catch (e) {
    t.log(`clean-up: usage put-back failed: ${e.message}`);
  } finally {
    await t.fakeApi('POST', '/test/usage', { mode: 'off', regain_min: 0 }).catch(() => {});
  }
  return rows.length ? { ok: false, text: `still high: ${rows.map((x) => `${x.usage_type} ${x.usage_percent} %`).join(', ')}` } : { ok: true, text: 'the stored reading is back under 50 %' };
}

/**
 * The run(t) of a case: startClean, the test body, then putBack (always). after(t) runs only when the body ended
 * normally (after the clean-up), e.g. notPossibleIfPassed.
 */
export function withPutBack(body, opts = {}, after = null) {
  return async (t) => {
    let ok = false;
    await startClean(t, opts);
    try {
      await body(t);
      ok = true;
    } finally {
      await putBack(t, opts);
    }
    if (ok && after) await after(t);
  };
}

/**
 * Before the case: the account must be connected with no lane stop (the runner already waited up to 30 min). A stop
 * that ends within 4 min is waited for; else not_possible (a left-over of an earlier case, said in the reason).
 */
export async function startClean(t, { allowStop = false } = {}) {
  if (allowStop) return;
  let lanes = await quietLanes(t);
  let conn = await quietConn(t);
  const bad = () => !conn || conn.connection !== 'connected' || conn.connection_status !== 'connected' || lanes.length !== 4 || lanes.some((l) => l.stop_reason);
  if (!bad()) return;
  const until = Math.max(0, ...lanes.filter((l) => l.stop_reason).map((l) => msOf(l.stop_until) ?? Infinity));
  if (conn?.connection === 'connected' && until - Date.now() < 4 * MIN) {
    t.log(`before the case: waiting for a left-over stop to end (${lanesText(lanes)})`);
    lanes = await waitLanesRaw(t, (ls) => ls.every((l) => !l.stop_reason), until - Date.now() + 3 * MIN);
    conn = await quietConn(t);
  }
  if (bad()) t.notPossible(`The account was not ready when the case started (an earlier case left it so): ${conn ? `connection ${conn.connection}, account ${conn.connection_status}` : 'no account row'}; ${lanesText(lanes)}.`);
  await waitUsageFree(t);
}

/**
 * A Meta usage wait left on the account by an earlier case (a high x-app-usage / x-business-use-case-usage reading:
 * meepzo-be holds every send of the account until wait_until — seen 14 Dec after S-INTAKE-13). Waited for when it
 * ends soon (at most 10 min and half the time left), else not_possible with the reason.
 */
async function waitUsageFree(t) {
  const busy = async () => (await quiet(t, USAGE_SQL, [acct(t)])).filter((u) => msOf(u.wait_until) > Date.now());
  let rows = await busy();
  if (!rows.length) return;
  const until = Math.max(...rows.map((u) => msOf(u.wait_until)));
  const what = rows.map((u) => `${u.usage_type} ${u.usage_percent} % until ${clock(msOf(u.wait_until))}`).join(', ');
  if (until - Date.now() > Math.min(10 * MIN, msLeft(t) / 2)) {
    t.notPossible(`The account has a Meta usage wait left by an earlier case (${what}): meepzo-be sends nothing on it until then.`);
  }
  t.log(`before the case: waiting for a Meta usage wait left by an earlier case to end (${what})`);
  await rawSleep(until - Date.now() + 5_000);
  rows = await busy();
  if (rows.length) t.notPossible(`The account still has a Meta usage wait after waiting (${rows.map((u) => `${u.usage_type} until ${clock(msOf(u.wait_until))}`).join(', ')}).`);
}

/**
 * Polls fn() (quiet) until it gives a truthy value, the time is up, or the case is near its time limit (reserveMs
 * kept for the clean-up). Returns the last value. Uses t.sleep (throws Stopped after Stop / the time limit).
 */
export async function pollUntil(t, fn, { timeout = 60_000, every = 2000, reserveMs = 0 } = {}) {
  const end = Math.min(Date.now() + timeout, t.caseEndsAt ? t.caseEndsAt - reserveMs - 20_000 : Infinity);
  for (;;) {
    const v = await fn();
    if (v || Date.now() >= end) return v;
    await t.sleep(Math.min(every, Math.max(0, end - Date.now())));
  }
}

/* ================================================================== */
/* 5. circuit breakers and the test copy's log                          */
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

/** The test copy's circuit breakers: { meta: 'CLOSED', meta_send: …, … } or null (read only). */
export async function circuits(t) {
  try {
    const r = await fetch(`${t.env.MEEPZO_API_URL}/internal/ops/circuit-breakers`, { headers: { Authorization: `Bearer ${metricsToken()}` }, signal: AbortSignal.timeout(10_000) });
    if (r.status !== 200) return null;
    const j = await r.json();
    return Object.fromEntries((j.circuits || []).map((c) => [c.name, c.state]));
  } catch {
    return null;
  }
}
export const circuitText = (c) => (c ? `meta ${c.meta}, meta_send ${c.meta_send}, meta_token ${c.meta_token}` : 'not readable');

/** Where the test copy's log is now (raw bytes). */
export function rawLogMark() {
  const file = logFile();
  return file && existsSync(file) ? { file, offset: statSync(file).size } : { file: null, offset: 0 };
}
/** The raw text of the log after a mark (at most 64 MB). */
export function rawLogSince(mark) {
  if (!mark?.file || !existsSync(mark.file)) return null;
  const size = statSync(mark.file).size;
  if (size <= mark.offset) return '';
  const len = Math.min(size - mark.offset, 64 * 1024 * 1024);
  const fd = openSync(mark.file, 'r');
  try {
    const buf = Buffer.alloc(len);
    readSync(fd, buf, 0, len, mark.offset);
    return buf.toString('utf8');
  } finally {
    closeSync(fd);
  }
}
