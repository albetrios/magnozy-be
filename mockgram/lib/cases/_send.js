// Helpers of group SEND (s-send.js): sending rules — lanes, window, pace, stops, usage. Read only on magnozy_ti
// (t.sql / pollSql); meepzo-be only through its normal API (t.meepzo.call). Not a case file (name starts with _).
import { readOnlySql } from '../case-report.js';
import { MIN, onEnd, pollSql, userInWorld } from './_flow.js';
import { dmsOf, statuses, waitUser } from './_helpers.js';

const APP = '/api/v1/app';
export const idOf = (u) => String(u && typeof u === 'object' ? u.id : u);
export const msOf = (v) => (v == null ? null : new Date(v).getTime());
export const iso = (v) => (v == null ? 'NULL' : new Date(v).toISOString());
export const secs = (msv) => `${(msv / 1000).toFixed(1)} s`;

/* ------------------------------------------------------------------ */
/* database reads (magnozy_ti, read only)                                */
/* ------------------------------------------------------------------ */

const OUT_SQL = `SELECT c.instagram_user_id AS user_id, o.public_id, o.message_type, o.message_number, o.lane, o.channel, o.status, o.reason,
  o.tries, o.not_before, o.trigger_occurred_at, o.sending_at, o.sent_at, o.instagram_message_id, o.automation_run_id, o.created_at, a.name AS automation
FROM app.instagram_outgoing_messages o JOIN app.contacts c ON c.id = o.contact_id JOIN app.channel_accounts ca ON ca.id = o.channel_account_id
LEFT JOIN app.automations a ON a.id = o.automation_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) ORDER BY o.id`;

/** The planned messages of these people on this account (lane, channel, status, reason, times), in the report. */
export const outRows = (t, users, label = 'Messages of these people (app.instagram_outgoing_messages)', account) =>
  t.sql(label, OUT_SQL, [String(account || t.accountUserId), users.map(idOf)]);

/** Polls the messages of these people until until(rows) (not in the report), then reads them once in the report. */
export async function waitOut(t, users, until, { label, timeout = 60_000, every = 1500, account } = {}) {
  const params = [String(account || t.accountUserId), users.map(idOf)];
  await pollSql(t, OUT_SQL, params, until, { timeout, every });
  return t.sql(label || 'Messages of these people (app.instagram_outgoing_messages)', OUT_SQL, params);
}

const LANES_SQL = `SELECT l.lane, l.state, l.next_run_at, l.box_start, l.last_sent_at, l.half_speed_until, l.wait_reason, l.turn_number, l.pick_count,
  l.stop_reason, l.stop_until, l.stop_count, l.stop_error_code, l.stop_error_subcode, l.testing_lane, l.testing_until, l.sending_count, l.updated_at, now() AS db_now
FROM app.instagram_send_lanes l JOIN app.channel_accounts ca ON ca.id = l.channel_account_id
WHERE ca.provider_account_id = $1 ORDER BY CASE l.lane WHEN 'slow' THEN 1 WHEN 'reply' THEN 2 WHEN 'fast' THEN 3 ELSE 4 END`;

/** The 4 lane rows of this account (or `account`), in the report. */
export const lanesOf = (t, label = 'Lane rows of the account (app.instagram_send_lanes)', account) => t.sql(label, LANES_SQL, [String(account || t.accountUserId)]);
/** The 4 lane rows, polled (not in the report). */
export const pollLanes = (t, until, opts = {}) => pollSql(t, LANES_SQL, [String(opts.account || t.accountUserId)], until, opts);
/** The lane rows now, not in the report. */
export async function lanesNow(t, account) {
  const r = await readOnlySql(LANES_SQL, [String(account || t.accountUserId)], { env: t.env });
  return r.rows || [];
}
export const laneOf = (rows, lane) => (rows || []).find((r) => r.lane === lane) || null;
export const laneText = (rows) =>
  (rows || [])
    .map((r) => `${r.lane}: ${r.state}${r.stop_reason ? ` ${r.stop_reason}×${r.stop_count} until ${iso(r.stop_until)}` : ''}${r.wait_reason ? ` wait ${r.wait_reason}` : ''}${r.next_run_at ? ` next ${iso(r.next_run_at)}` : ''}${r.half_speed_until && msOf(r.half_speed_until) > Date.now() ? ` half speed to ${iso(r.half_speed_until)}` : ''}`)
    .join(' · ') || 'no lane rows';

const STOPS_SQL = `SELECT s.lane, s.reason, s.error_code, s.error_subcode, s.started_at, s.stop_until, s.ended_at, s.ended_by,
  round(extract(epoch FROM (s.stop_until - s.started_at)) / 60.0, 2) AS minutes
FROM app.instagram_send_stops s JOIN app.channel_accounts ca ON ca.id = s.channel_account_id
WHERE ca.provider_account_id = $1 AND s.started_at >= $2 ORDER BY s.id`;
/** The lane stop rows of this account started since `sinceMs` (app.instagram_send_stops), in the report. */
export const stopsOf = (t, sinceMs, label = 'Stop rows since the case started (app.instagram_send_stops)', account) =>
  t.sql(label, STOPS_SQL, [String(account || t.accountUserId), new Date(sinceMs).toISOString()]);

const STATE_SQL = `SELECT all_stop_reason, all_stop_until, all_stop_count, all_release_started_at, testing_lane, testing_until,
  app_limit_channel_account_id, app_limit_seen_at, app_limit_organization_id, app_usage_percent, app_usage_read_at, now() AS db_now FROM app.sending_states ORDER BY id LIMIT 1`;
/** app.sending_states (the app-wide stop and usage), in the report. */
export async function sendingState(t, label = 'App-wide sending state (app.sending_states)') {
  const rows = await t.sql(label, STATE_SQL, []);
  return rows?.[0] || null;
}
export async function sendingStateNow(t) {
  const r = await readOnlySql(STATE_SQL, [], { env: t.env });
  return r.rows?.[0] || null;
}

/** The account's internal channel account id (number) and organization id. */
export async function accountIds(t, account) {
  const r = await readOnlySql('SELECT ca.id, ca.organization_id, ca.channel_connection_id FROM app.channel_accounts ca WHERE ca.provider_account_id = $1', [String(account || t.accountUserId)], { env: t.env });
  return r.rows?.[0] || null;
}

/** contact_activities of one person on this account. */
export const activityOf = (t, user, label = 'Her contact activity (app.contact_activities)') =>
  t.sql(
    label,
    `SELECT c.instagram_user_id AS user_id, ac.last_direct_message_received_at, ac.last_message_received_at, ac.last_opening_message_at, ac.last_message_sent_at, ac.ad_conversation_started_at, ac.last_comment_at
FROM app.contact_activities ac JOIN app.contacts c ON c.id = ac.contact_id JOIN app.channel_accounts ca ON ca.id = ac.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2`,
    [String(t.accountUserId), idOf(user)],
  );

/** The public id (con_…) of her contact on this account, or null. */
export async function contactIdOf(t, user) {
  const rows = await pollSql(
    t,
    `SELECT c.public_id FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND c.deleted_at IS NULL`,
    [String(t.accountUserId), idOf(user)],
    (r) => r.length > 0,
    { timeout: 20_000 },
  );
  return rows?.[0]?.public_id || null;
}

/** The send attempts of these people (app.instagram_send_attempts), in the report. */
export const attemptsOf = (t, users, label = 'Send attempts of these people (app.instagram_send_attempts)') =>
  t.sql(
    label,
    `SELECT c.instagram_user_id AS user_id, s.lane, s.count_group, s.result_group, s.http_status, s.error_code, s.error_subcode, s.started_at, s.duration_milliseconds, s.provider_message_id
FROM app.instagram_send_attempts s JOIN app.contacts c ON c.id = s.contact_id JOIN app.channel_accounts ca ON ca.id = s.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) ORDER BY s.id`,
    [String(t.accountUserId), users.map(idOf)],
  );

/** The account's Meta usage rows (app.channel_connection_usages of its connection). */
export const usageRows = (t, label = 'Meta usage rows of the account (app.channel_connection_usages)') =>
  t.sql(
    label,
    `SELECT u.asset_id, u.usage_type, u.usage_percent, u.wait_until, u.read_at, now() AS db_now FROM app.channel_connection_usages u
JOIN app.channel_accounts ca ON ca.channel_connection_id = u.channel_connection_id WHERE ca.provider_account_id = $1 ORDER BY u.read_at DESC`,
    [String(t.accountUserId)],
  );
export async function usageRowsNow(t) {
  const r = await readOnlySql(
    `SELECT u.asset_id, u.usage_type, u.usage_percent, u.wait_until, u.read_at FROM app.channel_connection_usages u
JOIN app.channel_accounts ca ON ca.channel_connection_id = u.channel_connection_id WHERE ca.provider_account_id = $1 ORDER BY u.read_at DESC`,
    [String(t.accountUserId)],
    { env: t.env },
  );
  return r.rows || [];
}

/* ------------------------------------------------------------------ */
/* meepzo-be API: pause, settings, sending status                       */
/* ------------------------------------------------------------------ */

const chaOf = async (t) => t.channelAccountId || (await t.meepzo.channelAccount())?.id;

/** Pauses the account (route 9). It is ALWAYS resumed when the case ends. */
export async function pauseAccount(t) {
  const cha = await chaOf(t);
  if (!t._sendPauseHook) {
    t._sendPauseHook = true;
    onEnd(t, () => t.meepzo.call('POST', `${APP}/social/channel-accounts/${cha}/resume`, { body: {} }));
  }
  const r = await t.meepzo.call('POST', `${APP}/social/channel-accounts/${cha}/pause`, { body: {} });
  t.must('The account is paused (POST …/pause → 200)', `${r.status} ${r.status === 200 ? '' : (r.text || '').slice(0, 200)}`, r.status === 200);
  return r;
}
/** Resumes the account (route 10). */
export async function resumeAccount(t) {
  const cha = await chaOf(t);
  const r = await t.meepzo.call('POST', `${APP}/social/channel-accounts/${cha}/resume`, { body: {} });
  t.must('The account is resumed (POST …/resume → 200)', `${r.status} ${r.status === 200 ? '' : (r.text || '').slice(0, 200)}`, r.status === 200);
  return r;
}

/** The account's Instagram settings (GET channel account → instagram.settings). */
export async function readSettings(t) {
  const cha = await chaOf(t);
  const r = await t.meepzo.call('GET', `${APP}/social/channel-accounts/${cha}`);
  return r.json?.data?.instagram?.settings || null;
}

/**
 * Changes account settings (PATCH …/settings). The first time a field changes in a case its old value is saved;
 * every changed field is put back when the case ends. Returns the answer.
 */
export async function setSettings(t, body, { must = true } = {}) {
  const cha = await chaOf(t);
  if (!t._sendOldSettings) {
    t._sendOldSettings = {};
    onEnd(t, async () => {
      const back = t._sendOldSettings;
      if (!Object.keys(back).length) return;
      const r = await t.meepzo.call('PATCH', `${APP}/social/instagram/accounts/${cha}/settings`, { body: back });
      t.log(`Clean-up: account settings put back ${JSON.stringify(back)} → ${r.status}`);
    });
  }
  const old = await readSettings(t);
  for (const k of Object.keys(body)) if (!(k in t._sendOldSettings)) t._sendOldSettings[k] = old ? (old[k] ?? null) : null;
  const r = await t.meepzo.call('PATCH', `${APP}/social/instagram/accounts/${cha}/settings`, { body });
  const ok = r.status === 200;
  if (must) t.must(`Account settings ${JSON.stringify(body)} saved (PATCH …/settings → 200)`, `${r.status} ${ok ? '' : (r.text || '').slice(0, 300)}`, ok);
  else t.log(`PATCH settings ${JSON.stringify(body)} → ${r.status}`);
  return r;
}

/** GET …/sending-status of this account (or `cha`). Returns data or null. */
export async function sendingStatus(t, cha) {
  const id = cha || (await chaOf(t));
  const r = await t.meepzo.call('GET', `${APP}/social/instagram/accounts/${id}/sending-status`);
  return r.status === 200 ? r.json?.data || null : null;
}

/* ------------------------------------------------------------------ */
/* fake calls                                                           */
/* ------------------------------------------------------------------ */

/** B11 / B12 calls of these people after `after` (call id), oldest first. */
export const callsOf = (t, users, code = 'B11', after = t.since) => {
  const ids = new Set(users.map(idOf));
  return t.calls({ code, after }).filter((c) => c.direction === 'from_app' && ids.has(String(c.user_id)));
};
/** Waits until `user` has a B11 that passes test (default: 200). Returns the calls of that user. */
export const waitDm = (t, user, after, test = (c) => c.status === 200, timeout = 120_000) =>
  waitUser(t, user, after, (cs) => dmsOf(cs).some(test), timeout);
export const dmText = (cs) => statuses(dmsOf(cs));
/** The fake's own row time of a call (ms). */
export const at = (c) => Number(c.created_at);

/** One fake route on ANOTHER world (account name). */
export async function fakeOn(t, account, method, path, body) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${t.env.FAKE_URL}${path}${sep}account=${encodeURIComponent(account)}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`fake ${method} ${path} on @${account}: ${j.error || r.status}`);
  return j;
}

/** Other connected worlds (not this lane's), with their meepzo-be channel account ids. */
export async function otherWorlds(t, n) {
  const lib = t.meepzo.lib;
  const token = await t.meepzo.token();
  const list = await lib.listChannelAccounts(t.env, token);
  const connected = new Map(list.filter((a) => a.connection_status === 'connected').map((a) => [String(a.instagram_user_id), a.id]));
  return t.worlds
    .allWorlds()
    .filter((w) => String(w.acct.user_id) !== String(t.accountUserId) && w.ctx.account()?.webhooks_on && w.ctx.account()?.long_token && connected.has(String(w.acct.user_id)))
    .slice(0, n)
    .map((w) => ({ world: w, account: w.acct.username, igId: String(w.acct.user_id), cha: connected.get(String(w.acct.user_id)) }));
}

/** B11 calls of one user in another world after call id `after`. */
export function worldDms(w, userId, after = 0) {
  return w.ctx.db
    .prepare("SELECT * FROM calls WHERE id > ? AND code = 'B11' AND direction = 'from_app' AND user_id = ? ORDER BY id")
    .all(after, String(userId));
}
export const worldLastCall = (w) => w.ctx.db.prepare('SELECT COALESCE(MAX(id), 0) AS id FROM calls').get().id;

/* ------------------------------------------------------------------ */
/* stops: wait them out and prove the account sends again              */
/* ------------------------------------------------------------------ */

/**
 * Clean-up after a case that stopped lanes of this account (or another world's): waits until every stop of the
 * account has passed its stop_until, lets the account's own test end it, and when no message was there to test
 * makes one (a DM "price" → fast lane, or a comment "guide" on the GUIDE post → slow lane, base automations).
 * Adds ONE check "Clean-up: …" (the lanes hold no stop). Stops with no end (wrong_permission, login_expired …)
 * are not waited for (returns false).
 */
export async function waitStopsGone(t, label = 'Clean-up', { timeout = 40 * MIN, account, world = null } = {}) {
  const acct = String(account || t.accountUserId);
  const end = Date.now() + timeout;
  let rows = await lanesNow(t, acct);
  const open = () => rows.filter((r) => r.stop_reason);
  if (!open().length) {
    t.log(`${label}: no lane stop on the account`);
    return t.expect(`${label}: no lane of the account holds a stop`, laneText(rows), true);
  }
  if (open().some((r) => r.stop_until == null)) {
    t.log(`${label}: a stop with no end is on (${laneText(rows)}) — it needs a reconnect`);
    return t.expect(`${label}: no lane of the account holds a stop`, laneText(rows), false);
  }
  const lastEnd = Math.max(...open().map((r) => msOf(r.stop_until)));
  t.step(`${label}: wait for the stop to pass its end (${iso(lastEnd)}) and the account test`);
  while (Date.now() < Math.min(end, lastEnd + 5000)) {
    await t.sleep(Math.min(15_000, Math.max(1000, lastEnd + 5000 - Date.now())));
    rows = await lanesNow(t, acct);
    if (!open().length) break;
  }
  // The account's own test (a waiting message) ends it; give it 90 s.
  const until1 = Math.min(end, Date.now() + 90_000);
  while (open().length && Date.now() < until1) {
    await t.sleep(3000);
    rows = await lanesNow(t, acct);
  }
  for (let round = 0; open().length && round < 3 && Date.now() < end; round++) {
    // No message was there for the test: make one on a stopped lane (fast → DM price; slow → comment guide).
    const lanes = open().map((r) => r.lane);
    const ctx = world ? world.ctx : t.ctx;
    const name = `send_clean_${Date.now().toString(36)}`.slice(0, 30);
    const u = world ? userInWorld(world, name) : t.newUser({ tag: 'clean' });
    const fast = lanes.includes('fast') || lanes.includes('broadcast') || lanes.includes('reply');
    const body = fast ? { type: 'dm', user_id: u.id, text: 'price' } : { type: 'comment', user_id: u.id, post_id: ctx.db.prepare("SELECT id FROM posts WHERE keyword = 'guide' ORDER BY created_at, id LIMIT 1").get()?.id, text: 'guide' };
    t.log(`${label}: stops still on after their end (${laneText(rows)}): @${u.username} sends ${body.type} "${body.text}" so the account test can run`);
    if (world) await fakeOn(t, world.acct.username, 'POST', '/test/act', body);
    else await t.act(body.type, { user: u, text: body.text, post_id: body.post_id });
    const until2 = Math.min(end, Date.now() + 3 * MIN);
    while (open().length && Date.now() < until2) {
      await t.sleep(3000);
      rows = await lanesNow(t, acct);
    }
  }
  rows = await t.sql(`${label}: lane rows after the stop`, LANES_SQL, [acct]);
  const left = (rows || []).filter((r) => r.stop_reason);
  const halfSpeed = (rows || []).filter((r) => r.half_speed_until && msOf(r.half_speed_until) > Date.now()).map((r) => `${r.lane} to ${iso(r.half_speed_until)}`);
  if (halfSpeed.length) t.log(`${label}: half speed after the test (meepzo-be's rule): ${halfSpeed.join(', ')}`);
  return t.expect(`${label}: no lane of the account holds a stop (stop waited out, account test passed)`, laneText(rows), left.length === 0);
}

/** Waits until the app-wide stop is over and released (all_stop_reason null and the 5-min release spread done). */
export async function waitAllStopGone(t, label = 'Clean-up', { timeout = 45 * MIN } = {}) {
  const end = Date.now() + timeout;
  let s = await sendingStateNow(t);
  while (s?.all_stop_reason && Date.now() < end) {
    await t.sleep(10_000);
    s = await sendingStateNow(t);
  }
  const rel = msOf(s?.all_release_started_at);
  if (rel && rel + 5 * MIN > Date.now()) {
    t.step(`${label}: wait for the 5-minute release spread to end (${iso(rel + 5 * MIN)})`);
    await t.sleep(rel + 5 * MIN + 5000 - Date.now());
  }
  s = await sendingState(t, `${label}: app-wide state after the stop`);
  return t.expect(`${label}: no app-wide stop left (all_stop_reason empty)`, `all_stop_reason=${s?.all_stop_reason ?? 'NULL'}, all_stop_until=${iso(s?.all_stop_until)}, count=${s?.all_stop_count}`, !s?.all_stop_reason);
}
