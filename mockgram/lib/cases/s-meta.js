// Group META (S-META-01 … 60): Instagram / Graph API error answers and what meepzo-be does with each.
// Flow list: mockgram/SINGLE-TEST-CASES.md "### META". Helpers: ./_flow.js (shared), ./_meta.js (this group's).
//
// How these cases keep other lanes clean:
//   - every error switch is for one fake user (user-scoped) on this lane's world, times 1 unless the list says more;
//   - every case ends with putBack (./_meta.js): switches off, a reconnect after a 190 / wrong_permission stop, an access
//     check after access_off, a wait for a short stop to end by meepzo-be's own test turn, or (a 24 h / 60 min stop)
//     the "strongest stop" trick: a 190 on the access probe (login_expired replaces every weaker stop) + a reconnect;
//   - cases that break the connection or need a reconnect run on 'own-account' (the last lane, one by one);
//   - cases with outage answers (500 / 502 / no answer) share the exclusive key 'meta-outage': the shared `meta`
//     circuit opens after 5 outage failures in a row across ALL accounts, and 2 accounts in instagram_down at once
//     (≥ 30 % of the connected accounts: 12 since 14 Dec 18:35) start meepzo-be's all-accounts stop (instagram-sending-watch.service.ts);
//   - app-wide state (circuit breakers, app usage, app limit) runs 'alone'.
// The fake's ERRORS list is not changed: the list's "add one to ERRORS" bodies are the fake's newer switches or a
// `custom` switch with exactly that body.
import { baseSettings, expectFields, makeAutomation, openOwnerSession, useSettings, uniqWord } from './_flow.js';
import { readOnlySql } from '../case-report.js';
import { fastJobId, openFastQueue } from '../move-time-jobs.js';
import { statuses, waitUser } from './_helpers.js';
import { addUser, runAction } from '../actions.js';
import { statSync } from 'node:fs';
// _meta.js is imported with its mtime, so an edit is picked up without restarting the fake.
const M = await import(`./_meta.js?v=${Math.round(statSync(new URL('./_meta.js', import.meta.url)).mtimeMs)}`);

const { MIN } = M;
const HOUR = 60 * MIN;
const SPREAD_WAIT = 7 * MIN; // see the note above S-META-01
const GROUP = 'META';
const ALL4 = (r) => ({ slow: r, reply: r, fast: r, broadcast: r });
const rawSleep = (ms) => new Promise((r) => setTimeout(r, Math.max(0, ms)));
const ms = M.msOf;
const PRICE_TEXT = 'Here is our price list.';
const OUTAGE = 'meta-outage';

/* ------------------------------------------------------------------ */
/* small helpers of this file                                          */
/* ------------------------------------------------------------------ */

/** One user-scoped switch on B11 (or target) for this user. */
function sw(t, error, u, { target = 'B11', times = 1, custom = null, percent = null } = {}) {
  const o = { target, times, user: u };
  if (custom) o.custom = custom;
  if (percent) o.percent = percent;
  return t.setSwitch(error, o);
}
/** A custom Meta error body (status, code, subcode, type, message) as the list writes it. */
const metaErr = (status, code, subcode, type, message) => ({ status, ...(code != null ? { code } : {}), ...(subcode != null ? { subcode } : {}), type, message });

/** A new user DMs text with a switch on for her; waits for her DM (B11) and its attempt. */
async function errorDm(t, { error, custom, target = 'B11', text = 'price', what, u = null, attempts = 1, wait = 90_000 }) {
  u = u || t.newUser({ tag: 'm' });
  if (error) sw(t, error, u, { target, custom });
  t.step(`@${u.username} DMs "${text}"; the fake answers ${target} with ${what}`);
  const { since } = await M.dmFrom(t, u, text);
  const cs = await M.waitDms(t, u, since, 1, wait);
  t.must(`The app sent her DM (B11) and the fake answered it with ${what}`, statuses(cs), cs.length > 0);
  const s = await M.settled(t, u, { attempts });
  return { u, since, cs, s };
}

/** A new user comments on a post (default the GUIDE post) with a switch on; waits for the private reply (B11). */
async function errorComment(t, { error, custom, target = 'B11', post = null, text = 'guide', what, u = null, attempts = 1 }) {
  u = u || t.newUser({ tag: 'm' });
  if (error) sw(t, error, u, { target, custom });
  t.step(`@${u.username} comments "${text}"; the fake answers ${target} with ${what}`);
  const { since } = await M.commentFrom(t, u, { post, text });
  const cs = await waitUser(t, u, since, (x) => M.realDms(x).some(M.isPrivateReplyCall), 90_000);
  const pr = M.realDms(cs).filter(M.isPrivateReplyCall);
  t.must('The app sent her private reply (B11 with recipient.comment_id)', statuses(pr), pr.length > 0);
  const s = await M.settled(t, u, { pick: M.byChannel('private_reply'), attempts });
  return { u, since, cs, pr, s };
}

/** Her DM row and her error attempt, one check each. */
function expectMsgAtt(t, s, msgWant, attWant, { msgLabel = 'Her DM', attLabel = 'Her send attempt' } = {}) {
  if (msgWant && Object.keys(msgWant).length) expectFields(t, `${msgLabel} (app.instagram_outgoing_messages): ${Object.entries(msgWant).map(([k, v]) => `${k} ${typeof v === 'function' ? '…' : v}`).join(', ')}`, s.msg, msgWant);
  if (attWant) expectFields(t, `${attLabel} (app.instagram_send_attempts): ${Object.entries(attWant).map(([k, v]) => `${k} ${v === null ? 'null' : v}`).join(', ')}`, s.errAtt || s.att, attWant);
}

/** "Wait 2 min: only one B11 for her" (real sends only). */
async function onlyOneB11(t, u, since, label = 'Wait 2 min: only one B11 for her (no resend)') {
  await t.sleep(2 * MIN);
  const all = M.realDms(t.calls({ user: u, after: since }));
  return t.expect(label, `${all.length} B11: ${statuses(all)}`, all.length === 1);
}

/** The lanes once they show what pred wants (or after timeout). */
const lanesWhen = (t, pred, label, timeout = 30_000) => M.lanesOf(t, { label, until: pred, timeout });

/** The time of the first non-sent attempt (ms), else now. */
const errAt = (s) => ms((s.errAtt || s.att)?.started_at) ?? Date.now();

/** too_fast on the message's lane + broadcast: stopped lanes, free lanes, stop_until ≈ at + 15 min, count. */
async function expectTooFast(t, at, { stopped = ['fast', 'broadcast'], free = ['slow', 'reply'], minutes = 15, count = 1, label } = {}) {
  const want = Object.fromEntries(stopped.map((l) => [l, 'too_fast']));
  const lanes = await lanesWhen(t, (ls) => stopped.every((l) => M.laneMap(ls)[l]?.stop_reason === 'too_fast'), 'The account\'s send lanes after the error');
  M.expectLanes(t, label || `${stopped.join(' + ')} stopped too_fast (stop_count ${count}, stop_until ≈ +${minutes} min); ${free.join(', ')} not stopped`, lanes, { stopped: want, free, untilMs: at + minutes * MIN, tolMs: 90_000, count });
  const m = M.laneMap(lanes);
  if (stopped.length === 2) t.expect(`${stopped[0]} and ${stopped[1]} have the same stop_until`, `${m[stopped[0]]?.stop_until} / ${m[stopped[1]]?.stop_until}`, !!m[stopped[0]]?.stop_until && ms(m[stopped[0]].stop_until) === ms(m[stopped[1]]?.stop_until));
  return lanes;
}

/* ---------------- S-META-16: "when stop_until passes", by moving it (test database magnozy_ti) ---------------- */
// 14 Dec 2026, the user's yes: a case may move a stored time in the TEST database magnozy_ti (needs 'db_row_change' and
// 'move_time', through _flow.js openOwnerSession, which refuses any other database). Logged with t.log.
const TOO_FAST_LADDER = [15, 30, 60, 120, 240, 360]; // instagram-sending.constants.ts
const ladderMin = (count) => TOO_FAST_LADDER[Math.min(Math.max(1, count), TOO_FAST_LADDER.length) - 1];

/**
 * The account's too_fast stops (fast + broadcast, same stop_until) get stop_until = now − 1 s in magnozy_ti, and the
 * delayed tickets of its waiting fast messages (due at the old stop_until) are promoted in the test copy's own queue
 * (lib/move-time-jobs.js refuses any other prefix), so the test turn runs now instead of after 15 min … 6 h. Not put
 * back: the stop then grows or ends by the account's own test, as at its real end. Returns the moved rows.
 */
async function moveTooFastNow(t, label) {
  const ca = (await readOnlySql("SELECT ca.id, ca.organization_id FROM app.channel_accounts ca WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked' ORDER BY ca.id DESC LIMIT 1", [String(t.accountUserId)], { env: t.env })).rows?.[0];
  t.must(`${label}: the account's channel account row (magnozy_ti)`, ca ? `id ${ca.id}` : 'none', !!ca);
  if (!t._metaOwnerDb) t._metaOwnerDb = await openOwnerSession(t, { label: 'move stop' });
  const r = await t._metaOwnerDb.query(
    `WITH old AS (SELECT id, stop_until FROM app.instagram_send_lanes WHERE organization_id = $1 AND channel_account_id = $2 AND stop_reason = 'too_fast' AND stop_until > now() - interval '1 second' FOR UPDATE)
     UPDATE app.instagram_send_lanes l SET stop_until = now() - interval '1 second' FROM old WHERE l.id = old.id
     RETURNING l.lane, l.stop_count, old.stop_until AS old_stop_until`,
    [ca.organization_id, ca.id],
  );
  const when = (v) => (v instanceof Date ? v.toISOString() : String(v));
  t.log(`DB change on magnozy_ti (${label}): app.instagram_send_lanes.stop_until = now − 1 s on the too_fast lanes → ${r.rowCount} row(s): ${r.rows.map((x) => `${x.lane} (stop_count ${x.stop_count}, was to ${when(x.old_stop_until)})`).join(', ') || 'none'}`);
  const w = await readOnlySql("SELECT public_id, tries, asks FROM app.instagram_outgoing_messages WHERE organization_id = $1 AND channel_account_id = $2 AND lane = 'fast' AND status = 'waiting' ORDER BY id LIMIT 20", [ca.organization_id, ca.id], { env: t.env });
  const done = [];
  if (w.rows?.length) {
    const fq = await openFastQueue(t.env);
    try {
      for (const m of w.rows) {
        const id = fastJobId({ publicId: m.public_id, tries: Number(m.tries), asks: Number(m.asks) });
        const job = await fq.queue.getJob(id);
        const st = job ? await job.getState() : 'missing';
        if (st === 'delayed') {
          await job.promote().catch(() => {});
          done.push(`${id} promoted`);
        } else done.push(`${id} ${st}`);
      }
    } finally {
      await fq.close();
    }
  }
  t.log(`${label}: fast tickets (Redis, test copy queue instagram-send-fast): ${done.join(', ') || 'no waiting fast message'} (a missing ticket is re-added by meepzo-be's minute repair)`);
  return r.rows;
}

/** Waits until no lane of the account is stopped (meepzo-be's test turn), or the time is up. */
async function waitStopsEnd(t, label, timeout) {
  const lanes = await M.pollUntil(t, async () => {
    const ls = await M.quietLanes(t);
    return ls.length === 4 && ls.every((l) => !l.stop_reason) ? ls : null;
  }, { timeout, every: 5000, reserveMs: 5 * MIN });
  const now = await M.lanesOf(t, { label: `${label} (lanes)` });
  return t.expect(label, M.lanesText(now), !!lanes && now.every((l) => !l.stop_reason));
}

/** A 24 h / 60 min stop on all (or some) lanes: the lanes, stop_count and stop_until ≈ at + minutes. */
async function expectStop(t, at, reason, { lanes: which = ['slow', 'reply', 'fast', 'broadcast'], minutes, count = 1, label } = {}) {
  const want = Object.fromEntries(which.map((l) => [l, reason]));
  const free = M.LANES.filter((l) => !which.includes(l));
  const lanes = await lanesWhen(t, (ls) => which.every((l) => M.laneMap(ls)[l]?.stop_reason === reason), 'The account\'s send lanes after the error');
  M.expectLanes(t, label || `${which.length === 4 ? 'All 4 lanes' : which.join(' + ')} stopped ${reason} (stop_count ${count}, stop_until ≈ +${minutes >= 60 ? `${minutes / 60} h` : `${minutes} min`})${free.length ? `; ${free.join(', ')} not stopped` : ''}`, lanes, { stopped: want, free, untilMs: at + minutes * MIN, tolMs: 2 * MIN, count });
  return lanes;
}

/** sending-status (meepzo-be's route) shows this stop on every lane. */
async function expectStatusStop(t, reason) {
  const st = await M.sendingStatus(t);
  const got = st ? st.lanes.map((l) => `${l.lane}: ${l.stop ? `${l.stop.reason} until ${l.stop.until}` : 'no stop'}`).join(' · ') : 'not readable';
  return t.expect(`sending-status (GET …/sending-status) shows ${reason} on every lane`, got, !!st && st.lanes.length === 4 && st.lanes.every((l) => l.stop?.reason === reason));
}

/** A clean start for "in a row" cases: one good DM, so earlier errors on the account do not count. */
const cleanRow = (t) => M.goodDm(t, 'Before the test (a clean row for meepzo-be\'s "in a row" rules)');

/** After try_later / no_answer errors: a good DM so the next case on this account starts with a clean row. */
const cleanAfter = (t) => M.goodDm(t, 'Clean-up (not part of the list\'s Expect): a good DM after the errors');

/** The test copy's log has no fatal line since the mark (no crash). Skipped with a note when there is no log. */
function expectNoCrash(t, mark, label = 'No crash: no fatal line in the test copy\'s log since the error') {
  const text = M.rawLogSince(mark);
  if (text == null) {
    t.log('No test-copy log file found: the crash check is left out');
    return true;
  }
  const bad = text.split('\n').filter((l) => /"level":\s*60|uncaughtException|unhandledRejection|exited with code/i.test(l));
  return t.expect(label, bad.length ? bad.slice(0, 3).map((l) => l.slice(0, 200)).join(' | ') : `none in ${text.length} bytes`, bad.length === 0);
}

/** A comment automation of this case on its own new post (keeps bad_text away from the base automations). */
async function ownCommentAuto(t, extra = {}) {
  const kw = uniqWord(t, 'mc');
  const post = t.post({ keyword: kw });
  const a = await makeAutomation(t, { trigger: 'comment', post, keywords: [kw], message: 'Here is your META test link.', ...extra });
  return { a, kw, post };
}
/** A DM keyword automation of this case. */
async function ownDmAuto(t) {
  const kw = uniqWord(t, 'md');
  const a = await makeAutomation(t, { trigger: 'dm_keyword', keywords: [kw], message: 'Here is your META test link.' });
  return { a, kw };
}

/** The circuits are readable and all CLOSED before a circuit case (else not_possible). */
async function circuitsClosedFirst(t) {
  const c = await M.circuits(t);
  if (!c) t.notPossible('The test copy\'s circuit-breaker route (GET /internal/ops/circuit-breakers with METRICS_SCRAPE_TOKEN) is not readable.');
  if (c.meta !== 'CLOSED' || c.meta_send !== 'CLOSED' || c.meta_token !== 'CLOSED') t.notPossible(`The circuits were not all CLOSED at the start (${M.circuitText(c)}).`);
  return c;
}
/** Puts the meta circuit back to CLOSED (wait 31 s after the last failure, switches off, one good access check). */
async function circuitBack(t, lastErrAt) {
  t.clearSwitches();
  let c = await M.circuits(t);
  const notes = [];
  for (let i = 0; i < 3 && c && (c.meta !== 'CLOSED' || c.meta_send !== 'CLOSED' || c.meta_token !== 'CLOSED'); i++) {
    const wait = (lastErrAt || 0) + 31_000 - Date.now();
    if (wait > 0) await rawSleep(wait);
    await M.waitAccessFree(t);
    const r = await M.accessCheck(t);
    notes.push(`access check → ${M.accessText(r)}`);
    c = await M.circuits(t);
    lastErrAt = Date.now();
  }
  const conn = await M.quietConn(t);
  const ok = !!c && c.meta === 'CLOSED' && c.meta_send === 'CLOSED' && c.meta_token === 'CLOSED';
  t.expect('Clean-up (not part of the list\'s Expect): every circuit is CLOSED again', `${M.circuitText(c)}; message_access ${conn?.message_access}${notes.length ? ` · ${notes.join(' · ')}` : ''}`, ok);
  if (!ok) t.note = [t.note, `CLEAN-UP NOT DONE: circuits ${M.circuitText(c)}`].filter(Boolean).join(' ');
}

/** Route calls with a switch on B16: returns [{ status, reason, b16, ms, at }]. */
async function routeCalls(t, n, label) {
  const out = [];
  for (let i = 0; i < n; i++) {
    const before = t.lastCallId();
    const t0 = Date.now();
    const r = await M.accessCheck(t);
    await rawSleep(300);
    const b16 = t.calls({ code: 'B16', after: before }).filter((c) => c.direction === 'from_app');
    out.push({ status: r.status, reason: r.reason, text: r.text, retryAfter: r.retryAfter, b16: b16.length, b16Status: b16.map((c) => c.status), ms: Date.now() - t0, at: Date.now(), data: r.data });
    t.log(`${label} ${i + 1}: route ${r.status} ${r.reason || ''} · B16 ${b16.map((c) => c.status).join(',') || 'none'}`);
  }
  return out;
}
const routeText = (rs) => rs.map((r, i) => `${i + 1}: ${r.status}${r.reason ? ` ${r.reason}` : ''} (B16 ${r.b16Status.join(',') || 'none'})`).join(' · ');
const is503 = (r) => r.status === 503 && /instagram_unavailable/.test(r.text || '');

/** Builds an instagram_down stop: 3 users DM "price", each B11 answers 500 (user-scoped down). Returns { at, lanes }. */
async function buildDown(t, tag) {
  let last = null;
  for (let i = 1; i <= 3; i++) {
    const r = await errorDm(t, { error: 'down', what: 'HTTP 500 code 2', u: t.newUser({ tag: `${tag}${i}` }) });
    last = r;
  }
  const at = errAt(last.s);
  const lanes = await lanesWhen(t, (ls) => ls.length === 4 && ls.every((l) => l.stop_reason === 'instagram_down'), `${tag}: the lanes after 3 errors in a row`, 30_000);
  return { at, lanes };
}

/** A user in another world (account) of the fake, made for this case. */
function userOfWorld(world, tag) {
  return addUser(world.ctx, { username: `m${tag}${Date.now().toString(36)}${Math.floor(Math.random() * 1e4)}` });
}

/* ------------------------------------------------------------------ */
/* the cases                                                            */
/* ------------------------------------------------------------------ */

const base = (id, title, extra) => ({ id, list: 'single', group: GROUP, title, lane: 'any', ...extra });

export default [
  /* ---------------- 190, permission ---------------- */
  /* After a reconnect (or the owner's access check) ends a stop, meepzo-be does not send the held fast DMs at once:
     the minute repair re-adds them spread over 5 minutes (instagram-sending-repair.repository.ts listLateFastMessages,
     AC-25.5; a message counts as late after 1 min). So "her DM goes sent" is waited for up to SPREAD_WAIT. */
  base('S-META-01', 'Token expired', {
    lane: 'own-account',
    timeoutMs: 17 * MIN,
    relatedTo: ['S-META-59'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const { u, since, s } = await errorDm(t, { error: 'token_expired', what: 'HTTP 400 190 / 463' });
      await t.sleep(5000);
      expectMsgAtt(t, await M.settled(t, u), { status: 'waiting', tries: 0 }, { result_group: 'login_expired', error_code: 190, error_subcode: 463 });
      const c = await M.connOf(t, { until: (r) => r.connection === 'error' });
      expectFields(t, 'app.channel_connections: status error, last_check_error "auth (code 190, subcode 463, HTTP 400)"', c, { connection: 'error', last_check_error: 'auth (code 190, subcode 463, HTTP 400)' });
      expectFields(t, 'app.channel_accounts.connection_status error', c, { connection_status: 'error' });
      const lanes = await lanesWhen(t, (ls) => ls.length === 4 && ls.every((l) => l.stop_reason === 'login_expired'), 'The lanes after the 190');
      M.expectLanes(t, 'All 4 lanes stopped login_expired, stop_until null', lanes, { stopped: ALL4('login_expired'), untilNull: true });
      await expectStatusStop(t, 'login_expired');
      t.step('Wait 2 min: nothing is sent while the token is dead');
      const mark = t.lastCallId();
      await t.sleep(2 * MIN);
      const more = t.calls({ code: 'B11', after: mark }).filter((x) => x.direction === 'from_app');
      t.expect('No new B11 in 2 min (nothing sent while the token is dead)', `${more.length} B11`, more.length === 0);
      t.step('Reconnect the account (meepzo-be\'s connect flow)');
      const mark2 = t.lastCallId();
      const rc = await M.reconnect(t, 'reconnect (step 6)');
      t.expect('Reconnect works', rc.text, rc.ok);
      await waitStopsEnd(t, 'The login_expired stops end after the reconnect', 60_000);
      const sent = await waitUser(t, u, mark2, (x) => M.realDms(x).some((y) => y.status === 200), SPREAD_WAIT);
      t.expect('Her waiting DM goes out after the reconnect (a new B11 200, within 7 min: the 5-min spread)', statuses(M.realDms(sent)), M.realDms(sent).some((y) => y.status === 200));
      const fin = await M.msgsOf(t, u, { label: 'Her DM after the reconnect', until: (r) => r.length && r[r.length - 1].status === 'sent' });
      expectFields(t, 'Her DM is sent', fin[fin.length - 1], { status: 'sent' });
      void since;
      void s;
    }),
  }),

  base('S-META-02', 'Token dead', {
    lane: 'own-account',
    timeoutMs: 15 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const { u } = await errorDm(t, { error: 'token_dead', what: 'HTTP 400 190 (no subcode)' });
      await t.sleep(3000);
      expectMsgAtt(t, await M.settled(t, u), { status: 'waiting', tries: 0 }, { result_group: 'login_expired', error_code: 190, error_subcode: null });
      const c = await M.connOf(t, { until: (r) => r.connection === 'error' });
      expectFields(t, 'app.channel_connections: status error, last_check_error "auth (code 190, HTTP 400)"', c, { connection: 'error', last_check_error: 'auth (code 190, HTTP 400)' });
      expectFields(t, 'app.channel_accounts.connection_status error', c, { connection_status: 'error' });
      const lanes = await lanesWhen(t, (ls) => ls.length === 4 && ls.every((l) => l.stop_reason === 'login_expired'), 'The lanes after the 190');
      M.expectLanes(t, 'All 4 lanes stopped login_expired, stop_until null', lanes, { stopped: ALL4('login_expired'), untilNull: true });
      t.step('Reconnect the account');
      const mark = t.lastCallId();
      const rc = await M.reconnect(t, 'reconnect (step 5)');
      t.expect('Reconnect works', rc.text, rc.ok);
      const sent = await waitUser(t, u, mark, (x) => M.realDms(x).some((y) => y.status === 200), SPREAD_WAIT);
      t.expect('Her DM goes out after the reconnect (B11 200, within 7 min: the 5-min spread)', statuses(M.realDms(sent)), M.realDms(sent).some((y) => y.status === 200));
      const fin = await M.msgsOf(t, u, { label: 'Her DM after the reconnect', until: (r) => r.length && r[r.length - 1].status === 'sent' });
      expectFields(t, 'Her DM is sent', fin[fin.length - 1], { status: 'sent' });
    }),
  }),

  base('S-META-03', 'Token dead on read', {
    lane: 'own-account',
    timeoutMs: 14 * MIN,
    run: M.withPutBack(async (t) => {
      t.step('The message-access check meets a 190 on the conversations read (B16)');
      await M.waitAccessFree(t);
      const before = await M.connOf(t, { label: 'Before: the account and its message access' });
      t.setSwitch('token_dead', { target: 'B16', times: 1 });
      const mark = t.lastCallId();
      const r = await M.accessCheck(t);
      const b16 = t.calls({ code: 'B16', after: mark }).filter((x) => x.direction === 'from_app');
      t.expect('The fake answered the conversations read (B16) with HTTP 400 190', statuses(b16), b16.some((x) => x.status === 400));
      t.expect('The route answers 409 instagram_not_connected (not 200 with "off")', M.accessText(r), r.status === 409 && /instagram_not_connected/.test(r.text || ''));
      const c = await M.connOf(t, { label: 'After: the account and its connection', until: (x) => x.connection === 'error' });
      t.expect('app.instagram_accounts.message_access did not change to off', `before ${before?.message_access}, after ${c?.message_access}`, !!c && c.message_access !== 'off');
      expectFields(t, 'app.channel_connections: status error, last_check_error "auth (code 190, HTTP 400)"', c, { connection: 'error', last_check_error: 'auth (code 190, HTTP 400)' });
      t.step('Profile read: reconnect, then a 190 on the follow check (B10)');
      const rc = await M.reconnect(t, 'reconnect (step 5)');
      t.must('Reconnect works', rc.text, rc.ok);
      await waitStopsEnd(t, 'No lane stop after the reconnect', 60_000);
      const st = await baseSettings(t, 'guide', 'step 5: hello button → follow check (B10)');
      if (!st.hello || !st.follow) t.notPossible('"TI comment guide" has no hello or no follow step now, so the follow check (B10) cannot be reached.');
      const u = t.newUser({ tag: 'fc' });
      const { since } = await M.commentFrom(t, u);
      const pr = await waitUser(t, u, since, (x) => M.realDms(x).some((y) => y.status === 200), 120_000);
      t.must('Her hello DM (private reply) is sent', statuses(M.realDms(pr)), M.realDms(pr).some((y) => y.status === 200));
      sw(t, 'token_dead', u, { target: 'B10' });
      const tapAt = t.lastCallId();
      await t.act('tap', { user: u });
      const b10 = await waitUser(t, u, tapAt, (x) => x.some((y) => y.code === 'B10' && y.direction === 'from_app'), 90_000);
      t.expect('The follow check (B10) got the 190 (HTTP 400)', statuses(b10.filter((y) => y.code === 'B10')), b10.some((y) => y.code === 'B10' && y.status === 400));
      const s = await M.settled(t, u, { pick: (rows) => rows.filter((m) => m.message_type === 'follow_check').pop(), label: 'Follow check' });
      expectMsgAtt(t, s, { status: 'waiting' }, { result_group: 'login_expired', error_code: 190 }, { msgLabel: 'Her follow check message', attLabel: 'The follow check attempt' });
      const c2 = await M.connOf(t, { label: 'After the B10 190: the connection', until: (x) => x.connection === 'error' });
      expectFields(t, 'app.channel_connections.status error after the follow check 190', c2, { connection: 'error' });
      await t.sleep(5000);
      const msgs = await M.msgsOf(t, u, { label: 'Her messages after the follow check' });
      const fr = msgs.filter((m) => m.message_type === 'follow_request');
      t.expect('Her run does not move on as "not following" (no follow request message)', msgs.map(M.msgText).join(' | '), fr.length === 0);
    }),
  }),

  base('S-META-04', 'Permission removed', {
    lane: 'own-account',
    timeoutMs: 16 * MIN,
    relatedTo: ['S-SEND-42', 'S-SEND-43'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      await cleanRow(t);
      const three = async (error, what, tag) => {
        for (let i = 1; i <= 3; i++) {
          const { s } = await errorDm(t, { error, what, u: t.newUser({ tag: `${tag}${i}` }) });
          expectMsgAtt(t, s, { status: 'failed', reason: 'wrong_permission' }, { result_group: 'wrong_permission' }, { msgLabel: `User ${i}'s DM`, attLabel: `User ${i}'s attempt` });
          if (i < 3) {
            await t.sleep(5000);
            await M.expectNoStop(t, `After user ${i} (${i} ${i === 1 ? 'person' : 'people'}): no lane stop yet`);
            if (i === 1) await M.expectConnected(t, 'app.channel_connections.status stays connected');
          }
        }
        const lanes = await lanesWhen(t, (ls) => ls.length === 4 && ls.every((l) => l.stop_reason === 'wrong_permission'), `${tag}: the lanes after the 3rd person`);
        M.expectLanes(t, `After the 3rd person (${what}): all 4 lanes stopped wrong_permission, stop_until null`, lanes, { stopped: ALL4('wrong_permission'), untilNull: true });
      };
      const t0 = Date.now();
      t.step('Code 10 (no listed subcode) for 3 different people');
      await three('permission_missing', 'HTTP 400 code 10', 'p');
      const rows = await M.stopsSince(t, t0);
      t.expect('A new app.instagram_send_stops row with reason wrong_permission', M.stopsText(rows), rows.some((r) => r.reason === 'wrong_permission'));
      t.step('Reconnect (ends wrong_permission), a good DM, then code 200 for 3 more people');
      const rc = await M.reconnect(t, 'reconnect between the two parts');
      t.must('Reconnect works', rc.text, rc.ok);
      await waitStopsEnd(t, 'The wrong_permission stops end after the reconnect', 60_000);
      await cleanRow(t);
      await three('perm_200', 'HTTP 400 code 200 "Permissions error"', 'q');
      t.note = 'Contrast "only 2 people → no stop" is checked after users 1–2 of each part. Contrast "the same user 3 times" is not run (whether TI DM price starts again for her is meepzo-be\'s run-hold rule, not this test).';
    }),
  }),

  /* ---------------- window, 5xx, timeouts, bad bodies ---------------- */
  base('S-META-05', 'Window closed 2534022', {
    timeoutMs: 8 * MIN,
    relatedTo: ['S-SEND-05'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const { u, since, s } = await errorDm(t, { error: 'outside_window', what: 'HTTP 400 10 / 2534022' });
      expectMsgAtt(t, s, { status: 'skipped', reason: 'window_closed' }, { result_group: 'window_closed' });
      await M.expectRun(t, u, 'Her run (app.automation_runs): cancelled, cancel_reason window_closed', (r) => r.status === 'cancelled' && r.cancel_reason === 'window_closed');
      await onlyOneB11(t, u, since);
      await M.expectNoStop(t);
      await M.expectConnected(t, 'Connection stays connected (code 10 here is not a token break)');
    }),
  }),

  base('S-META-06', 'Window closed 2018278', {
    timeoutMs: 8 * MIN,
    relatedTo: ['S-SEND-05'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const { u, since, s } = await errorDm(t, { error: 'window_closed_2018278', what: 'HTTP 400 10 / 2018278' });
      expectMsgAtt(t, s, { status: 'skipped', reason: 'window_closed' }, { result_group: 'window_closed' });
      await M.expectRun(t, u, 'Her run (app.automation_runs): cancelled, cancel_reason window_closed', (r) => r.status === 'cancelled' && r.cancel_reason === 'window_closed');
      await onlyOneB11(t, u, since);
      await M.expectNoStop(t);
      await M.expectConnected(t);
    }),
  }),

  base('S-META-07', '500 on private reply', {
    lane: 'own-account',
    exclusive: OUTAGE,
    timeoutMs: 50 * MIN,
    relatedTo: ['S-META-50'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'guide');
      const u = t.newUser({ tag: 'pr' });
      sw(t, 'down', u, { times: 4 });
      t.step(`@${u.username} comments "guide"; the fake answers her private reply 4 times with HTTP 500 code 2`);
      const { since } = await M.commentFrom(t, u);
      const steps = [
        { tries: 1, gap: 1 },
        { tries: 2, gap: 5 },
        { tries: 3, gap: 15 },
      ];
      for (const st of steps) {
        const row = await M.pollUntil(t, async () => {
          const r = (await M.quiet(t, M.MSG_SQL, [String(t.accountUserId), String(u.id)])).filter((m) => m.channel === 'private_reply').pop();
          return r && Number(r.tries) >= st.tries && r.status !== 'sending' ? r : null;
        }, { timeout: st.tries === 1 ? 2 * MIN : 30 * MIN, every: 3000, reserveMs: 8 * MIN });
        const s = await M.settled(t, u, { pick: M.byChannel('private_reply'), attempts: st.tries, label: `After try ${st.tries}` });
        const last = s.att;
        expectFields(t, `After try ${st.tries}: her private reply is waiting, tries ${st.tries}`, s.msg, { status: 'waiting', tries: st.tries });
        if (st.tries === 1) expectFields(t, 'Try 1 attempt: try_later, http_status 500', last, { result_group: 'try_later', http_status: 500 });
        M.expectNear(t, `After try ${st.tries}: not_before ≈ the attempt + ${st.gap} min`, ms(s.msg?.not_before), ms(last?.started_at) + st.gap * MIN, 30_000);
        if (!row) break;
      }
      t.step('The 4th try: failed tries_used_up');
      await M.pollUntil(t, async () => {
        const r = (await M.quiet(t, M.MSG_SQL, [String(t.accountUserId), String(u.id)])).filter((m) => m.channel === 'private_reply').pop();
        return r && r.status === 'failed' ? r : null;
      }, { timeout: 30 * MIN, every: 5000, reserveMs: 8 * MIN });
      const s4 = await M.settled(t, u, { pick: M.byChannel('private_reply'), attempts: 4, label: 'After try 4' });
      expectFields(t, 'After the 4th try: failed, reason tries_used_up', s4.msg, { status: 'failed', reason: 'tries_used_up' });
      const prs = M.realDms(t.calls({ user: u, after: since })).filter(M.isPrivateReplyCall);
      t.expect('4 B11 calls (private reply) for her', `${prs.length}: ${statuses(prs)}`, prs.length === 4);
      await M.expectRun(t, u, 'Her run ends failed', (r) => r.status === 'failed');
      const b12 = M.callsOf(t, u, since, 'B12');
      t.expect('No public reply (B12) for her comment', `${b12.length} B12`, b12.length === 0);
      const st = await M.stopsSince(t, t.startedAt);
      t.log(`Stops during the case (the list's note: 3 try_later in a row start instagram_down): ${M.stopsText(st)}`);
    }),
  }),

  base('S-META-08', '500 with fence on', {
    restartMode: 'send-fence',
    exclusive: OUTAGE,
    timeoutMs: 10 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'guide', 'needs the test copy started with SEND_FENCE_ENABLED=true');
      const { u, since, s } = await errorComment(t, { error: 'down', what: 'HTTP 500 code 2' });
      expectMsgAtt(t, s, { status: 'unknown' }, { result_group: 'try_later', http_status: 500 }, { msgLabel: 'Her private reply' });
      const prs = () => M.realDms(t.calls({ user: u, after: since })).filter(M.isPrivateReplyCall);
      await t.sleep(2 * MIN);
      t.expect('After 2 min: still one B11 for her (not resent)', `${prs().length}: ${statuses(prs())}`, prs().length === 1);
      const s2 = await M.settled(t, u, { pick: M.byChannel('private_reply'), label: 'After 2 min' });
      expectFields(t, 'Her private reply stays unknown', s2.msg, { status: 'unknown' });
      const b12 = M.callsOf(t, u, since, 'B12');
      t.expect('No public reply (B12) for this comment', `${b12.length} B12`, b12.length === 0);
      await cleanAfter(t);
    }),
  }),

  base('S-META-09', '500 on direct DM', {
    exclusive: OUTAGE,
    timeoutMs: 8 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      await cleanRow(t);
      const { u, since, s } = await errorDm(t, { error: 'down', what: 'HTTP 500 code 2' });
      expectMsgAtt(t, s, { status: 'unknown', tries: 1, channel: 'direct' }, { result_group: 'try_later', http_status: 500 });
      await onlyOneB11(t, u, since);
      const s2 = await M.settled(t, u, { label: 'After 2 min' });
      expectFields(t, 'Her DM stays unknown', s2.msg, { status: 'unknown' });
      await M.expectNoStop(t, 'No lane stop after this single error');
      await cleanAfter(t);
    }),
  }),

  base('S-META-10', '502', {
    exclusive: OUTAGE,
    timeoutMs: 9 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'guide', 'also "TI DM price" (user 1)');
      await cleanRow(t);
      const a = await errorDm(t, { error: 'bad_gateway', what: 'HTTP 502 text/plain "Bad Gateway"' });
      expectMsgAtt(t, a.s, { status: 'unknown' }, { result_group: 'try_later', http_status: 502, error_code: null }, { msgLabel: 'User 1\'s DM', attLabel: 'User 1\'s attempt' });
      const b = await errorComment(t, { error: 'bad_gateway', what: 'HTTP 502 text/plain "Bad Gateway"' });
      expectMsgAtt(t, b.s, { status: 'waiting', tries: 1 }, { result_group: 'try_later', http_status: 502 }, { msgLabel: 'User 2\'s private reply', attLabel: 'User 2\'s attempt' });
      M.expectNear(t, 'User 2: not_before ≈ the attempt + 1 min', ms(b.s.msg?.not_before), errAt(b.s) + MIN, 30_000);
      t.step('After 1 min the fake answers normally: user 2\'s private reply is sent');
      const fin = await M.msgsOf(t, b.u, { label: 'User 2\'s private reply after 1 min', until: (r) => r.some((m) => m.channel === 'private_reply' && m.status === 'sent'), timeout: 4 * MIN });
      expectFields(t, 'User 2\'s private reply is sent', fin.filter((m) => m.channel === 'private_reply').pop(), { status: 'sent' });
    }),
  }),

  base('S-META-11', 'Timeout', {
    exclusive: OUTAGE,
    timeoutMs: 10 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price', 'also "TI comment guide" (step 5)');
      await cleanRow(t);
      const a = await errorDm(t, { error: 'slow', what: 'its answer after 11 s (meepzo-be stops waiting at 10 s)' });
      expectMsgAtt(t, a.s, { status: 'unknown', tries: 1 }, { result_group: 'no_answer', http_status: null });
      await t.sleep(5000);
      const chat = t.messages({ user: a.u, from: 'app' });
      t.expect('Her chat on the fake: the DM did arrive (after 11 s)', chat.map((m) => (m.text || '').slice(0, 40)).join(' | ') || 'no message', chat.some((m) => (m.text || '').includes(PRICE_TEXT)));
      t.step('Step 5: the same on a private reply');
      const b = await errorComment(t, { error: 'slow', what: 'its answer after 11 s' });
      expectMsgAtt(t, b.s, { status: 'unknown' }, { result_group: 'no_answer' }, { msgLabel: 'User 2\'s private reply', attLabel: 'User 2\'s attempt' });
      await t.sleep(2 * MIN);
      const one = M.realDms(t.calls({ user: a.u, after: a.since }));
      t.expect('After 2 min: one B11 for user 1 (never sent again)', `${one.length}: ${statuses(one)}`, one.length === 1);
      const two = M.realDms(t.calls({ user: b.u, after: b.since })).filter(M.isPrivateReplyCall);
      t.expect('After 2 min: one private reply B11 for user 2 (never sent again)', `${two.length}: ${statuses(two)}`, two.length === 1);
      const s1 = await M.settled(t, a.u, { label: 'User 1 after 2 min' });
      expectFields(t, 'User 1\'s DM stays unknown', s1.msg, { status: 'unknown' });
      t.note = 'The Expect\'s follow-check part ("a follow check goes back to waiting with a used try") is not in the list\'s steps and is not run here.';
      await cleanAfter(t);
    }),
  }),

  base('S-META-12', 'Not JSON on 200', {
    exclusive: OUTAGE,
    timeoutMs: 8 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      await cleanRow(t);
      const mark = M.rawLogMark();
      const a = await errorDm(t, { error: 'bad_json', what: 'HTTP 200 text/html (not JSON)' });
      expectMsgAtt(t, a.s, { status: 'unknown' }, { result_group: 'no_answer' });
      await t.sleep(3000);
      expectNoCrash(t, mark, 'The worker kept running: no fatal / crash line in the test copy\'s log');
      t.step('User 2 DMs "price" (no switch)');
      await M.goodDm(t, 'User 2');
    }),
  }),

  base('S-META-13', 'Not JSON on error', {
    exclusive: OUTAGE,
    timeoutMs: 9 * MIN,
    run: M.withPutBack(async (t) => {
      const { a, kw } = await ownDmAuto(t);
      useSettings(t, a, 'own DM automation for the 4xx step (keeps bad_text off "TI DM price"); step 1 uses "TI DM price"');
      await cleanRow(t);
      const mark = M.rawLogMark();
      const one = await errorDm(t, { error: 'bad_gateway', what: 'HTTP 502 text/plain "Bad Gateway"' });
      expectMsgAtt(t, one.s, { status: 'unknown' }, { result_group: 'try_later', http_status: 502 }, { msgLabel: '5xx: her DM', attLabel: '5xx: her attempt' });
      await M.goodDm(t, 'Between the steps');
      const two = await errorDm(t, { error: 'custom', custom: { status: 400, headers: { 'Content-Type': 'text/html' }, body: '<html><body>Bad request</body></html>' }, text: kw, what: 'HTTP 400 text/html "<html><body>Bad request</body></html>"' });
      expectMsgAtt(t, two.s, { status: 'failed', reason: 'bad_text' }, { result_group: 'bad_text', http_status: 400, error_code: null }, { msgLabel: '4xx: her DM', attLabel: '4xx: her attempt' });
      await M.expectNoStop(t);
      expectNoCrash(t, mark);
    }),
  }),

  /* ---------------- 429 and rate codes (too_fast) ---------------- */
  base('S-META-14', '429 no code', {
    timeoutMs: 55 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const body = '{"error":{"message":"Too many calls"}}';
      const a = await errorDm(t, { error: 'custom', custom: { status: 429, retry_after: 120, body }, what: 'HTTP 429, Retry-After 120, no code' });
      expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'too_fast', http_status: 429, error_code: null });
      await expectTooFast(t, errAt(a.s), { label: 'fast + broadcast stopped too_fast, stop_count 1, stop_until ≈ +15 min (longer than 120 s); slow, reply not stopped' });
      t.step('Wait for the stop to end (meepzo-be\'s test turn), then Retry-After 1800');
      await waitStopsEnd(t, 'The first stop ends (test turn)', 22 * MIN);
      const b = await errorDm(t, { error: 'custom', custom: { status: 429, retry_after: 1800, body }, what: 'HTTP 429, Retry-After 1800, no code' });
      expectMsgAtt(t, b.s, { status: 'waiting', tries: 0 }, { result_group: 'too_fast', http_status: 429 }, { msgLabel: 'Retry-After 1800: her DM', attLabel: 'Retry-After 1800: her attempt' });
      await expectTooFast(t, errAt(b.s), { label: 'Retry-After 1800: the stop is still 15 min (cut to the first ladder step), stop_count 1' });
    }),
  }),

  base('S-META-15', '`Retry-After` bounds', {
    timeoutMs: 6 * MIN,
    run: M.withPutBack(async (t) => {
      t.settings({ start: 'No automation (the message-access route)', ticks: [], note: 'POST …/message-access-checks with 429 answers on B16' });
      await M.waitAccessFree(t);
      const body = '{"error":{"message":"Too many calls"}}';
      const tries = [
        { what: 'too_many (Retry-After 2, code 4)', set: () => t.setSwitch('too_many', { target: 'B16', times: 1 }), want: '2' },
        { what: 'Retry-After 0', set: () => t.setSwitch('custom', { target: 'B16', times: 1, custom: { status: 429, retry_after: '0', body } }), want: '1' },
        { what: 'Retry-After 3600', set: () => t.setSwitch('custom', { target: 'B16', times: 1, custom: { status: 429, retry_after: 3600, body } }), want: '900' },
        { what: 'no Retry-After', set: () => t.setSwitch('custom', { target: 'B16', times: 1, custom: { status: 429, body } }), want: '60' },
      ];
      for (const x of tries) {
        x.set();
        const [r] = await routeCalls(t, 1, x.what);
        t.expect(`${x.what}: 503 instagram_unavailable with Retry-After ${x.want}`, `${r.status} ${r.reason || ''} · Retry-After ${r.retryAfter} · B16 ${r.b16Status.join(',')}`, is503(r) && String(r.retryAfter) === x.want);
        t.expect(`${x.what}: the call reached the fake (one B16, HTTP 429)`, `B16 ${r.b16Status.join(',') || 'none'}`, r.b16 === 1 && r.b16Status[0] === 429);
      }
    }),
  }),

  base('S-META-16', '429 again and again', {
    // "When stop_until passes" (about 14 hours of test turns) is reached by moving stop_until to now in the test
    // database before each test (logged); every check is the list's.
    needs: ['db_row_change', 'move_time'],
    timeoutMs: 35 * MIN,
    relatedTo: ['S-SEND-45', 'S-SEND-46'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price', 'fake rate_17 stays on for user A; each test turn reached by setting stop_until to now in the test database');
      const A = t.newUser({ tag: 'ra' });
      let ok = false;
      try {
        sw(t, 'rate_17', A, { percent: 100 });
        const a = await errorDm(t, { what: 'HTTP 400 code 17 (switch stays on for her)', u: A });
        expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'too_fast', error_code: 17 }, { msgLabel: 'A\'s DM', attLabel: 'A\'s attempt' });
        await expectTooFast(t, errAt(a.s), { label: 'Stop 1: fast + broadcast too_fast, stop_count 1, stop_until ≈ +15 min' });
        for (let count = 2; count <= 7; count++) {
          const want = ladderMin(count);
          t.step(`Step ${count === 2 ? 2 : 3}: stop_until passes (set to now): the test turn sends A's DM again and meets 17`);
          await moveTooFastNow(t, `Before test turn ${count - 1}`);
          const got = await waitUser(t, A, a.since, (x) => M.realDms(x).length >= count, 4 * MIN);
          t.must(`Test turn ${count - 1}: A's DM is sent again (B11 #${count} in GET /test/calls)`, statuses(M.realDms(got)), M.realDms(got).length >= count);
          const s = await M.settled(t, A, { attempts: count, label: `After try ${count}` });
          expectFields(t, `Try ${count}: A's DM still waiting, tries 0`, s.msg, { status: 'waiting', tries: 0 });
          await expectTooFast(t, ms(s.att?.started_at), { minutes: want, count, label: `Stop ${count}: stop_count ${count}, stop_until ≈ +${want} min` });
        }
        t.step('Step 4: remove the switch; at the next test turn (stop_until set to now) A\'s DM is sent');
        t.clearSwitches();
        await moveTooFastNow(t, 'Before the good test');
        const third = await waitUser(t, A, a.since, (x) => M.realDms(x).some((y) => y.status === 200), 4 * MIN);
        t.must('The next test turn sends A\'s DM (B11 200)', statuses(M.realDms(third)), M.realDms(third).some((y) => y.status === 200));
        const s3 = await M.settled(t, A, { pick: (r) => r[r.length - 1], attempts: 8, label: 'After the good test' });
        expectFields(t, 'A\'s DM is sent', s3.msg, { status: 'sent' });
        const okAt = ms(s3.att?.started_at) ?? Date.now();
        const lanes = await lanesWhen(t, (ls) => ls.every((l) => !l.stop_reason), 'The lanes after the good test');
        const m = M.laneMap(lanes);
        t.expect('Lanes: stop_reason null, stop_count 0', M.lanesText(lanes) + ` · counts ${lanes.map((l) => `${l.lane} ${l.stop_count}`).join(', ')}`, lanes.every((l) => !l.stop_reason) && Number(m.fast?.stop_count) === 0 && Number(m.broadcast?.stop_count) === 0);
        M.expectNear(t, 'fast: half_speed_until ≈ the good test + 1 h', ms(m.fast?.half_speed_until), okAt + HOUR, 3 * MIN);
        const rows = await M.stopsSince(t, t.startedAt);
        const last = rows.filter((r) => r.reason === 'too_fast').slice(-2);
        t.expect('app.instagram_send_stops: the stop rows end with ended_by test', M.stopsText(rows), last.length > 0 && last.every((r) => r.ended_by === 'test'));
        t.step('Step 5: switch on again: user B gets a new 15-min stop (count reset)');
        const b = await errorDm(t, { error: 'rate_17', what: 'HTTP 400 code 17' });
        expectMsgAtt(t, b.s, { status: 'waiting', tries: 0 }, { result_group: 'too_fast' }, { msgLabel: 'B\'s DM', attLabel: 'B\'s attempt' });
        await expectTooFast(t, errAt(b.s), { label: 'After the reset: the new stop is 15 min, stop_count 1' });
        ok = true;
      } finally {
        // Clean-up: B's 15-min stop (or, when the case stopped early, a stop of up to 6 h) is moved to now so the
        // account's own test ends it at once (the put-back below waits for it).
        t.clearSwitches();
        if (!t.stopped) await moveTooFastNow(t, ok ? 'Clean-up (B\'s stop)' : 'Clean-up (the case stopped early)').catch((e) => t.log(`Clean-up: moving the stop failed: ${e.message}`));
      }
    }),
  }),

  base('S-META-17', '429 on slow/fast lane', {
    timeoutMs: 55 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'guide', 'also "TI DM price" (user 1)');
      const a = await errorDm(t, { error: 'rate_613', what: 'HTTP 400 code 613' });
      const fastLanes = await expectTooFast(t, errAt(a.s), { label: 'Fast lane 613: fast + broadcast stopped too_fast (same stop_until ≈ +15 min); slow, reply not stopped' });
      const bUntil = M.laneMap(fastLanes).broadcast?.stop_until;
      t.step('Contrast: 613 on the public reply (B12) stops only reply');
      const c = t.newUser({ tag: 'pu' });
      sw(t, 'rate_613', c, { target: 'B12' });
      const { since: cs } = await M.commentFrom(t, c);
      const b12 = await waitUser(t, c, cs, (x) => x.some((y) => y.code === 'B12' && y.direction === 'from_app'), 120_000);
      t.must('The public reply (B12) got 613', statuses(b12.filter((y) => y.code === 'B12')), b12.some((y) => y.code === 'B12' && y.status === 400));
      const after = await lanesWhen(t, (ls) => M.laneMap(ls).reply?.stop_reason === 'too_fast', 'The lanes after the public reply 613');
      const m = M.laneMap(after);
      t.expect('613 on the public reply stops reply; slow stays free; broadcast keeps the fast stop (same stop_until, stop_count 1)', M.lanesText(after), m.reply?.stop_reason === 'too_fast' && !m.slow?.stop_reason && ms(m.broadcast?.stop_until) === ms(bUntil) && Number(m.broadcast?.stop_count) === 1);
      await waitStopsEnd(t, 'The stops end (test turn)', 22 * MIN);
      t.step('Slow lane: user 2\'s private reply gets 613');
      const b = await errorComment(t, { error: 'rate_613', what: 'HTTP 400 code 613' });
      expectMsgAtt(t, b.s, { status: 'waiting', tries: 0 }, { result_group: 'too_fast' }, { msgLabel: 'User 2\'s private reply', attLabel: 'User 2\'s attempt' });
      await expectTooFast(t, errAt(b.s), { stopped: ['slow', 'broadcast'], free: ['fast', 'reply'], label: 'Slow lane 613: slow + broadcast stopped too_fast (same stop_until ≈ +15 min); fast, reply not stopped' });
    }),
  }),

  ...[
    ['S-META-18', 'Code 613', 'rate_613', 613, 'HTTP 400 code 613'],
    ['S-META-19', 'Code 17', 'rate_17', 17, 'HTTP 400 code 17'],
    ['S-META-20', 'Code 32', 'rate_32', 32, 'HTTP 400 code 32'],
    ['S-META-21', 'Code 80002', 'rate_80002', 80002, 'HTTP 400 code 80002'],
    ['S-META-22', 'Code 80006', 'rate_80006', 80006, 'HTTP 400 code 80006'],
  ].map(([id, title, error, code, what]) =>
    base(id, title, {
      timeoutMs: id === 'S-META-18' ? 55 * MIN : 30 * MIN,
      relatedTo: id === 'S-META-18' ? ['S-META-30'] : undefined,
      run: M.withPutBack(async (t) => {
        await baseSettings(t, 'price');
        const a = await errorDm(t, { error, what });
        expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'too_fast', error_code: code });
        await expectTooFast(t, errAt(a.s));
        if (id === 'S-META-18') {
          t.step('After the stop ends: 613 with subcode 1996');
          await waitStopsEnd(t, 'The first stop ends (test turn)', 22 * MIN);
          const b = await errorDm(t, { error: 'custom', custom: metaErr(400, 613, 1996, 'OAuthException', 'Rate limit'), what: 'HTTP 400 613 / 1996' });
          expectMsgAtt(t, b.s, { status: 'waiting', tries: 0 }, { result_group: 'too_fast', error_code: 613, error_subcode: 1996 }, { msgLabel: '613 / 1996: her DM', attLabel: '613 / 1996: her attempt' });
          await expectTooFast(t, errAt(b.s), { label: '613 / 1996: fast + broadcast too_fast ≈ +15 min (same as plain 613)' });
        }
      }),
    }),
  ),

  /* ---------------- app limit, flagged, blocked ---------------- */
  base('S-META-23', 'Code 4 no subcode', {
    lane: 'alone',
    restartMode: 'fair-sending',
    timeoutMs: 40 * MIN,
    relatedTo: ['S-SEND-39', 'S-SEND-40', 'S-SEND-41'],
    run: async (t) => {
      // Written for the mode it needs (FAIR_SENDING_ENABLED=true): step 6 of the list. Steps 1–2 are the same with it on.
      await M.startClean(t);
      try {
        await baseSettings(t, 'price', 'needs the test copy started with FAIR_SENDING_ENABLED=true');
        const a = await errorDm(t, { error: 'app_limit', what: 'HTTP 400 code 4 (no subcode)' });
        expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'app_limit', error_code: 4, error_subcode: null });
        const at = errAt(a.s);
        const ALL_SQL = `SELECT ca.provider_account_id, l.lane, l.stop_reason, l.stop_until, l.stop_count FROM app.instagram_send_lanes l
          JOIN app.channel_accounts ca ON ca.id = l.channel_account_id
          WHERE ca.organization_id = (SELECT organization_id FROM app.channel_accounts WHERE provider_account_id = $1 AND connection_status <> 'revoked' ORDER BY id DESC LIMIT 1)
            AND ca.connection_status = 'connected' ORDER BY ca.provider_account_id, l.lane`;
        const rows = await M.pollUntil(t, async () => {
          const r = await M.quiet(t, ALL_SQL, [String(t.accountUserId)]);
          return r.length && r.every((x) => x.stop_reason === 'too_fast') ? r : null;
        }, { timeout: 30_000 });
        const all = (await t.sql('Every lane of every account of the organization', ALL_SQL, [String(t.accountUserId)])) || [];
        const bad = all.filter((x) => x.stop_reason !== 'too_fast' || Math.abs(ms(x.stop_until) - (at + 15 * MIN)) > 90_000);
        t.expect('FAIR on: every lane of every account of the organization stops too_fast ≈ 15 min', `${all.length} lanes; differs: ${bad.map((x) => `${x.provider_account_id}/${x.lane} ${x.stop_reason} ${x.stop_until}`).join('; ') || 'none'}`, !!rows && all.length > 0 && bad.length === 0);
        const st = await M.stateOf(t);
        t.log(`sending_states: ${JSON.stringify(st)}`);
      } finally {
        // Other accounts: after the stop, a DM on each so its test turn has a message; then this account's putBack.
        t.clearSwitches();
        const end = Date.now() + 22 * MIN;
        let fed = false;
        for (;;) {
          const r = await M.quiet(t, `SELECT count(*)::int AS n, max(l.stop_until) AS until FROM app.instagram_send_lanes l JOIN app.channel_accounts ca ON ca.id = l.channel_account_id WHERE ca.connection_status = 'connected' AND l.stop_reason IS NOT NULL`, []);
          const n = r[0]?.n || 0;
          if (!n || Date.now() > end || M.msLeft(t) < 3 * MIN) break;
          if (!fed && ms(r[0].until) && ms(r[0].until) < Date.now() - 60_000) {
            fed = true;
            for (const w of t.worlds.allWorlds()) {
              try {
                const u = userOfWorld(w, 'x');
                await runAction(w.ctx, { type: 'dm', user_id: u.id, text: 'price' });
              } catch (e) {
                t.log(`clean-up DM on another account failed: ${e.message}`);
              }
            }
          }
          await rawSleep(10_000);
        }
        await M.putBack(t);
      }
    },
  }),

  base('S-META-24', 'Code 4 with subcode', {
    lane: 'own-account',
    timeoutMs: 10 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const a = await errorDm(t, { error: 'account_flagged', what: 'HTTP 400 4 / 2207051' });
      expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'account_flagged' });
      await expectStop(t, errAt(a.s), 'account_flagged', { lanes: ['fast'], minutes: 24 * 60, label: 'Only fast stopped account_flagged, stop_until ≈ +24 h; slow, reply, broadcast not stopped' });
      t.note = 'The 48 h / 72 h steps need a test turn after 24 h (meepzo-be has no clock control; the fake\'s move-time cannot move stop_until): the list says to check the stop_until value. Clean-up ends the stop with a 190 on the access probe + a reconnect.';
    }),
  }),

  base('S-META-25', 'Code 341', {
    lane: 'alone',
    timeoutMs: 30 * MIN,
    relatedTo: ['S-SEND-39'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const a = await errorDm(t, { error: 'app_limit_341', what: 'HTTP 400 code 341' });
      expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'app_limit', error_code: 341 });
      const at = errAt(a.s);
      const conn = await M.quietConn(t);
      const st = await M.stateOf(t, { until: (r) => ms(r.app_limit_seen_at) >= at - 10_000 });
      M.expectNear(t, 'app.sending_states.app_limit_seen_at ≈ the error', ms(st?.app_limit_seen_at), at, 60_000);
      t.expect('app.sending_states.app_limit_channel_account_id = this account', `${st?.app_limit_channel_account_id} (this account ${conn?.channel_account_internal_id})`, String(st?.app_limit_channel_account_id) === String(conn?.channel_account_internal_id));
      t.expect('No all-accounts stop (one account only)', `all_stop_reason ${st?.all_stop_reason}`, !st?.all_stop_reason);
      await expectTooFast(t, at, { label: 'fast + broadcast stopped too_fast ≈ +15 min (same path as code 4)' });
    }),
  }),

  base('S-META-26', 'Code 368', {
    lane: 'own-account',
    timeoutMs: 10 * MIN,
    relatedTo: ['S-SEND-46'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const a = await errorDm(t, { error: 'blocked_368', what: 'HTTP 400 code 368' });
      expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'blocked' });
      await expectStop(t, errAt(a.s), 'blocked', { minutes: 24 * 60 });
      await expectStatusStop(t, 'blocked');
      t.note = 'The 24/48/72 h test turns need a day of waiting (no clock control in meepzo-be; move-time cannot move stop_until): the list says to check the stop_until value. Clean-up ends the stop with a 190 on the access probe + a reconnect.';
    }),
  }),

  base('S-META-27', '368 on a comment reply', {
    lane: 'own-account',
    timeoutMs: 10 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'guide');
      const u = t.newUser({ tag: 'cr' });
      sw(t, 'blocked_368', u, { target: 'B12' });
      t.step(`@${u.username} comments "guide"; the public reply (B12) gets 368`);
      const { since } = await M.commentFrom(t, u);
      const cs = await waitUser(t, u, since, (x) => x.some((y) => y.code === 'B12' && y.direction === 'from_app'), 120_000);
      const pr = M.realDms(cs).filter(M.isPrivateReplyCall);
      t.expect('The private reply (B11) is sent', statuses(pr), pr.some((y) => y.status === 200));
      t.must('The public reply (B12) got HTTP 400 368', statuses(cs.filter((y) => y.code === 'B12')), cs.some((y) => y.code === 'B12' && y.status === 400));
      const s = await M.settled(t, u, { pick: M.byChannel('comment_reply'), label: 'Public reply' });
      expectMsgAtt(t, s, { status: 'waiting', tries: 0 }, { result_group: 'blocked' }, { msgLabel: 'The public reply message (channel comment_reply)', attLabel: 'The public reply attempt' });
      await expectStop(t, errAt(s), 'blocked', { lanes: ['reply'], minutes: 24 * 60, label: 'Only reply stopped blocked ≈ +24 h; slow, fast, broadcast not stopped' });
      await M.goodDm(t, 'Another new user');
    }),
  }),

  ...[
    ['S-META-28', '10 / 1893063', 'blocked_1893063', 'HTTP 400 10 / 1893063', true],
    ['S-META-29', '100 / 2534029', 'blocked_2534029', 'HTTP 400 100 / 2534029', false],
    ['S-META-30', '613 / 2018338', 'blocked_613', 'HTTP 400 613 / 2018338', false],
  ].map(([id, title, error, what, conn]) =>
    base(id, title, {
      lane: 'own-account',
      timeoutMs: 10 * MIN,
      relatedTo: id === 'S-META-30' ? ['S-META-18'] : undefined,
      run: M.withPutBack(async (t) => {
        await baseSettings(t, 'price');
        const a = await errorDm(t, { error, what });
        expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'blocked' });
        await expectStop(t, errAt(a.s), 'blocked', { minutes: 24 * 60, label: `All 4 lanes stopped blocked, stop_until ≈ +24 h${id === 'S-META-30' ? ' (not +15 min)' : ''}` });
        if (conn) await M.expectConnected(t, 'app.channel_connections.status stays connected (not a token break)');
      }),
    }),
  ),

  /* ---------------- access off, app not approved ---------------- */
  base('S-META-31', '200 / 2534041', {
    timeoutMs: 10 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const a = await errorDm(t, { error: 'access_off_200', what: 'HTTP 400 200 / 2534041' });
      expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'access_off' });
      const at = errAt(a.s);
      await expectStop(t, at, 'access_off', { minutes: 60 });
      const c = await M.connOf(t, { label: 'The Instagram account\'s message access', until: (r) => r.message_access === 'off' });
      expectFields(t, 'app.instagram_accounts.message_access off', c, { message_access: 'off' });
      M.expectNear(t, 'message_access_checked_at ≈ the error', ms(c?.message_access_checked_at), at, 60_000);
      t.step('Remove the switch, wait 60 s, run the message-access check');
      t.clearSwitches();
      await M.waitAccessFree(t);
      const r = await M.accessCheck(t);
      t.expect('The message-access check answers 200 (B16 normal)', M.accessText(r), r.status === 200);
      const c2 = await M.connOf(t, { label: 'After the check', until: (x) => x.message_access === 'on' });
      expectFields(t, 'message_access on', c2, { message_access: 'on' });
      await waitStopsEnd(t, 'The access_off stops end', 60_000);
      const rows = await M.stopsSince(t, at);
      const off = rows.filter((x) => x.reason === 'access_off');
      t.expect('The access_off stop rows end with ended_by owner', M.stopsText(rows), off.length > 0 && off.every((x) => x.ended_by === 'owner'));
      const sent = await waitUser(t, a.u, a.since, (x) => M.realDms(x).some((y) => y.status === 200), SPREAD_WAIT);
      t.expect('Her DM is sent (B11 200, within 7 min: the 5-min spread)', statuses(M.realDms(sent)), M.realDms(sent).some((y) => y.status === 200));
    }),
  }),

  base('S-META-32', '10 / 2534077', {
    timeoutMs: 14 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const a = await errorDm(t, { error: 'access_off', what: 'HTTP 400 10 / 2534077' });
      expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'access_off' });
      await expectStop(t, errAt(a.s), 'access_off', { minutes: 60 });
      const c = await M.connOf(t, { label: 'The account after the error', until: (r) => r.message_access === 'off' });
      expectFields(t, 'app.instagram_accounts.message_access off', c, { message_access: 'off' });
      expectFields(t, 'app.channel_connections.status stays connected (no token break)', c, { connection: 'connected' });
    }),
  }),

  base('S-META-33', '200 / 2018028', {
    lane: 'own-account',
    timeoutMs: 10 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const before = await M.quietConn(t);
      const a = await errorDm(t, { error: 'app_not_approved', what: 'HTTP 400 200 / 2018028' });
      expectMsgAtt(t, a.s, { status: 'waiting', tries: 0 }, { result_group: 'app_not_approved' });
      await expectStop(t, errAt(a.s), 'app_not_approved', { minutes: 60 });
      const c = await M.connOf(t, { label: 'The account after the error' });
      t.expect('app.instagram_accounts.message_access is not changed to off', `before ${before?.message_access}, after ${c?.message_access}`, !!c && c.message_access !== 'off');
    }),
  }),

  /* ---------------- one person's chat ---------------- */
  base('S-META-34', '10 / 2018300', {
    timeoutMs: 6 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const a = await errorDm(t, { error: 'other_app', what: 'HTTP 400 10 / 2018300' });
      expectMsgAtt(t, a.s, { status: 'skipped', reason: 'person_error' }, { result_group: 'other_app' });
      await M.expectRun(t, a.u, 'Her run ends failed', (r) => r.status === 'failed');
      await M.expectNoStop(t);
      await M.expectConnected(t);
      await M.goodDm(t, 'User 2');
    }),
  }),

  base('S-META-35', '100 / 2534037', {
    timeoutMs: 6 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const before = await M.connOf(t, { label: 'Before: routing_owned_elsewhere_at' });
      const a = await errorDm(t, { error: 'owned_elsewhere', what: 'HTTP 400 100 / 2534037' });
      expectMsgAtt(t, a.s, { status: 'skipped', reason: 'conversation_owned_elsewhere' }, { result_group: 'conversation_owned_elsewhere' });
      const at = errAt(a.s);
      const c = await M.connOf(t, { label: 'After: routing_owned_elsewhere_at', until: (r) => ms(r.routing_owned_elsewhere_at) >= at - 10_000 });
      M.expectNear(t, `app.instagram_accounts.routing_owned_elsewhere_at ≈ now (before: ${before?.routing_owned_elsewhere_at ?? 'null'})`, ms(c?.routing_owned_elsewhere_at), at, 60_000);
      await M.expectRun(t, a.u, 'Her run ends failed', (r) => r.status === 'failed');
      await M.expectNoStop(t);
      await M.goodDm(t, 'Clean-up (not part of the list\'s Expect): a DM that gets through after the routing fact');
    }),
  }),

  ...[
    ['S-META-36', 'User not found 551', 'user_blocked_551', 'HTTP 400 code 551', { run: true, second: true }],
    ['S-META-37', 'Code 1545041', 'person_1545041', 'HTTP 400 code 1545041', { run: true, code: 1545041 }],
    ['S-META-38', '10 / 2018108', 'person_2018108', 'HTTP 400 10 / 2018108', { conn: true }],
    ['S-META-39', '100 / 2534014', 'no_user', 'HTTP 400 100 / 2534014', { second: true }],
    ['S-META-40', '100 / 2018001', 'user_gone_2018001', 'HTTP 400 100 / 2018001', { run: true }],
  ].map(([id, title, error, what, o]) =>
    base(id, title, {
      timeoutMs: 6 * MIN,
      relatedTo: ['S-SEND-07'],
      run: M.withPutBack(async (t) => {
        await baseSettings(t, 'price');
        const a = await errorDm(t, { error, what });
        expectMsgAtt(t, a.s, { status: 'skipped', reason: 'person_error' }, { result_group: 'person', ...(o.code ? { error_code: o.code } : {}) });
        if (o.run) await M.expectRun(t, a.u, 'Her run (app.automation_runs) ends failed', (r) => r.status === 'failed');
        await M.expectNoStop(t, 'No lane stop on the account');
        if (o.conn) await M.expectConnected(t, 'app.channel_connections.status stays connected');
        if (o.second) await M.goodDm(t, 'User 2');
      }),
    }),
  ),

  /* ---------------- comment gone ---------------- */
  base('S-META-41', '100 / 33, comment gone', {
    timeoutMs: 6 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'guide');
      const u = t.newUser({ tag: 'cg' });
      sw(t, 'comment_gone', u, { target: 'B19' });
      const a = await errorComment(t, { error: 'comment_gone', what: 'HTTP 400 100 / 33', u });
      const b11 = a.pr[0];
      const b19 = await waitUser(t, u, a.since, (x) => x.some((y) => y.code === 'B19' && y.id > b11.id), 30_000);
      const read = b19.filter((y) => y.code === 'B19' && y.id > b11.id);
      t.expect('Right after the B11 there is a comment read (B19) and the fake answers it 100 / 33 (gone)', statuses(read), read.some((y) => y.status === 400));
      const s = await M.settled(t, u, { pick: M.byChannel('private_reply') });
      expectMsgAtt(t, s, { status: 'skipped', reason: 'deleted_comment' }, { result_group: 'comment_gone' }, { msgLabel: 'Her private reply' });
      await M.expectRun(t, u, 'Her run ends failed', (r) => r.status === 'failed');
      const log = await M.commentLogOf(t, u, { until: (r) => r.some((x) => x.opening_dm_status === 'skipped') });
      t.expect('app.automation_comment_logs.opening_dm_status skipped', log.map((x) => `${x.opening_dm_status}/${x.overall_status}`).join(', ') || 'no row', log.some((x) => x.opening_dm_status === 'skipped'));
      const b12 = M.callsOf(t, u, a.since, 'B12');
      t.expect('No public reply (B12)', `${b12.length} B12`, b12.length === 0);
    }),
  }),

  base('S-META-42', '100 / 33, comment there', {
    timeoutMs: 6 * MIN,
    run: M.withPutBack(async (t) => {
      const { a: auto, kw, post } = await ownCommentAuto(t);
      useSettings(t, auto, 'own comment automation (keeps bad_text off "TI comment guide")');
      const a = await errorComment(t, { error: 'comment_gone', what: 'HTTP 400 100 / 33', post, text: kw });
      const b11 = a.pr[0];
      const b19 = await waitUser(t, a.u, a.since, (x) => x.some((y) => y.code === 'B19' && y.id > b11.id), 30_000);
      const read = b19.filter((y) => y.code === 'B19' && y.id > b11.id);
      t.expect('B19 follows and answers the comment (200, hidden false)', read.map((y) => `${y.status} ${String(y.response || '').slice(0, 80)}`).join(' | ') || 'no B19', read.some((y) => y.status === 200 && /"hidden"\s*:\s*false/.test(y.response || '')));
      const s = await M.settled(t, a.u, { pick: M.byChannel('private_reply') });
      expectMsgAtt(t, s, { status: 'failed', reason: 'bad_text' }, { result_group: 'bad_text' }, { msgLabel: 'Her private reply' });
      await M.expectRun(t, a.u, 'Her run ends failed', (r) => r.status === 'failed');
      await M.expectNoStop(t);
    }),
  }),

  base('S-META-43', '100 / 2534025', {
    timeoutMs: 7 * MIN,
    run: M.withPutBack(async (t) => {
      const { a: auto, kw, post } = await ownCommentAuto(t);
      useSettings(t, auto, 'own comment automation (keeps bad_text off "TI comment guide")');
      const u = t.newUser({ tag: 'cg' });
      sw(t, 'comment_gone', u, { target: 'B19' });
      const a = await errorComment(t, { error: 'comment_gone_2534025', what: 'HTTP 400 100 / 2534025', post, text: kw, u });
      const b11 = a.pr[0];
      const b19 = await waitUser(t, u, a.since, (x) => x.some((y) => y.code === 'B19' && y.id > b11.id), 30_000);
      const read = b19.filter((y) => y.code === 'B19' && y.id > b11.id);
      t.expect('A B19 comment read follows; it answers 100 / 33 (gone)', statuses(read), read.some((y) => y.status === 400));
      const s = await M.settled(t, u, { pick: M.byChannel('private_reply') });
      expectMsgAtt(t, s, { status: 'skipped', reason: 'deleted_comment' }, { result_group: 'comment_gone' }, { msgLabel: 'Her private reply' });
      await M.expectRun(t, u, 'Her run ends failed', (r) => r.status === 'failed');
      t.step('Repeat without the B19 switch (the comment is still there)');
      const b = await errorComment(t, { error: 'comment_gone_2534025', what: 'HTTP 400 100 / 2534025 (B19 normal)', post, text: kw });
      expectMsgAtt(t, b.s, { status: 'failed', reason: 'bad_text' }, null, { msgLabel: 'Without the B19 switch: her private reply' });
    }),
  }),

  /* ---------------- try_later, bad_text tables ---------------- */
  ...[
    ['S-META-44', 'Code 1', { custom: metaErr(400, 1, null, 'OAuthException', 'An unknown error occurred'), what: 'HTTP 400 code 1' }, { custom: metaErr(400, 1, null, 'OAuthException', 'An unknown error occurred'), what: 'HTTP 400 code 1' }, { code: 1 }],
    ['S-META-45', 'Code 2', { error: 'down', what: 'HTTP 500 code 2' }, { custom: metaErr(400, 2, null, 'OAuthException', 'Service temporarily unavailable'), what: 'HTTP 400 code 2' }, { pr: { http_status: 400, error_code: 2 } }],
    ['S-META-47', 'Unknown code', { custom: metaErr(400, 9999, null, 'OAuthException', 'Something new'), what: 'HTTP 400 code 9999' }, { custom: metaErr(400, 9999, null, 'OAuthException', 'Something new'), what: 'HTTP 400 code 9999' }, { code: 9999, clean: true }],
  ].map(([id, title, dm, pr, o]) =>
    base(id, title, {
      exclusive: id === 'S-META-45' ? OUTAGE : undefined,
      timeoutMs: 9 * MIN,
      run: M.withPutBack(async (t) => {
        await baseSettings(t, 'guide', 'also "TI DM price" (the DM step)');
        await cleanRow(t);
        const a = await errorDm(t, { error: dm.error || 'custom', custom: dm.custom, what: dm.what });
        expectMsgAtt(t, a.s, { status: 'unknown', channel: 'direct' }, { result_group: 'try_later', ...(o.code ? { error_code: o.code } : {}) });
        await M.goodDm(t, 'Between the steps');
        const b = await errorComment(t, { error: pr.error || 'custom', custom: pr.custom, what: pr.what });
        expectMsgAtt(t, b.s, { status: 'waiting', tries: 1 }, { result_group: 'try_later', ...(o.pr || {}), ...(o.code ? { error_code: o.code } : {}) }, { msgLabel: 'Her private reply', attLabel: 'The private reply attempt' });
        M.expectNear(t, 'The private reply: not_before ≈ the attempt + 1 min', ms(b.s.msg?.not_before), errAt(b.s) + MIN, 30_000);
        if (o.clean) {
          await M.expectNoStop(t);
          await M.expectConnected(t);
        }
        const fin = await M.msgsOf(t, b.u, { label: 'Clean-up (not part of the list\'s Expect): the private reply goes after 1 min', until: (r) => r.some((m) => m.channel === 'private_reply' && m.status === 'sent'), timeout: 4 * MIN });
        t.log(`private reply after the retry: ${M.msgText(fin.filter((m) => m.channel === 'private_reply').pop())}`);
      }),
    }),
  ),

  base('S-META-46', 'Code 100, other subcode', {
    timeoutMs: 6 * MIN,
    run: M.withPutBack(async (t) => {
      const { a: auto, kw } = await ownDmAuto(t);
      useSettings(t, auto, 'own DM automation (keeps bad_text off "TI DM price")');
      const a = await errorDm(t, { error: 'custom', custom: metaErr(400, 100, 9999999, 'IGApiException', 'Invalid parameter'), text: kw, what: 'HTTP 400 100 / 9999999' });
      expectMsgAtt(t, a.s, { status: 'failed', reason: 'bad_text' }, { result_group: 'bad_text', error_code: 100 });
      await M.expectNoStop(t);
      const b19 = M.callsOf(t, a.u, a.since, 'B19');
      t.expect('No B19 comment read (only subcodes 33 and 2534025 start it)', `${b19.length} B19`, b19.length === 0);
      t.step('Code 100 with no subcode');
      const b = await errorDm(t, { error: 'bad_param', text: kw, what: 'HTTP 400 code 100 "Invalid parameter" (no subcode)' });
      expectMsgAtt(t, b.s, { status: 'failed', reason: 'bad_text' }, { result_group: 'bad_text', error_code: 100, error_subcode: null }, { msgLabel: 'No subcode: her DM', attLabel: 'No subcode: her attempt' });
    }),
  }),

  base('S-META-48', '4xx no code', {
    timeoutMs: 6 * MIN,
    run: M.withPutBack(async (t) => {
      const { a: auto, kw } = await ownDmAuto(t);
      useSettings(t, auto, 'own DM automation (keeps bad_text off "TI DM price")');
      const mark = M.rawLogMark();
      const a = await errorDm(t, { error: 'custom', custom: { status: 400, body: '{"error":{"message":"Bad request"}}' }, text: kw, what: 'HTTP 400 {"error":{"message":"Bad request"}} (no code)' });
      expectMsgAtt(t, a.s, { status: 'failed', reason: 'bad_text' }, { result_group: 'bad_text', http_status: 400, error_code: null });
      await M.expectNoStop(t);
      expectNoCrash(t, mark);
    }),
  }),

  /* ---------------- never connected, down, circuits ---------------- */
  base('S-META-49', 'Never connected', {
    lane: 'alone',
    restartMode: 'fair-sending-closed-graph',
    timeoutMs: 30 * MIN,
    run: async (t) => {
      // Written for the mode it needs: FAIR_SENDING_ENABLED=true and Graph calls to a closed port (list step 5). The
      // list's steps 1–3 (FAIR off: 5 / 15 / 60 s) need the closed-port start without FAIR. Step 4 (restart normally)
      // is the orchestrator's: her DM stays waiting until then.
      if (t.yes.has('mode:closed-graph')) {
        // Steps 1–4 (FAIR off): the test copy runs `--mode closed-graph` (Graph calls to a closed port). Step 4 (restart
        // normally) is the orchestrator's: the case waits until her DM goes sent.
        await baseSettings(t, 'price', 'test copy started with Graph calls to a closed port, FAIR_SENDING_ENABLED off (steps 1–4); then restarted normally');
        const v = t.newUser({ tag: 'nc' });
        const sinceV = t.lastCallId();
        t.step('Step 1: she DMs "price" (Graph calls go to a closed port)');
        await t.act('dm', { user: v, text: 'price' });
        t.step('Steps 2–3: watch connection_failures 1 → 4 and each not_before');
        const seen = {};
        const watchEnd = Date.now() + 8 * MIN;
        while (Object.keys(seen).length < 4 && Date.now() < watchEnd && !t.stopped) {
          const r = await M.quiet(t, M.MSG_SQL, [String(t.accountUserId), String(v.id)]);
          const m = r[r.length - 1];
          const cf = Number(m?.connection_failures || 0);
          if (m && m.status === 'waiting' && cf >= 1 && cf <= 4 && seen[cf] == null) seen[cf] = { nb: ms(m.not_before), tries: Number(m.tries) };
          await t.sleep(300);
        }
        const sv = await M.settled(t, v, { label: 'After 4 failed connects' });
        const b11v = M.realDms(t.calls({ user: v, after: sinceV }));
        t.expect('Step 1: no B11 reaches the fake', `${b11v.length} B11`, b11v.length === 0);
        const att = sv.mine;
        t.expect('Step 2: her attempts are never_connected', att.map(M.attText).join(' | ') || 'none', att.length >= 4 && att.slice(0, 4).every((x) => x.result_group === 'never_connected'));
        const want = { 1: 5, 2: 15, 3: 60, 4: 60 };
        for (const k of [1, 2, 3, 4]) {
          const g = seen[k] && att[k - 1] ? Math.round((seen[k].nb - ms(att[k - 1].started_at)) / 100) / 10 : null;
          t.expect(`Step ${k === 1 ? 2 : 3}: connection_failures ${k}: tries 0, not_before ≈ +${want[k]} s after that attempt`, seen[k] ? `tries ${seen[k].tries}, +${g} s` : 'not seen', !!seen[k] && seen[k].tries === 0 && g != null && Math.abs(g - want[k]) <= 3);
        }
        t.step('Step 4: waiting up to 15 min for the test copy to be restarted normally (the restart block does it)');
        const sent = await M.pollUntil(t, async () => {
          const r = await M.quiet(t, M.MSG_SQL, [String(t.accountUserId), String(v.id)]);
          return r.length && r[r.length - 1].status === 'sent' ? r : null;
        }, { timeout: 15 * MIN, every: 2000 });
        if (!sent) t.notPossible('Step 4: the test copy was not restarted normally within 15 min');
        const b11ok = M.realDms(t.calls({ user: v, after: sinceV })).filter((c) => c.status === 200);
        expectFields(t, 'Step 4: after the normal restart her DM goes sent', sent[sent.length - 1], { status: 'sent', tries: (x) => Number(x) <= 1 });
        t.expect('Step 4: the fake logs her B11 (200)', `${b11ok.length} B11 200`, b11ok.length >= 1);
        return;
      }
      await baseSettings(t, 'price', 'needs the test copy started with FAIR_SENDING_ENABLED=true and Graph calls to a closed port');
      const u = t.newUser({ tag: 'nc' });
      const since = t.lastCallId();
      await t.act('dm', { user: u, text: 'price' });
      const rows = await M.pollUntil(t, async () => {
        const r = await M.quiet(t, M.MSG_SQL, [String(t.accountUserId), String(u.id)]);
        return r.length && Number(r[r.length - 1].connection_failures) >= 3 ? r : null;
      }, { timeout: 10 * MIN, every: 1000 });
      const s = await M.settled(t, u, { label: 'After 3 failed connects' });
      const b11 = M.realDms(t.calls({ user: u, after: since }));
      t.expect('No B11 reaches the fake', `${b11.length} B11`, b11.length === 0);
      expectFields(t, 'Her DM: waiting, tries 0, connection_failures ≥ 3', s.msg, { status: 'waiting', tries: 0, connection_failures: (v) => Number(v) >= 3 });
      t.expect('Her attempts: never_connected', s.mine.map(M.attText).join(' | ') || 'none', s.mine.length > 0 && s.mine.every((x) => x.result_group === 'never_connected'));
      const n = Number(s.msg?.connection_failures || 0);
      const gap = ms(s.msg?.not_before) - ms(s.att?.started_at);
      const cap = Math.min(10 * MIN, 5000 * 2 ** Math.max(0, n - 1));
      t.expect(`FAIR: the next not_before is between now and 5 s × 2^(${n} − 1) (cap 10 min)`, `${Math.round(gap / 1000)} s (cap ${cap / 1000} s)`, gap >= -2000 && gap <= cap + 2000);
      void rows;
    },
  }),

  base('S-META-50', 'Down in a row', {
    lane: 'own-account',
    exclusive: OUTAGE,
    timeoutMs: 55 * MIN,
    relatedTo: ['S-SEND-51', 'S-SEND-46', 'S-META-57'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      await cleanRow(t);
      const t0 = Date.now();
      t.step('Users 1–3 DM "price", each gets HTTP 500 code 2');
      const outs = [];
      for (let i = 1; i <= 3; i++) {
        const r = await errorDm(t, { error: 'down', what: 'HTTP 500 code 2', u: t.newUser({ tag: `d${i}` }) });
        outs.push(r);
        expectMsgAtt(t, r.s, { status: 'unknown' }, { result_group: 'try_later' }, { msgLabel: `User ${i}'s DM`, attLabel: `User ${i}'s attempt` });
      }
      const at = errAt(outs[2].s);
      const lanes = await lanesWhen(t, (ls) => ls.length === 4 && ls.every((l) => l.stop_reason === 'instagram_down'), 'The lanes after 3 errors in a row');
      M.expectLanes(t, 'After the 3rd: all 4 lanes instagram_down, stop_count 1, stop_until ≈ +5 min', lanes, { stopped: ALL4('instagram_down'), untilMs: at + 5 * MIN, tolMs: 60_000, count: 1 });
      const rows = await M.stopsSince(t, t0);
      t.expect('New app.instagram_send_stops rows (instagram_down)', M.stopsText(rows), rows.some((r) => r.reason === 'instagram_down'));
      t.step('User 4 DMs "price" during the stop');
      const u4 = t.newUser({ tag: 'd4' });
      const { since: s4 } = await M.dmFrom(t, u4, 'price');
      await t.sleep(10_000);
      const m4 = await M.msgsOf(t, u4, { label: 'User 4\'s DM during the stop', until: (r) => r.length > 0 });
      expectFields(t, 'User 4\'s DM stays waiting during the stop', m4[m4.length - 1], { status: 'waiting' });
      t.step('After 5 min: the test turn reads the account (B13) first, then sends user 4\'s DM');
      const stopUntil = ms(M.laneMap(lanes).fast?.stop_until) || at + 5 * MIN;
      const markT = t.lastCallId();
      const sent = await waitUser(t, u4, s4, (x) => M.realDms(x).some((y) => y.status === 200), stopUntil - Date.now() + 4 * MIN);
      const b11 = M.realDms(sent).find((y) => y.status === 200);
      const b13 = t.calls({ code: 'B13', after: markT }).filter((y) => y.direction === 'from_app' && (!b11 || y.id < b11.id));
      t.expect('A read of the account profile (B13) comes before the test B11', `B13 ${statuses(b13) || 'none'} before B11 ${b11 ? b11.status : 'none'}`, !!b11 && b13.length > 0);
      const okAt = b11 ? b11.created_at : Date.now();
      const after = await lanesWhen(t, (ls) => ls.every((l) => !l.stop_reason), 'The lanes after the good test');
      t.expect('The stops end', M.lanesText(after), after.every((l) => !l.stop_reason));
      const rows2 = await M.stopsSince(t, t0, { label: 'Stop rows after the test' });
      const down = rows2.filter((r) => r.reason === 'instagram_down');
      t.expect('The instagram_down stop rows end with ended_by test', M.stopsText(rows2), down.length > 0 && down.every((r) => r.ended_by === 'test'));
      M.expectNear(t, 'half_speed_until ≈ the test + 1 h', ms(M.laneMap(after).fast?.half_speed_until), okAt + HOUR, 3 * MIN);
      t.step('Ladder: the switch on every B11 (percent 100), 3 more errors, then a test that meets 500 again');
      const t1 = Date.now();
      t.setSwitch('down', { target: 'B11', percent: 100 });
      for (let i = 5; i <= 7; i++) await errorDm(t, { what: 'HTTP 500 code 2 (percent 100)', u: t.newUser({ tag: `d${i}` }) });
      const l1 = await lanesWhen(t, (ls) => ls.length === 4 && ls.every((l) => l.stop_reason === 'instagram_down'), 'Ladder: the lanes after 3 more errors');
      t.expect('Ladder: all 4 lanes instagram_down again', M.lanesText(l1), l1.every((l) => l.stop_reason === 'instagram_down'));
      const u8 = t.newUser({ tag: 'd8' });
      const { since: s8 } = await M.dmFrom(t, u8, 'price');
      const until1 = ms(M.laneMap(l1).fast?.stop_until) || Date.now() + 5 * MIN;
      const hit = await waitUser(t, u8, s8, (x) => M.realDms(x).length > 0, until1 - Date.now() + 4 * MIN);
      t.must('Ladder: the test turn sent user 8\'s DM and met 500 again', statuses(M.realDms(hit)), M.realDms(hit).some((y) => y.status === 500));
      await t.sleep(5000);
      const l2 = await M.lanesOf(t, { label: 'Ladder: the lanes after the failed test' });
      const r3 = await M.stopsSince(t, t1, { label: 'Ladder: stop rows' });
      t.expect('Ladder: stop_count climbs to 2 on every lane', `${M.lanesText(l2)} · counts ${l2.map((l) => `${l.lane} ${l.stop_count}`).join(', ')}`, l2.length === 4 && l2.every((l) => l.stop_reason === 'instagram_down' && Number(l.stop_count) === 2));
      t.expect('Ladder: a stop row shows 10 min', M.stopsText(r3), r3.some((r) => r.reason === 'instagram_down' && Math.abs(Number(r.minutes) - 10) <= 1));
      t.clearSwitches();
      t.note = 'Step 6 (down on B13 too: no B11 at the test turn, the stop pushed) is checked in S-META-57 step 3; the 20 / 40 min ladder steps are not waited for.';
    }),
  }),

  base('S-META-51', 'Circuit opens', {
    lane: 'alone',
    timeoutMs: 10 * MIN,
    run: async (t) => {
      await baseSettings(t, 'price', 'step 4 (the DM while the circuit is open)');
      await circuitsClosedFirst(t);
      await M.startClean(t);
      let lastErr = Date.now();
      try {
        await M.waitAccessFree(t);
        t.setSwitch('down', { target: 'B16', percent: 100 });
        const five = await routeCalls(t, 5, 'route call');
        lastErr = five[4].at;
        t.expect('5 route calls: each 503 instagram_unavailable', routeText(five), five.every(is503));
        t.expect('5 B16 calls reached the fake (HTTP 500 each)', `${five.reduce((n, r) => n + r.b16, 0)} B16`, five.reduce((n, r) => n + r.b16, 0) === 5 && five.every((r) => r.b16Status.every((x) => x === 500)));
        const c = await M.circuits(t);
        t.expect('GET /internal/ops/circuit-breakers: meta is OPEN', M.circuitText(c), c?.meta === 'OPEN');
        const [six] = await routeCalls(t, 1, '6th call');
        t.expect('The 6th call answers 503 at once, with no new B16', `${six.status} in ${six.ms} ms · B16 ${six.b16}`, is503(six) && six.b16 === 0);
        t.step('Within 30 s: switches off, a new user DMs "price"');
        t.clearSwitches();
        const u = t.newUser({ tag: 'co' });
        const { since } = await M.dmFrom(t, u, 'price');
        const s = await M.pollUntil(t, async () => {
          const as = await M.quiet(t, M.ATT_SQL, [String(t.accountUserId), String(u.id), new Date(t.startedAt - 60_000).toISOString()]);
          return as.length ? as : null;
        }, { timeout: 25_000, every: 500 });
        const early = M.realDms(t.calls({ user: u, after: since }));
        const st = await M.settled(t, u, { label: 'While the circuit is open' });
        const first = st.mine[0];
        t.expect('No B11 in the call log while the circuit is open', `${early.filter((x) => x.created_at < (ms(first?.started_at) || 0) + 1000).length} B11 before the first attempt`, !!first && early.filter((x) => x.created_at <= ms(first.started_at) + 1000).length === 0);
        expectFields(t, 'Her first attempt: never_connected', first, { result_group: 'never_connected' });
        t.expect('Her DM: waiting, tries 0, connection_failures 1 (after the first attempt)', st.msgs.map(M.msgText).join(' | '), !!s && st.msg && Number(st.msg.tries) === 0 && (st.msg.status === 'waiting' ? Number(st.msg.connection_failures) >= 1 : st.mine.length >= 2));
        t.step('30 s after the last error the circuit lets a call through: her DM is sent');
        const sent = await waitUser(t, u, since, (x) => M.realDms(x).some((y) => y.status === 200), 3 * MIN);
        t.expect('Her DM is sent (B11 200)', statuses(M.realDms(sent)), M.realDms(sent).some((y) => y.status === 200));
        const c2 = await M.pollUntil(t, async () => {
          const x = await M.circuits(t);
          return x?.meta === 'CLOSED' ? x : null;
        }, { timeout: 30_000 });
        t.expect('meta shows CLOSED', M.circuitText(c2 || (await M.circuits(t))), c2?.meta === 'CLOSED');
      } finally {
        await circuitBack(t, lastErr);
      }
    },
  }),

  base('S-META-52', 'Circuit half-open', {
    lane: 'alone',
    timeoutMs: 8 * MIN,
    run: async (t) => {
      t.settings({ start: 'No automation (the message-access route)', ticks: [], note: 'B16 down, percent 100' });
      await circuitsClosedFirst(t);
      let lastErr = Date.now();
      try {
        await M.waitAccessFree(t);
        t.setSwitch('down', { target: 'B16', percent: 100 });
        const five = await routeCalls(t, 5, 'route call');
        lastErr = five[4].at;
        const c0 = await M.circuits(t);
        t.must('Setup: 5 route calls with 500 on B16 open meta', `${routeText(five)} · ${M.circuitText(c0)}`, c0?.meta === 'OPEN');
        t.step('Wait 30 s after the last error');
        await t.sleep(Math.max(0, lastErr + 31_000 - Date.now()));
        const c1 = await M.circuits(t);
        t.expect('After 30 s the route still shows meta OPEN (it moves only on the next call)', M.circuitText(c1), c1?.meta === 'OPEN');
        const [tr1] = await routeCalls(t, 1, 'trial 1');
        const c2 = await M.circuits(t);
        t.expect('Trial 1: one B16 goes out and gets HTTP 500', `B16 ${tr1.b16Status.join(',') || 'none'} · route ${tr1.status}`, tr1.b16 === 1 && tr1.b16Status[0] === 500);
        t.expect('After trial 1: meta is HALF_OPEN', M.circuitText(c2), c2?.meta === 'HALF_OPEN');
        const [tr2] = await routeCalls(t, 1, 'trial 2');
        lastErr = tr2.at;
        const c3 = await M.circuits(t);
        t.expect('Trial 2 also gets 500 (one B16)', `B16 ${tr2.b16Status.join(',') || 'none'} · route ${tr2.status}`, tr2.b16 === 1 && tr2.b16Status[0] === 500);
        t.expect('After trial 2: meta is OPEN again', M.circuitText(c3), c3?.meta === 'OPEN');
        const [shut] = await routeCalls(t, 1, 'call while open');
        t.expect('A call within the next 30 s answers 503 with no B16', `${shut.status} · B16 ${shut.b16}`, is503(shut) && shut.b16 === 0);
        t.step('Wait 30 s, switches off, call again');
        await t.sleep(Math.max(0, lastErr + 31_000 - Date.now()));
        t.clearSwitches();
        const [good] = await routeCalls(t, 1, 'good call');
        const c4 = await M.circuits(t);
        t.expect('B16 answers normally and the route answers 200', `${good.status} · B16 ${good.b16Status.join(',')}`, good.status === 200 && good.b16Status[0] === 200);
        t.expect('meta is CLOSED', M.circuitText(c4), c4?.meta === 'CLOSED');
      } finally {
        await circuitBack(t, lastErr);
      }
    },
  }),

  base('S-META-53', 'Refusal resets circuit', {
    lane: 'alone',
    timeoutMs: 8 * MIN,
    run: async (t) => {
      t.settings({ start: 'No automation (the message-access route)', ticks: [], note: 'B16: 4 × 500, a 400 refusal, 4 × 500, one more 500' });
      await circuitsClosedFirst(t);
      let lastErr = Date.now();
      try {
        await M.waitAccessFree(t);
        t.setSwitch('down', { target: 'B16', times: 4 });
        const a = await routeCalls(t, 4, 'outage');
        t.expect('4 route calls: 4 × 503 (HTTP 500 code 2 from the fake)', routeText(a), a.every(is503));
        const c1 = await M.circuits(t);
        t.expect('meta stays CLOSED after 4 outages', M.circuitText(c1), c1?.meta === 'CLOSED');
        t.setSwitch('user_gone_2534014', { target: 'B16', times: 1 });
        const [ref] = await routeCalls(t, 1, 'refusal');
        t.expect('The refusal (HTTP 400 100 / 2534014): the route answers 200 with access unknown', `${ref.status} ${JSON.stringify(ref.data)} · B16 ${ref.b16Status.join(',')}`, ref.status === 200 && /unknown/.test(JSON.stringify(ref.data || ref.text)));
        t.step('Wait 60 s (a stored answer is reused for 60 s), then 4 more outages');
        await M.waitAccessFree(t);
        t.setSwitch('down', { target: 'B16', times: 4 });
        const b = await routeCalls(t, 4, 'outage');
        lastErr = b[3].at;
        t.expect('4 more route calls: 4 × 503', routeText(b), b.every(is503));
        const c2 = await M.circuits(t);
        t.expect('meta is still CLOSED (the refusal counted as success)', M.circuitText(c2), c2?.meta === 'CLOSED');
        t.setSwitch('down', { target: 'B16', times: 1 });
        const [fifth] = await routeCalls(t, 1, 'outage 5');
        lastErr = fifth.at;
        const c3 = await M.circuits(t);
        t.expect('One more 500 (5 in a row now): meta goes OPEN', `${fifth.status} · ${M.circuitText(c3)}`, c3?.meta === 'OPEN');
      } finally {
        await circuitBack(t, lastErr);
      }
    },
  }),

  base('S-META-54', 'Separate circuits', {
    lane: 'alone',
    restartMode: 'fair-sending',
    timeoutMs: 8 * MIN,
    run: async (t) => {
      await baseSettings(t, 'price', 'needs the test copy started with FAIR_SENDING_ENABLED=true');
      await circuitsClosedFirst(t);
      let lastErr = Date.now();
      try {
        await M.waitAccessFree(t);
        t.setSwitch('down', { target: 'B16', percent: 100 });
        const five = await routeCalls(t, 5, 'route call');
        lastErr = five[4].at;
        t.expect('5 route calls: 5 × 503 (HTTP 500 code 2 on B16)', routeText(five), five.every(is503));
        const c = await M.circuits(t);
        t.expect('meta OPEN, meta_send CLOSED, meta_token CLOSED', M.circuitText(c), c?.meta === 'OPEN' && c?.meta_send === 'CLOSED' && c?.meta_token === 'CLOSED');
        const u = t.newUser({ tag: 'sc' });
        const { since } = await M.dmFrom(t, u, 'price');
        const sent = await waitUser(t, u, since, (x) => M.realDms(x).some((y) => y.status === 200), 60_000);
        t.expect('A new user\'s DM: the B11 goes out and is sent (send circuit closed)', statuses(M.realDms(sent)), M.realDms(sent).some((y) => y.status === 200));
        const [six] = await routeCalls(t, 1, '6th call');
        t.expect('The 6th route call still answers 503 with no new B16', `${six.status} · B16 ${six.b16}`, is503(six) && six.b16 === 0);
      } finally {
        await circuitBack(t, lastErr);
      }
    },
  }),

  /* ---------------- proof, usage, probe, hide, secrets, 2534023 ---------------- */
  base('S-META-55', '`appsecret_proof`', {
    timeoutMs: 5 * MIN,
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const TEXTS = ['The token is not in the URL (only in the Authorization header)', 'Authorization: Bearer token is sent', 'appsecret_proof is HMAC-SHA256 of the token, keyed by META_APP_SECRET'];
      const checkCall = (label, c) => {
        const cks = Array.isArray(c?.checks) ? c.checks : [];
        for (const txt of TEXTS) {
          const k = cks.find((x) => x.text === txt);
          t.expect(`${label}: "${txt}" ok`, k ? (k.ok ? 'ok' : 'not ok') : 'check missing', !!k && k.ok);
        }
      };
      const u = t.newUser({ tag: 'ap' });
      const { since } = await M.dmFrom(t, u, 'price');
      const cs = await M.waitDms(t, u, since, 1, 90_000);
      const ok = cs.find((x) => x.status === 200);
      t.expect('Her DM is sent (B11 200)', statuses(cs), !!ok);
      checkCall('B11 (send)', ok);
      t.step('A read: the message-access route (B16)');
      await M.waitAccessFree(t);
      const mark = t.lastCallId();
      const r = await M.accessCheck(t);
      const b16 = t.calls({ code: 'B16', after: mark }).filter((x) => x.direction === 'from_app');
      t.expect('The message-access check answers 200', M.accessText(r), r.status === 200);
      checkCall('B16 (read)', b16[0]);
      t.log('Step 4 (appsecret_proof in the B11 query, no access_token): the fake keeps only the path; its two URL checks above prove both (the proof check reads appsecret_proof from the query).');
    }),
  }),

  base('S-META-56', 'Usage on error', {
    lane: 'alone',
    exclusive: OUTAGE,
    timeoutMs: 6 * MIN,
    relatedTo: ['S-SEND-31'],
    run: M.withPutBack(
      async (t) => {
        await baseSettings(t, 'price');
        await cleanRow(t);
        await t.sql('Before: app.channel_connection_usages', M.USAGE_SQL, [String(t.accountUserId)]);
        await M.stateOf(t, { label: 'Before: app.sending_states' });
        await t.fakeApi('POST', '/test/usage', { mode: 'fixed', percent: 50 });
        const a = await errorDm(t, { error: 'down', what: 'HTTP 500 code 2 with usage headers at 50 %' });
        const call = a.cs[0];
        t.expect('The fake answered her DM (B11) with HTTP 500 (with its usage headers at 50 %)', call ? `B11 ${call.status}` : 'none', !!call && call.status === 500);
        const at = call?.created_at || Date.now();
        const us = await M.pollUntil(t, async () => {
          const r = await M.quiet(t, M.USAGE_SQL, [String(t.accountUserId)]);
          return r.some((x) => Number(x.usage_percent) === 50 && ms(x.read_at) >= at - 5000) ? r : null;
        }, { timeout: 20_000 });
        const rows = (await t.sql('After: app.channel_connection_usages', M.USAGE_SQL, [String(t.accountUserId)])) || [];
        const hit = rows.find((x) => Number(x.usage_percent) === 50 && ms(x.read_at) >= at - 5000);
        t.expect('app.channel_connection_usages: usage_percent 50', rows.map((x) => `${x.usage_type} ${x.usage_percent}% read ${x.read_at}`).join(' | ') || 'no row', !!us && !!hit);
        M.expectNear(t, 'app.channel_connection_usages.read_at ≈ the error call', ms(hit?.read_at), at, 10_000);
        const st = await M.stateOf(t, { label: 'After: app.sending_states', until: (r) => Number(r.app_usage_percent) === 50 });
        expectFields(t, 'app.sending_states.app_usage_percent 50', st, { app_usage_percent: (v) => Number(v) === 50 });
        M.expectNear(t, 'app.sending_states.app_usage_read_at ≈ the error call', ms(st?.app_usage_read_at), at, 10_000);
        t.step('Usage 1 %; a good DM (both usage readings back to 1 %; the clean-up then sets usage off)');
        await t.fakeApi('POST', '/test/usage', { mode: 'fixed', percent: 1, regain_min: 0 });
        await M.goodDm(t, 'Clean-up (not part of the list\'s Expect): a good DM with usage 1 %');
        const back = await M.stateOf(t, { label: 'Clean-up: app.sending_states', until: (r) => Number(r.app_usage_percent) < 50 });
        t.expect('Clean-up (not part of the list\'s Expect): app_usage_percent is back under 50', `${back?.app_usage_percent}`, Number(back?.app_usage_percent) < 50);
      },
      { usage: true },
    ),
  }),

  base('S-META-57', 'Account test probe', {
    lane: 'own-account',
    exclusive: OUTAGE,
    timeoutMs: 50 * MIN,
    relatedTo: ['S-META-50', 'S-SEND-46'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      await cleanRow(t);
      const probe = async (n, tag, error, what, answered) => {
        t.step(`Probe ${n}: build an instagram_down stop, then ${what} on the account read (B13)`);
        const d = await buildDown(t, tag);
        const ok = t.expect(`Probe ${n}: all 4 lanes instagram_down`, M.lanesText(d.lanes), d.lanes.length === 4 && d.lanes.every((l) => l.stop_reason === 'instagram_down'));
        if (!ok) return;
        const u = t.newUser({ tag: `${tag}t` });
        const { since } = await M.dmFrom(t, u, 'price');
        t.setSwitch(error, { target: 'B13', times: 1 });
        const until = ms(M.laneMap(d.lanes).fast?.stop_until) || Date.now() + 5 * MIN;
        const markT = t.lastCallId();
        const seen = await M.pollUntil(t, async () => {
          const b13 = t.calls({ code: 'B13', after: markT }).filter((y) => y.direction === 'from_app');
          return b13.length ? b13 : null;
        }, { timeout: until - Date.now() + 4 * MIN, every: 2000, reserveMs: 8 * MIN });
        t.expect(`Probe ${n}: at the test turn the account read (B13) got ${what}`, statuses(seen || []), !!seen && seen[0].status === (error === 'down' ? 500 : 400));
        if (answered) {
          const sent = await waitUser(t, u, since, (x) => M.realDms(x).some((y) => y.status === 200), 90_000);
          t.expect(`Probe ${n} (${what} = answered): the test DM goes out and is sent`, statuses(M.realDms(sent)), M.realDms(sent).some((y) => y.status === 200));
          const l = await lanesWhen(t, (ls) => ls.every((x) => !x.stop_reason), `Probe ${n}: the lanes after the test`);
          t.expect(`Probe ${n}: the stops end`, M.lanesText(l), l.every((x) => !x.stop_reason));
          if (n === 1) await M.expectConnected(t, 'Probe 1: app.channel_connections.status stays connected (the probe does not break the connection)');
        } else {
          await t.sleep(15_000);
          const b11 = M.realDms(t.calls({ user: u, after: since }));
          t.expect(`Probe ${n} (500 = unclear): no B11 at this turn`, `${b11.length} B11`, b11.length === 0);
          const l = await M.lanesOf(t, { label: `Probe ${n}: the lanes after the unclear probe` });
          const pushed = ms(M.laneMap(l).fast?.stop_until);
          M.expectNear(t, `Probe ${n}: stop_until is pushed by the same step (≈ the probe + 5 min)`, pushed, (seen?.[0]?.created_at || Date.now()) + 5 * MIN, 60_000);
          const m = await M.msgsOf(t, u, { label: `Probe ${n}: the test user's DM` });
          expectFields(t, `Probe ${n}: the 4th user's DM stays waiting`, m[m.length - 1], { status: 'waiting' });
        }
      };
      await probe(1, 'pa', 'token_dead', 'HTTP 400 190 (auth)', true);
      await probe(2, 'pb', 'user_gone_2534014', 'HTTP 400 100 / 2534014 (refused)', true);
      await probe(3, 'pc', 'down', 'HTTP 500 code 2', false);
    }),
  }),

  base('S-META-58', 'Hide comment error', {
    exclusive: OUTAGE,
    timeoutMs: 10 * MIN,
    run: M.withPutBack(async (t) => {
      const { a: auto, kw, post } = await ownCommentAuto(t, { hide: true });
      useSettings(t, auto, 'own comment automation with hide on (the base "TI comment guide" is not changed)');
      const one = async (n, error, what, extraB19 = false) => {
        const u = t.newUser({ tag: `h${n}` });
        sw(t, error, u, { target: 'B20' });
        if (extraB19) sw(t, 'comment_gone', u, { target: 'B19' });
        t.step(`User ${n} comments; the hide (B20) gets ${what}`);
        const { since } = await M.commentFrom(t, u, { post, text: kw });
        const cs = await waitUser(t, u, since, (x) => x.some((y) => y.code === 'B20' && y.direction === 'from_app'), 120_000);
        const pr = M.realDms(cs).filter(M.isPrivateReplyCall);
        t.expect(`User ${n}: the private reply (B11) is sent`, statuses(pr), pr.some((y) => y.status === 200));
        t.expect(`User ${n}: the hide (B20) got ${what}`, statuses(cs.filter((y) => y.code === 'B20')), cs.some((y) => y.code === 'B20'));
        const s = await M.settled(t, u, { pick: M.byChannel('comment_hide'), label: `User ${n} hide`, timeout: 40_000 });
        return { u, s };
      };
      const a = await one(1, 'permission_missing', 'HTTP 400 code 10');
      expectMsgAtt(t, a.s, { status: 'failed', reason: 'bad_text' }, { result_group: 'hide_failed', count_group: 'none' }, { msgLabel: 'User 1: the hide message (channel comment_hide)', attLabel: 'User 1: the hide attempt' });
      const log = await M.commentLogOf(t, a.u, { until: (r) => r.some((x) => x.hide_status === 'failed') });
      t.expect('User 1: app.automation_comment_logs.hide_status failed', log.map((x) => `hide ${x.hide_status}/${x.overall_status}`).join(', ') || 'no row', log.some((x) => x.hide_status === 'failed'));
      await M.expectNoStop(t, 'User 1: no lane stop');
      await M.expectRun(t, a.u, 'User 1: the run goes on (not failed)', (r) => r.status !== 'failed');
      const b = await one(2, 'down', 'HTTP 500 code 2');
      expectMsgAtt(t, b.s, {}, { result_group: 'hide_failed', count_group: 'none' }, { attLabel: 'User 2 (500): the hide attempt (no instagram_down count)' });
      const c = await one(3, 'slow', 'its answer after 11 s');
      expectMsgAtt(t, c.s, { status: 'unknown' }, { result_group: 'no_answer' }, { msgLabel: 'Contrast, no answer: the hide message', attLabel: 'Contrast, no answer: the hide attempt' });
      const d = await one(4, 'comment_gone', 'HTTP 400 100 / 33 (plus B19 gone)', true);
      expectMsgAtt(t, d.s, { status: 'skipped', reason: 'deleted_comment' }, null, { msgLabel: 'Contrast, comment gone: the hide message' });
      await M.expectNoStop(t, 'No lane stop at the end');
    }),
  }),

  base('S-META-59', 'No Meta text kept', {
    lane: 'own-account',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-META-01'],
    run: M.withPutBack(async (t) => {
      await baseSettings(t, 'price');
      const mark = M.rawLogMark();
      const a = await errorDm(t, { error: 'token_expired', what: 'HTTP 400 190 / 463 "Error validating access token: Session has expired."' });
      const c = await M.connOf(t, { until: (r) => r.connection === 'error' });
      expectFields(t, 'app.channel_connections.last_check_error is exactly "auth (code 190, subcode 463, HTTP 400)"', c, { last_check_error: 'auth (code 190, subcode 463, HTTP 400)' });
      await t.sleep(5000);
      const text = M.rawLogSince(mark);
      if (text == null) t.log('No test-copy log file found: the log search is left out');
      else {
        const hits = text.split('\n').filter((l) => /Session has expired|Error validating access token/.test(l));
        t.expect('The test copy\'s API / worker log has no "Session has expired" / "Error validating access token"', hits.length ? hits.slice(0, 2).map((l) => l.slice(0, 200)).join(' | ') : `no match in ${text.length} bytes`, hits.length === 0);
      }
      const rows = (await t.sql('Her message and attempt rows as JSON', `SELECT 'message' AS kind, row_to_json(m)::text AS j FROM app.instagram_outgoing_messages m JOIN app.contacts c ON c.id = m.contact_id WHERE c.instagram_user_id = $1
         UNION ALL SELECT 'attempt', row_to_json(a)::text FROM app.instagram_send_attempts a JOIN app.contacts c ON c.id = a.contact_id WHERE c.instagram_user_id = $1`, [String(a.u.id)])) || [];
      const leak = rows.filter((r) => /Session has expired|Error validating access token/.test(r.j));
      t.expect('Her rows in instagram_send_attempts / instagram_outgoing_messages keep only codes, no Meta text', `${rows.length} rows; ${leak.length} with Meta text`, rows.length > 0 && leak.length === 0);
    }),
  }),

  base('S-META-60', 'Second private reply to one comment (2534023)', {
    lane: 'own-account',
    timeoutMs: 12 * MIN,
    relatedTo: ['S-SEND-42'],
    run: M.withPutBack(async (t) => {
      const { a: auto, kw, post } = await ownCommentAuto(t);
      useSettings(t, auto, 'own comment automation (keeps bad_text / wrong_permission off "TI comment guide")');
      await cleanRow(t);
      const a = await errorComment(t, { error: 'custom', custom: metaErr(400, 100, 2534023, 'IGApiException', 'Only one private reply is allowed per comment.'), what: 'HTTP 400 100 / 2534023', post, text: kw });
      const b19 = t.calls({ code: 'B19', user: a.u, after: a.since }).filter((y) => y.id < a.pr[0].id);
      t.expect('User 1: the private reply goes out with no comment read (B19) before it', `${b19.length} B19 before the B11`, b19.length === 0);
      expectMsgAtt(t, a.s, { status: 'failed', reason: 'bad_text' }, { result_group: 'bad_text' }, { msgLabel: 'User 1\'s private reply', attLabel: 'User 1\'s attempt' });
      await M.expectNoStop(t, 'After user 1: no lane stop');
      for (let i = 2; i <= 4; i++) {
        const r = await errorComment(t, { error: 'reply_sent', what: 'HTTP 400 10 / 2534023', post, text: kw, u: t.newUser({ tag: `r${i}` }) });
        expectMsgAtt(t, r.s, { status: 'failed', reason: 'wrong_permission' }, { result_group: 'wrong_permission' }, { msgLabel: `User ${i}'s private reply`, attLabel: `User ${i}'s attempt` });
        if (i === 2) await M.expectConnected(t, 'The connection stays connected');
      }
      const lanes = await lanesWhen(t, (ls) => ls.length === 4 && ls.every((l) => l.stop_reason === 'wrong_permission'), 'The lanes after user 4');
      M.expectLanes(t, 'After user 4: all 4 lanes wrong_permission, stop_until null', lanes, { stopped: ALL4('wrong_permission'), untilNull: true });
    }),
  }),
];
