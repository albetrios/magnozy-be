// Group STEP (SINGLE-TEST-CASES.md "### STEP"): what each step sends to Instagram. 43 cases, S-STEP-01 … S-STEP-43.
// Exact payloads are read from the fake's call log (B10 profile read, B11 DM / private reply, B12 public reply,
// B20 hide, B21 upload) and compared with the list's Expect; magnozy_ti rows are read only (t.sql).
// Helpers: ./_flow.js (shared) and ./_step-person.js (this group's own).
import { expectLog, logMark, notPossibleIfPassed, onEnd, openOwnerSession, requestBodyOf, responseOf, startLive, actCall, uniqWord, useSettings, withOwnerDb } from './_flow.js';
import { mkdirSync, statSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// The fake caches helper modules (_*.js) for its whole life (lib/cases/index.js only reloads the case file by mtime), so
// this group's helper file is loaded by its own mtime: a changed helper is used once this case file is saved again.
const HELPER = new URL('./_step-person.js', import.meta.url);
const H = await import(`${HELPER.href}?v=${statSync(fileURLToPath(HELPER)).mtimeMs}`);
const {
  APP,
  accountSettings,
  act2,
  callRetry,
  goLiveRetry,
  liveAuto,
  bodyOf,
  calledAt,
  callsText,
  comment,
  commentAuto,
  contactOf,
  cut,
  dm,
  dmAuto,
  errorOf,
  expectRefusal,
  firstDm,
  idOf,
  isPR,
  j,
  lastRun,
  ms,
  msgOf,
  noSenderActions,
  nthDm,
  ofType,
  outRows,
  outText,
  payloadParts,
  peek,
  peekContact,
  quietSends,
  recipOf,
  rows,
  runEvents,
  runText,
  secs,
  sendsTo,
  tap,
  textOf,
  tplOf,
  upload,
  waitRows,
  waitSends,
} = H;

const G = 'STEP';
const C = (id, title, extra, run) => ({ id, list: 'single', group: G, title, lane: 'any', ...extra, run });
const SHOP = 'https://shop.example.com/a';
const DEFAULT_EMAIL_Q = 'Please share your email to continue!'; // en common:automationMessages.emailQuestion
const VISIT_LINK = 'Visit Link'; // en common:automationMessages.linkButtonTitle (shared/locales/en/common.json:97)

/** Is a plan switch on for the demo team (GET /api/v1/billing/entitlements → features.feature_switches)? */
async function feature(t, key) {
  const e = await t.meepzo.lib.readEntitlements(t.env, await t.meepzo.token());
  const on = e?.features?.feature_switches?.[key] === true;
  t.log(`plan ${e?.plan?.name || '?'}: ${key} = ${on}`);
  return on;
}
/**
 * DB change on magnozy_ti (owner login, needs db_row_change): the demo team's plan switch `key` off for this case
 * through a live billing.organization_entitlement_overrides row (value false; it also ends by itself in 20 minutes).
 * meepzo-be merges overrides into every plan read (no cache). A live override of the key is changed and put back;
 * else a new one is added and soft-deleted at the end. Every lane is on this team: the case must run alone.
 */
async function planWithout(t, key) {
  const db = await openOwnerSession(t, { label: `plan without ${key}` });
  try {
    const org = (await db.query("SELECT DISTINCT ca.organization_id AS id FROM app.channel_accounts ca WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected'", [String(t.accountUserId)])).rows;
    t.must("Setup: this account's team", `${org.length} team(s)`, org.length === 1);
    const orgId = org[0].id;
    const live = (
      await db.query(
        'SELECT id, public_id, value::text AS value, expires_at::text AS expires_at, updated_at::text AS updated_at FROM billing.organization_entitlement_overrides WHERE organization_id = $1 AND key = $2 AND deleted_at IS NULL',
        [orgId, key],
      )
    ).rows[0];
    if (live) {
      const mine = (await db.query("UPDATE billing.organization_entitlement_overrides SET value = 'false'::jsonb, expires_at = now() + interval '20 minutes', updated_at = now() WHERE id = $1 RETURNING updated_at::text AS updated_at", [live.id])).rows[0].updated_at;
      t.log(`DB change: override ${live.public_id} ${key} ${live.value} (ends ${live.expires_at ?? 'never'}) → false for 20 min`);
      onEnd(t, async () => {
        const r = await withOwnerDb(
          t,
          (c) => c.query('UPDATE billing.organization_entitlement_overrides SET value = $2::jsonb, expires_at = $3::timestamptz, updated_at = $4::timestamptz WHERE id = $1 AND updated_at = $5::timestamptz', [live.id, live.value, live.expires_at, live.updated_at, mine]),
          { label: 'put back the override' },
        );
        t.log(`DB put back: override ${live.public_id} ${r.rowCount ? `→ ${live.value}` : 'NOT put back (changed since): tell the orchestrator'}`);
      });
    } else {
      const pid = `ovr_${Array.from({ length: 21 }, () => 'abcdefghijklmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 36)]).join('')}`;
      await db.query(
        "INSERT INTO billing.organization_entitlement_overrides (public_id, organization_id, key, value, expires_at, reason) VALUES ($1, $2, $3, 'false'::jsonb, now() + interval '20 minutes', $4)",
        [pid, orgId, key, `TI ${t.def?.id || 'case'}: plan without ${key} for the test (removed at the end)`],
      );
      t.log(`DB change: override ${pid} ${key} = false added (ends by itself in 20 min)`);
      onEnd(t, async () => {
        const r = await withOwnerDb(t, (c) => c.query('UPDATE billing.organization_entitlement_overrides SET deleted_at = now(), updated_at = now() WHERE public_id = $1 AND deleted_at IS NULL', [pid]), { label: 'remove the override' });
        t.log(`DB put back: override ${pid} removed (${r.rowCount} row)`);
      });
    }
  } finally {
    await db.close();
  }
}
/** Opening rows of one automation for every person (first look: before any later change). */
const openingSql = `SELECT c.instagram_user_id AS user_id, o.public_id, o.lane, o.channel, o.status, o.not_before, o.created_at, o.sent_at
FROM app.instagram_outgoing_messages o JOIN app.automations a ON a.id = o.automation_id JOIN app.contacts c ON c.id = o.contact_id
WHERE a.public_id = $1 AND o.message_type = 'opening_message' ORDER BY o.id`;
/** All runs of one automation (every person). */
const runsAllSql = `SELECT c.instagram_user_id AS user_id, r.public_id, r.status, r.waiting_for, r.version_numbers
FROM app.automation_runs r JOIN app.automations a ON a.id = r.automation_id JOIN app.contacts c ON c.id = r.contact_id WHERE a.public_id = $1 ORDER BY r.id`;
/** All comment logs of one automation. */
const logsAllSql = `SELECT l.instagram_comment_id, l.commenter_instagram_user_id AS user_id, l.public_reply_status, l.public_reply_skip_reason, l.public_reply_text, l.public_reply_at
FROM app.automation_comment_logs l JOIN app.automations a ON a.id = l.automation_id WHERE a.public_id = $1 ORDER BY l.id`;
const sum = (list, key) => {
  const out = {};
  for (const row of list || []) for (const [k, v] of Object.entries(row[key] || {})) out[k] = (out[k] || 0) + Number(v || 0);
  return out;
};
const tally = (arr) => arr.reduce((m, x) => ((m[x] = (m[x] || 0) + 1), m), {});
const bytes = (s) => Buffer.byteLength(String(s ?? ''), 'utf8');
/** A text of exactly n ASCII bytes (no {, no trailing space). */
function asciiText(n, start = 'Our full price list. ') {
  let s = start;
  while (s.length < n) s += 'Lamps, bowls, mugs and trays in brass and clay. ';
  return `${s.slice(0, n - 1)}.`;
}
const hello = (extra = {}) => ({ text: 'Want the free guide?', button: 'Send it', ...extra });
/**
 * How many times her question (or step) rows were asked: each row once plus its re-asks. meepzo-be does not save a new
 * row for a re-ask: it reopens the same row and adds 1 to asks (SN16 reopenAsWaiting,
 * instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.ts:407-441); the list's steps say
 * "a second … row". Both ways count the same here.
 */
const timesAsked = (rs) => rs.reduce((n, o) => n + 1 + Number(o.asks || 0), 0);
const askText = (rs) => `${rs.length} row(s), asked ${timesAsked(rs)} time(s): ${rs.map((o) => `${o.message_type}${o.message_number ? `#${o.message_number}` : ''} ${o.status} asks ${o.asks} wording ${o.wording_number ?? '-'}`).join(' | ') || 'none'}`;
const addNote = (t, s) => {
  t.note = [t.note, s].filter(Boolean).join(' ');
};

export default [
  /* ------------------------------------------------------------------ 01 */
  C('S-STEP-01', 'Hello with a "next" button', {}, async (t) => {
    const f = await commentAuto(t, { hello: { text: 'Hi {name}!', button: 'Send it', wait: 'now' }, messages: ['Thanks, here it is!'] }, 'hello wait now: one version "Hi {name}!" + next button "Send it"; one plain text message');
    const u = t.newUser();
    t.step('She comments the keyword');
    const c = await comment(t, u, f);
    const h = await firstDm(t, u, c.after, 'The hello DM came (B11 200)');
    const att = msgOf(h).attachment || {};
    const p = tplOf(h) || {};
    t.expect('message.attachment.type is "template"', att.type ?? 'none', att.type === 'template');
    t.expect('payload.template_type is "button"', p.template_type ?? 'none', p.template_type === 'button');
    const ct = await contactOf(t, u);
    const names = [ct?.full_name, ct?.username, u.name, u.username].filter(Boolean);
    t.expect('payload.text is "Hi <her name>!" (name, else username)', `${j(p.text)} · her name / username: ${names.join(' / ')}`, names.some((n) => p.text === `Hi ${n}!`));
    const b = p.buttons || [];
    t.expect('buttons = [{type: postback, title: "Send it", payload}] (one button)', j(b), b.length === 1 && b[0].type === 'postback' && b[0].title === 'Send it');
    const pp = payloadParts(b[0]?.payload);
    t.expect('The postback payload is <aut_…>::<run_…>::<igm_…>', b[0]?.payload ?? 'none', !!pp);
    t.step('Payload parts against the database');
    const run = await lastRun(t, f.a, u, (r) => r.status === 'waiting', { timeout: 30_000 });
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').length > 0);
    const opening = ofType(out, 'opening_message')[0];
    t.expect('aut_… = app.automations.public_id', `${pp?.aut} · automation ${f.a.id}`, !!pp && pp.aut === f.a.id);
    t.expect('run_… = app.automation_runs.public_id', `${pp?.run} · run ${run?.public_id}`, !!pp && !!run && pp.run === run.public_id);
    t.expect('igm_… = the opening_message row public_id', `${pp?.igm} · row ${opening?.public_id}`, !!pp && !!opening && pp.igm === opening.public_id);
    t.expect('After the result the run waits opening_message_button', runText(run), run?.status === 'waiting' && run?.waiting_for === 'opening_message_button');
    const all = await quietSends(t, u, c.after, 4000);
    t.expect('One button template DM only', callsText(all), all.length === 1);
    noSenderActions(t, u);
  }),

  /* ------------------------------------------------------------------ 02 */
  C('S-STEP-02', 'First DM as private reply', { relatedTo: ['S-TRIG-01'] }, async (t) => {
    const f = await commentAuto(t, { hello: hello(), messages: ['Here it is'] }, 'same automation shape as S-STEP-01; she never DMed us');
    const u = t.newUser();
    const c = await comment(t, u, f);
    const h = await firstDm(t, u, c.after, 'The first DM came (B11 200)');
    const rc = recipOf(h);
    t.expect('POST /{ig_user_id}/messages', `${h.method} ${h.path}`, h.method === 'POST' && /\/messages(\?|$)/.test(h.path));
    t.expect('B11 recipient is {comment_id: <her comment id>} and has no id', j(rc), String(rc.comment_id) === String(c.comment_id) && rc.id === undefined);
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').some((o) => !['waiting', 'sending'].includes(o.status)));
    const o = ofType(out, 'opening_message')[0];
    t.expect('The opening_message row: lane slow, channel private_reply', outText(out), o?.lane === 'slow' && o?.channel === 'private_reply');
    t.expect('The row ends sent with instagram_message_id set', `${o?.status} · ${o?.instagram_message_id}`, o?.status === 'sent' && !!o?.instagram_message_id);
    const ct = await contactOf(t, u);
    t.expect('Her chat window was closed: last_direct_message_received_at is null', String(ct?.last_direct_message_received_at), !!ct && ct.last_direct_message_received_at == null);
    noSenderActions(t, u);
  }),

  /* ------------------------------------------------------------------ 03 */
  C('S-STEP-03', 'First DM as normal DM', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), messages: ['Here it is'] }, 'she DMs "hi" (matches nothing) before the comment: window open');
    const u = t.newUser();
    t.step('She DMs "hi" first (window opens)');
    await dm(t, u, 'hi');
    const open = await t.waitFor(async () => {
      const ct = await peekContact(t, u);
      return ct && ct.last_direct_message_received_at ? ct : null;
    }, { timeout: 180_000, every: 1500 });
    t.must('Her window is open (last_direct_message_received_at set)', open ? String(open.last_direct_message_received_at) : 'not set', !!open);
    const c = await comment(t, u, f);
    const h = await firstDm(t, u, c.after, 'The first DM came (B11 200)');
    const rc = recipOf(h);
    t.expect("B11 recipient is {id: '<her igsid>'}, no comment_id", j(rc), rc.id === idOf(u) && rc.comment_id === undefined);
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').some((o) => o.status === 'sent'));
    const o = ofType(out, 'opening_message')[0];
    t.expect('The opening_message row: lane fast, channel direct', outText(out), o?.lane === 'fast' && o?.channel === 'direct');
    const pr = (await quietSends(t, u, c.after, 3000)).filter(isPR);
    t.expect('No B11 with recipient.comment_id for this run', callsText(pr), pr.length === 0);
    noSenderActions(t, u);
  }),

  /* ------------------------------------------------------------------ 04 */
  C('S-STEP-04', 'Later DMs of a comment run', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), messages: ['Message one', 'Message two'] }, 'hello + two plain text messages (wait 0); she never DMed');
    const u = t.newUser();
    const c = await comment(t, u, f);
    const h = await firstDm(t, u, c.after, 'The hello came (B11 200)');
    t.expect('The hello B11 uses recipient.comment_id', j(recipOf(h)), isPR(h));
    await tap(t, u, {}, 'She taps the hello');
    const cs = await waitSends(t, u, 3, { after: c.after, timeout: 90_000 });
    t.must('Message 1 and message 2 came (3 B11 in all)', callsText(sendsTo(t, u, c.after)), cs.length >= 3);
    const later = cs.slice(1, 3);
    t.expect('Both later B11 use recipient.id (her igsid)', later.map((x) => j(recipOf(x))).join(' · '), later.every((x) => recipOf(x).id === idOf(u) && recipOf(x).comment_id === undefined));
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'message').filter((o) => o.status === 'sent').length >= 2);
    const msgs = ofType(out, 'message');
    t.expect('Rows of message 1 and message 2: channel direct, lane fast', outText(msgs), msgs.length >= 2 && msgs.every((o) => o.channel === 'direct' && o.lane === 'fast'));
    const prs = (await quietSends(t, u, c.after, 3000)).filter(isPR);
    t.expect('Only one B11 with recipient.comment_id (no second private reply)', callsText(prs), prs.length === 1);
    noSenderActions(t, u);
  }),

  /* ------------------------------------------------------------------ 05 */
  C('S-STEP-05', 'Hello link button', { restartMode: 'link-redirect-base', relatedTo: ['S-STEP-20', 'S-STEP-30', 'S-STEP-33'], timeoutMs: 12 * 60_000 }, async (t) => {
    // The base is https (15 Dec, the list): Instagram takes only https button links. The test copy serves http itself.
    const BASE = 'https://localhost:3100';
    const API = 'http://localhost:3100';
    const f = await commentAuto(
      t,
      {
        hello: { text: 'Shop or get the guide?', buttons: [{ title: 'Shop', action: 'link', url: SHOP }, { title: 'Next', action: 'next' }] },
        follow: true,
        messages: [
          { kind: 'text', text: 'Our shop', buttons: [{ title: 'Shop', url: SHOP }] },
          { kind: 'cards', cards: [{ title: 'Lamp', subtitle: 'Brass', url: 'https://shop.example.com/lamp' }, { title: 'Bowl', url: 'https://shop.example.com/bowl', button_title: 'Buy' }] },
        ],
      },
      'mode link-redirect-base (LINK_REDIRECT_BASE_URL=https://localhost:3100). Hello: link "Shop" + next; follow ask; message 1 text + link button; message 2 cards. The base-unset half is the normal mode: S-STEP-30 (hello link + text button, owner URL, no tracked link)',
    );
    const u = t.newUser();
    const c = await comment(t, u, f);
    const h = await firstDm(t, u, c.after, 'The hello came (B11 200)');
    const b = tplOf(h)?.buttons || [];
    const m = /^https:\/\/localhost:3100\/l\/([A-Za-z0-9_-]+)$/.exec(b[0]?.url || '');
    t.expect("Button 1 is {type: 'web_url', title: 'Shop', url}", j(b[0]), b[0]?.type === 'web_url' && b[0]?.title === 'Shop');
    t.must(`Base set: button 1 url is ${BASE}/l/<code> (unset → the owner URL ${SHOP}: the mode is not on)`, b[0]?.url ?? 'none', !!m);
    const pp = payloadParts(b[1]?.payload);
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').length > 0);
    const opening = ofType(out, 'opening_message')[0];
    const links = await rows(t, 'tracked', [f.a.id]);
    const l1 = links.find((x) => x.code === m[1]);
    t.expect('app.tracked_links has that code: slot button_1, target_url the owner URL', j(l1), !!l1 && l1.slot === 'button_1' && l1.target_url === SHOP);
    t.expect("…and instagram_outgoing_message_public_id = the hello's igm_…", `${l1?.instagram_outgoing_message_public_id} · hello row ${opening?.public_id} · payload igm ${pp?.igm}`, !!l1 && l1.instagram_outgoing_message_public_id === opening?.public_id && opening?.public_id === pp?.igm);
    const g = await fetch(`${API}/l/${m[1]}`, { redirect: 'manual' }).catch((e) => ({ status: 0, headers: new Headers(), err: e.message }));
    t.expect(`GET ${API}/l/<code> answers 302 to ${SHOP}`, `${g.status} → ${g.headers.get('location')}${g.err ? ` ${g.err}` : ''}`, g.status === 302 && g.headers.get('location') === SHOP);
    t.step('Follow ask with the base set (S-STEP-20 step 5)');
    await tap(t, u, { title: 'Next' }, 'She taps "Next"');
    const ask = await nthDm(t, u, c.after, 2, 'The follow ask came (B11 200)');
    const ab = tplOf(ask)?.buttons || [];
    t.expect('(S-STEP-20 step 5) With the base set the profile url is still the plain instagram.com link', ab[0]?.url ?? 'none', ab[0]?.url === `https://www.instagram.com/${t.account}`);
    t.setUser(u, { follows: true });
    await tap(t, u, { title: "I'm following" }, "She follows, then taps \"I'm following\"");
    const m1 = await nthDm(t, u, c.after, 3, 'Message 1 (text + link button) came');
    const m1b = tplOf(m1)?.buttons || [];
    const mm = /^https:\/\/localhost:3100\/l\/([A-Za-z0-9_-]+)$/.exec(m1b[0]?.url || '');
    t.expect('(S-STEP-30 base set) Message 1 button url is <base>/l/<code>', m1b[0]?.url ?? 'none', !!mm);
    const m2 = await nthDm(t, u, c.after, 4, 'Message 2 (cards) came');
    const els = tplOf(m2)?.elements || [];
    const cardCodes = els.map((e) => /\/l\/([A-Za-z0-9_-]+)$/.exec(e.buttons?.[0]?.url || '')?.[1] || null);
    const links2 = await waitRows(t, 'tracked', [f.a.id], (r) => r.length >= 4, { timeout: 20_000 });
    const lm1 = links2.find((x) => x.code === mm?.[1]);
    t.expect('(S-STEP-30 base set) Its tracked link: slot button_1, target_url the owner URL', j(lm1), !!lm1 && lm1.slot === 'button_1' && lm1.target_url === SHOP);
    const lc = cardCodes.map((code) => links2.find((x) => x.code === code));
    t.expect('(S-STEP-33 step 3) Card urls are tracked links with slot card_1 and card_2', j(lc.map((x) => x && { slot: x.slot, target: x.target_url })), lc.length === 2 && lc[0]?.slot === 'card_1' && lc[1]?.slot === 'card_2' && lc[0]?.target_url === 'https://shop.example.com/lamp' && lc[1]?.target_url === 'https://shop.example.com/bowl');
    const ff = links2.filter((x) => /instagram\.com/.test(x.target_url || ''));
    t.expect('No tracked link was made for the profile button', j(ff), ff.length === 0);
    noSenderActions(t, u);
  }),

  /* ------------------------------------------------------------------ 06 */
  C('S-STEP-06', 'Hello without a next button', {}, async (t) => {
    const kw = uniqWord(t, 'k');
    const post = t.post({ keyword: kw });
    const a = await liveAuto(t, { trigger: 'comment', post, keywords: [kw], hello: { text: 'Shop now', buttons: [{ title: 'Shop', action: 'link', url: 'https://shop.example.com' }] }, messages: ['Here it is'], live: false, allowFail: true });
    useSettings(t, a, 'hello version has only a link button (no next button); go-live tried');
    if (!a.created || a.created.status >= 300) {
      expectRefusal(t, 'The save itself refused the hello with no next button (next_button_missing)', a.created, { fieldReason: 'next_button_missing' });
      return;
    }
    const r = await goLiveRetry(t, a.id);
    const refused = expectRefusal(t, 'Go-live refused: 409 automation_not_ready, steps.hello.versions.0.buttons · next_button_missing', r, { status: 409, reason: 'automation_not_ready', field: 'steps.hello.versions.0.buttons', fieldReason: 'next_button_missing' });
    const row = (await rows(t, 'autoRow', [a.id]))[0];
    t.expect('The automation is not live', row?.status ?? 'none', row && row.status !== 'live');
    if (!refused && r.status === 200) {
      t.step('Go-live allowed: does the run get stuck?');
      const u = t.newUser();
      const c = await comment(t, u, { post, kw });
      const h = await firstDm(t, u, c.after, 'The hello came');
      t.expect('B11 has only web_url buttons', j(tplOf(h)?.buttons), (tplOf(h)?.buttons || []).every((x) => x.type === 'web_url'));
      const m1 = await waitSends(t, u, 2, { after: c.after, timeout: 60_000 });
      t.expect('Message 1 goes out right after the hello', callsText(m1), m1.length >= 2);
    }
  }),

  /* ------------------------------------------------------------------ 07 */
  C('S-STEP-07', 'Hello versions', { timeoutMs: 25 * 60_000 }, async (t) => {
    await accountSettings(t, { opening_hour_limit: 700 });
    const VS = ['V1', 'V2', 'V3'];
    const steps = { hello: { on: true, versions: VS.map((text) => ({ text, buttons: [{ title: 'Send it', action: 'next' }] })) }, messages: [{ kind: 'text', text: 'Done, here it is', wait_minutes: 0 }] };
    const f = await commentAuto(t, { steps }, 'hello with 3 versions V1/V2/V3 (each a next button); 20 users; opening_hour_limit 700 for speed (put back)');
    t.must('The plan has message_versions', 'checked', await feature(t, 'message_versions'));
    const users = Array.from({ length: 20 }, () => t.newUser());
    t.step('20 users comment');
    const marks = {};
    for (const u of users) marks[u.id] = (await comment(t, u, f)).after;
    const got = {};
    await t.waitFor(() => users.every((u) => okSends(t, u, marks[u.id]).length >= 1), { timeout: 15 * 60_000, every: 2000 });
    for (const u of users) got[u.id] = textOf(okSends(t, u, marks[u.id])[0] || null);
    t.must('Every user got her hello', users.filter((u) => !got[u.id]).map((u) => u.username).join(', ') || 'all 20', users.every((u) => got[u.id]));
    const runs = await waitRows(t, runsAllSql, [f.a.id], (r) => r.length >= 20, { timeout: 30_000, label: 'All runs of the automation' });
    const verOf = {};
    for (const r of runs) verOf[r.user_id] = r.version_numbers?.hello;
    const bad = users.filter((u) => `V${verOf[u.id]}` !== got[u.id]);
    t.expect('Each run: version_numbers.hello (1–3) matches the B11 payload.text', bad.length ? bad.map((u) => `${u.username}: run ${verOf[u.id]} vs "${got[u.id]}"`).join(' | ') : 'all 20 match', bad.length === 0);
    t.expect('All three versions show up', j(tally(users.map((u) => verOf[u.id]))), new Set(users.map((u) => verOf[u.id])).size === 3);
    t.step('Ten tap, ten type "yes"');
    const tappers = users.slice(0, 10);
    const typers = users.slice(10);
    for (const u of tappers) await tap(t, u, {}, `@${u.username} taps`);
    for (const u of typers) await dm(t, u, 'yes');
    await t.waitFor(() => users.every((u) => okSends(t, u, marks[u.id]).length >= 2), { timeout: 3 * 60_000, every: 2000 });
    const want = { runs: tally(users.map((u) => `hello.${verOf[u.id]}`)), taps: tally(tappers.map((u) => `hello.${verOf[u.id]}`)), typed: tally(typers.map((u) => `hello.${verOf[u.id]}`)) };
    const eq = (x, y) => j(Object.fromEntries(Object.entries(x).sort())) === j(Object.fromEntries(Object.entries(y).sort()));
    await t.waitFor(async () => {
      const cs = await peek(t, 'counts', [f.a.id]);
      return eq(sum(cs, 'runs_by_version'), want.runs) && eq(sum(cs, 'taps_by_version'), want.taps) && eq(sum(cs, 'typed_by_version'), want.typed);
    }, { timeout: 3 * 60_000, every: 3000 });
    const cs = await rows(t, 'counts', [f.a.id]);
    t.expect('runs_by_version (summed over slots) matches the drawn versions', `${j(sum(cs, 'runs_by_version'))} · want ${j(want.runs)}`, eq(sum(cs, 'runs_by_version'), want.runs));
    t.expect('taps_by_version matches the tappers\' versions', `${j(sum(cs, 'taps_by_version'))} · want ${j(want.taps)}`, eq(sum(cs, 'taps_by_version'), want.taps));
    t.expect('typed_by_version matches the typers\' versions', `${j(sum(cs, 'typed_by_version'))} · want ${j(want.typed)}`, eq(sum(cs, 'typed_by_version'), want.typed));
  }),

  /* ------------------------------------------------------------------ 08 */
  C('S-STEP-08', 'Hello wait "human"', { timeoutMs: 12 * 60_000 }, async (t) => {
    await accountSettings(t, { opening_hour_limit: 700 });
    const f = await commentAuto(t, { hello: hello({ wait: 'human' }), messages: ['Here it is'] }, 'hello wait "human" (30–90 s); 5 users; opening_hour_limit 700 so the slot pace does not hide the wait (put back)');
    const users = Array.from({ length: 5 }, () => t.newUser());
    const T = {};
    const marks = {};
    for (const u of users) {
      T[u.id] = Date.now();
      marks[u.id] = (await comment(t, u, f)).after;
    }
    const first = {};
    await t.waitFor(async () => {
      for (const o of await peek(t, openingSql, [f.a.id])) if (!first[o.user_id]) first[o.user_id] = o;
      return users.every((u) => first[u.id]);
    }, { timeout: 60_000, every: 700 });
    await rows(t, openingSql, [f.a.id], 'Opening rows (first look)');
    const waits = users.map((u) => (first[u.id] ? secs(first[u.id].created_at, first[u.id].not_before) : null));
    t.expect('Each opening row: not_before is 30–90 s after created_at (+ up to 2 s answer delay)', waits.join(' s, ') + ' s', waits.every((w) => w != null && w >= 30 && w <= 92));
    t.expect('The waits differ between the 5 users', waits.join(', '), new Set(waits).size > 1);
    await t.waitFor(() => users.every((u) => okSends(t, u, marks[u.id]).length >= 1), { timeout: 6 * 60_000, every: 1500 });
    const late = users.map((u) => {
      const c = okSends(t, u, marks[u.id])[0];
      return c ? Math.round((calledAt(c) - T[u.id]) / 1000) : null;
    });
    t.expect('Call log: every hello B11 came at least 30 s after her comment', late.join(' s, ') + ' s', late.every((x) => x != null && x >= 30));
  }),

  /* ------------------------------------------------------------------ 09 */
  C('S-STEP-09', 'Hello wait "slow"', { timeoutMs: 14 * 60_000 }, async (t) => {
    const f = await commentAuto(t, { hello: hello({ wait: 'slow' }), messages: ['Here it is'] }, 'hello wait "slow" (300 s)');
    const u = t.newUser();
    const T = Date.now();
    const c = await comment(t, u, f);
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').length > 0);
    const o = ofType(out, 'opening_message')[0];
    const w = secs(o?.created_at, o?.not_before);
    t.expect('The opening row: not_before at least 300 s after created_at', `${w} s`, w != null && w >= 300);
    const early = await t.waitFor(() => (sendsTo(t, u, c.after).length ? sendsTo(t, u, c.after) : null), { timeout: 290_000, every: 2000 });
    t.expect('No B11 before T + 300 s', early ? `${callsText(early)} at ${Math.round((calledAt(early[0]) - T) / 1000)} s` : 'none before 290 s', !early || calledAt(early[0]) - T >= 300_000);
    const h = await firstDm(t, u, c.after, 'One B11 after 300 s', 4 * 60_000);
    t.expect('The hello B11 came at T + 300 s or later', `${Math.round((calledAt(h) - T) / 1000)} s`, calledAt(h) - T >= 300_000);
    const all = await quietSends(t, u, c.after, 3000);
    t.expect('Exactly one hello B11', callsText(all), all.length === 1);
  }),

  /* ------------------------------------------------------------------ 10 */
  C('S-STEP-10', 'Hello off', {}, async (t) => {
    const f = await commentAuto(t, { messages: ['Here is your guide'] }, 'hello, follow, email, phone off; one plain text message "Here is your guide"');
    const u = t.newUser();
    const c = await comment(t, u, f);
    const d = await firstDm(t, u, c.after, 'The first DM came (B11 200)');
    const b = bodyOf(d);
    t.expect("B11 {recipient: {comment_id}, message: {text: 'Here is your guide'}}", j({ recipient: b.recipient, message: b.message }), String(b.recipient?.comment_id) === String(c.comment_id) && b.recipient?.id === undefined && j(b.message) === j({ text: 'Here is your guide' }));
    const out = await outRows(t, f.a, u, (rs) => rs.some((o) => o.status === 'sent'));
    const m = out.filter((o) => o.message_type === 'message');
    t.expect('One row: message_type message, message_number 1, channel private_reply', outText(out), out.length === 1 && m.length === 1 && m[0].message_number === 1 && m[0].channel === 'private_reply');
    const run = await lastRun(t, f.a, u, (r) => r.status === 'completed', { timeout: 30_000 });
    t.expect('The run is completed', runText(run), run?.status === 'completed');
    noSenderActions(t, u);
  }),

  /* ------------------------------------------------------------------ 11 */
  // Alone + db_row_change: the plan switch multiple_public_reply_lines is turned off for the whole demo team (an
  // entitlement override on magnozy_ti, removed at the end). The automation goes live first (go-live refuses 2 lines
  // on a plan without the switch), then the switch goes off.
  C('S-STEP-11', 'Public reply', { relatedTo: ['S-STEP-12'], lane: 'alone', needs: ['db_row_change'], timeoutMs: 8 * 60_000 }, async (t) => {
    const LINES = ['Sent you a DM!', 'Check your inbox'];
    const f = await commentAuto(t, { hello: hello(), publicReply: LINES, mentionReply: false, messages: ['Here it is'] }, 'hello + public reply lines "Sent you a DM!", "Check your inbox"; mention off (meepzo-be turns it on when not sent; S-STEP-13 is the mention case); plan without multiple_public_reply_lines (DB override)');
    t.step('DB change on magnozy_ti: the plan without multiple_public_reply_lines (entitlement override, removed at the end)');
    await planWithout(t, 'multiple_public_reply_lines');
    const many = await feature(t, 'multiple_public_reply_lines');
    t.must('Setup: the plan reads multiple_public_reply_lines = false now (GET /billing/entitlements)', String(many), many === false);
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came (B11 200)');
    const r12 = await t.waitFor(() => t.calls({ user: u, code: 'B12', after: c.after }).filter((x) => x.status === 200)[0] || null, { timeout: 120_000 });
    t.must('A B12 public reply came', callsText(t.calls({ user: u, code: 'B12', after: c.after })), !!r12);
    const text = bodyOf(r12).message;
    t.expect('B12 is POST /{comment_id}/replies', `${r12.method} ${r12.path}`, r12.method === 'POST' && r12.path.includes(`/${c.comment_id}/replies`));
    if (many) t.expect('B12 body {message: <one of the lines>} (the plan has multiple_public_reply_lines, so a line is drawn)', j(bodyOf(r12)), LINES.includes(text));
    else t.expect("B12 body {message: 'Sent you a DM!'} (first line: plan without multiple_public_reply_lines)", j(bodyOf(r12)), text === LINES[0]);
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'public_reply').some((o) => o.status === 'sent'));
    const pr = ofType(out, 'public_reply');
    t.expect('One row: message_type public_reply, lane reply, channel comment_reply, sent', outText(pr), pr.length === 1 && pr[0].lane === 'reply' && pr[0].channel === 'comment_reply' && pr[0].status === 'sent');
    const log = (await waitRows(t, 'logs', [String(c.comment_id)], (r) => r.some((l) => l.public_reply_status === 'sent'), { timeout: 20_000 })).find((l) => l.automation === f.a.id);
    t.expect('Comment log: public_reply_status sent, public_reply_text = the B12 text, public_reply_at set', j(log && { s: log.public_reply_status, text: log.public_reply_text, at: log.public_reply_at }), log?.public_reply_status === 'sent' && log?.public_reply_text === text && !!log?.public_reply_at);
    await t.sleep(8000);
    const b12 = t.calls({ user: u, code: 'B12', after: c.after });
    t.expect('Exactly one B12', callsText(b12), b12.length === 1);
  }),

  /* ------------------------------------------------------------------ 12 */
  C('S-STEP-12', 'Several reply lines', { timeoutMs: 20 * 60_000 }, async (t) => {
    await accountSettings(t, { opening_hour_limit: 700 });
    const LINES = ['A', 'B', 'C'];
    const f = await commentAuto(t, { hello: hello(), publicReply: LINES, mentionReply: false, messages: ['Here it is'] }, 'public reply lines A, B, C (@mention off); 6 users one by one; opening_hour_limit 700 for speed (put back)');
    t.must('The plan has multiple_public_reply_lines', 'checked', await feature(t, 'multiple_public_reply_lines'));
    const sent = [];
    for (let i = 0; i < 6; i++) {
      const u = t.newUser();
      const c = await comment(t, u, f);
      const r12 = await t.waitFor(() => t.calls({ user: u, code: 'B12', after: c.after }).filter((x) => x.status === 200)[0] || null, { timeout: 4 * 60_000 });
      t.must(`User ${i + 1}: a B12 came`, callsText(t.calls({ user: u, code: 'B12', after: c.after })), !!r12);
      sent.push(bodyOf(r12).message);
    }
    const repeats = sent.filter((x, i) => i > 0 && x === sent[i - 1]);
    t.expect('No two B12 in a row have the same line', sent.join(' → '), repeats.length === 0);
    t.expect('More than one line shows up', sent.join(', '), new Set(sent).size > 1);
    const st = (await rows(t, 'replyState', [f.a.id]))[0];
    t.expect('automation_reply_states.last_text_number = the last line sent', `${st?.last_text_number} · last line ${sent[5]} (= ${LINES.indexOf(sent[5]) + 1})`, st && Number(st.last_text_number) === LINES.indexOf(sent[5]) + 1);
  }),

  /* ------------------------------------------------------------------ 13 */
  C('S-STEP-13', 'Reply with @mention', {}, async (t) => {
    const LINES = ['Sent you a DM!', 'Check your inbox'];
    const f = await commentAuto(t, { hello: hello(), publicReply: LINES, mentionReply: true, messages: ['Here it is'] }, 'as S-STEP-11 + is_public_reply_mention_enabled');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came (B11 200)');
    const r12 = await t.waitFor(() => t.calls({ user: u, code: 'B12', after: c.after }).filter((x) => x.status === 200)[0] || null, { timeout: 120_000 });
    t.must('A B12 came', callsText(t.calls({ user: u, code: 'B12', after: c.after })), !!r12);
    const text = bodyOf(r12).message;
    t.expect(`B12 body {message: '@${u.username} <line>'}`, j(bodyOf(r12)), LINES.some((l) => text === `@${u.username} ${l}`));
    const log = (await waitRows(t, 'logs', [String(c.comment_id)], (r) => r.some((l) => l.public_reply_status === 'sent'), { timeout: 20_000 })).find((l) => l.automation === f.a.id);
    t.expect('Comment log public_reply_text is the same text', log?.public_reply_text ?? 'none', log?.public_reply_text === text);
  }),

  /* ------------------------------------------------------------------ 14 */
  C('S-STEP-14', 'Reply like a person', { timeoutMs: 50 * 60_000 }, async (t) => {
    await accountSettings(t, { opening_hour_limit: 700 });
    const f = await commentAuto(t, { hello: hello(), publicReply: ['Sent you a DM!', 'Check your inbox', 'Look at your DMs'], likePerson: true, mentionReply: false, replyHourLimit: 100, messages: ['Here it is'] }, 'reply like a person on, 3 lines, public_reply_hour_limit 100 (to keep the run short), 30 users; opening_hour_limit 700 (put back)');
    t.must('The plan has reply_like_person', 'checked', await feature(t, 'reply_like_person'));
    const users = Array.from({ length: 30 }, () => t.newUser());
    const cid = {};
    const marks = {};
    for (const u of users) {
      const c = await comment(t, u, f);
      cid[u.id] = String(c.comment_id);
      marks[u.id] = c.after;
    }
    t.step('Wait for all 30 first DMs');
    await t.waitFor(() => users.every((u) => okSends(t, u, marks[u.id]).length >= 1), { timeout: 15 * 60_000, every: 3000 });
    t.must('All 30 first DMs are sent', `${users.filter((u) => okSends(t, u, marks[u.id]).length >= 1).length} of 30`, users.every((u) => okSends(t, u, marks[u.id]).length >= 1));
    t.step('Wait until every public reply is sent or skipped');
    const done = (ls) => ls.length >= 30 && ls.every((l) => ['sent', 'skipped', 'failed'].includes(l.public_reply_status));
    const logs = await waitRows(t, logsAllSql, [f.a.id], done, { timeout: 30 * 60_000, every: 10_000, label: 'Comment logs of the 30 comments' });
    const skipped = logs.filter((l) => l.public_reply_skip_reason === 'random');
    t.expect('About 20 % skipped with reason random (6 of 30; 2–11 covers 98 % of fair draws, the list says 3–10 is normal)', `${skipped.length} random skips · statuses ${j(tally(logs.map((l) => `${l.public_reply_status}/${l.public_reply_skip_reason || '-'}`)))}`, skipped.length >= 2 && skipped.length <= 11);
    const byComment = Object.fromEntries(users.map((u) => [cid[u.id], u]));
    const wrongSkip = skipped.filter((l) => t.calls({ user: byComment[l.instagram_comment_id], code: 'B12' }).length > 0);
    t.expect('Skipped comments have no B12 call', wrongSkip.map((l) => l.instagram_comment_id).join(', ') || 'none', wrongSkip.length === 0);
    const others = logs.filter((l) => l.public_reply_skip_reason !== 'random');
    const notOne = others.filter((l) => t.calls({ user: byComment[l.instagram_comment_id], code: 'B12' }).filter((x) => x.status === 200).length !== 1);
    t.expect('Every other comment got exactly one B12', notOne.map((l) => `${l.instagram_comment_id}:${l.public_reply_status}`).join(', ') || 'all one', notOne.length === 0);
    const times = users.flatMap((u) => t.calls({ user: u, code: 'B12' }).filter((x) => x.status === 200).map(calledAt)).sort((x, y) => x - y);
    const gaps = times.slice(1).map((x, i) => Math.round((x - times[i]) / 100) / 10);
    t.expect('B12 calls are at least 20 s apart', `gaps ${gaps.join(', ')} s`, gaps.every((g) => g >= 19.5));
    const perHour = times.map((x) => times.filter((y) => y >= x && y < x + 3_600_000).length);
    t.expect('No more than public_reply_hour_limit (100) B12 in one hour', `max ${Math.max(0, ...perHour)} in an hour`, Math.max(0, ...perHour) <= 100);
  }),

  /* ------------------------------------------------------------------ 15 */
  C('S-STEP-15', 'Reply already made', { lane: 'alone', needs: ['db_row_change'], timeoutMs: 15 * 60_000 }, async (t) => {
    const kw = uniqWord(t, 'k');
    const post = t.post({ keyword: kw });
    const spec = { trigger: 'comment', post, keywords: [kw], hello: hello({ wait: 'slow' }), publicReply: ['Sent you a DM!'], messages: ['Here it is'] };
    const a1 = await liveAuto(t, { ...spec, label: 'one' });
    const a2 = await liveAuto(t, { ...spec, label: 'two' });
    useSettings(t, [a1, a2], 'two live comment automations, same keyword and post; hello wait slow (300 s); public reply on');
    const u = t.newUser();
    const c = await comment(t, u, { post, kw });
    const cidS = String(c.comment_id);
    const logs = await waitRows(t, 'logs', [cidS], (r) => r.length >= 2, { timeout: 60_000 });
    const ign = logs.find((l) => l.automation_run_id == null);
    const ran = logs.find((l) => l.automation_run_id != null);
    t.expect("The other automation's log is ignored · comment_already_answered", j(ign && { s: ign.overall_status, r: ign.ignored_reason }), ign?.overall_status === 'ignored' && ign?.ignored_reason === 'comment_already_answered');
    t.must('One automation started the run', j(logs.map((l) => ({ a: l.automation, run: l.automation_run_id }))), !!ran);
    t.step('Inside the 300 s: one row change (saved, put back at the end)');
    const db = await openOwnerSession(t, { label: 'S-STEP-15 comment log' });
    const dbName = (await db.query('SELECT current_database() AS d')).rows[0]?.d;
    t.must('The write session is on magnozy_ti', dbName, dbName === 'magnozy_ti');
    const old = (await db.query('SELECT id, public_reply_status FROM app.automation_comment_logs WHERE instagram_comment_id = $1 AND automation_run_id IS NULL', [cidS])).rows;
    t.log(`saved old values: ${j(old)}`);
    onEnd(t, async () => {
      for (const o of old) await db.query('UPDATE app.automation_comment_logs SET public_reply_status = $1 WHERE id = $2', [o.public_reply_status, o.id]).catch((e) => t.log(`put back failed: ${e.message}`));
      t.log(`put back ${old.length} comment log row(s)`);
    });
    const upd = await db.query("UPDATE app.automation_comment_logs SET public_reply_status = 'sent' WHERE instagram_comment_id = $1 AND automation_run_id IS NULL", [cidS]);
    t.must('One comment log row (the ignored one) now stands for another run\'s reply', `${upd.rowCount} row(s)`, upd.rowCount >= 1);
    await firstDm(t, u, c.after, 'The hello came after the 300 s wait', 8 * 60_000);
    const after = await waitRows(t, 'logs', [cidS], (r) => r.some((l) => l.automation_run_id != null && ['skipped', 'sent', 'failed'].includes(l.public_reply_status)), { timeout: 90_000 });
    const runLog = after.find((l) => l.automation_run_id != null);
    t.expect("The run's log: public_reply_status skipped, public_reply_skip_reason duplicate", j(runLog && { s: runLog.public_reply_status, r: runLog.public_reply_skip_reason }), runLog?.public_reply_status === 'skipped' && runLog?.public_reply_skip_reason === 'duplicate');
    await t.sleep(5000);
    const b12 = t.calls({ user: u, code: 'B12', after: c.after });
    t.expect('No B12 for that comment', callsText(b12), b12.length === 0);
  }),

  /* ------------------------------------------------------------------ 16 */
  C('S-STEP-16', 'Hide comment', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), hide: true, messages: ['Here it is'] }, 'hello + hide comment after the DM');
    const u = t.newUser();
    const c = await comment(t, u, f);
    const cidS = String(c.comment_id);
    await firstDm(t, u, c.after, 'The hello came (B11 200)');
    const b20 = await t.waitFor(() => t.calls({ code: 'B20', after: c.after }).find((x) => x.path.includes(cidS)) || null, { timeout: 120_000 });
    t.must('A B20 call for her comment came', callsText(t.calls({ code: 'B20', after: c.after })), !!b20);
    t.expect('B20 is POST /{comment_id} with hide=true', `${b20.method} ${b20.path} ${cut(bodyOf(b20), 120)}`, b20.method === 'POST' && b20.path.includes(`/${cidS}`) && /hide=true|"hide":\s*true/.test(`${b20.path} ${b20.request}`));
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'hide_comment').some((o) => o.status === 'sent'));
    const hc = ofType(out, 'hide_comment');
    t.expect('A row message_type hide_comment, lane reply, channel comment_hide, then sent', outText(hc), hc.length === 1 && hc[0].lane === 'reply' && hc[0].channel === 'comment_hide' && hc[0].status === 'sent');
    const log = (await waitRows(t, 'logs', [cidS], (r) => r.some((l) => l.hide_status === 'sent'), { timeout: 20_000 })).find((l) => l.automation === f.a.id);
    t.expect('Comment log: hide_status sent, hidden_at set', j(log && { s: log.hide_status, at: log.hidden_at }), log?.hide_status === 'sent' && !!log?.hidden_at);
    const ic = (await waitRows(t, 'comment', [cidS], (r) => r[0]?.is_hidden === true, { timeout: 20_000 }))[0];
    t.expect('app.instagram_comments: is_hidden true, hidden_at set', j(ic), ic?.is_hidden === true && !!ic?.hidden_at);
    const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
    const r = await callRetry(t, 'GET', `${APP}/social/instagram/accounts/${cha}/comments?media_id=${f.post.id}&limit=50`);
    const d = t.meepzo.lib.dataOf(r);
    const list = Array.isArray(d) ? d : d?.items || [];
    const item = list.find((x) => x.commenter?.username === u.username || x.text === f.kw);
    t.expect('GET …/comments shows the comment hidden (is_hidden true)', `${r.status} ${j(item && { text: item.text, is_hidden: item.is_hidden })}`, r.status === 200 && item?.is_hidden === true);
  }),

  /* ------------------------------------------------------------------ 17 */
  C('S-STEP-17', 'No reply before the DM', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), publicReply: ['Sent you a DM!'], hide: true, messages: ['Here it is'] }, 'hello + public reply + hide; her first DM answered user_blocked_551 (switch, 1 time)');
    const u = t.newUser();
    t.setSwitch('user_blocked_551', { target: 'B11', user: u, times: 1 });
    const c = await comment(t, u, f);
    const cidS = String(c.comment_id);
    const first = await t.waitFor(() => sendsTo(t, u, c.after)[0] || null, { timeout: 150_000 });
    t.must('Her first DM was tried and refused by the switch', callsText(sendsTo(t, u, c.after)), !!first && first.status !== 200);
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').some((o) => !['waiting', 'sending'].includes(o.status)), { timeout: 60_000 });
    const o = ofType(out, 'opening_message')[0];
    t.expect('The opening_message row ends skipped · person_error', `${o?.status} · ${o?.reason}`, o?.status === 'skipped' && o?.reason === 'person_error');
    const run = await lastRun(t, f.a, u, (r) => !['running', 'waiting'].includes(r.status), { timeout: 30_000 });
    t.expect('The run ends', runText(run), !!run && !['running', 'waiting'].includes(run.status));
    await t.sleep(15_000);
    const b12 = t.calls({ user: u, code: 'B12', after: c.after });
    const b20 = t.calls({ code: 'B20', after: c.after }).filter((x) => x.path.includes(cidS));
    t.expect('No B12 and no B20 for that comment', `B12: ${callsText(b12)} · B20: ${callsText(b20)}`, b12.length === 0 && b20.length === 0);
    const log = (await rows(t, 'logs', [cidS])).find((l) => l.automation === f.a.id);
    t.expect('Comment log: public_reply_status and hide_status are not sent', j(log && { reply: log.public_reply_status, hide: log.hide_status }), !!log && log.public_reply_status !== 'sent' && log.hide_status !== 'sent');
    addNote(t, 'Optional step 5 (switch down until the 1/5/15-minute tries end, about 21 min) was not run.');
  }),

  /* ------------------------------------------------------------------ 18 */
  C('S-STEP-18', 'Live comment', { relatedTo: ['S-TRIG-02'] }, async (t) => {
    await startLive(t, 'TI S-STEP-18 live');
    const kw = uniqWord(t, 'k');
    const a = await liveAuto(t, { trigger: 'live_comment', keywords: [kw], hello: hello({ wait: 'now' }), messages: ['Here it is'] });
    useSettings(t, a, 'live_comment, hello wait now + next button; public reply and hide off');
    const u = t.newUser();
    const r = await act2(t, 'live_comment', { user: u, text: kw }, `She comments "${kw}" on the Live`);
    const h = await firstDm(t, u, r.after, 'The first DM came (B11 200)');
    t.expect('B11 uses recipient.comment_id', j(recipOf(h)), isPR(h) && String(recipOf(h).comment_id) === String(r.comment_id));
    const out = await outRows(t, a, u, (rs) => ofType(rs, 'opening_message').some((o) => o.status === 'sent'));
    const o = ofType(out, 'opening_message')[0];
    t.expect('The row: lane fast, channel private_reply', outText(out), o?.lane === 'fast' && o?.channel === 'private_reply');
    await t.sleep(8000);
    const b12 = t.calls({ user: u, code: 'B12', after: r.after });
    const b20 = t.calls({ code: 'B20', after: r.after });
    const out2 = await outRows(t, a, u);
    t.expect('No B12 or B20; no public_reply or hide_comment row', `B12 ${b12.length} · B20 ${b20.length} · rows ${outText(out2)}`, !b12.length && !b20.length && !ofType(out2, 'public_reply').length && !ofType(out2, 'hide_comment').length);
    const log = (await rows(t, 'logs', [String(r.comment_id)])).find((l) => l.automation === a.id);
    t.expect("The log's public_reply_status and hide_status stay off", j(log && { reply: log.public_reply_status, hide: log.hide_status }), log?.public_reply_status === 'off' && log?.hide_status === 'off');
    t.step('A copy with is_public_reply_enabled: true');
    const b = await liveAuto(t, { trigger: 'live_comment', label: 'copy with reply', keywords: [uniqWord(t, 'c')], hello: hello(), messages: ['Here it is'], fields: { is_public_reply_enabled: true, public_reply_texts: ['Sent you a DM!'] }, allowFail: true });
    if (b.created && b.created.status >= 300) expectRefusal(t, 'The copy is refused (here already by the save): reason not_allowed (is_public_reply_enabled)', b.created, { fieldReason: 'not_allowed' });
    else expectRefusal(t, 'Go-live of the copy is refused: 409, reason not_allowed (is_public_reply_enabled)', b.goLive, { status: 409, fieldReason: 'not_allowed' });
  }),

  /* ------------------------------------------------------------------ 19 */
  C('S-STEP-19', 'Follow check: following', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), follow: true, messages: ['Here it is'] }, 'hello + follow (one version); she follows the account');
    const u = t.newUser({ follows: true });
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came (B11 200)');
    const tp = await tap(t, u, {}, 'She taps the hello');
    const b10 = await t.waitFor(() => t.calls({ user: u, code: 'B10', after: tp.after })[0] || null, { timeout: 60_000 });
    t.must('A B10 profile read came after her tap', callsText(t.calls({ user: u, code: 'B10', after: tp.after })), !!b10);
    const path = decodeURIComponent(`${b10.path} ${String(b10.request || '').split('\n')[0]}`).replace(/access_token=[^&\s]*/, 'access_token=…'); // the call row keeps the query in its request line, not in path
    t.expect(`B10 GET /{igsid}?fields=name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user`, `${b10.method} ${path}`, b10.method === 'GET' && path.includes(`/${u.id}`) && path.includes('fields=name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user'));
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'follow_check').some((o) => o.status !== 'waiting' && o.status !== 'sending'));
    const fc = ofType(out, 'follow_check')[0];
    t.expect('A follow_check row: lane fast, channel null', outText(out), fc?.lane === 'fast' && fc?.channel == null);
    t.expect('The follow_check row ends sent · following', `${fc?.status} · ${fc?.reason}`, fc?.status === 'sent' && fc?.reason === 'following');
    const m1 = await nthDm(t, u, c.after, 2, 'The next step (message 1) went out');
    t.expect('Message 1 went after the profile read', `B10 #${b10.id} · message #${m1.id}`, m1.id > b10.id);
    const out2 = await outRows(t, f.a, u);
    t.expect('No follow_request row', outText(out2), ofType(out2, 'follow_request').length === 0);
    const ct = await contactOf(t, u);
    t.expect('app.contacts: is_following_account true, follow_checked_at set', j(ct && { f: ct.is_following_account, at: ct.follow_checked_at }), ct?.is_following_account === true && !!ct?.follow_checked_at);
  }),

  /* ------------------------------------------------------------------ 20 */
  C('S-STEP-20', 'Follow ask', { relatedTo: ['S-STEP-05'] }, async (t) => {
    const f = await commentAuto(t, { hello: hello(), follow: { text: 'Follow us first', profile: 'Open profile', following: "I'm following" }, messages: ['Here it is'] }, "follow version {text: 'Follow us first', profile 'Open profile', following \"I'm following\"}; she does not follow");
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came (B11 200)');
    await tap(t, u, {}, 'She taps the hello');
    const ask = await nthDm(t, u, c.after, 2, 'The follow ask came (B11 200)');
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'follow_request').some((o) => o.status === 'sent'));
    const fc = ofType(out, 'follow_check')[0];
    const fr = ofType(out, 'follow_request')[0];
    t.expect('The follow_check row ends sent · not_following', `${fc?.status} · ${fc?.reason}`, fc?.status === 'sent' && fc?.reason === 'not_following');
    const b = bodyOf(ask);
    const p = tplOf(ask) || {};
    const btn = p.buttons || [];
    const pp = payloadParts(btn[1]?.payload);
    t.expect('B11 recipient {id: her igsid}', j(b.recipient), b.recipient?.id === idOf(u));
    t.expect("Template: type template, template_type button, text 'Follow us first'", j({ type: msgOf(ask).attachment?.type, tt: p.template_type, text: p.text }), msgOf(ask).attachment?.type === 'template' && p.template_type === 'button' && p.text === 'Follow us first');
    t.expect(`Button 1: {type: web_url, title: 'Open profile', url: 'https://www.instagram.com/${t.account}'}`, j(btn[0]), btn[0]?.type === 'web_url' && btn[0]?.title === 'Open profile' && btn[0]?.url === `https://www.instagram.com/${t.account}`);
    t.expect("Button 2: {type: postback, title: \"I'm following\", payload <aut>::<run>::<igm of the follow_request row>}", `${j(btn[1])} · follow_request row ${fr?.public_id}`, btn[1]?.type === 'postback' && btn[1]?.title === "I'm following" && pp?.aut === f.a.id && pp?.igm === fr?.public_id);
    const run = await lastRun(t, f.a, u, (r) => r.waiting_for === 'follow', { timeout: 20_000 });
    t.expect('Run waiting · follow; version_numbers.follow_asks 1; payload run_… = the run', runText(run), run?.status === 'waiting' && run?.waiting_for === 'follow' && Number(run?.version_numbers?.follow_asks) === 1 && pp?.run === run?.public_id);
    addNote(t, 'Step 5 (LINK_REDIRECT_BASE_URL set → the profile url stays the plain instagram.com link) runs inside S-STEP-05 (restartMode link-redirect-base).');
  }),

  /* ------------------------------------------------------------------ 21 */
  C('S-STEP-21', 'Follow versions', { timeoutMs: 20 * 60_000 }, async (t) => {
    await accountSettings(t, { opening_hour_limit: 700 });
    const FV = ['F1 please follow us first', 'F2 follow us, then tap'];
    const steps = {
      hello: { on: true, versions: [{ text: 'Want the free guide?', buttons: [{ title: 'Send it', action: 'next' }] }] },
      follow: { on: true, versions: FV.map((text) => ({ text, profile_button_title: 'Open profile', following_button_title: "I'm following" })) },
      messages: [{ kind: 'text', text: 'Here it is', wait_minutes: 0 }],
    };
    const f = await commentAuto(t, { steps }, 'follow step with 2 versions F1/F2; 10 users who do not follow; each taps "I\'m following" twice without following; opening_hour_limit 700 (put back)');
    t.must('The plan has message_versions', 'checked', await feature(t, 'message_versions'));
    const users = Array.from({ length: 10 }, () => t.newUser());
    const res = await Promise.all(
      users.map(async (u) => {
        const c = await comment(t, u, f);
        if ((await waitSends(t, u, 1, { after: c.after, timeout: 6 * 60_000 })).length < 1) return { u, err: 'no hello' };
        await tap(t, u, {}, `@${u.username} taps the hello`);
        for (let n = 2; n <= 3; n++) {
          if ((await waitSends(t, u, n, { after: c.after, timeout: 90_000 })).length < n) return { u, err: `no ask ${n - 1}` };
          await tap(t, u, { title: "I'm following" }, `@${u.username} taps "I'm following" (not following)`);
        }
        const cs = await waitSends(t, u, 4, { after: c.after, timeout: 90_000 });
        return { u, asks: cs.slice(1, 4).map(textOf) };
      }),
    );
    const broken = res.filter((x) => x.err || x.asks.length < 3);
    t.must('Every user got three follow asks', broken.map((x) => `${x.u.username}: ${x.err || x.asks.length}`).join(', ') || 'all 10', broken.length === 0);
    const runs = await rows(t, runsAllSql, [f.a.id], 'All runs of the automation');
    const ver = Object.fromEntries(runs.map((r) => [r.user_id, r.version_numbers?.follow]));
    const mixed = res.filter((x) => new Set(x.asks).size !== 1);
    t.expect('Each run: all three follow-ask texts are the same version', mixed.map((x) => `${x.u.username}: ${x.asks.join(' / ')}`).join(' | ') || 'all same', mixed.length === 0);
    const wrong = res.filter((x) => FV[Number(ver[x.u.id]) - 1] !== x.asks[0]);
    t.expect('version_numbers.follow on the run is that version', wrong.map((x) => `${x.u.username}: run ${ver[x.u.id]} vs "${x.asks[0]}"`).join(' | ') || 'all match', wrong.length === 0);
    t.expect('Both versions show up across the 10 runs', j(tally(res.map((x) => x.asks[0]))), new Set(res.map((x) => x.asks[0])).size === 2);
  }),

  /* ------------------------------------------------------------------ 22 */
  C('S-STEP-22', 'Profile read errors', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), follow: true, messages: ['Here it is'] }, 'hello + follow; she does not follow; B10 answers 500 two times (switch) for the follow check');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came (B11 200)');
    t.step('Wait for meepzo-be\'s new-contact profile read (before the switch)');
    const pr = await t.waitFor(() => t.calls({ user: u, code: 'B10', after: c.after }).find((x) => x.status === 200) || null, { timeout: 45_000 });
    t.log(pr ? `new-contact profile read: #${pr.id}` : 'no new-contact profile read seen in 45 s');
    await t.sleep(2000);
    const before = await contactOf(t, u, 'Her contact before the follow check');
    t.setSwitch('down', { target: 'B10', user: u, times: 2 });
    const tp = await tap(t, u, {}, 'She taps the hello');
    const two = await t.waitFor(() => (t.calls({ user: u, code: 'B10', after: tp.after }).length >= 2 ? t.calls({ user: u, code: 'B10', after: tp.after }) : null), { timeout: 60_000 });
    const b10 = t.calls({ user: u, code: 'B10', after: tp.after });
    const gap = two ? (calledAt(b10[1]) - calledAt(b10[0])) / 1000 : null;
    t.expect('Two B10 calls, both 500, 2–5 s apart', `${callsText(b10.map((x) => ({ ...x, request: '' })))} · gap ${gap} s`, !!two && b10[0].status === 500 && b10[1].status === 500 && gap >= 1.9 && gap <= 5.5);
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'follow_check').some((o) => o.status !== 'waiting' && o.status !== 'sending'));
    const fc = ofType(out, 'follow_check')[0];
    t.expect('The follow_check row ends sent · assumed_following', `${fc?.status} · ${fc?.reason}`, fc?.status === 'sent' && fc?.reason === 'assumed_following');
    const m1 = await nthDm(t, u, c.after, 2, 'No follow ask: the next step (message 1) is saved and sent');
    t.expect('The second DM is message 1, not a follow ask', cut(textOf(m1), 80), textOf(m1) === 'Here it is' && ofType(await outRows(t, f.a, u), 'follow_request').length === 0);
    const after = await contactOf(t, u, 'Her contact after the follow check');
    t.expect('Nothing saved on the contact by the follow check (is_following_account and follow_checked_at unchanged)', `before ${before?.is_following_account}/${before?.follow_checked_at} · after ${after?.is_following_account}/${after?.follow_checked_at}`, String(before?.is_following_account) === String(after?.is_following_account) && String(before?.follow_checked_at) === String(after?.follow_checked_at));
    if (before && before.follow_checked_at != null) addNote(t, `The list says "stay null": meepzo-be's new-contact profile read (B10 #${pr?.id}, before the tap) already set is_following_account=${before.is_following_account} and follow_checked_at; the check is that the failed follow check saved nothing more.`);
  }),

  /* ------------------------------------------------------------------ 23 */
  C('S-STEP-23', 'Email question', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), email: ['What is your email?'], messages: ['Here it is'] }, "email step wordings ['What is your email?']");
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came (B11 200)');
    await tap(t, u, {}, 'She taps the hello');
    const q = await nthDm(t, u, c.after, 2, 'The email question came (B11 200)');
    const b = bodyOf(q);
    t.expect("B11 {recipient: {id}, message: {text: 'What is your email?'}} with no quick_replies key", j({ recipient: b.recipient, message: b.message }), b.recipient?.id === idOf(u) && j(b.message) === j({ text: 'What is your email?' }));
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'email_question').length > 0);
    const eq = ofType(out, 'email_question');
    t.expect('A row message_type email_question, channel direct', outText(eq), eq.length === 1 && eq[0].channel === 'direct');
    const run = await lastRun(t, f.a, u, (r) => r.waiting_for === 'email', { timeout: 20_000 });
    t.expect('Run waiting · email; version_numbers.email 1, email_asks 1', runText(run), run?.status === 'waiting' && run?.waiting_for === 'email' && Number(run?.version_numbers?.email) === 1 && Number(run?.version_numbers?.email_asks) === 1);
  }),

  /* ------------------------------------------------------------------ 24 */
  C('S-STEP-24', 'Phone question', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), phone: ['Your phone number?'], messages: ['Here it is'] }, "phone step wordings ['Your phone number?']");
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came (B11 200)');
    await tap(t, u, {}, 'She taps the hello');
    const q = await nthDm(t, u, c.after, 2, 'The phone question came (B11 200)');
    const b = bodyOf(q);
    t.expect("B11 {recipient: {id}, message: {text: 'Your phone number?'}}, no quick_replies", j({ recipient: b.recipient, message: b.message }), b.recipient?.id === idOf(u) && j(b.message) === j({ text: 'Your phone number?' }));
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'phone_question').length > 0);
    const pq = ofType(out, 'phone_question');
    t.expect('A row message_type phone_question, channel direct', outText(pq), pq.length === 1 && pq[0].channel === 'direct');
    const run = await lastRun(t, f.a, u, (r) => r.waiting_for === 'phone', { timeout: 20_000 });
    t.expect('Run waiting · phone; version_numbers.phone_asks 1', runText(run), run?.status === 'waiting' && run?.waiting_for === 'phone' && Number(run?.version_numbers?.phone_asks) === 1);
  }),

  /* ------------------------------------------------------------------ 25 */
  C('S-STEP-25', 'Question wordings', {}, async (t) => {
    const W = ['W1 what is your email?', 'W2 your email please?', 'W3 send us your email'];
    const f = await commentAuto(t, { hello: hello(), email: W, messages: ['Here it is'] }, 'email step wordings W1, W2, W3; she answers "nope" three times');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came (B11 200)');
    await tap(t, u, {}, 'She taps the hello');
    const q1 = await nthDm(t, u, c.after, 2, 'Question 1 came');
    const r1 = await lastRun(t, f.a, u, (r) => r.waiting_for === 'email', { timeout: 20_000, label: 'Her run after question 1' });
    const n1 = r1?.version_numbers?.email;
    const texts = [textOf(q1)];
    for (let i = 0; i < 3; i++) {
      await dm(t, u, 'nope');
      const q = await nthDm(t, u, c.after, 3 + i, `Re-ask ${i + 1} came`);
      texts.push(textOf(q));
      if (i === 0) {
        const r2 = await lastRun(t, f.a, u, (r) => Number(r.version_numbers?.email_asks) >= 2, { timeout: 20_000, label: 'Her run after re-ask 1' });
        t.expect('After the first re-ask version_numbers.email is not N1', `N1 ${n1} → ${r2?.version_numbers?.email}`, r2 && r2.version_numbers?.email != null && String(r2.version_numbers.email) !== String(n1));
      }
    }
    t.expect('Every question text is one of the wordings', texts.join(' | '), texts.every((x) => W.includes(x)));
    const same = texts.filter((x, i) => i > 0 && x === texts[i - 1]);
    t.expect('Each re-ask uses a wording other than the one just before', texts.join(' → '), same.length === 0);
    const out = await outRows(t, f.a, u);
    t.expect('The email question was asked 4 times (first + 3 re-asks: a new email_question row each, or the same row reopened with asks + 1)', askText(ofType(out, 'email_question')), timesAsked(ofType(out, 'email_question')) === 4);
  }),

  /* ------------------------------------------------------------------ 26 */
  C('S-STEP-26', 'Missing wording', { timeoutMs: 15 * 60_000 }, async (t) => {
    t.step('A blank wording cannot go live');
    const kwB = uniqWord(t, 'b');
    const draft = await liveAuto(t, { trigger: 'comment', label: 'blank wording', post: t.post({ keyword: kwB }), keywords: [kwB], hello: hello(), email: ['W1 what is your email?', '   '], messages: ['Here it is'], live: false, allowFail: true });
    if (draft.created && draft.created.status < 300) {
      const r = await goLiveRetry(t, draft.id);
      expectRefusal(t, 'Go-live refuses a blank wording: 409, steps.email.wordings.1 · text_invalid', r, { status: 409, field: 'steps.email.wordings.1', fieldReason: 'text_invalid' });
    } else {
      const e = errorOf(draft.created);
      t.expect('A blank wording is refused (here already by the save, 400)', `${e.status} ${j(e.errors)}`, e.status === 400 && e.errors.some((x) => x.field.startsWith('steps.email.wordings')));
    }
    t.step('The run\'s wording number points to a wording that is gone');
    await accountSettings(t, { extra_delay_seconds_min: 20, extra_delay_seconds_max: 20 });
    const W = ['W1 what is your email?', 'W2 your email please?', 'W3 send us your email'];
    const f = await commentAuto(t, { hello: hello(), email: W, messages: ['Here it is'] }, 'email wordings W1/W2/W3; account extra delay 20 s (put back) holds the question ~20 s so the owner can shorten the list to ["W1"] while it waits');
    let done = false;
    for (let i = 0; i < 4 && !done; i++) {
      const u = t.newUser();
      const c = await comment(t, u, f);
      await firstDm(t, u, c.after, `User ${i + 1}: the hello came`);
      await tap(t, u, {}, `User ${i + 1} taps the hello`);
      const rowsQ = await outRows(t, f.a, u, (rs) => ofType(rs, 'email_question').length > 0, { timeout: 15_000, label: `User ${i + 1}: the email question row` });
      const q = ofType(rowsQ, 'email_question')[0];
      if (!q) {
        t.expect(`User ${i + 1}: the email_question row was saved`, outText(rowsQ), false);
        break;
      }
      const hold = secs(q.created_at, q.not_before);
      t.log(`user ${i + 1}: wording_number ${q.wording_number}, status ${q.status}, waits ${hold} s`);
      if (Number(q.wording_number) === 1) {
        t.log('wording 1 drawn: try a new user');
        await nthDm(t, u, c.after, 2, `User ${i + 1}: question (W1) came`);
        continue;
      }
      t.must(`The question waits (extra delay) so the list can change first: status ${q.status}, not_before − created_at`, `${hold} s`, q.status === 'waiting' && hold >= 10);
      const steps = { ...f.a.body.steps, email: { on: true, wordings: ['W1 what is your email?'] } };
      const p = await callRetry(t, 'PATCH', `${APP}/automations/${f.a.id}`, { body: { steps }, idempotent: true });
      t.must('PATCH steps.email.wordings to ["W1 …"] (live edit) saved', `${p.status} ${cut(p.text, 200)}`, p.status === 200);
      const qq = await nthDm(t, u, c.after, 2, 'The question went out');
      t.expect(`B11 message.text is the English default "${DEFAULT_EMAIL_Q}" (wording ${q.wording_number} is gone)`, j(msgOf(qq)), msgOf(qq).text === DEFAULT_EMAIL_Q);
      done = true;
    }
    t.must('A run drew wording 2 or 3 (4 tries)', done ? 'yes' : 'every try drew wording 1', done);
  }),

  /* ------------------------------------------------------------------ 27 */
  C('S-STEP-27', 'Email saved', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), email: ['What is your email?'], messages: ['Here it is'] }, 'run waits email (as S-STEP-23); she answers with a quick reply whose payload has spaces and capitals');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    await tap(t, u, {}, 'She taps the hello');
    await nthDm(t, u, c.after, 2, 'The email question came');
    const run0 = await lastRun(t, f.a, u, (r) => r.waiting_for === 'email', { timeout: 20_000 });
    await act2(t, 'quick_reply', { user: u, payload: ' Jane.Doe@Example.COM ', text: 'Jane.Doe@Example.COM' }, 'She sends the email as a quick reply');
    const ct = await t.waitFor(async () => {
      const x = await peekContact(t, u);
      return x && x.email ? x : null;
    }, { timeout: 30_000, every: 1500 });
    const cRow = await contactOf(t, u);
    t.expect("app.contacts.email is 'jane.doe@example.com', email_collected_at set", j(cRow && { email: cRow.email, at: cRow.email_collected_at }), cRow?.email === 'jane.doe@example.com' && !!cRow?.email_collected_at);
    const ev = await runEvents(t, run0.public_id, (r) => r.some((e) => e.event_type === 'email_received'));
    t.expect('app.automation_run_events has email_received', ev.map((e) => e.event_type).join(', '), ev.some((e) => e.event_type === 'email_received'));
    const m1 = await nthDm(t, u, c.after, 3, 'The next step (message 1) went out');
    t.expect('Message 1 is the next DM', cut(textOf(m1), 80), textOf(m1) === 'Here it is');
    const run = await lastRun(t, f.a, u, (r) => r.waiting_for !== 'email', { timeout: 20_000 });
    t.expect('The run left the email wait', runText(run), run && run.waiting_for !== 'email');
    if (!ct) t.log('email not seen in 30 s');
  }),

  /* ------------------------------------------------------------------ 28 */
  C('S-STEP-28', 'Phone saved', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), phone: ['Your phone number?'], messages: ['Here it is'] }, 'run waits phone (as S-STEP-24)');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    await tap(t, u, {}, 'She taps the hello');
    await nthDm(t, u, c.after, 2, 'The phone question came');
    const run0 = await lastRun(t, f.a, u, (r) => r.waiting_for === 'phone', { timeout: 20_000 });
    await act2(t, 'phone', { user: u, value: '+1 (555) 123-4567' }, "She sends '+1 (555) 123-4567'");
    await t.waitFor(async () => (await peekContact(t, u))?.phone || null, { timeout: 30_000, every: 1500 });
    const ct = await contactOf(t, u);
    t.expect("app.contacts.phone is '+15551234567', phone_collected_at set", j(ct && { phone: ct.phone, at: ct.phone_collected_at }), ct?.phone === '+15551234567' && !!ct?.phone_collected_at);
    const ev = await runEvents(t, run0.public_id, (r) => r.some((e) => e.event_type === 'phone_received'));
    t.expect('app.automation_run_events has phone_received', ev.map((e) => e.event_type).join(', '), ev.some((e) => e.event_type === 'phone_received'));
    const m1 = await nthDm(t, u, c.after, 3, 'The next step (message 1) went out');
    t.expect('Message 1 is the next DM', cut(textOf(m1), 80), textOf(m1) === 'Here it is');
  }),

  /* ------------------------------------------------------------------ 29 */
  C('S-STEP-29', 'Text message', {}, async (t) => {
    const TEXT = asciiText(1000);
    const f = await dmAuto(t, { messages: [TEXT] }, 'dm_keyword, hello off, one text message of exactly 1000 bytes');
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const m = await firstDm(t, u, d.after, 'The message came (B11 200)');
    const b = bodyOf(m);
    t.expect('B11 {recipient: {id}, message: {text}} with no attachment', j({ recipient: b.recipient, keys: Object.keys(b.message || {}) }), b.recipient?.id === idOf(u) && j(Object.keys(b.message || {})) === j(['text']));
    t.expect('The text is exactly the 1000-byte text, not cut', `${bytes(b.message?.text)} bytes · same: ${b.message?.text === TEXT}`, b.message?.text === TEXT && bytes(TEXT) === 1000);
    noSenderActions(t, u);
  }),

  /* ------------------------------------------------------------------ 30 */
  C('S-STEP-30', 'Text with buttons', { relatedTo: ['S-STEP-05'] }, async (t) => {
    const f = await dmAuto(
      t,
      { hello: { text: 'Shop or next?', buttons: [{ title: 'Shop', action: 'link', url: SHOP }, { title: 'Next', action: 'next' }] }, messages: [{ kind: 'text', text: 'Our shop', buttons: [{ title: 'Shop', url: SHOP }] }] },
      "dm_keyword; message {kind:'text', text:'Our shop', buttons:[Shop → https://shop.example.com/a]}. A hello with a link button first: in the normal mode (base unset) it also proves S-STEP-05's unset half",
    );
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const h = await firstDm(t, u, d.after, 'The hello came');
    const hb = tplOf(h)?.buttons || [];
    await tap(t, u, { title: 'Next' }, 'She taps "Next"');
    const m = await nthDm(t, u, d.after, 2, 'The text with buttons came');
    const p = tplOf(m) || {};
    const btn = p.buttons || [];
    t.expect("B11 attachment.type template, payload.template_type button, payload.text 'Our shop'", j({ type: msgOf(m).attachment?.type, tt: p.template_type, text: p.text }), msgOf(m).attachment?.type === 'template' && p.template_type === 'button' && p.text === 'Our shop');
    t.expect("buttons: [{type: 'web_url', title: 'Shop', url}]", j(btn), btn.length === 1 && btn[0].type === 'web_url' && btn[0].title === 'Shop');
    const links = await rows(t, 'tracked', [f.a.id]);
    const tracked = /\/l\/([A-Za-z0-9_-]+)$/.exec(btn[0]?.url || '');
    if (!tracked) {
      t.expect('Base unset (normal mode): the url is the owner URL', btn[0]?.url ?? 'none', btn[0]?.url === SHOP);
      t.expect('(S-STEP-05 unset half) The hello link button is {web_url, Shop, owner URL}', j(hb[0]), hb[0]?.type === 'web_url' && hb[0]?.title === 'Shop' && hb[0]?.url === SHOP);
      t.expect('Base unset: no app.tracked_links row', j(links), links.length === 0);
    } else {
      const l = links.find((x) => x.code === tracked[1]);
      t.expect('Base set: app.tracked_links row with slot button_1 and target_url the owner URL', j(l), !!l && l.slot === 'button_1' && l.target_url === SHOP);
    }
    addNote(t, tracked ? 'Ran with LINK_REDIRECT_BASE_URL set.' : 'Ran with LINK_REDIRECT_BASE_URL unset (normal mode). The set half is proven by S-STEP-05 (restartMode link-redirect-base), whose message 1 is this same text + button.');
  }),

  /* ------------------------------------------------------------------ 31 */
  C('S-STEP-31', 'Text with image', {}, async (t) => {
    const up = await upload(t, 'image');
    const f = await dmAuto(t, { messages: [{ kind: 'text', text: 'Look', image_upload_id: up }] }, `dm_keyword; message {kind:'text', text:'Look', image_upload_id:'${up}'}`);
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const cs = await waitSends(t, u, 2, { after: d.after, timeout: 90_000 });
    t.must('Two B11 came', callsText(sendsTo(t, u, d.after)), cs.length >= 2);
    const b21 = t.calls({ code: 'B21', after: d.after });
    const att = msgOf(cs[0]).attachment;
    const attId = (() => {
      try {
        return JSON.parse(responseOf(b21[0]).body).attachment_id;
      } catch {
        return null;
      }
    })();
    t.expect('Call order: B21 upload, then B11 image, then B11 text', `B21 #${b21[0]?.id} · #${cs[0].id} · #${cs[1].id}`, b21.length >= 1 && b21[0].id < cs[0].id && cs[0].id < cs[1].id);
    t.expect("First B11 {message: {attachment: {type: 'image', payload: {attachment_id: <B21's id>}}}}", `${j(msgOf(cs[0]))} · B21 answered ${attId}`, att?.type === 'image' && !!att?.payload?.attachment_id && String(att.payload.attachment_id) === String(attId));
    t.expect("Second B11 {message: {text: 'Look'}}", j(msgOf(cs[1])), j(msgOf(cs[1])) === j({ text: 'Look' }));
    const out = await outRows(t, f.a, u, (rs) => rs.filter((o) => o.status === 'sent').length >= 2);
    t.expect('Two rows for message 1: the image row saved first, then the text row; both channel direct', outText(out) + ` · kinds ${out.map((o) => o.message_kind).join(', ')}`, out.length >= 2 && out[0].message_kind === 'image' && out[1].message_kind === 'text' && out.slice(0, 2).every((o) => o.channel === 'direct' && Number(o.message_number) === 1));
  }),

  /* ------------------------------------------------------------------ 32 */
  C('S-STEP-32', 'Image / audio / file', {}, async (t) => {
    const ups = { image: await upload(t, 'image'), audio: await upload(t, 'audio'), file: await upload(t, 'file') };
    const f = await dmAuto(t, { messages: ['image', 'audio', 'file'].map((k) => ({ kind: k, upload_id: ups[k] })) }, 'dm_keyword; messages image, audio (wav), file (pdf)');
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const cs = await waitSends(t, u, 3, { after: d.after, timeout: 120_000 });
    t.must('Three B11 came', callsText(sendsTo(t, u, d.after)), cs.length >= 3);
    const b21 = t.calls({ code: 'B21', after: d.after });
    const ansId = (c) => {
      try {
        return String(JSON.parse(responseOf(c).body).attachment_id);
      } catch {
        return null;
      }
    };
    const kinds = ['image', 'audio', 'file'];
    for (const k of kinds) {
      const up = b21.find((c) => bodyOf(c).message?.attachment?.type === k);
      const ub = bodyOf(up);
      t.expect(`B21 for the ${k}: {platform: 'instagram', message: {attachment: {type: '${k}', payload: {url, is_reusable: true}}}}`, cut(ub, 300), ub.platform === 'instagram' && ub.message?.attachment?.type === k && !!ub.message?.attachment?.payload?.url && ub.message?.attachment?.payload?.is_reusable === true);
      const send = cs.find((c) => msgOf(c).attachment?.type === k);
      t.expect(`B11 for the ${k}: {recipient: {id}, message: {attachment: {type: '${k}', payload: {attachment_id: <that id>}}}}`, `${cut(bodyOf(send), 200)} · B21 answered ${up ? ansId(up) : 'none'}`, !!send && recipOf(send).id === idOf(u) && String(msgOf(send).attachment?.payload?.attachment_id) === ansId(up));
    }
    const at = await waitRows(t, 'attach', [String(t.accountUserId), Object.values(ups)], (r) => r.length >= 3, { timeout: 20_000 });
    t.expect('app.instagram_attachments has one row per upload', j(at.map((x) => ({ up: x.upload_public_id, id: x.attachment_id }))), Object.values(ups).every((id) => at.filter((x) => x.upload_public_id === id).length === 1));
    t.step('A second user: no new upload');
    const u2 = t.newUser();
    const d2 = await dm(t, u2, f.kw);
    const cs2 = await waitSends(t, u2, 3, { after: d2.after, timeout: 120_000 });
    const b21b = t.calls({ code: 'B21', after: d2.after });
    t.expect('No new B21 for the second user', callsText(b21b), b21b.length === 0);
    const sameIds = kinds.every((k) => String(msgOf(cs2.find((c) => msgOf(c).attachment?.type === k) || {}).attachment?.payload?.attachment_id) === String(msgOf(cs.find((c) => msgOf(c).attachment?.type === k)).attachment?.payload?.attachment_id));
    t.expect('The same attachment_ids are sent to her', callsText(cs2), cs2.length >= 3 && sameIds);
  }),

  /* ------------------------------------------------------------------ 33 */
  C('S-STEP-33', 'Cards', { relatedTo: ['S-STEP-05'] }, async (t) => {
    const cards = [{ title: 'Lamp', subtitle: 'Brass', url: 'https://shop.example.com/lamp' }, { title: 'Bowl', url: 'https://shop.example.com/bowl', button_title: 'Buy' }];
    const f = await dmAuto(t, { messages: [{ kind: 'cards', cards }] }, 'dm_keyword; cards Lamp (subtitle Brass, url) and Bowl (url, button "Buy")');
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const m = await firstDm(t, u, d.after, 'The cards came (B11 200)');
    const p = tplOf(m) || {};
    const els = p.elements || [];
    t.expect("B11 attachment.type template, payload.template_type generic", j({ type: msgOf(m).attachment?.type, tt: p.template_type }), msgOf(m).attachment?.type === 'template' && p.template_type === 'generic');
    t.expect(`Card 1: {title 'Lamp', subtitle 'Brass', buttons [{web_url, '${VISIT_LINK}', url}]} (missing button title → "${VISIT_LINK}")`, j(els[0]), els[0]?.title === 'Lamp' && els[0]?.subtitle === 'Brass' && els[0]?.buttons?.length === 1 && els[0].buttons[0].type === 'web_url' && els[0].buttons[0].title === VISIT_LINK && !!els[0].buttons[0].url);
    t.expect("Card 2: {title 'Bowl', buttons [{web_url, 'Buy', url}]}, no subtitle", j(els[1]), els[1]?.title === 'Bowl' && els[1]?.subtitle === undefined && els[1]?.buttons?.[0]?.type === 'web_url' && els[1].buttons[0].title === 'Buy' && !!els[1].buttons[0].url);
    t.expect('No image_url in any card', j(els.map((e) => e.image_url ?? null)), els.every((e) => e.image_url === undefined));
    t.step('A card picture at go-live');
    const up = await upload(t, 'image');
    const pic = await liveAuto(t, { trigger: 'dm_keyword', label: 'card picture', keywords: [uniqWord(t, 'p')], messages: [{ kind: 'cards', cards: [{ ...cards[0], image_upload_id: up }, cards[1]] }], allowFail: true });
    const ans = pic.goLive || pic.created;
    const e = errorOf(ans);
    t.expect('Card 1 with image_upload_id: go-live refused 409 feature_not_offered (card_images)', `${e.status} ${e.reason} ${j(e.errors)} ${cut(ans?.text, 200)}`, e.status === 409 && (e.reason === 'feature_not_offered' || e.errors.some((x) => x.reason === 'feature_not_offered')) && /card_images/.test(ans?.text || ''));
    t.step("Card 1's button_title set to ''");
    const steps = { ...f.a.body.steps, messages: [{ kind: 'cards', wait_minutes: 0, cards: [{ ...cards[0], button_title: '' }, cards[1]] }] };
    const pr = await callRetry(t, 'PATCH', `${APP}/automations/${f.a.id}`, { body: { steps }, idempotent: true });
    if (pr.status !== 200) {
      t.expect("button_title '' cannot be saved (so a card button title is never empty)", `${pr.status} ${cut(pr.text, 300)}`, pr.status === 400);
    } else {
      const u2 = t.newUser();
      const d2 = await dm(t, u2, f.kw);
      const m2 = await firstDm(t, u2, d2.after, 'The cards came again');
      const t1 = tplOf(m2)?.elements?.[0]?.buttons?.[0]?.title;
      t.expect(`With button_title '' card 1's B11 button title is "${VISIT_LINK}" (never empty)`, j(t1), t1 === VISIT_LINK);
    }
    addNote(t, 'With the base URL set (S-STEP-05, restartMode link-redirect-base) the card urls are tracked links card_1 / card_2.');
  }),

  /* ------------------------------------------------------------------ 34 */
  C('S-STEP-34', 'Quick replies', {}, async (t) => {
    const f = await dmAuto(t, { messages: [{ kind: 'quick_replies', text: 'Pick one', replies: ['Red', 'Blue'] }] }, "dm_keyword; quick replies 'Pick one' [Red, Blue]");
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const m = await firstDm(t, u, d.after, 'The quick replies came (B11 200)');
    const msg = msgOf(m);
    const qr = msg.quick_replies || [];
    const pp = payloadParts(qr[0]?.payload);
    t.expect("B11 {recipient: {id}, message: {text: 'Pick one', quick_replies: [...]}}", j(bodyOf(m)), recipOf(m).id === idOf(u) && msg.text === 'Pick one' && qr.length === 2);
    t.expect("quick_replies = [{content_type: text, title: Red, payload P}, {content_type: text, title: Blue, payload P}] (same P)", j(qr), qr[0]?.content_type === 'text' && qr[0]?.title === 'Red' && qr[1]?.content_type === 'text' && qr[1]?.title === 'Blue' && !!pp && qr[1]?.payload === qr[0]?.payload);
    const out = await outRows(t, f.a, u, (rs) => rs.some((o) => o.status === 'sent'));
    const run = await lastRun(t, f.a, u);
    t.expect('P = <aut>::<run>::<igm of this row>', `${qr[0]?.payload} · automation ${f.a.id} · run ${run?.public_id} · row ${out[0]?.public_id}`, pp?.aut === f.a.id && pp?.run === run?.public_id && pp?.igm === out[0]?.public_id);
    const tq = await act2(t, 'quick_reply', { user: u, text: 'Red' }, 'She taps "Red"');
    const wb = tq.payload || requestBodyOf(actCall(t, tq).call);
    const sentPayload = wb?.entry?.[0]?.messaging?.[0]?.message?.quick_reply?.payload;
    t.expect('Her webhook carries quick_reply.payload = that same string', `${sentPayload}`, sentPayload === qr[0]?.payload);
  }),

  /* ------------------------------------------------------------------ 35 */
  C('S-STEP-35', 'Post', {}, async (t) => {
    const P = t.post({ keyword: null });
    const f = await dmAuto(t, { messages: [{ kind: 'post', media_id: String(P.id) }] }, `dm_keyword; message {kind:'post', media_id:'${P.id}'}`);
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const m = await firstDm(t, u, d.after, 'The post share came (B11 200)');
    const b = bodyOf(m);
    t.expect(`B11 {recipient: {id}, message: {attachment: {type: 'MEDIA_SHARE', payload: {id: '${P.id}'}}}}`, j(b), b.recipient?.id === idOf(u) && j(b.message) === j({ attachment: { type: 'MEDIA_SHARE', payload: { id: String(P.id) } } }));
    const out = await outRows(t, f.a, u, (rs) => rs.some((o) => o.status === 'sent'));
    t.expect('The row ends sent', outText(out), out.length === 1 && out[0].status === 'sent');
  }),

  /* ------------------------------------------------------------------ 36 */
  // Part 2 (db_row_change): "a fresh account with no app.instagram_media row" is made on magnozy_ti by saving this
  // account's app.instagram_media rows to a file (reports/cases/S-STEP-36/), deleting them for the DM, and putting
  // them back (same ids, ON CONFLICT DO NOTHING) right after — also in the clean-up if the case stops early.
  C('S-STEP-36', 'Post "newest"', { needs: ['db_row_change'], timeoutMs: 8 * 60_000 }, async (t) => {
    const f = await dmAuto(t, { messages: [{ kind: 'post', media_id: 'newest' }] }, "dm_keyword; message {kind:'post', media_id:'newest'}; posts P1 then P2 stored by a comment on each");
    const P1 = t.post({ keyword: null });
    await t.sleep(1100);
    const P2 = t.post({ keyword: null });
    const u0 = t.newUser();
    await act2(t, 'comment', { user: u0, post_id: P1.id, text: 'nice one' }, 'Another user comments on P1');
    await act2(t, 'comment', { user: u0, post_id: P2.id, text: 'love it' }, 'Another user comments on P2');
    const stored = await waitRows(t, 'media', [String(t.accountUserId)], (r) => r.some((m) => m.instagram_media_id === String(P2.id)), { timeout: 45_000 });
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const m = await firstDm(t, u, d.after, 'The post share came (B11 200)');
    const newest = (await rows(t, 'media', [String(t.accountUserId)], 'Stored posts at send time (newest first)'))[0];
    const att = msgOf(m).attachment || {};
    t.expect("B11 attachment {type: 'MEDIA_SHARE', payload: {id}} with the stored post of the latest published_at", `${j(att)} · newest stored ${newest?.instagram_media_id} (P2 ${P2.id})`, att.type === 'MEDIA_SHARE' && String(att.payload?.id) === String(newest?.instagram_media_id));
    t.log(`stored before the DM: ${stored.map((x) => x.instagram_media_id).join(', ')}`);

    t.step('Part 2: the account with no stored post (DB change on magnozy_ti: its app.instagram_media rows saved to a file, deleted, put back after)');
    const db = await openOwnerSession(t, { label: 'no stored posts' });
    let saved = null;
    let putBackDone = false;
    const putBack = async () => {
      if (putBackDone || !saved) return;
      putBackDone = true;
      const r = await withOwnerDb(t, (c) => c.query('INSERT INTO app.instagram_media SELECT * FROM jsonb_populate_recordset(NULL::app.instagram_media, $1::jsonb) ON CONFLICT DO NOTHING', [JSON.stringify(saved)]), { label: 'put back the posts' });
      t.log(`DB put back: ${r.rowCount} of ${saved.length} app.instagram_media rows inserted again (same ids)${r.rowCount === saved.length ? '' : ' — the others were stored again by meepzo-be meanwhile'}`);
    };
    t.onEnd(putBack);
    try {
      const key = (await db.query("SELECT ca.id, ca.organization_id FROM app.channel_accounts ca WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected'", [String(t.accountUserId)])).rows;
      t.must("Setup: this account's channel account (connected)", `${key.length} row(s)`, key.length === 1);
      const { id: caId, organization_id: orgId } = key[0];
      const all = (await db.query("SELECT coalesce(jsonb_agg(to_jsonb(m) ORDER BY m.id), '[]'::jsonb) AS rows FROM app.instagram_media m WHERE m.organization_id = $1 AND m.channel_account_id = $2", [orgId, caId])).rows[0].rows;
      const dir = fileURLToPath(new URL('../../reports/cases/S-STEP-36/', import.meta.url));
      mkdirSync(dir, { recursive: true });
      const file = `${dir}backup-instagram-media-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
      writeFileSync(file, JSON.stringify(all));
      saved = all;
      t.log(`Saved ${all.length} app.instagram_media rows of this account to ${file}`);
      const del = await db.query('DELETE FROM app.instagram_media WHERE organization_id = $1 AND channel_account_id = $2', [orgId, caId]);
      t.log(`DB change: deleted ${del.rowCount} app.instagram_media rows of this account`);
      const left = (await db.query('SELECT count(*)::int AS n FROM app.instagram_media WHERE organization_id = $1 AND channel_account_id = $2', [orgId, caId])).rows[0].n;
      t.must('Setup: the account has no stored post (app.instagram_media empty for it)', `${left} row(s)`, left === 0);
      await db.close();
      const v = t.newUser();
      const d2 = await dm(t, v, f.kw);
      const out2 = await outRows(t, f.a, v, (rs) => rs.some((o) => o.message_kind === 'post' && !['waiting', 'sending'].includes(o.status)), { timeout: 90_000, label: 'Her message rows (part 2)' });
      const msg = out2.filter((o) => o.message_kind === 'post');
      t.expect('Part 2: the message row ends skipped · cancelled_by_owner', outText(msg), msg.length === 1 && msg[0].message_type === 'message' && msg[0].status === 'skipped' && msg[0].reason === 'cancelled_by_owner');
      const s2 = await quietSends(t, v, d2.after, 8000);
      t.expect('Part 2: no B11 for it', callsText(s2), s2.length === 0);
    } finally {
      await db.close();
      await putBack();
    }
  }),

  /* ------------------------------------------------------------------ 37 */
  C('S-STEP-37', 'Message versions', { timeoutMs: 15 * 60_000 }, async (t) => {
    const M1 = ['A', 'B', 'C'];
    const M2 = ['X', 'Y'];
    const f = await dmAuto(t, { messages: [{ kind: 'text', versions: M1.map((text) => ({ text })) }, { kind: 'text', versions: M2.map((text) => ({ text })) }] }, 'dm_keyword; message 1 versions A/B/C, message 2 versions X/Y; 15 users');
    t.must('The plan has message_versions', 'checked', await feature(t, 'message_versions'));
    const users = Array.from({ length: 15 }, () => t.newUser());
    const marks = {};
    for (const u of users) marks[u.id] = (await dm(t, u, f.kw)).after;
    await t.waitFor(() => users.every((u) => okSends(t, u, marks[u.id]).length >= 2), { timeout: 6 * 60_000, every: 2000 });
    const runs = await rows(t, runsAllSql, [f.a.id], 'All runs of the automation');
    const outAll = await rows(t, `SELECT c.instagram_user_id AS user_id, o.message_number, o.version_number, o.status FROM app.instagram_outgoing_messages o JOIN app.automations a ON a.id = o.automation_id JOIN app.contacts c ON c.id = o.contact_id WHERE a.public_id = $1 ORDER BY o.id`, [f.a.id], 'All planned messages (number, version)');
    const bad = [];
    const pairs = [];
    for (const u of users) {
      const r = runs.find((x) => x.user_id === idOf(u));
      const v = r?.version_numbers?.messages || {};
      const cs = okSends(t, u, marks[u.id]);
      const rowsU = outAll.filter((o) => o.user_id === idOf(u));
      const v1 = Number(v['1']);
      const v2 = Number(v['2']);
      pairs.push([v1, v2]);
      const rowOk = rowsU.find((o) => o.message_number === 1)?.version_number === v1 && rowsU.find((o) => o.message_number === 2)?.version_number === v2;
      const textOk = textOf(cs[0]) === M1[v1 - 1] && textOf(cs[1]) === M2[v2 - 1];
      if (!rowOk || !textOk) bad.push(`${u.username}: run ${j(v)} rows ${j(rowsU.map((o) => [o.message_number, o.version_number]))} texts ${textOf(cs[0])}/${textOf(cs[1])}`);
    }
    t.expect('Per run: version_numbers.messages like {"1":a,"2":b}; each row\'s version_number and each B11 text match', bad.join(' | ') || 'all 15 match', bad.length === 0);
    t.expect('All versions of message 1 show up', j(tally(pairs.map((p) => p[0]))), new Set(pairs.map((p) => p[0])).size === 3);
    t.expect('All versions of message 2 show up', j(tally(pairs.map((p) => p[1]))), new Set(pairs.map((p) => p[1])).size === 2);
    const by1 = {};
    for (const [a, b] of pairs) (by1[a] ||= new Set()).add(b);
    t.expect("Message 1's draw does not decide message 2's (some message-1 version has both X and Y)", j(Object.fromEntries(Object.entries(by1).map(([k, s]) => [k, [...s]]))), Object.values(by1).some((s) => s.size > 1));
  }),

  /* ------------------------------------------------------------------ 38 */
  C('S-STEP-38', 'wait_minutes', { timeoutMs: 12 * 60_000 }, async (t) => {
    const f = await dmAuto(t, { messages: [{ kind: 'text', text: 'Message one', wait_minutes: 0 }, { kind: 'text', text: 'Message two after 5 min', wait_minutes: 5 }] }, 'dm_keyword; message 1 wait 0, message 2 wait_minutes 5');
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    await firstDm(t, u, d.after, 'Message 1 came');
    const out = await outRows(t, f.a, u, (rs) => rs.length >= 2 && rs[0].status === 'sent', { timeout: 30_000 });
    const T1 = ms(out[0]?.sent_at);
    const r2 = out[1];
    t.expect("Message 2's row is saved after message 1's sent result", `msg1 sent ${out[0]?.sent_at} · msg2 created ${r2?.created_at}`, !!r2 && ms(r2.created_at) >= T1 - 1000);
    t.expect("Message 2's not_before is at least T1 + 300 s", `${secs(out[0]?.sent_at, r2?.not_before)} s after T1`, !!r2 && ms(r2.not_before) - T1 >= 299_000);
    const m2 = await nthDm(t, u, d.after, 2, 'Message 2 came', 8 * 60_000);
    t.expect("Message 2's B11 came at least 5 min after T1", `${Math.round((calledAt(m2) - T1) / 1000)} s`, calledAt(m2) - T1 >= 299_000);
  }),

  /* ------------------------------------------------------------------ 39 */
  C('S-STEP-39', 'no_reply, she stays quiet', { relatedTo: ['S-PERSON-13'], timeoutMs: 10 * 60_000 }, async (t) => {
    const f = await dmAuto(t, { messages: [{ kind: 'text', text: 'Message one', wait_minutes: 0 }, { kind: 'text', text: 'Still there?', wait_minutes: 2, condition: 'no_reply' }] }, "dm_keyword; message 2 {condition:'no_reply', wait_minutes:2}; she stays quiet");
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const m1 = await firstDm(t, u, d.after, 'Message 1 came');
    const m2 = await nthDm(t, u, d.after, 2, 'Message 2 came (she sent nothing)', 5 * 60_000);
    const gap = (calledAt(m2) - calledAt(m1)) / 1000;
    t.expect('Message 2 came about 2 min after message 1', `${Math.round(gap)} s`, gap >= 115 && gap <= 210);
    const out = await outRows(t, f.a, u, (rs) => rs.length >= 2 && rs[1].status === 'sent', { timeout: 20_000 });
    t.expect("Message 2's row ends sent", outText(out), out[1]?.status === 'sent');
  }),

  /* ------------------------------------------------------------------ 40 */
  C('S-STEP-40', 'Tags step', {}, async (t) => {
    const w = uniqWord(t, 'v');
    const VIP = `Vip${w}`.slice(0, 50);
    const LEAD = `lead${w}`.slice(0, 50);
    const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
    const ct0 = await callRetry(t, 'POST', `${APP}/contact-tags`, { body: { channel_account_id: cha, name: VIP, color: 'gray' }, idempotent: true });
    const tagId = t.meepzo.lib.dataOf(ct0)?.id;
    t.must(`Account tag "${VIP}" made (POST /contact-tags)`, `${ct0.status} ${cut(ct0.text, 200)}`, ct0.status < 300 && !!tagId);
    onEnd(t, () => callRetry(t, 'DELETE', `${APP}/contact-tags/${tagId}`));
    const f = await dmAuto(t, { messages: ['Here it is'], tags: [VIP.toUpperCase(), LEAD] }, `account tag "${VIP}"; tags step list ["${VIP.toUpperCase()}", "${LEAD}"]`);
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    await firstDm(t, u, d.after, 'Message 1 came');
    await t.waitFor(async () => ((await peekContact(t, u))?.tags || []).length >= 2, { timeout: 30_000, every: 1500 });
    const ct = await contactOf(t, u);
    t.expect(`app.contacts.tags has "${VIP}" (the account's spelling, not "${VIP.toUpperCase()}") and "${LEAD}"`, j(ct?.tags), (ct?.tags || []).includes(VIP) && (ct?.tags || []).includes(LEAD) && !(ct?.tags || []).includes(VIP.toUpperCase()));
    const ev = await rows(t, 'tagEvents', [String(t.accountUserId), idOf(u)]);
    t.expect('app.contact_tag_events: two rows, kind added, source automation, source_automation_id = the automation', j(ev.map((e) => ({ tag: e.tag, kind: e.kind, source: e.source, a: e.source_automation }))), ev.length === 2 && ev.every((e) => e.kind === 'added' && e.source === 'automation' && e.source_automation === f.a.id));
    const run = await lastRun(t, f.a, u, (r) => r.status === 'completed', { timeout: 20_000 });
    t.expect('app.automation_runs.status completed', runText(run), run?.status === 'completed');
  }),

  /* ------------------------------------------------------------------ 41 */
  C('S-STEP-41', 'Tags over 50', {}, async (t) => {
    const w = uniqWord(t, 'g');
    const u = t.newUser();
    await dm(t, u, 'hi');
    const c0 = await t.waitFor(() => peekContact(t, u), { timeout: 30_000, every: 1500 });
    t.must('Her contact exists (she DMed once)', c0?.public_id ?? 'none', !!c0);
    const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
    const names = Array.from({ length: 50 }, (_, i) => `t${w}n${i + 1}`.slice(0, 50));
    onEnd(t, async () => {
      const r = await callRetry(t, 'GET', `${APP}/contact-tags?channel_account_id=${cha}&limit=1000`);
      const d = t.meepzo.lib.dataOf(r);
      const list = (Array.isArray(d) ? d : d?.items || []).filter((x) => String(x.name || '').startsWith(`t${w}`) || String(x.name || '').startsWith(`new`) && String(x.name).endsWith(w));
      for (const x of list) await callRetry(t, 'DELETE', `${APP}/contact-tags/${x.id}`);
      t.log(`cleanup: list ${r.status}, deleted ${list.length} account tags`);
    });
    for (const part of [names.slice(0, 20), names.slice(20, 40), names.slice(40)]) {
      const r = await callRetry(t, 'PATCH', `${APP}/contacts/${c0.public_id}`, { body: { add_tags: part }, idempotent: true });
      t.must(`PATCH contact add_tags (${part.length})`, `${r.status} ${r.status >= 300 ? cut(r.text, 200) : ''}`, r.status === 200);
    }
    const c50 = await contactOf(t, u, 'Her contact with 50 tags');
    t.must('She has 50 tags', `${(c50?.tags || []).length}`, (c50?.tags || []).length === 50);
    const N1 = `new1${w}`.slice(0, 50);
    const N2 = `new2${w}`.slice(0, 50);
    const f = await dmAuto(t, { messages: ['Here it is'], tags: [N1, N2] }, `contact has 50 tags; tags step ["${N1}", "${N2}"]`);
    const mark = logMark();
    const d = await dm(t, u, f.kw);
    await firstDm(t, u, d.after, 'Message 1 came');
    const run = await lastRun(t, f.a, u, (r) => !['running', 'waiting'].includes(r.status), { timeout: 30_000 });
    await t.sleep(3000);
    const ct = await contactOf(t, u);
    t.expect(`app.contacts.tags still 50, without ${N1} and ${N2}`, `${(ct?.tags || []).length} tags · new ones in: ${(ct?.tags || []).filter((x) => x === N1 || x === N2).join(', ') || 'none'}`, (ct?.tags || []).length === 50 && !(ct?.tags || []).includes(N1) && !(ct?.tags || []).includes(N2));
    const ev = (await rows(t, 'tagEvents', [String(t.accountUserId), idOf(u)])).filter((e) => e.tag === N1 || e.tag === N2);
    t.expect('No tag events for them', j(ev), ev.length === 0);
    await expectLog(t, 'Worker log app.contact.tags_dropped_over_limit with droppedTagCount 2', mark, { msg: 'app.contact.tags_dropped_over_limit', where: (o) => o.contactPublicId === c0.public_id }, { test: (o) => o.droppedTagCount === 2, timeout: 20_000 });
    t.expect('The run is completed', runText(run), run?.status === 'completed');
  }),

  /* ------------------------------------------------------------------ 42 */
  C('S-STEP-42', 'Long text with buttons', {}, async (t) => {
    const NAME = 'Abcdefghij'.repeat(6);
    const owner1 = asciiText(984, 'Plain text near the limit. ');
    const owner2 = asciiText(624, 'Button text near the limit. ');
    const owner3 = 'ક'.repeat(330);
    const f = await dmAuto(
      t,
      { messages: [{ kind: 'text', text: `${owner1}{name}` }, { kind: 'text', text: `${owner2}{name}`, buttons: [{ title: 'Shop', url: SHOP }] }, { kind: 'text', text: `${owner3}{name}`, buttons: [{ title: 'Shop', url: SHOP }] }] },
      'name of 60 letters; message 1 plain 990 bytes ending {name}; message 2 630 characters ending {name} + link button; message 3 Gujarati (330 letters × 3 bytes) + {name} + link button',
    );
    const u = t.newUser();
    await t.fakeApi('POST', '/test/users/profile', { user: u.id, name: NAME });
    await dm(t, u, 'hi');
    const named = await t.waitFor(async () => ((await peekContact(t, u))?.full_name === NAME ? true : null), { timeout: 60_000, every: 2000 });
    const c0 = await contactOf(t, u, 'Her contact (name read from her profile)');
    t.must('meepzo-be has her 60-letter name (full_name)', c0?.full_name ?? 'none', !!named);
    const d = await dm(t, u, f.kw);
    const cs = await waitSends(t, u, 3, { after: d.after, timeout: 90_000 });
    t.must('Three messages came', callsText(sendsTo(t, u, d.after)), cs.length >= 3);
    const tx1 = msgOf(cs[0]).text || '';
    const n1 = tx1.slice(owner1.length);
    t.expect('Message 1: B11 message.text at most 1000 bytes; owner text whole; her name cut', `${bytes(tx1)} bytes · name part "${n1}"`, bytes(tx1) <= 1000 && tx1.startsWith(owner1) && n1.length > 0 && n1.length < NAME.length && NAME.startsWith(n1));
    const tx2 = tplOf(cs[1])?.text || '';
    const n2 = tx2.slice(owner2.length);
    t.expect('Message 2: payload.text at most 640 characters and 1000 bytes; owner text whole; name cut', `${tx2.length} chars, ${bytes(tx2)} bytes · name part "${n2}"`, tx2.length <= 640 && bytes(tx2) <= 1000 && tx2.startsWith(owner2) && n2.length > 0 && n2.length < NAME.length && NAME.startsWith(n2));
    const tx3 = tplOf(cs[2])?.text || '';
    const n3 = tx3.slice(owner3.length);
    t.expect('Message 3 (Gujarati): the byte limit cuts first: at most 1000 bytes, far under 640 characters; owner text whole', `${tx3.length} chars, ${bytes(tx3)} bytes · name part "${n3}"`, bytes(tx3) <= 1000 && tx3.length < 640 && tx3.startsWith(owner3) && n3.length > 0 && n3.length <= 10 && NAME.startsWith(n3));
    t.expect('The fake took all three (no text-limit check failed)', cs.slice(0, 3).flatMap((c) => (c.checks || []).filter((x) => !x.ok).map((x) => x.text)).join(' | ') || 'all passed', cs.slice(0, 3).every((c) => (c.checks || []).every((x) => x.ok)));
  }),

  /* ------------------------------------------------------------------ 43 */
  C('S-STEP-43', 'Text with image as the first private reply', {}, async (t) => {
    const beforeUp = t.lastCallId();
    const up = await upload(t, 'image');
    const f = await commentAuto(t, { follow: true, messages: [{ kind: 'text', text: 'Here you go', image_upload_id: up }] }, `comment; hello off, follow on; message 1 {text:'Here you go', image_upload_id:'${up}'}; she follows and never DMed`);
    // meepzo-be uploads a live automation's files to Meta once, in the background, after go-live (R46/WC-32,
    // automation.service.ts:718, 2096; automation.types.ts:425-430). That B21 is not part of the private reply:
    // wait for it (up to 30 s) before she comments, so the "no B21" check below looks only at her comment's sends.
    const pre = await t.waitFor(() => t.calls({ code: 'B21', after: beforeUp }).find((x) => x.status === 200) || null, { timeout: 30_000, every: 500 });
    addNote(t, `Go-live pre-upload of the image (not part of the reply): ${pre ? `#${pre.id} B21 ${pre.status}` : 'not seen in 30 s'}.`);
    const u = t.newUser({ follows: true });
    const c = await comment(t, u, f);
    const m = await firstDm(t, u, c.after, 'Message 1 came (B11 200)');
    const b10 = t.calls({ user: u, code: 'B10', after: c.after });
    t.expect('B10 said following before it', callsText(b10.map((x) => ({ ...x, request: '' }))), b10.some((x) => x.status === 200 && x.id < m.id));
    const b = bodyOf(m);
    t.expect("One B11 {recipient: {comment_id}, message: {text: 'Here you go'}}", j(b), String(b.recipient?.comment_id) === String(c.comment_id) && j(b.message) === j({ text: 'Here you go' }));
    const all = await quietSends(t, u, c.after, 8000);
    const withAtt = all.filter((x) => msgOf(x).attachment);
    const b21 = t.calls({ code: 'B21', after: c.after });
    t.expect('No B21 and no B11 with an attachment', `B21 ${b21.length} · attachment B11 ${withAtt.length} · all ${all.length}`, b21.length === 0 && withAtt.length === 0 && all.length === 1);
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'message').some((o) => o.status === 'sent'));
    const msgs = ofType(out, 'message');
    t.expect('Message 1: one row, channel private_reply; no image row', `${outText(out)} · kinds ${msgs.map((o) => o.message_kind).join(', ')}`, msgs.length === 1 && msgs[0].channel === 'private_reply' && !out.some((o) => o.message_kind === 'image'));
  }),
];

/** Her B11 messages (200) after a call id. */
function okSends(t, u, after) {
  return sendsTo(t, u, after).filter((c) => c.status === 200);
}
