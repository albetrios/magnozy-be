// Shared helpers of the OFF, RUN and FILE groups (s-off.js, s-run.js, s-file.js). Not a case file (starts with "_").
// Owner: the OFF/RUN/FILE agent (14 Dec 2026). Uses _flow.js (never edits it).
//
// Every helper adds its checks with t.expect and puts back what it changes with t.onEnd (cleanup always runs):
//   account pause → resume, account automation switch off → on, contact pause → off, error switches / usage on other
//   worlds → off. Order of t.onEnd: first registered runs first (makeAutomation's delete is registered when the
//   automation is made, so a held message is cancelled before the account is resumed).
import { readOnlySql } from '../case-report.js';
import { MIN, logMark, makeAutomation, onEnd, pollSql, readLog, logText, automationBody, stopAutomation, uniqWord } from './_flow.js';
import { dmsOf, statuses, waitUser } from './_helpers.js';

export const APP = '/api/v1/app';
export const SEC = 1000;

/* ---------------- small things ---------------- */

/** This lane's channel account public id (cha_…). */
export async function chaOf(t) {
  return t.channelAccountId || (await t.meepzo.channelAccount())?.id;
}
const idOf = (u) => String(u && typeof u === 'object' ? u.id : u);
/** The app's real sends in calls: B12, or B11 that is not a sender_action (mark_seen / typing). */
export const sendsOf = (cs) => cs.filter((c) => c.direction === 'from_app' && (c.code === 'B12' || (c.code === 'B11' && !/"sender_action"/.test(c.request || ''))));
export const sendText = (cs) => sendsOf(cs).map((c) => `#${c.id} ${c.code} ${c.status}`).join(', ') || 'none';
/** Real sends about these users after a call id. */
export const sendsTo = (t, users, after = t.since) => sendsOf(users.flatMap((u) => t.calls({ user: u, after })));
export const fmt = (rows, cols) => (rows || []).map((r) => cols.map((c) => `${c}=${r[c] == null ? 'NULL' : typeof r[c] === 'object' ? JSON.stringify(r[c]) : r[c]}`).join(' ')).join(' | ') || 'none';
/** Waits until the time (ms), in steps (Stop ends it). */
export async function sleepUntil(t, at) {
  while (Date.now() < at) await t.sleep(Math.min(15 * SEC, Math.max(0, at - Date.now())));
}

/**
 * Retries a meepzo-be state change on 409: automation_recently_changed (the 10 s lock) or "The resource is busy right
 * now" (a row lock while many lanes go live at once; seen 14 Dec on S-OFF-02/03/06/10). Up to 8 tries.
 */
async function withLock(t, fn) {
  let r;
  for (let i = 0; i < 8; i++) {
    r = await fn();
    if (r.status !== 409 || !/recently_changed|cooldown|busy|retry/i.test(r.text || '')) return r;
    const s = Number(r.json?.error?.retry_after_seconds ?? r.json?.error?.details?.retry_after_seconds ?? r.headers?.get?.('retry-after')) || (/busy/i.test(r.text || '') ? 2 + i * 2 : 10);
    t.log(`meepzo-be answered 409 (${/busy/i.test(r.text || '') ? 'busy' : 'changed under 10 s ago'}), trying again in ${s + 1} s`);
    await t.sleep((s + 1) * SEC);
  }
  return r;
}
export const goLiveR = (t, id) => withLock(t, () => t.meepzo.call('POST', `${APP}/automations/${id}/go-live`, { idempotent: true }));
export const pauseR = (t, id, mode = 'keep') => withLock(t, () => t.meepzo.call('POST', `${APP}/automations/${id}/pause`, { body: { mode }, idempotent: true }));
export const deleteR = (t, id, body) => t.meepzo.call('DELETE', `${APP}/automations/${id}`, body ? { body } : {});
export const restoreR = (t, id) => t.meepzo.call('POST', `${APP}/automations/${id}/restore`, { idempotent: true });
export const patchR = (t, id, body) => withLock(t, () => t.meepzo.call('PATCH', `${APP}/automations/${id}`, { body, idempotent: true }));
export const getAuto = async (t, id) => {
  const r = await t.meepzo.call('GET', `${APP}/automations/${id}`);
  return r.status === 200 ? r.json?.data : null;
};

/* ---------------- account pause, account switch ---------------- */

/** Pauses this lane's account (POST …/pause) and resumes it when the case ends. */
export async function pauseAccount(t, label = 'Pause the account') {
  const cha = await chaOf(t);
  const r = await t.meepzo.call('POST', `${APP}/social/channel-accounts/${cha}/pause`, { body: {} });
  if (!t._ofrResume) {
    t._ofrResume = true;
    onEnd(t, () => t.meepzo.call('POST', `${APP}/social/channel-accounts/${cha}/resume`, { body: {} }).catch(() => {}));
  }
  t.must(`${label}: POST /social/channel-accounts/:id/pause answers 200`, `${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`, r.status === 200);
  return r;
}
export async function resumeAccount(t, label = 'Resume the account') {
  const cha = await chaOf(t);
  const r = await t.meepzo.call('POST', `${APP}/social/channel-accounts/${cha}/resume`, { body: {} });
  t.must(`${label}: POST /social/channel-accounts/:id/resume answers 200`, `${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`, r.status === 200);
  return r;
}

/** The account automation switch (PATCH …/settings { is_automation_enabled }); turned back ON when the case ends. */
export async function setSwitch(t, on, label) {
  const cha = await chaOf(t);
  const call = (v) => t.meepzo.call('PATCH', `${APP}/social/instagram/accounts/${cha}/settings`, { body: { is_automation_enabled: v }, idempotent: true });
  if (!on && !t._ofrSwitchBack) {
    t._ofrSwitchBack = true;
    onEnd(t, async () => {
      const r = await call(true).catch((e) => ({ status: 0, text: e.message }));
      t.log(`end: account automation switch back on → ${r.status}`);
    });
  }
  const r = await call(on);
  t.must(label || `Account automation switch ${on ? 'on' : 'off'} (PATCH settings) answers 200`, `${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`, r.status === 200);
  return r;
}

/** The account row (switch, pause) and its four send lanes. */
export async function accountState(t, label = 'The account and its send lanes') {
  return t.sql(
    label,
    `SELECT ca.public_id, ca.connection_status, ca.is_automation_enabled, ca.paused_at, ca.paused_by_user_id, ca.suspended_at, ca.plan_stop_reason,
       (SELECT string_agg(l.lane || ':' || l.state || COALESCE('/' || l.wait_reason, '') || COALESCE(' stop=' || l.stop_reason, ''), ' ' ORDER BY l.lane) FROM app.instagram_send_lanes l WHERE l.channel_account_id = ca.id) AS lanes
     FROM app.channel_accounts ca WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked' ORDER BY ca.id DESC LIMIT 1`,
    [String(t.accountUserId)],
  ).then((r) => (r && r[0]) || null);
}

/** The send lanes of this account (rows lane, state, stop_reason, wait_reason). */
export function lanesOf(t, label = 'Send lanes of the account') {
  return t.sql(
    label,
    `SELECT l.lane, l.state, l.wait_reason, l.stop_reason, l.stop_until, l.next_run_at FROM app.instagram_send_lanes l JOIN app.channel_accounts ca ON ca.id = l.channel_account_id
     WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked' ORDER BY l.lane`,
    [String(t.accountUserId)],
  );
}

/* ---------------- automations: rows ---------------- */

export function autoRow(t, id, label = 'The automation (app.automations)') {
  return t.sql(
    label,
    `SELECT public_id, name, status, trigger_type, stopped_reason, stopped_at, cancelled_before_at, deleted_at, delete_reason, delete_note, published_at,
       state_changed_at, next_post_status, next_post_linked_at, target_scope, target_starts_at, target_instagram_media_id, ref_code, active_starts_at, active_ends_at
     FROM app.automations WHERE public_id = $1`,
    [id],
  ).then((r) => (r && r[0]) || null);
}
export const autoRowQuiet = async (t, id) => (await readOnlySql('SELECT public_id, status, stopped_reason, stopped_at, next_post_status, target_instagram_media_id, next_post_linked_at FROM app.automations WHERE public_id = $1', [id], { env: t.env })).rows?.[0] || null;

const OUT_SQL = `SELECT o.public_id, c.instagram_user_id AS user_id, c.username, o.message_type, o.message_kind, o.lane, o.status, o.reason, o.not_before, o.tries,
   o.sending_at, o.sent_at, o.is_counted_as_direct_message, o.created_at
 FROM app.instagram_outgoing_messages o JOIN app.automations a ON a.id = o.automation_id AND a.organization_id = o.organization_id
 JOIN app.contacts c ON c.id = o.contact_id AND c.organization_id = o.organization_id
 WHERE a.public_id = ANY($1) ORDER BY o.id`;
/** The planned messages of these automations (by public id). until(rows): wait first. */
export async function outOf(t, ids, { label = 'Messages of the automation (app.instagram_outgoing_messages)', until, timeout = 60 * SEC } = {}) {
  const list = Array.isArray(ids) ? ids : [ids];
  if (until) await pollSql(t, OUT_SQL, [list], until, { timeout });
  return t.sql(label, OUT_SQL, [list]);
}
export const outQuiet = async (t, ids) => (await readOnlySql(OUT_SQL, [Array.isArray(ids) ? ids : [ids]], { env: t.env })).rows || [];
export const OUT_COLS = ['username', 'message_type', 'lane', 'status', 'reason', 'tries'];

const RUNS_SQL = `SELECT r.public_id, r.id, c.instagram_user_id AS user_id, c.username, a.public_id AS automation, r.trigger_type, r.status, r.current_step, r.waiting_for, r.cancel_reason,
   r.started_at, r.waiting_since_at, r.cancelled_at,
   (SELECT count(*)::int FROM app.automation_run_open_keys k WHERE k.organization_id = r.organization_id AND k.automation_run_id = r.id) AS open_keys,
   (SELECT count(*)::int FROM app.automation_run_events e WHERE e.organization_id = r.organization_id AND e.automation_run_id = r.id) AS run_events
 FROM app.automation_runs r JOIN app.automations a ON a.id = r.automation_id AND a.organization_id = r.organization_id
 JOIN app.contacts c ON c.id = r.contact_id AND c.organization_id = r.organization_id
 WHERE a.public_id = ANY($1) ORDER BY r.started_at, r.id`;
/** The runs of these automations (public ids), with open keys and run event counts. */
export async function runsOfAuto(t, ids, { label = 'Runs of the automation (app.automation_runs)', until, timeout = 60 * SEC } = {}) {
  const list = Array.isArray(ids) ? ids : [ids];
  if (until) await pollSql(t, RUNS_SQL, [list], until, { timeout });
  return t.sql(label, RUNS_SQL, [list]);
}
export const RUN_COLS = ['username', 'status', 'current_step', 'waiting_for', 'cancel_reason', 'open_keys'];

const EVENTS_SQL = `SELECT e.contact_instagram_user_id AS user_id, e.event_kind, e.event_key, e.status, e.skip_reason, e.ignored_reason, e.occurred_at, e.created_at
 FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.contact_instagram_user_id = ANY($2) AND e.created_at >= $3::timestamptz ORDER BY e.created_at, e.id`;
/** Event rows of these users since `since` (ms, default case start − 1 min). until(rows): wait first. */
export async function eventsOf(t, users, { label = 'Webhook events of these people', until, timeout = 45 * SEC, since } = {}) {
  const p = [String(t.accountUserId), users.map(idOf), new Date((since ?? t.startedAt) - MIN).toISOString()];
  if (until) await pollSql(t, EVENTS_SQL, p, until, { timeout });
  return t.sql(label, EVENTS_SQL, p);
}
/** Event rows of these event keys on this account (a caption @mention has no person: it is found by its key). */
export async function eventsOfKeys(t, keys, { label = 'Webhook events of these keys', until, timeout = 45 * SEC } = {}) {
  const sql = `SELECT e.contact_instagram_user_id AS user_id, e.event_kind, e.event_key, e.status, e.skip_reason, e.ignored_reason, e.occurred_at, e.created_at
 FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.event_key = ANY($2) ORDER BY e.created_at, e.id`;
  const p = [String(t.accountUserId), keys.map(String)];
  if (until) await pollSql(t, sql, p, until, { timeout });
  return (await t.sql(label, sql, p)) || [];
}
export const EV_COLS = ['event_kind', 'status', 'skip_reason', 'ignored_reason'];
export const doneEv = (r) => !['received', 'queued'].includes(r.status);

/** Comment log rows of these users (app.automation_comment_logs) on this account. */
export function commentLogsOf(t, users, label = 'Comment log rows (app.automation_comment_logs)') {
  return t.sql(
    label,
    `SELECT l.commenter_instagram_user_id AS user_id, l.automation_name, a.public_id AS automation, l.overall_status, l.ignored_reason, l.created_at
     FROM app.automation_comment_logs l LEFT JOIN app.automations a ON a.id = l.automation_id AND a.organization_id = l.organization_id
     WHERE l.commenter_instagram_user_id = ANY($1) AND l.created_at >= $2::timestamptz ORDER BY l.id`,
    [users.map(idOf), new Date(t.startedAt - MIN).toISOString()],
  );
}

/** Contact row of a user on this account (public id, opt out, pause, tags). */
export async function contactRow(t, user, { label = 'Her contact (app.contacts)', timeout = 90 * SEC } = {}) {
  const sql = `SELECT c.public_id, c.username, c.opted_out_at, c.automations_off_at, c.tags FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
    WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND c.deleted_at IS NULL ORDER BY c.id DESC LIMIT 1`;
  await pollSql(t, sql, [String(t.accountUserId), idOf(user)], (r) => r.length > 0, { timeout });
  const r = await t.sql(label, sql, [String(t.accountUserId), idOf(user)]);
  return (r && r[0]) || null;
}
/** PATCH /app/contacts/:id. */
export const patchContact = (t, contactId, body) => t.meepzo.call('PATCH', `${APP}/contacts/${contactId}`, { body, idempotent: true });


/* ---------------- runs and events of one person ---------------- */

/** Her event row of one kind (message, comment, postback, mention) in rows, newest first. */
export const evOf = (rows, user, kind) => [...(rows || [])].reverse().find((r) => r.user_id === idOf(user) && (!kind || r.event_kind === kind)) || null;
/** Waits until each [user, kind] pair has a finished event row (not received/queued). Returns all rows. */
export function eventsDone(t, pairs, { label = 'Webhook events of these people', timeout = 120 * SEC, since } = {}) {
  return eventsOf(t, [...new Set(pairs.map(([u]) => u))], { label, timeout, since, until: (rows) => pairs.every(([u, k]) => rows.some((r) => r.user_id === idOf(u) && r.event_kind === k && doneEv(r))) });
}
/** Waits for her run of this automation that matches pred (default any). Returns the row or null (quiet poll, then one logged read). */
export async function waitRun(t, autoId, user, pred = () => true, { timeout = 60 * SEC, label } = {}) {
  const end = Date.now() + timeout;
  for (;;) {
    const rows = (await readOnlySql(RUNS_SQL, [[autoId]], { env: t.env })).rows || [];
    const r = rows.filter((x) => x.user_id === idOf(user)).reverse().find(pred);
    if (r || Date.now() > end) break;
    await t.sleep(1500);
  }
  const rows = (await t.sql(label || `Runs of @${user.username} in the automation`, RUNS_SQL, [[autoId]])) || [];
  return rows.filter((x) => x.user_id === idOf(user)).reverse().find(pred) || null;
}
/** She comments the keyword and gets the hello; her run then waits for the hello button. Returns { run, comment }. */
export async function helloWaiting(t, auto, user, post, { publicReply = false } = {}) {
  const since = t.lastCallId();
  const r = await commentAs(t, user, auto.keywords[0], post);
  t.must(`@${user.username} comments "${auto.keywords[0]}": meepzo-be answered 200`, r.status, r.status === 200);
  await expectHello(t, user, since, 'The hello came (private reply, B11 200)', 150 * SEC);
  if (publicReply) {
    const cs = await waitUser(t, user, since, (x) => x.some((c) => c.code === 'B12' && c.status === 200), 90 * SEC);
    t.expect(`@${user.username}: the public reply came (B12 200)`, statuses(cs.filter((c) => c.code === 'B12')), cs.some((c) => c.code === 'B12' && c.status === 200));
  }
  const run = await waitRun(t, auto.id, user, (x) => x.status === 'waiting', { timeout: 30 * SEC, label: `@${user.username}: her run waits for the hello button` });
  t.must(`@${user.username}: her run is waiting (waiting_for opening_message_button)`, fmt(run ? [run] : [], RUN_COLS), run?.status === 'waiting' && run?.waiting_for === 'opening_message_button');
  return { run, comment: r };
}
/** She DMs the keyword and gets the hello; her run then waits for the hello button. */
export async function dmHelloWaiting(t, auto, user) {
  const since = t.lastCallId();
  const r = await t.act('dm', { user, text: auto.keywords[0] });
  t.must(`@${user.username} DMs "${auto.keywords[0]}": meepzo-be answered 200`, r.status, r.status === 200);
  await expectHello(t, user, since, 'The hello came (B11 200)', 120 * SEC);
  const run = await waitRun(t, auto.id, user, (x) => x.status === 'waiting', { timeout: 30 * SEC, label: `@${user.username}: her run waits for the hello button` });
  t.must(`@${user.username}: her run is waiting (waiting_for opening_message_button)`, fmt(run ? [run] : [], RUN_COLS), run?.status === 'waiting' && run?.waiting_for === 'opening_message_button');
  return run;
}
/** She taps the hello button (meepzo-be must answer 200). */
export async function tapHello(t, user) {
  const r = await t.act('tap', { user });
  t.must(`@${user.username} taps the hello button: meepzo-be answered 200`, r.status, r.status === 200);
  return r;
}
/** Waits for her message row of this automation in a lane with this status (quiet poll). Returns the row or null. */
export async function waitOut(t, autoId, user, pred, timeout = 60 * SEC) {
  const end = Date.now() + timeout;
  for (;;) {
    const r = (await outQuiet(t, autoId)).filter((x) => x.user_id === idOf(user)).find(pred);
    if (r || Date.now() > end) return r || null;
    await t.sleep(1500);
  }
}

/* ---------------- the person acts ---------------- */

/** She comments `text` on a post (default the GUIDE post). Returns the t.act result (status = meepzo-be's answer). */
export async function commentAs(t, user, text, post = t.guidePost()) {
  const r = await t.act('comment', { user, post_id: post.id, text });
  return r;
}
/** Waits until the app sent this user a real DM (B11 200, not a sender action) after a call id. Returns that call or null. */
export async function waitDm(t, user, after, timeout = 120 * SEC, n = 1) {
  const cs = await waitUser(t, user, after, (x) => sendsOf(x).filter((c) => c.code === 'B11' && c.status === 200).length >= n, timeout);
  const dms = sendsOf(cs).filter((c) => c.code === 'B11' && c.status === 200);
  return dms.length >= n ? dms[n - 1] : null;
}
/** Waits for the hello (opening DM) after her comment / DM; adds a check. */
export async function expectHello(t, user, after, label = 'The hello came (B11 200)', timeout = 120 * SEC) {
  const dm = await waitDm(t, user, after, timeout);
  t.must(`@${user.username}: ${label}`, dm ? `#${dm.id} ${dm.status}` : statuses(dmsOf(t.calls({ user, after }))), !!dm);
  return dm;
}

/* ---------------- automation makers (all removed when the case ends) ---------------- */

/**
 * makeAutomation (create; deleted when the case ends), then go live with retries on 409 busy / recently changed
 * (_flow.js goLive retries only the cooldown text). spec.live false: stays a draft.
 */
export async function mk(t, spec = {}) {
  const a = await makeAutomation(t, { ...spec, live: false });
  if (spec.live === false || !a.id) return a;
  const l = await goLiveR(t, a.id);
  if (l.status !== 200) t.must(`The automation "${a.name}" goes live`, t.meepzo.lib.brief(l).slice(0, 300), false);
  return { ...a, automation: t.meepzo.lib.dataOf(l) || a.automation, live: true, goLive: l };
}
/** A comment automation (any post, one unique keyword) with a hello button and one final DM. */
export function commentAuto(t, spec = {}) {
  return mk(t, { trigger: 'comment', hello: true, message: 'TI final DM', publicReply: false, ...spec });
}
/** A DM-keyword automation (one unique keyword). Default: hello button + one final DM. */
export function dmAuto(t, spec = {}) {
  return mk(t, { trigger: 'dm_keyword', hello: true, message: 'TI final DM', ...spec });
}

/**
 * Users comment the automation's keyword while the account is paused, so their DMs wait. Waits until every user has
 * `perUser` waiting rows of that automation. Returns the rows.
 */
export async function heldComments(t, auto, users, { perUser = 1, post } = {}) {
  for (const u of users) {
    const r = await commentAs(t, u, auto.keywords[0], post);
    t.expect(`@${u.username} comments "${auto.keywords[0]}": meepzo-be answered 200`, r.status, r.status === 200);
  }
  const ids = new Set(users.map(idOf));
  const rows = await outOf(t, auto.id, {
    label: 'Waiting messages while the account is paused',
    until: (rs) => [...ids].every((id) => rs.filter((x) => x.user_id === id && x.status === 'waiting').length >= perUser),
    timeout: 90 * SEC,
  });
  const mine = (rows || []).filter((x) => ids.has(x.user_id));
  t.must(`Each of the ${users.length} people has ${perUser} waiting message(s) while the account is paused`, fmt(mine, OUT_COLS), [...ids].every((id) => mine.filter((x) => x.user_id === id && x.status === 'waiting').length >= perUser));
  return mine;
}


/* ---------------- message files (FILE group) ---------------- */

const hex = (h) => Buffer.from(h.replace(/\s+/g, ''), 'hex');
/** The smallest files whose first bytes pass meepzo-be's confirm check (upload magic bytes), by content type. */
export const FILE_BYTES = {
  'image/png': hex('89504E470D0A1A0A0000000D49484452000000010000000108060000001F15C4890000000D4944415478DA63F8FFFF3F0005FE02FEA7D6A0A20000000049454E44AE426082'),
  'image/jpeg': hex('FFD8FFE000104A46494600010100000100010000FFDB004300080606070605080707070909080A0C140D0C0B0B0C1912130F141D1A1F1E1D1A1C1C20242E2720222C231C1C2837292C30313434341F27393D38323C2E333432FFD9'),
  'audio/aac': hex('FFF15080043FFC' + '00'.repeat(32)),
  'audio/mp4': hex('0000001C667479704D344120000000004D34412069736F6D6D703432' + '00'.repeat(16)),
  'audio/x-m4a': hex('0000001C667479704D344120000000004D34412069736F6D6D703432' + '00'.repeat(16)),
  'audio/wav': hex('52494646240000005741564566' + '6D7420100000000100010044AC000088580100020010006461746100000000'),
  'video/mp4': hex('00000018667479706D703432000000006D70343269736F6D' + '00'.repeat(16)),
  'application/pdf': Buffer.from('%PDF-1.4\n1 0 obj<<>>endobj\ntrailer<<>>\n%%EOF\n', 'utf8'),
};
const EXT = { 'image/png': 'png', 'image/jpeg': 'jpg', 'audio/aac': 'aac', 'audio/mp4': 'm4a', 'audio/x-m4a': 'm4a', 'audio/wav': 'wav', 'video/mp4': 'mp4', 'application/pdf': 'pdf' };
/** The automation message kind of a content type (image / audio / file). */
export const kindOfType = (ct) => (ct.startsWith('image/') ? 'image' : ct === 'application/pdf' ? 'file' : 'audio');

/**
 * One confirmed message-media upload through meepzo-be's normal routes: POST /api/v1/uploads, the file to the
 * presigned URL (the local S3 stand-in on :4011; a form POST or a PUT, as meepzo-be says), POST …/confirm.
 * Returns { id, key, contentType, size }.
 */
export async function uploadFile(t, contentType, { label } = {}) {
  const bytes = FILE_BYTES[contentType];
  if (!bytes) throw new Error(`no test bytes for ${contentType}`);
  const { organization } = await t.meepzo.loginDemo();
  const name = `ti-${String(t.def?.id || 'case').toLowerCase()}-${Date.now().toString(36)}.${EXT[contentType]}`;
  const c = await t.meepzo.call('POST', '/api/v1/uploads', { idempotent: true, body: { purpose: 'message-media', for: 'organization', organization_id: organization?.id, content_type: contentType, file_name: name, file_size: bytes.length } });
  const d = t.meepzo.lib.dataOf(c);
  t.must(`${label || contentType}: POST /api/v1/uploads (message-media) answers 200`, `${c.status} ${t.meepzo.lib.brief(c).slice(0, 160)}`, (c.status === 200 || c.status === 201) && !!d?.id);
  let put;
  if ((d.upload_method || 'PUT') === 'POST') {
    const f = new FormData();
    for (const [k, v] of Object.entries(d.fields || {})) f.append(k, v);
    f.append('file', new Blob([bytes], { type: contentType }), name);
    put = await fetch(d.upload_url, { method: 'POST', body: f });
  } else put = await fetch(d.upload_url, { method: 'PUT', headers: d.headers || {}, body: bytes });
  t.must(`${label || contentType}: the file reaches the S3 stand-in`, String(put.status), put.status >= 200 && put.status < 300);
  const cf = await t.meepzo.call('POST', `/api/v1/uploads/${d.id}/confirm`, { idempotent: true });
  t.must(`${label || contentType}: POST /api/v1/uploads/:id/confirm answers 200`, `${cf.status} ${t.meepzo.lib.brief(cf).slice(0, 160)}`, cf.status === 200);
  return { id: d.id, key: d.key, contentType, size: bytes.length };
}
/** DELETE /api/v1/uploads/:id. */
export const deleteUpload = (t, id) => t.meepzo.call('DELETE', `/api/v1/uploads/${id}`);
/** The automation steps of these uploads: one message each, no hello. */
export const fileSteps = (ups) => ({ messages: ups.map((u) => ({ kind: kindOfType(u.contentType), wait_minutes: 0, upload_id: u.id })) });
/** app.instagram_attachments rows of these uploads (any account). */
export function attRows(t, uploadIds, label = 'Stored attachment ids (app.instagram_attachments)') {
  return t.sql(label, `SELECT ca.public_id AS cha, a.upload_public_id, a.attachment_id, a.created_at FROM app.instagram_attachments a JOIN app.channel_accounts ca ON ca.id = a.channel_account_id WHERE a.upload_public_id = ANY($1) ORDER BY a.id`, [uploadIds]);
}
export const attQuiet = async (t, uploadIds) => (await readOnlySql('SELECT a.upload_public_id, a.attachment_id FROM app.instagram_attachments a WHERE a.upload_public_id = ANY($1)', [uploadIds], { env: t.env })).rows || [];
/** Send attempts of an automation (app.instagram_send_attempts). */
export function attemptsOf(t, autoId, label = 'Send attempts of the automation (app.instagram_send_attempts)') {
  return t.sql(label, `SELECT s.lane, s.result_group, s.http_status, s.error_code, s.error_subcode, s.started_at FROM app.instagram_send_attempts s JOIN app.automations a ON a.id = s.automation_id AND a.organization_id = s.organization_id WHERE a.public_id = $1 ORDER BY s.started_at, s.id`, [autoId]);
}


/**
 * This account's month count (app.message_month_counts, raised in the send's claim; the slot is the channel
 * account's internal id mod 16, so a lane's account has its own slot). "Not counted" = this number does not move.
 */
export async function monthCount(t, cha) {
  const r = await readOnlySql(`SELECT COALESCE(SUM(m.count), 0)::int AS n FROM app.message_month_counts m JOIN app.channel_accounts ca ON ca.organization_id = m.organization_id
     WHERE ca.public_id = $1 AND m.slot = (ca.id % 16) AND m.period_start = (SELECT max(x.period_start) FROM app.message_month_counts x WHERE x.organization_id = ca.organization_id)`, [cha], { env: t.env });
  return r.rows?.[0]?.n ?? null;
}
/** A message row is final (not waiting and not being sent). */
export const isFinal = (x) => !!x && !['waiting', 'sending'].includes(x.status);


/* ---------------- usage readings must never leak ---------------- */

const USAGE_SQL = `SELECT max(u.usage_percent)::int AS usage_percent, max(u.wait_until) AS wait_until, max(u.updated_at) AS updated_at, count(*)::int AS rows
 FROM app.channel_connection_usages u JOIN app.channel_accounts ca ON ca.channel_connection_id = u.channel_connection_id
 WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked'`;
/** meepzo-be's stored usage readings of an account's connection (its Instagram user id): the highest percent and the latest wait. */
export const usageRow = async (t, asset) => {
  const r = (await readOnlySql(USAGE_SQL, [String(asset)], { env: t.env })).rows?.[0] || null;
  return r && r.rows > 0 ? r : null;
};
const usageLow = (r) => !r || (Number(r.usage_percent) < 80 && (!r.wait_until || new Date(r.wait_until).getTime() <= Date.now()));
/**
 * Clears meepzo-be's stored per-account usage (app.channel_connection_usages) of this lane's account, or of
 * `other` ({ name, userId } from otherWorld), as tools/clear-usage.mjs does (brief, 14 Dec 17:25): meepzo-be keeps a
 * reading until an answer WITH a usage header replaces it, and the fake's usage "off" sends none. Waits for a
 * stored wait_until to pass (within the time), then usage fixed 1 %, one Graph answer (a "price" DM by a new user),
 * waits until the stored percent is below 80, and always sets usage off. Returns the reading after.
 */
export async function resetUsage(t, other = null, { timeout = 3 * MIN } = {}) {
  const asset = String(other ? other.userId : t.accountUserId);
  const who = other ? `@${other.name}` : 'this account';
  const before = await usageRow(t, asset);
  if (!before || (Number(before.usage_percent) < 80 && !before.wait_until)) return before;
  const end = Date.now() + timeout;
  const waitEnd = before.wait_until ? new Date(before.wait_until).getTime() : 0;
  if (waitEnd > end) {
    t.log(`Usage reading of ${who}: its wait runs until ${new Date(waitEnd).toISOString()}, past this clean-up's time; NOT cleared (tell the orchestrator).`);
    t.note = [t.note, `Usage reading of ${who} not cleared (wait until ${new Date(waitEnd).toISOString()}).`].filter(Boolean).join(' ');
    return before;
  }
  while (Date.now() < waitEnd + 1000) await t.sleep(1000);
  const set = (body) => (other ? fakeOn(t, other.name, 'POST', '/test/usage', body) : t.fakeApi('POST', '/test/usage', body));
  try {
    await set({ mode: 'fixed', percent: 1, regain_min: 0 });
    if (other) {
      const u = await fakeOn(t, other.name, 'POST', '/test/users', { username: `tiusage_${Date.now().toString(36)}`.slice(0, 30) });
      await fakeOn(t, other.name, 'POST', '/test/act', { type: 'dm', user_id: u.user.id, text: 'price' });
    } else {
      await t.act('dm', { user: t.newUser({ tag: 'usage' }), text: 'price' });
    }
    while (Date.now() < end && !usageLow(await usageRow(t, asset))) await t.sleep(1000);
  } finally {
    await set({ mode: 'off', regain_min: 0 }).catch(() => {});
  }
  const after = await usageRow(t, asset);
  t.log(`Usage reading of ${who} cleared: ${fmt([before].filter(Boolean), ['usage_percent', 'wait_until'])} → ${fmt([after].filter(Boolean), ['usage_percent', 'wait_until'])}${usageLow(after) ? '' : ' (STILL HIGH: tell the orchestrator)'}`);
  if (!usageLow(after)) t.note = [t.note, `Usage reading of ${who} still high after the clean-up.`].filter(Boolean).join(' ');
  return after;
}
export { usageLow };

/* ---------------- meepzo-be log ---------------- */

/** Log lines after mark with this msg whose JSON text includes every `has` text. */
export const logLines = (mark, msg, has = []) => readLog(mark, { msg, where: (o) => has.every((h) => JSON.stringify(o).includes(h)) });
export async function waitLogLines(t, mark, msg, has = [], timeout = 30 * SEC) {
  const end = Date.now() + timeout;
  let l = logLines(mark, msg, has);
  while (!l.length && Date.now() < end) {
    await t.sleep(1000);
    l = logLines(mark, msg, has);
  }
  return l;
}
export { logMark, logText };

/* ---------------- other worlds (alone / two-account cases) ---------------- */

/** Another fake account that meepzo-be has connected now (not this lane's). Returns { world, cha, name, userId } or null. */
export async function otherWorld(t, skip = []) {
  const token = await t.meepzo.token();
  const list = await t.meepzo.lib.listChannelAccounts(t.env, token);
  for (const w of t.worlds.allWorlds()) {
    const a = w.ctx.account();
    if (!a || w.acct.user_id === t.accountUserId || skip.includes(w.acct.user_id)) continue;
    if (!(a.long_token && !a.app_removed && a.webhooks_on)) continue;
    const ma = list.find((x) => x.instagram_user_id === w.acct.user_id && x.connection_status === 'connected');
    if (ma) return { world: w, cha: ma.id, name: w.acct.username, userId: w.acct.user_id };
  }
  return null;
}
/** A fake route of ANOTHER world (account name). */
export async function fakeOn(t, name, method, path, body) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${t.env.FAKE_URL}${path}${sep}account=${encodeURIComponent(name)}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`fake ${method} ${path} on @${name}: ${j.error || r.status}`);
  return j;
}
/** Calls of another world after a call id (parsed). */
export function callsOn(world, after = 0, where = () => true) {
  return world.ctx.db.prepare('SELECT * FROM calls WHERE id > ? ORDER BY id').all(after).map((c) => ({ ...c, checks: JSON.parse(c.checks || '[]') })).filter(where);
}
export const lastCallOn = (world) => world.ctx.db.prepare('SELECT COALESCE(MAX(id), 0) AS m FROM calls').get().m;

/** Makes (and goes live with) an automation on ANOTHER channel account; deleted when the case ends. */
export async function autoOn(t, cha, spec = {}) {
  const body = { ...automationBody(t, spec), channel_account_id: cha };
  const c = await t.meepzo.call('POST', `${APP}/automations`, { body, idempotent: true });
  const a = t.meepzo.lib.dataOf(c);
  if (!(c.status === 200 || c.status === 201) || !a?.id) t.must(`The automation "${body.name}" is saved on ${cha}`, t.meepzo.lib.brief(c).slice(0, 300), false);
  onEnd(t, () => stopAutomation(t, a.id, 'delete'));
  if (spec.live === false) return { id: a.id, name: body.name, keywords: body.keywords || [], body };
  const l = await goLiveR(t, a.id);
  t.must(`The automation "${body.name}" goes live on ${cha}`, `${l.status} ${t.meepzo.lib.brief(l).slice(0, 200)}`, l.status === 200);
  return { id: a.id, name: body.name, keywords: body.keywords || [], body, automation: t.meepzo.lib.dataOf(l) };
}

/* ---------------- after a reconnect: are the send lanes stuck? ---------------- */

/**
 * The known meepzo-be problem (memory, 3 Dec): after a reconnect the account's lanes may stay "stopped" with no reason.
 * Reads the lanes (waits up to 60 s for them to leave "stopped") and adds a check; never hides it.
 */
export async function expectLanesFreeAfterReconnect(t, label = 'After the reconnect') {
  const sql = `SELECT l.lane, l.state, l.stop_reason, l.wait_reason FROM app.instagram_send_lanes l JOIN app.channel_accounts ca ON ca.id = l.channel_account_id
    WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected' ORDER BY l.lane`;
  await pollSql(t, sql, [String(t.accountUserId)], (r) => r.length && r.every((x) => x.state !== 'stopped' || x.stop_reason), { timeout: 60 * SEC });
  const rows = await t.sql(`${label}: send lanes (known problem: lanes stay "stopped" with no reason after a reconnect)`, sql, [String(t.accountUserId)]);
  const stuck = (rows || []).filter((x) => x.state === 'stopped' && !x.stop_reason);
  t.expect(`${label}: no send lane stays "stopped" with no reason`, fmt(rows, ['lane', 'state', 'stop_reason', 'wait_reason']), !!rows && stuck.length === 0);
  if (stuck.length) t.note = [t.note, `SEEN: after the reconnect lanes ${stuck.map((x) => x.lane).join(', ')} stayed "stopped" with no stop reason (the known meepzo-be reconnect problem).`].filter(Boolean).join(' ');
  return rows;
}

/* ---------------- time ---------------- */

/** The next time (ms) that is a multiple of `minutes` past the hour, UTC (cron "*\/minutes"), strictly after `from`. */
export function nextSlot(minutes, from = Date.now()) {
  const step = minutes * MIN;
  return Math.floor(from / step) * step + step;
}

export { uniqWord, MIN };
