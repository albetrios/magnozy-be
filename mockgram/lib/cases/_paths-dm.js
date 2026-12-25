// PDM path engine (14 Dec 2026): the same 8 person paths for each of the 7 DM ways to start a run.
// s-pdm.js builds the 56 cases S-PDM-01…56 from WAYS × PATHS (id = way index × 8 + path number).
// Owned by the PDM agent. Uses _flow.js / _helpers.js read-only (never edit those here).
//
// Every case makes its own automation (unique name, keyword, starter question, ref code or fake ad), deleted at the
// end by makeAutomation's cleanup. A DM to the person is a B11 call with status 200 that is not a sender_action
// (mark_seen / typing are on for the Studio plan). The kind of a DM is read from its text (kindOf).
import { MIN, EVENT_COLS, FLOW_TEXT, uniqWord, makeAutomation, goLive, stopAutomation, useSettings, newAd, dmDelivery, signedPost, logMark, expectLog, pollSql, waitSql, expectFields } from './_flow.js';
import { toRecipientId } from './_helpers.js';

const APP = '/api/v1/app';

/**
 * makeAutomation, but robust to a busy test copy (setup only, not what the cases test): go-live answered
 * 409 "The resource is busy right now. Please retry in a moment." when many cases ran at once (14 Dec), so it is
 * tried again up to 6 times, 10 s apart. A second delete try is added at the end (the first one can meet a 503
 * event_loop_overload and leave the automation live, where it would catch other cases' events).
 */
async function makeLive(t, spec) {
  const lib = t.meepzo.lib;
  const a = await makeAutomation(t, { ...spec, allowFail: true });
  if (a.id) {
    onEndDeleteAgain(t, a.id);
  } else {
    if (lib.planRefusal(a.created)) t.notPossible(`Needs your yes: database change (the demo team's plan lacks ${lib.planRefusal(a.created).feature})`);
    t.must(`The automation "${a.name}" is saved`, lib.brief(a.created).slice(0, 300), false);
  }
  if (a.ok) return a;
  let live = a.goLive;
  for (let i = 0; i < 6 && live && live.status === 409 && /busy|retry in a moment/i.test(live.text || ''); i++) {
    t.log(`go-live of "${a.name}" answered 409 busy; trying again in 10 s (${i + 1}/6)`);
    await t.sleep(10_000);
    live = await goLive(t, a.id);
  }
  if (!live || live.status !== 200) {
    const plan = live && lib.planRefusal(live);
    if (plan) t.notPossible(`Needs your yes: database change (the demo team's plan lacks ${plan.feature})`);
    t.must(`The automation "${a.name}" goes live`, live ? lib.brief(live).slice(0, 300) : 'no answer', false);
  }
  return { ...a, goLive: live, automation: lib.dataOf(live) || a.automation, live: true, ok: true };
}

/** At the case end: delete the automation again until meepzo-be answers 204 / 404 (3 tries, 5 s apart). */
function onEndDeleteAgain(t, id) {
  t.onEnd(async () => {
    for (let i = 0; i < 3; i++) {
      const r = await t.meepzo.call('DELETE', `${APP}/automations/${id}`).catch((e) => ({ status: 0, text: e.message }));
      if (r.status === 204 || r.status === 404 || r.status === 200) return;
      t.log(`delete of automation ${id} at the end answered ${r.status}; trying again in 5 s`);
      await new Promise((res) => setTimeout(res, 5000));
    }
  });
}

const BUTTON = 'Send me the link';
const EMAILS = ['Please share your email to continue!', 'What is your email address?'];
const LINK = { title: 'Open the link', url: 'https://example.com/pdm' };
const GOOD_EMAIL = 'test@example.com';

/**
 * The 7 DM ways (list order). trigger = meepzo-be trigger_type; trig = the TRIG test that proves this way starts a
 * run (relatedTo); kind = meepzo-be's event_kind of the start; restarts = the same start after a stop word clears the
 * opt-out (automation-run.service.ts handleMessage isRestart for a dm_keyword keyword, handleTap isRestart for
 * starter_question / ref_link); again = what "Finishes, then starts again" checks; prefix = the once key's prefix
 * (automation-run-step.util.ts buildOnceKey).
 */
export const WAYS = [
  { label: 'DM keyword', trigger: 'dm_keyword', trig: 'S-TRIG-07', kind: 'message', restarts: true, again: 'day', prefix: 'dm' },
  { label: 'First DM', trigger: 'first_message', trig: 'S-TRIG-08', kind: 'message', restarts: false, again: 'first', prefix: 'first' },
  { label: 'Shared post', trigger: 'shared_post', trig: 'S-TRIG-09', kind: 'shared_post', restarts: false, again: 'post', prefix: 'share' },
  { label: 'Starter question', trigger: 'starter_question', trig: 'S-TRIG-10', kind: 'ice_breaker', restarts: true, again: 'day', prefix: 'starter' },
  { label: 'ig.me link', trigger: 'ref_link', trig: 'S-TRIG-11', kind: 'referral', restarts: true, again: 'day', prefix: 'ref' },
  { label: 'Default reply', trigger: 'default_reply', trig: 'S-TRIG-12', kind: 'message', restarts: false, again: 'default', prefix: 'default' },
  { label: 'Ad message', trigger: 'ad_message', trig: 'S-TRIG-14', kind: 'referral', restarts: false, again: 'ad', prefix: 'ad' },
];

/* ------------------------------------------------------------------ */
/* Small tools                                                         */
/* ------------------------------------------------------------------ */

const timeOf = (v) => (v == null ? null : new Date(v).getTime());
const bodyText = (c) => {
  const x = String(c?.request || '');
  const i = x.indexOf('\n\n');
  return (i >= 0 ? x.slice(i + 2) : x).replace(/\s+/g, ' ').slice(0, 220);
};

/** Every DM to her after a call id: B11, 200, not a sender_action. */
export function dmsTo(t, u, after) {
  return t.calls({ user: u, code: 'B11', after }).filter((c) => c.direction === 'from_app' && c.status === 200 && !/"sender_action"/.test(c.request || ''));
}

/** What one DM is (by its text): hello (also the reminder), follow, email, msg1, msg2, other. */
export function kindOf(s, c) {
  const r = String(c?.request || '');
  if (s.texts.msg2 && r.includes(s.texts.msg2)) return 'msg2';
  if (s.texts.msg1 && r.includes(s.texts.msg1)) return 'msg1';
  if (EMAILS.some((w) => r.includes(w))) return 'email';
  if (r.includes(FLOW_TEXT.following) || r.includes(FLOW_TEXT.follow)) return 'follow';
  if (s.texts.hello && r.includes(s.texts.hello)) return 'hello';
  return 'other';
}
const wordingOf = (c) => EMAILS.findIndex((w) => String(c?.request || '').includes(w));
const kindsText = (s, cs) => cs.map((c) => `#${c.id} ${kindOf(s, c)}`).join(', ') || 'none';

/** The first DM of this kind (or any DM when kind is null) after a call id, or null after the timeout. */
async function waitDm(t, s, u, after, kind, timeout = 90_000) {
  const v = await t.waitFor(() => dmsTo(t, u, after).find((c) => !kind || kindOf(s, c) === kind) || null, { timeout, every: 500 });
  return v || null;
}

/** The fake's row of the hello in her chat (its id is Meta's mid; a tap on it is the "old" hello button). */
function helloMessage(t, s, u) {
  const rows = t.ctx.db.prepare("SELECT * FROM messages WHERE user_id = ? AND sender = 'app' AND kind = 'button' ORDER BY created_at, rowid").all(String(u.id));
  return rows.find((m) => String(m.text || '').includes(s.texts.hello)) || rows[0] || null;
}

/* ------------------------------------------------------------------ */
/* Database (read only, magnozy_ti)                                     */
/* ------------------------------------------------------------------ */

const SQL = {
  runs: `SELECT a.name AS automation, r.trigger_type, r.status, r.current_step, r.waiting_for, r.cancel_reason, r.once_key, r.direct_message_sent_at,
  r.waiting_since_at, r.started_at, r.completed_at, r.cancelled_at
FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id JOIN app.automations a ON a.id = r.automation_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 ORDER BY r.started_at, r.id`,
  out: `SELECT o.message_type, o.message_number, o.wording_number, o.channel, o.status, o.reason, o.asks, o.not_before, o.sent_at, o.created_at
FROM app.instagram_outgoing_messages o JOIN app.contacts c ON c.id = o.contact_id JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 ORDER BY o.id`,
  contact: `SELECT c.email, c.tags, c.opted_out_at, c.is_following_account, c.came_in_via, act.first_message_at, act.ad_conversation_started_at, act.last_direct_message_received_at
FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
LEFT JOIN app.contact_activities act ON act.contact_id = c.id AND act.organization_id = c.organization_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND c.deleted_at IS NULL ORDER BY c.id DESC LIMIT 1`,
  helloTapped: `SELECT ev.event_type, ev.status, ev.created_at
FROM app.automation_run_events ev JOIN app.automation_runs r ON r.id = ev.automation_run_id AND r.started_at = ev.automation_run_started_at
JOIN app.contacts c ON c.id = r.contact_id JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND ev.event_type = 'hello_tapped' ORDER BY ev.id`,
  counts: `SELECT coalesce(sum(ac.runs_started), 0)::int AS runs_started, coalesce(sum(ac.taps), 0)::int AS taps, coalesce(sum(ac.typed_answers), 0)::int AS typed_answers,
  coalesce(sum(ac.followers_gained), 0)::int AS followers_gained, coalesce(sum(ac.messages_sent), 0)::int AS messages_sent
FROM app.automation_counts ac JOIN app.automations a ON a.id = ac.automation_id WHERE a.name = $1`,
};

/** A query about her ($1 account, $2 her Instagram id): waits for until(rows) first (polls every `every` ms), then once in the report. */
async function herRows(t, sql, u, label, until, { timeout = 30_000, every = 1500 } = {}) {
  const params = [String(t.accountUserId), String(u.id)];
  if (until) await pollSql(t, sql, params, until, { timeout, every });
  return (await t.sql(label, sql, params)) || [];
}
const runsOfHer = (t, u, label, until, opts) => herRows(t, SQL.runs, u, label, until, opts);
const outOfHer = (t, u, label, until, opts) => herRows(t, SQL.out, u, label, until, opts);
async function contactOfHer(t, u, label, until, opts) {
  const rows = await herRows(t, SQL.contact, u, label, until, opts);
  return rows[0] || null;
}
async function countsOf(t, a, label, until) {
  if (until) await pollSql(t, SQL.counts, [a.name], until, { timeout: 30_000 });
  return ((await t.sql(label, SQL.counts, [a.name])) || [])[0] || null;
}

const runsLine = (rows) =>
  (rows || []).map((r) => `${String(r.automation).replace(/^TI /, '')}: ${r.trigger_type} ${r.status}${r.waiting_for ? `/${r.waiting_for}` : ''}${r.cancel_reason ? `/${r.cancel_reason}` : ''}${r.once_key ? ` once ${r.once_key}` : ''}`).join(' | ') || 'no run';
const outLine = (rows) => (rows || []).map((o) => `${o.message_type}${o.message_number ? `#${o.message_number}` : ''} ${o.status}${o.reason ? `/${o.reason}` : ''}`).join(', ') || 'none';
const evLine = (e) => (e ? `${e.event_kind} ${e.status}${e.ignored_reason ? ` ignored=${e.ignored_reason}` : ' (no ignored_reason)'}` : 'no event row');
const mine = (rows, a) => (rows || []).filter((r) => r.automation === a.name);

/** The event row of a start (by its key, or the first event of that kind of hers since the start), once processed. */
async function eventOf(t, u, st, label) {
  const done = (rows) => rows.length > 0 && rows.every((e) => e.processed_at != null || ['skipped', 'failed'].includes(e.status));
  if (st.key) {
    const rows = await waitSql(t, label, `SELECT ${EVENT_COLS} FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.event_key = $2 ORDER BY e.id`, [String(t.accountUserId), st.key], done, { timeout: 45_000 });
    return rows?.[0] || null;
  }
  const rows = await waitSql(
    t,
    label,
    `SELECT ${EVENT_COLS} FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.contact_instagram_user_id = $2 AND e.event_kind = $3 AND e.created_at >= $4::timestamptz ORDER BY e.id`,
    [String(t.accountUserId), String(u.id), st.kind, st.since],
    done,
    { timeout: 45_000 },
  );
  return rows?.[0] || null;
}

/** The team's time zone (tenancy.organizations.timezone) — the once keys use its day. */
async function orgTimeZone(t) {
  const rows = await pollSql(t, 'SELECT o.timezone FROM tenancy.organizations o JOIN app.channel_accounts ca ON ca.organization_id = o.id WHERE ca.provider_account_id = $1 LIMIT 1', [String(t.accountUserId)], null, { timeout: 5000 });
  return rows?.[0]?.timezone || 'Asia/Kolkata';
}
/** YYYY-MM-DD of a time in a time zone. */
export const dayIn = (tz, ms) => new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(ms));
/** The first minute of the next day in that time zone (ms, within one minute after its midnight). */
export function nextMidnight(tz, ms) {
  const d0 = dayIn(tz, ms);
  let x = ms;
  while (dayIn(tz, x) === d0) x += 15 * MIN;
  while (dayIn(tz, x - MIN) !== d0) x -= MIN;
  return x;
}

/* ------------------------------------------------------------------ */
/* Setup and start                                                     */
/* ------------------------------------------------------------------ */

function noteOf(s) {
  const w = s.way.trigger;
  const parts = [];
  if (w === 'dm_keyword') parts.push(`keyword "${s.kw}" (unique to this run) instead of "price": the base automation "TI DM price" owns "price"; she DMs "${s.kw}?"`);
  if (w === 'first_message') parts.push('the only first_message automation on the account; she DMs "hi" from a new sender');
  if (w === 'shared_post') parts.push(`scope any (no keyword); she shares post ${s.post.id}`);
  if (w === 'starter_question') parts.push(`question "${s.question}" (unique) instead of "What is the price?"; she taps it once meepzo-be set it (B15)`);
  if (w === 'ref_link') parts.push(`ref_code "${s.ref}" (unique) instead of "spring"; she opens the chat from the link (top-level referral)`);
  if (w === 'default_reply') parts.push('default_reply_mode once_a_day; she DMs "hello there" (matches no keyword)');
  if (w === 'ad_message') parts.push(`a new fake ad ${s.ad.id} (ad_id X); she DMs from the ad (message + referral.ad_id)`);
  parts.push(`hello "${s.texts.hello}" with the button "${BUTTON}" (next)${s.path.nudge ? ', hello.nudge on (one reminder 60 min after the hello)' : ''}`);
  if (s.path.n === 7) parts.push('hello.nudge on so a message is waiting when she types STOP (to check it is skipped)');
  parts.push(`follow step; email step with 2 wordings; message 1 at once (link button), message 2 after 1 min; tag ${s.tag}`);
  return parts.join(' · ');
}

/** Makes this case's automation (live; deleted at the end) and returns the case's state s. */
export async function setupWay(t, way, path) {
  const id = t.def?.id || 'S-PDM';
  const s = {
    way,
    path,
    id,
    texts: { hello: `Hi! Want the free link? [${id}]`, msg1: `Here is your link! [${id}]`, msg2: `One more tip for you [${id}]` },
    tag: `ti-${uniqWord(t, 'tag')}`.slice(0, 40).toLowerCase(),
  };
  const spec = {
    trigger: way.trigger,
    label: `PDM path ${path.n}`,
    hello: { text: s.texts.hello, button: BUTTON, nudge: !!path.nudge },
    follow: true,
    email: EMAILS,
    messages: [{ text: s.texts.msg1, buttons: [LINK] }, { text: s.texts.msg2, wait_minutes: 1 }],
    tags: [s.tag],
    likePerson: false,
  };
  if (way.trigger === 'dm_keyword') {
    s.kw = uniqWord(t, 'kw').toLowerCase();
    spec.keywords = [s.kw];
  }
  if (way.trigger === 'shared_post') {
    s.post = t.post({ keyword: '' });
    spec.keywords = [];
    spec.scope = 'any';
  }
  if (way.trigger === 'starter_question') {
    s.question = `TI ${id} how does it work? ${uniqWord(t)}`.slice(0, 80);
    spec.starters = [s.question];
  }
  if (way.trigger === 'ref_link') {
    s.ref = `ti_${uniqWord(t, 'ref')}`.slice(0, 60).toLowerCase();
    spec.ref = s.ref;
  }
  if (way.trigger === 'default_reply') spec.defaultMode = 'once_a_day';
  if (way.trigger === 'ad_message') {
    s.ad = await newAd(t, t.post({ keyword: '' }));
    spec.adId = String(s.ad.id);
  }
  t.step(`make the ${way.label} automation (hello, follow, email, 2 messages, tag)`);
  s.a = await makeLive(t, spec);
  s.note = noteOf(s);
  useSettings(t, s.a, s.note);
  if (way.trigger === 'starter_question') await waitStarterSet(t, s);
  return s;
}

/** The starter questions on the fake account now (what meepzo-be's last B15 messenger_profile call set). */
function starterCtas(t) {
  try {
    const sets = JSON.parse(t.ctx.account()?.ice_breakers || '[]');
    return (Array.isArray(sets) ? sets : []).flatMap((x) => (Array.isArray(x.call_to_actions) ? x.call_to_actions : []));
  } catch {
    return [];
  }
}

/** Waits until meepzo-be set this case's starter question on the account (B15): a tap before that starts nothing. */
async function waitStarterSet(t, s, timeout = 60_000) {
  const isSet = () => starterCtas(t).some((c) => String(c.question || '').toLowerCase() === s.question.toLowerCase() && String(c.payload || '').startsWith('starter:'));
  t.step('wait until meepzo-be sets the starter question on the account (B15 messenger_profile)');
  const ok = !!(await t.waitFor(() => isSet() || null, { timeout, every: 1000 }));
  t.must('meepzo-be set the starter question before the tap (B15 messenger_profile)', ok ? 'set' : `not set in ${timeout / 1000} s; questions now: ${starterCtas(t).map((c) => c.question).join(' | ') || 'none'}`, ok);
}

/**
 * She starts it (the way's own user action). opts: atMs (Meta's event time), post (shared_post: another post),
 * text (first_message / default_reply / ad text). Returns { r, key (event key, or null for a referral), kind, since, after }.
 */
export async function startOnce(t, s, u, { atMs, post, text } = {}) {
  const extra = atMs ? { at_ms: atMs } : {};
  const since = new Date(Date.now() - 1500).toISOString();
  const after = t.lastCallId();
  let r;
  let key = null;
  switch (s.way.trigger) {
    case 'dm_keyword':
      r = await t.act('dm', { user: u, text: text || `${s.kw}?`, ...extra });
      key = `message:${r.message_id}`;
      break;
    case 'first_message':
      r = await t.act('dm', { user: u, text: text || 'hi', ...extra });
      key = `message:${r.message_id}`;
      break;
    case 'default_reply':
      r = await t.act('dm', { user: u, text: text || 'hello there', ...extra });
      key = `message:${r.message_id}`;
      break;
    case 'shared_post':
      r = await t.act('share_post', { user: u, post_id: (post || s.post).id, ...extra });
      key = `message:${r.message_id}`;
      break;
    case 'starter_question':
      r = await t.act('starter_tap', { user: u, question: s.question, ...extra });
      key = `postback:${r.message_id}`;
      t.expect('The tap carries the payload meepzo-be set (starter question set by meepzo-be)', r.set_by_meepzo ? 'yes' : 'no: the question was not on the account', r.set_by_meepzo === true);
      break;
    case 'ref_link':
      r = await t.act('ref_open', { user: u, ref: s.ref, ...extra });
      break;
    case 'ad_message':
      r = await t.act('ad_dm', { user: u, ad_id: s.ad.id, text: text || 'hi from the ad', ...extra });
      // A message carrying a referral is saved as event_kind referral, key referral:<sender>:<time>:<hash>
      // (instagram-webhook-event-classifier.util.ts:239-259, 334-339), not message:<mid>: found by kind + time.
      key = null;
      break;
    default:
      throw new Error(`Unknown way ${s.way.trigger}`);
  }
  t.expect(`meepzo-be answered the start webhook with 200 (${s.way.label})`, r?.status ?? 'none', r?.status === 200);
  return { r, key, kind: s.way.kind, since, after };
}

/** Waits for the hello (must) and checks it is a direct DM with the postback button. */
async function expectHello(t, s, u, after, label = 'The hello DM came') {
  const c = await waitDm(t, s, u, after, 'hello', 90_000);
  t.must(`${label} (B11 200 with the "${BUTTON}" button)`, c ? `#${c.id} ${bodyText(c)}` : `none in 90 s; DMs: ${kindsText(s, dmsTo(t, u, after))}`, !!c);
  const ok = toRecipientId(c) && /"postback"/.test(c.request) && c.request.includes(BUTTON);
  t.expect('The hello is a direct DM (recipient.id) with the postback button', `${toRecipientId(c) ? 'recipient.id' : 'not recipient.id'}, ${/"postback"/.test(c.request) ? 'postback' : 'no postback'}`, ok);
  return c;
}

/**
 * Answers each step until stopAt: hello → tap, follow ask → follow + "I'm following", email question → her email DM,
 * message 1 → wait for message 2. Returns { ok, seen: [kinds], calls }.
 */
async function playOn(t, s, u, first, { stopAt = 'msg2', email = GOOD_EMAIL } = {}) {
  const seen = [];
  const calls = [];
  let dm = first;
  for (let i = 0; i < 8 && dm; i++) {
    const k = kindOf(s, dm);
    seen.push(k);
    calls.push(dm);
    if (k === stopAt) return { ok: true, seen, calls };
    const since = t.lastCallId();
    if (k === 'hello') {
      t.step(`tap "${BUTTON}"`);
      await t.act('tap', { user: u, title: BUTTON });
    } else if (k === 'follow') {
      t.step('she follows the account, then taps "I\'m following"');
      t.setUser(u, { follows: true });
      await t.act('tap', { user: u, title: FLOW_TEXT.following });
    } else if (k === 'email') {
      t.step(`she DMs her email "${email}"`);
      await t.act('dm', { user: u, text: email });
    } else if (k === 'msg1') {
      t.step('wait for message 2 (its wait is 1 min)');
    } else return { ok: false, seen, calls };
    dm = await waitDm(t, s, u, since, null, k === 'msg1' ? 4 * MIN : 90_000);
  }
  return { ok: false, seen, calls };
}

/** The run of this automation ended completed (waits up to 2 min). Returns her runs. */
async function expectCompleted(t, s, u) {
  const rows = await runsOfHer(t, u, 'Her runs (expect completed)', (r) => mine(r, s.a).some((x) => x.status === 'completed'), { timeout: 2 * MIN });
  const m = mine(rows, s.a);
  t.expect('meepzo-be: her run is completed', runsLine(rows), m.length >= 1 && m[m.length - 1].status === 'completed');
  return rows;
}

/** Plays a whole run (follows → no follow ask) and checks it completed with a DM sent. Returns { runs, first }. */
async function completeOnce(t, s, u) {
  t.step(`@${u.username} starts it: ${s.way.label}`);
  const st = await startOnce(t, s, u);
  const hello = await expectHello(t, s, u, st.after);
  const play = await playOn(t, s, u, hello);
  t.expect('She got every step to message 2', play.seen.join(' → '), play.ok);
  const runs = await expectCompleted(t, s, u);
  const first = mine(runs, s.a)[0] || null;
  t.expect('The run sent a DM (direct_message_sent_at set)', first?.direct_message_sent_at ?? 'NULL', !!first?.direct_message_sent_at);
  return { runs, first, st };
}

/** Moves her stored times back in magnozy_ti (POST /test/meepzo/move-time, all groups: as if that time passed for her). */
async function moveBack(t, u, amount, label) {
  t.step(`move her stored times back ${label} in magnozy_ti (POST /test/meepzo/move-time, all groups)`);
  const r = await t.fakeApi('POST', '/test/meepzo/move-time', { user: String(u.id), ...amount });
  const moved = (r?.person?.moved || []).filter((m) => Number(m.rows) > 0).map((m) => `${m.table} ${m.rows}`).join(', ');
  t.log(`move-time ${label}: ${moved || JSON.stringify(r).slice(0, 300)}`);
  t.expect(`Her stored times moved back ${label}`, moved || 'nothing moved', !!r?.ok && !!moved);
  // The move may touch only HER rows: one contact, hers, on this lane's account (magnozy_ti only).
  const cs = r?.person?.contacts || [];
  t.expect(
    `The move touched only her rows (one contact: @${u.username} on account ${t.accountUserId})`,
    cs.map((c) => `contact ${c.contact_id} @${c.username} on ${c.account_instagram_id}`).join(', ') || 'no contact listed',
    cs.length === 1 && String(cs[0].username) === String(u.username) && String(cs[0].account_instagram_id) === String(t.accountUserId),
  );
  // Moved waiting fast-lane DMs also have a BullMQ delayed job: the tool promotes it (or changes its delay).
  t.log(`move-time ${label} jobs: ${jobsText(r?.jobs) || 'none'}${r?.jobs_note ? ` · ${r.jobs_note}` : ''}`);
  t.expect(`The move's queue-job step had no error (${label})`, r?.jobs_error || `no error · ${jobsText(r?.jobs) || 'no waiting fast-lane DM moved'}`, !r?.jobs_error);
  return r;
}

function jobsText(jobs) {
  return (jobs || []).map((j) => `${j.message_type || '?'} ${j.jobId}: ${j.from} → ${j.action}${j.why ? ` (${j.why})` : ''}${j.error ? ` error ${j.error}` : ''}`).join('; ');
}

/** After the 7-day move: waits for the hourly wait-expiry job (cron 0 * * * *, SCALED_SWEEPS_ENABLED off), at most ~65 min. */
async function expectWaitExpired(t, s, u, after) {
  t.step('wait for the hourly wait-expiry job (cron "0 * * * *"), at most 65 min');
  const left = (t.caseEndsAt || Date.now() + 70 * MIN) - Date.now() - 2 * MIN;
  const rows = await runsOfHer(t, u, 'Her run after 7 days (expect cancelled wait_expired)', (r) => mine(r, s.a).some((x) => x.cancel_reason === 'wait_expired'), { timeout: Math.max(MIN, Math.min(66 * MIN, left)), every: 20_000 });
  t.expect('After 7 days the run ends cancelled · wait_expired', runsLine(rows), mine(rows, s.a).some((x) => x.status === 'cancelled' && x.cancel_reason === 'wait_expired'));
  const later = dmsTo(t, u, after);
  t.expect('Nothing more came after the 7 days', kindsText(s, later), later.length === 0);
}

/* ------------------------------------------------------------------ */
/* The 8 paths                                                         */
/* ------------------------------------------------------------------ */

/** 1. Already follows, does every step. */
async function pathAllSteps(t, s) {
  const u = t.newUser({ follows: true });
  t.step(`@${u.username} (already follows, no saved email) starts it: ${s.way.label}`);
  const st = await startOnce(t, s, u);
  const hello = await expectHello(t, s, u, st.after);
  const play = await playOn(t, s, u, hello);
  t.expect('She got hello → email question → message 1 → message 2, and no follow ask', play.seen.join(' → '), play.ok && !play.seen.includes('follow') && ['hello', 'email', 'msg1', 'msg2'].every((k) => play.seen.includes(k)));
  const m1 = play.calls.find((c) => kindOf(s, c) === 'msg1');
  const m2 = play.calls.find((c) => kindOf(s, c) === 'msg2');
  if (m1) t.expect('Message 1 has its link button', bodyText(m1), m1.request.includes(LINK.title));
  if (m1 && m2) t.expect('Message 2 came after its 1-minute wait', `${Math.round((m2.created_at - m1.created_at) / 1000)} s after message 1`, m2.created_at - m1.created_at >= 50_000);
  await expectCompleted(t, s, u);
  const c = await contactOfHer(t, u, 'Her contact (expect the email and the tag)', (r) => r[0]?.email && (r[0]?.tags || []).includes(s.tag));
  expectFields(t, 'Her contact has the email and the tag', c, { email: GOOD_EMAIL, tags: (v) => Array.isArray(v) && v.includes(s.tag) });
  const out = await outOfHer(t, u, 'Messages meepzo-be planned for her');
  t.expect('No follow ask, no public reply, no hide (planned messages)', outLine(out), !out.some((o) => ['follow_request', 'public_reply', 'hide_comment'].includes(o.message_type)));
  const opening = out.find((o) => o.message_type === 'opening_message');
  t.expect('The first DM (hello) is a direct DM (channel direct)', opening ? `${opening.channel} ${opening.status}` : 'no opening_message row', opening?.channel === 'direct' && opening?.status === 'sent');
  const pub = t.calls({ code: 'B12' }).length + t.calls({ code: 'B20' }).length;
  t.expect('No public reply or hide call to Meta (B12 / B20)', `${pub} call(s)`, pub === 0);
  if (s.way.trigger === 'ad_message') {
    const at = timeOf(c?.ad_conversation_started_at);
    t.expect('Her chat stays open 7 days from the ad start (contact_activities.ad_conversation_started_at set at the ad DM)', c?.ad_conversation_started_at ?? 'NULL', at != null && Math.abs(at - timeOf(st.since)) < 5 * MIN);
  }
}

/** 2. Not following, follows when asked. */
async function pathFollow(t, s) {
  const u = t.newUser({ follows: false });
  t.step(`@${u.username} (does not follow) starts it: ${s.way.label}`);
  const st = await startOnce(t, s, u);
  await expectHello(t, s, u, st.after);
  const a1 = t.lastCallId();
  t.step(`tap "${BUTTON}"`);
  await t.act('tap', { user: u, title: BUTTON });
  const ask = await waitDm(t, s, u, a1, 'follow', 90_000);
  t.must('The follow ask came', ask ? `#${ask.id} ${bodyText(ask)}` : `none in 90 s; DMs: ${kindsText(s, dmsTo(t, u, a1))}`, !!ask);
  t.expect('The follow ask is a button template: profile link + "I\'m following" postback', bodyText(ask), /"web_url"/.test(ask.request) && /"postback"/.test(ask.request) && ask.request.includes(FLOW_TEXT.following));
  const read1 = t.calls({ user: u, code: 'B10', after: a1 });
  t.log(`profile reads before the ask: ${read1.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none'}`);
  let runs = await runsOfHer(t, u, 'Her run (expect waiting for follow)', (r) => mine(r, s.a).some((x) => x.waiting_for === 'follow'));
  t.expect('The run waits for follow', runsLine(runs), mine(runs, s.a).some((x) => x.waiting_for === 'follow'));
  const a2 = t.lastCallId();
  t.step('she types "ok" (text, not the tap)');
  const ok = await t.act('dm', { user: u, text: 'ok' });
  const evOk = await eventOf(t, u, { key: `message:${ok.message_id}` }, 'The "ok" DM event');
  t.log(`"ok": ${evLine(evOk)}`);
  await t.sleep(5000);
  runs = await runsOfHer(t, u, 'Her run after "ok" (expect still waiting for follow)');
  const afterOk = dmsTo(t, u, a2);
  t.expect('Typed text does not answer the follow wait: the run still waits for follow and nothing is sent', `${runsLine(runs)}; DMs after "ok": ${kindsText(s, afterOk)}`, mine(runs, s.a).some((x) => x.waiting_for === 'follow') && afterOk.length === 0);
  t.step('the fake now answers the profile read with is_user_follow_business: true; she taps "I\'m following"');
  t.setUser(u, { follows: true });
  const a3 = t.lastCallId();
  await t.act('tap', { user: u, title: FLOW_TEXT.following });
  const q = await waitDm(t, s, u, a3, 'email', 90_000);
  const reads = t.calls({ user: u, code: 'B10', after: a3 });
  t.expect('On her tap the profile is read again (B10)', `${reads.length} read(s): ${reads.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none'}`, reads.length >= 1);
  t.expect('The email question goes next', q ? bodyText(q) : `none in 90 s; DMs: ${kindsText(s, dmsTo(t, u, a3))}`, !!q);
  const cnt = await countsOf(t, s.a, 'Counts of the automation (expect followers_gained 1)', (r) => Number(r[0]?.followers_gained) >= 1);
  t.expect('followers_gained +1', `followers_gained=${cnt?.followers_gained ?? 'none'}`, Number(cnt?.followers_gained) === 1);
  runs = await runsOfHer(t, u, 'Her run (expect it went on to the email step)', (r) => mine(r, s.a).some((x) => x.waiting_for === 'email'));
  t.expect('The run goes on (now waits for the email)', runsLine(runs), mine(runs, s.a).some((x) => x.waiting_for === 'email'));
}

/** 3. Taps the button twice fast. */
async function pathDoubleTap(t, s) {
  const u = t.newUser({ follows: true });
  t.step(`@${u.username} starts it: ${s.way.label}`);
  const st = await startOnce(t, s, u);
  await expectHello(t, s, u, st.after);
  const hm = helloMessage(t, s, u);
  t.must('The hello with its button is in her chat (fake)', hm ? hm.id : 'none', !!hm);
  const a1 = t.lastCallId();
  t.step(`she taps "${BUTTON}" twice within one second (two postbacks, different mids)`);
  const [r1, r2] = await Promise.all([t.act('tap', { user: u, message_id: hm.id }), t.act('tap', { user: u, message_id: hm.id })]);
  t.expect('Both taps reached meepzo-be (200 each, different mids)', `${r1.status} ${r1.message_id}, ${r2.status} ${r2.message_id}`, r1.status === 200 && r2.status === 200 && r1.message_id !== r2.message_id);
  const q = await waitDm(t, s, u, a1, 'email', 90_000);
  t.expect('The next step went (email question)', q ? bodyText(q) : 'none in 90 s', !!q);
  await t.sleep(10_000);
  const keys = [`postback:${r1.message_id}`, `postback:${r2.message_id}`];
  const evs =
    (await waitSql(t, 'The two tap events', `SELECT ${EVENT_COLS} FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.event_key = ANY($2) ORDER BY e.id`, [String(t.accountUserId), keys], (rows) => rows.length === 2 && rows.every((e) => e.processed_at != null || e.status !== 'received'), { timeout: 30_000 })) || [];
  const second = evs.filter((e) => ['run_not_waiting', 'tap_already_kept'].includes(e.ignored_reason));
  t.expect('The second tap is ignored run_not_waiting (or tap_already_kept)', evs.map(evLine).join(' | ') || 'no rows', evs.length === 2 && second.length === 1);
  const ht = await herRows(t, SQL.helloTapped, u, 'hello_tapped events of her run', (r) => r.length >= 1);
  t.expect('One hello_tapped', `${ht.length}`, ht.length === 1);
  const cnt = await countsOf(t, s.a, 'Counts of the automation (expect taps 1)', (r) => Number(r[0]?.taps) >= 1);
  t.expect('The tap counted once (automation_counts.taps = 1)', `taps=${cnt?.taps ?? 'none'}, typed_answers=${cnt?.typed_answers ?? 'none'}`, Number(cnt?.taps) === 1);
  const out = await outOfHer(t, u, 'Messages meepzo-be planned for her (expect the next step once)');
  const fc = out.filter((o) => o.message_type === 'follow_check').length;
  const eq = out.filter((o) => o.message_type === 'email_question').length;
  t.expect('The next step saved once (one follow_check, one email_question)', `follow_check ${fc}, email_question ${eq} · ${outLine(out)}`, fc === 1 && eq === 1);
  const emails = dmsTo(t, u, a1).filter((c) => kindOf(s, c) === 'email');
  t.expect('The email question DM went once', `${emails.length}`, emails.length === 1);
}

/** 4. Never taps the button (move_time: 60 min, then 7 days). */
async function pathNeverTaps(t, s) {
  const u = t.newUser({ follows: true });
  t.step(`@${u.username} starts it: ${s.way.label}, then sends nothing`);
  const st = await startOnce(t, s, u);
  await expectHello(t, s, u, st.after);
  const runs = await runsOfHer(t, u, 'Her run (expect waiting for opening_message_button)', (r) => mine(r, s.a).some((x) => x.waiting_for === 'opening_message_button'));
  t.expect('The run waits for opening_message_button', runsLine(runs), mine(runs, s.a).some((x) => x.waiting_for === 'opening_message_button'));
  let out = await outOfHer(t, u, 'Planned messages (expect a waiting reminder)', (r) => r.some((o) => o.message_type === 'nudge'));
  const nudge = out.find((o) => o.message_type === 'nudge');
  const hello = out.find((o) => o.message_type === 'opening_message');
  const gap = nudge && hello?.sent_at ? (timeOf(nudge.not_before) - timeOf(hello.sent_at)) / MIN : null;
  t.expect('One reminder is planned 60 min after the hello', nudge ? `nudge ${nudge.status}, not_before ${nudge.not_before} (${gap == null ? '?' : gap.toFixed(1)} min after the hello)` : `no nudge row (${outLine(out)})`, !!nudge && nudge.status === 'waiting' && gap != null && gap > 58 && gap < 62);
  const a1 = t.lastCallId();
  const mv = await moveBack(t, u, { minutes: 61 }, '61 minutes');
  const nj = (mv?.jobs || []).filter((j) => j.message_type === 'nudge' || (nudge?.public_id && j.message === nudge.public_id));
  t.expect("The move brought the reminder's queue job forward (BullMQ job promoted)", jobsText(nj) || `no reminder job in the answer (jobs: ${jobsText(mv?.jobs) || 'none'})`, nj.length === 1 && nj[0].action === 'promoted');
  const rem = await waitDm(t, s, u, a1, null, 5 * MIN);
  t.expect('The reminder came after the 60 minutes', rem ? `#${rem.id} ${kindOf(s, rem)}: ${bodyText(rem).slice(0, 140)}` : 'none in 5 min', !!rem && kindOf(s, rem) === 'hello');
  await t.sleep(60_000);
  const after1 = dmsTo(t, u, a1);
  t.expect('Exactly one reminder', `${after1.length} DM(s): ${kindsText(s, after1)}`, after1.length === 1);
  out = await outOfHer(t, u, 'Planned messages after the reminder');
  t.expect('The reminder row is sent', outLine(out), out.some((o) => o.message_type === 'nudge' && o.status === 'sent'));
  const a2 = t.lastCallId();
  await moveBack(t, u, { days: 7 }, '7 days');
  await expectWaitExpired(t, s, u, a2);
}

/** 5. Wrong email, then a good one. */
async function pathWrongEmail(t, s) {
  const u = t.newUser({ follows: true });
  t.step(`@${u.username} (no saved email) starts it: ${s.way.label}`);
  const st = await startOnce(t, s, u);
  await expectHello(t, s, u, st.after);
  const a1 = t.lastCallId();
  t.step(`tap "${BUTTON}"`);
  await t.act('tap', { user: u, title: BUTTON });
  const q1 = await waitDm(t, s, u, a1, 'email', 90_000);
  t.must('The email question came', q1 ? bodyText(q1) : `none in 90 s; DMs: ${kindsText(s, dmsTo(t, u, a1))}`, !!q1);
  t.expect('The email question is plain text (no quick replies)', bodyText(q1), !/"quick_replies"/.test(q1.request));
  const w1 = wordingOf(q1);
  const mark = logMark();
  const a2 = t.lastCallId();
  t.step('she DMs "abc"');
  const bad = await t.act('dm', { user: u, text: 'abc' });
  await expectLog(t, 'meepzo-be handled "abc" as answer_invalid (log app.instagram_webhook.event_taken_in)', mark, { msg: 'app.instagram_webhook.event_taken_in', where: (o) => o.eventKey === `message:${bad.message_id}` }, { test: (o) => o.handling === 'answer_invalid', timeout: 30_000 });
  const q2 = await waitDm(t, s, u, a2, 'email', 90_000);
  t.expect('The email question is asked again, with the other wording', q2 ? `first: "${EMAILS[w1] ?? '?'}", again: "${EMAILS[wordingOf(q2)] ?? '?'}"` : `none in 90 s; DMs: ${kindsText(s, dmsTo(t, u, a2))}`, !!q2 && wordingOf(q2) >= 0 && wordingOf(q2) !== w1);
  // Only a plain DM counts as the answer (automation-run.service.ts handleMessage: input.kind === 'message').
  const story = t.story({ keyword: '', name: `TI ${s.id} story` });
  const a3 = t.lastCallId();
  t.step(`she replies "${GOOD_EMAIL}" to a story (a story reply, not a plain DM)`);
  const sr = await t.act('story_reply', { user: u, story_id: story.id, text: GOOD_EMAIL });
  const evSr = await eventOf(t, u, { key: `message:${sr.message_id}` }, 'The story reply event');
  await t.sleep(4000);
  let c = await contactOfHer(t, u, 'Her contact after the story reply (expect no email)');
  let runs = await runsOfHer(t, u, 'Her run after the story reply (expect still waiting for email)');
  const afterSr = dmsTo(t, u, a3);
  t.expect('Only a plain DM counts: the story reply is not taken (no email saved, the run still waits for email, nothing sent)', `${evLine(evSr)}; email=${c?.email ?? 'NULL'}; ${runsLine(runs)}; DMs after: ${kindsText(s, afterSr)}`, !c?.email && mine(runs, s.a).some((x) => x.waiting_for === 'email') && afterSr.length === 0);
  const a4 = t.lastCallId();
  t.step('she DMs "Test@Example.com " (space at the end; a signed raw DM, because the fake\'s dm action trims its text)');
  const d = dmDelivery(t, { from: u, text: 'Test@Example.com ' });
  const res = await signedPost(t, d.body, { label: 'DM "Test@Example.com " (raw, keeps the space)', user: u });
  t.expect('meepzo-be answered the raw DM with 200', res.status, res.status === 200);
  c = await contactOfHer(t, u, 'Her contact (expect email test@example.com)', (r) => r[0]?.email);
  t.expect('The email is saved as test@example.com', c?.email ?? 'NULL', c?.email === GOOD_EMAIL);
  const m1 = await waitDm(t, s, u, a4, 'msg1', 90_000);
  t.expect('Message 1 goes next', m1 ? bodyText(m1).slice(0, 140) : `none in 90 s; DMs: ${kindsText(s, dmsTo(t, u, a4))}`, !!m1);
  runs = await runsOfHer(t, u, 'Her run after the good email');
  t.log(`run after the good email: ${runsLine(runs)}`);
}

/** 6. Never answers the email question (move_time: 60 min, then 7 days). */
async function pathNoEmail(t, s) {
  const u = t.newUser({ follows: true });
  t.step(`@${u.username} starts it: ${s.way.label}`);
  const st = await startOnce(t, s, u);
  await expectHello(t, s, u, st.after);
  const hm = helloMessage(t, s, u);
  const a1 = t.lastCallId();
  t.step(`tap "${BUTTON}"`);
  await t.act('tap', { user: u, title: BUTTON });
  const q = await waitDm(t, s, u, a1, 'email', 90_000);
  t.must('The email question came', q ? bodyText(q) : `none in 90 s; DMs: ${kindsText(s, dmsTo(t, u, a1))}`, !!q);
  const runs = await runsOfHer(t, u, 'Her run (expect waiting for email)', (r) => mine(r, s.a).some((x) => x.waiting_for === 'email'));
  t.expect('The run waits for email', runsLine(runs), mine(runs, s.a).some((x) => x.waiting_for === 'email'));
  let out = await outOfHer(t, u, 'Planned messages (expect no reminder)');
  t.expect('No reminder is planned (no nudge row)', outLine(out), !out.some((o) => o.message_type === 'nudge'));
  const a2 = t.lastCallId();
  await moveBack(t, u, { minutes: 61 }, '61 minutes');
  t.step('wait 2.5 min: no reminder may come');
  await t.sleep(150_000);
  const after2 = dmsTo(t, u, a2);
  out = await outOfHer(t, u, 'Planned messages after the 60 minutes');
  t.expect('No reminder after 60 minutes', `DMs: ${kindsText(s, after2)} · ${outLine(out)}`, after2.length === 0 && !out.some((o) => o.message_type === 'nudge'));
  t.must('The hello with its button is in her chat (fake)', hm ? hm.id : 'none', !!hm);
  t.step('she taps the old hello button');
  const tap = await t.act('tap', { user: u, message_id: hm.id });
  const ev = await eventOf(t, u, { key: `postback:${tap.message_id}` }, 'The old hello tap event');
  expectFields(t, 'The old hello tap is ignored tap_not_awaited', ev, { ignored_reason: 'tap_not_awaited' });
  const a3 = t.lastCallId();
  await moveBack(t, u, { days: 7 }, '7 days');
  await expectWaitExpired(t, s, u, a3);
}

/** 7. Types STOP in the middle. */
async function pathStop(t, s) {
  const u = t.newUser({ follows: true });
  t.step(`@${u.username} starts it: ${s.way.label}`);
  const st = await startOnce(t, s, u);
  await expectHello(t, s, u, st.after);
  let runs = await runsOfHer(t, u, 'Her run (expect waiting)', (r) => mine(r, s.a).some((x) => x.waiting_for === 'opening_message_button'));
  t.expect('The run waits (opening_message_button)', runsLine(runs), mine(runs, s.a).some((x) => x.waiting_for === 'opening_message_button'));
  let out = await outOfHer(t, u, 'Planned messages (expect the reminder waiting)', (r) => r.some((o) => o.message_type === 'nudge'));
  t.expect('A message is waiting (the reminder)', outLine(out), out.some((o) => o.message_type === 'nudge' && o.status === 'waiting'));
  const a1 = t.lastCallId();
  t.step('she DMs "STOP!"');
  const stop = await t.act('dm', { user: u, text: 'STOP!' });
  const evStop = await eventOf(t, u, { key: `message:${stop.message_id}` }, 'The STOP! event');
  t.log(`STOP!: ${evLine(evStop)}`);
  let c = await contactOfHer(t, u, 'Her contact (expect opted_out_at set)', (r) => r[0]?.opted_out_at);
  t.expect('Her contact is opted out (opted_out_at set)', c?.opted_out_at ?? 'NULL', !!c?.opted_out_at);
  runs = await runsOfHer(t, u, 'Her run (expect cancelled opted_out)', (r) => mine(r, s.a).some((x) => x.status === 'cancelled'));
  t.expect('Her open run is cancelled · opted_out', runsLine(runs), mine(runs, s.a).some((x) => x.status === 'cancelled' && x.cancel_reason === 'opted_out'));
  out = await outOfHer(t, u, 'Planned messages after STOP (expect the reminder skipped)', (r) => !r.some((o) => o.status === 'waiting'));
  const n = out.find((o) => o.message_type === 'nudge');
  t.expect('Waiting messages are skipped (the reminder skipped; nothing left waiting)', outLine(out), !!n && n.status === 'skipped' && !out.some((o) => o.status === 'waiting'));
  await t.sleep(8000);
  t.expect('The fake gets no more DMs after STOP', kindsText(s, dmsTo(t, u, a1)), dmsTo(t, u, a1).length === 0);
  const before = runs.length;
  t.step(`the same start again: ${s.way.label}`);
  const st2 = await startOnce(t, s, u);
  const ev = await eventOf(t, u, st2, 'The second start event');
  if (s.way.restarts) {
    c = await contactOfHer(t, u, 'Her contact after the second start (expect opted_out_at cleared)', (r) => r[0] && !r[0].opted_out_at);
    t.expect(`${s.way.label === 'DM keyword' ? 'The keyword DM' : s.way.label === 'Starter question' ? 'Tapping the starter question' : 'Opening the ig.me link'} restarts her: opt-out cleared (opted_out_at NULL)`, `opted_out_at=${c?.opted_out_at ?? 'NULL'}`, !!c && !c.opted_out_at);
    t.expect('The second start is not ignored as opted_out', evLine(ev), !!ev && ev.ignored_reason !== 'opted_out');
    await t.sleep(3000);
    const runs2 = await runsOfHer(t, u, 'Her runs after the restart');
    t.log(`after the restart: ${evLine(ev)}; runs: ${runsLine(runs2)} (on the same organization day a new run is held once_per_day when the cancelled run already sent a DM, see S-TRIG-67)`);
  } else {
    t.expect('The same start again is ignored opted_out', evLine(ev), ev?.ignored_reason === 'opted_out');
    await t.sleep(4000);
    const runs2 = await runsOfHer(t, u, 'Her runs after the second start (expect no new run)');
    t.expect('No new run', runsLine(runs2), runs2.length === before);
    c = await contactOfHer(t, u, 'Her contact after the second start (expect still opted out)');
    t.expect('She stays opted out', c?.opted_out_at ?? 'NULL', !!c?.opted_out_at);
    t.expect('Still no DM to her', kindsText(s, dmsTo(t, u, a1)), dmsTo(t, u, a1).length === 0);
  }
}

/** Same day: the again-start is ignored with this reason and no new run comes. */
async function expectAgainIgnored(t, s, u, st, reason, label, runsBefore) {
  const ev = await eventOf(t, u, st, `${label}: the event`);
  t.expect(`${label}: ignored ${reason}`, evLine(ev), ev?.ignored_reason === reason);
  await t.sleep(3000);
  const runs = await runsOfHer(t, u, `${label}: her runs (expect no new run)`);
  t.expect(`${label}: no new run`, runsLine(runs), runs.length === runsBefore);
  return ev;
}

/** A start with Meta's event time on the next organization day (meepzo-be takes the day from the event time). */
async function nextDayStart(t, s, u, tz) {
  const at = nextMidnight(tz, Date.now()) + 2 * MIN;
  const day = dayIn(tz, at);
  t.step(`the same start with Meta's event time on the next organization day: ${new Date(at).toISOString()} = ${day} in ${tz}`);
  const st = await startOnce(t, s, u, { atMs: at });
  return { st, day, at };
}

/** 8. Finishes, then starts again. */
async function pathAgain(t, s) {
  const u = t.newUser({ follows: true });
  const { first } = await completeOnce(t, s, u);
  const tz = await orgTimeZone(t);
  const today = dayIn(tz, timeOf(first?.started_at) || Date.now());
  const way = s.way;
  if (way.again === 'day' || way.again === 'default') {
    t.expect(`The run's once key is the organization day (${tz})`, first?.once_key ?? 'NULL', first?.once_key === `${way.prefix}:${today}`);
    t.step(`the same start again the same day: ${way.label}`);
    const st2 = await startOnce(t, s, u, way.again === 'default' ? { text: 'hello again' } : {});
    await expectAgainIgnored(t, s, u, st2, 'once_per_day', 'Same organization day', 1);
    const nd = await nextDayStart(t, s, u, tz);
    const ev3 = await eventOf(t, u, nd.st, 'Next organization day: the event');
    const runs3 = await runsOfHer(t, u, 'Her runs after the next-day start (expect a new run)', (r) => mine(r, s.a).length >= 2);
    const fresh = mine(runs3, s.a)[1];
    t.expect(`Next organization day: a new run starts (once key ${way.prefix}:${nd.day})`, `${evLine(ev3)}; ${runsLine(runs3)}`, !!fresh && fresh.once_key === `${way.prefix}:${nd.day}`);
    if (way.again === 'default') await defaultEveryTime(t, s);
    return;
  }
  if (way.again === 'first') {
    t.expect('The run\'s once key is "first"', first?.once_key ?? 'NULL', first?.once_key === 'first');
    const a1 = t.lastCallId();
    t.step('she sends another DM ("hi again"), no default reply live yet');
    const st2 = await startOnce(t, s, u, { text: 'hi again' });
    const ev2 = await eventOf(t, u, st2, 'Her next DM: the event');
    await t.sleep(4000);
    const runs2 = await runsOfHer(t, u, 'Her runs after her next DM (expect no new first_message run)');
    t.expect('Never again (key first): her next DM starts no new first_message run and nothing is sent', `${evLine(ev2)}; ${runsLine(runs2)}; DMs: ${kindsText(s, dmsTo(t, u, a1))}`, mine(runs2, s.a).length === 1 && runs2.length === 1 && dmsTo(t, u, a1).length === 0);
    t.step('make a live default reply (every_time, one message)');
    const drText = `Default reply here [${s.id}]`;
    const b = await makeLive(t, { trigger: 'default_reply', defaultMode: 'every_time', label: 'PDM default reply', messages: [{ text: drText }] });
    useSettings(t, [s.a, b], `${s.note} · then a default_reply (every_time, one message "${drText}") for her next DM`);
    const a2 = t.lastCallId();
    t.step('she sends one more DM ("hi once more")');
    const st3 = await startOnce(t, s, u, { text: 'hi once more' });
    const ev3 = await eventOf(t, u, st3, 'Her DM with the default reply live: the event');
    const runs3 = await runsOfHer(t, u, 'Her runs (expect a default_reply run)', (r) => mine(r, b).length >= 1);
    t.expect('Her next DM goes to the live default reply (a default_reply run; still one first_message run)', `${evLine(ev3)}; ${runsLine(runs3)}`, mine(runs3, b).length === 1 && mine(runs3, s.a).length === 1);
    const dr = await t.waitFor(() => dmsTo(t, u, a2).find((c) => c.request.includes(drText)) || null, { timeout: 90_000 });
    t.expect('The default reply DM came', dr ? `#${dr.id}` : `none in 90 s; DMs: ${kindsText(s, dmsTo(t, u, a2))}`, !!dr);
    return;
  }
  if (way.again === 'post') {
    t.expect('The run\'s once key is the shared post', first?.once_key ?? 'NULL', first?.once_key === `share:${s.post.id}`);
    t.step(`she shares the same post ${s.post.id} again`);
    const st2 = await startOnce(t, s, u);
    await expectAgainIgnored(t, s, u, st2, 'once_per_post', 'Same post shared again', 1);
    const post2 = t.post({ keyword: '' });
    t.step(`she shares another post ${post2.id}`);
    const st3 = await startOnce(t, s, u, { post: post2 });
    const ev3 = await eventOf(t, u, st3, 'Another post: the event');
    const runs3 = await runsOfHer(t, u, 'Her runs after another post (expect a new run)', (r) => mine(r, s.a).length >= 2);
    const fresh = mine(runs3, s.a)[1];
    t.expect('Another post: a new run starts', `${evLine(ev3)}; ${runsLine(runs3)}`, !!fresh && fresh.once_key === `share:${post2.id}`);
    return;
  }
  if (way.again === 'ad') {
    t.expect('The run\'s once key is the ad', first?.once_key ?? 'NULL', first?.once_key === `ad:${s.ad.id}`);
    t.step(`she DMs from the same ad ${s.ad.id} again`);
    const st2 = await startOnce(t, s, u, { text: 'hi again from the ad' });
    await expectAgainIgnored(t, s, u, st2, 'once_per_ad', 'Same ad again', 1);
    const nd = await nextDayStart(t, s, u, tz);
    await expectAgainIgnored(t, s, u, nd.st, 'once_per_ad', `Same ad on the next organization day (${nd.day}: once per ad, ever)`, 1);
  }
}

/** S-PDM-48 part 2: default_reply every_time — every DM starts again, but not while a run is open. */
async function defaultEveryTime(t, s) {
  t.step('every_time: delete the once_a_day default reply (one live default reply per account) and make an every_time one');
  await stopAutomation(t, s.a.id, 'delete');
  const e1 = `Every time one [${s.id}]`;
  const e2 = `Every time two [${s.id}]`;
  const b = await makeLive(t, { trigger: 'default_reply', defaultMode: 'every_time', label: 'PDM every_time', messages: [{ text: e1 }, { text: e2, wait_minutes: 1 }] });
  useSettings(t, [s.a, b], `${s.note} · part 2: default_reply every_time with message 1 at once and message 2 after 1 min (no hello), a new person`);
  const sb = { texts: { msg1: e1, msg2: e2 } };
  const v = t.newUser({ follows: true });
  const a1 = t.lastCallId();
  t.step(`@${v.username} DMs "hello one"`);
  await t.act('dm', { user: v, text: 'hello one' });
  const m1 = await waitDm(t, sb, v, a1, 'msg1', 90_000);
  t.must('every_time: her first DM starts a run (message 1 came)', m1 ? `#${m1.id}` : `none; DMs: ${kindsText(sb, dmsTo(t, v, a1))}`, !!m1);
  let runs = await runsOfHer(t, v, 'every_time: her runs (expect one open run)', (r) => mine(r, b).length >= 1);
  t.step('she DMs "hello two" while the run is open (message 2 still waits)');
  const a2 = t.lastCallId();
  const d2 = await t.act('dm', { user: v, text: 'hello two' });
  const ev2 = await eventOf(t, v, { key: `message:${d2.message_id}` }, 'every_time: the DM during the open run');
  await t.sleep(3000);
  const runs2 = await runsOfHer(t, v, 'every_time: her runs after the DM during the open run');
  const open = mine(runs, b)[0];
  t.expect('every_time: not while a run is open (no new run for the DM during the open run)', `${evLine(ev2)}; ${runsLine(runs2)}`, mine(runs2, b).length === 1 && dmsTo(t, v, a2).filter((c) => kindOf(sb, c) === 'msg1').length === 0);
  t.log(`the run was ${open ? `${open.status}${open.waiting_for ? `/${open.waiting_for}` : ''}` : 'not found'} when "hello two" came`);
  runs = await runsOfHer(t, v, 'every_time: her run (expect completed)', (r) => mine(r, b).some((x) => x.status === 'completed'), { timeout: 4 * MIN });
  t.expect('every_time: the first run completed', runsLine(runs), mine(runs, b).some((x) => x.status === 'completed'));
  const a3 = t.lastCallId();
  t.step('she DMs "hello three" after the run is over');
  const d3 = await t.act('dm', { user: v, text: 'hello three' });
  const ev3 = await eventOf(t, v, { key: `message:${d3.message_id}` }, 'every_time: the DM after the run');
  const runs3 = await runsOfHer(t, v, 'every_time: her runs (expect a second run)', (r) => mine(r, b).length >= 2);
  const m3 = await waitDm(t, sb, v, a3, 'msg1', 90_000);
  t.expect('every_time: every DM starts again once the run is over (a second run, message 1 again)', `${evLine(ev3)}; ${runsLine(runs3)}; message 1: ${m3 ? `#${m3.id}` : 'none'}`, mine(runs3, b).length === 2 && !!m3);
}

export const PATHS = [
  { n: 1, title: 'Already follows, does every step', run: pathAllSteps, timeoutMs: 12 * MIN },
  { n: 2, title: 'Not following, follows when asked', run: pathFollow, timeoutMs: 10 * MIN },
  { n: 3, title: 'Taps the button twice fast', run: pathDoubleTap, timeoutMs: 8 * MIN },
  { n: 4, title: 'Never taps the button', run: pathNeverTaps, nudge: true, moveTime: true, timeoutMs: 95 * MIN },
  { n: 5, title: 'Wrong email, then a good one', run: pathWrongEmail, timeoutMs: 10 * MIN },
  { n: 6, title: 'Never answers the email question', run: pathNoEmail, moveTime: true, timeoutMs: 95 * MIN },
  { n: 7, title: 'Types STOP in the middle', run: pathStop, nudge: true, timeoutMs: 10 * MIN },
  { n: 8, title: 'Finishes, then starts again', run: pathAgain, timeoutMs: 20 * MIN },
];

/** One case's run: set up the way, then play the path. */
export async function runPath(t, way, path) {
  const s = await setupWay(t, way, path);
  await path.run(t, s);
}
