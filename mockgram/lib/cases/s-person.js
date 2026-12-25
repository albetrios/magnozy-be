// Group PERSON (SINGLE-TEST-CASES.md "### PERSON"): other things the person does. 26 cases, S-PERSON-01 … S-PERSON-26.
// Early taps and answers use the fake's "slow" switch on B11 (the fake answers after 11 s; meepzo-be stops waiting at
// 10 s → result unknown) with echoes off, so the late result stays unknown. Helpers: ./_flow.js, ./_step-person.js.
import { actCall, onEnd, requestBodyOf, signedPost, uniqWord, useSettings } from './_flow.js';
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// The fake caches helper modules (_*.js) for its whole life (lib/cases/index.js only reloads the case file by mtime), so
// this group's helper file is loaded by its own mtime: a changed helper is used once this case file is saved again.
const HELPER = new URL('./_step-person.js', import.meta.url);
const H = await import(`${HELPER.href}?v=${statSync(fileURLToPath(HELPER)).mtimeMs}`);
const {
  accountSettings,
  act2,
  callsText,
  comment,
  commentAuto,
  contactOf,
  cut,
  dm,
  dmAuto,
  eventRow,
  firstDm,
  idOf,
  j,
  lastButtonMsg,
  lastRun,
  ms,
  msgOf,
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
  waitRows,
  waitSends,
} = H;

const G = 'PERSON';
const C = (id, title, extra, run) => ({ id, list: 'single', group: G, title, lane: 'any', ...extra, run });
const hello = (extra = {}) => ({ text: 'Want the free guide?', button: 'Send it', ...extra });
const addNote = (t, s) => {
  t.note = [t.note, s].filter(Boolean).join(' ');
};
const DONE = 'Here it is';
/**
 * How many times her question (or step) rows were asked: each row once plus its re-asks. meepzo-be does not save a new
 * row for a re-ask: it reopens the same row and adds 1 to asks (SN16 reopenAsWaiting,
 * instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.ts:407-441); the list's steps say
 * "a second … row". Both ways count the same here.
 */
const timesAsked = (rs) => rs.reduce((n, o) => n + 1 + Number(o.asks || 0), 0);
const askText = (rs) => `${rs.length} row(s), asked ${timesAsked(rs)} time(s): ${rs.map((o) => `${o.message_type}${o.message_number ? `#${o.message_number}` : ''} ${o.status} asks ${o.asks} wording ${o.wording_number ?? '-'}`).join(' | ') || 'none'}`;
const okSends = (t, u, after) => sendsTo(t, u, after).filter((c) => c.status === 200);
const runsAllSql = `SELECT c.instagram_user_id AS user_id, a.public_id AS automation, r.public_id, r.status, r.waiting_for, r.cancel_reason, r.version_numbers
FROM app.automation_runs r JOIN app.automations a ON a.id = r.automation_id JOIN app.contacts c ON c.id = r.contact_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 ORDER BY r.id`;

/** Waits until one of her planned rows of this type has this status (silent polling); returns the row or null. */
async function waitRowStatus(t, a, u, type, statuses, timeout = 150_000, every = 400) {
  let hit = null;
  await t.waitFor(async () => {
    hit = ofType(await peek(t, 'out', [a.id, idOf(u)]), type).find((o) => statuses.includes(o.status)) || null;
    return hit;
  }, { timeout, every });
  return hit;
}
/** A comment run that waits for her email: comment → hello → tap → the question. Returns { u, c, q }. */
async function toEmailWait(t, f, u, what = 'The email question came') {
  const c = await comment(t, u, f);
  await firstDm(t, u, c.after, 'The hello came (B11 200)');
  await tap(t, u, {}, 'She taps the hello');
  const q = await nthDm(t, u, c.after, 2, what);
  await lastRun(t, f.a, u, (r) => r.waiting_for === 'email', { timeout: 20_000, label: 'Her run waits email' });
  return { c, q };
}
const emailFlow = (t, note, extra = {}) => commentAuto(t, { hello: hello(), email: ['What is your email?'], messages: [DONE], ...extra }, note);

export default [
  /* ------------------------------------------------------------------ 01 */
  C('S-PERSON-01', 'Tap before hello result', { timeoutMs: 10 * 60_000 }, async (t) => {
    await t.delivery({ echo: 'missing' });
    const f = await commentAuto(t, { hello: hello(), messages: [DONE] }, 'hello (next "Send it") + one text; slow switch on her hello B11 (11 s, meepzo-be stops at 10 s); echoes off');
    const u = t.newUser();
    t.setSwitch('slow', { target: 'B11', user: u, times: 1 });
    const c = await comment(t, u, f);
    const sending = await waitRowStatus(t, f.a, u, 'opening_message', ['sending']);
    const seenAt = Date.now();
    t.must('The hello row is sending (the fake holds the answer)', sending ? `${sending.public_id} sending` : 'never seen sending', !!sending);
    const payload = `${f.a.id}::${sending.run_id}::${sending.public_id}`;
    const tp = await act2(t, 'broadcast_tap', { user: u, payload, via: 'postback', title: 'Send it' }, 'Within the 10 s she taps (postback <aut>::<run>::<igm>)');
    t.expect('The tap went while the hello was still sending (before meepzo-be\'s 10 s)', `${Math.round((Date.now() - ms(sending.sending_at || sending.created_at)) / 100) / 10} s after sending_at`, Date.now() - seenAt < 8000);
    const seen = new Set();
    const m1 = await t.waitFor(async () => {
      const r = (await peek(t, 'runs', [f.a.id, idOf(u)])).pop();
      if (r) seen.add(`${r.status}/${r.waiting_for || '-'}`);
      return okSends(t, u, c.after).find((x) => textOf(x) === DONE) || null;
    }, { timeout: 120_000, every: 500 });
    t.expect('The run goes on as sent: message 1 is saved and sent', callsText(sendsTo(t, u, c.after)), !!m1);
    t.expect('The run never waits any', [...seen].join(', '), ![...seen].some((s) => s.endsWith('/any')));
    const ev = await eventRow(t, `postback:${tp.message_id}`, 'Her tap webhook event');
    t.expect('The tap webhook event has no ignored_reason', `${ev?.status} · ignored ${ev?.ignored_reason}`, !!ev && ev.ignored_reason == null);
    const re = await runEvents(t, sending.run_id, (r) => r.some((e) => e.event_type === 'hello_tapped'));
    t.expect('app.automation_run_events has hello_tapped', re.map((e) => e.event_type).join(', '), re.some((e) => e.event_type === 'hello_tapped'));
    const out = await outRows(t, f.a, u);
    const op = ofType(out, 'opening_message')[0];
    t.log(`hello row after the 10 s: ${op?.status} ${op?.reason || ''}`);
    t.expect('The hello row ended unknown (or proved sent by her tap)', `${op?.status}`, ['unknown', 'sent'].includes(op?.status));

    t.step('Second user: same switch, no early tap');
    const u2 = t.newUser();
    t.setSwitch('slow', { target: 'B11', user: u2, times: 1 });
    const c2 = await comment(t, u2, f);
    const unk = await waitRowStatus(t, f.a, u2, 'opening_message', ['unknown'], 180_000, 1000);
    t.expect('Her hello ends unknown', unk ? 'unknown' : outText(await outRows(t, f.a, u2)), !!unk);
    const r2 = await lastRun(t, f.a, u2, (r) => r.waiting_for === 'any', { timeout: 30_000, label: 'Second user: her run' });
    t.expect('The run waits any', runText(r2), r2?.waiting_for === 'any');
    await t.waitFor(() => lastButtonMsg(t, u2), { timeout: 20_000 });
    await t.sleep(1500);
    await tap(t, u2, {}, 'After 11 s she taps the hello');
    const m2 = await t.waitFor(() => okSends(t, u2, c2.after).find((x) => textOf(x) === DONE) || null, { timeout: 60_000 });
    const op2 = ofType(await outRows(t, f.a, u2, (rs) => ofType(rs, 'opening_message')[0]?.status === 'sent', { timeout: 20_000, label: 'Second user: planned messages' }), 'opening_message')[0];
    t.expect('Her postback turns the unknown hello into sent', `${op2?.status}`, op2?.status === 'sent');
    t.expect('…and the run moves on (message 1 sent)', callsText(sendsTo(t, u2, c2.after)), !!m2);
  }),

  /* ------------------------------------------------------------------ 02 */
  C('S-PERSON-02', '"Following" tap before ask result', { timeoutMs: 10 * 60_000 }, async (t) => {
    await t.delivery({ echo: 'missing' });
    const f = await commentAuto(t, { hello: hello(), follow: true, messages: [DONE] }, 'hello + follow; she does not follow; slow switch on the follow ask B11; echoes off');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    t.setSwitch('slow', { target: 'B11', user: u, times: 1 });
    const tp = await tap(t, u, {}, 'She taps the hello');
    const fr = await waitRowStatus(t, f.a, u, 'follow_request', ['sending'], 90_000);
    t.must('The follow_request row is sending', fr ? fr.public_id : outText(await outRows(t, f.a, u)), !!fr);
    const firstB10 = t.calls({ user: u, code: 'B10', after: tp.after });
    t.setUser(u, { follows: true });
    const ftap = await act2(t, 'broadcast_tap', { user: u, payload: `${f.a.id}::${fr.run_id}::${fr.public_id}`, via: 'postback', title: "I'm following" }, "She follows, then taps \"I'm following\" within 10 s");
    const ev = await runEvents(t, fr.run_id, (r) => r.some((e) => e.event_type === 'follow_tapped'));
    t.expect('follow_tapped event', ev.map((e) => e.event_type).join(', '), ev.some((e) => e.event_type === 'follow_tapped'));
    const run = await lastRun(t, f.a, u, (r) => r.version_numbers?.follow_tapped_ask != null, { timeout: 20_000 });
    t.expect('version_numbers.follow_tapped_ask 1', j(run?.version_numbers), Number(run?.version_numbers?.follow_tapped_ask) === 1);
    const m1 = await t.waitFor(() => okSends(t, u, c.after).find((x) => textOf(x) === DONE) || null, { timeout: 120_000 });
    const b10 = t.calls({ user: u, code: 'B10', after: tp.after });
    const out = await outRows(t, f.a, u);
    const checks = ofType(out, 'follow_check');
    t.expect('When the ask result lands a new follow check is saved (2 in all: a new row or the row reopened) and ends following', askText(checks), timesAsked(checks) === 2 && checks[checks.length - 1].reason === 'following');
    t.expect('Call log: a second B10 after the tap, then the next step', `B10 before tap ${firstB10.length}, after ${b10.length} · message 1 ${m1 ? `#${m1.id}` : 'none'}`, b10.filter((x) => x.id > ftap.after).length >= 1 && !!m1 && m1.id > b10[b10.length - 1].id);
    const re = await eventRow(t, `postback:${ftap.message_id}`, 'Her "following" tap event');
    t.log(`tap event: ${re?.status} ignored ${re?.ignored_reason}`);
  }),

  /* ------------------------------------------------------------------ 03 */
  C('S-PERSON-03', 'Email before question result', { timeoutMs: 8 * 60_000 }, async (t) => {
    await t.delivery({ echo: 'missing' });
    const f = await emailFlow(t, 'hello + email; slow switch on the email question B11; echoes off');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    t.setSwitch('slow', { target: 'B11', user: u, times: 1 });
    await tap(t, u, {}, 'She taps the hello');
    const q = await waitRowStatus(t, f.a, u, 'email_question', ['sending'], 90_000);
    t.must('The email_question row is sending', q ? q.public_id : outText(await outRows(t, f.a, u)), !!q);
    const e = await act2(t, 'email', { user: u, value: 'ann@example.com' }, "Within 10 s she sends 'ann@example.com'");
    await t.waitFor(async () => (await peekContact(t, u))?.email || null, { timeout: 30_000 });
    const ct = await contactOf(t, u);
    t.expect("Kept: app.contacts.email 'ann@example.com'", ct?.email ?? 'null', ct?.email === 'ann@example.com');
    const run = await lastRun(t, f.a, u, (r) => r.version_numbers?.email_answered_ask != null, { timeout: 20_000 });
    t.expect('version_numbers.email_answered_ask set', j(run?.version_numbers), run?.version_numbers?.email_answered_ask != null);
    const m1 = await t.waitFor(() => okSends(t, u, c.after).find((x) => textOf(x) === DONE) || null, { timeout: 90_000 });
    t.expect('When the result lands (unknown) the run goes on to the next step', callsText(sendsTo(t, u, c.after)), !!m1);
    const out = await outRows(t, f.a, u);
    const qs = ofType(out, 'email_question');
    t.expect('The question was asked once (one email_question row, asks 0: no new ask); it ended unknown', askText(qs), timesAsked(qs) === 1 && qs[0].status === 'unknown');
    const ev = await eventRow(t, `message:${e.message_id}`, 'Her email event');
    t.expect('Her answer event was not ignored (answer kept)', `${ev?.status} · ignored ${ev?.ignored_reason}`, !!ev && ev.ignored_reason == null);
  }),

  /* ------------------------------------------------------------------ 04 */
  C('S-PERSON-04', 'Wrong email before question result', { timeoutMs: 8 * 60_000 }, async (t) => {
    await t.delivery({ echo: 'missing' });
    const f = await emailFlow(t, 'as S-PERSON-03; she answers "not sure" while the question is sending');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    t.setSwitch('slow', { target: 'B11', user: u, times: 1 });
    const tp = await tap(t, u, {}, 'She taps the hello');
    const q = await waitRowStatus(t, f.a, u, 'email_question', ['sending'], 90_000);
    t.must('The email_question row is sending', q ? q.public_id : outText(await outRows(t, f.a, u)), !!q);
    const d = await dm(t, u, 'not sure');
    const unk = await waitRowStatus(t, f.a, u, 'email_question', ['unknown'], 60_000, 1000);
    t.expect('The question result lands unknown', unk ? 'unknown' : 'not unknown', !!unk);
    const run = await lastRun(t, f.a, u, (r) => r.waiting_for === 'any', { timeout: 30_000 });
    t.expect('The run waits any, not on a new ask', runText(run), run?.waiting_for === 'any');
    // The fake logs the slowed question B11 when its slow answer ends, so it gets a call id after her DM:
    // count every send after her tap — only that one question call may be there.
    const later = await quietSends(t, u, tp.after, 10_000);
    t.expect('No re-ask B11: after her tap only the one (slowed) question call', callsText(later), later.length === 1 && textOf(later[0]) === 'What is your email?');
    const out = await outRows(t, f.a, u);
    t.expect('No second ask: one email_question row, asks 0', askText(ofType(out, 'email_question')), timesAsked(ofType(out, 'email_question')) === 1);
    const ct = await contactOf(t, u);
    t.expect('app.contacts.email stays null', String(ct?.email), ct && ct.email == null);
  }),

  /* ------------------------------------------------------------------ 05 */
  C('S-PERSON-05', 'Reply cancels reminder', { needs: ['move_time'], timeoutMs: 15 * 60_000 }, async (t) => {
    const f = await dmAuto(t, { hello: hello({ nudge: true }), messages: [DONE] }, 'dm_keyword; hello with nudge on + next button; she answers "yes" after 2 min; then her times move 61 min back');
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const h = await firstDm(t, u, d.after, 'The hello came');
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'nudge').some((o) => o.status === 'waiting'), { timeout: 30_000 });
    const nudge = ofType(out, 'nudge')[0];
    const wait = secs(ofType(out, 'opening_message')[0]?.sent_at || h.created_at, nudge?.not_before);
    t.expect('A nudge row is waiting with not_before about 60 min after the hello', `${nudge?.status} · ${Math.round((wait || 0) / 60)} min`, nudge?.status === 'waiting' && wait >= 58 * 60 && wait <= 62 * 60);
    await t.sleep(120_000);
    const y = await dm(t, u, 'yes');
    const after = await outRows(t, f.a, u, (rs) => ofType(rs, 'nudge').some((o) => o.status !== 'waiting'), { timeout: 30_000 });
    const n2 = ofType(after, 'nudge')[0];
    t.expect('The nudge row is cancelled · answered', `${n2?.status} · ${n2?.reason}`, n2?.status === 'cancelled' && n2?.reason === 'answered');
    await nthDm(t, u, d.after, 2, 'Her answer moved the run on (message 1)');
    t.step('Move her stored times 61 min back (as if the hour passed), then wait');
    const mv = await t.fakeApi('POST', '/test/meepzo/move-time', { user: u.id, minutes: 61, what: 'messages' });
    t.log(`move-time: ${cut(mv, 300)}`);
    const later = await quietSends(t, u, y.after, 4 * 60_000);
    const nudgeSends = later.filter((x) => textOf(x) !== DONE);
    t.expect('After the hour: no B11 with the nudge', callsText(later), nudgeSends.length === 0);
  }),

  /* ------------------------------------------------------------------ 06 */
  C('S-PERSON-06', '"Following" tap, still not following', { timeoutMs: 10 * 60_000 }, async (t) => {
    const f = await commentAuto(t, { hello: hello(), follow: true, messages: [DONE] }, 'hello + follow; she does not follow and taps "I\'m following" 4 times');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    await tap(t, u, {}, 'She taps the hello');
    await nthDm(t, u, c.after, 2, 'Follow ask 1 came');
    const r1 = await lastRun(t, f.a, u, (r) => r.waiting_for === 'follow', { timeout: 20_000, label: 'Her run after ask 1' });
    t.expect('follow_asks 1', j(r1?.version_numbers), Number(r1?.version_numbers?.follow_asks) === 1);
    const perTap = [];
    for (let i = 1; i <= 4; i++) {
      const tp = await tap(t, u, { title: "I'm following" }, `Tap ${i}: "I'm following" (not following)`);
      const ask = await nthDm(t, u, c.after, 2 + i, `Ask ${i + 1} came`);
      perTap.push({ b10: t.calls({ user: u, code: 'B10', after: tp.after }).filter((x) => x.id < ask.id).length, ask: textOf(ask) });
      if (i === 1) {
        const out = await outRows(t, f.a, u, (rs) => timesAsked(ofType(rs, 'follow_check')) >= 2 && timesAsked(ofType(rs, 'follow_request')) >= 2, { timeout: 20_000, label: 'Rows after tap 1' });
        const fc = ofType(out, 'follow_check');
        const last = fc[fc.length - 1];
        t.expect('Tap 1: the follow check ends sent · not_following; a new follow ask is saved (new row or reopened row)', `${askText(fc)} · ${askText(ofType(out, 'follow_request'))}`, last?.status === 'sent' && last?.reason === 'not_following' && timesAsked(fc) === 2 && timesAsked(ofType(out, 'follow_request')) === 2);
        const r2 = await lastRun(t, f.a, u, (r) => Number(r.version_numbers?.follow_asks) === 2, { timeout: 20_000, label: 'Her run after tap 1' });
        t.expect('follow_asks 2', j(r2?.version_numbers), Number(r2?.version_numbers?.follow_asks) === 2);
      }
    }
    t.expect('Each tap gave a new B10 before the new ask', perTap.map((p, i) => `tap ${i + 1}: ${p.b10} B10`).join(', '), perTap.every((p) => p.b10 >= 1));
    const run = await lastRun(t, f.a, u, (r) => Number(r.version_numbers?.follow_asks) === 5, { timeout: 20_000 });
    t.expect('follow_asks 5; the run still waits follow (no limit)', runText(run), Number(run?.version_numbers?.follow_asks) === 5 && run?.status === 'waiting' && run?.waiting_for === 'follow');
  }),

  /* ------------------------------------------------------------------ 07 */
  C('S-PERSON-07', 'Follows but never taps', { needs: ['move_time'], timeoutMs: 95 * 60_000 }, async (t) => {
    const f = await commentAuto(t, { hello: hello(), follow: true, messages: [DONE] }, 'hello + follow; she follows but never taps; then the run\'s wait moves 7 days 1 hour back');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    await tap(t, u, {}, 'She taps the hello');
    const ask = await nthDm(t, u, c.after, 2, 'The follow ask came');
    await lastRun(t, f.a, u, (r) => r.waiting_for === 'follow', { timeout: 20_000 });
    t.setUser(u, { follows: true });
    const mark = t.lastCallId();
    t.step('She follows and does not tap: wait 10 min');
    await t.sleep(10 * 60_000);
    const calls = t.calls({ user: u, after: mark }).filter((x) => ['B10', 'B11'].includes(x.code));
    t.expect('No new B10 or B11 in 10 min', callsText(calls), calls.length === 0);
    const r1 = await lastRun(t, f.a, u, null, { label: 'Her run after 10 min' });
    t.expect('The run stays waiting · follow', runText(r1), r1?.status === 'waiting' && r1?.waiting_for === 'follow');
    t.step('Move the run\'s wait 7 days 1 hour back, wait for the hourly 7-day check');
    const mv = await t.fakeApi('POST', '/test/meepzo/move-time', { user: u.id, hours: 169, what: 'runs' });
    t.log(`move-time: ${cut(mv, 300)}`);
    const run = await lastRun(t, f.a, u, (r) => r.status !== 'waiting', { timeout: 70 * 60_000, label: 'Her run after the 7-day check' });
    t.expect('The run is cancelled with cancel_reason wait_expired', runText(run), run?.status === 'cancelled' && run?.cancel_reason === 'wait_expired');
    t.log(`ask was #${ask.id}`);
  }),

  /* ------------------------------------------------------------------ 08 */
  C('S-PERSON-08', 'Phone wrong then right', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), phone: ['Your phone number?', 'Please send your phone number'], messages: [DONE] }, 'hello + phone step (2 wordings)');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    await tap(t, u, {}, 'She taps the hello');
    await nthDm(t, u, c.after, 2, 'The phone question came');
    const run0 = await lastRun(t, f.a, u, (r) => r.waiting_for === 'phone', { timeout: 20_000 });
    await act2(t, 'phone', { user: u, value: '12345' }, "She sends '12345'");
    const q2 = await nthDm(t, u, c.after, 3, 'The phone question came again');
    const out = await outRows(t, f.a, u, (rs) => timesAsked(ofType(rs, 'phone_question')) >= 2, { timeout: 20_000 });
    const r2 = await lastRun(t, f.a, u, (r) => Number(r.version_numbers?.phone_asks) >= 2, { timeout: 20_000 });
    const c1 = await contactOf(t, u, 'Her contact after "12345"');
    t.expect('A second phone question (row or reopened row) and B11; phone_asks 2; app.contacts.phone null', `${askText(ofType(out, 'phone_question'))} · asks ${r2?.version_numbers?.phone_asks} · phone ${c1?.phone} · B11 "${cut(textOf(q2), 60)}"`, timesAsked(ofType(out, 'phone_question')) === 2 && Number(r2?.version_numbers?.phone_asks) === 2 && c1?.phone == null);
    await act2(t, 'phone', { user: u, value: '+44 7700 900123' }, "She sends '+44 7700 900123'");
    await t.waitFor(async () => (await peekContact(t, u))?.phone || null, { timeout: 30_000 });
    const ct = await contactOf(t, u);
    t.expect("app.contacts.phone '+447700900123'", ct?.phone ?? 'null', ct?.phone === '+447700900123');
    const ev = await runEvents(t, run0.public_id, (r) => r.some((e) => e.event_type === 'phone_received'));
    t.expect('phone_received event', ev.map((e) => e.event_type).join(', '), ev.some((e) => e.event_type === 'phone_received'));
    const m1 = await nthDm(t, u, c.after, 4, 'The next step went out');
    t.expect('The next DM is message 1', cut(textOf(m1), 60), textOf(m1) === DONE);
  }),

  /* ------------------------------------------------------------------ 09 */
  C('S-PERSON-09', 'Wrong answers past the limit', { timeoutMs: 10 * 60_000 }, async (t) => {
    const f = await emailFlow(t, 'hello + email; she sends 5 wrong answers a1…a5');
    const u = t.newUser();
    const { c } = await toEmailWait(t, f, u, 'Ask 1 came');
    for (let i = 1; i <= 5; i++) {
      const d = await dm(t, u, `a${i}`);
      if (i <= 3) await nthDm(t, u, c.after, 2 + i, `Wrong answer ${i}: re-ask ${i} came`);
      else {
        const later = await quietSends(t, u, d.after, 15_000);
        t.expect(`After wrong answer ${i}: no new B11`, callsText(later), later.length === 0);
      }
    }
    const out = await outRows(t, f.a, u);
    t.expect('The email question was asked 4 times in all (first + 3)', askText(ofType(out, 'email_question')), timesAsked(ofType(out, 'email_question')) === 4);
    const run = await lastRun(t, f.a, u);
    t.expect('version_numbers.email_asks 4; the run still waits email', runText(run), Number(run?.version_numbers?.email_asks) === 4 && run?.status === 'waiting' && run?.waiting_for === 'email');
  }),

  /* ------------------------------------------------------------------ 10 */
  C('S-PERSON-10', 'Quick-reply tap while email waits', {}, async (t) => {
    const f = await emailFlow(t, 'hello + email; run waits email; a quick reply with our own payload and a valid email as text');
    const u = t.newUser();
    const { c } = await toEmailWait(t, f, u);
    const hb = sendsTo(t, u, c.after)[0];
    const ours = tplOf(hb)?.buttons?.find((b) => b.type === 'postback')?.payload;
    t.must('Our <aut>::<run>::<igm> payload (from the hello)', ours ?? 'none', !!payloadParts(ours));
    await act2(t, 'quick_reply', { user: u, payload: ours, text: 'ann@example.com' }, 'She sends a quick reply: payload ours, text ann@example.com');
    const q2 = await nthDm(t, u, c.after, 3, 'The email question came again');
    const ct = await contactOf(t, u);
    t.expect('app.contacts.email stays null (the payload is read first and is not an email)', String(ct?.email), ct && ct.email == null);
    const out = await outRows(t, f.a, u, (rs) => timesAsked(ofType(rs, 'email_question')) >= 2, { timeout: 20_000 });
    const run = await lastRun(t, f.a, u, (r) => Number(r.version_numbers?.email_asks) >= 2, { timeout: 20_000 });
    t.expect('A second email question (row or reopened row) and B11; email_asks 2', `${askText(ofType(out, 'email_question'))} · ${runText(run)} · "${cut(textOf(q2), 60)}"`, timesAsked(ofType(out, 'email_question')) === 2 && Number(run?.version_numbers?.email_asks) === 2);
  }),

  /* ------------------------------------------------------------------ 11 */
  C('S-PERSON-11', 'Email given before', {}, async (t) => {
    const A = await dmAuto(t, { label: 'A collects email', email: ['What is your email?'], messages: ['A done'] }, false);
    const B = await commentAuto(t, { label: 'B', hello: hello(), email: ['B: what is your email?'], messages: [DONE] }, false);
    useSettings(t, [B.a, A.a], 'B: comment, hello + email (this test); A: DM keyword that collected her email first');
    const u = t.newUser();
    const d = await dm(t, u, A.kw);
    await firstDm(t, u, d.after, "A's email question came");
    await act2(t, 'email', { user: u, value: 'ann@example.com' }, "She gives A 'ann@example.com'");
    await nthDm(t, u, d.after, 2, 'A finished (its message came)');
    const ct = await contactOf(t, u, 'Her contact after A');
    t.must("Her contact has the email 'ann@example.com'", ct?.email ?? 'null', ct?.email === 'ann@example.com');
    const c = await comment(t, u, B);
    await firstDm(t, u, c.after, "B's hello came");
    await tap(t, u, {}, "She taps B's hello");
    const m1 = await nthDm(t, u, c.after, 2, "B's next DM came");
    t.expect('The next DM is message 1 (email step skipped)', cut(textOf(m1), 60), textOf(m1) === DONE);
    const out = await outRows(t, B.a, u);
    t.expect("No email_question row for B's run; message 1 saved and sent", outText(out), ofType(out, 'email_question').length === 0 && ofType(out, 'message').some((o) => o.status === 'sent'));
    const log = (await rows(t, 'logs', [String(c.comment_id)])).find((l) => l.automation === B.a.id);
    t.expect("B's comment log email_status is not waiting", j(log && { email: log.email_status, overall: log.overall_status }), !!log && log.email_status !== 'waiting');
  }),

  /* ------------------------------------------------------------------ 12 */
  C('S-PERSON-12', 'Phone given before', {}, async (t) => {
    const A = await dmAuto(t, { label: 'A collects phone', phone: ['Your phone number?'], messages: ['A done'] }, false);
    const B = await commentAuto(t, { label: 'B', hello: hello(), phone: ['B: your phone number?'], messages: [DONE] }, false);
    useSettings(t, [B.a, A.a], 'B: comment, hello + phone (this test); A: DM keyword that collected her phone first');
    const u = t.newUser();
    const d = await dm(t, u, A.kw);
    await firstDm(t, u, d.after, "A's phone question came");
    await act2(t, 'phone', { user: u, value: '+15551234567' }, "She gives A '+15551234567'");
    await nthDm(t, u, d.after, 2, 'A finished (its message came)');
    const ct = await contactOf(t, u, 'Her contact after A');
    t.must("Her contact has the phone '+15551234567'", ct?.phone ?? 'null', ct?.phone === '+15551234567');
    const c = await comment(t, u, B);
    await firstDm(t, u, c.after, "B's hello came");
    await tap(t, u, {}, "She taps B's hello");
    const m1 = await nthDm(t, u, c.after, 2, "B's next DM came");
    t.expect('The next step goes out (message 1)', cut(textOf(m1), 60), textOf(m1) === DONE);
    const out = await outRows(t, B.a, u);
    t.expect("No phone_question row for B's run", outText(out), ofType(out, 'phone_question').length === 0);
  }),

  /* ------------------------------------------------------------------ 13 */
  C('S-PERSON-13', 'no_reply when she replied', { relatedTo: ['S-STEP-39'], timeoutMs: 10 * 60_000 }, async (t) => {
    const f = await dmAuto(t, { messages: [{ kind: 'text', text: 'Message one', wait_minutes: 0 }, { kind: 'text', text: 'Still there?', wait_minutes: 3, condition: 'no_reply' }, { kind: 'text', text: 'Message three', wait_minutes: 0 }] }, "dm_keyword; message 2 {condition:'no_reply', wait_minutes:3}; she DMs \"thanks\" during the wait");
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    await firstDm(t, u, d.after, 'Message 1 came');
    const w = await outRows(t, f.a, u, (rs) => rs.some((o) => o.message_number === 2 && o.status === 'waiting'), { timeout: 30_000 });
    t.expect("Message 2's row is waiting", outText(w), w.some((o) => o.message_number === 2 && o.status === 'waiting'));
    await t.sleep(20_000);
    await dm(t, u, 'thanks');
    const out = await outRows(t, f.a, u, (rs) => rs.some((o) => o.message_number === 2 && o.status !== 'waiting' && o.status !== 'sending'), { timeout: 5 * 60_000, every: 3000 });
    const m2 = out.find((o) => o.message_number === 2);
    t.expect("Message 2's row ends skipped · replied", `${m2?.status} · ${m2?.reason}`, m2?.status === 'skipped' && m2?.reason === 'replied');
    const m3 = await t.waitFor(() => okSends(t, u, d.after).find((x) => textOf(x) === 'Message three') || null, { timeout: 60_000 });
    const sent = okSends(t, u, d.after);
    t.expect('No B11 for message 2', callsText(sent.filter((x) => textOf(x) === 'Still there?')), !sent.some((x) => textOf(x) === 'Still there?'));
    t.expect('Message 3 is saved and sent', callsText(sent), !!m3);
    const run = await lastRun(t, f.a, u, (r) => r.status === 'completed', { timeout: 20_000 });
    t.expect('The run is completed', runText(run), run?.status === 'completed');
    addNote(t, 'Normal mode (the compose check). Step 5 (SEND_FENCE_ENABLED=true, the claim checks again) needs restartMode send-fence: this same code can run there.');
  }),

  /* ------------------------------------------------------------------ 14 */
  C('S-PERSON-14', 'She unsends', { restartMode: 'scaled-sweeps', timeoutMs: 12 * 60_000 }, async (t) => {
    const f = await dmAuto(t, { hello: hello({ wait: 'slow' }), messages: [DONE] }, 'mode scaled-sweeps (SCALED_SWEEPS_ENABLED=true); dm_keyword, hello wait slow (300 s); she unsends her DM');
    const u = t.newUser();
    const d = await dm(t, u, f.kw);
    const run0 = await lastRun(t, f.a, u, null, { timeout: 30_000 });
    t.expect(`The run's last_instagram_event_key is message:<her mid>`, `${run0?.last_instagram_event_key} · mid ${d.message_id}`, run0?.last_instagram_event_key === `message:${d.message_id}`);
    const w = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').some((o) => o.status === 'waiting'), { timeout: 30_000 });
    t.expect('The hello row is waiting', outText(w), ofType(w, 'opening_message').some((o) => o.status === 'waiting'));
    await act2(t, 'delete', { user: u }, 'She unsends her last DM');
    const run = await lastRun(t, f.a, u, (r) => r.status === 'cancelled', { timeout: 60_000 });
    t.expect('The run is cancelled · unsent', runText(run), run?.status === 'cancelled' && run?.cancel_reason === 'unsent');
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').some((o) => o.status !== 'waiting'), { timeout: 30_000 });
    const op = ofType(out, 'opening_message')[0];
    t.expect('The hello row is cancelled · unsent', `${op?.status} · ${op?.reason}`, op?.status === 'cancelled' && op?.reason === 'unsent');
    const left = Math.max(0, ms(op?.not_before) + 45_000 - Date.now());
    const later = await quietSends(t, u, d.after, Math.min(left, 6 * 60_000));
    t.expect('After the 300 s: no B11 for this run', callsText(later), later.length === 0);
  }),

  /* ------------------------------------------------------------------ 15 */
  C('S-PERSON-15', 'Same comment twice', { relatedTo: ['S-HOOK-32', 'S-HOOK-34'] }, async (t) => {
    const f = await commentAuto(t, { hello: hello(), messages: [DONE] }, 'comment automation; the same comment webhook comes again (a day older, 3 days older, then the same day)');
    const u = t.newUser();
    const c = await comment(t, u, f);
    const cid = String(c.comment_id);
    await firstDm(t, u, c.after, 'The hello came (the run started)');
    const original = requestBodyOf(actCall(t, c).call);
    t.must('The comment webhook body was kept', cut(original, 200), !!original?.entry?.[0]?.changes?.[0]);
    const evSql = `SELECT e.event_key, e.status, e.skip_reason, e.ignored_reason, e.occurred_at, e.created_at, e.processed_at FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.event_key = $2 ORDER BY e.created_at, e.id`;
    const evArgs = [String(t.accountUserId), `comment:${cid}`];
    const evText = (rs) => rs.map((e) => `${e.status} day ${String(e.occurred_at).slice(0, 10)}`).join(' · ') || 'none';
    /** The kept comment webhook with entry.time (and value.timestamp) moved back by `days`. */
    const olderBy = (days) => {
      const x = JSON.parse(JSON.stringify(original));
      x.entry[0].time = Number(x.entry[0].time) - days * 86_400;
      if (x.entry[0].changes[0].value.timestamp != null) x.entry[0].changes[0].value.timestamp = Number(x.entry[0].changes[0].value.timestamp) - days * 86_400;
      return x;
    };
    const n0 = (await peek(t, evSql, evArgs)).length;
    t.step('The same comment id again, dated the day before (list step 1)');
    const r1 = await signedPost(t, olderBy(1), { label: 'the same comment, a day older', user: u.id });
    t.expect('meepzo-be took the day-older copy (200)', r1.status, r1.status === 200);
    await t.sleep(10_000);
    const ev1 = await rows(t, evSql, evArgs, `Event rows of comment:${cid} after the day-older copy`);
    t.expect('A day older: no second handling (meepzo-be drops it as a repeat: a key seen on a nearby day, ± INSTAGRAM_WEBHOOK_EVENT_KEY_NEARBY_DAYS = 2, instagram-webhook-event.service.ts:316-346; or it is a new event row the engine finds already handled)', `${n0} → ${ev1.length} rows: ${evText(ev1)}`, ev1.length === n0 || (ev1.length === n0 + 1 && ['processed', 'skipped'].includes(ev1[ev1.length - 1].status)));
    t.step('The same comment id dated 3 days back (another Meta day outside the 2-day key window, inside the 8 keep days)');
    const r3 = await signedPost(t, olderBy(3), { label: 'the same comment, 3 days older', user: u.id });
    t.expect('meepzo-be took the 3-day-older copy (200)', r3.status, r3.status === 200);
    await t.sleep(10_000);
    const ev3 = await rows(t, evSql, evArgs, `Event rows of comment:${cid} after the 3-day-older copy`);
    t.expect('Another day: a new event row, handled by the engine as already_handled (her comment logs exist: automation-run.service.ts:1548-1554), so nothing starts', `${ev1.length} → ${ev3.length} rows: ${evText(ev3)}`, ev3.length === ev1.length + 1 && ['processed', 'skipped'].includes(ev3[ev3.length - 1].status) && ev3[ev3.length - 1].ignored_reason == null);
    t.step('The same webhook again, the same day (list step 4)');
    const r2 = await signedPost(t, original, { label: 'the same comment again (same day)', user: u.id });
    t.expect('meepzo-be took the repeat (200)', r2.status, r2.status === 200);
    await t.sleep(10_000);
    const evs = await rows(t, evSql, evArgs, `Event rows of comment:${cid} after the same-day repeat`);
    t.expect('Same UTC day: dropped as a repeat by the event keys (no new event row)', `${ev3.length} → ${evs.length} rows`, evs.length === ev3.length);
    const runs = await rows(t, runsAllSql, [String(t.accountUserId), idOf(u)], 'Her runs');
    t.expect('No second app.automation_runs row', runs.map((r) => `${r.automation === f.a.id ? 'ours' : r.automation} ${r.status}`).join(', '), runs.filter((r) => r.automation === f.a.id).length === 1);
    const logs = await rows(t, 'logs', [cid]);
    t.expect('No second set of comment logs for that comment', j(logs.map((l) => ({ a: l.automation, s: l.overall_status }))), logs.length === 1);
    const prs = sendsTo(t, u, c.after).filter((x) => String(recipOf(x).comment_id) === cid);
    t.expect('No second B11 for that comment', callsText(prs), prs.length === 1);
  }),

  /* ------------------------------------------------------------------ 16 */
  C('S-PERSON-16', 'Old button', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), messages: [DONE] }, 'hello + one text; the run ends completed, then she taps the old hello again');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    const helloMsg = lastButtonMsg(t, u);
    await tap(t, u, {}, 'She taps the hello');
    await nthDm(t, u, c.after, 2, 'Message 1 came');
    const run = await lastRun(t, f.a, u, (r) => r.status === 'completed', { timeout: 30_000 });
    t.must('The run is completed', runText(run), run?.status === 'completed');
    t.must('The hello mid is known (GET /test/chat)', helloMsg?.id ?? 'none', !!helloMsg);
    const tp = await tap(t, u, { message_id: helloMsg.id }, 'She taps the old hello button');
    const ev = await eventRow(t, `postback:${tp.message_id}`, 'Her old-button tap event');
    t.expect('The webhook event ignored_reason is run_not_waiting', `${ev?.status} · ${ev?.ignored_reason}`, ev?.ignored_reason === 'run_not_waiting');
    const later = await quietSends(t, u, tp.after, 6000);
    t.expect('No new B11', callsText(later), later.length === 0);
  }),

  /* ------------------------------------------------------------------ 17 */
  C('S-PERSON-17', 'Hello button while email waits', {}, async (t) => {
    const f = await emailFlow(t, 'hello + email; she taps the hello button again during the email wait');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    const helloMsg = lastButtonMsg(t, u);
    await tap(t, u, {}, 'She taps the hello');
    await nthDm(t, u, c.after, 2, 'The email question came');
    await lastRun(t, f.a, u, (r) => r.waiting_for === 'email', { timeout: 20_000 });
    const tp = await tap(t, u, { message_id: helloMsg.id }, 'She taps the hello button again');
    const ev = await eventRow(t, `postback:${tp.message_id}`, 'Her second hello tap event');
    t.expect('The webhook event ignored_reason is tap_not_awaited', `${ev?.status} · ${ev?.ignored_reason}`, ev?.ignored_reason === 'tap_not_awaited');
    const later = await quietSends(t, u, tp.after, 6000);
    t.expect('No new B11', callsText(later), later.length === 0);
    const run = await lastRun(t, f.a, u);
    const ct = await contactOf(t, u);
    t.expect('The run still waits email; app.contacts.email null', `${runText(run)} · email ${ct?.email}`, run?.waiting_for === 'email' && ct?.email == null);
  }),

  /* ------------------------------------------------------------------ 18 */
  C('S-PERSON-18', "Another person's button", {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), messages: [DONE] }, "two users wait on the hello; B taps a postback with A's payload");
    const A = t.newUser();
    const B = t.newUser();
    const ca = await comment(t, A, f);
    const cb = await comment(t, B, f);
    const ha = await firstDm(t, A, ca.after, "A's hello came");
    await firstDm(t, B, cb.after, "B's hello came");
    const payloadA = tplOf(ha)?.buttons?.find((x) => x.type === 'postback')?.payload;
    const pa = payloadParts(payloadA);
    t.must("A's aut / run / igm (from her hello payload)", payloadA ?? 'none', !!pa);
    const runA0 = await lastRun(t, f.a, A, (r) => r.waiting_for === 'opening_message_button', { timeout: 20_000, label: "A's run before" });
    const mark = t.lastCallId();
    const tp = await act2(t, 'broadcast_tap', { user: B, payload: payloadA, via: 'postback', title: 'Send it' }, "B taps a postback with A's payload");
    const ev = await eventRow(t, `postback:${tp.message_id}`, "B's tap event");
    t.expect('The webhook event ignored_reason is run_not_found', `${ev?.status} · ${ev?.ignored_reason}`, ev?.ignored_reason === 'run_not_found');
    await t.sleep(6000);
    const runA = await lastRun(t, f.a, A, null, { label: "A's run after" });
    t.expect("A's run is unchanged", `${runText(runA0)} → ${runText(runA)}`, runA?.public_id === pa.run && runA?.status === runA0?.status && runA?.waiting_for === runA0?.waiting_for);
    const newA = sendsTo(t, A, mark);
    const newB = sendsTo(t, B, mark);
    t.expect('Call log: no new B11', `A: ${callsText(newA)} · B: ${callsText(newB)}`, newA.length === 0 && newB.length === 0);
  }),

  /* ------------------------------------------------------------------ 19 */
  C('S-PERSON-19', 'Comment deleted after the DM', { timeoutMs: 10 * 60_000 }, async (t) => {
    const f = await commentAuto(t, { hello: hello({ wait: 'human' }), publicReply: ['Sent you a DM!'], hide: true, messages: [DONE] }, 'hello wait human + next button; public reply and hide on; she DMed before (window open); her comment is deleted during the hello wait');
    const u = t.newUser();
    await dm(t, u, 'hi');
    await t.waitFor(async () => (await peekContact(t, u))?.last_direct_message_received_at || null, { timeout: 180_000, every: 1500 });
    const c = await comment(t, u, f);
    const cid = String(c.comment_id);
    await waitRowStatus(t, f.a, u, 'opening_message', ['waiting'], 30_000, 700);
    const del = await t.act('comment_delete', { user: u, comment_id: cid, silent: true });
    t.expect('During the hello wait the comment is deleted (in the fake, no webhook)', cut(del, 200), del.why?.includes('silent') || del.sent === false);
    const h = await firstDm(t, u, c.after, 'The hello came', 3 * 60_000);
    t.expect('The hello goes as a normal DM (recipient.id)', j(recipOf(h)), recipOf(h).id === idOf(u));
    const logs = await waitRows(t, 'logs', [cid], (r) => r.some((l) => l.automation === f.a.id && !['waiting', 'off', null].includes(l.public_reply_status) && !['waiting', 'off', null].includes(l.hide_status)), { timeout: 120_000 });
    const log = logs.find((l) => l.automation === f.a.id);
    t.expect('Comment log: public_reply_status skipped, public_reply_skip_reason deleted_comment', j(log && { s: log.public_reply_status, r: log.public_reply_skip_reason }), log?.public_reply_status === 'skipped' && log?.public_reply_skip_reason === 'deleted_comment');
    t.expect('Comment log: hide_status skipped, hide_skip_reason deleted_comment', j(log && { s: log.hide_status, r: log.hide_skip_reason }), log?.hide_status === 'skipped' && log?.hide_skip_reason === 'deleted_comment');
    const b12 = t.calls({ user: u, code: 'B12', after: c.after });
    const b19 = t.calls({ code: 'B19', after: c.after }).filter((x) => x.path.includes(cid));
    const b20 = t.calls({ code: 'B20', after: c.after }).filter((x) => x.path.includes(cid));
    t.expect('Call log: B12 refused (100/33), then B19 GET /{comment_id}?fields=id,hidden not found; the same for B20', `B12 ${b12.map((x) => x.status).join(',') || 'none'} · B19 ${b19.map((x) => `${x.status} ${decodeURIComponent(x.path)}`).join(', ') || 'none'} · B20 ${b20.map((x) => x.status).join(',') || 'none'}`, b12.length >= 1 && b12.every((x) => x.status !== 200) && b19.length >= 1 && b19.every((x) => x.status !== 200) && b20.every((x) => x.status !== 200));
    await tap(t, u, {}, 'She taps the hello');
    const m1 = await t.waitFor(() => okSends(t, u, c.after).find((x) => textOf(x) === DONE) || null, { timeout: 60_000 });
    t.expect('Message 1 goes', callsText(sendsTo(t, u, c.after)), !!m1);
    const run = await lastRun(t, f.a, u, (r) => r.status === 'completed', { timeout: 20_000 });
    t.expect('The run is completed', runText(run), run?.status === 'completed');
  }),

  /* ------------------------------------------------------------------ 20 */
  C('S-PERSON-20', 'DM while email waits', { relatedTo: ['S-TRIG-66'] }, async (t) => {
    const A = await emailFlow(t, false, { label: 'A' });
    const B = await dmAuto(t, { label: 'B', messages: ['B price list'] }, false);
    useSettings(t, [A.a, B.a], `A: comment, hello + email (waits email); B: live dm_keyword "${B.kw}" (own keyword in place of "price")`);
    const u = t.newUser();
    const { c } = await toEmailWait(t, A, u);
    await dm(t, u, B.kw);
    const q2 = await nthDm(t, u, c.after, 3, "A's question came again");
    const out = await outRows(t, A.a, u, (rs) => timesAsked(ofType(rs, 'email_question')) >= 2, { timeout: 20_000 });
    const run = await lastRun(t, A.a, u, (r) => Number(r.version_numbers?.email_asks) >= 2, { timeout: 20_000 });
    t.expect("The DM is taken as a wrong email: A's second email question (row or reopened row) and B11; email_asks 2", `${askText(ofType(out, 'email_question'))} · ${runText(run)} · "${cut(textOf(q2), 60)}"`, timesAsked(ofType(out, 'email_question')) === 2 && Number(run?.version_numbers?.email_asks) === 2);
    await t.sleep(4000);
    const runsB = await rows(t, 'runs', [B.a.id, idOf(u)], 'Runs of automation B');
    t.expect('No app.automation_runs row for automation B', runText(runsB[0]), runsB.length === 0);
  }),

  /* ------------------------------------------------------------------ 21 */
  C('S-PERSON-21', 'Comment held by email wait', { relatedTo: ['S-TRIG-62'] }, async (t) => {
    const A = await emailFlow(t, false, { label: 'A' });
    const B = await commentAuto(t, { label: 'B', hello: hello(), messages: ['B here'] }, false);
    useSettings(t, [A.a, B.a], `A: comment, hello + email (waits email); B: comment automation, keyword "${B.kw}" on its own post`);
    const u = t.newUser();
    const { c } = await toEmailWait(t, A, u);
    const cb = await comment(t, u, B);
    const logs = await waitRows(t, 'logs', [String(cb.comment_id)], (r) => r.length > 0, { timeout: 45_000 });
    const lb = logs.find((l) => l.automation === B.a.id) || logs[0];
    t.expect("B's comment log: overall_status ignored, ignored_reason waiting_for_other_email", j(lb && { a: lb.automation, s: lb.overall_status, r: lb.ignored_reason }), lb?.overall_status === 'ignored' && lb?.ignored_reason === 'waiting_for_other_email');
    const later = await quietSends(t, u, cb.after, 6000);
    const runsB = await rows(t, 'runs', [B.a.id, idOf(u)], 'Runs of automation B');
    t.expect('No run for B; no B11 for B', `runs ${runsB.length} · B11 ${callsText(later)}`, runsB.length === 0 && later.length === 0);
    await act2(t, 'email', { user: u, value: 'ann@example.com' }, 'She gives A a valid email');
    await t.waitFor(() => okSends(t, u, c.after).find((x) => textOf(x) === DONE) || null, { timeout: 60_000 });
    await t.sleep(15_000);
    const runsB2 = await rows(t, 'runs', [B.a.id, idOf(u)], 'Runs of automation B after her email');
    const hellosB = okSends(t, u, cb.after).filter((x) => textOf(x) === 'Want the free guide?');
    t.expect('B still never starts for that comment (not queued for later)', `runs ${runsB2.length} · B hellos ${hellosB.length}`, runsB2.length === 0 && hellosB.length === 0);
  }),

  /* ------------------------------------------------------------------ 22 */
  C('S-PERSON-22', 'Two runs wait', { timeoutMs: 12 * 60_000 }, async (t) => {
    const B = await commentAuto(t, { label: 'B phone', phone: ['B: your phone number?'], messages: ['B done'] }, false);
    const A = await commentAuto(t, { label: 'A email', email: ['A: what is your email?'], messages: ['A done'] }, false);
    useSettings(t, [A.a, B.a], 'B: comment, phone on (email off) waits phone first; A: comment, email on, starts after and waits email; no hello (the question is the first DM). She DMs "hi" first: with her window open both questions go as normal DMs (a closed window sends both as private replies, and meepzo-be holds a second opening DM to her for 24 h, D8 instagram-slow-lane.service.ts:104)');
    const u = t.newUser();
    await dm(t, u, 'hi');
    const open = await t.waitFor(async () => (await peekContact(t, u))?.last_direct_message_received_at || null, { timeout: 180_000, every: 1500 });
    t.must('Her window is open (she DMed "hi")', open ? String(open) : 'not set', !!open);
    const cb = await comment(t, u, B);
    await firstDm(t, u, cb.after, "B's phone question came");
    await lastRun(t, B.a, u, (r) => r.waiting_for === 'phone', { timeout: 30_000, label: "B's run waits phone" });
    const ca = await comment(t, u, A);
    await firstDm(t, u, ca.after, "A's email question came");
    await lastRun(t, A.a, u, (r) => r.waiting_for === 'email', { timeout: 30_000, label: "A's run waits email" });
    const p1 = await act2(t, 'phone', { user: u, value: '+15551234567' }, "She sends '+15551234567'");
    const q2 = await t.waitFor(() => okSends(t, u, p1.after).find((x) => textOf(x) === 'A: what is your email?') || null, { timeout: 60_000 });
    const runA = await lastRun(t, A.a, u, (r) => Number(r.version_numbers?.email_asks) >= 2, { timeout: 20_000 });
    const runB = await lastRun(t, B.a, u);
    t.expect("A's run takes it as a wrong email: second email_question, email_asks 2", `${runText(runA)} · re-ask ${q2 ? `#${q2.id}` : 'none'}`, !!q2 && Number(runA?.version_numbers?.email_asks) === 2);
    t.expect("B's run still waits phone", runText(runB), runB?.waiting_for === 'phone');
    const e = await act2(t, 'email', { user: u, value: 'ann@example.com' }, "She sends 'ann@example.com'");
    const aDone = await t.waitFor(() => okSends(t, u, e.after).find((x) => textOf(x) === 'A done') || null, { timeout: 60_000 });
    const ct = await contactOf(t, u, 'Her contact after the email');
    t.expect('A saves the email and goes on', `email ${ct?.email} · A done ${aDone ? 'sent' : 'not sent'}`, ct?.email === 'ann@example.com' && !!aDone);
    const p2 = await act2(t, 'phone', { user: u, value: '+15551234567' }, 'She sends the phone again');
    const bDone = await t.waitFor(() => okSends(t, u, p2.after).find((x) => textOf(x) === 'B done') || null, { timeout: 60_000 });
    const ct2 = await contactOf(t, u, 'Her contact after the phone');
    t.expect("B saves '+15551234567' and goes on", `phone ${ct2?.phone} · B done ${bDone ? 'sent' : 'not sent'}`, ct2?.phone === '+15551234567' && !!bDone);
  }),

  /* ------------------------------------------------------------------ 23 */
  C('S-PERSON-23', 'Extra stop word', { timeoutMs: 12 * 60_000 }, async (t) => {
    await accountSettings(t, { extra_stop_words: ['pause'] });
    const f = await dmAuto(t, { hello: hello({ wait: 'slow' }), messages: [DONE] }, 'account extra_stop_words ["pause"] (put back); dm_keyword, hello wait slow (a waiting DM); she types "PAUSE!"');
    const u = t.newUser();
    await dm(t, u, f.kw);
    const w = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').some((o) => o.status === 'waiting'), { timeout: 30_000 });
    const hello0 = ofType(w, 'opening_message')[0];
    t.must('Her run has a waiting DM (the hello)', outText(w), hello0?.status === 'waiting');
    const p = await dm(t, u, 'PAUSE!');
    await t.waitFor(async () => (await peekContact(t, u))?.opted_out_at || null, { timeout: 30_000 });
    const ct = await contactOf(t, u);
    t.expect('app.contacts.opted_out_at set', String(ct?.opted_out_at), !!ct?.opted_out_at);
    const run = await lastRun(t, f.a, u, (r) => r.status === 'cancelled', { timeout: 30_000 });
    t.expect('Her open run is cancelled · opted_out', runText(run), run?.status === 'cancelled' && run?.cancel_reason === 'opted_out');
    const out = await outRows(t, f.a, u, (rs) => ofType(rs, 'opening_message').some((o) => o.status !== 'waiting'), { timeout: 30_000 });
    const op = ofType(out, 'opening_message')[0];
    t.expect('Its waiting row is skipped · opted_out', `${op?.status} · ${op?.reason}`, op?.status === 'skipped' && op?.reason === 'opted_out');
    const left = Math.max(0, ms(hello0.not_before) + 45_000 - Date.now());
    const later = await quietSends(t, u, p.after, Math.min(left, 6 * 60_000));
    t.expect('Call log: no B11 to her after that (waited past the hello time)', callsText(later), later.length === 0);
  }),

  /* ------------------------------------------------------------------ 24 */
  C('S-PERSON-24', 'Unknown send, then she writes', { timeoutMs: 8 * 60_000 }, async (t) => {
    await t.delivery({ echo: 'missing' });
    const f = await dmAuto(t, { messages: ['Message one', 'Message two'] }, 'dm_keyword with two text messages; slow switch on message 1 B11; echoes off');
    const u = t.newUser();
    t.setSwitch('slow', { target: 'B11', user: u, times: 1 });
    const d = await dm(t, u, f.kw);
    const unk = await waitRowStatus(t, f.a, u, 'message', ['unknown'], 90_000, 1000);
    t.expect("Message 1's row ends unknown", unk ? `${unk.message_number} unknown` : outText(await outRows(t, f.a, u)), !!unk && unk.message_number === 1);
    const run = await lastRun(t, f.a, u, (r) => r.waiting_for === 'any', { timeout: 30_000 });
    t.expect('The run waits any', runText(run), run?.waiting_for === 'any');
    await t.sleep(3000);
    const ok = await dm(t, u, 'ok');
    const again = await t.waitFor(() => okSends(t, u, ok.after).find((x) => textOf(x) === 'Message one') || null, { timeout: 60_000 });
    t.expect('A second B11 with the same text (message 1)', callsText(sendsTo(t, u, d.after)), !!again);
    const two = await t.waitFor(() => okSends(t, u, ok.after).find((x) => textOf(x) === 'Message two') || null, { timeout: 60_000 });
    t.expect('Then message 2 goes', callsText(sendsTo(t, u, ok.after)), !!two && (!again || two.id > again.id));
    const out = await outRows(t, f.a, u);
    const m1rows = out.filter((o) => o.message_number === 1);
    t.expect('Message 1 saved again (a new row, or its row reopened with asks + 1) and it ends sent', askText(m1rows), timesAsked(m1rows) === 2 && m1rows[m1rows.length - 1].status === 'sent');
  }),

  /* ------------------------------------------------------------------ 25 */
  C('S-PERSON-25', 'Unknown question, valid answer', { timeoutMs: 8 * 60_000 }, async (t) => {
    await t.delivery({ echo: 'missing' });
    const f = await emailFlow(t, 'hello + email; slow switch on the email question B11 (result unknown); echoes off');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    t.setSwitch('slow', { target: 'B11', user: u, times: 1 });
    await tap(t, u, {}, 'She taps the hello');
    const unk = await waitRowStatus(t, f.a, u, 'email_question', ['unknown'], 90_000, 1000);
    t.must('The email_question row ends unknown', unk ? 'unknown' : outText(await outRows(t, f.a, u)), !!unk);
    const run0 = await lastRun(t, f.a, u);
    const e = await act2(t, 'email', { user: u, value: 'ann@example.com' }, "She sends 'ann@example.com'");
    await t.waitFor(async () => (await peekContact(t, u))?.email || null, { timeout: 30_000 });
    const ct = await contactOf(t, u);
    t.expect("app.contacts.email 'ann@example.com'", ct?.email ?? 'null', ct?.email === 'ann@example.com');
    const ev = await runEvents(t, run0.public_id, (r) => r.some((x) => x.event_type === 'email_received'));
    t.expect('email_received event', ev.map((x) => x.event_type).join(', '), ev.some((x) => x.event_type === 'email_received'));
    const m1 = await t.waitFor(() => okSends(t, u, e.after).find((x) => textOf(x) === DONE) || null, { timeout: 60_000 });
    t.expect('The next step goes out', callsText(sendsTo(t, u, e.after)), !!m1);
    const out = await outRows(t, f.a, u);
    t.expect('No second ask: one email_question row, asks 0', askText(ofType(out, 'email_question')), timesAsked(ofType(out, 'email_question')) === 1);
  }),

  /* ------------------------------------------------------------------ 26 */
  C('S-PERSON-26', 'Second hello tap after the follow ask', {}, async (t) => {
    const f = await commentAuto(t, { hello: hello(), follow: true, messages: [DONE] }, 'hello + follow; she does not follow; a late second tap on the old hello button after the follow ask');
    const u = t.newUser();
    const c = await comment(t, u, f);
    await firstDm(t, u, c.after, 'The hello came');
    const helloMsg = lastButtonMsg(t, u);
    await tap(t, u, {}, 'She taps the hello');
    await nthDm(t, u, c.after, 2, 'The follow ask came');
    const run0 = await lastRun(t, f.a, u, (r) => r.waiting_for === 'follow', { timeout: 20_000, label: 'Her run waits follow' });
    const late = await tap(t, u, { message_id: helloMsg.id }, 'A late second tap on the hello button');
    const ev = await eventRow(t, `postback:${late.message_id}`, 'The late hello tap event');
    await t.sleep(6000);
    const b10 = t.calls({ user: u, code: 'B10', after: late.after });
    const newSends = sendsTo(t, u, late.after);
    const evs = await runEvents(t, run0.public_id);
    const followTaps = evs.filter((e) => e.event_type === 'follow_tapped');
    const run1 = await lastRun(t, f.a, u, null, { label: 'Her run after the late hello tap' });
    t.expect('The late hello tap is ignored (ignored_reason set on its event)', `${ev?.status} · ignored ${ev?.ignored_reason}`, !!ev && ev.ignored_reason != null);
    t.expect('…it is not counted as "I\'m following": no follow_tapped event, no new B10, no new ask', `follow_tapped ${followTaps.length} · B10 ${callsText(b10.map((x) => ({ ...x, request: '' })))} · new B11 ${newSends.length} · ${runText(run1)}`, followTaps.length === 0 && b10.length === 0 && newSends.length === 0);
    const ft = await tap(t, u, { title: "I'm following" }, 'Then she taps "I\'m following"');
    const b10b = await t.waitFor(() => t.calls({ user: u, code: 'B10', after: ft.after })[0] || null, { timeout: 60_000 });
    const evs2 = await runEvents(t, run0.public_id, (r) => r.filter((e) => e.event_type === 'follow_tapped').length > followTaps.length, { label: 'Run events after the follow tap' });
    t.expect('The follow-button tap counts: a follow_tapped event and a B10', `follow_tapped ${evs2.filter((e) => e.event_type === 'follow_tapped').length} · B10 ${b10b ? `#${b10b.id}` : 'none'}`, evs2.filter((e) => e.event_type === 'follow_tapped').length > followTaps.length && !!b10b);
  }),
];
