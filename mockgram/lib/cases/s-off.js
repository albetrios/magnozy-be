// Flow list, group OFF: when an automation or the account is off (SINGLE-TEST-CASES.md "### OFF", S-OFF-01 … 32).
// Every case makes its OWN automations (unique keyword, deleted at the end) instead of changing the base "guide" /
// "price" automations (the brief: never change them). Account pause and the account automation switch are put back
// in t.onEnd (resume, switch on); they only touch this lane's own account, which no other case uses meanwhile.
// Cases that break the connection (190) use lane 'own-account' and connect again at the end (then the send lanes are
// checked: the known "lanes stay stopped after a reconnect" problem is reported, never hidden).
import { statSync } from 'node:fs';
import { MIN, stepsOf, useSettings, notPossibleIfPassed, pollSql, makeAutomation, onEnd } from './_flow.js';
import { reconnectAndProve, waitUser } from './_helpers.js';

const H = await import(`./_offrunfile.js?v=${statSync(new URL('./_offrunfile.js', import.meta.url)).mtimeMs}`);
const {
  SEC, APP, chaOf, sendsOf, sendText, sendsTo, fmt, sleepUntil, goLiveR, pauseR, deleteR, restoreR, patchR, getAuto,
  pauseAccount, resumeAccount, setSwitch, accountState, lanesOf, autoRow, autoRowQuiet, outOf, outQuiet, OUT_COLS,
  runsOfAuto, RUN_COLS, eventsOf, eventsOfKeys, EV_COLS, evOf, eventsDone, commentLogsOf, contactRow, patchContact, commentAs, waitDm,
  expectHello, commentAuto, dmAuto, heldComments, logMark, logLines, waitLogLines, logText, waitRun, helloWaiting,
  dmHelloWaiting, tapHello, waitOut, expectLanesFreeAfterReconnect, nextSlot, uniqWord, isFinal,
} = H;

const base = { list: 'single', group: 'OFF' };
const HOUR = 60 * MIN;
const newPost = (t) => t.post({ keyword: '' });
const ids = (users) => new Set(users.map((u) => String(u.id)));
const mineOf = (rows, users) => (rows || []).filter((r) => ids(users).has(r.user_id));

/** Checks: no run of these automations for these people, and no B11/B12 to them after `since`. */
async function expectNoRunNoSend(t, autoIds, users, since, label = '') {
  const runs = mineOf(await runsOfAuto(t, autoIds, { label: `${label}Runs of the automation(s) for these people` }), users);
  t.expect(`${label}No automation run for ${users.map((u) => `@${u.username}`).join(', ')}`, fmt(runs, RUN_COLS), runs.length === 0);
  const s = sendsTo(t, users, since);
  t.expect(`${label}No B11 (DM) or B12 (public reply) to them`, sendText(s), s.length === 0);
}

const REPLY_NOTE = 'meepzo-be makes the public reply (reply lane) only after her first DM is sent (automation-run.service.ts:3589-3600, makePublicReplyAndHide), so while the account is paused only the slow-lane DMs wait; the reply rows come after the DMs go.';
/** A: hello sent, run waiting. Then the account paused and B, C comment (their DMs, and public replies if on, wait). */
async function heldSetup(t, { publicReply = true, label = 'held', extra = {} } = {}) {
  const post = newPost(t);
  const auto = await commentAuto(t, { label, publicReply, ...extra });
  useSettings(t, auto);
  const [A, B, C] = [t.newUser({ tag: 'a' }), t.newUser({ tag: 'b' }), t.newUser({ tag: 'c' })];
  t.step('A comments the keyword and gets the hello (her run waits for the button)');
  await helloWaiting(t, auto, A, post, { publicReply });
  t.step('Pause the account; B and C comment, so their messages wait');
  await pauseAccount(t);
  const held = await heldComments(t, auto, [B, C], { perUser: 1, post });
  if (publicReply) t.log(REPLY_NOTE);
  return { post, auto, A, B, C, held };
}

/** S-OFF-04 / S-OFF-29: 7 people comment while the account is paused; the first 5 sends are refused (bad_text). */
async function badTextStop(t, label) {
  const post = newPost(t);
  const auto = await commentAuto(t, { label });
  useSettings(t, auto, 'no public reply, so only the private replies (B11) count in the bad_text streak');
  t.step('Pause the account; 7 people comment the keyword, so 7 private replies wait in the slow lane');
  await pauseAccount(t);
  const users = Array.from({ length: 7 }, (_, i) => t.newUser({ tag: `p${i + 1}` }));
  await heldComments(t, auto, users, { post });
  t.step('Fake: the next 5 B11 calls answer 400 code 100 (bad_param, read as bad_text); resume the account');
  t.setSwitch('bad_param', { times: 5, target: 'B11' });
  const since = t.lastCallId();
  await resumeAccount(t);
  const end = Date.now() + 8 * MIN;
  while (Date.now() < end) {
    const r = await autoRowQuiet(t, auto.id);
    if (r?.stopped_reason) break;
    await t.sleep(3 * SEC);
  }
  const row = await autoRow(t, auto.id, 'The automation after 5 refused texts');
  t.must('After 5 refused texts in a row: stopped_reason bad_text, stopped_at set', fmt(row ? [row] : [], ['status', 'stopped_reason', 'stopped_at']), row?.stopped_reason === 'bad_text' && !!row?.stopped_at);
  const att = await t.sql('Send attempts of the automation (app.instagram_send_attempts)', `SELECT s.lane, s.result_group, s.error_code, s.started_at FROM app.instagram_send_attempts s JOIN app.automations a ON a.id = s.automation_id AND a.organization_id = s.organization_id WHERE a.public_id = $1 ORDER BY s.started_at, s.id`, [auto.id]);
  t.expect('Its 5 finished attempts are all bad_text', fmt(att, ['lane', 'result_group', 'error_code']), (att || []).length >= 5 && att.slice(-5).every((x) => x.result_group === 'bad_text'));
  return { post, auto, users, since };
}

export default [
  /* ---------------- S-OFF-01 … 03: draft, paused, deleted ---------------- */
  {
    ...base,
    id: 'S-OFF-01',
    title: 'Draft automation, event arrives',
    lane: 'any',
    timeoutMs: 4 * MIN,
    async run(t) {
      const post = newPost(t);
      const c = await commentAuto(t, { label: 'draft comment', live: false });
      const d = await dmAuto(t, { label: 'draft DM', live: false });
      useSettings(t, [c, d], 'both saved, never put live (draft)');
      t.step('GET both automations: status draft');
      for (const a of [c, d]) {
        const g = await getAuto(t, a.id);
        t.must(`GET /automations/${a.id}: status draft`, g?.status ?? 'not found', g?.status === 'draft');
      }
      const [A, B] = [t.newUser({ tag: 'a' }), t.newUser({ tag: 'b' })];
      const since = t.lastCallId();
      t.step('A comments the comment keyword, B DMs the DM keyword');
      const ra = await commentAs(t, A, c.keywords[0], post);
      t.must('A comment: meepzo-be answered 200', ra.status, ra.status === 200);
      const rb = await t.act('dm', { user: B, text: d.keywords[0] });
      t.must('B DM: meepzo-be answered 200', rb.status, rb.status === 200);
      const ev = await eventsDone(t, [[A, 'comment'], [B, 'message']]);
      await t.sleep(10 * SEC);
      for (const [u, k] of [[A, 'comment'], [B, 'message']]) t.expect(`@${u.username}: her ${k} event is processed`, fmt([evOf(ev, u, k)].filter(Boolean), EV_COLS), evOf(ev, u, k)?.status === 'processed');
      await expectNoRunNoSend(t, [c.id, d.id], [A, B], since);
    },
  },
  {
    ...base,
    id: 'S-OFF-02',
    title: 'Paused automation, event arrives',
    lane: 'any',
    timeoutMs: 5 * MIN,
    async run(t) {
      const post = newPost(t);
      const c = await commentAuto(t, { label: 'paused comment' });
      const d = await dmAuto(t, { label: 'paused DM' });
      useSettings(t, [c, d], 'live, then paused with mode keep');
      t.step('Pause both with mode keep (after the 10-second lock)');
      await t.sleep(11 * SEC);
      for (const a of [c, d]) {
        const r = await pauseR(t, a.id, 'keep');
        t.must(`POST /automations/${a.id}/pause {"mode":"keep"} answers 200`, `${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`, r.status === 200);
        const row = await autoRow(t, a.id);
        t.must(`${a.name}: app.automations.status = paused`, row?.status, row?.status === 'paused');
      }
      const [A, B] = [t.newUser({ tag: 'a' }), t.newUser({ tag: 'b' })];
      const since = t.lastCallId();
      t.step('A comments the comment keyword, B DMs the DM keyword');
      const ra = await commentAs(t, A, c.keywords[0], post);
      t.must('A comment: meepzo-be answered 200', ra.status, ra.status === 200);
      const rb = await t.act('dm', { user: B, text: d.keywords[0] });
      t.must('B DM: meepzo-be answered 200', rb.status, rb.status === 200);
      const ev = await eventsDone(t, [[A, 'comment'], [B, 'message']]);
      await t.sleep(10 * SEC);
      for (const [u, k] of [[A, 'comment'], [B, 'message']]) t.expect(`@${u.username}: her ${k} event is processed`, fmt([evOf(ev, u, k)].filter(Boolean), EV_COLS), evOf(ev, u, k)?.status === 'processed');
      const logs = (await commentLogsOf(t, [A])) || [];
      t.expect('No app.automation_comment_logs row with the paused automation', fmt(logs, ['automation', 'overall_status', 'ignored_reason']), !logs.some((l) => l.automation === c.id || l.automation === d.id));
      await expectNoRunNoSend(t, [c.id, d.id], [A, B], since);
    },
  },
  {
    ...base,
    id: 'S-OFF-03',
    title: 'Deleted automation, event arrives',
    lane: 'any',
    timeoutMs: 5 * MIN,
    async run(t) {
      const post = newPost(t);
      const c = await commentAuto(t, { label: 'deleted comment' });
      const d = await dmAuto(t, { label: 'deleted DM' });
      useSettings(t, [c, d], 'live, then deleted');
      t.step('Delete both (DELETE /automations/:id)');
      const cha = await chaOf(t);
      for (const a of [c, d]) {
        const r = await deleteR(t, a.id);
        t.must(`DELETE /automations/${a.id} answers 2xx`, `${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`, r.status >= 200 && r.status < 300);
        const row = await autoRow(t, a.id);
        t.must(`${a.name}: deleted_at is set`, fmt(row ? [row] : [], ['status', 'deleted_at', 'delete_reason']), !!row?.deleted_at);
        const list = await t.meepzo.lib.listAutomations(t.env, await t.meepzo.token(), { channelAccountId: cha, q: a.name });
        t.expect(`GET /automations no longer lists "${a.name}"`, list.map((x) => `${x.id} ${x.status}`).join(', ') || 'not listed', !list.some((x) => x.id === a.id));
      }
      const [A, B] = [t.newUser({ tag: 'a' }), t.newUser({ tag: 'b' })];
      const since = t.lastCallId();
      t.step('A comments the deleted comment keyword, B DMs the deleted DM keyword');
      const ra = await commentAs(t, A, c.keywords[0], post);
      t.must('A comment: meepzo-be answered 200', ra.status, ra.status === 200);
      const rb = await t.act('dm', { user: B, text: d.keywords[0] });
      t.must('B DM: meepzo-be answered 200', rb.status, rb.status === 200);
      const ev = await eventsDone(t, [[A, 'comment'], [B, 'message']]);
      await t.sleep(10 * SEC);
      for (const [u, k] of [[A, 'comment'], [B, 'message']]) t.expect(`@${u.username}: her ${k} event is processed`, fmt([evOf(ev, u, k)].filter(Boolean), EV_COLS), evOf(ev, u, k)?.status === 'processed');
      await expectNoRunNoSend(t, [c.id, d.id], [A, B], since);
    },
  },

  /* ---------------- S-OFF-04: stopped for refused text ---------------- */
  {
    ...base,
    id: 'S-OFF-04',
    title: 'Automation stopped for refused text, event arrives',
    lane: 'any',
    relatedTo: ['S-OFF-19', 'S-OFF-29'],
    timeoutMs: 16 * MIN,
    async run(t) {
      const { post, auto, users, since } = await badTextStop(t, 'bad text stop');
      const waiting = (await outOf(t, auto.id, { label: 'Waiting messages of the stopped automation' })).filter((r) => r.status === 'waiting');
      t.expect('Its 2 last private replies are still waiting (slow lane)', fmt(waiting, OUT_COLS), waiting.length === 2 && waiting.every((r) => r.lane === 'slow'));
      t.log('The automation has no public reply and no fast-lane message, so there are no reply or fast rows to look at.');
      t.step('A new person comments the keyword');
      const N = t.newUser({ tag: 'new' });
      const rn = await commentAs(t, N, auto.keywords[0], post);
      t.must('New comment: meepzo-be answered 200', rn.status, rn.status === 200);
      t.step('Wait 2 minutes (more than one repair minute and one lane turn)');
      await t.sleep(2 * MIN);
      const ev = await eventsDone(t, [[N, 'comment']]);
      t.expect('Her comment event is processed', fmt([evOf(ev, N, 'comment')].filter(Boolean), EV_COLS), evOf(ev, N, 'comment')?.status === 'processed');
      const runsN = mineOf(await runsOfAuto(t, auto.id, { label: 'Runs of the stopped automation' }), [N]);
      t.expect('No new run for the new person', fmt(runsN, RUN_COLS), runsN.length === 0);
      const after = (await outOf(t, auto.id, { label: 'The messages 2 minutes later' })).filter((r) => waiting.some((w) => w.public_id === r.public_id));
      t.expect('The 2 waiting rows are still waiting', fmt(after, OUT_COLS), after.length === 2 && after.every((r) => r.status === 'waiting'));
      const ok = sendsOf(t.calls({ after: since })).filter((c) => c.status === 200);
      t.expect('No B11/B12 went out after the resume (the 5 tries were refused, the rest held)', sendText(ok), ok.length === 0);
      t.log(`People: ${users.map((u) => `@${u.username}`).join(', ')}.`);
    },
  },

  /* ---------------- S-OFF-05: active window ---------------- */
  {
    ...base,
    id: 'S-OFF-05',
    title: 'Outside the active window, event arrives',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      // meepzo-be needs a window of 1 hour or more (AUTOMATION_WINDOW_MIN_MILLISECONDS) when both ends are set, so the
      // list's "now + 3 min … now + 8 min" is refused (window_too_short). Same test with a 1-hour window that ends in
      // 2.5 minutes: A is dated before its start, B inside, C exactly at its end, D inside but arrives after the end.
      const end = Math.ceil((Date.now() + 150 * SEC) / 1000) * 1000;
      const start = end - HOUR - SEC;
      const d = await dmAuto(t, { label: 'window', activeStartsAt: start, activeEndsAt: end, hello: false, message: 'TI window DM' });
      useSettings(t, d, `active ${new Date(start).toISOString()} → ${new Date(end).toISOString()} (1 h 1 s: meepzo-be refuses a shorter window)`);
      const [A, B, C, D] = ['a', 'b', 'c', 'd'].map((x) => t.newUser({ tag: x }));
      const since = t.lastCallId();
      const kw = d.keywords[0];
      t.step('A: a DM dated 30 s before the start (an old webhook)');
      const ra = await t.fakeApi('POST', '/test/old-webhook', { type: 'dm', user_id: A.id, text: kw, minutes: (Date.now() - (start - 30 * SEC)) / MIN });
      t.must('A (dated before the start): meepzo-be answered 200', ra.status, ra.status === 200);
      t.step('B: a DM now (inside the window)');
      const rb = await t.act('dm', { user: B, text: kw });
      t.must('B: meepzo-be answered 200', rb.status, rb.status === 200);
      t.step('Wait until the window ends (B\'s DM is checked at the end, with the others)');
      await sleepUntil(t, end + 5 * SEC);
      t.step('C: a DM dated exactly at active_ends_at; D: a DM dated 60 s before the end (both arrive after the end)');
      const rc = await t.fakeApi('POST', '/test/old-webhook', { type: 'dm', user_id: C.id, text: kw, minutes: (Date.now() - end) / MIN });
      t.must('C (dated at the end): meepzo-be answered 200', rc.status, rc.status === 200);
      const rd = await t.fakeApi('POST', '/test/old-webhook', { type: 'dm', user_id: D.id, text: kw, minutes: (Date.now() - (end - 60 * SEC)) / MIN });
      t.must('D (dated 60 s before the end): meepzo-be answered 200', rd.status, rd.status === 200);
      await waitDm(t, B, since, 3 * MIN);
      await waitDm(t, D, since, 3 * MIN);
      await eventsDone(t, [[A, 'message'], [B, 'message'], [C, 'message'], [D, 'message']]);
      await t.sleep(8 * SEC);
      const ev = await eventsOf(t, [A, B, C, D], { label: 'Event rows of A, B, C, D (occurred_at = the DM time)' });
      const runs = mineOf(await runsOfAuto(t, d.id, { label: 'Runs of the window automation' }), [A, B, C, D]);
      const who = (u) => runs.some((r) => r.user_id === String(u.id));
      t.expect('A (before the start): no run', `${who(A) ? 'run' : 'no run'} · event ${fmt([evOf(ev, A, 'message')].filter(Boolean), [...EV_COLS, 'occurred_at'])}`, !who(A));
      t.expect('B (inside): a run', who(B) ? 'run' : 'no run', who(B));
      t.expect('C (exactly at the end): no run (the window is start ≤ time < end)', `${who(C) ? 'run' : 'no run'} · event ${fmt([evOf(ev, C, 'message')].filter(Boolean), [...EV_COLS, 'occurred_at'])}`, !who(C));
      t.expect('D (dated inside, arrived after the end): a run (the event time counts)', `${who(D) ? 'run' : 'no run'} · event ${fmt([evOf(ev, D, 'message')].filter(Boolean), [...EV_COLS, 'occurred_at'])}`, who(D));
      const s = (u) => sendsTo(t, [u], since).filter((c) => c.code === 'B11' && c.status === 200).length;
      t.expect('B11 only for B and D', `A ${s(A)} · B ${s(B)} · C ${s(C)} · D ${s(D)}`, s(A) === 0 && s(B) > 0 && s(C) === 0 && s(D) > 0);
    },
  },

  /* ---------------- S-OFF-06 … 09: account automation switch off ---------------- */
  {
    ...base,
    id: 'S-OFF-06',
    title: 'Account switch off, comment or DM arrives',
    lane: 'any',
    relatedTo: ['S-OFF-30'],
    timeoutMs: 5 * MIN,
    async run(t) {
      const post = newPost(t);
      const c = await commentAuto(t, { label: 'switch off comment' });
      const d = await dmAuto(t, { label: 'switch off DM' });
      useSettings(t, [c, d], 'account automation switch off');
      t.step('Account automation switch off');
      await setSwitch(t, false);
      const acc = await accountState(t);
      t.must('app.channel_accounts.is_automation_enabled = false', fmt(acc ? [acc] : [], ['is_automation_enabled']), acc?.is_automation_enabled === false);
      const [A, B] = [t.newUser({ tag: 'a' }), t.newUser({ tag: 'b' })];
      const since = t.lastCallId();
      t.step('A comments, B DMs');
      const ra = await commentAs(t, A, c.keywords[0], post);
      t.must('A comment: meepzo-be answered 200', ra.status, ra.status === 200);
      const rb = await t.act('dm', { user: B, text: d.keywords[0] });
      t.must('B DM: meepzo-be answered 200', rb.status, rb.status === 200);
      const ev = await eventsDone(t, [[A, 'comment'], [B, 'message']]);
      await t.sleep(10 * SEC);
      for (const [u, k] of [[A, 'comment'], [B, 'message']]) {
        const e = evOf(ev, u, k);
        t.expect(`@${u.username}: her ${k} event is skipped · automation_disabled`, fmt([e].filter(Boolean), EV_COLS), e?.status === 'skipped' && e?.skip_reason === 'automation_disabled');
      }
      await expectNoRunNoSend(t, [c.id, d.id], [A, B], since);
      t.step('B sends the DM STOP');
      const rs = await t.act('dm', { user: B, text: 'STOP' });
      t.must('STOP: meepzo-be answered 200', rs.status, rs.status === 200);
      const sql = `SELECT c.opted_out_at FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND c.deleted_at IS NULL`;
      await pollSql(t, sql, [String(t.accountUserId), String(B.id)], (r) => r[0]?.opted_out_at, { timeout: 30 * SEC });
      const con = await contactRow(t, B, { label: 'B contact after STOP' });
      t.expect('B: app.contacts.opted_out_at is set (the stop word is read before the skip)', fmt(con ? [con] : [], ['opted_out_at']), !!con?.opted_out_at);
    },
  },
  {
    ...base,
    id: 'S-OFF-07',
    title: 'Account switch off, event still saved for the inbox',
    lane: 'any',
    restartMode: 'api-alone',
    relatedTo: ['S-OFF-06'],
    timeoutMs: 20 * MIN,
    async run(t) {
      // Mode api-alone: the test copy runs its API only, so no worker takes events in.
      t.settings({ start: 'no automation needed', ticks: [], note: 'account automation switch off; test copy API only' });
      const post = newPost(t);
      t.step('Account automation switch off');
      await setSwitch(t, false);
      const U = t.newUser({ tag: 'u' });
      t.step('She sends a DM, a comment and an @mention');
      const r1 = await t.act('dm', { user: U, text: 'ti inbox hello' });
      const r2 = await commentAs(t, U, 'ti inbox comment', post);
      const r3 = await t.act('mention', { user: U });
      t.must('The DM, comment and mention: meepzo-be answered 200', `${r1.status}, ${r2.status}, ${r3.status}`, [r1, r2, r3].every((r) => r.status === 200));
      await t.sleep(5 * SEC);
      const ev = await eventsOf(t, [U], { label: 'Her event rows (no worker yet)', until: (rows) => ['message', 'comment'].every((k) => rows.some((r) => r.event_kind === k)), timeout: 20 * SEC });
      // A caption @mention carries no person (change field mentions {media_id}): meepzo-be saves it with
      // contact_instagram_user_id NULL (as S-EVENT-04 checks), so its row is found by its event key, not by her id.
      const mentionKey = `mention:${r3.media_id}`;
      const evM = await eventsOfKeys(t, [mentionKey], { label: `Her mention row (event_key ${mentionKey})`, until: (rows) => rows.length > 0, timeout: 20 * SEC });
      for (const k of ['message', 'comment', 'mention']) {
        const e = k === 'mention' ? evM[0] : evOf(ev, U, k);
        t.expect(`Her ${k} row is saved "received" (in INSTAGRAM_SWITCH_OFF_TAKEN_IN_EVENT_KINDS, not born skipped)`, fmt([e].filter(Boolean), EV_COLS), e?.status === 'received');
      }
      // Steps 3–5: the restart block starts the worker while the case waits (as the S-INTAKE api-alone cases do).
      t.step('Step 3: waiting up to 15 min for the worker to start (the restart block starts it)');
      const finished = (r) => r && !['received', 'queued'].includes(r.status);
      const ev2 = await eventsOf(t, [U], { label: 'Her event rows after the worker started', until: (rows) => ['message', 'comment'].every((k) => finished(evOf(rows, U, k))), timeout: 15 * MIN });
      if (!['message', 'comment'].every((k) => finished(evOf(ev2, U, k)))) t.notPossible('steps 3–5: the worker did not start within 15 min');
      t.step('Step 3: the worker took her rows in; wait 10 s');
      await t.sleep(10 * SEC);
      const ev3 = await eventsOf(t, [U], { label: 'Her event rows 10 s after the worker started' });
      const evM3 = await eventsOfKeys(t, [mentionKey], { label: `Her mention row 10 s after the worker started (event_key ${mentionKey})` });
      for (const k of ['message', 'comment']) {
        const e = evOf(ev3, U, k);
        t.expect(`Step 4: her ${k} row is skipped · automation_disabled`, fmt([e].filter(Boolean), EV_COLS), e?.status === 'skipped' && e?.skip_reason === 'automation_disabled');
      }
      t.expect('Step 4: her mention row is marked processed', fmt([evM3[0]].filter(Boolean), EV_COLS), evM3[0]?.status === 'processed');
      t.step('Step 5: contact, inbox rows and no run');
      const since = new Date(t.startedAt - MIN).toISOString();
      const con = (await t.sql('Step 5: her contact (app.contacts)', 'SELECT c.public_id, c.instagram_user_id FROM app.contacts c WHERE c.instagram_user_id = $1', [String(U.id)])) || [];
      t.expect('Step 5: her app.contacts row exists', fmt(con, ['public_id', 'instagram_user_id']), con.length >= 1);
      const conv = (await t.sql('Step 5: her DM (app.instagram_conversation_messages)', 'SELECT m.sender_type, m.kind, m.text FROM app.instagram_conversation_messages m JOIN app.contacts c ON c.id = m.contact_id AND c.organization_id = m.organization_id WHERE c.instagram_user_id = $1 AND m.created_at >= $2::timestamptz ORDER BY m.id', [String(U.id), since])) || [];
      t.expect('Step 5: her DM is in app.instagram_conversation_messages', fmt(conv, ['sender_type', 'kind', 'text']), conv.some((m) => String(m.text || '').includes('ti inbox hello')));
      const ic = (await t.sql('Step 5: her comment (app.instagram_comments)', 'SELECT ic.instagram_comment_id, ic.text FROM app.instagram_comments ic WHERE ic.instagram_comment_id = $1', [String(r2.comment_id)])) || [];
      t.expect('Step 5: her comment is in app.instagram_comments', fmt(ic, ['instagram_comment_id', 'text']), ic.length >= 1);
      const men = (await t.sql('Step 5: her mention (app.instagram_mentions)', 'SELECT m.instagram_media_id, m.source FROM app.instagram_mentions m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id WHERE ca.provider_account_id = $1 AND m.instagram_media_id = $2', [String(t.accountUserId), String(r3.media_id)])) || [];
      t.expect('Step 5: the mention is in app.instagram_mentions', fmt(men, ['instagram_media_id', 'source']), men.length >= 1);
      const runs = (await t.sql('Step 5: her runs (app.automation_runs)', 'SELECT count(*)::int AS n FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id AND c.organization_id = r.organization_id WHERE c.instagram_user_id = $1 AND r.created_at >= $2::timestamptz', [String(U.id), since])) || [];
      t.expect('Step 5: no app.automation_runs row for her', `${runs[0]?.n ?? '?'} runs`, Number(runs[0]?.n) === 0);
    },
  },
  {
    ...base,
    id: 'S-OFF-08',
    title: 'Account switch off, tag is added',
    lane: 'any',
    timeoutMs: 5 * MIN,
    async run(t) {
      const tag = `ti-${uniqWord(t, 'vip')}`.slice(0, 40);
      const auto = await H.mk(t, { trigger: 'tag_added', tag, label: 'tag added', message: 'TI tag DM' });
      useSettings(t, auto, `trigger tag ${tag}; account automation switch off`);
      const U = t.newUser({ tag: 'u' });
      t.step('She sends a DM (her contact exists, her chat window is open)');
      const r = await t.act('dm', { user: U, text: 'ti hello there' });
      t.must('Her DM: meepzo-be answered 200', r.status, r.status === 200);
      const con = await contactRow(t, U);
      t.must('Her contact exists', fmt(con ? [con] : [], ['public_id', 'username']), !!con);
      t.step('Account automation switch off');
      await setSwitch(t, false);
      const acc = await accountState(t, 'The account before the tag');
      t.must('The account automation switch is off (is_automation_enabled false)', fmt(acc ? [acc] : [], ['is_automation_enabled']), acc?.is_automation_enabled === false);
      const since = t.lastCallId();
      t.step(`A team member adds the tag "${tag}"`);
      const p = await patchContact(t, con.public_id, { add_tags: [tag] });
      t.must('PATCH /contacts/:id {"add_tags":[tag]} answers 200', `${p.status} ${t.meepzo.lib.brief(p).slice(0, 160)}`, p.status === 200);
      const tsql = `SELECT e.tag, e.kind, e.source, e.done_at FROM app.contact_tag_events e JOIN app.contacts c ON c.id = e.contact_id AND c.organization_id = e.organization_id WHERE c.public_id = $1 AND e.tag = $2 ORDER BY e.id`;
      await pollSql(t, tsql, [con.public_id, tag], (rows) => rows.some((x) => x.done_at), { timeout: 60 * SEC });
      const te = await t.sql('Her tag event (app.contact_tag_events)', tsql, [con.public_id, tag]);
      t.must('app.contact_tag_events has the tag row and the tag intake job set done_at', fmt(te, ['tag', 'kind', 'source', 'done_at']), (te || []).some((x) => x.done_at));
      await t.sleep(15 * SEC);
      const runs = mineOf(await runsOfAuto(t, auto.id, { label: 'Runs of the tag automation' }), [U]);
      t.expect('No run for her (switch off, as for comments and DMs)', fmt(runs, RUN_COLS), runs.length === 0);
      const s = sendsTo(t, [U], since);
      t.expect('No B11 to her', sendText(s), s.length === 0);
    },
  },
  {
    ...base,
    id: 'S-OFF-09',
    title: 'Account switch off, no missed-comment look',
    lane: 'any',
    timeoutMs: 20 * MIN,
    // The post's watch starts at the comment (+30 min), then the next 30-minute round (:00 / :30 UTC) looks.
    timeoutFor: () => nextSlot(30, Date.now() + 31 * MIN) - Date.now() + 8 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'missed look' });
      useSettings(t, auto, 'a comment starts the post watch; then the account automation switch off');
      const U = t.newUser({ tag: 'u' });
      t.step('She comments the keyword (a run starts, so the post is watched)');
      await helloWaiting(t, auto, U, post);
      const msql = `SELECT m.instagram_media_id, m.comments_next_check_at, m.comments_checked_at FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id WHERE ca.provider_account_id = $1 AND m.instagram_media_id = $2`;
      await pollSql(t, msql, [String(t.accountUserId), String(post.id)], (r) => r[0]?.comments_next_check_at, { timeout: 30 * SEC });
      const media = (await t.sql('The post (app.instagram_media)', msql, [String(t.accountUserId), String(post.id)]))?.[0];
      t.must('The post is watched (comments_next_check_at set)', fmt(media ? [media] : [], ['comments_next_check_at']), !!media?.comments_next_check_at);
      t.step('Account automation switch off');
      await setSwitch(t, false);
      const due = new Date(media.comments_next_check_at).getTime();
      const round = nextSlot(30, due - 1);
      const mark = logMark();
      const since = t.lastCallId();
      const cha = await chaOf(t);
      t.step(`Wait for the missed-comment round at ${new Date(round).toISOString()} (after comments_next_check_at)`);
      await sleepUntil(t, round + 15 * SEC);
      const lines = await waitLogLines(t, mark, 'app.instagram_webhook.missed_comment_look_skipped', [cha], 4 * MIN);
      t.expect('Worker log app.instagram_webhook.missed_comment_look_skipped with reason automation_disabled', logText(lines), lines.some((l) => l.reason === 'automation_disabled'));
      const reads = t.calls({ after: since }).filter((c) => ['B18', 'B19'].includes(c.code));
      t.expect('No B18 (list comments) or B19 (read one comment) for this account in that round', reads.map((c) => `#${c.id} ${c.code}`).join(', ') || 'none', reads.length === 0);
      t.log('Second case (account not connected, switch on) not run here: it needs the account disconnected for up to an hour.');
    },
  },

  /* ---------------- S-OFF-10, 11: one person off; account paused ---------------- */
  {
    ...base,
    id: 'S-OFF-10',
    title: 'Automations off for one person, she comments or DMs',
    lane: 'any',
    relatedTo: ['S-OFF-25'],
    timeoutMs: 4 * MIN,
    async run(t) {
      const post = newPost(t);
      const c = await commentAuto(t, { label: 'person off comment' });
      const d = await dmAuto(t, { label: 'person off DM' });
      useSettings(t, [c, d], 'automations paused for her');
      const U = t.newUser({ tag: 'u' });
      t.step('She sends one DM (her contact exists)');
      const r0 = await t.act('dm', { user: U, text: 'ti hello there' });
      t.must('Her DM: meepzo-be answered 200', r0.status, r0.status === 200);
      const con = await contactRow(t, U);
      t.must('Her contact exists', fmt(con ? [con] : [], ['public_id', 'username']), !!con);
      t.step('The team pauses automations for her');
      onEnd(t, () => patchContact(t, con.public_id, { is_automations_paused: false }).catch(() => {}));
      const p = await patchContact(t, con.public_id, { is_automations_paused: true });
      t.must('PATCH /contacts/:id {"is_automations_paused":true} answers 200', `${p.status} ${t.meepzo.lib.brief(p).slice(0, 160)}`, p.status === 200);
      const con2 = await contactRow(t, U, { label: 'Her contact after the pause' });
      t.must('app.contacts.automations_off_at is set', fmt([con2], ['automations_off_at']), !!con2?.automations_off_at);
      const since = t.lastCallId();
      t.step('She comments the keyword');
      const ra = await commentAs(t, U, c.keywords[0], post);
      t.must('Her comment: meepzo-be answered 200', ra.status, ra.status === 200);
      await eventsDone(t, [[U, 'comment']]);
      await t.sleep(10 * SEC);
      const logs = ((await commentLogsOf(t, [U])) || []).filter((l) => l.automation === c.id);
      t.expect('One comment log row: overall_status ignored · ignored_reason contact_excluded', fmt(logs, ['automation', 'overall_status', 'ignored_reason']), logs.length === 1 && logs[0].overall_status === 'ignored' && logs[0].ignored_reason === 'contact_excluded');
      t.step('She DMs the DM keyword');
      const rb = await t.act('dm', { user: U, text: d.keywords[0] });
      t.must('Her DM: meepzo-be answered 200', rb.status, rb.status === 200);
      await t.sleep(10 * SEC);
      const ev = await eventsOf(t, [U], { label: 'Her event rows', since: Date.now() - 30 * SEC });
      const e = (ev || []).filter((x) => x.event_kind === 'message').pop();
      t.expect('Her DM event: processed · ignored_reason contact_excluded', fmt([e].filter(Boolean), EV_COLS), e?.status === 'processed' && e?.ignored_reason === 'contact_excluded');
      await expectNoRunNoSend(t, [c.id, d.id], [U], since);
      await patchContact(t, con.public_id, { is_automations_paused: false });
    },
  },
  {
    ...base,
    id: 'S-OFF-11',
    title: 'Account paused, event arrives',
    lane: 'own-account',
    relatedTo: ['S-OFF-24', 'S-OFF-31'],
    timeoutMs: 18 * MIN,
    async run(t) {
      const post = newPost(t);
      const c = await commentAuto(t, { label: 'account paused comment', publicReply: true });
      const d = await dmAuto(t, { label: 'account paused DM', hello: false, message: 'TI paused DM' });
      useSettings(t, [c, d], 'case 1: account paused; case 2: account in error (190 on a send), then connected again');
      t.step('Case 1: pause the account');
      await pauseAccount(t);
      const [A, B] = [t.newUser({ tag: 'a' }), t.newUser({ tag: 'b' })];
      const since = t.lastCallId();
      const ra = await commentAs(t, A, c.keywords[0], post);
      const rb = await t.act('dm', { user: B, text: d.keywords[0] });
      t.must('A comment and B DM: meepzo-be answered 200', `${ra.status}, ${rb.status}`, ra.status === 200 && rb.status === 200);
      const ev = await eventsDone(t, [[A, 'comment'], [B, 'message']]);
      await t.sleep(10 * SEC);
      for (const [u, k] of [[A, 'comment'], [B, 'message']]) t.expect(`@${u.username}: her ${k} event is processed (not skipped)`, fmt([evOf(ev, u, k)].filter(Boolean), EV_COLS), evOf(ev, u, k)?.status === 'processed');
      const runs = mineOf(await runsOfAuto(t, [c.id, d.id], { label: 'Runs (account paused)' }), [A, B]);
      t.expect('A run for each', fmt(runs, RUN_COLS), [A, B].every((u) => runs.some((r) => r.user_id === String(u.id))));
      const out = mineOf(await outOf(t, [c.id, d.id], { label: 'Their first messages (account paused)' }), [A, B]);
      t.expect('Their first messages wait (status waiting)', fmt(out, OUT_COLS), [A, B].every((u) => out.some((r) => r.user_id === String(u.id) && r.status === 'waiting')));
      t.step('Wait 2 minutes: nothing is sent');
      await t.sleep(2 * MIN);
      const held = sendsTo(t, [A, B], since);
      t.expect('No B11 or B12 while paused (the lanes are held)', sendText(held), held.length === 0);
      t.step('Resume the account: the waiting messages go');
      await resumeAccount(t);
      const gotA = await waitUser(t, A, since, (cs) => cs.some((x) => x.code === 'B11' && x.status === 200) && cs.some((x) => x.code === 'B12' && x.status === 200), 4 * MIN);
      const dmB = await waitDm(t, B, since, 90 * SEC);
      t.expect('After the resume: A gets her private reply (B11) and public reply (B12), B gets her DM (B11)', `A ${sendText(sendsOf(gotA))} · B ${dmB ? `#${dmB.id} B11 200` : 'none'}`, sendsOf(gotA).some((x) => x.code === 'B11' && x.status === 200) && sendsOf(gotA).some((x) => x.code === 'B12' && x.status === 200) && !!dmB);

      t.step('Case 2: the account in error (the fake answers 190 to one send)');
      const P = t.newUser({ tag: 'p' });
      t.setSwitch('token_expired', { times: 1, target: 'B11', user: P });
      const rp = await t.act('dm', { user: P, text: d.keywords[0] });
      t.must('P DM: meepzo-be answered 200', rp.status, rp.status === 200);
      await t.waitFor(() => t.calls({ user: P, after: since }).some((x) => x.code === 'B11' && x.status === 400) || null, { timeout: 90 * SEC });
      const asql = `SELECT ca.connection_status, (SELECT string_agg(l.lane || ':' || l.state || COALESCE(' stop=' || l.stop_reason, ''), ' ' ORDER BY l.lane) FROM app.instagram_send_lanes l WHERE l.channel_account_id = ca.id) AS lanes FROM app.channel_accounts ca WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked' ORDER BY ca.id DESC LIMIT 1`;
      await pollSql(t, asql, [String(t.accountUserId)], (r) => /login_expired/.test(r[0]?.lanes || '') || r[0]?.connection_status !== 'connected', { timeout: 60 * SEC });
      let reconnected = false;
      onEnd(t, async () => {
        if (!reconnected) await reconnectAndProve(t, 'Clean-up: connect the account again');
      });
      const acc = await t.sql('The account after the 190', asql, [String(t.accountUserId)]);
      t.must('The account is in error / its lanes hold for login_expired', fmt(acc, ['connection_status', 'lanes']), acc?.[0] && (acc[0].connection_status !== 'connected' || /login_expired/.test(acc[0].lanes || '')));
      const [A2, B2] = [t.newUser({ tag: 'a2' }), t.newUser({ tag: 'b2' })];
      const since2 = t.lastCallId();
      const ra2 = await commentAs(t, A2, c.keywords[0], post);
      const rb2 = await t.act('dm', { user: B2, text: d.keywords[0] });
      t.must('A2 comment and B2 DM: meepzo-be answered 200', `${ra2.status}, ${rb2.status}`, ra2.status === 200 && rb2.status === 200);
      const ev2 = await eventsDone(t, [[A2, 'comment'], [B2, 'message']]);
      for (const [u, k] of [[A2, 'comment'], [B2, 'message']]) t.expect(`Error case, @${u.username}: her ${k} event is processed (not skipped)`, fmt([evOf(ev2, u, k)].filter(Boolean), EV_COLS), evOf(ev2, u, k)?.status === 'processed');
      const out2 = mineOf(await outOf(t, [c.id, d.id], { label: 'Their first messages (account in error)' }), [A2, B2]);
      t.expect('Error case: a run each, first messages waiting', fmt(out2, OUT_COLS), [A2, B2].every((u) => out2.some((r) => r.user_id === String(u.id) && r.status === 'waiting')));
      await t.sleep(2 * MIN);
      const held2 = sendsTo(t, [A2, B2], since2);
      t.expect('Error case: no B11 or B12 for 2 minutes', sendText(held2), held2.length === 0);
      t.step('Connect the account again (normal routes) and check its send lanes');
      reconnected = true;
      await reconnectAndProve(t, 'Connect again');
      await expectLanesFreeAfterReconnect(t);
    },
  },
  {
    ...base,
    id: 'S-OFF-12',
    title: 'Plan ended, sending stops',
    blocked: 'Needs your yes: billing or database change (the demo team\'s plan must lapse to read_only; meepzo-be has no normal API for it, and the list says ask the user first)',
    relatedTo: ['S-OFF-32'],
  },

  /* ---------------- S-OFF-13 … 18: pause / delete with runs open ---------------- */
  {
    ...base,
    id: 'S-OFF-13',
    title: 'Paused (keep) while her run is open',
    lane: 'any',
    relatedTo: ['S-OFF-26'],
    timeoutMs: 10 * MIN,
    async run(t) {
      const { auto, A, B, C } = await heldSetup(t, { label: 'pause keep' });
      const before = await autoRow(t, auto.id, 'The automation before the pause');
      t.step('Pause the automation with mode keep');
      const r = await pauseR(t, auto.id, 'keep');
      t.must('POST /automations/:id/pause {"mode":"keep"} answers 200', `${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`, r.status === 200);
      const after = await autoRow(t, auto.id, 'The automation after the pause');
      t.expect('status paused; cancelled_before_at does not change', `${before?.cancelled_before_at ?? 'NULL'} → ${after?.cancelled_before_at ?? 'NULL'} · status ${after?.status}`, after?.status === 'paused' && String(before?.cancelled_before_at ?? '') === String(after?.cancelled_before_at ?? ''));
      t.step('Resume the account, so only the automation pause holds');
      const since = t.lastCallId();
      await resumeAccount(t);
      await t.sleep(2 * MIN);
      const rows = mineOf(await outOf(t, auto.id, { label: 'B and C messages 2 minutes after the resume' }), [B, C]);
      t.expect('B and C: their slow-lane DMs still waiting (no public reply row exists before the DM is sent)', fmt(rows, OUT_COLS), rows.length === 2 && rows.every((x) => x.status === 'waiting' && x.lane === 'slow'));
      const s = sendsTo(t, [B, C], since);
      t.expect('No new B11 or B12 for B and C', sendText(s), s.length === 0);
      const runA = await waitRun(t, auto.id, A, () => true, { timeout: 1000, label: 'A run' });
      t.expect('A run is still waiting, no cancel_reason', fmt(runA ? [runA] : [], RUN_COLS), runA?.status === 'waiting' && !runA?.cancel_reason);
    },
  },
  {
    ...base,
    id: 'S-OFF-14',
    title: 'Paused (keep) while the hello waits to send',
    lane: 'any',
    relatedTo: ['S-OFF-15'],
    timeoutMs: 10 * MIN,
    async run(t) {
      const d = await dmAuto(t, { label: 'fast wait', messages: [{ kind: 'text', text: 'TI later DM', wait_minutes: 3 }] });
      useSettings(t, d, 'hello with a button, then a list message with wait_minutes 3');
      const U = t.newUser({ tag: 'u' });
      t.step('She DMs the keyword, gets the hello and taps');
      await dmHelloWaiting(t, d, U);
      await tapHello(t, U);
      const row = await waitOut(t, d.id, U, (x) => x.lane === 'fast' && x.status === 'waiting' && x.message_type !== 'opening_message', 60 * SEC);
      const r0 = await outOf(t, d.id, { label: 'Her next DM row' });
      t.must('Her next DM waits in the fast lane with not_before in the future', fmt(mineOf(r0, [U]), [...OUT_COLS, 'not_before']), !!row && new Date(row.not_before).getTime() > Date.now());
      t.step('Pause the automation with mode keep');
      const p = await pauseR(t, d.id, 'keep');
      t.must('POST /automations/:id/pause {"mode":"keep"} answers 200', `${p.status} ${t.meepzo.lib.brief(p).slice(0, 160)}`, p.status === 200);
      const since = t.lastCallId();
      t.step('Wait until not_before + 1 minute');
      await sleepUntil(t, new Date(row.not_before).getTime() + MIN);
      const r1 = mineOf(await outOf(t, d.id, { label: 'Her row 1 minute after not_before' }), [U]).find((x) => x.public_id === row.public_id);
      const s = sendsTo(t, [U], since);
      t.expect('Held while paused: the row is still waiting and no B11 went to her', `row ${fmt(r1 ? [r1] : [], OUT_COLS)} · calls ${sendText(s)}`, r1?.status === 'waiting' && s.length === 0);
      t.step('Go live again and look for the B11');
      const since2 = t.lastCallId();
      const g = await goLiveR(t, d.id);
      t.must('POST /automations/:id/go-live answers 200', `${g.status} ${t.meepzo.lib.brief(g).slice(0, 160)}`, g.status === 200);
      const dm = await waitDm(t, U, since2, 3 * MIN);
      t.expect('After go-live her DM goes (B11 200)', dm ? `#${dm.id}` : 'none', !!dm);
    },
  },
  {
    ...base,
    id: 'S-OFF-15',
    title: 'Paused (keep), she taps or answers',
    lane: 'any',
    relatedTo: ['S-OFF-14'],
    timeoutMs: 8 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'paused tap', message: 'TI next DM' });
      useSettings(t, auto, 'hello with a button, then one list message; paused with keep before her tap');
      const U = t.newUser({ tag: 'u' });
      const { run } = await helloWaiting(t, auto, U, post);
      t.step('Pause the automation with mode keep');
      const p = await pauseR(t, auto.id, 'keep');
      t.must('POST /automations/:id/pause {"mode":"keep"} answers 200', `${p.status} ${t.meepzo.lib.brief(p).slice(0, 160)}`, p.status === 200);
      const since = t.lastCallId();
      t.step('She taps the hello');
      await tapHello(t, U);
      await t.sleep(MIN);
      const ev = await eventsDone(t, [[U, 'postback']]);
      t.expect('Her postback event is processed', fmt([evOf(ev, U, 'postback')].filter(Boolean), EV_COLS), evOf(ev, U, 'postback')?.status === 'processed');
      const run2 = await waitRun(t, auto.id, U, (x) => x.public_id === run.public_id, { timeout: 1000, label: 'Her run after the tap' });
      t.log(`Her run: before ${fmt([run], RUN_COLS)} (events ${run.run_events}) · after ${fmt(run2 ? [run2] : [], RUN_COLS)} (events ${run2?.run_events})`);
      const rows = mineOf(await outOf(t, auto.id, { label: 'Her messages after the tap' }), [U]).filter((x) => x.lane === 'fast');
      const s = sendsTo(t, [U], since);
      t.expect('No DM to her while paused (her next DM, if made, still waits in the fast lane)', `rows ${fmt(rows, OUT_COLS)} · calls ${sendText(s)}`, s.length === 0 && rows.every((x) => x.status === 'waiting'));
      t.step('Go live again and look for the B11');
      const since2 = t.lastCallId();
      const g = await goLiveR(t, auto.id);
      t.must('POST /automations/:id/go-live answers 200', `${g.status} ${t.meepzo.lib.brief(g).slice(0, 160)}`, g.status === 200);
      const dm = await waitDm(t, U, since2, 2 * MIN);
      const sent = sendsTo(t, [U], since);
      t.expect('Her next DM goes after go-live (B11 200)', `${dm ? `#${dm.id}` : 'none after go-live'} · all since the tap ${sendText(sent)}`, !!dm);
    },
  },
  {
    ...base,
    id: 'S-OFF-16',
    title: 'Paused (cancel) while her run is open',
    lane: 'any',
    relatedTo: ['S-OFF-27', 'S-OFF-20'],
    timeoutMs: 10 * MIN,
    async run(t) {
      const { auto, A, B, C, held } = await heldSetup(t, { label: 'pause cancel' });
      t.step('Pause the automation with mode cancel (the account is still paused, so nothing leaves before the pause)');
      const at = Date.now();
      const r = await pauseR(t, auto.id, 'cancel');
      t.must('POST /automations/:id/pause {"mode":"cancel"} answers 200', `${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`, r.status === 200);
      const row = await autoRow(t, auto.id, 'The automation after the pause');
      t.expect('app.automations.cancelled_before_at is set to now', row?.cancelled_before_at ?? 'NULL', !!row?.cancelled_before_at && Math.abs(new Date(row.cancelled_before_at).getTime() - at) < 2 * MIN);
      const since = t.lastCallId();
      await resumeAccount(t);
      t.step('Wait for the repair duty repair-paused-cancel (1 to 2 minutes)');
      const heldIds = new Set(held.map((x) => x.public_id));
      const rows = await outOf(t, auto.id, { label: 'B and C messages after the repair', until: (rs) => rs.filter((x) => heldIds.has(x.public_id)).every(isFinal), timeout: 3 * MIN });
      const mine = rows.filter((x) => heldIds.has(x.public_id));
      t.expect('B and C rows made before the pause: cancelled · cancelled_by_owner', fmt(mine, OUT_COLS), mine.length === held.length && mine.every((x) => x.status === 'cancelled' && x.reason === 'cancelled_by_owner'));
      const s = sendsTo(t, [B, C], since);
      t.expect('No B11 or B12 for B and C', sendText(s), s.length === 0);
      const runs = mineOf(await runsOfAuto(t, auto.id, { label: 'A, B and C runs after the cancel' }), [A, B, C]);
      t.expect('Their open runs end too (not waiting/running, no open key), so a later start is not blocked', fmt(runs, RUN_COLS), runs.length >= 3 && runs.every((x) => !['waiting', 'running'].includes(x.status) && x.open_keys === 0));
      t.step('After 10 seconds go live; B comments again (on a new post) and starts the automation');
      await t.sleep(10 * SEC);
      const g = await goLiveR(t, auto.id);
      t.must('POST /automations/:id/go-live answers 200', `${g.status} ${t.meepzo.lib.brief(g).slice(0, 160)}`, g.status === 200);
      const nB = runs.filter((x) => x.user_id === String(B.id)).length;
      const rb = await commentAs(t, B, auto.keywords[0], newPost(t));
      t.must('B comment: meepzo-be answered 200', rb.status, rb.status === 200);
      const runB = await waitRun(t, auto.id, B, (x) => new Date(x.started_at).getTime() > at, { timeout: 45 * SEC, label: 'B runs after go-live' });
      t.expect('A new run starts for B', `${nB} run(s) before · new ${fmt(runB ? [runB] : [], RUN_COLS)}`, !!runB);
    },
  },
  {
    ...base,
    id: 'S-OFF-17',
    title: 'Deleted while her run is open',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const { auto, A, B, C, held } = await heldSetup(t, { label: 'delete open', publicReply: false });
      t.step('Delete the automation (the account is still paused, so the waiting DMs are held)');
      const since = t.lastCallId();
      const r = await deleteR(t, auto.id);
      t.must('DELETE /automations/:id answers 2xx', `${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`, r.status >= 200 && r.status < 300);
      const runs = mineOf(await runsOfAuto(t, auto.id, { label: 'A, B, C runs after the delete', until: (rs) => mineOf(rs, [A, B, C]).every((x) => x.status === 'cancelled'), timeout: 30 * SEC }), [A, B, C]);
      t.expect('A, B, C runs: cancelled · automation_deleted, no open key row', fmt(runs, RUN_COLS), runs.length >= 3 && runs.every((x) => x.status === 'cancelled' && x.cancel_reason === 'automation_deleted' && x.open_keys === 0));
      const heldIds = new Set(held.map((x) => x.public_id));
      const rows = (await outOf(t, auto.id, { label: 'Their waiting rows after the delete', until: (rs) => rs.filter((x) => heldIds.has(x.public_id)).every(isFinal), timeout: 30 * SEC })).filter((x) => heldIds.has(x.public_id));
      t.expect('Their waiting rows: cancelled · automation_deleted', fmt(rows, OUT_COLS), rows.length === held.length && rows.every((x) => x.status === 'cancelled' && x.reason === 'automation_deleted'));
      await resumeAccount(t);
      await t.sleep(MIN);
      const s = sendsTo(t, [A, B, C], since);
      t.expect('No B11 or B12 after the delete', sendText(s), s.length === 0);
      t.log('Step 4 (a DM composed just before the delete ends skipped · automation_deleted) is a race the fake cannot set up on purpose; not checked.');
    },
  },
  {
    ...base,
    id: 'S-OFF-18',
    title: 'Deleted, then she taps the old button',
    lane: 'any',
    timeoutMs: 5 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'tap after delete' });
      useSettings(t, auto, 'deleted while her run waits for the hello button');
      const U = t.newUser({ tag: 'u' });
      await helloWaiting(t, auto, U, post);
      t.step('Delete the automation');
      const r = await deleteR(t, auto.id);
      t.must('DELETE /automations/:id answers 2xx', `${r.status} ${t.meepzo.lib.brief(r).slice(0, 160)}`, r.status >= 200 && r.status < 300);
      const run0 = await waitRun(t, auto.id, U, (x) => x.status === 'cancelled', { timeout: 30 * SEC, label: 'Her run after the delete' });
      const since = t.lastCallId();
      t.step('She taps the old hello button');
      await tapHello(t, U);
      const ev = await eventsDone(t, [[U, 'postback']]);
      await t.sleep(10 * SEC);
      const e = evOf(ev, U, 'postback');
      t.expect('Her tap event: processed · ignored_reason run_not_waiting', fmt([e].filter(Boolean), EV_COLS), e?.status === 'processed' && e?.ignored_reason === 'run_not_waiting');
      const run1 = await waitRun(t, auto.id, U, (x) => x.public_id === run0?.public_id, { timeout: 1000, label: 'Her run after the tap' });
      t.expect('No new app.automation_run_events row', `${run0?.run_events ?? '?'} → ${run1?.run_events ?? '?'}`, run0 && run1 && run1.run_events === run0.run_events);
      const s = sendsTo(t, [U], since);
      t.expect('No B11 to her', sendText(s), s.length === 0);
    },
  },

  /* ---------------- S-OFF-19, 20, 21 ---------------- */
  {
    ...base,
    id: 'S-OFF-19',
    title: 'Instagram refuses the text 5 times in a row',
    lane: 'any',
    relatedTo: ['S-OFF-04', 'S-OFF-29'],
    timeoutMs: 16 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'refused text', messages: [{ kind: 'quick_replies', text: 'TI pick one', replies: ['Yes', 'No'] }] });
      useSettings(t, auto, 'hello, then a quick-reply message (refused 5 times: 100 / 2534015)');
      const mark = logMark();
      t.setSwitch('quick_reply_refused', { times: 5 });
      const users = Array.from({ length: 5 }, (_, i) => t.newUser({ tag: `r${i + 1}` }));
      t.step('5 people comment the keyword');
      const since = t.lastCallId();
      for (const u of users) {
        const r = await commentAs(t, u, auto.keywords[0], post);
        t.must(`@${u.username} comment: meepzo-be answered 200`, r.status, r.status === 200);
      }
      t.step('All 5 get the hello first (so no successful send falls between the refusals), then all 5 tap');
      for (const u of users) await expectHello(t, u, since, 'The hello came', 6 * MIN);
      await t.sleep(5 * SEC);
      for (const u of users) await tapHello(t, u);
      const rows = await outOf(t, auto.id, { label: 'The quick-reply rows', until: (rs) => rs.filter((x) => x.message_kind === 'quick_replies' && x.status === 'failed').length >= 5, timeout: 3 * MIN });
      const qr = rows.filter((x) => x.message_kind === 'quick_replies');
      t.expect('Each refused row: failed · bad_text', fmt(qr, [...OUT_COLS, 'message_kind']), qr.length === 5 && qr.every((x) => x.status === 'failed' && x.reason === 'bad_text'));
      const att = await t.sql('Send attempts of the automation', `SELECT s.lane, s.result_group, s.error_code, s.error_subcode, s.started_at FROM app.instagram_send_attempts s JOIN app.automations a ON a.id = s.automation_id AND a.organization_id = s.organization_id WHERE a.public_id = $1 ORDER BY s.started_at, s.id`, [auto.id]);
      t.expect('The last 5 attempts are all bad_text', fmt((att || []).slice(-5), ['lane', 'result_group', 'error_code', 'error_subcode']), (att || []).length >= 5 && att.slice(-5).every((x) => x.result_group === 'bad_text'));
      await pollSql(t, 'SELECT stopped_reason FROM app.automations WHERE public_id = $1', [auto.id], (r) => r[0]?.stopped_reason, { timeout: 30 * SEC });
      const row = await autoRow(t, auto.id, 'The automation after the fifth');
      t.expect('stopped_reason = bad_text, stopped_at set', fmt(row ? [row] : [], ['status', 'stopped_reason', 'stopped_at']), row?.stopped_reason === 'bad_text' && !!row?.stopped_at);
      const lines = await waitLogLines(t, mark, 'app.automation.stopped_bad_text', [], 20 * SEC);
      t.expect('Worker log app.automation.stopped_bad_text', logText(lines), lines.length > 0);
      const notes = await t.sql('The "automation stopped" notices (notify.notifications)', `SELECT n.type, n.title, n.user_id, n.data, n.created_at FROM "notify".notifications n WHERE n.created_at >= $1::timestamptz AND n.data::text LIKE $2 ORDER BY n.id`, [new Date(t.startedAt - MIN).toISOString(), `%${auto.id}%`]);
      // A notice goes in-app (a notify.notifications row) and/or by email; with the in-app channel off it is an
      // email only, queued in auth.mail_outbox under the notice's dedupe key (no address is read here).
      const mails = await t.sql('The "automation stopped" emails (auth.mail_outbox, by dedupe key)', `SELECT dedupe_key, subject, status, created_at FROM auth.mail_outbox WHERE dedupe_key LIKE $1 ORDER BY id`, [`notification:automation.stopped:automation-stopped:${auto.id}:bad_text:%`]);
      const users2 = new Set([...(notes || []).map((n) => `in-app ${n.user_id}`), ...(mails || []).map((m) => `mail ${String(m.dedupe_key).split(':').pop()}`)]);
      const okIn = (notes || []).every((n) => n.type === 'automation.stopped' && JSON.stringify(n.data).includes('refused_text'));
      const count = (notes || []).length + (mails || []).length;
      t.expect('"automation stopped" notice (key automation-stopped:<aut>:bad_text, data problem refused_text), one per team member', `in-app ${fmt(notes, ['type', 'user_id', 'data'])} · email ${fmt(mails, ['dedupe_key', 'subject', 'status'])}`, count > 0 && okIn && users2.size === count);
    },
  },
  {
    ...base,
    id: 'S-OFF-20',
    title: 'A message removed while live',
    lane: 'any',
    relatedTo: ['S-OFF-16'],
    timeoutMs: 8 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'message removed', messages: ['TI msg one', 'TI msg two'] });
      useSettings(t, auto, 'hello + 2 list messages; a live edit removes one');
      t.step('Pause the account; 3 people comment, so their DMs wait');
      await pauseAccount(t);
      const users = [1, 2, 3].map((i) => t.newUser({ tag: `p${i}` }));
      const held = await heldComments(t, auto, users, { post });
      const heldIds = new Set(held.map((x) => x.public_id));
      t.step('A PATCH that only changes text (nothing removed)');
      const p1 = await patchR(t, auto.id, { steps: stepsOf({ hello: true, messages: ['TI msg one changed', 'TI msg two'] }) });
      t.must('PATCH /automations/:id (text only) answers 200', `${p1.status} ${t.meepzo.lib.brief(p1).slice(0, 160)}`, p1.status === 200);
      await t.sleep(5 * SEC);
      const r1 = (await outOf(t, auto.id, { label: 'Rows after the text-only PATCH' })).filter((x) => heldIds.has(x.public_id));
      t.expect('A text-only PATCH cancels nothing', fmt(r1, OUT_COLS), r1.length === held.length && r1.every((x) => x.status === 'waiting'));
      t.step('PATCH the steps without the second list message');
      const p2 = await patchR(t, auto.id, { steps: stepsOf({ hello: true, messages: ['TI msg one changed'] }) });
      t.must('PATCH /automations/:id (one message removed) answers 200', `${p2.status} ${t.meepzo.lib.brief(p2).slice(0, 160)}`, p2.status === 200);
      const r2 = (await outOf(t, auto.id, { label: 'Rows after the removal', until: (rs) => rs.filter((x) => heldIds.has(x.public_id)).every(isFinal), timeout: 30 * SEC })).filter((x) => heldIds.has(x.public_id));
      t.expect('All waiting rows of the automation: cancelled · cancelled_by_owner (not only the removed step\'s)', fmt(r2, OUT_COLS), r2.length === held.length && r2.every((x) => x.status === 'cancelled' && x.reason === 'cancelled_by_owner'));
      const since = t.lastCallId();
      await resumeAccount(t);
      await t.sleep(MIN);
      const s = sendsTo(t, users, since);
      t.expect('After the resume: no B11 or B12 for those rows', sendText(s), s.length === 0);
      const runs = mineOf(await runsOfAuto(t, auto.id, { label: 'Their runs after the edit (risky spot #11: runs may stay running)' }), users);
      t.log(`Their runs after the edit: ${fmt(runs, RUN_COLS)}`);
    },
  },
  {
    ...base,
    id: 'S-OFF-21',
    title: 'Active window ends while a run is open',
    lane: 'any',
    timeoutMs: 7 * MIN,
    async run(t) {
      const end = Math.ceil((Date.now() + 110 * SEC) / 1000) * 1000;
      const d = await dmAuto(t, { label: 'window end', activeEndsAt: end, message: 'TI after window' });
      useSettings(t, d, `active_ends_at ${new Date(end).toISOString()} (about 2 minutes)`);
      const [A, B] = [t.newUser({ tag: 'a' }), t.newUser({ tag: 'b' })];
      t.step('Inside the window A DMs the keyword and gets the hello');
      await dmHelloWaiting(t, d, A);
      t.step('Wait until active_ends_at passes');
      await sleepUntil(t, end + 5 * SEC);
      const since = t.lastCallId();
      t.step('A taps the hello: her run goes on');
      await tapHello(t, A);
      const dm = await waitDm(t, A, since, 90 * SEC);
      t.expect('A gets her next DM (B11 200): the lanes do not read the window', dm ? `#${dm.id}` : 'none', !!dm);
      t.step('B DMs the keyword after the end');
      const rb = await t.act('dm', { user: B, text: d.keywords[0] });
      t.must('B DM: meepzo-be answered 200', rb.status, rb.status === 200);
      await eventsDone(t, [[B, 'message']]);
      await t.sleep(8 * SEC);
      await expectNoRunNoSend(t, [d.id], [B], since, 'B (after the end): ');
    },
  },

  /* ---------------- S-OFF-22 … 25: mid-run changes ---------------- */
  {
    ...base,
    id: 'S-OFF-22',
    title: 'Account switch turned off while she is mid-run',
    lane: 'any',
    needs: ['move_time'],
    relatedTo: ['S-RUN-01'],
    timeoutMs: 10 * MIN,
    // Step 4 waits for the hourly wait-expiry job at the next full UTC hour.
    timeoutFor: () => nextSlot(60, Date.now() + 3 * MIN) - Date.now() + 10 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'switch mid-run' });
      useSettings(t, auto, 'account automation switch off while her run waits for the hello button');
      const U = t.newUser({ tag: 'u' });
      const { run } = await helloWaiting(t, auto, U, post);
      t.step('Account automation switch off');
      await setSwitch(t, false);
      const since = t.lastCallId();
      t.step('She taps the hello');
      await tapHello(t, U);
      const ev = await eventsDone(t, [[U, 'postback']]);
      await t.sleep(10 * SEC);
      const e = evOf(ev, U, 'postback');
      t.expect('Her postback event: skipped · automation_disabled', fmt([e].filter(Boolean), EV_COLS), e?.status === 'skipped' && e?.skip_reason === 'automation_disabled');
      const conv = await t.sql('Her chat rows (app.instagram_conversation_messages)', `SELECT m.sender_type, m.kind, m.text, m.created_at FROM app.instagram_conversation_messages m JOIN app.contacts c ON c.id = m.contact_id AND c.organization_id = m.organization_id WHERE c.instagram_user_id = $1 AND m.created_at >= $2::timestamptz ORDER BY m.id`, [String(U.id), new Date(t.startedAt - MIN).toISOString()]);
      t.expect('Her tap is saved for the inbox', fmt(conv, ['sender_type', 'kind', 'text']), (conv || []).some((m) => m.sender_type !== 'automation' && /postback|tap|button/i.test(`${m.kind}`)));
      const run2 = await waitRun(t, auto.id, U, (x) => x.public_id === run.public_id, { timeout: 1000, label: 'Her run after the tap' });
      t.expect('Her run is still waiting with the same waiting_for', fmt(run2 ? [run2] : [], RUN_COLS), run2?.status === 'waiting' && run2?.waiting_for === run.waiting_for);
      const s = sendsTo(t, [U], since);
      t.expect('No B11 to her', sendText(s), s.length === 0);
      t.step('Move her run times back 8 days (POST /test/meepzo/move-time, what runs) and wait for the hourly wait-expiry job');
      const mv = await t.fakeApi('POST', '/test/meepzo/move-time', { user: U.id, days: 8, what: ['runs'] });
      t.log(`move-time: ${JSON.stringify(mv).slice(0, 300)}`);
      const hourAt = nextSlot(60, Date.now());
      await sleepUntil(t, hourAt + 20 * SEC);
      const run3 = await waitRun(t, auto.id, U, (x) => x.public_id === run.public_id && x.status === 'cancelled', { timeout: 6 * MIN, label: 'Her run after the hourly job' });
      t.expect('Her run ends cancelled · wait_expired', fmt(run3 ? [run3] : [], RUN_COLS), run3?.status === 'cancelled' && run3?.cancel_reason === 'wait_expired');
    },
  },
  {
    ...base,
    id: 'S-OFF-23',
    title: 'Account switch off, messages already waiting',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'switch off waiting', publicReply: true });
      useSettings(t, auto, 'messages waiting (account paused), then the switch off, then resume');
      t.step('Pause the account; 2 people comment, so their DMs and public replies wait');
      await pauseAccount(t);
      const users = [t.newUser({ tag: 'p1' }), t.newUser({ tag: 'p2' })];
      const held = await heldComments(t, auto, users, { perUser: 1, post });
      t.log(REPLY_NOTE);
      t.step('Account automation switch off, then resume the account');
      await setSwitch(t, false);
      const since = t.lastCallId();
      await resumeAccount(t);
      const heldIds = new Set(held.map((x) => x.public_id));
      const rows = (await outOf(t, auto.id, { label: 'The waiting rows after the resume', until: (rs) => rs.filter((x) => heldIds.has(x.public_id)).every(isFinal), timeout: 3 * MIN })).filter((x) => heldIds.has(x.public_id));
      t.expect('The waiting rows go out (sent)', fmt(rows, OUT_COLS), rows.length === held.length && rows.every((x) => x.status === 'sent'));
      for (const u of users) await waitUser(t, u, since, (x) => x.some((c) => c.code === 'B12' && c.status === 200), 2 * MIN);
      const s = sendsTo(t, users, since);
      t.expect('The fake logs B11 and B12 for each of them (the public replies follow the DMs)', sendText(s), users.every((u) => s.some((c) => c.code === 'B11' && c.status === 200 && String(c.user_id) === String(u.id)) && s.some((c) => c.code === 'B12' && c.status === 200 && String(c.user_id) === String(u.id))));
      t.step('A new person comments: her event is skipped');
      const N = t.newUser({ tag: 'new' });
      const since2 = t.lastCallId();
      const rn = await commentAs(t, N, auto.keywords[0], post);
      t.must('New comment: meepzo-be answered 200', rn.status, rn.status === 200);
      const ev = await eventsDone(t, [[N, 'comment']]);
      const e = evOf(ev, N, 'comment');
      t.expect('Her event: skipped · automation_disabled', fmt([e].filter(Boolean), EV_COLS), e?.status === 'skipped' && e?.skip_reason === 'automation_disabled');
      await t.sleep(5 * SEC);
      await expectNoRunNoSend(t, [auto.id], [N], since2, 'New person: ');
    },
  },
  {
    ...base,
    id: 'S-OFF-24',
    title: 'Account paused while messages wait',
    lane: 'any',
    relatedTo: ['S-OFF-31', 'S-OFF-11'],
    timeoutMs: 10 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'paused waiting', publicReply: true, messages: [{ kind: 'text', text: 'TI later DM', wait_minutes: 2 }] });
      useSettings(t, auto, 'public reply, hello, a list message with wait_minutes 2; account paused');
      const U0 = t.newUser({ tag: 'f' });
      t.step('U0 comments, gets the hello and taps: her list message waits in the fast lane (2 minutes)');
      await helloWaiting(t, auto, U0, post, { publicReply: true });
      await tapHello(t, U0);
      const fast = await waitOut(t, auto.id, U0, (x) => x.lane === 'fast' && x.status === 'waiting', 60 * SEC);
      t.must('U0: a fast-lane row waits', fmt(fast ? [fast] : [], [...OUT_COLS, 'not_before']), !!fast);
      t.step('Pause the account; U1 and U2 comment (slow and reply rows wait)');
      await pauseAccount(t);
      const since = t.lastCallId();
      const users = [t.newUser({ tag: 'p1' }), t.newUser({ tag: 'p2' })];
      await heldComments(t, auto, users, { perUser: 1, post });
      t.log(REPLY_NOTE);
      const acc = await accountState(t, 'The account (paused)');
      t.must('app.channel_accounts.paused_at is set', fmt(acc ? [acc] : [], ['paused_at', 'paused_by_user_id']), !!acc?.paused_at);
      t.step('Wait past the fast row\'s not_before and 2 more minutes');
      await sleepUntil(t, new Date(fast.not_before).getTime() + 2 * MIN);
      const rows = mineOf(await outOf(t, auto.id, { label: 'All rows after the wait' }), [U0, ...users]);
      const pending = rows.filter((x) => x.public_id === fast.public_id || users.some((u) => x.user_id === String(u.id)));
      t.expect('All these rows are still waiting (slow and fast)', fmt(pending, [...OUT_COLS, 'sending_at']), pending.length >= 3 && pending.every((x) => x.status === 'waiting') && ['slow', 'fast'].every((l) => pending.some((x) => x.lane === l)));
      const f2 = pending.find((x) => x.public_id === fast.public_id);
      t.expect('The fast ticket was dropped without a claim (no sending_at)', fmt(f2 ? [f2] : [], ['status', 'sending_at', 'tries']), f2 && !f2.sending_at);
      const lanes = await lanesOf(t, 'The send lanes while paused');
      t.expect('The lane turns end held (app.instagram_send_lanes.state stopped for the turn lane with waiting rows: slow)', fmt(lanes, ['lane', 'state', 'wait_reason', 'stop_reason']), (lanes || []).some((x) => x.lane === 'slow' && x.state === 'stopped'));
      t.log(`Fast lane: it has no lane turn in meepzo-be; a held fast ticket is dropped without a claim (instagram-send-core.service.ts:1170-1177, checked above), so its lane row state is ${(lanes || []).find((x) => x.lane === 'fast')?.state ?? 'none'}.`);
      const s = sendsOf(t.calls({ after: since }));
      t.expect('No B11 or B12 for the account', sendText(s), s.length === 0);
      t.log('Suspended variant (suspended_at set by the team) not run: meepzo-be has no normal API to set suspended_at.');
    },
  },
  {
    ...base,
    id: 'S-OFF-25',
    title: 'Automations turned off for her mid-run',
    lane: 'any',
    relatedTo: ['S-OFF-10'],
    timeoutMs: 6 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'person off mid-run', messages: [{ kind: 'text', text: 'TI later DM', wait_minutes: 3 }] });
      useSettings(t, auto, 'hello, then a list message with wait_minutes 3');
      const U = t.newUser({ tag: 'u' });
      await helloWaiting(t, auto, U, post);
      await tapHello(t, U);
      const fast = await waitOut(t, auto.id, U, (x) => x.lane === 'fast' && x.status === 'waiting', 60 * SEC);
      t.must('Her list message waits in the fast lane', fmt(fast ? [fast] : [], [...OUT_COLS, 'not_before']), !!fast);
      const con = await contactRow(t, U);
      t.must('Her contact exists', fmt(con ? [con] : [], ['public_id']), !!con);
      onEnd(t, () => patchContact(t, con.public_id, { is_automations_paused: false }).catch(() => {}));
      t.step('PATCH her contact: is_automations_paused true');
      const since = t.lastCallId();
      const p = await patchContact(t, con.public_id, { is_automations_paused: true });
      t.must('PATCH /contacts/:id {"is_automations_paused":true} answers 200', `${p.status} ${t.meepzo.lib.brief(p).slice(0, 160)}`, p.status === 200);
      const runs = mineOf(await runsOfAuto(t, auto.id, { label: 'Her runs after the pause', until: (rs) => mineOf(rs, [U]).every(isFinal), timeout: 20 * SEC }), [U]);
      t.expect('Her open runs: cancelled · contact_excluded, open key rows gone', fmt(runs, RUN_COLS), runs.length > 0 && runs.every((x) => x.status === 'cancelled' && x.cancel_reason === 'contact_excluded' && x.open_keys === 0));
      const rows = mineOf(await outOf(t, auto.id, { label: 'Her rows after the pause' }), [U]).filter((x) => x.public_id === fast.public_id);
      t.expect('Her waiting row: skipped · contact_excluded', fmt(rows, OUT_COLS), rows[0]?.status === 'skipped' && rows[0]?.reason === 'contact_excluded');
      t.step('She comments the keyword again');
      const r = await commentAs(t, U, auto.keywords[0], post);
      t.must('Her comment: meepzo-be answered 200', r.status, r.status === 200);
      await t.sleep(10 * SEC);
      const logs = ((await commentLogsOf(t, [U])) || []).filter((l) => l.automation === auto.id).slice(-1);
      t.expect('Comment log: ignored · contact_excluded', fmt(logs, ['overall_status', 'ignored_reason']), logs[0]?.overall_status === 'ignored' && logs[0]?.ignored_reason === 'contact_excluded');
      const runs2 = mineOf(await runsOfAuto(t, auto.id, { label: 'Her runs after the new comment' }), [U]);
      t.expect('No new run', `${runs.length} → ${runs2.length}`, runs2.length === runs.length);
      await t.sleep(Math.max(0, new Date(fast.not_before).getTime() + 20 * SEC - Date.now()));
      const s = sendsTo(t, [U], since);
      t.expect('No B11 to her after the pause (even after her row\'s not_before)', sendText(s), s.length === 0);
      await patchContact(t, con.public_id, { is_automations_paused: false });
    },
  },

  /* ---------------- S-OFF-26 … 31: back on ---------------- */
  {
    ...base,
    id: 'S-OFF-26',
    title: 'Live again after pause with keep',
    lane: 'any',
    relatedTo: ['S-OFF-13'],
    timeoutMs: 10 * MIN,
    async run(t) {
      const { post, auto, A, B, C, held } = await heldSetup(t, { label: 'live after keep' });
      const p = await pauseR(t, auto.id, 'keep');
      t.must('Pause with mode keep answers 200', `${p.status} ${t.meepzo.lib.brief(p).slice(0, 160)}`, p.status === 200);
      await resumeAccount(t);
      const before = await autoRow(t, auto.id, 'The automation, paused');
      t.step('After 10 seconds go live again');
      await t.sleep(10 * SEC);
      const since = t.lastCallId();
      const g = await goLiveR(t, auto.id);
      t.must('POST /automations/:id/go-live answers 200', `${g.status} ${t.meepzo.lib.brief(g).slice(0, 160)}`, g.status === 200);
      const after = await autoRow(t, auto.id, 'The automation, live again');
      t.expect('status live; published_at moves', `${before?.published_at} → ${after?.published_at} · ${after?.status}`, after?.status === 'live' && new Date(after?.published_at).getTime() > new Date(before?.published_at).getTime());
      const heldIds = new Set(held.map((x) => x.public_id));
      const rows = (await outOf(t, auto.id, { label: 'B and C held rows after go-live', until: (rs) => rs.filter((x) => heldIds.has(x.public_id)).every(isFinal), timeout: 3 * MIN })).filter((x) => heldIds.has(x.public_id));
      t.expect('The held rows go: sent', fmt(rows, OUT_COLS), rows.length === held.length && rows.every((x) => x.status === 'sent'));
      for (const u of [B, C]) await waitUser(t, u, since, (x) => x.some((c) => c.code === 'B12' && c.status === 200), 2 * MIN);
      const s = sendsTo(t, [B, C], since);
      t.expect('The fake logs B11 and B12 for B and C (the public replies follow the DMs)', sendText(s), s.filter((c) => c.code === 'B11' && c.status === 200).length >= 2 && s.filter((c) => c.code === 'B12' && c.status === 200).length >= 2);
      t.step('A taps her hello: her run goes on');
      const sa = t.lastCallId();
      await tapHello(t, A);
      const dm = await waitDm(t, A, sa, 90 * SEC);
      t.expect('A gets her next DM (B11 200)', dm ? `#${dm.id}` : 'none', !!dm);
      t.step('A new person comments: a new run starts');
      const D = t.newUser({ tag: 'd' });
      const sd = t.lastCallId();
      const rd = await commentAs(t, D, auto.keywords[0], post);
      t.must('D comment: meepzo-be answered 200', rd.status, rd.status === 200);
      await expectHello(t, D, sd, 'New person: a run starts and her hello comes', 150 * SEC);
    },
  },
  {
    ...base,
    id: 'S-OFF-27',
    title: 'Live again after pause with cancel',
    lane: 'any',
    relatedTo: ['S-OFF-16'],
    timeoutMs: 10 * MIN,
    async run(t) {
      const { post, auto, B, C, held } = await heldSetup(t, { label: 'live after cancel' });
      const p = await pauseR(t, auto.id, 'cancel');
      t.must('Pause with mode cancel answers 200', `${p.status} ${t.meepzo.lib.brief(p).slice(0, 160)}`, p.status === 200);
      await resumeAccount(t);
      const heldIds = new Set(held.map((x) => x.public_id));
      t.step('Wait for the repair duty repair-paused-cancel');
      const r0 = (await outOf(t, auto.id, { label: 'Old rows after the repair', until: (rs) => rs.filter((x) => heldIds.has(x.public_id)).every(isFinal), timeout: 3 * MIN })).filter((x) => heldIds.has(x.public_id));
      t.must('Setup: the old rows are cancelled · cancelled_by_owner', fmt(r0, OUT_COLS), r0.length === held.length && r0.every((x) => x.status === 'cancelled' && x.reason === 'cancelled_by_owner'));
      t.step('After 10 seconds go live again');
      await t.sleep(10 * SEC);
      const since = t.lastCallId();
      const g = await goLiveR(t, auto.id);
      t.must('POST /automations/:id/go-live answers 200', `${g.status} ${t.meepzo.lib.brief(g).slice(0, 160)}`, g.status === 200);
      await t.sleep(2 * MIN);
      const r1 = (await outOf(t, auto.id, { label: 'Old rows 2 minutes after go-live' })).filter((x) => heldIds.has(x.public_id));
      t.expect('The old rows stay cancelled', fmt(r1, OUT_COLS), r1.length === held.length && r1.every((x) => x.status === 'cancelled'));
      const s = sendsTo(t, [B, C], since);
      t.expect('No B11 or B12 for B\'s or C\'s old messages', sendText(s), s.length === 0);
      t.step('A new person comments: a new run starts and its DMs go');
      const D = t.newUser({ tag: 'd' });
      const sd = t.lastCallId();
      const rd = await commentAs(t, D, auto.keywords[0], post);
      t.must('D comment: meepzo-be answered 200', rd.status, rd.status === 200);
      const cs = await waitUser(t, D, sd, (x) => x.some((c) => c.code === 'B11' && c.status === 200) && x.some((c) => c.code === 'B12' && c.status === 200), 150 * SEC);
      t.expect('New person: B11 and B12', sendText(sendsOf(cs)), sendsOf(cs).some((c) => c.code === 'B11' && c.status === 200) && sendsOf(cs).some((c) => c.code === 'B12' && c.status === 200));
    },
  },
  {
    ...base,
    id: 'S-OFF-28',
    title: 'Deleted automation restored',
    lane: 'any',
    timeoutMs: 6 * MIN,
    async run(t) {
      const post = newPost(t);
      const ref = `ti_${uniqWord(t, 'promo')}`.slice(0, 60);
      const draft = await commentAuto(t, { label: 'restore draft', live: false });
      const live = await commentAuto(t, { label: 'restore live' });
      const link = await H.mk(t, { trigger: 'ref_link', ref, label: 'restore ref', message: 'TI ref DM' });
      useSettings(t, [draft, live, link], `a draft, a live comment automation with an open run, a live ig.me link "${ref}"`);
      const U = t.newUser({ tag: 'u' });
      await helloWaiting(t, live, U, post);
      t.step('Delete all three');
      for (const a of [draft, live, link]) {
        const r = await deleteR(t, a.id);
        t.must(`DELETE ${a.name} answers 2xx`, `${r.status} ${t.meepzo.lib.brief(r).slice(0, 120)}`, r.status >= 200 && r.status < 300);
      }
      const runDel = await waitRun(t, live.id, U, (x) => x.status === 'cancelled', { timeout: 30 * SEC, label: 'Her run after the delete' });
      t.must('Setup: her run was cancelled · automation_deleted', fmt(runDel ? [runDel] : [], RUN_COLS), runDel?.cancel_reason === 'automation_deleted');
      t.step(`Another automation saved with ref_code "${ref}"`);
      await H.mk(t, { trigger: 'ref_link', ref, label: 'ref taker', message: 'TI ref DM 2' });
      const since = t.lastCallId();
      t.step('Restore each (POST /automations/:id/restore, X-Idempotency-Key, empty body)');
      const res = {};
      for (const a of [draft, live, link]) {
        const r = await restoreR(t, a.id);
        res[a.id] = r;
        t.must(`Restore ${a.name}: 200`, `${r.status} ${t.meepzo.lib.brief(r).slice(0, 200)}`, r.status === 200);
      }
      const rows = {};
      for (const a of [draft, live, link]) rows[a.id] = await autoRow(t, a.id, `${a.name} after restore`);
      const cols = ['status', 'deleted_at', 'delete_reason', 'delete_note', 'ref_code'];
      t.expect('The draft comes back draft', fmt([rows[draft.id]], cols), rows[draft.id]?.status === 'draft');
      t.expect('The live ones come back paused', fmt([rows[live.id], rows[link.id]], cols), rows[live.id]?.status === 'paused' && rows[link.id]?.status === 'paused');
      t.expect('deleted_at, delete_reason, delete_note are cleared', fmt(Object.values(rows), cols), Object.values(rows).every((r) => r && !r.deleted_at && !r.delete_reason && !r.delete_note));
      const runAfter = await waitRun(t, live.id, U, (x) => x.public_id === runDel.public_id, { timeout: 1000, label: 'Her run after the restore' });
      t.expect('The run its delete cancelled stays cancelled · automation_deleted', fmt(runAfter ? [runAfter] : [], RUN_COLS), runAfter?.status === 'cancelled' && runAfter?.cancel_reason === 'automation_deleted');
      const warn = JSON.stringify(res[link.id]?.json?.meta?.warnings || []);
      t.expect('The ig.me link gets a new free ref_code and meta.warnings has ref_code_changed', `ref_code ${rows[link.id]?.ref_code} · warnings ${warn.slice(0, 200)}`, rows[link.id]?.ref_code && rows[link.id].ref_code !== ref && /ref_code_changed/.test(warn));
      await t.sleep(10 * SEC);
      const s = sendsOf(t.calls({ after: since }));
      t.expect('No B11 (nothing restored is live)', sendText(s), s.length === 0);
    },
  },
  {
    ...base,
    id: 'S-OFF-29',
    title: 'Text fixed after the refused-text stop',
    lane: 'any',
    relatedTo: ['S-OFF-19', 'S-OFF-04'],
    timeoutMs: 18 * MIN,
    async run(t) {
      const { post, auto, users } = await badTextStop(t, 'fixed text');
      const waiting = (await outOf(t, auto.id, { label: 'Waiting rows of the stopped automation' })).filter((r) => r.status === 'waiting');
      t.must('Setup: 2 slow rows still waiting', fmt(waiting, OUT_COLS), waiting.length === 2 && waiting.every((r) => r.lane === 'slow'));
      t.clearSwitches();
      t.step('A PATCH that changes only the name does not clear the stop');
      const pn = await patchR(t, auto.id, { name: `${auto.name} renamed`.slice(0, 120) });
      t.must('PATCH name answers 200', `${pn.status} ${t.meepzo.lib.brief(pn).slice(0, 160)}`, pn.status === 200);
      const r1 = await autoRow(t, auto.id, 'After the name-only PATCH');
      t.expect('Name-only PATCH: stopped_reason still bad_text', fmt([r1], ['status', 'stopped_reason', 'stopped_at']), r1?.stopped_reason === 'bad_text');
      t.step('PATCH the steps (the fixed text)');
      const since = t.lastCallId();
      const ps = await patchR(t, auto.id, { steps: stepsOf({ hello: true, message: 'TI fixed DM' }) });
      t.must('PATCH steps answers 200', `${ps.status} ${t.meepzo.lib.brief(ps).slice(0, 160)}`, ps.status === 200);
      const r2 = await autoRow(t, auto.id, 'After the steps PATCH');
      t.expect('stopped_reason and stopped_at are null', fmt([r2], ['status', 'stopped_reason', 'stopped_at']), r2 && !r2.stopped_reason && !r2.stopped_at);
      const ids2 = new Set(waiting.map((w) => w.public_id));
      const rows = (await outOf(t, auto.id, { label: 'The 2 waiting rows after the fix', until: (rs) => rs.filter((x) => ids2.has(x.public_id)).every(isFinal), timeout: 4 * MIN })).filter((x) => ids2.has(x.public_id));
      t.expect('Within 1 to 2 minutes the waiting slow rows go: sent', fmt(rows, OUT_COLS), rows.length === 2 && rows.every((x) => x.status === 'sent'));
      const ok = sendsOf(t.calls({ after: since })).filter((c) => c.code === 'B11' && c.status === 200);
      t.expect('B11 for them in the fake call log', sendText(ok), ok.length >= 2);
      t.step('A new person comments: a new run starts');
      const N = t.newUser({ tag: 'new' });
      const sn = t.lastCallId();
      const rn = await commentAs(t, N, auto.keywords[0], post);
      t.must('New comment: meepzo-be answered 200', rn.status, rn.status === 200);
      await expectHello(t, N, sn, 'New person: a run starts and her hello comes', 150 * SEC);
      t.log(`People: ${users.map((u) => `@${u.username}`).join(', ')}.`);
    },
  },
  {
    ...base,
    id: 'S-OFF-30',
    title: 'Account switch turned back on',
    lane: 'any',
    relatedTo: ['S-OFF-06'],
    timeoutMs: 8 * MIN,
    async run(t) {
      const post = newPost(t);
      const c = await commentAuto(t, { label: 'switch back comment', publicReply: true });
      const d = await dmAuto(t, { label: 'switch back DM' });
      useSettings(t, [c, d], 'events while the switch is off; then the switch on');
      await setSwitch(t, false);
      const [A, B] = [t.newUser({ tag: 'a' }), t.newUser({ tag: 'b' })];
      const since = t.lastCallId();
      t.step('While off: A comments, B DMs');
      const ra = await commentAs(t, A, c.keywords[0], post);
      const rb = await t.act('dm', { user: B, text: d.keywords[0] });
      t.must('A comment and B DM: meepzo-be answered 200', `${ra.status}, ${rb.status}`, ra.status === 200 && rb.status === 200);
      const ev0 = await eventsDone(t, [[A, 'comment'], [B, 'message']]);
      for (const [u, k] of [[A, 'comment'], [B, 'message']]) t.must(`Setup: @${u.username} ${k} event skipped · automation_disabled`, fmt([evOf(ev0, u, k)].filter(Boolean), EV_COLS), evOf(ev0, u, k)?.skip_reason === 'automation_disabled');
      t.step('Account automation switch on; wait 2 minutes');
      await setSwitch(t, true);
      await t.sleep(2 * MIN);
      const ev = await eventsOf(t, [A, B], { label: 'A and B event rows 2 minutes after the switch on' });
      t.expect('A\'s and B\'s event rows stay skipped', fmt(ev, EV_COLS), [[A, 'comment'], [B, 'message']].every(([u, k]) => evOf(ev, u, k)?.status === 'skipped'));
      await expectNoRunNoSend(t, [c.id, d.id], [A, B], since);
      const key = `comment:${ra.comment_id}`;
      const keyRows = await t.sql('Event rows of A\'s comment key', 'SELECT event_key, status, skip_reason, created_at FROM app.instagram_webhook_events WHERE event_key = $1 ORDER BY id', [key]);
      t.expect(`A's comment is saved once (key ${key})`, fmt(keyRows, ['event_key', 'status', 'skip_reason']), (keyRows || []).length === 1);
      const media = await t.sql('Is the post watched? (a missed-comment look reads only watched posts)', 'SELECT m.instagram_media_id, m.comments_next_check_at FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id WHERE ca.provider_account_id = $1 AND m.instagram_media_id = $2', [String(t.accountUserId), String(post.id)]);
      t.log(media?.[0]?.comments_next_check_at ? `The post is watched (next check ${media[0].comments_next_check_at}); the one-key check above covers the look.` : 'The post is not watched (the comment was skipped before any automation), so no missed-comment round reads it; no round to wait for.');
      t.step('A new person C comments: a run starts');
      const C = t.newUser({ tag: 'c' });
      const sc = t.lastCallId();
      const rc = await commentAs(t, C, c.keywords[0], post);
      t.must('C comment: meepzo-be answered 200', rc.status, rc.status === 200);
      const cs = await waitUser(t, C, sc, (x) => x.some((q) => q.code === 'B11' && q.status === 200) && x.some((q) => q.code === 'B12' && q.status === 200), 150 * SEC);
      t.expect('C: a run starts and the fake logs B11 and B12', sendText(sendsOf(cs)), sendsOf(cs).some((q) => q.code === 'B11' && q.status === 200) && sendsOf(cs).some((q) => q.code === 'B12' && q.status === 200));
    },
  },
  {
    ...base,
    id: 'S-OFF-31',
    title: 'Account resumed',
    lane: 'any',
    relatedTo: ['S-OFF-24', 'S-OFF-11'],
    timeoutMs: 10 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'resume', publicReply: true, messages: [{ kind: 'text', text: 'TI later DM', wait_minutes: 1 }] });
      useSettings(t, auto, 'messages waiting in slow, reply and fast; then resume');
      const U0 = t.newUser({ tag: 'f' });
      await helloWaiting(t, auto, U0, post, { publicReply: true });
      await tapHello(t, U0);
      const fast = await waitOut(t, auto.id, U0, (x) => x.lane === 'fast' && x.status === 'waiting', 60 * SEC);
      t.must('U0: her list message waits in the fast lane', fmt(fast ? [fast] : [], [...OUT_COLS, 'not_before']), !!fast);
      t.step('Pause the account; U1 and U2 comment');
      await pauseAccount(t);
      const since = t.lastCallId();
      const users = [t.newUser({ tag: 'p1' }), t.newUser({ tag: 'p2' })];
      const held = await heldComments(t, auto, users, { perUser: 1, post });
      t.log(REPLY_NOTE);
      await sleepUntil(t, new Date(fast.not_before).getTime() + 15 * SEC);
      const pre = mineOf(await outOf(t, auto.id, { label: 'Rows before the resume' }), [U0, ...users]).filter((x) => x.public_id === fast.public_id || held.some((h) => h.public_id === x.public_id));
      t.must('Setup: slow and fast rows wait', fmt(pre, OUT_COLS), pre.every((x) => x.status === 'waiting') && ['slow', 'fast'].every((l) => pre.some((x) => x.lane === l)));
      t.step('Resume the account');
      await resumeAccount(t);
      const acc = await accountState(t, 'The account right after the resume');
      t.expect('paused_at and paused_by_user_id are null', fmt(acc ? [acc] : [], ['paused_at', 'paused_by_user_id']), acc && !acc.paused_at && !acc.paused_by_user_id);
      await t.sleep(3 * SEC);
      const lanes = await lanesOf(t, 'The send lanes right after the resume');
      t.expect('The lanes are woken (state not stopped)', fmt(lanes, ['lane', 'state', 'wait_reason', 'stop_reason']), (lanes || []).length > 0 && lanes.every((x) => x.state !== 'stopped'));
      const ids3 = new Set(pre.map((x) => x.public_id));
      const rows = (await outOf(t, auto.id, { label: 'The rows after the resume', until: (rs) => rs.filter((x) => ids3.has(x.public_id)).every(isFinal), timeout: 4 * MIN })).filter((x) => ids3.has(x.public_id));
      t.expect('Within 1 to 2 minutes the waiting DMs go (fast too): sent', fmt(rows, OUT_COLS), rows.length === pre.length && rows.every((x) => x.status === 'sent'));
      for (const u of users) await waitUser(t, u, since, (x) => x.some((c) => c.code === 'B12' && c.status === 200), 2 * MIN);
      const s = sendsOf(t.calls({ after: since }));
      t.expect('The fake logs B11 and B12 (the public replies follow the DMs)', sendText(s), s.some((c) => c.code === 'B11' && c.status === 200) && s.some((c) => c.code === 'B12' && c.status === 200));
      t.log('Second case (plan_stop_reason plan_ended or suspended_at set) not run: both need a billing or database change.');
    },
  },
  {
    ...base,
    id: 'S-OFF-32',
    title: 'Plan active again',
    blocked: 'Needs your yes: billing or database change (the plan must end as in S-OFF-12 and then be paid again; the list says ask the user first)',
    relatedTo: ['S-OFF-12'],
  },
];
