// Helpers of group TRIG (which automation an event starts). Not a case file (it starts with "_").
// Built on _flow.js (owned by another agent: never edit it here). Every helper adds its checks with t.expect.
import { cdnUrl } from '../actions.js';
import { readOnlySql } from '../case-report.js';
import { deliveryOf, entryOf, goLive, makeAutomation, messagingItem, newMid, onEnd, signedPost, stopAutomation, useSettings } from './_flow.js';
import { dmsOf, statuses, waitUser } from './_helpers.js';

export const APP = '/api/v1/app';

/** The kinds a person's own action is saved as (echoes, receipts and edits are left out). */
export const USER_KINDS = ['comment', 'live_comment', 'message', 'story_reply', 'story_mention', 'shared_post', 'ice_breaker', 'postback', 'referral'];
const FINAL = ['processed', 'skipped', 'failed'];

const idOf = (u) => String(u && typeof u === 'object' ? u.id : u);
const CONSONANTS = 'bcdfghjklmnpqrstvwxz';

/**
 * A lowercase word of n different consonants (no vowels, so it never holds guide / price / sale or another
 * case's word by chance). Unique enough for one case run.
 */
export function word(n = 6) {
  const pool = CONSONANTS.split('');
  let w = '';
  for (let i = 0; i < n; i++) w += pool.splice(Math.floor(Math.random() * pool.length), 1)[0];
  return w;
}

/** A time mark for "events saved after this" (0.3 s back: the database clock is ~40 ms off this machine's). */
export const mark = () => new Date(Date.now() - 300).toISOString();

/**
 * Makes one automation (makeAutomation) with TRIG's defaults: one plain text message (no link button, no hello),
 * so a comment start passes go-live; the automation is deleted when the case ends. It is kept for t.settings.
 */
export async function auto(t, spec = {}) {
  const label = spec.label || spec.trigger || 'comment';
  const a = await makeAutomation(t, { link: false, message: `TI ${t.def?.id} ${label} reply`, ...spec, live: false });
  (t._trigAutos ||= []).push(a);
  // Second clean-up after makeAutomation's: under load meepzo-be answers DELETE with 409 "resource busy" more than
  // the 3 tries of _flow.js stopAutomation; a left-over live automation would start other cases' events.
  if (a.id) onEnd(t, () => deleteForSure(t, a));
  if (spec.live === false) return a;
  const r = await goLiveRetry(t, a.id, a.name);
  a.goLive = r;
  if (r.status !== 200) {
    const plan = t.meepzo.lib.planRefusal(r);
    if (plan) t.notPossible(`Needs your yes: database change (the demo team's plan lacks ${plan.feature})`);
    t.must(`The automation "${a.name}" goes live`, t.meepzo.lib.brief(r).slice(0, 300), false);
  }
  a.automation = t.meepzo.lib.dataOf(r) || a.automation;
  a.live = true;
  return a;
}

/** Deletes one automation, trying again for up to ~25 s (the runner gives an end step 30 s); logs if it stays. */
export async function deleteForSure(t, a) {
  const until = Date.now() + 25_000;
  let r;
  for (;;) {
    r = await t.meepzo.call('DELETE', `${APP}/automations/${a.id}`).catch((e) => ({ status: 0, text: e.message }));
    if (r.status < 300 || r.status === 404) return r;
    if (Date.now() > until) break;
    await new Promise((ok) => setTimeout(ok, 1500 + Math.floor(Math.random() * 1500)));
  }
  try {
    t.log(`clean-up: "${a.name}" (${a.id}) could not be deleted: ${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`);
  } catch {}
  return r;
}

/** meepzo-be's transient 409 (a deadlock or lock timeout: "The resource is busy right now. Please retry in a moment."). */
export const isBusy = (r) => r?.status === 409 && /resource is busy|resourceBusy/i.test(r.text || '');

/**
 * Go-live (goLive of _flow.js, which waits out the 10 s cooldown) that also tries again on meepzo-be's transient
 * "resource busy" 409 (go-lives of several lanes at once in the one organization deadlock now and then, 40P01),
 * as the answer itself asks. Up to 6 tries; each retry is logged.
 */
export async function goLiveRetry(t, id, name = id) {
  let r;
  for (let i = 0; i < 6; i++) {
    r = await goLive(t, id);
    if (!isBusy(r)) return r;
    t.log(`go-live of "${name}": 409 resource busy (try ${i + 1}); trying again`);
    await t.sleep(800 + Math.floor(Math.random() * 2200));
  }
  return r;
}

/** t.settings for every automation this case made (auto()). */
export function settings(t, note) {
  useSettings(t, t._trigAutos || [], note);
}

/** Pauses one automation (mode keep) and checks it. */
export async function pause(t, a) {
  // meepzo-be refuses a pause under 10 s after go-live (409 automation_recently_changed, retry_after_seconds); _flow.js
  // stopAutomation does not wait that one out, so wait it out here. Also try again on the transient "resource busy".
  let r = await stopAutomation(t, a.id, 'pause');
  for (let i = 0; i < 6 && r && r.status === 409 && (isBusy(r) || /recently_changed/.test(r.text || '')); i++) {
    const busy = isBusy(r);
    const after = Number(/"retry_after_seconds"\s*:\s*(\d+)/.exec(r.text || '')?.[1] || 10);
    t.log(`pause of "${a.name}": 409 ${busy ? 'resource busy' : `automation_recently_changed (retry after ${after} s)`}; trying again`);
    await t.sleep(busy ? 800 + Math.floor(Math.random() * 2200) : (after + 1) * 1000);
    r = await stopAutomation(t, a.id, 'pause');
  }
  t.expect(`"${a.name}" is paused`, r ? `${r.status} ${r.status === 200 ? '' : t.meepzo.lib.brief(r).slice(0, 200)}`.trim() : 'no answer', !!r && r.status === 200);
  return r;
}

/**
 * Waits until each person has at least n of her own events (USER_KINDS) saved since `since` and every one of them
 * is final (processed, skipped or failed). Then the same query once more into the report. Returns the rows.
 */
export async function settle(t, users, { since, n = 1, timeout = 60_000, label = 'Events of these people (settled)', kinds = USER_KINDS } = {}) {
  const list = (Array.isArray(users) ? users : [users]).map(idOf);
  const sql = `SELECT e.contact_instagram_user_id AS user_id, e.event_kind, e.event_key, e.status, e.skip_reason, e.ignored_reason, e.error_message, e.created_at
FROM app.instagram_webhook_events e
WHERE e.instagram_user_id = $1 AND e.contact_instagram_user_id = ANY($2) AND e.created_at >= $3::timestamptz AND e.event_kind = ANY($4)
ORDER BY e.created_at, e.id`;
  const params = [String(t.accountUserId), list, since || new Date(t.startedAt - 60_000).toISOString(), kinds];
  const ok = (rows) => list.every((u) => rows.filter((e) => e.user_id === u).length >= n) && rows.every((e) => FINAL.includes(e.status));
  const end = Date.now() + timeout;
  let rows = [];
  for (;;) {
    const r = await readOnlySql(sql, params, { env: t.env });
    rows = r.rows || [];
    if (ok(rows) || Date.now() >= end) break;
    await t.sleep(1000);
  }
  const shown = await t.sql(label, sql, params);
  const done = ok(shown || rows);
  if (!done) t.expect('meepzo-be took in and finished the events in time', evShort(shown || rows) || 'no event', false);
  return shown || rows;
}

/** "kind status/skip/ignored" per event row. */
export const evShort = (rows) => (rows || []).map((e) => `${e.event_kind} ${e.status}${e.skip_reason ? `/${e.skip_reason}` : ''}${e.ignored_reason ? ` ignored=${e.ignored_reason}` : ''}`).join(' · ');

/** The automation runs of these people on this account (with the automation's public id and name). */
export function runs(t, users, label = 'Automation runs of these people') {
  return t.sql(
    label,
    `SELECT c.instagram_user_id AS user_id, a.public_id AS aut, a.name AS automation, r.public_id AS run, r.trigger_type, r.status, r.once_key,
       r.trigger_instagram_media_id AS media_id, r.trigger_instagram_comment_id AS comment_id, r.trigger_instagram_story_id AS story_id,
       r.current_step, r.waiting_for, r.cancel_reason, r.direct_message_sent_at, r.version_numbers, r.started_at
FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id JOIN app.automations a ON a.id = r.automation_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) ORDER BY r.started_at, r.id`,
    [String(t.accountUserId), (Array.isArray(users) ? users : [users]).map(idOf)],
  );
}

/** Polls the runs of these people until until(rows) (not in the report), then runs() into the report. */
export async function waitRuns(t, users, until, { timeout = 60_000, label } = {}) {
  const sql = `SELECT r.status, r.direct_message_sent_at, r.waiting_for, c.instagram_user_id AS user_id, a.public_id AS aut, r.trigger_type, r.cancel_reason, r.started_at
FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id JOIN app.automations a ON a.id = r.automation_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) ORDER BY r.started_at, r.id`;
  const params = [String(t.accountUserId), (Array.isArray(users) ? users : [users]).map(idOf)];
  const end = Date.now() + timeout;
  for (;;) {
    const r = await readOnlySql(sql, params, { env: t.env });
    if (r.rows && until(r.rows)) break;
    if (Date.now() >= end) break;
    await t.sleep(1500);
  }
  return runs(t, users, label);
}

/** One run row as short text. */
export const runShort = (r) => `${r.automation} · ${r.trigger_type} · ${r.status}${r.cancel_reason ? `/${r.cancel_reason}` : ''}${r.once_key ? ` · once ${r.once_key}` : ''}`;
export const runsText = (rows) => (rows || []).map(runShort).join(' | ') || 'no run';

/** Her runs among rows. */
export const runsOfUser = (rows, user) => (rows || []).filter((r) => r.user_id === idOf(user));

/**
 * Check: she has exactly one run and it is of automation a (and the fields in want: { trigger_type, … }).
 * one: false = at least one such run (others allowed).
 */
export function expectRunOf(t, rows, user, a, want = {}, { label, one = true } = {}) {
  const mine = runsOfUser(rows, user);
  const match = mine.filter((r) => (!a || r.aut === a.id) && Object.entries(want).every(([k, v]) => (typeof v === 'function' ? v(r[k], r) : String(r[k]) === String(v))));
  const text = `@${user.username}: ${runsText(mine)}`;
  const l = label || `@${user.username} has ${one ? 'one run' : 'a run'}${a ? ` of "${a.name}"` : ''}${Object.keys(want).length ? ` (${Object.entries(want).map(([k, v]) => `${k} ${typeof v === 'function' ? '✓' : v}`).join(', ')})` : ''}`;
  return t.expect(l, text, one ? mine.length === 1 && match.length === 1 : match.length >= 1);
}

/** Check: she has no run (of automation a, or of any when a is null). */
export function expectNoRun(t, rows, user, a = null, label) {
  const mine = runsOfUser(rows, user).filter((r) => !a || r.aut === a.id);
  return t.expect(label || `@${user.username} has no run${a ? ` of "${a.name}"` : ''}`, `@${user.username}: ${runsText(runsOfUser(rows, user))}`, mine.length === 0);
}

/** The comment-log rows of these comment ids (with the automation's public id). */
export function commentLogs(t, commentIds, label = 'Comment log rows (app.automation_comment_logs)') {
  return t.sql(
    label,
    `SELECT l.instagram_comment_id AS comment_id, a.public_id AS aut, l.automation_id, l.automation_name, l.overall_status, l.ignored_reason, l.comment_text, l.instagram_media_id
FROM app.automation_comment_logs l LEFT JOIN app.automations a ON a.id = l.automation_id
WHERE l.instagram_comment_id = ANY($1) ORDER BY l.id`,
    [commentIds.map(String)],
  );
}
export const logsText = (rows) => (rows || []).map((l) => `${l.comment_id}: ${l.automation_name || 'no automation'} ${l.overall_status}${l.ignored_reason ? `/${l.ignored_reason}` : ''}`).join(' | ') || 'no row';

/** Her contact on this account (public id, opt-out, came in, first message, last DM). */
export async function contactOf(t, user, label) {
  const rows = await t.sql(
    label || `The contact of @${user.username}`,
    `SELECT c.id, c.public_id, c.instagram_user_id, c.opted_out_at, c.came_in_via, c.came_in_ref, c.email, c.tags, act.first_message_at, act.last_direct_message_received_at
FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id LEFT JOIN app.contact_activities act ON act.contact_id = c.id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND c.deleted_at IS NULL ORDER BY c.id DESC LIMIT 1`,
    [String(t.accountUserId), idOf(user)],
  );
  return rows && rows[0] ? rows[0] : null;
}

/** Waits (not in the report) until her contact row exists. */
export async function waitContact(t, user, timeout = 30_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const r = await readOnlySql(
      `SELECT c.public_id FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND c.deleted_at IS NULL LIMIT 1`,
      [String(t.accountUserId), idOf(user)],
      { env: t.env },
    );
    if (r.rows && r.rows[0]) return r.rows[0].public_id;
    if (Date.now() >= end) return null;
    await t.sleep(1000);
  }
}

/** The organization's day now ("2026-12-14" in its time zone): the day part of once keys. */
export async function orgDay(t) {
  const r = await readOnlySql(
    `SELECT to_char(now() AT TIME ZONE o.timezone, 'YYYY-MM-DD') AS day, o.timezone FROM tenancy.organizations o JOIN app.channel_accounts ca ON ca.organization_id = o.id WHERE ca.provider_account_id = $1 LIMIT 1`,
    [String(t.accountUserId)],
    { env: t.env },
  );
  return r.rows && r.rows[0] ? r.rows[0].day : new Date().toISOString().slice(0, 10);
}

/** A DM from her through the fake (window opened in the fake). Checks meepzo-be's 200. */
export async function dm(t, user, text) {
  const r = await t.act('dm', { user, text });
  t.expect(`@${user.username}'s DM "${text}" got 200`, r.status, r.status === 200);
  return r;
}

/** A comment through the fake. Checks meepzo-be's 200. */
export async function comment(t, user, post, text) {
  const r = await t.act('comment', { user, post_id: post.id, text });
  t.expect(`@${user.username}'s comment "${text}" got 200`, r.status, r.status === 200);
  return r;
}

/** Any fake action, with the 200 check. */
export async function act(t, type, fields, what) {
  const r = await t.act(type, fields);
  const u = fields.user;
  t.expect(`${u ? `@${u.username}: ` : ''}${what || type} got 200`, r.status, r.status === 200);
  return r;
}

/**
 * A signed messaging webhook built by hand (Meta's shape) from this person: message or postback. Opens her window in
 * the fake too (so a DM back to her passes the fake's window check).
 */
export async function rawMessaging(t, user, item, label) {
  t.setUser(user, { last_message_hours_ago: 0 });
  const body = deliveryOf([entryOf(t, { messaging: [messagingItem(t, { from: user, ...item })] })]);
  const r = await signedPost(t, body, { label, user });
  t.expect(`${label}: meepzo-be answered 200`, `${r.status} ${String(r.text).slice(0, 80)}`, r.status === 200);
  return r;
}

/** A hand-built DM from her: { text, attachments, referral, … } in message. Returns { mid, r }. */
export async function rawDm(t, user, message, label) {
  const mid = newMid(t, 'raw');
  const r = await rawMessaging(t, user, { message: { mid, ...message } }, label);
  return { mid, r };
}

/** A fake CDN link (the fake serves it) for a hand-built attachment. */
export const fakeCdn = (t, kind, id) => cdnUrl(t.ctx, kind, id);

/** Waits for a DM (B11 200) from the app to her after a call id; returns her calls. */
export async function waitDm(t, user, after, { timeout = 120_000, count = 1 } = {}) {
  return waitUser(t, user, after, (cs) => dmsOf(cs).filter((c) => c.status === 200).length >= count, timeout);
}

/** Check: a DM (B11 200) came to her after a call id. */
export async function expectDm(t, user, after, label, opts) {
  const cs = await waitDm(t, user, after, opts);
  const d = dmsOf(cs);
  t.expect(label || `A DM came to @${user.username} (B11 200)`, statuses(d), d.some((c) => c.status === 200));
  return d;
}

/** Check: no DM (B11) to her after a call id (looked at now; call it after the event is final + a short wait). */
export async function expectNoDm(t, user, after, label, waitMs = 4000) {
  await t.sleep(waitMs);
  const d = dmsOf(t.calls({ user, after }));
  return t.expect(label || `No DM to @${user.username}`, statuses(d), d.length === 0);
}

/** PATCH her contact (meepzo-be's normal route). Returns the answer. */
export async function patchContact(t, user, body, label) {
  const id = await waitContact(t, user);
  t.must(`@${user.username} has a contact in meepzo-be`, id || 'none', !!id);
  const r = await t.meepzo.call('PATCH', `${APP}/contacts/${id}`, { body });
  t.expect(label || `PATCH contact ${JSON.stringify(body)} → 200`, `${r.status}${r.status !== 200 ? ` ${t.meepzo.lib.brief(r)}` : ''}`, r.status === 200);
  return r;
}

/** The tag events of her (app.contact_tag_events). */
export function tagEvents(t, user, label = 'Tag events (app.contact_tag_events)') {
  return t.sql(
    label,
    `SELECT e.id, e.tag, e.kind, e.source, a.public_id AS source_aut, e.chain_number, e.created_at, e.done_at
FROM app.contact_tag_events e JOIN app.contacts c ON c.id = e.contact_id JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
LEFT JOIN app.automations a ON a.id = e.source_automation_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 ORDER BY e.id`,
    [String(t.accountUserId), idOf(user)],
  );
}

/** Polls (not in the report) until her tag events number n and all are done. */
export async function waitTagEvents(t, user, n, timeout = 60_000) {
  const end = Date.now() + timeout;
  for (;;) {
    const r = await readOnlySql(
      `SELECT e.done_at FROM app.contact_tag_events e JOIN app.contacts c ON c.id = e.contact_id JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2`,
      [String(t.accountUserId), idOf(user)],
      { env: t.env },
    );
    const rows = r.rows || [];
    if ((rows.length >= n && rows.every((x) => x.done_at)) || Date.now() >= end) return rows;
    await t.sleep(1000);
  }
}

/**
 * Changes this lane account's Instagram settings (PATCH …/settings) and puts the old values back when the case ends.
 * patch: { is_comment_reply_trigger_enabled: false, … } (boolean switches of app.instagram_account_settings).
 */
export async function accountSwitch(t, patch) {
  const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
  const cols = Object.keys(patch);
  const old = await t.sql(
    'The account switches before the change',
    `SELECT ${cols.map((c) => `s.${c}`).join(', ')} FROM app.instagram_account_settings s JOIN app.channel_accounts ca ON ca.id = s.channel_account_id WHERE ca.provider_account_id = $1`,
    [String(t.accountUserId)],
  );
  const back = {};
  for (const c of cols) back[c] = old && old[0] && old[0][c] != null ? old[0][c] : true;
  onEnd(t, async () => {
    const r = await t.meepzo.call('PATCH', `${APP}/social/instagram/accounts/${cha}/settings`, { body: back });
    t.log(`account switches put back ${JSON.stringify(back)} → ${r.status}`);
  });
  const r = await t.meepzo.call('PATCH', `${APP}/social/instagram/accounts/${cha}/settings`, { body: patch });
  t.must(`Account settings ${JSON.stringify(patch)} saved (200)`, `${r.status}${r.status !== 200 ? ` ${t.meepzo.lib.brief(r)}` : ''}`, r.status === 200);
  return { cha, back };
}

/** Puts the account switches to these values now (and checks 200). */
export async function setAccountSwitch(t, cha, patch) {
  const r = await t.meepzo.call('PATCH', `${APP}/social/instagram/accounts/${cha}/settings`, { body: patch });
  t.expect(`Account settings ${JSON.stringify(patch)} saved (200)`, `${r.status}`, r.status === 200);
  return r;
}

/** The keyword test of a saved automation (route 35). Returns its data. */
export async function keywordTest(t, a, text) {
  const r = await t.meepzo.call('POST', `${APP}/automations/${a.id}/keyword-test`, { body: { text } });
  t.expect(`Keyword test "${text}" answered 200`, `${r.status}${r.status !== 200 ? ` ${t.meepzo.lib.brief(r)}` : ''}`, r.status === 200);
  return t.meepzo.lib.dataOf(r) || {};
}

/** A 409 automation_not_ready answer that lists { field, reason }. */
export function expectNotReady(t, r, field, reason, label) {
  const errs = r?.json?.error?.errors || [];
  const got = `${r?.status} ${t.meepzo.lib.reasonOf(r)} ${errs.map((e) => `${e.field}/${e.reason}`).join(', ')}`;
  return t.expect(label || `Go-live refused: 409 automation_not_ready with ${field}/${reason}`, got, r?.status === 409 && t.meepzo.lib.reasonOf(r) === 'automation_not_ready' && errs.some((e) => e.field === field && e.reason === reason));
}

/** One automation as meepzo-be shows it now (GET). */
export async function readAutomation(t, a) {
  const r = await t.meepzo.call('GET', `${APP}/automations/${a.id}`);
  return r.status === 200 ? t.meepzo.lib.dataOf(r) : null;
}

/** app.automations row of one automation (next post status, target, published_at, keyword_match). */
export async function automationRow(t, a, label) {
  const rows = await t.sql(
    label || `The automation row of "${a.name}"`,
    `SELECT a.public_id, a.status, a.target_scope, a.next_post_status, a.target_instagram_media_id, a.target_starts_at, a.target_ends_at, a.keywords, a.keyword_match, a.trigger_tag, a.published_at
FROM app.automations a WHERE a.public_id = $1`,
    [a.id],
  );
  return rows && rows[0] ? rows[0] : null;
}

/**
 * A broadcast to this one person (her own unique tag as the audience) with a quick-reply message, so the fake gets a
 * brc_…::igm_… payload to tap. start: the automation the button starts. Waits until the broadcast DM came.
 * Returns { id, sent } or null when it could not be made (the check says why).
 */
export async function broadcastTo(t, user, start, { skipInAutomation = true } = {}) {
  const tag = `tib-${word(6)}`;
  await patchContact(t, user, { add_tags: [tag] }, `Tag @${user.username} with her own audience tag ${tag}`);
  const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
  const body = {
    channel_account_id: cha,
    name: `TI ${t.def?.id} broadcast ${word(4)}`,
    conditions: { op: 'and', items: [{ field: 'tags', match: 'any', values: [tag] }] },
    messages: [{ kind: 'quick_replies', wait_minutes: 0, text: `TI ${t.def?.id}: tap to start`, replies: ['Start now'] }],
    start_automation_id: start.id,
    skip_in_automation: skipInAutomation,
  };
  const made = await t.meepzo.call('POST', `${APP}/broadcasts`, { body, idempotent: true });
  if (!t.expect('The broadcast is saved (200)', `${made.status}${made.status !== 200 ? ` ${t.meepzo.lib.brief(made)}` : ''}`, made.status === 200)) return null;
  const id = t.meepzo.lib.dataOf(made)?.id;
  const since = t.lastCallId();
  const sent = await t.meepzo.call('POST', `${APP}/broadcasts/${id}/send`, { body: { mode: 'now' }, idempotent: true });
  if (!t.expect('The broadcast is sent (200)', `${sent.status}${sent.status !== 200 ? ` ${t.meepzo.lib.brief(sent)}` : ''}`, sent.status === 200)) return null;
  const cs = await waitUser(t, user, since, (x) => dmsOf(x).some((c) => c.status === 200 && /brc_/.test(c.request || '')), 150_000);
  const ok = dmsOf(cs).some((c) => c.status === 200 && /brc_/.test(c.request || ''));
  t.expect(`The broadcast DM with a brc_…::igm_… quick reply came to @${user.username}`, statuses(dmsOf(cs)), ok);
  return ok ? { id } : null;
}
