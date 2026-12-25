// Flow list, group RUN: the 7-day wait end and the "next post" automation (SINGLE-TEST-CASES.md "### RUN", S-RUN-01 … 09).
// meepzo-be's clock never moves: the 7-day cases move her stored run times back with POST /test/meepzo/move-time
// (needs: move_time, the time-jump block). The "next post" cases wait for meepzo-be's own schedules (UTC):
// the link sweep every 15 minutes (:00 :15 :30 :45) and the missed-comment round every 30 minutes (:00 :30).
import { statSync } from 'node:fs';
import { MIN, useSettings, notPossibleIfPassed, pollSql, onEnd } from './_flow.js';
import { waitUser } from './_helpers.js';

const H = await import(`./_offrunfile.js?v=${statSync(new URL('./_offrunfile.js', import.meta.url)).mtimeMs}`);
const {
  SEC, sendsOf, sendText, sendsTo, fmt, sleepUntil, autoRow, autoRowQuiet, outOf, OUT_COLS, runsOfAuto, RUN_COLS,
  eventsOf, EV_COLS, evOf, eventsDone, commentAs, waitDm, expectHello, commentAuto, dmAuto, logMark, waitLogLines,
  logText, logLines, waitRun, helloWaiting, tapHello, nextSlot, otherWorld, fakeOn, callsOn, lastCallOn, autoOn, chaOf,
  resetUsage, usageLow,
} = H;

const base = { list: 'single', group: 'RUN' };
const newPost = (t) => t.post({ keyword: '' });
const mineOf = (rows, users) => (rows || []).filter((r) => users.some((u) => r.user_id === String(u.id)));
const LINK_COLS = ['status', 'next_post_status', 'target_instagram_media_id', 'target_starts_at', 'next_post_linked_at'];

/** The B7 (list posts) calls of this lane after a call id. */
const b7Of = (t, after) => t.calls({ after }).filter((c) => c.code === 'B7');
const limitOf = (c) => (`${c.path || ''} ${c.request || ''} ${c.summary || ''}`.match(/limit=(\d+)/) || [])[1] || null;

/** Waits until the automation is linked, or the time passes. Returns the row (logged). */
async function waitLinked(t, autoId, until, label = 'The next-post automation') {
  while (Date.now() < until) {
    const r = await autoRowQuiet(t, autoId);
    if (r?.next_post_status === 'linked') break;
    await t.sleep(5 * SEC);
  }
  return autoRow(t, autoId, label);
}

/** Media rows of these post ids on this account. */
const mediaOf = (t, postIds, label = 'The posts in app.instagram_media') =>
  t.sql(label, `SELECT m.instagram_media_id, m.comments_next_check_at, m.comments_checked_at, m.created_at FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id WHERE ca.provider_account_id = $1 AND m.instagram_media_id = ANY($2) ORDER BY m.id`, [String(t.accountUserId), postIds.map(String)]);

/** Moves her stored run times back (POST /test/meepzo/move-time, what runs). */
// A real time pass moves her run AND her last opening message (app.contact_activities.last_opening_message_at):
// meepzo-be's slow lane keeps one opening message per person per SLOW_LANE_SETTINGS.personGapHours
// (instagram-slow-lane.service.ts:369-377), so moving only 'runs' would hold her next hello ~24 h (S-RUN-01, 14 Dec).
async function moveRuns(t, user, opts) {
  const r = await t.fakeApi('POST', '/test/meepzo/move-time', { user: user.id, what: ['runs', 'opening'], ...opts });
  t.log(`move-time @${user.username} ${JSON.stringify(opts)}: ${JSON.stringify(r).slice(0, 300)}`);
  return r;
}

export default [
  /* ---------------- S-RUN-01 … 03: the 7-day wait end ---------------- */
  {
    ...base,
    id: 'S-RUN-01',
    title: '7-day wait end (hourly)',
    lane: 'any',
    needs: ['move_time'],
    relatedTo: ['S-OFF-22', 'S-RUN-02'],
    timeoutMs: 10 * MIN,
    // The hourly automation-run-wait-expiry job runs at the top of the UTC hour.
    timeoutFor: () => nextSlot(60, Date.now() + 4 * MIN) - Date.now() + 10 * MIN,
    async run(t) {
      // The list says "move waiting_since_at back 8 days by SQL"; the fake's clock does not help (meepzo-be stamps
      // waiting_since_at with its own now), so this uses the approved time move of magnozy_ti (move-time, what runs).
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'wait end' });
      useSettings(t, auto, 'SCALED_SWEEPS_ENABLED off (default); her run waits 8 days (moved)');
      const U = t.newUser({ tag: 'u' });
      const { run } = await helloWaiting(t, auto, U, post);
      t.must('Her run has a row in app.automation_run_open_keys', fmt([run], [...RUN_COLS, 'open_keys']), run.open_keys >= 1);
      t.step('Move her run times back 8 days');
      await moveRuns(t, U, { days: 8 });
      const moved = await waitRun(t, auto.id, U, (x) => x.public_id === run.public_id, { timeout: 1000, label: 'Her run after the move' });
      t.must('waiting_since_at is now over 7 days old', moved?.waiting_since_at ?? 'NULL', moved && Date.now() - new Date(moved.waiting_since_at).getTime() > 7 * 24 * 60 * MIN);
      const mark = logMark();
      const movedAt = new Date().toISOString();
      const hourAt = nextSlot(60, Date.now());
      t.step(`Wait for the hourly automation-run-wait-expiry job at ${new Date(hourAt).toISOString()}`);
      await sleepUntil(t, hourAt + 20 * SEC);
      const ended = await waitRun(t, auto.id, U, (x) => x.public_id === run.public_id && x.status === 'cancelled', { timeout: 6 * MIN, label: 'Her run after the hourly job' });
      t.expect('The run: cancelled · wait_expired, cancelled_at set, open key row gone', fmt(ended ? [ended] : [], [...RUN_COLS, 'cancelled_at']), ended?.status === 'cancelled' && ended?.cancel_reason === 'wait_expired' && !!ended?.cancelled_at && ended?.open_keys === 0);
      const evs = await t.sql('Run events after the move (app.automation_run_events)', 'SELECT e.event_type, e.status, e.created_at FROM app.automation_run_events e WHERE e.automation_run_id = $1 AND e.created_at >= $2::timestamptz ORDER BY e.id', [ended?.id ?? run.id, movedAt]);
      t.expect('One status_changed row in app.automation_run_events', fmt(evs, ['event_type', 'status']), (evs || []).filter((e) => e.event_type === 'status_changed').length === 1);
      const out = mineOf(await outOf(t, auto.id, { label: 'Her messages after the end' }), [U]);
      t.expect('None of her messages is still waiting (a waiting one would be cancelled · wait_expired)', fmt(out, OUT_COLS), out.every((x) => x.status !== 'waiting') && out.filter((x) => x.reason === 'wait_expired').every((x) => x.status === 'cancelled'));
      const lines = await waitLogLines(t, mark, 'automation-run-wait-expiry.completed', [], 30 * SEC);
      t.expect('Log automation-run-wait-expiry.completed with scanned and cancelled', logText(lines), lines.some((l) => 'scanned' in l && 'cancelled' in l && Number(l.cancelled) >= 1));
      const hooks = logLines(mark, /end_hook|run_ended_hook|ended_hook/i);
      t.expect('No end-hook work (it fires only with SCALED_SWEEPS_ENABLED on)', logText(hooks), hooks.length === 0);
      // The account's "once per person per post" switch (on by default, meepzo-be D65) holds a second run on the
      // SAME post forever (ignored_reason once_per_post), whatever happened to the first run; so the same-post
      // comment is only logged, and "a new run starts" is checked on a new post (the automation is scope any).
      t.step('She comments the keyword again on the same post (logged), then on a new post: a new run starts');
      const s0 = Date.now();
      const r1 = await commentAs(t, U, auto.keywords[0], post);
      t.must('Her comment on the same post: meepzo-be answered 200', r1.status, r1.status === 200);
      const ev1 = await eventsDone(t, [[U, 'comment']], { since: s0 });
      t.log(`Same post again: ${fmt((ev1 || []).filter((e) => e.user_id === String(U.id)).slice(-1), EV_COLS)} (once_per_post is meepzo-be's once rule, not the old open key)`);
      const since = t.lastCallId();
      const r2 = await commentAs(t, U, auto.keywords[0], newPost(t));
      t.must('Her comment on a new post: meepzo-be answered 200', r2.status, r2.status === 200);
      const again = await waitRun(t, auto.id, U, (x) => x.public_id !== run.public_id, { timeout: 90 * SEC, label: 'Her runs after the new comment' });
      t.expect('A new run starts', fmt(again ? [again] : [], RUN_COLS), !!again);
      await expectHello(t, U, since, 'The new hello came', 150 * SEC);
    },
  },
  {
    ...base,
    id: 'S-RUN-02',
    title: '7-day wait end (scaled sweeps)',
    lane: 'any',
    restartMode: 'scaled-sweeps',
    needs: ['move_time'],
    relatedTo: ['S-RUN-01'],
    timeoutMs: 10 * MIN,
    async run(t) {
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'scaled wait end' });
      const d = await dmAuto(t, { label: 'scaled next DM', hello: false, message: 'TI scaled DM' });
      useSettings(t, [auto, d], 'SCALED_SWEEPS_ENABLED=true; A and B with waiting runs');
      const [A, B] = [t.newUser({ tag: 'a' }), t.newUser({ tag: 'b' })];
      const { run: runA } = await helloWaiting(t, auto, A, post);
      const { run: runB } = await helloWaiting(t, auto, B, post);
      const mark = logMark();
      t.step('Move A\'s run times back 8 days; the every-minute repair duty ends it');
      await moveRuns(t, A, { days: 8 });
      const endA = await waitRun(t, auto.id, A, (x) => x.public_id === runA.public_id && x.status === 'cancelled', { timeout: 3 * MIN, label: 'A run after the repair duty' });
      t.expect('Within a minute or two A\'s run: cancelled · wait_expired, open key gone', fmt(endA ? [endA] : [], RUN_COLS), endA?.cancel_reason === 'wait_expired' && endA?.open_keys === 0);
      const outA = mineOf(await outOf(t, auto.id, { label: 'A messages' }), [A]);
      t.expect('None of A\'s messages still waits (waiting ones cancelled · wait_expired)', fmt(outA, OUT_COLS), outA.every((x) => x.status !== 'waiting'));
      t.step('Move B\'s run back 8 days and right away she DMs the DM keyword');
      await moveRuns(t, B, { days: 8 });
      const since = t.lastCallId();
      const rb = await t.act('dm', { user: B, text: d.keywords[0] });
      t.must('B DM: meepzo-be answered 200', rb.status, rb.status === 200);
      const endB = await waitRun(t, auto.id, B, (x) => x.public_id === runB.public_id && x.status === 'cancelled', { timeout: 60 * SEC, label: 'B old run' });
      t.expect('B\'s overdue run ends cancelled · wait_expired', fmt(endB ? [endB] : [], RUN_COLS), endB?.cancel_reason === 'wait_expired');
      const newB = await waitRun(t, d.id, B, () => true, { timeout: 60 * SEC, label: 'B new run of the DM automation' });
      t.expect('Then her DM starts a new run', fmt(newB ? [newB] : [], RUN_COLS), !!newB);
      const dm = await waitDm(t, B, since, 90 * SEC);
      t.expect('Her new DM comes (B11 200)', dm ? `#${dm.id}` : 'none', !!dm);
      const hourly = logLines(mark, 'automation-run-wait-expiry.completed');
      if (hourly.length) t.expect('The hourly job did nothing (scanned 0, cancelled 0)', logText(hourly), hourly.every((l) => Number(l.scanned) === 0 && Number(l.cancelled) === 0));
      else t.log('No top-of-the-hour came during the case, so the hourly job (step 1: scanned 0, cancelled 0) was not seen; the repair duty did the work.');
    },
  },
  {
    ...base,
    id: 'S-RUN-03',
    title: 'Late answer before the deadline',
    lane: 'any',
    restartMode: 'scaled-sweeps',
    needs: ['move_time'],
    timeoutMs: 45 * MIN,
    async run(t) {
      // Scaled-sweeps block (SCALED_SWEEPS_ENABLED=true). The list's setup is a run waiting for her tap, then the test copy
      // as API only. A case never starts or stops anything: the restart block stops the worker when this case waits for
      // it ("waiting for the worker to stop") and starts it again after the deadline ("waiting for the worker to start").
      const wport = t.env?.TEST_WORKER_HEALTH_PORT || 9190;
      const workerUp = async () => {
        try {
          const r = await fetch(`http://127.0.0.1:${wport}/livez`, { signal: AbortSignal.timeout(2000) });
          return r.status === 200;
        } catch {
          return false;
        }
      };
      const waitWorker = async (up, label, timeout) => {
        t.step(label);
        const end = Date.now() + timeout;
        while (Date.now() < end) {
          if ((await workerUp()) === up) return true;
          await t.sleep(5 * SEC);
        }
        return false;
      };
      if (!(await workerUp())) t.notPossible('Setup: her waiting run needs the worker (start the scaled-sweeps block with API and worker).');
      const post = newPost(t);
      const auto = await commentAuto(t, { label: 'late answer' });
      useSettings(t, auto, 'SCALED_SWEEPS_ENABLED=true; her run made with the worker, then API only');
      const U = t.newUser({ tag: 'u' });
      const since = t.lastCallId();
      const r = await commentAs(t, U, auto.keywords[0], post);
      t.must('Her comment: meepzo-be answered 200', r.status, r.status === 200);
      const hello = await waitDm(t, U, since, 60 * SEC);
      t.must('Setup: her hello came (B11 200)', hello ? `#${hello.id}` : 'none', !!hello);
      const run = await waitRun(t, auto.id, U, (x) => x.status === 'waiting', { timeout: 20 * SEC });
      t.must('Her run waits for the tap', fmt(run ? [run] : [], RUN_COLS), !!run);
      const stopped = await waitWorker(false, 'Setup: waiting up to 10 min for the worker to stop (the restart block stops it; the API keeps running)', 10 * MIN);
      if (!stopped) t.notPossible('Setup: the worker did not stop within 10 min (the list needs the API only from here)');
      await moveRuns(t, U, { minutes: 7 * 24 * 60 - 2 });
      const tapAt = Date.now();
      const sinceTap = t.lastCallId();
      t.step('Step 1: she taps the hello now (API only)');
      await tapHello(t, U);
      const ev = await eventsOf(t, [U], { label: 'Her tap row', until: (rows) => rows.some((x) => x.event_kind === 'postback'), timeout: 20 * SEC });
      const e = evOf(ev, U, 'postback');
      t.expect('Her postback row is received, occurred_at before the deadline', fmt([e].filter(Boolean), [...EV_COLS, 'occurred_at']), e?.status === 'received' && new Date(e.occurred_at).getTime() <= tapAt + 5 * SEC);
      t.step('Step 2: wait 3 minutes so the deadline passes');
      await t.sleep(3 * MIN);
      const started = await waitWorker(true, 'Step 3: waiting up to 15 min for the worker to start (the restart block starts it)', 15 * MIN);
      if (!started) t.notPossible('Step 3: the worker did not start within 15 min');
      t.step('Step 4: the every-minute duty and intake run');
      const ev2 = await eventsDone(t, [[U, 'postback']], { label: 'Her tap row after the worker started', timeout: 3 * MIN });
      const e2 = evOf(ev2, U, 'postback');
      t.expect('Step 4: intake takes her tap (postback processed)', fmt([e2].filter(Boolean), EV_COLS), e2?.status === 'processed');
      const dm = await waitDm(t, U, sinceTap, 3 * MIN);
      const run2 = await waitRun(t, auto.id, U, (x) => x.public_id === run.public_id, { timeout: 1000, label: 'Her run after the worker started' });
      t.expect('Step 4: her run is not ended wait_expired (her answer came before the deadline)', fmt(run2 ? [run2] : [], RUN_COLS), !!run2 && run2.cancel_reason !== 'wait_expired');
      t.expect('Step 5: the fake logs the B11 of her next DM (200)', dm ? `#${dm.id}` : 'none', !!dm);
    },
  },

  /* ---------------- S-RUN-04 … 09: the "next post" automation ---------------- */
  {
    ...base,
    id: 'S-RUN-04',
    title: 'Next post: link',
    lane: 'any',
    relatedTo: ['S-RUN-05', 'S-RUN-07'],
    timeoutMs: 10 * MIN,
    timeoutFor: () => nextSlot(15, Date.now() + MIN) - Date.now() + 8 * MIN,
    async run(t) {
      const auto = await commentAuto(t, { label: 'next post', scope: 'next' });
      useSettings(t, auto, 'target_scope next');
      const row0 = await autoRow(t, auto.id, 'After go-live');
      t.must('next_post_status = waiting and target_starts_at set', fmt([row0], LINK_COLS), row0?.next_post_status === 'waiting' && !!row0?.target_starts_at);
      t.step('Fake: publish two new posts, one after the other');
      await t.sleep(2 * SEC);
      const p1 = newPost(t);
      await t.sleep(2 * SEC);
      const p2 = newPost(t);
      const mark = logMark();
      const since = t.lastCallId();
      const slot = nextSlot(15);
      t.step(`Wait for the sweep-next-post-linking job at ${new Date(slot).toISOString()}`);
      const row = await waitLinked(t, auto.id, slot + 5 * MIN, 'The automation after the link job');
      const b7 = b7Of(t, since);
      t.expect('Fake: B7 (list posts) with limit 25', b7.map((c) => `#${c.id} limit=${limitOf(c)} ${c.status}`).join(', ') || 'none', b7.some((c) => limitOf(c) === '25'));
      t.expect('next_post_status linked, target = the older of the two new posts, next_post_linked_at set', `${fmt([row], LINK_COLS)} · older post ${p1.id}`, row?.next_post_status === 'linked' && String(row?.target_instagram_media_id) === String(p1.id) && !!row?.next_post_linked_at);
      const media = await mediaOf(t, [p1.id, p2.id]);
      t.expect('Both posts are in app.instagram_media', fmt(media, ['instagram_media_id']), (media || []).length === 2);
      const lines = await waitLogLines(t, mark, 'app.automation.next_post_linked', [auto.id], 20 * SEC);
      const any = lines.length ? lines : logLines(mark, 'app.automation.next_post_linked');
      t.expect('Log app.automation.next_post_linked', logText(any), any.length > 0);
    },
  },
  {
    ...base,
    id: 'S-RUN-05',
    title: 'Next post: comment first',
    lane: 'any',
    relatedTo: ['S-RUN-04'],
    timeoutMs: 8 * MIN,
    timeoutFor: () => nextSlot(15, Date.now() + 4 * MIN) - Date.now() + 5 * MIN,
    async run(t) {
      const auto = await commentAuto(t, { label: 'next comment first', scope: 'next', publicReply: true });
      useSettings(t, auto, 'target_scope next; the first comment comes before the link job');
      const row0 = await autoRow(t, auto.id, 'After go-live');
      t.must('Setup: next_post_status waiting', fmt([row0], LINK_COLS), row0?.next_post_status === 'waiting');
      await t.sleep(2 * SEC);
      const post = t.post({ keyword: auto.keywords[0] });
      const U = t.newUser({ tag: 'u' });
      const since = t.lastCallId();
      t.step('Right away a new user comments the keyword on the new post');
      const r = await commentAs(t, U, auto.keywords[0], post);
      t.must('Her comment: meepzo-be answered 200', r.status, r.status === 200);
      const cs = await waitUser(t, U, since, (x) => x.some((c) => c.code === 'B11' && c.status === 200) && x.some((c) => c.code === 'B12' && c.status === 200), 150 * SEC);
      const b9 = t.calls({ after: since }).filter((c) => c.code === 'B9' && String(c.path || '').includes(String(post.id)));
      t.expect('Intake reads the post from the fake (B9)', b9.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none', b9.length > 0);
      const row = await autoRow(t, auto.id, 'The automation after her comment');
      t.expect('Linked at intake: next_post_status linked, target = the new post', fmt([row], LINK_COLS), row?.next_post_status === 'linked' && String(row?.target_instagram_media_id) === String(post.id));
      const run = await waitRun(t, auto.id, U, () => true, { timeout: 10 * SEC, label: 'Her run' });
      t.expect('Her comment starts a run; the fake logs B11 and B12', `${fmt(run ? [run] : [], RUN_COLS)} · ${sendText(sendsOf(cs))}`, !!run && sendsOf(cs).some((c) => c.code === 'B11' && c.status === 200) && sendsOf(cs).some((c) => c.code === 'B12' && c.status === 200));
      const slot = nextSlot(15);
      t.step(`Wait for the next link job (${new Date(slot).toISOString()}): nothing changes for this automation`);
      await sleepUntil(t, slot + 2 * MIN);
      const row2 = await autoRow(t, auto.id, 'After the next link job');
      t.expect('The link job changes nothing (same target, same next_post_linked_at)', `${fmt([row], LINK_COLS)} → ${fmt([row2], LINK_COLS)}`, row2?.next_post_status === 'linked' && String(row2?.target_instagram_media_id) === String(row?.target_instagram_media_id) && String(row2?.next_post_linked_at) === String(row?.next_post_linked_at));
    },
  },
  {
    ...base,
    id: 'S-RUN-06',
    title: 'Next post: two automations',
    lane: 'any',
    timeoutMs: 10 * MIN,
    timeoutFor: () => nextSlot(15, Date.now() + MIN) - Date.now() + 8 * MIN,
    async run(t) {
      const a1 = await commentAuto(t, { label: 'next one', scope: 'next' });
      const a2 = await commentAuto(t, { label: 'next two', scope: 'next' });
      useSettings(t, [a1, a2], 'two target_scope next automations, different keywords');
      await t.sleep(2 * SEC);
      t.step('Fake: publish one new post');
      const post = newPost(t);
      const slot = nextSlot(15);
      t.step(`Wait for the link job at ${new Date(slot).toISOString()}`);
      await waitLinked(t, a1.id, slot + 5 * MIN, 'First automation');
      await waitLinked(t, a2.id, Date.now() + 30 * SEC, 'Second automation');
      const rows = await t.sql('Both automations', 'SELECT name, public_id, next_post_status, target_instagram_media_id, next_post_linked_at FROM app.automations WHERE public_id = ANY($1) ORDER BY id', [[a1.id, a2.id]]);
      t.expect('One post is linked to every waiting next automation at once', `${fmt(rows, ['name', 'next_post_status', 'target_instagram_media_id'])} · post ${post.id}`, (rows || []).length === 2 && rows.every((r) => r.next_post_status === 'linked' && String(r.target_instagram_media_id) === String(post.id)));
      t.step('One person comments the first keyword, another the second');
      const [U1, U2] = [t.newUser({ tag: 'one' }), t.newUser({ tag: 'two' })];
      const since = t.lastCallId();
      const r1 = await commentAs(t, U1, a1.keywords[0], post);
      const r2 = await commentAs(t, U2, a2.keywords[0], post);
      t.must('Both comments: meepzo-be answered 200', `${r1.status}, ${r2.status}`, r1.status === 200 && r2.status === 200);
      await expectHello(t, U1, since, 'Hello', 150 * SEC);
      await expectHello(t, U2, since, 'Hello', 150 * SEC);
      const runs = await runsOfAuto(t, [a1.id, a2.id], { label: 'Runs of both automations' });
      const of = (u) => (runs || []).filter((r) => r.user_id === String(u.id)).map((r) => r.automation);
      t.expect('Each run belongs to the automation of her keyword', `U1 → ${of(U1).join(',') || 'none'} · U2 → ${of(U2).join(',') || 'none'}`, of(U1).length === 1 && of(U1)[0] === a1.id && of(U2).length === 1 && of(U2)[0] === a2.id);
    },
  },
  {
    ...base,
    id: 'S-RUN-07',
    title: 'Next post: watch starts',
    lane: 'any',
    relatedTo: ['S-RUN-04'],
    timeoutMs: 10 * MIN,
    // The link job (≤ 15 min), then the next missed-comment round (:00 / :30 UTC).
    timeoutFor: () => nextSlot(30, nextSlot(15, Date.now() + MIN) + 30 * SEC) - Date.now() + 8 * MIN,
    async run(t) {
      const auto = await commentAuto(t, { label: 'next watch', scope: 'next' });
      useSettings(t, auto, 'target_scope next; a comment that only the missed-comment look can find');
      await t.sleep(2 * SEC);
      const post = newPost(t);
      const slot = nextSlot(15);
      t.step(`Wait for the link job at ${new Date(slot).toISOString()}`);
      const row = await waitLinked(t, auto.id, slot + 5 * MIN, 'The automation after the link job');
      t.must('The post is linked', fmt([row], LINK_COLS), row?.next_post_status === 'linked' && String(row?.target_instagram_media_id) === String(post.id));
      const linkedAt = new Date(row.next_post_linked_at).getTime();
      const media = await mediaOf(t, [post.id], 'The linked post (app.instagram_media)');
      const next = media?.[0]?.comments_next_check_at ? new Date(media[0].comments_next_check_at).getTime() : null;
      t.expect('comments_next_check_at for that post is about the link time', `${media?.[0]?.comments_next_check_at ?? 'NULL'} · linked ${row.next_post_linked_at}`, next != null && Math.abs(next - linkedAt) < 2 * MIN);
      t.step('A new comment whose webhook never reaches meepzo-be (fake: wrong signature on that one webhook)');
      const U = t.newUser({ tag: 'u' });
      t.setSwitch('wrong_signature', { times: 1 });
      const since = t.lastCallId();
      const r = await commentAs(t, U, auto.keywords[0], post);
      t.log(`Her comment ${r.comment_id}: meepzo-be answered ${r.status} (refused on purpose)`);
      const key = `comment:${r.comment_id}`;
      const k0 = await t.sql('Her comment key before the round', 'SELECT event_key, status FROM app.instagram_webhook_events WHERE event_key = $1', [key]);
      t.must('Setup: meepzo-be has no row for her comment yet', fmt(k0, ['event_key', 'status']), (k0 || []).length === 0);
      const round = nextSlot(30, Math.max(Date.now(), next ?? Date.now()) - 1);
      t.step(`Wait for the missed-comment round at ${new Date(round).toISOString()}`);
      await sleepUntil(t, round + 10 * SEC);
      await pollSql(t, 'SELECT event_key FROM app.instagram_webhook_events WHERE event_key = $1', [key], (rows) => rows.length > 0, { timeout: 4 * MIN });
      const b18 = t.calls({ after: since }).filter((c) => c.code === 'B18' && String(c.path || '').includes(String(post.id)));
      t.expect('On the round the fake logs B18 (list comments) for that post', b18.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none', b18.length > 0);
      const k1 = await t.sql('Her comment key after the round', 'SELECT event_key, event_kind, status, skip_reason FROM app.instagram_webhook_events WHERE event_key = $1', [key]);
      t.expect(`The comment is saved with key ${key}`, fmt(k1, ['event_key', 'event_kind', 'status']), (k1 || []).length === 1);
      const run = await waitRun(t, auto.id, U, () => true, { timeout: 60 * SEC, label: 'Her run' });
      const dm = await waitDm(t, U, since, 2 * MIN);
      t.expect('It is taken in like a webhook comment: a run starts and her hello comes', `${fmt(run ? [run] : [], RUN_COLS)} · ${dm ? `#${dm.id} B11 200` : 'no hello'}`, !!run && !!dm);
    },
  },
  {
    ...base,
    id: 'S-RUN-08',
    title: 'Next post: never ends',
    lane: 'any',
    timeoutMs: 10 * MIN,
    // Two 15-minute link rounds.
    timeoutFor: () => nextSlot(15, nextSlot(15, Date.now() + MIN)) - Date.now() + 6 * MIN,
    async run(t) {
      const auto = await commentAuto(t, { label: 'next never', scope: 'next' });
      useSettings(t, auto, 'target_scope next; no new post');
      const since = t.lastCallId();
      const s1 = nextSlot(15);
      const s2 = nextSlot(15, s1);
      t.step(`Let the link job run two rounds (${new Date(s1).toISOString()}, ${new Date(s2).toISOString()}) with no new post`);
      await sleepUntil(t, s2 + 2 * MIN);
      const b7 = b7Of(t, since);
      const rounds = new Set(b7.map((c) => Math.floor(c.created_at / (15 * MIN))));
      t.expect('The fake logs B7 on each round', b7.map((c) => `#${c.id} ${new Date(c.created_at).toISOString().slice(11, 19)} ${c.status}`).join(', ') || 'none', rounds.size >= 2);
      const g = await H.getAuto(t, auto.id);
      t.expect('GET /automations/:id: next_post_status stays waiting (nothing linked)', `${g?.next_post_status ?? g?.next_post?.status ?? JSON.stringify(g).slice(0, 120)} · target ${g?.target_instagram_media_id ?? 'NULL'}`, (g?.next_post_status ?? g?.next_post?.status) === 'waiting' && !g?.target_instagram_media_id);
      const con = await t.sql('The check constraint chk_automations_next_post_status', "SELECT conname, pg_get_constraintdef(oid) AS def FROM pg_constraint WHERE conname = 'chk_automations_next_post_status'");
      t.expect('The constraint allows only waiting and linked (no expired status)', fmt(con, ['conname', 'def']), (con || []).length === 1 && /waiting/.test(con[0].def) && /linked/.test(con[0].def) && !/expired/.test(con[0].def));
      t.log('Optional step 4 (target_starts_at moved back 30 days) not done: the approved time move does not cover automations.');
    },
  },
  {
    ...base,
    id: 'S-RUN-09',
    title: 'Next post: limits',
    lane: 'alone',
    needs: ['more_accounts:3'],
    timeoutMs: 12 * MIN,
    // One 15-minute link round, three accounts side by side: this one (120 posts), B (usage 85 %), C (B7 down).
    timeoutFor: () => nextSlot(15, Date.now() + 3 * MIN) - Date.now() + 24 * MIN,
    async run(t) {
      // No stored time moves: the fake makes the posts after go-live, so they are newer than target_starts_at.
      // The link job reads each account's own usage (its business-use-case entries), so the three parts run in one
      // round on three accounts. Alone: usage 85 % also shows in x-app-usage (app-wide), and B and C are other lanes.
      const B = await otherWorld(t);
      const C = B && (await otherWorld(t, [B.userId]));
      t.must('Two more connected accounts (usage part, Graph-error part)', `${B ? `@${B.name}` : 'none'} · ${C ? `@${C.name}` : 'none'}`, !!B && !!C);
      onEnd(t, () => fakeOn(t, C.name, 'DELETE', '/test/switches').catch(() => {}));
      // Usage readings must never leak: meepzo-be keeps B's 85 % until an answer with a usage header replaces it.
      onEnd(t, () => resetUsage(t, B, { timeout: 3 * MIN }));
      // 14 Dec (ENV-USAGE-LEAK): a usage mode an earlier case left on the fake (96 %) made this account's link
      // round pause (next_post_linking_paused usagePercent 96, no B7). Turn the fake's usage off on all three first.
      await t.fakeApi('POST', '/test/usage', { mode: 'off', regain_min: 0 });
      for (const w of [B, C]) await fakeOn(t, w.name, 'POST', '/test/usage', { mode: 'off', regain_min: 0 });
      for (const w of [null, B, C]) {
        const r = await resetUsage(t, w);
        t.must(`Setup: meepzo-be's stored usage reading of ${w ? `@${w.name}` : 'this account'} is low`, fmt([r].filter(Boolean), ['usage_percent', 'wait_until']) || 'no reading', usageLow(r));
      }
      const a1 = await commentAuto(t, { label: 'next limits', scope: 'next' });
      const aB = await autoOn(t, B.cha, { label: 'next limits usage', scope: 'next', hello: true, message: 'TI final DM' });
      const aC = await autoOn(t, C.cha, { label: 'next limits error', scope: 'next', hello: true, message: 'TI final DM' });
      useSettings(t, [a1], `this account: 120 posts · @${B.name}: usage 85 % · @${C.name}: B7 answers 500`);
      await t.sleep(2 * SEC);
      t.step('Fake: 120 new posts on this account (60 twice), one new post on B and on C');
      const made1 = (await t.fakeApi('POST', '/test/posts', { count: 0, no_keyword: 60 })).posts || [];
      const made2 = (await t.fakeApi('POST', '/test/posts', { count: 0, no_keyword: 60 })).posts || [];
      const all = [...made1, ...made2];
      t.must('120 posts made', String(all.length), all.length === 120);
      await fakeOn(t, B.name, 'POST', '/test/posts', { count: 0, no_keyword: 1 });
      await fakeOn(t, C.name, 'POST', '/test/posts', { count: 0, no_keyword: 1 });
      t.step(`@${B.name}: usage 85 %, read by meepzo-be from one Graph answer (a "price" DM)`);
      await fakeOn(t, B.name, 'POST', '/test/usage', { mode: 'fixed', percent: 85, regain_min: 0 });
      const b0 = lastCallOn(B.world);
      const ub = await fakeOn(t, B.name, 'POST', '/test/users', { username: `srun09u_${Date.now().toString(36)}`.slice(0, 30) });
      await fakeOn(t, B.name, 'POST', '/test/act', { type: 'dm', user_id: ub.user.id, text: 'price' });
      const e0 = Date.now() + 90 * SEC;
      while (Date.now() < e0 && !callsOn(B.world, b0, (c) => c.code === 'B11' && c.status === 200).length) await t.sleep(1000);
      t.must(`Setup: @${B.name} answered a Graph call at 85 %`, callsOn(B.world, b0, (c) => c.code === 'B11').map((c) => `#${c.id} ${c.status}`).join(', ') || 'none', callsOn(B.world, b0, (c) => c.code === 'B11' && c.status === 200).length > 0);
      t.step(`@${C.name}: B7 answers 500 (down) until stopped`);
      await fakeOn(t, C.name, 'POST', '/test/switches', { error: 'down', target: 'B7', until_stopped: true });
      const mark = logMark();
      const since = t.lastCallId();
      const sB = lastCallOn(B.world);
      const sC = lastCallOn(C.world);
      const s1 = nextSlot(15);
      t.step(`The link round at ${new Date(s1).toISOString()}`);
      const row1 = await waitLinked(t, a1.id, s1 + 5 * MIN, 'This account\'s automation after the round');
      await t.sleep(30 * SEC);
      const b7 = b7Of(t, since);
      t.expect('This account: at most 4 B7 calls of 25 (100 posts)', b7.map((c) => `#${c.id} limit=${limitOf(c)}`).join(', ') || 'none', b7.length >= 1 && b7.length <= 4 && b7.every((c) => limitOf(c) === '25'));
      const byTime = [...all].sort((x, y) => x.created_at - y.created_at || String(x.id).localeCompare(String(y.id)));
      const oldestRead = byTime[20];
      t.expect('It links the oldest post it read (the 20 oldest are not read)', `${fmt([row1], LINK_COLS)} · oldest read ${oldestRead?.id} · oldest made ${byTime[0]?.id}`, row1?.next_post_status === 'linked' && String(row1?.target_instagram_media_id) === String(oldestRead?.id));
      const paused = logLines(mark, 'app.automation.next_post_linking_paused');
      const rowB = await autoRow(t, aB.id, `@${B.name} automation after the round`);
      const b7B = callsOn(B.world, sB, (c) => c.code === 'B7');
      t.expect(`@${B.name} (usage 85 %): log app.automation.next_post_linking_paused, no B7 call, nothing linked`, `${logText(paused)} · B7 ${b7B.length} · ${fmt([rowB], LINK_COLS)}`, paused.length > 0 && b7B.length === 0 && rowB?.next_post_status === 'waiting');
      const failed = logLines(mark, 'app.automation.next_post_linking_read_failed');
      const rowC = await autoRow(t, aC.id, `@${C.name} automation after the round`);
      const b7C = callsOn(C.world, sC, (c) => c.code === 'B7');
      t.expect(`@${C.name} (B7 down): log app.automation.next_post_linking_read_failed, nothing linked`, `B7 ${b7C.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none'} · ${fmt([rowC], LINK_COLS)} · ${logText(failed)}`, failed.length > 0 && b7C.length > 0 && rowC?.next_post_status === 'waiting');
      t.step('Remove the switch and the usage; meepzo-be reads B\'s usage again from one Graph answer at 1 %');
      await fakeOn(t, C.name, 'DELETE', '/test/switches');
      await resetUsage(t, B);
      await fakeOn(t, B.name, 'POST', '/test/usage', { mode: 'off', regain_min: 0 });
      const b1 = lastCallOn(B.world);
      const ub2 = await fakeOn(t, B.name, 'POST', '/test/users', { username: `srun09v_${Date.now().toString(36)}`.slice(0, 30) });
      await fakeOn(t, B.name, 'POST', '/test/act', { type: 'dm', user_id: ub2.user.id, text: 'price' });
      const e1 = Date.now() + 2 * MIN;
      while (Date.now() < e1 && !callsOn(B.world, b1, (c) => c.code === 'B11' && c.status === 200).length) await t.sleep(1000);
      t.expect(`@${B.name}: a DM goes again after usage off (meepzo-be saw 1 %)`, callsOn(B.world, b1, (c) => c.code === 'B11').map((c) => `#${c.id} ${c.status}`).join(', ') || 'none', callsOn(B.world, b1, (c) => c.code === 'B11' && c.status === 200).length > 0);
    },
  },
];
