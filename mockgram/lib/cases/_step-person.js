// Helpers for the flow-list groups STEP and PERSON (s-step.js, s-person.js). Not a case file (it starts with "_").
// Uses _flow.js (shared, owned by another agent: not edited here). Everything is read-only on magnozy_ti except
// meepzo-be's normal API (automations, uploads, account settings, tags) through t.meepzo.call.
//
// What is here:
//   call log     sendsTo / waitSends (her B11 messages, sender actions left out), bodyOf, msgOf, recipOf, tplOf,
//                textOf, payloadParts (aut::run::igm), noSenderActions, calledAt
//   database     peek (silent), rows (in the report), waitRows; SQL for runs, planned messages, comment logs,
//                run events, contact, counts, reply state, tracked links, attachments, tag events, comments, media
//   flows        commentAuto / dmAuto (automation on a new post or a unique DM keyword), comment / dm / tap / act2,
//                helloOf (wait for the first DM), lastRun, outRows
//   meepzo-be    upload (png / wav / pdf through POST /api/v1/uploads), accountSettings (save + put back),
//                expectRefusal (409 automation_not_ready with a field reason)
import { readOnlySql } from '../case-report.js';
import { makeAutomation, onEnd, pollSql, requestBodyOf, uniqWord, useSettings } from './_flow.js';

export const APP = '/api/v1/app';
export const idOf = (u) => String(u && typeof u === 'object' ? u.id : u);
export const j = (v) => {
  try {
    return JSON.stringify(v);
  } catch {
    return String(v);
  }
};
export const cut = (v, n = 400) => {
  const s = typeof v === 'string' ? v : j(v);
  return s && s.length > n ? `${s.slice(0, n)}…` : s;
};
export const ms = (v) => (v == null ? null : new Date(v).getTime());
export const secs = (a, b) => (a == null || b == null ? null : Math.round((ms(b) - ms(a)) / 100) / 10);

/* ------------------------------------------------------------------ */
/* the fake's call log                                                  */
/* ------------------------------------------------------------------ */

export const bodyOf = (c) => requestBodyOf(c) || {};
export const isSenderAction = (c) => !!bodyOf(c).sender_action;
/** Her B11 calls (messages and private replies; typing / mark_seen sender actions left out) after a call id. */
export const sendsTo = (t, user, after) => t.calls({ user, code: 'B11', ...(after != null ? { after } : {}) }).filter((c) => !isSenderAction(c));
export const okOnly = (cs) => cs.filter((c) => c.status === 200);
/** Waits until she has n B11 messages (200 only unless ok: false) after a call id; returns them (maybe fewer). */
export async function waitSends(t, user, n, { after, timeout = 120_000, ok = true } = {}) {
  const pick = () => (ok ? okOnly(sendsTo(t, user, after)) : sendsTo(t, user, after));
  const r = await t.waitFor(() => (pick().length >= n ? pick() : null), { timeout, every: 500 });
  return r || pick();
}
export const msgOf = (c) => bodyOf(c).message || {};
export const recipOf = (c) => bodyOf(c).recipient || {};
/** The template payload of a B11 (button / generic), or null. */
export const tplOf = (c) => (msgOf(c).attachment?.type === 'template' ? msgOf(c).attachment.payload || {} : null);
/** The text a B11 carries: message.text, else the button template's text. */
export const textOf = (c) => (msgOf(c).text !== undefined ? msgOf(c).text : tplOf(c)?.text ?? null);
export const isPR = (c) => recipOf(c).comment_id != null;
/** When the call reached the fake (the row is written after the answer: created_at − ms). */
export const calledAt = (c) => Number(c.created_at || 0) - Number(c.ms || 0);
export const PAYLOAD_RE = /^(aut_[^:]+)::(run_[^:]+)::(igm_[^:]+)$/;
export function payloadParts(p) {
  const m = PAYLOAD_RE.exec(String(p ?? ''));
  return m ? { aut: m[1], run: m[2], igm: m[3] } : null;
}
export const callText = (c) => (c ? `#${c.id} ${c.code} ${c.status} ${cut(bodyOf(c), 500)}` : 'none');
export const callsText = (cs) => (cs.length ? cs.map(callText).join(' | ') : 'none');

/** Check: no typing_on / mark_seen sender action went to these people (meepzo-be's automations send none). */
export function noSenderActions(t, users) {
  const list = (Array.isArray(users) ? users : [users]).flatMap((u) => t.calls({ user: u, code: 'B11' }).filter(isSenderAction));
  return t.expect(
    'No typing_on / mark_seen sender action went to her (automations send none: instagram-fast-lane.service.ts:70-71 "Seen after a reply is not sent yet")',
    list.length ? list.map((c) => `#${c.id} ${bodyOf(c).sender_action}`).join(', ') : 'none',
    list.length === 0,
  );
}

/* ------------------------------------------------------------------ */
/* database (read only)                                                 */
/* ------------------------------------------------------------------ */

const RUN_COLS =
  'r.public_id, r.status, r.waiting_for, r.current_step, r.version_numbers, r.last_instagram_event_key, r.cancel_reason, r.trigger_type, r.trigger_instagram_comment_id, r.waiting_since_at, r.started_at, r.ended_at';
export const SQL = {
  runs: `SELECT ${RUN_COLS} FROM app.automation_runs r JOIN app.automations a ON a.id = r.automation_id JOIN app.contacts c ON c.id = r.contact_id
WHERE a.public_id = $1 AND c.instagram_user_id = $2 ORDER BY r.started_at, r.id`,
  out: `SELECT o.public_id, o.message_type, o.message_number, o.message_kind, o.version_number, o.wording_number, o.lane, o.channel, o.status, o.reason, o.asks,
  o.not_before, o.created_at, o.sending_at, o.sent_at, o.instagram_message_id, r.public_id AS run_id
FROM app.instagram_outgoing_messages o JOIN app.automations a ON a.id = o.automation_id JOIN app.contacts c ON c.id = o.contact_id
LEFT JOIN app.automation_runs r ON r.id = o.automation_run_id AND r.started_at = o.automation_run_started_at
WHERE a.public_id = $1 AND c.instagram_user_id = $2 ORDER BY o.id`,
  logs: `SELECT l.id, a.public_id AS automation, l.automation_run_id, l.public_reply_status, l.public_reply_text, l.public_reply_skip_reason, l.public_reply_at,
  l.opening_dm_status, l.follow_status, l.email_status, l.phone_status, l.messages_status, l.hide_status, l.hidden_at, l.hide_skip_reason, l.overall_status, l.ignored_reason
FROM app.automation_comment_logs l LEFT JOIN app.automations a ON a.id = l.automation_id WHERE l.instagram_comment_id = $1 ORDER BY l.id`,
  events: `SELECT e.event_type, e.status, e.created_at FROM app.automation_run_events e
JOIN app.automation_runs r ON r.id = e.automation_run_id AND r.started_at = e.automation_run_started_at WHERE r.public_id = $1 ORDER BY e.id`,
  contact: `SELECT c.public_id, c.username, c.full_name, c.email, c.email_collected_at, c.phone, c.phone_collected_at, c.is_following_account, c.follow_checked_at,
  c.tags, c.opted_out_at, act.last_direct_message_received_at
FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id LEFT JOIN app.contact_activities act ON act.contact_id = c.id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2`,
  counts: `SELECT ac.slot, ac.runs_started, ac.taps, ac.typed_answers, ac.runs_by_version, ac.taps_by_version, ac.typed_by_version
FROM app.automation_counts ac JOIN app.automations a ON a.id = ac.automation_id WHERE a.public_id = $1 ORDER BY ac.slot`,
  replyState: `SELECT s.last_text_number, s.waiting_count, s.box_start FROM app.automation_reply_states s JOIN app.automations a ON a.id = s.automation_id WHERE a.public_id = $1`,
  tracked: `SELECT l.code, l.slot, l.target_url, l.instagram_outgoing_message_public_id, l.automation_run_public_id
FROM app.tracked_links l JOIN app.automations a ON a.id = l.automation_id WHERE a.public_id = $1 ORDER BY l.id`,
  attach: `SELECT x.upload_public_id, x.attachment_id, x.created_at FROM app.instagram_attachments x JOIN app.channel_accounts ca ON ca.id = x.channel_account_id
WHERE ca.provider_account_id = $1 AND x.upload_public_id = ANY($2) ORDER BY x.id`,
  tagEvents: `SELECT e.tag, e.kind, e.source, a.public_id AS source_automation, e.created_at FROM app.contact_tag_events e
JOIN app.contacts c ON c.id = e.contact_id JOIN app.channel_accounts ca ON ca.id = c.channel_account_id LEFT JOIN app.automations a ON a.id = e.source_automation_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 ORDER BY e.id`,
  comment: `SELECT ic.instagram_comment_id, ic.is_hidden, ic.hidden_at, ic.deleted_at FROM app.instagram_comments ic WHERE ic.instagram_comment_id = $1`,
  media: `SELECT m.instagram_media_id, m.published_at FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
WHERE ca.provider_account_id = $1 AND m.unavailable_at IS NULL ORDER BY m.published_at DESC NULLS LAST, m.id DESC LIMIT 5`,
  autoRow: `SELECT a.id AS internal_id, a.public_id, a.status FROM app.automations a WHERE a.public_id = $1`,
};
const LABELS = {
  runs: 'Her runs (app.automation_runs)',
  out: 'Messages meepzo-be planned for her (app.instagram_outgoing_messages)',
  logs: 'Comment log rows (app.automation_comment_logs)',
  events: 'Run events (app.automation_run_events)',
  contact: 'Her contact (app.contacts + app.contact_activities)',
  counts: 'Automation counts (app.automation_counts)',
  replyState: 'Reply state (app.automation_reply_states)',
  tracked: 'Tracked links (app.tracked_links)',
  attach: 'Uploaded attachments (app.instagram_attachments)',
  tagEvents: 'Tag events (app.contact_tag_events)',
  comment: 'The comment (app.instagram_comments)',
  media: 'Stored posts (app.instagram_media), newest first',
  autoRow: 'The automation row',
};

/** One read-only query, not kept in the report. Returns rows ([] on an error). */
export async function peek(t, which, params) {
  const r = await readOnlySql(SQL[which] || which, params, { env: t.env });
  return r.rows || [];
}
/** One read-only query kept in the report (label). Returns rows ([] on an error). */
export async function rows(t, which, params, label) {
  return (await t.sql(label || LABELS[which] || which, SQL[which] || which, params)) || [];
}
/** Polls until until(rows) is true (or the time is up), then reads once more into the report. */
export async function waitRows(t, which, params, until, { timeout = 60_000, every = 1000, label } = {}) {
  if (until) await pollSql(t, SQL[which] || which, params, until, { timeout, every });
  return rows(t, which, params, label);
}

/** Her last run of this automation (waits for until(run), default: any run). */
export async function lastRun(t, a, u, until, { timeout = 60_000, label } = {}) {
  const rs = await waitRows(t, 'runs', [a.id, idOf(u)], (r) => r.length > 0 && (!until || until(r[r.length - 1], r)), { timeout, label });
  return rs[rs.length - 1] || null;
}
/** Her planned messages of this automation (waits for until(rows)). */
export function outRows(t, a, u, until, { timeout = 60_000, label } = {}) {
  return waitRows(t, 'out', [a.id, idOf(u)], until, { timeout, label });
}
export const ofType = (rs, type) => rs.filter((o) => o.message_type === type);
export const outText = (rs) =>
  rs.map((o) => `${o.message_type}${o.message_number ? `#${o.message_number}` : ''} ${o.lane || '-'}/${o.channel || '-'} ${o.status}${o.reason ? `·${o.reason}` : ''}`).join(' | ') || 'none';
export const runText = (r) =>
  r ? `${r.status}${r.waiting_for ? ` · waits ${r.waiting_for}` : ''}${r.cancel_reason ? ` · ${r.cancel_reason}` : ''} · step ${r.current_step} · versions ${j(r.version_numbers)}` : 'no run';
export const contactOf = async (t, u, label) => (await rows(t, 'contact', [String(t.accountUserId), idOf(u)], label))[0] || null;
export const peekContact = async (t, u) => (await peek(t, 'contact', [String(t.accountUserId), idOf(u)]))[0] || null;
export async function runEvents(t, runId, until, { timeout = 30_000, label } = {}) {
  return waitRows(t, 'events', [runId], until, { timeout, label });
}

/* ------------------------------------------------------------------ */
/* flows                                                                */
/* ------------------------------------------------------------------ */

/*
 * meepzo-be answers 409 "The resource is busy right now. Please retry in a moment." (errors:resourceBusy: a Postgres
 * deadlock / serialization failure / lock_timeout, shared/middlewares/core/error-handler.middleware.ts:604-605, 731-733)
 * when many lanes save at once. _flow.js goLive only retries its 10 s cooldown, so these helpers retry "busy" too.
 */
const BUSY_RE = /resource is busy|resourceBusy|retry in a moment/i;
const COOLDOWN_RE = /cooldown|too_soon|state_change/i;
export const isBusy = (r) => r?.status === 409 && BUSY_RE.test(r.text || '');
/** One meepzo-be API call that is tried again (up to tries) while meepzo-be answers 409 busy. */
export async function callRetry(t, method, path, opts = {}, tries = 8) {
  let r;
  for (let i = 0; i < tries; i++) {
    r = await t.meepzo.call(method, path, opts);
    if (!isBusy(r)) return r;
    const wait = 1500 + Math.floor(Math.random() * 3000);
    t.log(`${method} ${path.split('?')[0]}: 409 busy (${i + 1}/${tries}), try again in ${wait} ms`);
    await t.sleep(wait);
  }
  return r;
}
/** POST …/go-live, tried again on 409 busy and on the 10 s state-change cooldown. */
export async function goLiveRetry(t, id, tries = 10) {
  let r;
  for (let i = 0; i < tries; i++) {
    r = await t.meepzo.call('POST', `${APP}/automations/${id}/go-live`, { idempotent: true });
    const cool = r.status !== 200 && COOLDOWN_RE.test(r.text || '');
    if (r.status === 200 || (!isBusy(r) && !cool)) return r;
    const wait = cool ? 11_000 : 1500 + Math.floor(Math.random() * 3000);
    t.log(`go-live ${id}: ${cool ? 'cooldown' : '409 busy'} (${i + 1}/${tries}), try again in ${wait} ms`);
    await t.sleep(wait);
  }
  return r;
}
/**
 * makeAutomation (_flow.js) with "busy" retries: the save is tried again on 409 busy, then go-live through goLiveRetry.
 * Same spec and result shape as makeAutomation (live: false and allowFail work the same).
 */
export async function liveAuto(t, spec = {}) {
  const lib = t.meepzo.lib;
  let a;
  for (let i = 0; i < 8; i++) {
    a = await makeAutomation(t, { ...spec, live: false, allowFail: true });
    if (a.ok || !isBusy(a.created)) break;
    t.log(`automation save: 409 busy (${i + 1}/8), try again`);
    await t.sleep(1500 + Math.floor(Math.random() * 3000));
  }
  if (!a.ok) {
    if (spec.allowFail) return a;
    const plan = lib.planRefusal(a.created);
    if (plan) t.notPossible(`Needs your yes: database change (the demo team's plan lacks ${plan.feature})`);
    t.must(`The automation "${a.name}" is saved`, lib.brief(a.created).slice(0, 300), false);
  }
  onEnd(t, async () => {
    // _flow.js stopAutomation does not retry "busy": delete again here (404 = already gone).
    for (let i = 0; i < 6; i++) {
      const r = await t.meepzo.call('DELETE', `${APP}/automations/${a.id}`).catch((e) => ({ status: 0, text: e.message }));
      if (r.status < 300 || r.status === 404 || (!isBusy(r) && !COOLDOWN_RE.test(r.text || ''))) return;
      await t.sleep(COOLDOWN_RE.test(r.text || '') ? 11_000 : 2000);
    }
  });
  if (spec.live === false) return a;
  const live = await goLiveRetry(t, a.id);
  a.goLive = live;
  if (live.status !== 200) {
    if (spec.allowFail) return { ...a, ok: false };
    const plan = lib.planRefusal(live);
    if (plan) t.notPossible(`Needs your yes: database change (the demo team's plan lacks ${plan.feature})`);
    t.must(`The automation "${a.name}" goes live`, lib.brief(live).slice(0, 300), false);
  }
  a.automation = lib.dataOf(live) || a.automation;
  a.live = true;
  a.ok = true;
  return a;
}

/** A live comment automation on a new post with a keyword unique to this run. Returns { a, kw, post }. */
export async function commentAuto(t, spec = {}, note) {
  const kw = spec.keywords?.[0] || uniqWord(t, 'k');
  const post = spec.post || t.post({ keyword: kw });
  const a = await liveAuto(t, { trigger: 'comment', keywords: [kw], ...spec, post });
  if (note !== false) useSettings(t, a, note);
  return { a, kw, post };
}
/** A live dm_keyword automation with a keyword unique to this run. Returns { a, kw }. */
export async function dmAuto(t, spec = {}, note) {
  const kw = spec.keywords?.[0] || uniqWord(t, 'k');
  const a = await liveAuto(t, { trigger: 'dm_keyword', keywords: [kw], ...spec });
  if (note !== false) useSettings(t, a, note);
  return { a, kw };
}
/** A fake action whose webhook must be taken (200). Returns the act result + after (the call id before it). */
export async function act2(t, type, fields, what) {
  const after = t.lastCallId();
  const r = await t.act(type, fields);
  t.must(`${what || type}: meepzo-be took the webhook (200)`, `${r.status ?? r.why ?? 'no answer'}`, r.status === 200);
  return { ...r, after };
}
export const comment = (t, u, f, text) => act2(t, 'comment', { user: u, post_id: f.post.id, text: text || f.kw }, `She comments "${text || f.kw}"`);
export const dm = (t, u, text) => act2(t, 'dm', { user: u, text }, `She DMs "${text}"`);
export const tap = (t, u, opts = {}, what) => act2(t, 'tap', { user: u, ...opts }, what || `She taps ${opts.title ? `"${opts.title}"` : 'the button'}`);
/** Waits for her first B11 (200) after a call id; must come. */
export async function firstDm(t, u, after, what = 'The first DM came (B11 200)', timeout = 240_000) {
  const cs = await waitSends(t, u, 1, { after, timeout });
  t.must(what, callsText(sendsTo(t, u, after)), cs.length >= 1);
  return cs[0];
}
/** Waits for her n-th B11 (200) after a call id; must come. Returns that call. */
export async function nthDm(t, u, after, n, what, timeout = 120_000) {
  const cs = await waitSends(t, u, n, { after, timeout });
  t.must(what || `DM ${n} came (B11 200)`, callsText(sendsTo(t, u, after)), cs.length >= n);
  return cs[n - 1];
}
/** Waits ms, then returns her B11 messages after a call id (for "nothing more came" checks). */
export async function quietSends(t, u, after, waitMs = 8000) {
  await t.sleep(waitMs);
  return sendsTo(t, u, after);
}
/** The app's last chat message with buttons to her (the fake's stored DM: id = Meta's mid). */
export const lastButtonMsg = (t, u) => t.messages({ user: u, from: 'app' }).filter((m) => m.kind === 'button').pop() || null;
/** Webhook event row of one key on this lane's account, after meepzo-be handled it. */
export async function eventRow(t, key, label) {
  const sql = `SELECT e.event_kind, e.event_key, e.status, e.skip_reason, e.ignored_reason, e.error_message, e.processed_at FROM app.instagram_webhook_events e
WHERE e.instagram_user_id = $1 AND e.event_key = $2 ORDER BY e.created_at, e.id`;
  await pollSql(t, sql, [String(t.accountUserId), key], (r) => r.length > 0 && !['received', 'queued'].includes(r[r.length - 1].status), { timeout: 45_000, every: 1000 });
  const rs = (await t.sql(label || `Webhook event ${key}`, sql, [String(t.accountUserId), key])) || [];
  return rs[rs.length - 1] || null;
}

/* ------------------------------------------------------------------ */
/* meepzo-be: uploads, account settings, refusals                       */
/* ------------------------------------------------------------------ */

const PNG_1x1 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNkYPhfDwAChwGA60e6kgAAAABJRU5ErkJggg==';
function wavBytes() {
  const rate = 8000;
  const n = rate; // 1 s, 8-bit mono silence
  const b = Buffer.alloc(44 + n, 0x80);
  b.write('RIFF', 0);
  b.writeUInt32LE(36 + n, 4);
  b.write('WAVE', 8);
  b.write('fmt ', 12);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24);
  b.writeUInt32LE(rate, 28);
  b.writeUInt16LE(1, 32);
  b.writeUInt16LE(8, 34);
  b.write('data', 36);
  b.writeUInt32LE(n, 40);
  return b;
}
const pdfBytes = () => Buffer.from('%PDF-1.4\n1 0 obj << /Type /Catalog /Pages 2 0 R >> endobj\n2 0 obj << /Type /Pages /Kids [] /Count 0 >> endobj\ntrailer << /Root 1 0 R >>\n%%EOF\n', 'utf8');
export const FILES = {
  image: { contentType: 'image/png', name: 'ti-picture.png', bytes: () => Buffer.from(PNG_1x1, 'base64') },
  audio: { contentType: 'audio/wav', name: 'ti-voice.wav', bytes: wavBytes },
  file: { contentType: 'application/pdf', name: 'ti-file.pdf', bytes: pdfBytes },
};

/** The demo team's organization public id (uploads need it). */
export async function orgId(t) {
  if (t._spOrg) return t._spOrg;
  const r = await callRetry(t, 'GET', '/api/v1/auth/me/context');
  t._spOrg = t.meepzo.lib.dataOf(r)?.active_organization?.id || null;
  return t._spOrg;
}

/**
 * Uploads one message file through meepzo-be's normal routes (POST /api/v1/uploads → the storage form → confirm).
 * kind: image | audio | file. Returns the upl_… id. Fails the case (must) when a step is refused.
 */
export async function upload(t, kind) {
  const f = FILES[kind];
  const bytes = f.bytes();
  const org = await orgId(t);
  t.must('The demo team\'s organization id is known (for uploads)', org || 'none', !!org);
  const r = await callRetry(t, 'POST', '/api/v1/uploads', {
    body: { purpose: 'message-media', for: 'organization', organization_id: org, content_type: f.contentType, file_name: f.name, file_size: bytes.length },
    idempotent: true,
  });
  const d = t.meepzo.lib.dataOf(r) || {};
  t.must(`Upload ${kind} (${f.contentType}) is offered (POST /api/v1/uploads 200)`, `${r.status} ${cut(r.text, 200)}`, (r.status === 200 || r.status === 201) && !!d.id);
  let put;
  try {
    if (d.upload_method === 'PUT') put = await fetch(d.upload_url, { method: 'PUT', headers: d.headers || {}, body: bytes });
    else {
      const fd = new FormData();
      for (const [k, v] of Object.entries(d.fields || {})) fd.append(k, v);
      fd.append('file', new Blob([bytes], { type: f.contentType }), f.name);
      put = await fetch(d.upload_url, { method: 'POST', body: fd });
    }
  } catch (e) {
    t.must(`The ${kind} file reached the storage`, e.message, false);
  }
  t.must(`The ${kind} file reached the storage (${d.upload_method} ${put.status})`, `${put.status}`, put.status >= 200 && put.status < 300);
  const c = await callRetry(t, 'POST', `/api/v1/uploads/${d.id}/confirm`, { idempotent: true });
  t.must(`Upload ${kind} confirmed (200, UPLOADED)`, `${c.status} ${cut(c.text, 200)}`, c.status === 200);
  t.log(`upload ${kind}: ${d.id}`);
  return d.id;
}

/** Changes this lane's account settings (PATCH …/settings) and puts the old values back when the case ends. */
export async function accountSettings(t, patch) {
  const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
  const cols = Object.keys(patch);
  const old = await t.sql(
    'The account settings before the change',
    `SELECT ${cols.map((c) => `s.${c}`).join(', ')} FROM app.instagram_account_settings s JOIN app.channel_accounts ca ON ca.id = s.channel_account_id WHERE ca.provider_account_id = $1`,
    [String(t.accountUserId)],
  );
  const back = {};
  for (const c of cols) {
    const v = old && old[0] ? old[0][c] : undefined;
    back[c] = v === undefined ? (Array.isArray(patch[c]) ? [] : null) : v;
  }
  onEnd(t, async () => {
    const r = await callRetry(t, 'PATCH', `${APP}/social/instagram/accounts/${cha}/settings`, { body: back });
    t.log(`account settings put back ${j(back)} → ${r.status}`);
  });
  const r = await callRetry(t, 'PATCH', `${APP}/social/instagram/accounts/${cha}/settings`, { body: patch });
  t.must(`Account settings ${j(patch)} saved (200)`, `${r.status}${r.status !== 200 ? ` ${cut(r.text, 200)}` : ''}`, r.status === 200);
  return { cha, back };
}

/** The error parts of a meepzo-be answer: { status, reason, errors: [{field, reason}] }. */
export function errorOf(r) {
  const e = r?.json?.error || {};
  return { status: r?.status, reason: e.reason || e.code || null, errors: (e.errors || []).map((x) => ({ field: String(x.field || ''), reason: x.reason || x.code || x.message || null })) };
}
/** Check: a refusal with this status and (optional) top reason, and one error of this field + reason. */
export function expectRefusal(t, label, r, { status, reason, field, fieldReason }) {
  const e = errorOf(r);
  const hit = e.errors.find((x) => (!field || x.field === field || x.field.startsWith(field)) && (!fieldReason || x.reason === fieldReason));
  const ok = (!status || e.status === status) && (!reason || e.reason === reason) && (!field && !fieldReason ? true : !!hit);
  return t.expect(label, `${e.status} ${e.reason || ''} ${j(e.errors)}`.slice(0, 600), ok);
}

/** The steps object of an automation as meepzo-be stores it now (GET /automations/:id). */
export async function readSteps(t, a) {
  const r = await t.meepzo.call('GET', `${APP}/automations/${a.id}`);
  return t.meepzo.lib.dataOf(r)?.steps || null;
}
/** PATCH one automation (live edit). Returns the answer. */
export function patchAutomation(t, a, body) {
  return t.meepzo.call('PATCH', `${APP}/automations/${a.id}`, { body, idempotent: true });
}
