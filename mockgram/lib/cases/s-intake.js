// Flow list, group INTAKE: taking events in — order, repeats, flood, late and old events, missed comments
// (SINGLE-TEST-CASES.md "### INTAKE", S-INTAKE-01 … 27).
// meepzo-be: workers/instagram-webhook-intake.processor.ts (prepareEvent: flood, late comment time; job loop),
//   instagram-webhook-event/instagram-webhook-event.repository.ts (claim order, flood count, attempts),
//   instagram-webhook-event.service.ts (8-day replay guard), instagram-webhook-event-classifier.util.ts (keys),
//   workers/instagram-missed-comment-check.processor.ts (the missed-comment look), workers/instagram-webhook-reclaim.processor.ts.
import {
  DAY,
  HOUR,
  MIN,
  actCall,
  appDmTo,
  callById,
  changeItem,
  deliveryOf,
  dmItem,
  entryOf,
  expectActOk,
  expectLog,
  expectOk,
  FLOW_TEXT,
  intakeJob,
  keyRows,
  logMark,
  logText,
  makeAutomation,
  metaSha,
  newMid,
  notPossibleIfPassed,
  onEnd,
  openOwnerSession,
  readLog,
  redisRead,
  requestBodyOf,
  runsOf,
  signedPost,
  uniq,
  useSettings,
  utcDay,
  withOwnerDb,
} from './_flow.js';
import { readOnlySql } from '../case-report.js';
import { reconnectAndProve } from './_helpers.js';
import {
  APP,
  activitiesOf,
  allDone,
  commentReads,
  contactsOf,
  DONE,
  dueOrder,
  eventsOf,
  eventsOfKeys,
  evLine,
  isoOf,
  listItems,
  mediaRow,
  msOf,
  nextSweepAt,
  ownComment,
  pollRows,
  refusedComment,
  sameTime,
  taskJob,
  waitWatched,
} from './_intake-cont.js';

const base = { list: 'single', group: 'INTAKE', dependsOn: ['S-HOOK-09'] };
const WORKER_WAIT = 15 * MIN;

/* ---------------- small helpers of this group ---------------- */

/** The item time (ms) of a t.act / fake webhook call: messaging[0].timestamp or changes[0].value.timestamp (s → ms). */
function timeOfBody(body) {
  const e = body?.entry?.[0];
  const m = e?.messaging?.[0];
  if (m?.timestamp != null) return Number(m.timestamp) < 1e12 ? Number(m.timestamp) * 1000 : Number(m.timestamp);
  const v = e?.changes?.[0]?.value;
  if (v?.timestamp != null) return Number(v.timestamp) < 1e12 ? Number(v.timestamp) * 1000 : Number(v.timestamp);
  return e?.time != null ? Number(e.time) * 1000 : null;
}
const sentTime = (t, r) => timeOfBody(requestBodyOf(actCall(t, r).call) || r.payload);
const sentItem = (t, r) => (requestBodyOf(actCall(t, r).call) || r.payload)?.entry?.[0]?.messaging?.[0] || null;
const itemOfCall = (t, callId) => requestBodyOf(callById(t, callId))?.entry?.[0]?.messaging?.[0] || null;

/** A DM from a user (label null = no check line, for floods). Returns { r, mid, at }. */
async function dmFrom(t, user, text = 'hi', label) {
  const r = await t.act('dm', { user, text });
  if (label !== null) expectActOk(t, r, label || `DM “${text}” from @${user.username}`);
  else if (r.status !== 200) t.expect(`DM “${text}” answered 200`, `${r.status} ${r.why || ''}`, false);
  return { r, mid: r.message_id, at: sentTime(t, r) };
}

/** An old webhook through the fake (POST /test/old-webhook). Returns the answer + the item time. */
async function oldWebhook(t, action, back) {
  const o = await t.fakeApi('POST', '/test/old-webhook', { ...action, ...back });
  return { ...o, at: timeOfBody(requestBodyOf(callById(t, o.call_id))) ?? o.at_ms };
}

/** Waits until all of the events are done; returns the rows. */
// 240 s: under load (several batches at once, 14 Dec) intake took 2–4 min for 20 DMs.
const doneRows = (t, users, n, opts = {}) => eventsOf(t, users, { until: allDone(n), timeout: opts.timeout ?? 240_000, label: opts.label || 'Their event rows' });

/** A check that n rows are done. */
function expectDone(t, rows, n, label = 'Their events are taken in') {
  return t.expect(`${label}: ${n} row(s) done`, evLine(rows), rows.length >= n && rows.every(DONE));
}

/** Rows of these users that are flood-skipped. */
const floods = (rows) => rows.filter((e) => e.skip_reason === 'flood');

/** Waits (polling) for the test copy's worker to take in these users' rows (it is stopped in api-alone). */
async function waitWorker(t, users, n, label = 'their rows') {
  t.step(`Waiting up to ${Math.round(WORKER_WAIT / MIN)} min for the worker to start (the restart block starts it) and take in ${label}`);
  const rows = await eventsOf(t, users, { until: allDone(n), timeout: WORKER_WAIT, label: `Rows after the worker started (${label})` });
  return { rows, started: rows.length >= n && rows.every(DONE) };
}

const cha = async (t) => t.channelAccountId || (await t.meepzo.channelAccount())?.id;

/**
 * Turns the fake's usage (this lane's world) to `percent` and makes meepzo-be record it (a DM "price" → its answer
 * carries the headers). extra: more /test/usage fields (regain_min: Meta's named wait in minutes).
 */
async function recordUsage(t, percent, label, extra = {}) {
  await t.fakeApi('POST', '/test/usage', { mode: 'fixed', percent, ...extra });
  const v = t.newUser({ tag: `u${percent}` });
  const since = t.lastCallId();
  await t.act('dm', { user: v, text: 'price' });
  const got = await t.waitFor(() => t.calls({ dir: 'api', after: since }).find((c) => c.status === 200 && c.code !== 'A2') || null, { timeout: 90_000 });
  await t.sleep(1500);
  t.log(`${label}: usage ${percent} % sent on ${got ? `${got.code} ${got.status}` : 'no Graph call (not recorded)'}`);
  return !!got;
}

/** Usage back to low for meepzo-be: fixed 1 % on one Graph call (the business header resets the stored value), then off. */
async function resetUsage(t) {
  try {
    await recordUsage(t, 1, 'clean-up', { regain_min: 0 });
  } finally {
    await t.fakeApi('POST', '/test/usage', { mode: 'off', regain_min: 0 }).catch(() => {});
  }
}

/** meepzo-be's stored Meta usage of this lane's connection (read-only): { percent (highest), waitUntil (latest, ms) }. */
async function storedUsage(t) {
  const rows =
    (await pollRows(
      t,
      `SELECT u.usage_percent, u.wait_until FROM app.channel_connection_usages u
       JOIN app.channel_accounts ca ON ca.channel_connection_id = u.channel_connection_id
       WHERE ca.provider_account_id = $1`,
      [String(t.accountUserId)],
      () => true,
      1000,
    )) || [];
  return {
    percent: rows.reduce((m, r) => Math.max(m, Number(r.usage_percent) || 0), 0),
    waitUntil: rows.reduce((m, r) => Math.max(m, msOf(r.wait_until) || 0), 0) || null,
  };
}

/**
 * Leaves this lane's stored usage low (no leak to the next case): waits until meepzo-be's usage wait has passed
 * (a send is held until then, so a reset sooner would be held too), then the fixed-1 % reset, then checks the
 * stored value is below 80 %. Read-only on the database. Returns the stored usage after.
 */
async function settleUsage(t, why = 'clean-up') {
  let u = await storedUsage(t);
  const end = Date.now() + 17 * MIN;
  if (u.waitUntil && u.waitUntil > Date.now()) t.log(`${why}: stored usage ${u.percent} %, waiting for meepzo-be's usage wait to end (${isoOf(u.waitUntil)})`);
  while (u.waitUntil && u.waitUntil > Date.now() - 2000 && Date.now() < end) {
    await t.sleep(5000);
    u = await storedUsage(t);
  }
  await resetUsage(t);
  const stop = Date.now() + 60_000;
  u = await storedUsage(t);
  while (u.percent >= 80 && Date.now() < stop) {
    await t.sleep(2000);
    u = await storedUsage(t);
  }
  t.log(`${why}: stored usage now ${u.percent} %${u.waitUntil ? `, wait_until ${isoOf(u.waitUntil)}` : ''}`);
  return u;
}

/** Before a case that needs low usage: a high stored reading left by an earlier case is reset first (this lane only). */
async function needLowUsage(t) {
  const u = await storedUsage(t);
  if (u.percent < 60 && !(u.waitUntil && u.waitUntil > Date.now())) return;
  t.step(`This account's stored Meta usage is ${u.percent} % (left by an earlier case): reset it first`);
  const after = await settleUsage(t, 'set-up');
  if (after.percent >= 60) t.notPossible(`This account's stored Meta usage stays ${after.percent} % after a reset (left by an earlier case), so the look would not read. Not a meepzo-be result.`);
}

/* ---- missed-comment look ---- */

/**
 * A post watched by the missed-comment look: a live comment automation (unique keyword; `scope: 'any'` when shared)
 * and one comment that reaches it by webhook (the watch starts: comments_next_check_at = +30 min).
 */
async function watchPost(t, { auto, post, label = 'P', back } = {}) {
  const p = post || t.post({ keyword: '' });
  const a = auto || (await makeAutomation(t, { trigger: 'comment', post: p, message: `Here ${uniq(t)}` }));
  const u = t.newUser({ tag: `w${label.toLowerCase()}` });
  t.step(`Post ${label}: @${u.username} comments “${a.keywords[0]}” (it reaches the live automation, so the post is watched)`);
  let r;
  if (back) r = await oldWebhook(t, { type: 'comment', user_id: u.id, post_id: p.id, text: a.keywords[0] }, back);
  else {
    r = await t.act('comment', { user: u, post_id: p.id, text: a.keywords[0] });
    expectActOk(t, r, `The comment on ${label}`);
  }
  const ev = await doneRows(t, [u], 1, { label: `The watch comment on ${label}` });
  const row = await waitWatched(t, p.id, 60_000);
  t.expect(`${label} is watched: app.instagram_media.comments_next_check_at set`, row ? `next check ${isoOf(row.comments_next_check_at)}, last_comment_at ${isoOf(row.last_comment_at)} (${evLine(ev)})` : 'no media row', !!row?.comments_next_check_at);
  return { post: p, auto: a, user: u, row, commentId: r.comment_id };
}

/** When the look will read a post watched now (the next 30-minute sweep after its due time, plus the account spread). */
const lookDueAt = (row) => nextSweepAt(msOf(row?.comments_next_check_at) || Date.now() + 30 * MIN) + 40_000;

/** Waits for the look's B18 call of these posts (after a call id), until a deadline. Returns { calls by post, jobId }. */
async function waitForLook(t, posts, { after, deadline, label = 'the missed-comment look' }) {
  t.step(`Waiting for ${label} (meepzo-be's 30-minute sweep at ${new Date(deadline - 40_000).toISOString().slice(11, 16)} UTC, then the look reads the due posts)`);
  const ids = posts.map((p) => String(p.id || p));
  const end = deadline + 4 * MIN;
  for (;;) {
    const got = Object.fromEntries(ids.map((m) => [m, commentReads(t, m, after)]));
    if (ids.some((m) => got[m].length) || Date.now() >= end) {
      if (ids.some((m) => got[m].length)) await t.sleep(20_000); // the rest of the look (paging, 1 s apart; saving)
      return Object.fromEntries(ids.map((m) => [m, commentReads(t, m, after)]));
    }
    await t.sleep(3000);
  }
}

/** The look's completed log line for this account after a mark. */
function lookLines(t, mark, chaId, msg = 'app.instagram_webhook.missed_comment_look_completed') {
  return readLog(mark, { msg, where: (o) => o.channelAccountPublicId === chaId });
}

/** Text of B18 calls. */
const readText = (calls) => (calls || []).map((c) => `${c.status}${c.status !== 200 ? ` ${String(c.response || '').split('\n\n')[1]?.slice(0, 80) || ''}` : ''}`).join(', ') || 'none';

export default [
  /* ------------------------------------------------------------------ */
  /* order and attempts                                                   */
  /* ------------------------------------------------------------------ */
  {
    ...base,
    id: 'S-INTAKE-01',
    title: 'Account revoked after saving',
    lane: 'own-account',
    restartMode: 'api-alone',
    timeoutMs: 25 * MIN,
    relatedTo: ['S-HOOK-26'],
    async run(t) {
      const u = t.newUser();
      const chaId = await cha(t);
      t.step('One DM (API alone: it waits for the worker)');
      await dmFrom(t, u, 'hi');
      const r0 = await eventsOf(t, [u], { until: (r) => r.length > 0, timeout: 15_000, label: 'Her row before the worker' });
      t.expect('One row, status received', evLine(r0), r0.length === 1 && r0[0].status === 'received');
      t.step('Disconnect the account: DELETE /api/v1/app/social/channel-accounts/{id}');
      const del = await t.meepzo.call('DELETE', `${APP}/social/channel-accounts/${chaId}`);
      let reconnected = false;
      t.onEnd(async () => {
        if (!reconnected) await reconnectAndProve(t, 'Clean-up');
      });
      t.expect('DELETE answers 2xx', `${del.status}`, del.status >= 200 && del.status < 300);
      const st = await t.sql('The channel account after the disconnect', 'SELECT connection_status FROM app.channel_accounts WHERE public_id = $1', [chaId]);
      t.expect('app.channel_accounts.connection_status = revoked', st?.[0]?.connection_status || 'none', st?.[0]?.connection_status === 'revoked');
      const since = t.lastCallId();
      const { rows, started } = await waitWorker(t, [u], 1, 'her DM');
      if (!started) {
        notPossibleIfPassed(t, 'Steps 1–3 checked. Not covered: steps 4–5 need the worker started while this case waits (15 min); it did not start.');
        return;
      }
      t.expect('Her row: skipped, skip_reason = account_disconnected', evLine(rows), rows[0]?.status === 'skipped' && rows[0]?.skip_reason === 'account_disconnected');
      await t.sleep(3000);
      const cs = await contactsOf(t, [u], { label: 'Contacts of her' });
      t.expect('No contact for her', `${cs.length}`, cs.length === 0);
      const runs = (await runsOf(t, [u], 'Automation runs of her')) || [];
      t.expect('No automation run for her', `${runs.length}`, runs.length === 0);
      const g = t.calls({ dir: 'api', user: u, after: since });
      t.expect('The fake\'s call log: no Graph call for her', g.map((c) => c.code).join(', ') || 'none', g.length === 0);
      reconnected = await reconnectAndProve(t, 'Clean-up');
    },
  },
  {
    ...base,
    id: 'S-INTAKE-02',
    title: 'Events per intake job',
    lane: 'any',
    restartMode: 'api-alone',
    timeoutMs: 25 * MIN,
    async run(t) {
      const chaId = await cha(t);
      const users = Array.from({ length: 60 }, () => t.newUser());
      const mark = logMark();
      t.step('60 DMs, each from a different user (API alone: they pile up)');
      for (const [i, u] of users.entries()) await dmFrom(t, u, 'hi', i === 0 || i === 59 ? `DM ${i + 1} of 60` : null);
      const r0 = await eventsOf(t, users, { until: (r) => r.length >= 60, timeout: 30_000, label: '60 rows before the worker' });
      t.expect('60 rows received, intake_group = messages', `${r0.length} rows: ${[...new Set(r0.map((e) => `${e.status}/${e.intake_group}`))].join(', ')}`, r0.length === 60 && r0.every((e) => e.status === 'received' && e.intake_group === 'messages'));
      const { rows, started } = await waitWorker(t, users, 60, 'the 60 DMs');
      if (!started) {
        notPossibleIfPassed(t, 'Steps 1–2 checked. Not covered: steps 3–5 need the worker started while this case waits (15 min); it did not start.');
        return;
      }
      t.expect('All 60 rows end processed', `${rows.filter((e) => e.status === 'processed').length} processed: ${[...new Set(rows.map((e) => e.status))].join(', ')}`, rows.filter((e) => e.status === 'processed').length === 60);
      await t.sleep(3000);
      const jobs = readLog(mark, { msg: 'app.instagram_webhook.intake_job_completed', where: (o) => o.channelAccountPublicId === chaId && String(o.jobId || '').startsWith(`intake-messages-${chaId}`) });
      const sum = (o) => Number(o.processedEventCount || 0) + Number(o.skippedEventCount || 0) + Number(o.failedEventCount || 0);
      const seq = jobs.map((o) => `${o.outcome} ${sum(o)}`);
      t.expect('intake_job_completed: yielded 25, yielded 25, then drained 10', seq.join(' → ') || 'no lines', seq.join('|') === 'yielded 25|yielded 25|drained 10');
      t.log(logText(jobs));
    },
  },
  {
    ...base,
    id: 'S-INTAKE-03',
    title: 'Received order, not Meta time',
    lane: 'any',
    restartMode: 'api-alone',
    timeoutMs: 20 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('DM A with timestamp now');
      const a = await dmFrom(t, u, 'A now');
      await t.sleep(5000);
      t.step('5 s later DM B from her with timestamp 10 min ago');
      const b = await oldWebhook(t, { type: 'dm', user_id: u.id, text: 'B older' }, { minutes: 10 });
      t.expect('DM B answered 200', `${b.status}`, b.status === 200);
      const r0 = await eventsOf(t, [u], { until: (r) => r.length >= 2, timeout: 15_000, label: 'Both rows before the worker' });
      const A0 = r0.find((e) => e.event_key === `message:${a.mid}`);
      const B0 = r0.find((e) => e.event_key === `message:${b.message_id}`);
      t.expect('A has the earlier created_at; B the older occurred_at', A0 && B0 ? `A created ${isoOf(A0.created_at)} occurred ${isoOf(A0.occurred_at)} · B created ${isoOf(B0.created_at)} occurred ${isoOf(B0.occurred_at)}` : evLine(r0), !!A0 && !!B0 && msOf(A0.created_at) < msOf(B0.created_at) && msOf(B0.occurred_at) < msOf(A0.occurred_at));
      const { rows, started } = await waitWorker(t, [u], 2, 'A and B');
      if (!started) {
        notPossibleIfPassed(t, 'Steps 1–2 checked. Not covered: steps 3–4 need the worker started while this case waits (15 min); it did not start.');
        return;
      }
      const A = rows.find((e) => e.event_key === `message:${a.mid}`);
      const B = rows.find((e) => e.event_key === `message:${b.message_id}`);
      t.expect("A's processed_at is before B's", A && B ? `A ${isoOf(A.processed_at)} · B ${isoOf(B.processed_at)}` : evLine(rows), !!A?.processed_at && !!B?.processed_at && msOf(A.processed_at) <= msOf(B.processed_at));
    },
  },
  {
    ...base,
    id: 'S-INTAKE-04',
    title: 'One conversation stays in order',
    lane: 'alone',
    restartMode: 'api-alone',
    needs: ['db_row_change'],
    timeoutMs: 30 * MIN,
    async run(t) {
      t.note = 'Needs the test copy with FAIR_SENDING_ENABLED=true AND the API alone first (without fair sending, meepzo-be picks the account head and the leased a1 holds back Ben too).';
      const anya = t.newUser({ tag: 'anya' });
      const ben = t.newUser({ tag: 'ben' });
      t.step('Anya DMs a1, then a2; Ben DMs b1 (API alone: they wait)');
      const a1 = await dmFrom(t, anya, 'a1');
      const a2 = await dmFrom(t, anya, 'a2');
      const b1 = await dmFrom(t, ben, 'b1');
      const r0 = await eventsOf(t, [anya, ben], { until: (r) => r.length >= 3, timeout: 15_000, label: 'The 3 rows before the worker' });
      t.expect('3 rows received', evLine(r0), r0.length === 3 && r0.every((e) => e.status === 'received'));
      const A1 = r0.find((e) => e.event_key === `message:${a1.mid}`);
      if (!A1) t.must('a1 row found', evLine(r0), false);
      t.step('Give a1 a live lease (owner login on magnozy_ti; put back at the end)');
      const db = await openOwnerSession(t, { label: 'a1 lease' });
      const old = (await db.query('SELECT last_attempted_at, status FROM app.instagram_webhook_events WHERE public_id = $1', [A1.public_id])).rows[0];
      const set = (await db.query("UPDATE app.instagram_webhook_events SET last_attempted_at = now() WHERE public_id = $1 AND status = 'received' RETURNING last_attempted_at", [A1.public_id])).rows[0];
      t.onEnd(async () => {
        // Put the old value back only while the row still has our value (intake did not claim it since).
        const r = await db.query('UPDATE app.instagram_webhook_events SET last_attempted_at = $2 WHERE public_id = $1 AND last_attempted_at = $3 RETURNING public_id', [A1.public_id, old?.last_attempted_at ?? null, set?.last_attempted_at]);
        t.log(`a1 lease put back: ${r.rowCount ? 'yes' : 'not needed (intake claimed it since)'}`);
      });
      t.expect('a1 has a live lease (last_attempted_at = now)', `${old?.last_attempted_at ?? 'NULL'} → ${set?.last_attempted_at ?? 'not set'}`, !!set);
      const w = await waitWorker(t, [ben], 1, "Ben's b1");
      if (!w.started) {
        notPossibleIfPassed(t, 'Steps 1–2 checked. Not covered: steps 3–5 need the worker started while this case waits (15 min); it did not start.');
        return;
      }
      await t.sleep(20_000);
      const r1 = await eventsOf(t, [anya, ben], { label: 'The 3 rows 20 s after b1' });
      const s = (mid) => r1.find((e) => e.event_key === `message:${mid}`)?.status;
      t.expect('b1 processed; a1 and a2 still received', `b1 ${s(b1.mid)}, a1 ${s(a1.mid)}, a2 ${s(a2.mid)}`, s(b1.mid) === 'processed' && s(a1.mid) === 'received' && s(a2.mid) === 'received');
      t.step('After the 5-min lease the every-minute pick-up adds intake again');
      const r2 = await eventsOf(t, [anya], { until: allDone(2), timeout: 8 * MIN, label: "Anya's rows after the lease" });
      const A = r2.find((e) => e.event_key === `message:${a1.mid}`);
      const B = r2.find((e) => e.event_key === `message:${a2.mid}`);
      t.expect("a1 then a2 end processed (a1's processed_at first)", `a1 ${A?.status} ${isoOf(A?.processed_at)} · a2 ${B?.status} ${isoOf(B?.processed_at)}`, A?.status === 'processed' && B?.status === 'processed' && msOf(A.processed_at) <= msOf(B.processed_at));
    },
  },
  {
    ...base,
    id: 'S-INTAKE-05',
    title: 'Attempts used up',
    lane: 'alone',
    needs: ['db_row_change'],
    timeoutMs: 25 * MIN,
    async run(t) {
      const anya = t.newUser({ tag: 'anya' });
      await dmFrom(t, anya, 'hi');
      await doneRows(t, [anya], 1, { label: 'Her first DM' });
      const c = (await contactsOf(t, [anya], { until: (r) => r.length > 0, label: 'Her contact' }))[0];
      t.must('She has a contact', c ? c.public_id : 'none', !!c);
      t.step('Keep a lock on her contact (owner login: BEGIN; SELECT … FOR UPDATE)');
      const db = await openOwnerSession(t, { label: 'contact lock' });
      await db.query('BEGIN');
      let open = true;
      const rollback = async () => {
        if (!open) return;
        open = false;
        await db.query('ROLLBACK').catch(() => {});
        t.log('lock released (ROLLBACK)');
      };
      t.onEnd(rollback);
      try {
        const lk = await db.query('SELECT id FROM app.contacts WHERE id = $1 FOR UPDATE', [c.id]);
        t.expect('The lock is held on her contact', `${lk.rowCount} row`, lk.rowCount === 1);
        const mark = logMark();
        t.step('A new DM from her; watching attempt_count go 1 → 5');
        const d = await dmFrom(t, anya, 'second');
        const key = `message:${d.mid}`;
        const seen = new Set();
        const rows = await pollRows(
          t,
          'SELECT public_id, status, attempt_count, error_message, next_attempt_at, processed_at FROM app.instagram_webhook_events WHERE instagram_user_id = $1 AND event_key = $2',
          [String(t.accountUserId), key],
          (r) => {
            if (r[0]) seen.add(Number(r[0].attempt_count));
            return r[0]?.status === 'failed';
          },
          20 * MIN,
          1000,
        );
        const e = rows?.[0];
        t.log(`attempt_count seen: ${[...seen].sort((x, y) => x - y).join(', ')}`);
        t.expect('After the 5th try: status failed, attempt_count 5', e ? `${e.status}, attempt_count ${e.attempt_count}` : 'no row', e?.status === 'failed' && Number(e.attempt_count) === 5);
        t.expect('next_attempt_at ≈ processed_at + 60 min', e ? `${isoOf(e.processed_at)} → ${isoOf(e.next_attempt_at)}` : 'no row', !!e?.next_attempt_at && !!e?.processed_at && Math.abs(msOf(e.next_attempt_at) - msOf(e.processed_at) - HOUR) < 2 * MIN);
        t.expect("error_message is that try's own error (not processing_attempts_exhausted)", e?.error_message || 'NULL', !!e?.error_message && e.error_message !== 'processing_attempts_exhausted');
        await expectLog(t, 'Log app.instagram_webhook.event_lock_retry', mark, { msg: 'app.instagram_webhook.event_lock_retry' }, { timeout: 2000 });
        await expectLog(t, 'Log app.instagram_webhook.event_retry_scheduled', mark, { msg: 'app.instagram_webhook.event_retry_scheduled' }, { timeout: 2000 });
        await expectLog(t, 'Log app.instagram_webhook.event_failed', mark, { msg: 'app.instagram_webhook.event_failed' }, { timeout: 5000 });
      } finally {
        await rollback();
      }
    },
  },
  {
    ...base,
    id: 'S-INTAKE-06',
    title: 'Errored event retried while young',
    lane: 'alone',
    needs: ['db_row_change'],
    timeoutMs: 40 * MIN,
    relatedTo: ['S-INTAKE-05'],
    async run(t) {
      const anya = t.newUser({ tag: 'anya' });
      await dmFrom(t, anya, 'hi');
      await doneRows(t, [anya], 1, { label: 'Her first DM' });
      const c = (await contactsOf(t, [anya], { until: (r) => r.length > 0, label: 'Her contact' }))[0];
      t.must('She has a contact', c ? c.public_id : 'none', !!c);
      const db = await openOwnerSession(t, { label: 'lock + retry time' });
      await db.query('BEGIN');
      let open = true;
      const rollback = async () => {
        if (!open) return;
        open = false;
        await db.query('ROLLBACK').catch(() => {});
      };
      t.onEnd(rollback);
      const sel = 'SELECT public_id, event_key, status, attempt_count, error_message, last_attempted_at, next_attempt_at, processed_at FROM app.instagram_webhook_events WHERE instagram_user_id = $1 AND event_key = ANY($2) ORDER BY id';
      let E1;
      let E2;
      try {
        await db.query('SELECT id FROM app.contacts WHERE id = $1 FOR UPDATE', [c.id]);
        t.step('E1: a normal DM; E2: a DM 7 days + 1 h old — both fail 5 times on the locked contact');
        const d1 = await dmFrom(t, anya, 'E1');
        const d2 = await oldWebhook(t, { type: 'dm', user_id: anya.id, text: 'E2 old' }, { days: 7, hours: 1 });
        t.expect('E2 answered 200', `${d2.status}`, d2.status === 200);
        const keys = [`message:${d1.mid}`, `message:${d2.message_id}`];
        const rows = await pollRows(t, sel, [String(t.accountUserId), keys], (r) => r.length === 2 && r.every((e) => e.status === 'failed'), 30 * MIN, 2000);
        E1 = rows?.find((e) => e.event_key === keys[0]);
        E2 = rows?.find((e) => e.event_key === keys[1]);
        t.must('Both end failed', `E1 ${E1?.status}/${E1?.attempt_count}, E2 ${E2?.status}/${E2?.attempt_count}`, E1?.status === 'failed' && E2?.status === 'failed');
      } finally {
        await rollback();
      }
      t.step('Make both due: next_attempt_at = now() - 1 minute (put back at the end if still ours)');
      const due = (await db.query("UPDATE app.instagram_webhook_events SET next_attempt_at = now() - interval '1 minute' WHERE public_id = ANY($1) AND status = 'failed' RETURNING public_id, next_attempt_at", [[E1.public_id, E2.public_id]])).rows;
      t.onEnd(async () => {
        for (const [e, d] of [
          [E1, due.find((x) => x.public_id === E1.public_id)],
          [E2, due.find((x) => x.public_id === E2.public_id)],
        ]) {
          if (!d) continue;
          await db.query("UPDATE app.instagram_webhook_events SET next_attempt_at = $2 WHERE public_id = $1 AND status = 'failed' AND next_attempt_at = $3", [e.public_id, e.next_attempt_at, d.next_attempt_at]).catch(() => {});
        }
      });
      t.expect('Both made due', `${due.length} row(s)`, due.length === 2);
      const mark = logMark();
      let sawReceived = null;
      const after = await pollRows(
        t,
        sel,
        [String(t.accountUserId), [E1.event_key, E2.event_key]],
        (r) => {
          const e1 = r.find((e) => e.public_id === E1.public_id);
          if (e1?.status === 'received' && !sawReceived) sawReceived = e1;
          const e2 = r.find((e) => e.public_id === E2.public_id);
          return e1?.status === 'processed' && e2?.next_attempt_at === null;
        },
        3 * MIN,
        300,
      );
      const e1 = after?.find((e) => e.public_id === E1.public_id);
      const e2 = after?.find((e) => e.public_id === E2.public_id);
      if (sawReceived) t.expect('E1 back to received: attempt_count 0, error / last try / next try / processed empty', JSON.stringify(sawReceived), Number(sawReceived.attempt_count) === 0 && !sawReceived.error_message && !sawReceived.last_attempted_at && !sawReceived.next_attempt_at && !sawReceived.processed_at);
      else t.log('E1 was taken in too fast to see it received (polled every 300 ms); its end state is checked.');
      t.expect('E1 then taken in: processed', e1 ? `${e1.status}, attempt_count ${e1.attempt_count}, error ${e1.error_message ?? 'NULL'}` : 'no row', e1?.status === 'processed');
      t.expect('E2 stays failed with next_attempt_at empty (never tried again)', e2 ? `${e2.status}, next_attempt_at ${isoOf(e2.next_attempt_at)}` : 'no row', e2?.status === 'failed' && e2.next_attempt_at === null);
      await expectLog(t, 'Log app.instagram_webhook.reclaim_completed: retriedEventCount ≥ 1 and endedRetryCount ≥ 1', mark, { msg: 'app.instagram_webhook.reclaim_completed' }, { test: (o) => Number(o.retriedEventCount) >= 1 && Number(o.endedRetryCount) >= 1, timeout: 5000 });
    },
  },
  {
    ...base,
    id: 'S-INTAKE-07',
    title: 'Waiting comment job is raised',
    lane: 'alone',
    restartMode: 'worker-concurrency-1',
    timeoutMs: 45 * MIN,
    async run(t) {
      t.note = 'Needs the worker started with WORKER_CONCURRENCY_INSTAGRAM=1 (no restart mode for it yet).';
      const post = t.post({ keyword: '' });
      const mark = logMark();
      t.step('A steady stream of DMs from many users keeps intake busy');
      // 15 Dec: one sender (a DM every ~0.3 s) did not keep intake busy: the comment job ran after 55 s, before the
      // 2-minute raise. Four senders side by side keep DM jobs waiting (the list's "steady stream ... keeps intake
      // busy"); they stop once the raise is logged or the check window ends. Each DM is from a new person (no flood).
      let stop = false;
      let sentDms = 0;
      const sender = async () => {
        while (!stop && sentDms < 1200) {
          sentDms += 1;
          await t.act('dm', { user: t.newUser({ tag: 's' }), text: 'hi' }).catch(() => {});
          await t.sleep(100);
        }
      };
      const stream = Promise.all([sender(), sender(), sender(), sender()]);
      try {
        await t.sleep(10_000);
        const u = t.newUser({ tag: 'c' });
        t.step('One comment while the DMs flow');
        const cr = await t.act('comment', { user: u, post_id: post.id, text: `hello ${uniq(t, 'c')}` });
        expectActOk(t, cr, 'The comment');
        const j = await intakeJob(t, 'comments');
        const h = j.jobId ? await taskJob(t, j.jobId, 'instagram-webhook') : null;
        t.expect('The intake-comments job waits at priority 5', h ? `${j.jobId} priority ${h.priority}` : `no waiting job (${j.error || ''})`, h?.priority === 5);
        const lines = await (async () => {
          const end = Date.now() + 5 * MIN;
          while (Date.now() < end) {
            const l = readLog(mark, { msg: 'app.instagram_webhook.comment_intake_raised' });
            if (l.length) {
              stop = true;
              return l;
            }
            await t.sleep(3000);
          }
          return [];
        })();
        t.log(`DM stream: ${sentDms} DMs sent by 4 senders`);
        t.expect('Log app.instagram_webhook.comment_intake_raised with waitedSeconds ≥ 120', logText(lines), lines.some((o) => Number(o.waitedSeconds) >= 120));
        const h2 = j.jobId ? await taskJob(t, j.jobId, 'instagram-webhook') : null;
        t.expect('The job is now priority 1', h2 ? `priority ${h2.priority}` : 'job gone', h2?.priority === 1 || (h2 && !h2.exists && lines.length > 0));
      } finally {
        stop = true;
        await stream;
      }
      // Steps 4–5 (flood), 15 Dec (goal: run every test that can run): the list's "bulk run with 600 commenters", with
      // the one worker kept busy by DMs. meepzo-be's DM intake job takes 25 events a turn and adds its follow-up at
      // priority 1, so while DM events wait the comment jobs starve, as in a steady stream. DMs are topped up so about
      // 250 DM events wait; each DM and each comment is from a new person (no flood rule per person).
      if (t.stopped) return;
      const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
      const prefix = t.env.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
      const waitingOf = async (group) => {
        const r = await readOnlySql(
          "SELECT count(*)::int AS n FROM app.instagram_webhook_events e JOIN app.channel_accounts ca ON ca.id = e.channel_account_id WHERE ca.public_id = $1 AND e.intake_group = $2 AND e.status IN ('received', 'queued')",
          [cha, group],
        );
        return r.rows ? Number(r.rows[0]?.n || 0) : null;
      };
      let busy = true;
      let flowDms = 0;
      const keepBusy = (async () => {
        while (busy && !t.stopped) {
          const w = await waitingOf('messages');
          if (w != null && w < 250) {
            await Promise.all(
              Array.from({ length: 4 }, async () => {
                for (let k = 0; k < 10 && busy; k++) {
                  flowDms += 1;
                  await t.act('dm', { user: t.newUser({ tag: 'f' }), text: 'hi' }).catch(() => {});
                }
              }),
            );
          } else await t.sleep(1000);
        }
      })();
      try {
        t.step('Step 4: 600 people comment on the post (a bulk run of 600 commenters) while DMs keep intake busy');
        let sentC = 0;
        await Promise.all(
          Array.from({ length: 4 }, async () => {
            while (sentC < 600 && !t.stopped) {
              sentC += 1;
              await t.act('comment', { user: t.newUser({ tag: 'k' }), post_id: post.id, text: `hello ${uniq(t, 'k')}` }).catch(() => {});
            }
          }),
        );
        const waitingC = await waitingOf('comments');
        t.must('Step 4: more than 500 comments wait for this account', `${sentC} comments sent; ${waitingC} waiting (app.instagram_webhook_events received/queued)`, waitingC > 500);
        const commentJobs = async () => {
          const out = [];
          for (const sfx of ['', '-1', '-2', '-3']) {
            const g = await redisRead(t, ['GET', `${prefix}bull:instagram-webhook:de:intake-comments-${cha}${sfx}`]);
            const id = g.text && g.text !== '(nil)' ? g.text.replace(/^"|"$/g, '') : null;
            if (!id) continue;
            const h = await taskJob(t, id, 'instagram-webhook');
            if (h.exists) out.push({ id, priority: h.priority, processedOn: h.processedOn, finishedOn: h.finishedOn });
          }
          return out;
        };
        let low = [];
        const lowEnd = Date.now() + 8 * MIN;
        while (Date.now() < lowEnd && !t.stopped) {
          const js = await commentJobs();
          low = js.filter((j) => j.priority === 10 && !j.processedOn && !j.finishedOn);
          if (low.length) break;
          await t.sleep(5000);
        }
        const waitingC2 = await waitingOf('comments');
        t.expect('Step 4: a comment job that took its 25 added its follow-ups at priority 10', low.length ? `${low.length} waiting at priority 10: ${low.map((j) => j.id).join(', ')}; ${waitingC2} comments still waiting` : 'no comment job at priority 10', low.length > 0);
        if (!low.length) return;
        t.step('Step 5: after over 10 min at priority 10, the every-minute pick-up moves them to the tail of priority 1');
        const ids = new Set(low.map((j) => j.id));
        let raised = [];
        const raiseEnd = Date.now() + 14 * MIN;
        while (Date.now() < raiseEnd && !t.stopped) {
          raised = readLog(mark, { msg: 'app.instagram_webhook.comment_intake_raised' }).filter((o) => ids.has(o.jobId));
          if (raised.length) break;
          await t.sleep(5000);
        }
        t.log(`DM top-up: ${flowDms} DMs sent while the comments waited`);
        t.expect('Step 5: log app.instagram_webhook.comment_intake_raised for a priority-10 comment job with waitedSeconds ≥ 600', logText(raised), raised.some((o) => Number(o.waitedSeconds) >= 600));
        const r0 = raised[0];
        const after = r0 ? await taskJob(t, r0.jobId, 'instagram-webhook') : null;
        const dmJob = await intakeJob(t, 'messages');
        const zs = async (id) => {
          const z = await redisRead(t, ['ZSCORE', `${prefix}bull:instagram-webhook:prioritized`, id]);
          return z.text && z.text !== '(nil)' ? Number(z.text.replace(/^"|"$/g, '')) : null;
        };
        const sc = r0 ? await zs(r0.jobId) : null;
        const dmSc = dmJob.jobId ? await zs(dmJob.jobId) : null;
        t.log(`Queue order (prioritized scores): raised comment job ${sc ?? 'not waiting'}, waiting DM job ${dmSc ?? 'none'}`);
        t.expect('Step 5: that job is now priority 1 (Expect: moved to priority 1)', after ? `priority ${after.priority}${after.exists ? '' : ' (job gone: taken after the raise)'}` : 'no raised job', !!after && (after.priority === 1 || (!after.exists && raised.length > 0)));
      } finally {
        busy = false;
        await keepBusy;
      }
    },
  },

  /* ------------------------------------------------------------------ */
  /* flood                                                                */
  /* ------------------------------------------------------------------ */
  {
    ...base,
    id: 'S-INTAKE-08',
    title: '21st DM in a minute is flood',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-CONT-20'],
    async run(t) {
      const a = await makeAutomation(t, { trigger: 'dm_keyword', message: `Here ${uniq(t)}` });
      useSettings(t, a, 'a live DM keyword automation; only the 21st DM carries its keyword');
      const u = t.newUser();
      t.step('21 DMs from her within 50 s (the 21st is the automation keyword)');
      const t0 = Date.now();
      const sent = [];
      for (let i = 1; i <= 21; i++) sent.push(await dmFrom(t, u, i === 21 ? a.keywords[0] : `msg ${i} ${uniq(t, 'f')}`, i === 1 || i === 21 ? `DM ${i}` : null));
      t.expect('21 DMs sent within 50 s', `${Math.round((Date.now() - t0) / 100) / 10} s`, Date.now() - t0 < 50_000);
      const rows = await doneRows(t, [u], 21, { label: 'Her 21 rows' });
      expectDone(t, rows, 21);
      const byMid = (m) => rows.find((e) => e.event_key === `message:${m}`);
      const first20 = sent.slice(0, 20).map((s) => byMid(s.mid));
      t.expect('The first 20 have no flood', first20.map((e) => (e ? `${e.status}${e.skip_reason ? `/${e.skip_reason}` : ''}` : 'missing')).join(', '), first20.every((e) => e && e.skip_reason !== 'flood'));
      const last = byMid(sent[20].mid);
      t.expect('The 21st is skipped, skip_reason = flood', last ? `${last.status}/${last.skip_reason}` : 'no row', last?.status === 'skipped' && last.skip_reason === 'flood');
      const cs = await contactsOf(t, [u], { label: 'Her contact' });
      t.expect('Her contact exists', `${cs.length}`, cs.length === 1);
      const act = (await activitiesOf(t, [u], { label: 'Her activity row' }))[0];
      t.expect("last_message_received_at = the 21st DM's time", act ? `${isoOf(act.last_message_received_at)} (21st ${isoOf(sent[20].at)})` : 'no row', !!act && sameTime(act.last_message_received_at, sent[20].at));
      const msgs = await t.sql('Her inbox messages (app.instagram_conversation_messages)', 'SELECT count(*)::int AS n FROM app.instagram_conversation_messages m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id WHERE ca.provider_account_id = $1 AND m.meta_message_id = ANY($2)', [String(t.accountUserId), sent.map((s) => s.mid)]);
      t.expect('The inbox holds all 21 messages', `${msgs?.[0]?.n ?? 'query failed'}`, Number(msgs?.[0]?.n) === 21);
      await t.sleep(3000);
      const runs = (await runsOf(t, [u], 'Automation runs of her')) || [];
      t.expect('No automation run (the 21st carried the keyword but was flood)', runs.map((r) => r.status).join(', ') || 'none', runs.length === 0);
    },
  },
  {
    ...base,
    id: 'S-INTAKE-09',
    title: '20 DMs in a minute is not flood',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      const chaId = await cha(t);
      t.step('Exactly 20 DMs from her within 50 s');
      const t0 = Date.now();
      for (let i = 1; i <= 20; i++) await dmFrom(t, u, `msg ${i} ${uniq(t, 'f')}`, i === 1 || i === 20 ? `DM ${i}` : null);
      t.expect('20 DMs sent within 50 s', `${Math.round((Date.now() - t0) / 100) / 10} s`, Date.now() - t0 < 50_000);
      const rows = await doneRows(t, [u], 20, { label: 'Her 20 rows' });
      expectDone(t, rows, 20);
      t.expect('No row has skip_reason = flood', evLine(floods(rows)), floods(rows).length === 0);
      const path = `${APP}/social/instagram/webhook-events?channel_account_id=${encodeURIComponent(chaId)}&status=skipped&event_kind=message`;
      let r = await t.meepzo.call('GET', path);
      let first = '';
      if (r.status >= 500) {
        // 14 Dec: one 500 = statement timeout (SQLSTATE 57014) while four batches ran at once; the same GET a minute later
        // answered 200. Ask once more and show both answers.
        first = `first answer ${r.status}, asked again: `;
        t.log(`webhook-events list answered ${r.status}; asking once more in 5 s`);
        await t.sleep(5000);
        r = await t.meepzo.call('GET', path);
      }
      const mine = listItems(r).filter((e) => e.contact_instagram_user_id === String(u.id));
      t.expect('GET …/webhook-events?status=skipped&event_kind=message: none of hers with flood', `${first}${r.status}: ${mine.map((e) => e.skip_reason).join(', ') || 'none of hers'}`, r.status === 200 && !mine.some((e) => e.skip_reason === 'flood'));
    },
  },
  {
    ...base,
    id: 'S-INTAKE-10',
    title: 'Comments, echoes and unsends never flood',
    lane: 'any',
    timeoutMs: 10 * MIN,
    async run(t) {
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      t.step('She DMs "price" first, so the app has a message to read (the read receipts point at it)');
      const { message } = await appDmTo(t, u);
      const tPrice = Date.now();
      t.step('30 comments from her on one post within 1 min');
      const t0 = Date.now();
      for (let i = 1; i <= 30; i++) {
        const r = await t.act('comment', { user: u, post_id: post.id, text: `c${i} ${uniq(t, 'c')}` });
        if (i === 1 || i === 30) expectActOk(t, r, `Comment ${i}`);
      }
      t.expect('30 comments within 1 min', `${Math.round((Date.now() - t0) / 100) / 10} s`, Date.now() - t0 < 60_000);
      const cRows = await doneRows(t, [u], 31, { label: 'Her rows after the comments' });
      const comments = cRows.filter((e) => e.event_kind === 'comment');
      t.expect('None of the 30 comment rows is flood', `${comments.length} comments: ${evLine(floods(comments))}`, comments.length === 30 && floods(comments).length === 0);
      const wait = tPrice + 65_000 - Date.now();
      if (wait > 0) {
        t.step(`A new minute: waiting ${Math.round(wait / 1000)} s so the "price" DM leaves her 1-minute window`);
        await t.sleep(wait);
      }
      t.step('19 DMs, 5 edits, 5 read receipts and 3 unsends, then DM 20');
      const dms = [];
      for (let i = 1; i <= 19; i++) dms.push(await dmFrom(t, u, `m${i} ${uniq(t, 'f')}`, i === 1 ? 'DM 1' : null));
      for (let i = 0; i < 5; i++) expectActOk(t, await t.act('custom_item', { user: u, messaging: { message_edit: { mid: dms[i].mid, text: `edited ${i}`, num_edit: 1 } } }), `Edit ${i + 1}`);
      for (let i = 0; i < 5; i++) {
        await t.sleep(5);
        expectActOk(t, await t.act('custom_item', { user: u, messaging: { read: { mid: message.id } } }), `Read ${i + 1}`);
      }
      for (let i = 5; i < 8; i++) expectActOk(t, await t.act('custom_item', { user: u, messaging: { message: { mid: dms[i].mid, is_deleted: true } } }), `Unsend ${i - 4}`);
      const d20 = await dmFrom(t, u, `m20 ${uniq(t, 'f')}`, 'DM 20');
      const t20 = Date.now();
      const all = await eventsOf(t, [u], { until: (r) => r.filter(DONE).length >= r.length && r.some((e) => e.event_key === `message:${d20.mid}`), timeout: 60_000, label: 'Her rows after DM 20' });
      const kinds = {};
      for (const e of all.filter((x) => msOf(x.created_at) >= tPrice + 60_000)) kinds[e.event_kind] = (kinds[e.event_kind] || 0) + 1;
      t.log(`rows in the new minute by kind: ${JSON.stringify(kinds)}`);
      const r20 = all.find((e) => e.event_key === `message:${d20.mid}`);
      t.expect('DM 20 has no flood (edit, seen and unsent rows are not counted)', r20 ? `${r20.status}${r20.skip_reason ? `/${r20.skip_reason}` : ''} (kinds: ${JSON.stringify(kinds)})` : 'no row', !!r20 && r20.skip_reason !== 'flood');
      t.step('Control: DM 21 (her window is now full), then an owner DM echo and an unsend');
      const d21 = await dmFrom(t, u, `m21 ${uniq(t, 'f')}`, 'DM 21');
      const ow = await t.act('owner_dm', { user: u, text: `owner ${uniq(t, 'o')}` });
      expectActOk(t, ow, 'The owner DM echo');
      const un = await t.act('custom_item', { user: u, messaging: { message: { mid: dms[8].mid, is_deleted: true } } });
      expectActOk(t, un, 'The last unsend');
      t.expect('All of it within the minute of DM 20', `${Math.round((Date.now() - t20) / 100) / 10} s after DM 20`, Date.now() - t20 < 30_000);
      const fin = await eventsOf(t, [u], { until: (r) => r.every(DONE) && r.some((e) => e.event_key === `message:${d21.mid}`) && r.filter((e) => msOf(e.created_at) > t20 && e.event_kind !== 'message').length >= 2, timeout: 60_000, label: 'Her rows after the control' });
      const r21 = fin.find((e) => e.event_key === `message:${d21.mid}`);
      t.expect('Control: DM 21 is flood (21 counted DMs in her minute)', r21 ? `${r21.status}/${r21.skip_reason}` : 'no row', r21?.skip_reason === 'flood');
      const echoes = fin.filter((e) => msOf(e.created_at) > t20 && ['echo', 'unsent', 'unsend'].includes(e.event_kind));
      t.expect('The owner DM echo and the unsend are not flood themselves', evLine(echoes), echoes.some((e) => e.event_kind === 'echo') && echoes.some((e) => ['unsent', 'unsend'].includes(e.event_kind)) && echoes.every(DONE) && floods(echoes).length === 0);
    },
  },
  {
    ...base,
    id: 'S-INTAKE-11',
    title: 'Flood uses receive time',
    lane: 'any',
    restartMode: 'api-alone',
    timeoutMs: 25 * MIN,
    relatedTo: ['S-INTAKE-08'],
    async run(t) {
      const u = t.newUser();
      t.step('25 DMs from her, 5 per minute, over 5 min (API alone: they wait)');
      for (let i = 1; i <= 25; i++) {
        await dmFrom(t, u, `msg ${i} ${uniq(t, 'f')}`, i === 1 || i === 25 ? `DM ${i}` : null);
        if (i < 25) await t.sleep(12_000);
      }
      const r0 = await eventsOf(t, [u], { until: (r) => r.length >= 25, timeout: 15_000, label: 'Her 25 rows before the worker' });
      t.expect('25 rows received', `${r0.length}: ${[...new Set(r0.map((e) => e.status))].join(', ')}`, r0.length === 25 && r0.every((e) => e.status === 'received'));
      const { rows, started } = await waitWorker(t, [u], 25, 'her 25 DMs');
      if (!started) {
        notPossibleIfPassed(t, 'Step 1 checked. Not covered: steps 2–3 need the worker started while this case waits (15 min); it did not start.');
        return;
      }
      t.expect('No row has skip_reason = flood', evLine(floods(rows)), floods(rows).length === 0);
    },
  },

  /* ------------------------------------------------------------------ */
  /* late and old events                                                  */
  /* ------------------------------------------------------------------ */
  {
    ...base,
    id: 'S-INTAKE-12',
    title: "Late comment gets Meta's time",
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      await t.fakeApi('POST', '/test/usage', { mode: 'off' });
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      const metaAt = Date.now() - 90 * MIN;
      t.setSwitch('custom', { target: 'B19', user: u, custom: { status: 200, body: JSON.stringify({ timestamp: new Date(metaAt).toISOString() }) } });
      t.log(`GET /{comment-id}?fields=timestamp for her comments answers ${new Date(metaAt).toISOString()} (90 min ago)`);
      t.step('POST /test/old-webhook: her comment whose time is 2 h ago');
      const o = await oldWebhook(t, { type: 'comment', user_id: u.id, post_id: post.id, text: `late ${uniq(t, 'c')}` }, { hours: 2 });
      t.expect('The late comment answered 200', `${o.status}`, o.status === 200);
      const rows = await doneRows(t, [u], 1, { label: 'Her comment row' });
      const ev = rows.find((e) => e.event_key === `comment:${o.comment_id}`);
      const b19 = t.calls({ code: 'B19', user: u });
      t.expect('The fake\'s call log: one GET /{comment-id}?fields=timestamp', b19.map((c) => `${c.status} ${String(c.request || '').split('\n')[0].replace(/&appsecret_proof=[^&\s]+/, '').slice(0, 120)}`).join(' · ') || 'none', b19.length === 1 && String(b19[0].request || '').includes(o.comment_id) && /fields=timestamp/.test(String(b19[0].request || '')));
      const ic = await t.sql('Her comment (app.instagram_comments)', 'SELECT ic.commented_at FROM app.instagram_comments ic WHERE ic.instagram_comment_id = $1', [o.comment_id]);
      const act = (await activitiesOf(t, [u], { label: 'Her activity row' }))[0];
      t.expect("commented_at and last_message_received_at = Meta's time (90 min ago)", `commented_at ${isoOf(ic?.[0]?.commented_at)}, last ${isoOf(act?.last_message_received_at)} (Meta ${isoOf(metaAt)})`, sameTime(ic?.[0]?.commented_at, metaAt, 1000) && sameTime(act?.last_message_received_at, metaAt, 1000));
      t.expect("The event row keeps its webhook occurred_at (2 h ago)", ev ? `${isoOf(ev.occurred_at)} (webhook ${isoOf(o.at)})` : evLine(rows), !!ev && sameTime(ev.occurred_at, o.at, 1000));
      t.step('Another comment only 50 min late');
      const o2 = await oldWebhook(t, { type: 'comment', user_id: u.id, post_id: post.id, text: `less late ${uniq(t, 'c')}` }, { minutes: 50 });
      t.expect('The 50-min-late comment answered 200', `${o2.status}`, o2.status === 200);
      await doneRows(t, [u], 2, { label: 'Her rows after the 2nd comment' });
      const b19b = t.calls({ code: 'B19', user: u }).filter((c) => String(c.request || '').includes(o2.comment_id));
      t.expect('No ?fields=timestamp call for the 50-min-late comment', `${b19b.length} call(s)`, b19b.length === 0);
    },
  },
  {
    ...base,
    id: 'S-INTAKE-13',
    title: 'Late comment time read fails open',
    lane: 'alone',
    timeoutMs: 30 * MIN,
    relatedTo: ['S-INTAKE-12'],
    async run(t) {
      const chaId = await cha(t);
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      t.setSwitch('down', { target: 'B19', user: u });
      t.log('GET /{comment-id}?fields=timestamp for her comments answers 500 once');
      const mark = logMark();
      t.step('Her comment 2 h late (the time read errors)');
      const o = await oldWebhook(t, { type: 'comment', user_id: u.id, post_id: post.id, text: `late ${uniq(t, 'c')}` }, { hours: 2 });
      t.expect('The late comment answered 200', `${o.status}`, o.status === 200);
      const rows = await doneRows(t, [u], 1, { label: 'Her comment row' });
      const ev = rows.find((e) => e.event_key === `comment:${o.comment_id}`);
      t.expect('The event is processed', evLine(rows), ev?.status === 'processed');
      t.expect('The time read was tried (500)', t.calls({ code: 'B19', user: u }).map((c) => c.status).join(', ') || 'none', t.calls({ code: 'B19', user: u }).some((c) => c.status === 500));
      await expectLog(t, 'Log app.instagram_webhook.comment_time_read_failed', mark, { msg: 'app.instagram_webhook.comment_time_read_failed', where: (o2) => !o2.channelAccountPublicId || o2.channelAccountPublicId === chaId }, { timeout: 5000 });
      const ic = await t.sql('Her comment (app.instagram_comments)', 'SELECT ic.commented_at FROM app.instagram_comments ic WHERE ic.instagram_comment_id = $1', [o.comment_id]);
      const act = (await activitiesOf(t, [u], { label: 'Her activity row' }))[0];
      t.expect("Her times use the webhook's time", `commented_at ${isoOf(ic?.[0]?.commented_at)}, last ${isoOf(act?.last_message_received_at)} (webhook ${isoOf(o.at)})`, sameTime(ic?.[0]?.commented_at, o.at, 1000) && sameTime(act?.last_message_received_at, o.at, 1000));
      t.step('Usage 96 % (recorded by meepzo-be on one Graph call), then another late comment');
      // Meta names a 1-minute wait (regain_min 1), not the default 15: the account is held only 1 min. At the end
      // the case waits for that wait to pass, resets the usage and checks it (no leak to the next case on this lane).
      t.onEnd(() => settleUsage(t));
      const rec = await recordUsage(t, 96, 'usage 96', { regain_min: 1 });
      t.must('meepzo-be saw a Graph answer with usage 96 %', rec ? 'yes' : 'no Graph call', rec);
      const since = t.lastCallId();
      const o2 = await oldWebhook(t, { type: 'comment', user_id: u.id, post_id: post.id, text: `late again ${uniq(t, 'c')}` }, { hours: 2 });
      t.expect('The 2nd late comment answered 200', `${o2.status}`, o2.status === 200);
      const rows2 = await doneRows(t, [u], 2, { label: 'Her rows after the 2nd late comment' });
      const ev2 = rows2.find((e) => e.event_key === `comment:${o2.comment_id}`);
      const b19 = t.calls({ code: 'B19', after: since });
      t.expect('No ?fields=timestamp call at 96 %', `${b19.length} call(s)`, b19.length === 0);
      const ic2 = await t.sql('Her 2nd comment (app.instagram_comments)', 'SELECT ic.commented_at FROM app.instagram_comments ic WHERE ic.instagram_comment_id = $1', [o2.comment_id]);
      t.expect("The 2nd event is processed with the webhook's time", `${ev2?.status ?? 'no row'}, commented_at ${isoOf(ic2?.[0]?.commented_at)} (webhook ${isoOf(o2.at)})`, ev2?.status === 'processed' && sameTime(ic2?.[0]?.commented_at, o2.at, 1000));
    },
  },
  {
    ...base,
    id: 'S-INTAKE-14',
    title: 'Event over 8 days old is dropped',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-HOOK-34'],
    async run(t) {
      const u = t.newUser();
      t.step('POST /test/old-webhook: a DM 8 days + 1 s old');
      const o = await oldWebhook(t, { type: 'dm', user_id: u.id, text: 'too old' }, { days: 8 + 1 / 86_400 });
      t.expect('meepzo-be answers 200', `${o.status}`, o.status === 200);
      await t.sleep(4000);
      const k1 = `message:${o.message_id}`;
      const e1 = await eventsOfKeys(t, [k1], { label: 'Rows of the 8 d + 1 s DM' });
      const kr1 = await keyRows(t, [k1], { label: 'Key rows of the 8 d + 1 s DM' });
      t.expect(`No row for ${k1} in app.instagram_webhook_events or app.instagram_webhook_event_keys`, `${e1.length} event row(s), ${kr1?.length ?? '?'} key row(s)`, e1.length === 0 && kr1?.length === 0);
      t.step('Another DM 8 days − 5 s old');
      const o2 = await oldWebhook(t, { type: 'dm', user_id: u.id, text: 'just in time' }, { days: 8 - 5 / 86_400 });
      t.expect('meepzo-be answers 200', `${o2.status}`, o2.status === 200);
      const k2 = `message:${o2.message_id}`;
      const e2 = await eventsOfKeys(t, [k2], { until: (r) => r.length > 0 && r.every(DONE), label: 'Rows of the 8 d − 5 s DM' });
      t.expect('Saved, then taken in', evLine(e2), e2.length === 1 && e2[0].status === 'processed');
    },
  },
  {
    ...base,
    id: 'S-INTAKE-15',
    title: 'Event without a time is never too old',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-EVENT-29'],
    async run(t) {
      const u = t.newUser();
      const mid = newMid(t, 'notime');
      const item = dmItem(t, { from: u, mid, text: 'no time', timestamp: null });
      const body = deliveryOf([entryOf(t, { time: null, messaging: [item] })]);
      t.expect('The item has no timestamp and the entry no time', JSON.stringify(body).slice(0, 300), !('timestamp' in item) && !('time' in body.entry[0]));
      t.step('A raw DM webhook with no item timestamp and no entry time');
      const r = await signedPost(t, body, { label: 'signed DM with no time', user: u });
      expectOk(t, r, 'The DM without a time');
      const key = `message:${mid}`;
      const rows = await eventsOfKeys(t, [key], { until: (x) => x.length > 0 && x.every(DONE), label: 'The row of the DM without a time' });
      t.expect('One row, occurred_at empty, processed', rows.map((e) => `${e.status} occurred_at ${isoOf(e.occurred_at)}`).join(', ') || 'none', rows.length === 1 && rows[0].occurred_at === null && rows[0].status === 'processed');
      const kr = await keyRows(t, [key], { label: 'Its key row' });
      t.expect('event_keys.event_day = the day it was received (UTC)', kr?.[0] ? `${kr[0].event_day} (received ${isoOf(rows[0]?.created_at)})` : 'no key row', !!kr?.[0] && String(kr[0].event_day).slice(0, 10) === utcDay(msOf(rows[0]?.created_at)));
    },
  },

  /* ------------------------------------------------------------------ */
  /* repeats                                                              */
  /* ------------------------------------------------------------------ */
  {
    ...base,
    id: 'S-INTAKE-16',
    title: 'Reaction sent again, same time',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-EVENT-16', 'S-HOOK-32'],
    async run(t) {
      const u = t.newUser();
      const { message } = await appDmTo(t, u);
      await t.sleep(3000);
      t.step('Delivery repeat 2, then one reaction');
      await t.delivery({ repeat: 2 });
      const since = t.lastCallId();
      let r;
      try {
        r = await t.act('react', { user: u });
      } finally {
        await t.delivery({ reset: true });
      }
      const posts = t.calls({ code: 'A2', user: u, after: since });
      t.expect('The same bytes were posted twice, both answered 200', posts.map((c) => `${c.status} ${c.summary || ''}`.slice(0, 80)).join(' · ') || 'none', posts.length === 2 && posts.every((c) => c.status === 200));
      const item = sentItem(t, r);
      const key = `reaction:${message.id}:react:${item?.timestamp}`;
      const rows = await eventsOfKeys(t, [key], { until: (x) => x.length > 0, label: 'Rows of the reaction key' });
      await t.sleep(2000);
      const all = (await eventsOf(t, [u], { label: 'Her rows' })).filter((e) => e.event_kind === 'reaction');
      t.expect(`One reaction row, key ${key}`, `${rows.length} row(s) of the key; ${all.length} reaction row(s) in all`, rows.length === 1 && all.length === 1);
    },
  },
  {
    ...base,
    id: 'S-INTAKE-17',
    title: 'Reaction sent again, new time',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-EVENT-16'],
    async run(t) {
      const u = t.newUser();
      const { message } = await appDmTo(t, u);
      await t.sleep(3000);
      t.step('One reaction, then POST /test/resend-new-time');
      const r = await t.act('react', { user: u });
      expectActOk(t, r, 'The reaction');
      const ts1 = sentItem(t, r)?.timestamp;
      await t.sleep(1200);
      const again = await t.fakeApi('POST', '/test/resend-new-time', {});
      const it2 = itemOfCall(t, again.call_id);
      t.expect('The resend is the same reaction with a new timestamp, answered 200', it2 ? `${again.status}: mid ${it2.reaction?.mid === message.id ? 'same' : it2.reaction?.mid}, ${ts1} → ${it2.timestamp}` : `${again.status} ${again.why || ''}`, again.status === 200 && it2?.reaction?.mid === message.id && String(it2.timestamp) !== String(ts1));
      const keys = [`reaction:${message.id}:react:${ts1}`, `reaction:${message.id}:react:${it2?.timestamp}`];
      const rows = await eventsOfKeys(t, keys, { until: (x) => x.length >= 2, label: 'Rows of the two reaction keys' });
      t.expect('Two reaction rows; their keys differ only in the time part', rows.map((e) => e.event_key).join(' · ') || 'none', rows.length === 2 && rows.every((e) => e.event_kind === 'reaction'));
    },
  },
  {
    ...base,
    id: 'S-INTAKE-18',
    title: 'Tap sent again, new time',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-EVENT-12', 'S-EVENT-14'],
    async run(t) {
      const a = await makeAutomation(t, { trigger: 'dm_keyword', hello: true, message: `Here ${uniq(t)}` });
      useSettings(t, a, 'a DM keyword automation that sends a button, so she can tap');
      const u = t.newUser();
      await dmFrom(t, u, a.keywords[0]);
      const hello = await t.waitChat(u, FLOW_TEXT.hello, { timeout: 60_000 });
      t.must('The app sent the hello with a button', hello ? hello.text : 'no hello DM', !!hello);
      await t.sleep(2000);
      t.step('A tap, then POST /test/resend-new-time');
      const tap = await t.act('tap', { user: u });
      expectActOk(t, tap, 'The tap');
      const pb = sentItem(t, tap)?.postback;
      await t.sleep(1200);
      const again = await t.fakeApi('POST', '/test/resend-new-time', {});
      const it2 = itemOfCall(t, again.call_id);
      t.expect('The resend is the same tap with a new timestamp, answered 200', `${again.status}: mid ${it2?.postback?.mid === pb?.mid ? 'same' : it2?.postback?.mid}`, again.status === 200 && !!pb?.mid && it2?.postback?.mid === pb.mid);
      await t.sleep(3000);
      const rows = (await eventsOf(t, [u], { label: 'Her rows after the tap twice' })).filter((e) => e.event_kind === 'postback');
      t.expect(`One postback row, key postback:${pb?.mid}`, rows.map((e) => e.event_key).join(' · ') || 'none', rows.length === 1 && rows[0].event_key === `postback:${pb?.mid}`);
      t.step('A tap with no postback.mid, then resent with a new time');
      const payload = (hello.buttons || []).find((b) => b.type === 'postback')?.payload || pb?.payload;
      const t1 = await t.act('custom_item', { user: u, messaging: { postback: { title: pb?.title || 'Send me the link', payload } } });
      expectActOk(t, t1, 'The tap without a mid');
      const ts1 = (requestBodyOf(actCall(t, t1).call) || t1.payload)?.entry?.[0]?.messaging?.[0]?.timestamp;
      await t.sleep(1200);
      const again2 = await t.fakeApi('POST', '/test/resend-new-time', {});
      const ts2 = itemOfCall(t, again2.call_id)?.timestamp;
      t.expect('The resend answered 200 with a new timestamp', `${again2.status}: ${ts1} → ${ts2}`, again2.status === 200 && ts2 != null && String(ts2) !== String(ts1));
      const sha = metaSha(payload);
      const keys = [`postback:${u.id}:${ts1}:${sha}`, `postback:${u.id}:${ts2}:${sha}`];
      const rows2 = await eventsOfKeys(t, keys, { until: (x) => x.length >= 2, label: 'Rows of the two no-mid taps' });
      t.expect('Two rows, keys postback:<sender id>:<timestamp>:<payload sha256>, one per time', rows2.map((e) => e.event_key).join(' · ') || `none (looked for ${keys.join(', ')})`, rows2.length === 2);
    },
  },

  /* ------------------------------------------------------------------ */
  /* missed comments                                                      */
  /* ------------------------------------------------------------------ */
  {
    ...base,
    id: 'S-INTAKE-19',
    title: 'Missed comment found and saved',
    lane: 'any',
    timeoutMs: 75 * MIN,
    async run(t) {
      await needLowUsage(t); // a high usage reading left on this lane would pause the look
      const chaId = await cha(t);
      const w = await watchPost(t, {});
      useSettings(t, w.auto, 'a comment automation on post P (unique keyword); the missed-comment look reads P');
      const u1 = t.newUser({ tag: 'missed' });
      t.step('A new user comments on P; meepzo-be refuses that webhook (wrong signature); the comment stays in the fake\'s list');
      const rc = await refusedComment(t, u1, w.post, w.auto.keywords[0]);
      t.expect('meepzo-be refused the webhook', `${rc.status}`, rc.status >= 400);
      await t.sleep(3000);
      const none = await eventsOfKeys(t, [`comment:${rc.id}`], { label: 'Row of the refused comment, before the look' });
      t.expect('No row for it yet', `${none.length}`, none.length === 0);
      const after = t.lastCallId();
      const mark = logMark();
      const reads = await waitForLook(t, [w.post], { after, deadline: lookDueAt(w.row) });
      t.must("The fake's call log: GET /{P}/comments", readText(reads[w.post.id]), reads[w.post.id].length > 0);
      const rows = await eventsOfKeys(t, [`comment:${rc.id}`], { until: (x) => x.length > 0 && x.every(DONE), timeout: 60_000, label: 'Row of the missed comment after the look' });
      t.expect(`comment:${rc.id} saved with request_id missed-comments-round-…, then processed`, rows.map((e) => `${e.status} ${e.request_id}`).join(', ') || 'none', rows.length === 1 && /^missed-comments-(round|full_pass)-/.test(rows[0].request_id || '') && rows[0].status === 'processed');
      await t.sleep(3000);
      const runs = (await runsOf(t, [u1], 'Automation runs of her')) || [];
      t.expect('The automation runs for her', runs.map((r) => r.status).join(', ') || 'none', runs.length === 1);
      t.log(logText(lookLines(t, mark, chaId)));
    },
  },
  {
    ...base,
    id: 'S-INTAKE-20',
    title: 'Missed-comment look keeps one row',
    lane: 'any',
    timeoutMs: 75 * MIN,
    relatedTo: ['S-HOOK-32'],
    async run(t) {
      await needLowUsage(t); // a high usage reading left on this lane would pause the look
      const w = await watchPost(t, {});
      useSettings(t, w.auto, 'a comment automation on post P (unique keyword); the missed-comment look reads P');
      const kw = w.auto.keywords[0];
      t.step('Order 1: a user comments on P and the webhook saves comment:<id>');
      const u1 = t.newUser({ tag: 'hook' });
      const c1 = await t.act('comment', { user: u1, post_id: w.post.id, text: kw });
      expectActOk(t, c1, 'The webhook comment');
      await doneRows(t, [u1], 1, { label: 'The webhook comment row' });
      t.step('Order 2 (look first): another user\'s comment whose webhook is refused');
      const u2 = t.newUser({ tag: 'look' });
      const rc = await refusedComment(t, u2, w.post, kw);
      t.expect('meepzo-be refused that webhook', `${rc.status}`, rc.status >= 400);
      const after = t.lastCallId();
      const reads = await waitForLook(t, [w.post], { after, deadline: lookDueAt(w.row) });
      t.must("The look read P (GET /{P}/comments)", readText(reads[w.post.id]), reads[w.post.id].length > 0);
      const k1 = `comment:${c1.comment_id}`;
      const e1 = await eventsOfKeys(t, [k1], { label: 'Rows of the webhook comment after the look' });
      const kr1 = await keyRows(t, [k1], { label: 'Key rows of the webhook comment' });
      t.expect(`Order 1: one row for ${k1} in events and one in event_keys`, `${e1.length} event row(s), ${kr1?.length ?? '?'} key row(s)`, e1.length === 1 && kr1?.length === 1);
      const k2 = `comment:${rc.id}`;
      const e2 = await eventsOfKeys(t, [k2], { until: (x) => x.length > 0 && x.every(DONE), timeout: 60_000, label: 'Row of the refused comment, saved by the look' });
      t.expect('Order 2: the look saved it and it was taken in', evLine(e2), e2.length === 1 && e2[0].status === 'processed');
      t.step('Then the webhook of that comment comes (the same bytes, right signature)');
      const r = await signedPost(t, rc.raw, { label: 'the same comment webhook, signed right', user: u2 });
      expectOk(t, r, 'The late webhook');
      await t.sleep(4000);
      const e2b = await eventsOfKeys(t, [k2], { label: 'Rows of that comment after its webhook' });
      const kr2 = await keyRows(t, [k2], { label: 'Key rows of that comment' });
      const runs = (await runsOf(t, [u2], 'Automation runs of that user')) || [];
      t.expect('Order 2: still one row, one key row, one run', `${e2b.length} event row(s), ${kr2?.length ?? '?'} key row(s), ${runs.length} run(s)`, e2b.length === 1 && kr2?.length === 1 && runs.length === 1);
    },
  },
  {
    ...base,
    id: 'S-INTAKE-21',
    title: 'Missed-comment look drops own comments',
    lane: 'any',
    timeoutMs: 75 * MIN,
    async run(t) {
      await needLowUsage(t); // a high usage reading left on this lane would pause the look
      const w = await watchPost(t, {});
      useSettings(t, w.auto, 'a comment automation on post P (unique keyword); the missed-comment look reads P');
      t.step("The fake adds to P's list a comment by the account itself (no webhook)");
      const own = ownComment(t, w.post, `Thanks! ${uniq(t, 'own')}`);
      const after = t.lastCallId();
      const reads = await waitForLook(t, [w.post], { after, deadline: lookDueAt(w.row) });
      const calls = reads[w.post.id];
      t.must("The look read P (GET /{P}/comments)", readText(calls), calls.length > 0);
      const listed = calls.some((c) => String(c.response || '').includes(own.id));
      t.expect("The fake's answer listed the own comment (from.id = the account)", listed ? 'listed' : 'not in the answer', listed);
      await t.sleep(5000);
      const rows = await eventsOfKeys(t, [`comment:${own.id}`], { label: 'Rows of the own comment' });
      t.expect(`No comment:${own.id} row`, `${rows.length}`, rows.length === 0);
    },
  },
  {
    ...base,
    id: 'S-INTAKE-22',
    title: 'Missed-comment look read limits',
    lane: 'any',
    // db_row_change: post R's app.instagram_media.last_comment_at is emptied for the "now − 7 days" cut-off (put back after).
    // move_time: "Make the posts due" (the list's step 1): the 30 posts' comments_next_check_at = now − 1 s in one
    // update, so ONE look finds all of them due. Watching 30 posts takes ~7 min, so their own due times (watch + 30 min)
    // straddled a sweep: on 14 Dec the 19:30 look read the 19 due ones (and R, which set its last_comment_at again)
    // and the case read that look as the 20:00 one.
    needs: ['db_row_change', 'move_time'],
    timeoutMs: 60 * MIN,
    async run(t) {
      await needLowUsage(t); // a high usage reading left on this lane would pause the look
      const chaId = await cha(t);
      const a = await makeAutomation(t, { trigger: 'comment', scope: 'any', message: `Here ${uniq(t)}` });
      useSettings(t, a, 'one comment automation on any post (unique keyword) watches all 30 posts');
      t.step('P: watched by a comment 61 min old, so last_comment_at ≈ 1 h ago');
      const P = await watchPost(t, { auto: a, label: 'P', back: { minutes: 61 } });
      t.step('Q: watched now; it holds 60 own comments from the last 5 min and 60 from 20–30 min ago');
      const Q = await watchPost(t, { auto: a, label: 'Q' });
      t.step('R: watched now; then its last_comment_at is emptied (DB change); it holds 60 own comments from the last 7 days and 60 from 8 days ago');
      const R = await watchPost(t, { auto: a, label: 'R' });
      t.step('27 more watched posts (30 in all)');
      const others = [];
      for (let i = 0; i < 27; i++) others.push(await watchPost(t, { auto: a, label: `O${i + 1}` }));
      // R's last_comment_at is emptied after the other posts are watched, so no later webhook of R's watch sets it again.
      const rdb = await openOwnerSession(t, { label: 'R last_comment_at' });
      const r0 = (
        await rdb.query(
          `SELECT m.id, m.last_comment_at::text AS last FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
            WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected' AND m.instagram_media_id = $2`,
          [String(t.accountUserId), String(R.post.id)],
        )
      ).rows[0];
      t.must("Setup: R's app.instagram_media row", r0 ? `row ${r0.id}, last_comment_at ${r0.last ?? 'NULL'}` : 'no row', !!r0);
      const rSet = await rdb.query('UPDATE app.instagram_media SET last_comment_at = NULL WHERE id = $1', [r0.id]);
      await rdb.close();
      t.log(`DB change: R (${R.post.id}) last_comment_at ${r0.last ?? 'NULL'} → NULL (${rSet.rowCount} row)`);
      t.onEnd(async () => {
        const back = await withOwnerDb(t, (c) => c.query('UPDATE app.instagram_media SET last_comment_at = $2::timestamptz WHERE id = $1 AND last_comment_at IS NULL', [r0.id, r0.last]), { label: 'put back R' });
        t.log(`DB put back: R last_comment_at ${back.rowCount ? `→ ${r0.last ?? 'NULL'}` : 'kept (meepzo-be wrote it since)'}`);
      });
      t.step("P gets 2,500 newer comments (by the account, so none is saved): 50 pages of 50");
      const now = Date.now();
      const db = t.ctx.db;
      // node:sqlite (DatabaseSync) has no .transaction(): one BEGIN … COMMIT on this lane's fake world.
      db.exec('BEGIN');
      try {
        for (let i = 0; i < 2500; i++) ownComment(t, P.post, `own p${i}`, now - 50 * MIN + i * 1000);
        for (let i = 0; i < 60; i++) ownComment(t, Q.post, `own q-new${i}`, now - 5 * MIN + i * 1000);
        for (let i = 0; i < 60; i++) ownComment(t, Q.post, `own q-old${i}`, now - 30 * MIN + i * 1000);
        for (let i = 0; i < 60; i++) ownComment(t, R.post, `own r-week${i}`, now - 6 * DAY + i * 1000);
        for (let i = 0; i < 60; i++) ownComment(t, R.post, `own r-old${i}`, now - 8 * DAY + i * 1000);
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      t.step('Step 1: make the 30 posts due (test database: comments_next_check_at = now − 1 s, one update), then one look runs');
      const ours = [P, Q, R, ...others].map((x) => String(x.post.id));
      // Not within 20 s of a sweep mark, so the sweep sees all 30 due or none.
      const toMark = nextSweepAt(Date.now()) - Date.now();
      if (toMark < 20_000) await t.sleep(toMark + 15_000);
      const ddb = await openOwnerSession(t, { label: 'posts due' });
      const due = await ddb.query(
        `WITH old AS (
           SELECT m.id, m.instagram_media_id, m.comments_next_check_at, m.comments_checked_at FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
           WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected' AND m.instagram_media_id = ANY($2::text[]) AND m.comments_next_check_at IS NOT NULL FOR UPDATE OF m)
         UPDATE app.instagram_media m SET comments_next_check_at = now() - interval '1 second' FROM old WHERE m.id = old.id
         RETURNING m.instagram_media_id, old.comments_next_check_at AS old_next, old.comments_checked_at AS checked, m.comments_next_check_at AS new_next`,
        [String(t.accountUserId), ours],
      );
      await ddb.close();
      t.log(`DB change on magnozy_ti: Step 1: app.instagram_media.comments_next_check_at = now − 1 s for ${due.rowCount} of ${ours.length} watched posts (was ${due.rowCount ? `${isoOf(Math.min(...due.rows.map((x) => msOf(x.old_next))))} – ${isoOf(Math.max(...due.rows.map((x) => msOf(x.old_next))))}` : '-'}); not put back: the look sets the next check of each post it reads, as at their real due time`);
      t.must('Setup (step 1): all 30 posts are due now and none was read before (comments_checked_at empty)', `${due.rowCount} due, ${due.rows.filter((x) => x.checked != null).length} read before`, due.rowCount === 30 && due.rows.every((x) => x.checked == null));
      const sweepAt = nextSweepAt(Date.now());
      const deadline = sweepAt + 40_000;
      // The look order and R's row are read just before the sweep; the calls and log lines are read from then on.
      const pre = sweepAt - 90_000 - Date.now();
      if (pre > 0) {
        t.step(`Waiting ${Math.round(pre / MIN)} min for the sweep at ${new Date(sweepAt).toISOString().slice(11, 16)} UTC, then reading the look order just before it`);
        await t.sleep(pre);
      }
      const all = await dueOrder(t, 'Watched posts of the account in the look order (just before the sweep)');
      const order = all.filter((x) => msOf(x.comments_next_check_at) <= deadline);
      t.log(`watched posts: ${all.length}, due at the sweep: ${order.length}`);
      const rBefore = await mediaRow(t, R.post.id, "R's app.instagram_media row just before the sweep (last_comment_at must be empty)");
      const after = t.lastCallId();
      const mark = logMark();
      const reads = await waitForLook(t, [P.post, Q.post], { after, deadline });
      // Timing: the look is over when its completed line for this account is logged (25 posts, 40 + pages, 1 s apart).
      let done = null;
      const endDone = Date.now() + 4 * MIN;
      while (!done && Date.now() < endDone) {
        done = lookLines(t, mark, chaId)[0] || null;
        if (!done) await t.sleep(3000);
      }
      t.log(`The look: ${done ? `completed at ${isoOf(done.time)} (${done.jobId}, ${done.readPostCount} posts, ${done.callCount} calls)` : 'no completed line within 4 min'}`);
      await t.sleep(2000);
      // Where to look: only this look's calls (from just before the sweep to its completed line).
      const look = t.calls({ code: 'B18', after }).filter((c) => (c.status === 200 || c.status >= 400) && (!done || Number(c.created_at) - Number(c.ms || 0) <= Number(done.time) + 1000));
      const byPost = {};
      for (const c of look) {
        const m = /\/v[\d.]+\/(\d+)\/comments/.exec(c.path || '');
        if (m) (byPost[m[1]] ||= []).push(c);
      }
      const pCalls = byPost[P.post.id] || [];
      t.expect('P: 40 calls (the page cap), newest first', `${pCalls.length} call(s)`, pCalls.length === 40);
      await expectLog(t, 'Log app.instagram_webhook.missed_comment_page_cap_reached for P', mark, { msg: 'app.instagram_webhook.missed_comment_page_cap_reached', where: (o) => String(o.instagramMediaId) === String(P.post.id) }, { timeout: 5000 });
      const qCalls = byPost[Q.post.id] || [];
      t.expect("Q: 2 calls — stops at the first comment older than last_comment_at − 10 min", `${qCalls.length} call(s)`, qCalls.length === 2);
      const rCalls = byPost[R.post.id] || [];
      t.expect('R: 2 calls — with last_comment_at empty the cut-off is now − 7 days', `${rCalls.length} call(s) (last_comment_at before the look: ${isoOf(rBefore?.last_comment_at)})`, rCalls.length === 2);
      const posts = Object.keys(byPost);
      t.expect('Only 25 posts are read in the look', `${posts.length} post(s) read`, posts.length === 25);
      // Where to look: when each call reached Meta. The fake stamps created_at when it ANSWERS (its own handling took up
      // to ~440 ms for P's 2,500-comment pages on 14 Dec), so the call's start is created_at − ms.
      const times = look.map((c) => Number(c.created_at) - Number(c.ms || 0)).sort((x, y) => x - y);
      let minGap = Infinity;
      for (let i = 1; i < times.length; i++) minGap = Math.min(minGap, times[i] - times[i - 1]);
      t.expect('Calls are at least 1 s apart', `smallest gap ${minGap === Infinity ? 'n/a' : `${minGap} ms`} over ${look.length} calls`, look.length > 1 && minGap >= 900);
      const firstRead = order.slice(0, 25).map((x) => x.instagram_media_id);
      const notRead = posts.filter((p) => !firstRead.includes(p));
      t.expect('The posts read longest ago (never read first, then by id) are the ones read', notRead.length ? `read outside the first 25: ${notRead.join(', ')}` : 'the first 25 of the look order', notRead.length === 0);
      t.log(logText(lookLines(t, mark, chaId)));
      t.must("Setup: R's last_comment_at was still empty just before the look", isoOf(rBefore?.last_comment_at), !!rBefore && rBefore.last_comment_at == null);
      void reads;
    },
  },
  {
    ...base,
    id: 'S-INTAKE-23',
    title: 'Missed-comment full pass',
    lane: 'alone',
    // db_row_change: the account's watched posts' comments_checked_at / comments_next_check_at are moved before each
    // sweep (61 min ago → full pass; 10 min ago → round), put back at the end where meepzo-be did not write them since.
    needs: ['db_row_change'],
    // Three 30-minute sweeps: A full pass at 65 % (stops), B round at 65 % (reads), C round at 85 % (stops).
    timeoutMs: 115 * MIN,
    async run(t) {
      await needLowUsage(t); // a high usage reading left on this lane would pause the look
      const chaId = await cha(t);
      const w = await watchPost(t, {});
      useSettings(t, w.auto, 'a comment automation on post P; the look reads P');
      t.onEnd(() => settleUsage(t));
      const acct = String(t.accountUserId);
      // Every row the case changed: id → { first: values before the case, last: values the case set last }.
      const changed = new Map();
      t.onEnd(async () => {
        if (!changed.size) return;
        let back = 0;
        await withOwnerDb(
          t,
          async (c) => {
            for (const [id, v] of changed) {
              const r = await c.query(
                `UPDATE app.instagram_media SET comments_checked_at = $2::timestamptz, comments_next_check_at = $3::timestamptz
                  WHERE id = $1 AND comments_checked_at IS NOT DISTINCT FROM $4::timestamptz AND comments_next_check_at IS NOT DISTINCT FROM $5::timestamptz`,
                [id, v.first.checked, v.first.next, v.last.checked, v.last.next],
              );
              back += r.rowCount;
            }
          },
          { label: 'put back' },
        );
        t.log(`DB put back: ${back} of ${changed.size} watched posts back to their read/next-check times (the others were read by meepzo-be since: kept).`);
      });
      /** DB change on magnozy_ti: the account's watched posts (comments_next_check_at set) read `checkedMin` minutes ago and due now. */
      const moveWatched = async (checkedMin, what) => {
        const db = await openOwnerSession(t, { label: `watched posts ${what}` });
        try {
          const before = (
            await db.query(
              `SELECT m.id, m.instagram_media_id, m.comments_checked_at::text AS checked, m.comments_next_check_at::text AS next FROM app.instagram_media m
                 JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
                WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected' AND m.comments_next_check_at IS NOT NULL`,
              [acct],
            )
          ).rows;
          const set = (
            await db.query(
              `UPDATE app.instagram_media SET comments_checked_at = now() - make_interval(mins => $2::int), comments_next_check_at = now() - interval '1 minute'
                WHERE id = ANY($1) RETURNING id, comments_checked_at::text AS checked, comments_next_check_at::text AS next`,
              [before.map((r) => r.id), checkedMin],
            )
          ).rows;
          for (const b of before) {
            const s = set.find((x) => String(x.id) === String(b.id));
            if (!s) continue;
            const prev = changed.get(String(b.id));
            changed.set(String(b.id), { first: prev ? prev.first : { checked: b.checked, next: b.next }, last: { checked: s.checked, next: s.next } });
          }
          const hasP = before.some((r) => String(r.instagram_media_id) === String(w.post.id));
          t.log(`DB change (${what}): ${set.length} watched post(s) of the account: comments_checked_at = ${checkedMin} min ago, comments_next_check_at = 1 min ago`);
          t.must(`Setup (${what}): the account's watched posts are moved (P included)`, `${set.length} of ${before.length} row(s), P ${hasP ? 'included' : 'NOT included'}`, set.length > 0 && before.length === set.length && hasP);
        } finally {
          await db.close();
        }
      };
      /** Waits until a sweep's look of this account logs one of these lines (or the time is up). */
      const waitLookLine = async (mark, until) => {
        for (;;) {
          const paused = readLog(mark, { msg: 'app.instagram_webhook.missed_comment_look_paused', where: (o) => o.channelAccountPublicId === chaId });
          const done = lookLines(t, mark, chaId);
          if (paused.length || done.length || Date.now() >= until) return { paused, done };
          await t.sleep(3000);
        }
      };
      const sweepAfter = async (at, label) => {
        const wait = at - 3 * MIN - Date.now();
        if (wait > 0) {
          t.step(`Waiting ${Math.round(wait / MIN)} min, then ${label} 3 minutes before the sweep at ${new Date(at).toISOString().slice(11, 16)} UTC`);
          await t.sleep(wait);
        }
      };

      // ---- Sweep A: read 61 min ago → full pass; usage 65 % → it stops ----
      const sA = nextSweepAt(Date.now() + 6 * MIN);
      await sweepAfter(sA, 'the DB change (read 61 min ago, due now) and usage 65 %');
      await moveWatched(61, 'sweep A: read 61 min ago');
      const recA = await recordUsage(t, 65, 'usage 65');
      t.must('meepzo-be saw a Graph answer with usage 65 %', recA ? 'yes' : 'no Graph call', recA);
      let after = t.lastCallId();
      let mark = logMark();
      const a = await waitLookLine(mark, sA + 6 * MIN);
      const jobA = a.paused[0]?.jobId || a.done[0]?.jobId;
      t.expect('Step 1: the task job id is missed-comments-full_pass-<cha>-…', jobA || 'no look line', String(jobA || '').startsWith(`missed-comments-full_pass-${chaId}-`));
      const jA = jobA ? await taskJob(t, jobA) : null;
      t.expect('…at priority 20', jA ? `priority ${jA.priority}` : 'job not found', jA?.priority === 20);
      t.expect('Step 2: at 65 % the look stops before its first call: log missed_comment_look_paused, reason usage', `${logText(a.paused)}${a.done.length ? ` · completed: ${logText(a.done)}` : ''}`, a.paused.some((o) => o.reason === 'usage'));
      t.expect('No GET /{P}/comments in the full pass at 65 %', `${commentReads(t, w.post.id, after).length} call(s)`, commentReads(t, w.post.id, after).length === 0);

      // ---- Sweep B: read 10 min ago (still due) → round; at 65 % it reads ----
      const sB = sA + 30 * MIN;
      await sweepAfter(sB, 'the DB change (read 10 min ago, due now)');
      await moveWatched(10, 'sweep B: read 10 min ago');
      const uB = await storedUsage(t);
      t.log(`Stored usage before sweep B: ${uB.percent} %${uB.waitUntil ? `, wait_until ${isoOf(uB.waitUntil)}` : ''} (the fake still answers 65 %)`);
      after = t.lastCallId();
      mark = logMark();
      const b = await waitLookLine(mark, sB + 6 * MIN);
      const jobB = b.done[0]?.jobId || b.paused[0]?.jobId;
      t.expect('Step 3: the job is missed-comments-round-<cha>-…', jobB || 'no look line', String(jobB || '').startsWith(`missed-comments-round-${chaId}-`));
      const jB = jobB ? await taskJob(t, jobB) : null;
      t.expect('…at priority 10', jB ? `priority ${jB.priority}` : 'job not found', jB?.priority === 10);
      const readsB = commentReads(t, w.post.id, after);
      t.expect('Step 4: at 65 % the round reads (GET /{P}/comments)', `${readText(readsB)}${b.paused.length ? ` · paused: ${logText(b.paused)}` : ''}`, readsB.length > 0);

      // ---- Sweep C: a round again; at 85 % it stops the same way ----
      const sC = sB + 30 * MIN;
      await sweepAfter(sC, 'the DB change (read 10 min ago, due now) and usage 85 %');
      await moveWatched(10, 'sweep C: read 10 min ago');
      const recC = await recordUsage(t, 85, 'usage 85');
      t.must('meepzo-be saw a Graph answer with usage 85 %', recC ? 'yes' : 'no Graph call', recC);
      after = t.lastCallId();
      mark = logMark();
      const c = await waitLookLine(mark, sC + 6 * MIN);
      t.expect('At 85 % the round stops before its first call: log missed_comment_look_paused, reason usage', `${logText(c.paused)}${c.done.length ? ` · completed: ${logText(c.done)}` : ''}`, c.paused.some((o) => o.reason === 'usage'));
      const jobC = c.paused[0]?.jobId || c.done[0]?.jobId;
      t.expect('The look is a round: job id missed-comments-round-<cha>-…', jobC || 'no job id', String(jobC || '').startsWith(`missed-comments-round-${chaId}-`));
      const jC = jobC ? await taskJob(t, jobC) : null;
      t.expect('…at priority 10', jC ? `priority ${jC.priority}` : 'job not found', jC?.priority === 10);
      t.expect('No GET /{P}/comments at 85 %', `${commentReads(t, w.post.id, after).length} call(s)`, commentReads(t, w.post.id, after).length === 0);
    },
  },
  {
    ...base,
    id: 'S-INTAKE-24',
    title: 'Missed-comment look, post gone',
    lane: 'any',
    timeoutMs: 75 * MIN,
    async run(t) {
      await needLowUsage(t); // a high usage reading left on this lane would pause the look
      const chaId = await cha(t);
      const a = await makeAutomation(t, { trigger: 'comment', scope: 'any', message: `Here ${uniq(t)}` });
      useSettings(t, a, 'one comment automation on any post (unique keyword) watches P and P2');
      const P = await watchPost(t, { auto: a, label: 'P' });
      const P2 = await watchPost(t, { auto: a, label: 'P2' });
      t.step('P is deleted on the fake: GET /{P}/comments answers 400 code 100 / 33');
      const saved = t.ctx.db.prepare('SELECT * FROM posts WHERE id = ?').get(String(P.post.id));
      t.ctx.db.prepare('DELETE FROM posts WHERE id = ?').run(String(P.post.id));
      t.onEnd(() => {
        const cols = Object.keys(saved);
        t.ctx.db.prepare(`INSERT OR IGNORE INTO posts (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`).run(...cols.map((k) => saved[k]));
      });
      const after = t.lastCallId();
      const mark = logMark();
      const reads = await waitForLook(t, [P.post, P2.post], { after, deadline: Math.max(lookDueAt(P.row), lookDueAt(P2.row)) });
      const lookAt = reads[P.post.id][0]?.created_at || Date.now();
      t.expect('GET /{P}/comments answered 400 code 100 / 33', readText(reads[P.post.id]), reads[P.post.id].some((c) => c.status === 400));
      await t.sleep(3000);
      const row = await mediaRow(t, P.post.id, 'P in app.instagram_media after the look');
      t.expect('P: unavailable_at set, comments_next_check_at = now + 6 h', row ? `unavailable_at ${isoOf(row.unavailable_at)}, next check ${isoOf(row.comments_next_check_at)}` : 'no row', !!row?.unavailable_at && Math.abs(msOf(row.comments_next_check_at) - lookAt - 6 * HOUR) < 3 * MIN);
      await expectLog(t, 'Log app.instagram_webhook.missed_comment_post_unavailable for P', mark, { msg: 'app.instagram_webhook.missed_comment_post_unavailable', where: (o) => String(o.instagramMediaId) === String(P.post.id) }, { timeout: 5000 });
      const p2 = reads[P2.post.id];
      t.expect('The look goes on to the next post (P2 read after P)', readText(p2), p2.some((c) => c.status === 200 && c.created_at >= lookAt));
      t.log(logText(lookLines(t, mark, chaId)));
    },
  },
  {
    ...base,
    id: 'S-INTAKE-25',
    title: 'Missed-comment look, Graph errors',
    lane: 'any',
    timeoutMs: 110 * MIN,
    async run(t) {
      await needLowUsage(t); // a high usage reading left on this lane would pause the look
      const chaId = await cha(t);
      const a = await makeAutomation(t, { trigger: 'comment', scope: 'any', message: `Here ${uniq(t)}` });
      useSettings(t, a, 'one comment automation on any post (unique keyword) watches P1 and P2');
      const P1 = await watchPost(t, { auto: a, label: 'P1' });
      const P2 = await watchPost(t, { auto: a, label: 'P2' });
      const due1 = Math.max(lookDueAt(P1.row), lookDueAt(P2.row));
      // Look 1: the first read of the look answers 500 → the look pauses (P1 first, P2 not read, still due).
      const w1 = due1 - 40_000 - 30_000 - Date.now();
      if (w1 > 0) {
        t.step(`Waiting ${Math.round(w1 / MIN)} min for the first sweep`);
        await t.sleep(w1);
      }
      t.setSwitch('down', { target: 'B18', until_stopped: true });
      t.log('Look 1: every GET /{media}/comments of this account answers 500');
      let after = t.lastCallId();
      let mark = logMark();
      const r1 = await waitForLook(t, [P1.post, P2.post], { after, deadline: due1 });
      t.clearSwitches();
      const l1 = lookLines(t, mark, chaId);
      t.expect('Look 1: a 500 pauses the look (outcome paused)', logText(l1), l1.some((o) => o.outcome === 'paused'));
      const allReads1 = t.calls({ code: 'B18', after });
      t.expect('Look 1: one read only, then it stopped; P2 not read', `${allReads1.length} read(s): ${readText(allReads1)}; P2 ${r1[P2.post.id].length}`, allReads1.length === 1 && allReads1[0].status === 500 && (r1[P1.post.id].length === 1 || r1[P2.post.id].length === 0));
      const p2row = await mediaRow(t, P2.post.id, 'P2 after look 1');
      t.expect('P2 stays due (comments_next_check_at not moved, never read)', p2row ? `next ${isoOf(p2row.comments_next_check_at)}, checked ${isoOf(p2row.comments_checked_at)}` : 'no row', !!p2row && msOf(p2row.comments_next_check_at) <= Date.now() && p2row.comments_checked_at === null);
      // Look 2 (next sweep): the first read answers a plain refusal (400 code 100, no subcode) → the look goes on.
      const due2 = nextSweepAt(Date.now()) + 40_000;
      const w2 = due2 - 40_000 - 30_000 - Date.now();
      if (w2 > 0) {
        t.step(`Waiting ${Math.round(w2 / MIN)} min for the next sweep`);
        await t.sleep(w2);
      }
      const order = (await dueOrder(t)).filter((x) => x.due || msOf(x.comments_next_check_at) <= due2);
      const k = order.findIndex((x) => x.instagram_media_id === String(P1.post.id));
      t.log(`look order before look 2: ${order.map((x) => x.instagram_media_id).join(', ')} (P1 at ${k})`);
      t.setSwitch('custom', { target: 'B18', times: Math.max(1, k + 1), custom: { status: 400, code: 100, type: 'OAuthException', message: '(#100) Unsupported get request.' } });
      after = t.lastCallId();
      mark = logMark();
      const r2 = await waitForLook(t, [P1.post, P2.post], { after, deadline: due2 });
      t.expect('Look 2: P1 refused (400 code 100)', readText(r2[P1.post.id]), r2[P1.post.id].some((c) => c.status === 400));
      await expectLog(t, 'Log app.instagram_webhook.missed_comment_read_failed for P1', mark, { msg: 'app.instagram_webhook.missed_comment_read_failed', where: (o) => String(o.instagramMediaId) === String(P1.post.id) }, { timeout: 5000 });
      t.expect('Look 2: P2 is still read', readText(r2[P2.post.id]), r2[P2.post.id].some((c) => c.status === 200));
    },
  },
  {
    ...base,
    id: 'S-INTAKE-26',
    title: 'Missed comments notice',
    lane: 'any',
    timeoutMs: 110 * MIN,
    async run(t) {
      await needLowUsage(t); // a high usage reading left on this lane would pause the look
      const chaId = await cha(t);
      const slot = Math.floor(Date.now() / (6 * HOUR));
      const earlier = readLog({ file: logMark().file, offset: 0 }, { msg: 'app.instagram_webhook.missed_comment_look_completed', where: (o) => o.channelAccountPublicId === chaId && Number(o.foundCommentCount) > 0 && Math.floor(Number(o.time || 0) / (6 * HOUR)) === slot });
      if (earlier.length) t.notPossible(`This lane's look already found missed comments in this 6-hour slot (${earlier.length} look(s)), so its notice was sent already; run again in the next slot.`);
      const a = await makeAutomation(t, { trigger: 'comment', scope: 'any', message: `Here ${uniq(t)}` });
      useSettings(t, a, 'one comment automation on any post (unique keyword); the look reads the watched posts');
      const P = await watchPost(t, { auto: a, label: 'P' });
      const due1 = lookDueAt(P.row);
      const sweep1 = due1 - 40_000;
      t.step('Two comments on P whose webhooks never arrive (refused)');
      const u1 = t.newUser({ tag: 'm1' });
      const u2 = t.newUser({ tag: 'm2' });
      const rc1 = await refusedComment(t, u1, P.post, `first ${uniq(t, 'm')}`);
      await t.sleep(1500);
      const rc2 = await refusedComment(t, u2, P.post, `second ${uniq(t, 'm')}`);
      t.expect('Both webhooks refused', `${rc1.status}, ${rc2.status}`, rc1.status >= 400 && rc2.status >= 400);
      // P2: watched so that it is due at the NEXT sweep (not this one): its watch starts after sweep1 − 30 min.
      const w0 = sweep1 - 30 * MIN + 30_000 - Date.now();
      if (w0 > 0) {
        t.step(`Waiting ${Math.round(w0 / MIN)} min to start P2's watch (so P2 is due at the sweep after next)`);
        await t.sleep(w0);
      }
      const P2 = await watchPost(t, { auto: a, label: 'P2' });
      const s0 = (await t.sql('The account before the look', 'SELECT ia.webhooks_silent_since FROM app.instagram_accounts ia JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id WHERE ca.public_id = $1', [chaId]))?.[0];
      const startNotes = Date.now();
      let after = t.lastCallId();
      let mark = logMark();
      const r1 = await waitForLook(t, [P.post], { after, deadline: due1 });
      t.must('The look read P', readText(r1[P.post.id]), r1[P.post.id].length > 0);
      await t.sleep(5000);
      const l1 = lookLines(t, mark, chaId);
      t.expect('The look found the 2 comments (foundCommentCount 2)', logText(l1), l1.some((o) => Number(o.foundCommentCount) === 2));
      const s1 = (await t.sql('The account after the look', 'SELECT ia.webhooks_silent_since FROM app.instagram_accounts ia JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id WHERE ca.public_id = $1', [chaId]))?.[0];
      const want = s0?.webhooks_silent_since ?? rc1.at;
      t.expect("webhooks_silent_since = the oldest found comment's time (kept if it was set before)", `${isoOf(s0?.webhooks_silent_since)} → ${isoOf(s1?.webhooks_silent_since)} (oldest found ${isoOf(rc1.at)})`, sameTime(s1?.webhooks_silent_since, want, 1000));
      const notes = async (label) =>
        (await t.sql(label, `SELECT n.public_id, n.type, n.data, n.created_at FROM "notify".notifications n WHERE n.type = 'automation.stopped' AND n.data->>'problem' = 'missed_comments_found' AND n.created_at >= $1 AND COALESCE(n.data->>'dedupe_key', $2) LIKE $2 ORDER BY n.created_at`, [new Date(startNotes).toISOString(), `owner-problem:${chaId}:missed_comments_found:%`])) || [];
      const n1 = await notes('Missed-comments notices since the look');
      t.expect("One automation.stopped notice with data.problem = 'missed_comments_found' and count 2", n1.map((n) => JSON.stringify(n.data)).join(' · ') || 'none', n1.filter((n) => Number(n.data?.count) === 2).length === 1);
      const api = await t.meepzo.call('GET', '/api/v1/notify/notifications');
      const items = listItems(api).filter((n) => n.type === 'automation.stopped' && n.data?.problem === 'missed_comments_found' && msOf(n.created_at) >= startNotes);
      t.expect('GET /api/v1/notify/notifications lists it', `${api.status}: ${items.map((n) => JSON.stringify(n.data)).join(' · ') || 'none'}`, api.status === 200 && items.some((n) => Number(n.data?.count) === 2));
      t.step('Another missed comment found in the same 6-hour slot (on P2, due at the next sweep)');
      const u3 = t.newUser({ tag: 'm3' });
      const rc3 = await refusedComment(t, u3, P2.post, `third ${uniq(t, 'm')}`);
      t.expect('Its webhook refused', `${rc3.status}`, rc3.status >= 400);
      const due2 = lookDueAt(P2.row);
      const startNotes2 = Date.now();
      after = t.lastCallId();
      mark = logMark();
      const r2 = await waitForLook(t, [P2.post], { after, deadline: due2 });
      t.must('The next look read P2', readText(r2[P2.post.id]), r2[P2.post.id].length > 0);
      await t.sleep(5000);
      const l2 = lookLines(t, mark, chaId);
      t.expect('That look found it (foundCommentCount ≥ 1)', logText(l2), l2.some((o) => Number(o.foundCommentCount) >= 1));
      const sameSlot = Math.floor(Date.now() / (6 * HOUR)) === slot;
      const n2 = ((await t.sql('Missed-comments notices since the 2nd look', `SELECT n.public_id, n.data, n.created_at FROM "notify".notifications n WHERE n.type = 'automation.stopped' AND n.data->>'problem' = 'missed_comments_found' AND n.created_at >= $1 AND COALESCE(n.data->>'dedupe_key', $2) LIKE $2`, [new Date(startNotes2).toISOString(), `owner-problem:${chaId}:missed_comments_found:%`])) || []).filter((n) => Number(n.data?.count) === 1);
      if (!sameSlot) {
        // Only when all else passed: a failed check above must stay a FAIL.
        notPossibleIfPassed(t, 'The 6-hour notice slot changed between the two looks (the case ran across a slot boundary), so "no second notice in the same slot" cannot be judged. Steps before this were checked.');
        return;
      }
      t.expect('No second notice in the same 6-hour slot', `${n2.length} new notice(s) with count 1`, n2.length === 0);
    },
  },
  {
    ...base,
    id: 'S-INTAKE-27',
    title: 'Gap brings the look forward',
    lane: 'any',
    restartMode: 'scaled-sweeps',
    // db_row_change: a watcher on magnozy_ti only (a trigger that records each change of the two check times into
    // ti_watch.comment_check_moves; removed at the end). The sweep duty sets both times to now() and, in the same
    // duty, claims the account and sets them again within milliseconds, so no outside read can see "moved to now".
    needs: ['db_row_change'],
    timeoutMs: 45 * MIN,
    async run(t) {
      const chaId = await cha(t);
      const w = await watchPost(t, {});
      useSettings(t, w.auto, 'a comment automation on post P; P is watched');
      const lastHook = Date.now();
      const acc = 'SELECT ia.next_comment_check_at FROM app.instagram_accounts ia JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id WHERE ca.public_id = $1';
      t.step('No comment webhook for 10 min; the account\'s next check must be 11–20 min away');
      const end = Date.now() + 35 * MIN;
      let next = null;
      while (Date.now() < end) {
        next = msOf((await pollRows(t, acc, [chaId], () => true, 1000))?.[0]?.next_comment_check_at);
        const away = next - Date.now();
        if (Date.now() - lastHook >= 10 * MIN + 10_000 && away >= 11 * MIN && away <= 20 * MIN) break;
        await t.sleep(10_000);
      }
      const away = next - Date.now();
      t.must('Setup: 10 min without a comment webhook, next check 11–20 min away', `${Math.round((Date.now() - lastHook) / 1000)} s since the last comment; next check in ${Math.round(away / 1000)} s`, away >= 11 * MIN && away <= 20 * MIN);
      const mark = logMark();
      const after = t.lastCallId();
      t.step('Setup (magnozy_ti only): a watcher records every change of the account\'s next_comment_check_at and P\'s comments_next_check_at');
      const db = await openOwnerSession(t, { label: 'S-INTAKE-27 check-time watcher' });
      const caRow = (await db.query('SELECT id FROM app.channel_accounts WHERE public_id = $1', [chaId])).rows[0];
      t.must('Setup: the account\'s channel account row', caRow ? `id ${caRow.id}` : 'none', !!caRow);
      const caNum = Number(caRow.id);
      const pid = String(w.post.id).replace(/[^0-9A-Za-z_]/g, '');
      await db.query(`CREATE SCHEMA IF NOT EXISTS ti_watch;
CREATE TABLE IF NOT EXISTS ti_watch.comment_check_moves (id bigserial PRIMARY KEY, table_name text, row_id bigint, channel_account_id bigint, old_at timestamptz, new_at timestamptz, transaction_now timestamptz, recorded_at timestamptz DEFAULT clock_timestamp());
CREATE OR REPLACE FUNCTION ti_watch.record_comment_check_move() RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $f$
BEGIN
  BEGIN
    IF TG_TABLE_NAME = 'instagram_accounts' THEN
      INSERT INTO ti_watch.comment_check_moves (table_name, row_id, channel_account_id, old_at, new_at, transaction_now) VALUES (TG_TABLE_NAME, NEW.id, NEW.channel_account_id, OLD.next_comment_check_at, NEW.next_comment_check_at, now());
    ELSE
      INSERT INTO ti_watch.comment_check_moves (table_name, row_id, channel_account_id, old_at, new_at, transaction_now) VALUES (TG_TABLE_NAME, NEW.id, NEW.channel_account_id, OLD.comments_next_check_at, NEW.comments_next_check_at, now());
    END IF;
  EXCEPTION WHEN others THEN NULL;
  END;
  RETURN NEW;
END $f$;
DROP TRIGGER IF EXISTS ti_watch_s_intake_27 ON app.instagram_accounts;
DROP TRIGGER IF EXISTS ti_watch_s_intake_27 ON app.instagram_media;
CREATE TRIGGER ti_watch_s_intake_27 AFTER UPDATE OF next_comment_check_at ON app.instagram_accounts FOR EACH ROW WHEN (NEW.channel_account_id = ${caNum}) EXECUTE FUNCTION ti_watch.record_comment_check_move();
CREATE TRIGGER ti_watch_s_intake_27 AFTER UPDATE OF comments_next_check_at ON app.instagram_media FOR EACH ROW WHEN (NEW.channel_account_id = ${caNum} AND NEW.instagram_media_id = '${pid}') EXECUTE FUNCTION ti_watch.record_comment_check_move();`);
      let watchOn = true;
      const dropWatch = async () => {
        if (!watchOn) return;
        watchOn = false;
        try {
          await db.query('DROP TRIGGER IF EXISTS ti_watch_s_intake_27 ON app.instagram_accounts; DROP TRIGGER IF EXISTS ti_watch_s_intake_27 ON app.instagram_media; DROP FUNCTION IF EXISTS ti_watch.record_comment_check_move(); DROP TABLE IF EXISTS ti_watch.comment_check_moves; DROP SCHEMA IF EXISTS ti_watch;');
          t.log('Clean-up (magnozy_ti): the check-time watcher (2 triggers, function, table, schema ti_watch) removed');
        } catch (e) {
          t.log(`Clean-up: removing the watcher failed: ${e.message}`);
        }
      };
      onEnd(t, dropWatch);
      t.log(`Setup (magnozy_ti): watcher on channel account ${caNum} and P ${pid} (triggers ti_watch_s_intake_27)`);
      const lines = await (async () => {
        const e = Date.now() + 2 * MIN;
        while (Date.now() < e) {
          const l = readLog(mark, { msg: 'app.instagram_webhook.missed_comment_gap_found' });
          if (l.length) return l;
          await t.sleep(1000);
        }
        return [];
      })();
      t.expect('Log app.instagram_webhook.missed_comment_gap_found with movedCount', logText(lines), lines.some((o) => Number(o.movedCount) >= 1));
      await t.sleep(3000);
      const moves = (await db.query('SELECT table_name, old_at, new_at, transaction_now, recorded_at FROM ti_watch.comment_check_moves ORDER BY id')).rows;
      t.log(`Watcher rows (magnozy_ti ti_watch.comment_check_moves): ${moves.map((m) => `${m.table_name} ${isoOf(m.old_at)} → ${isoOf(m.new_at)} (tx now ${isoOf(m.transaction_now)})`).join(' | ') || 'none'}`);
      const movedOf = (tbl) => moves.find((m) => m.table_name === tbl && msOf(m.old_at) > msOf(m.transaction_now) && msOf(m.new_at) <= msOf(m.transaction_now) + 1000) || null;
      const mA = movedOf('instagram_accounts');
      const mP = movedOf('instagram_media');
      const acc2 = mA ? { next_comment_check_at: mA.new_at } : (await t.sql('The account after the gap pass', acc, [chaId]))?.[0];
      const p = mP ? { comments_next_check_at: mP.new_at } : await mediaRow(t, w.post.id, 'P after the gap pass');
      const at = mA ? msOf(mA.recorded_at) : Date.now();
      const atP = mP ? msOf(mP.recorded_at) : Date.now();
      await dropWatch();
      t.expect('next_comment_check_at and P\'s comments_next_check_at moved to now', `account ${isoOf(acc2?.next_comment_check_at)}, P ${isoOf(p?.comments_next_check_at)}${mA || mP ? ` (watcher: written at ${isoOf(at)} / ${isoOf(atP)})` : ''}`, msOf(acc2?.next_comment_check_at) <= at + 2 * MIN && msOf(p?.comments_next_check_at) <= atP + MIN);
      const reads = await t.waitFor(() => (commentReads(t, w.post.id, after).length ? commentReads(t, w.post.id, after) : null), { timeout: 3 * MIN });
      t.expect('A look job missed-comments-round-<cha>-due-<minute> runs and reads P', readText(reads), !!reads?.length);
      const l2 = lookLines(t, mark, chaId);
      t.expect('…its job id is missed-comments-round-<cha>-due-<minute>', logText(l2), l2.some((o) => new RegExp(`^missed-comments-round-${chaId}-due-\\d+$`).test(o.jobId || '')));
    },
  },
];
