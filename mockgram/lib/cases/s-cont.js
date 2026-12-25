// Flow list, group CONT: contacts made from webhook events (SINGLE-TEST-CASES.md "### CONT", S-CONT-01 … 22).
// meepzo-be: contact/contact.service.ts (recordInboundContactEvent, toContactProfileValues), contact/contact.repository.ts
// (upsertInteraction), workers/instagram-contact-profile-read.processor.ts (the profile read task), workers/
// instagram-webhook-intake.processor.ts (contact recording, the profile task at priority 10).
import {
  MIN,
  actCall,
  callById,
  changeItem,
  digitsId,
  expectActOk,
  expectLog,
  FLOW_TEXT,
  logMark,
  makeAutomation,
  notPossibleIfPassed,
  readLog,
  requestBodyOf,
  uniq,
  useSettings,
} from './_flow.js';
import {
  APP,
  activitiesOf,
  allDone,
  contactByPublicId,
  contactsOf,
  eventsOf,
  evLine,
  goodProfile,
  isoOf,
  jobText,
  listItems,
  msOf,
  needLaneAlone,
  newContactDays,
  pollRows,
  profileAnswer,
  profileCalls,
  sameTime,
  taskJob,
  waitProfileTask,
} from './_intake-cont.js';

const base = { list: 'single', group: 'CONT', dependsOn: ['S-HOOK-09'] };
const PROFILE_FIELDS = 'name,username,profile_pic,follower_count,is_user_follow_business,is_business_follow_user';

/* ---------------- small helpers of this group ---------------- */

/** The item time (ms) of a t.act webhook: messaging[0].timestamp, or changes[0].value.timestamp (seconds → ms). */
function sentTime(t, r) {
  const body = requestBodyOf(actCall(t, r).call) || r.payload;
  const e = body?.entry?.[0];
  const m = e?.messaging?.[0];
  if (m?.timestamp != null) return Number(m.timestamp) < 1e12 ? Number(m.timestamp) * 1000 : Number(m.timestamp);
  const v = e?.changes?.[0]?.value;
  if (v?.timestamp != null) return Number(v.timestamp) < 1e12 ? Number(v.timestamp) * 1000 : Number(v.timestamp);
  return e?.time != null ? Number(e.time) * 1000 : null;
}

/** The item time (ms) of a webhook the fake sent by a call id (old-webhook / resend answers). */
function timeOfCall(t, callId) {
  const body = requestBodyOf(callById(t, callId));
  const m = body?.entry?.[0]?.messaging?.[0];
  return m?.timestamp != null ? Number(m.timestamp) : null;
}

/** The fields= of a B10 call (decoded), from its request line. */
function fieldsOf(call) {
  const line = String(call?.request || '').split('\n')[0];
  const m = /[?&]fields=([^&\s]*)/.exec(line);
  return m ? decodeURIComponent(m[1]) : null;
}

/** A DM from a user; checks the 200 OK. Returns { r, mid, at }. */
async function dmFrom(t, user, text = 'hi', label) {
  const r = await t.act('dm', { user, text });
  expectActOk(t, r, label || `DM “${text}” from @${user.username}`);
  return { r, mid: r.message_id, at: sentTime(t, r) };
}

/** A comment from a user on a post; checks the 200 OK. Returns { r, id, at }. */
async function commentFrom(t, user, post, text = 'hi', label) {
  const r = await t.act('comment', { user, post_id: post.id, text });
  expectActOk(t, r, label || `comment “${text}” from @${user.username}`);
  return { r, id: r.comment_id, at: sentTime(t, r) };
}

/** Waits until these people have n done event rows; one check that they are all done. */
async function eventsDone(t, users, n, label = 'Their events are taken in (not received / queued)') {
  // 150 s: a lane can still be draining another case's backlog (S-HOOK-30 left 600+ events on lane 1, 14 Dec).
  const rows = await eventsOf(t, users, { until: allDone(n), timeout: 240_000, label: 'Event rows of these people' });
  t.expect(`${label}: ${n} row(s)`, evLine(rows), rows.length >= n && rows.every((e) => !['received', 'queued'].includes(e.status)));
  return rows;
}

/** Waits for one live contact of a user; one check. Returns the row (or null). */
async function oneContact(t, user, label) {
  const rows = await contactsOf(t, [user], { until: (r) => r.length >= 1, timeout: 30_000, label: label || `Contacts of @${user.username}` });
  t.expect(`${label || `@${user.username}`}: exactly one contact on this account`, rows.map((c) => `${c.public_id} ${c.instagram_user_id}`).join(', ') || 'none', rows.length === 1);
  return rows[0] || null;
}

/** Waits for the profile task of a contact to finish and for its B10 call; returns { job, calls }. */
/**
 * Ends the case not_possible when the fake did not give a user the answer profileAnswer set (its switch was removed
 * by another case on the same lane). The fake prints the body with spaces and its own key order: field by field.
 * (Kept here, not in _intake-cont.js: the fake caches helper modules until it restarts.)
 */
function needOwnAnswer(t, user, calls) {
  const want = t.profileBodies?.[String(user.id)];
  if (!want || !calls?.length) return;
  const text = String(calls[0].response || '');
  const i = text.indexOf('\n\n');
  let got = null;
  try {
    got = JSON.parse(i >= 0 ? text.slice(i + 2) : text);
  } catch {
    got = null;
  }
  const exp = JSON.parse(want);
  const same = !!got && Object.keys(exp).every((k) => JSON.stringify(got[k]) === JSON.stringify(exp[k]));
  if (!same) t.notPossible(`The fake did not give @${user.username} the profile answer this case set (its switch was removed by another case on the same lane). Not a meepzo-be result.`);
}

async function profileRead(t, user, contact, { timeout = 60_000 } = {}) {
  const job = contact ? await waitProfileTask(t, contact.public_id, timeout) : null;
  const calls = await t.waitFor(() => {
    const cs = profileCalls(t, user);
    return cs.length ? cs : null;
  }, { timeout: 15_000 });
  await t.sleep(1500); // the task writes after the call answers
  needOwnAnswer(t, user, calls);
  return { job, calls: calls || [] };
}

/** One check that the contact row has these values (null = NULL, function = test). */
function expectContact(t, label, row, want) {
  const bad = [];
  const got = [];
  for (const [k, v] of Object.entries(want)) {
    const g = row ? row[k] : undefined;
    const ok = typeof v === 'function' ? v(g) : v === null ? g === null : g === v;
    got.push(`${k}=${g === null ? 'NULL' : typeof g === 'string' && g.length > 60 ? `${g.slice(0, 57)}…(${g.length})` : JSON.stringify(g)}`);
    if (!ok) bad.push(k);
  }
  const text = Object.entries(want).map(([k, v]) => `${k} ${typeof v === 'function' ? '(test)' : v === null ? 'NULL' : `= ${JSON.stringify(v).slice(0, 60)}`}`).join(', ');
  return t.expect(`${label}: ${text}`, row ? got.join(', ') : 'no contact row', !!row && bad.length === 0);
}

const cha = async (t) => t.channelAccountId || (await t.meepzo.channelAccount())?.id;

export default [
  {
    ...base,
    id: 'S-CONT-01',
    title: 'First DM creates one contact',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-EVENT-07'],
    async run(t) {
      const u = t.newUser();
      const chaId = await cha(t);
      const ca = await t.sql('This lane\'s channel account (internal id)', 'SELECT id, public_id FROM app.channel_accounts WHERE public_id = $1', [chaId]);
      const before = await newContactDays(t, 'new_contacts per day of this account, before');
      const total0 = before.reduce((s, d) => s + Number(d.new_contacts || 0), 0);
      t.step('The fake sends one DM from a brand-new user');
      const d = await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 1);
      const c = await oneContact(t, u);
      expectContact(t, 'Her contact (app.contacts)', c, {
        channel_account_id: (v) => ca?.[0] && Number(v) === Number(ca[0].id),
        instagram_user_id: String(u.id),
        first_seen_at: (v) => sameTime(v, d.at),
        deleted_at: null,
      });
      t.log(`DM timestamp ${isoOf(d.at)}; first_seen_at ${isoOf(c?.first_seen_at)}`);
      t.step('GET /api/v1/app/contacts lists her once');
      if (c) await profileRead(t, u, c);
      let items = [];
      const end = Date.now() + 20_000;
      while (Date.now() < end) {
        const r = await t.meepzo.call('GET', `${APP}/contacts?channel_account_id=${encodeURIComponent(chaId)}&q=${encodeURIComponent(u.username)}`);
        items = listItems(r).filter((x) => x.instagram_user_id === String(u.id));
        if (items.length) break;
        await t.sleep(1500);
      }
      t.expect('GET /api/v1/app/contacts (her username): one contact, her id, this account', items.map((x) => `${x.id} ${x.instagram_user_id} ${x.channel_account_id}`).join(', ') || 'none', items.length === 1 && items[0].id === c?.public_id && items[0].channel_account_id === chaId);
      t.step('new_contacts day count of this account went up by 1');
      const after = await pollRows(
        t,
        `SELECT coalesce(sum(d.new_contacts), 0)::int AS n FROM app.instagram_analytics_day_counts d JOIN app.channel_accounts ca ON ca.id = d.channel_account_id
         WHERE ca.provider_account_id = $1 AND d.automation_id IS NULL AND d.broadcast_id IS NULL AND d.instagram_media_id IS NULL`,
        [String(t.accountUserId)],
        (r) => Number(r[0]?.n) >= total0 + 1,
        15_000,
      );
      await needLaneAlone(t, 1, 'the account\'s new_contacts +1');
      const days = await newContactDays(t, 'new_contacts per day of this account, after');
      const today = days.find((x) => x.day_date === x.org_today);
      const today0 = before.find((x) => x.day_date === today?.day_date);
      t.expect('app.instagram_analytics_day_counts.new_contacts (account, today): +1', `today ${today?.day_date ?? '?'}: ${today0?.new_contacts ?? 0} → ${today?.new_contacts ?? 0} (all days ${total0} → ${after?.[0]?.n ?? '?'})`, Number(today?.new_contacts ?? 0) === Number(today0?.new_contacts ?? 0) + 1 && Number(after?.[0]?.n) === total0 + 1);
    },
  },
  {
    ...base,
    id: 'S-CONT-02',
    title: 'New contact profile is read from Graph',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      const want = goodProfile(u);
      profileAnswer(t, u, want);
      t.step('Her first DM');
      await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 1);
      const c = await oneContact(t, u);
      if (!c) return;
      const { job, calls } = await profileRead(t, u, c);
      t.expect(`instagram-tasks: one job contact-profile-${c.public_id} at priority 10`, jobText(job), job?.exists && job.priority === 10);
      t.expect(`The fake's call log: one profile GET /{igsid}?fields=${PROFILE_FIELDS}`, calls.map((x) => `${x.status} fields=${fieldsOf(x)}`).join(' · ') || 'none', calls.length === 1 && fieldsOf(calls[0]) === PROFILE_FIELDS && calls[0].status === 200);
      const row = await contactByPublicId(t, c.public_id, 'Her contact after the profile read');
      expectContact(t, 'Profile fields saved', row, {
        username: want.username,
        full_name: want.name,
        profile_picture_url: want.profile_pic,
        followers_count: want.follower_count,
        is_following_account: true,
        follow_checked_at: (v) => v != null,
        is_followed_by_account: false,
      });
    },
  },
  {
    ...base,
    id: 'S-CONT-03',
    title: 'Profile read error keeps the contact',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const u1 = t.newUser({ tag: 'refused' });
      const u2 = t.newUser({ tag: 'down' });
      t.setSwitch('user_gone_2534014', { target: 'B10', user: u1 });
      t.setSwitch('down', { target: 'B10', user: u2 });
      t.log('B10 for the first user: 400 code 100 / 2534014 (a refusal); for the second: 500 (Instagram down)');
      const mark = logMark();
      t.step('Each sends a first DM');
      await dmFrom(t, u1, 'hi');
      await dmFrom(t, u2, 'hi');
      await eventsDone(t, [u1, u2], 2);
      for (const [u, what] of [
        [u1, '400 refusal'],
        [u2, '500'],
      ]) {
        const c = await oneContact(t, u, `@${u.username} (${what})`);
        if (!c) continue;
        const { job, calls } = await profileRead(t, u, c);
        t.log(`${what}: task ${jobText(job)}`);
        await expectLog(t, `${what}: log app.instagram_webhook.contact_profile_read_failed (jobId contact-profile-${c.public_id})`, mark, { msg: 'app.instagram_webhook.contact_profile_read_failed', where: (o) => o.jobId === `contact-profile-${c.public_id}` }, { timeout: 15_000 });
        const row = await contactByPublicId(t, c.public_id, `@${u.username} after the failed read`);
        expectContact(t, `${what}: contact kept with no profile`, row, { instagram_user_id: String(u.id), deleted_at: null, username: null, full_name: null, profile_picture_url: null, followers_count: null });
        await t.sleep(5000);
        const again = profileCalls(t, u);
        t.expect(`${what}: one profile GET only (no retry)`, again.map((x) => `${x.status}`).join(', ') || 'none', again.length === 1 && calls.length === 1);
      }
    },
  },
  {
    ...base,
    id: 'S-CONT-04',
    title: 'Profile read skipped',
    lane: 'any',
    restartMode: 'worker-sending-off',
    timeoutMs: 20 * MIN,
    relatedTo: ['S-CONT-22'],
    async run(t) {
      const u = t.newUser();
      const mark = logMark();
      t.step('A DM from a new user while the worker runs with SENDING_ENABLED=false');
      await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 1);
      const c = await oneContact(t, u);
      if (!c) return;
      let job = null;
      const end0 = Date.now() + 20_000;
      while (Date.now() < end0) {
        job = await taskJob(t, `contact-profile-${c.public_id}`);
        if (job.exists) break;
        await t.sleep(1000);
      }
      t.expect(`instagram-tasks: contact-profile-${c.public_id} waits (not finished)`, jobText(job), job?.exists && !job.finishedOn);
      t.expect('No profile GET yet (the sending gate is closed)', `${profileCalls(t, u).length} call(s)`, profileCalls(t, u).length === 0);
      t.step('Erase her: DELETE /api/v1/app/contacts/{contact_id}');
      const del = await t.meepzo.call('DELETE', `${APP}/contacts/${c.public_id}`);
      t.expect('DELETE /api/v1/app/contacts/{id} answers 2xx', `${del.status}`, del.status >= 200 && del.status < 300);
      t.step('Waiting up to 15 min for the worker to run again with SENDING_ENABLED=true (the restart block does that)');
      const end = Date.now() + 15 * MIN;
      let lines = [];
      while (Date.now() < end) {
        lines = readLog(mark, { msg: /contact_profile_read_(skipped|failed)$/, where: (o) => o.jobId === `contact-profile-${c.public_id}` });
        const j = await taskJob(t, `contact-profile-${c.public_id}`);
        if (lines.length || j.finishedOn || profileCalls(t, u).length) break;
        await t.sleep(5000);
      }
      if (!lines.length && !profileCalls(t, u).length) {
        notPossibleIfPassed(t, 'Steps 1–2 checked (contact made, task waits behind the closed gate, contact erased). Not covered: steps 3–4 need the worker restarted with SENDING_ENABLED=true while this case waits (15 min); it did not happen.');
        return;
      }
      await t.sleep(3000);
      lines = readLog(mark, { msg: /contact_profile_read_(skipped|failed)$/, where: (o) => o.jobId === `contact-profile-${c.public_id}` });
      t.expect('Log app.instagram_webhook.contact_profile_read_skipped for her task', lines.map((o) => o.msg).join(', ') || 'none', lines.some((o) => o.msg === 'app.instagram_webhook.contact_profile_read_skipped'));
      t.expect('The fake\'s call log: no profile GET for her', `${profileCalls(t, u).length} call(s)`, profileCalls(t, u).length === 0);
    },
  },
  {
    ...base,
    id: 'S-CONT-05',
    title: 'Missing profile fields are not blanked',
    lane: 'any',
    dependsOn: ['S-HOOK-09', 'S-CONT-02'],
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      const name = `Anya ${uniq(t)}`;
      profileAnswer(t, u, { name, is_user_follow_business: 'true' });
      t.step(`Her first event: a comment with from.username = ${u.username}`);
      await commentFrom(t, u, post, `nice ${uniq(t, 'c')}`);
      await eventsDone(t, [u], 1);
      const c = await oneContact(t, u);
      if (!c) return;
      const { calls } = await profileRead(t, u, c);
      t.expect('One profile GET (answer: name, no username, is_user_follow_business "true")', calls.map((x) => `${x.status}`).join(', ') || 'none', calls.length === 1);
      const row = await contactByPublicId(t, c.public_id, 'Her contact after the thin answer');
      expectContact(t, 'Stored values kept, the string follow flag not saved, the name saved', row, { username: u.username, is_following_account: null, follow_checked_at: null, full_name: name });
    },
  },
  {
    ...base,
    id: 'S-CONT-06',
    title: 'Profile picture must be https',
    lane: 'any',
    dependsOn: ['S-HOOK-09', 'S-CONT-02'],
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      const want = goodProfile(u, { profile_pic: `http://scontent.xx.fbcdn.net/v/t51/${u.id}_pic.jpg` });
      profileAnswer(t, u, want);
      await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 1);
      const c = await oneContact(t, u);
      if (!c) return;
      const { calls } = await profileRead(t, u, c);
      t.expect('One profile GET (profile_pic http://…)', calls.map((x) => `${x.status}`).join(', ') || 'none', calls.length === 1);
      const row = await contactByPublicId(t, c.public_id, 'Her contact after the read');
      expectContact(t, 'Picture saved as NULL; the other fields saved', row, { profile_picture_url: null, full_name: want.name, followers_count: want.follower_count, username: want.username });
    },
  },
  {
    ...base,
    id: 'S-CONT-07',
    title: 'Follower count must be a whole number ≥ 0',
    lane: 'any',
    dependsOn: ['S-HOOK-09', 'S-CONT-02'],
    timeoutMs: 8 * MIN,
    async run(t) {
      for (const n of [-1, 1.5]) {
        const u = t.newUser({ tag: n < 0 ? 'neg' : 'half' });
        const want = goodProfile(u, { follower_count: n });
        profileAnswer(t, u, want);
        t.step(`follower_count ${n}`);
        await dmFrom(t, u, 'hi');
        await eventsDone(t, [u], 1);
        const c = await oneContact(t, u);
        if (!c) continue;
        const { calls } = await profileRead(t, u, c);
        t.expect(`follower_count ${n}: one profile GET`, calls.map((x) => `${x.status}`).join(', ') || 'none', calls.length === 1);
        const row = await contactByPublicId(t, c.public_id, `Her contact (follower_count ${n})`);
        expectContact(t, `follower_count ${n}: not written (NULL); other fields saved`, row, { followers_count: null, full_name: want.name, username: want.username, profile_picture_url: want.profile_pic });
      }
    },
  },
  {
    ...base,
    id: 'S-CONT-08',
    title: 'Username length edge',
    lane: 'any',
    dependsOn: ['S-HOOK-09', 'S-CONT-02'],
    timeoutMs: 8 * MIN,
    async run(t) {
      const post = t.post({ keyword: '' });
      for (const [tag, uname] of [
        ['empty', ''],
        ['long', `u${'x'.repeat(64)}`],
      ]) {
        const u = t.newUser({ tag });
        profileAnswer(t, u, goodProfile(u, { username: uname }));
        t.step(`Profile answer username "${uname.length > 10 ? `${uname.slice(0, 8)}…(${uname.length})` : uname}" after a DM (a DM carries no username)`);
        await dmFrom(t, u, 'hi');
        await eventsDone(t, [u], 1);
        const c = await oneContact(t, u);
        if (!c) continue;
        await profileRead(t, u, c);
        const row = await contactByPublicId(t, c.public_id, `Her contact (${tag} username)`);
        expectContact(t, `${tag} username (${uname.length} chars): not written, username NULL; the name saved`, row, { username: null, full_name: `Name ${u.username}` });
      }
      const u3 = t.newUser({ tag: 'kept' });
      profileAnswer(t, u3, goodProfile(u3, { username: '' }));
      t.step('A contact that first commented with a username; the profile answer has username ""');
      await commentFrom(t, u3, post, `hello ${uniq(t, 'c')}`);
      await eventsDone(t, [u3], 1);
      const c3 = await oneContact(t, u3);
      if (!c3) return;
      await profileRead(t, u3, c3);
      const row3 = await contactByPublicId(t, c3.public_id, 'The commenter after the read');
      expectContact(t, 'The stored username stays', row3, { username: u3.username });
    },
  },
  {
    ...base,
    id: 'S-CONT-09',
    title: 'Long full name is cut',
    lane: 'any',
    dependsOn: ['S-HOOK-09', 'S-CONT-02'],
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      const core = `Long ${'n'.repeat(290)} end`; // 299 characters
      const name = `   ${core}   `;
      profileAnswer(t, u, goodProfile(u, { name }));
      await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 1);
      const c = await oneContact(t, u);
      if (!c) return;
      await profileRead(t, u, c);
      const row = await contactByPublicId(t, c.public_id, 'Her contact after the read');
      const want = core.slice(0, 255);
      t.expect(`full_name: no outer spaces, 255 characters (answer: ${name.length} with spaces)`, row ? `${row.full_name?.length ?? 'NULL'} chars, starts "${String(row.full_name || '').slice(0, 8)}", ends "${String(row.full_name || '').slice(-4)}"` : 'no row', row?.full_name === want);
    },
  },
  {
    ...base,
    id: 'S-CONT-10',
    title: 'Same person, many events, one contact',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-EVENT-12', 'S-EVENT-16'],
    async run(t) {
      const a = await makeAutomation(t, { trigger: 'dm_keyword', hello: true, message: `Here ${uniq(t)}` });
      useSettings(t, a, 'a DM keyword automation with a hello button, so she can react and tap');
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      t.step(`DM “${a.keywords[0]}” (the automation answers with a button)`);
      await dmFrom(t, u, a.keywords[0]);
      const hello = await t.waitChat(u, FLOW_TEXT.hello, { timeout: 60_000 });
      t.must('The app sent the hello with a button', hello ? hello.text : 'no hello DM', !!hello);
      t.step('A reaction, a tap and a comment from the same user id');
      expectActOk(t, await t.act('react', { user: u }), 'The reaction');
      expectActOk(t, await t.act('tap', { user: u }), 'The tap');
      await commentFrom(t, u, post, `nice ${uniq(t, 'c')}`);
      await eventsDone(t, [u], 4);
      await t.sleep(3000);
      const rows = await contactsOf(t, [u], { label: 'Her contacts after 4 events' });
      t.expect('app.contacts: one row for her instagram_user_id on this account', rows.map((c) => c.public_id).join(', ') || 'none', rows.length === 1);
      const c = rows[0];
      if (!c) return;
      const { job } = await profileRead(t, u, c);
      t.expect(`One contact-profile job (contact-profile-${c.public_id})`, jobText(job), job?.exists);
      await t.sleep(3000);
      const calls = profileCalls(t, u);
      t.expect('One profile GET in the fake\'s call log (no second read)', calls.map((x) => `${x.status} ${String(x.request || '').split('\n').find((l) => /X-Request-Id/i.test(l)) || ''}`).join(' · ') || 'none', calls.length === 1);
    },
  },
  {
    ...base,
    id: 'S-CONT-11',
    title: 'Two events at once, one contact',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const post = t.post({ keyword: '' });
      const u1 = t.newUser({ tag: 'dmc' });
      t.step('One webhook: her DM and her comment (two intake groups)');
      const b1 = await t.fakeApi('POST', '/test/batch', {
        mode: 'one_entry',
        actions: [
          { type: 'dm', user_id: u1.id, text: 'hi' },
          { type: 'comment', user_id: u1.id, post_id: post.id, text: `hi ${uniq(t, 'c')}` },
        ],
      });
      t.expect('The batch webhook was answered 200', (b1.results || []).map((r) => r.status).join(', '), (b1.results || []).length === 2 && b1.results.every((r) => r.status === 200));
      const u2 = t.newUser({ tag: 'cc' });
      t.step('One webhook: two comments of another new person');
      const b2 = await t.fakeApi('POST', '/test/batch', {
        mode: 'one_entry',
        actions: [
          { type: 'comment', user_id: u2.id, post_id: post.id, text: `one ${uniq(t, 'c')}` },
          { type: 'comment', user_id: u2.id, post_id: post.id, text: `two ${uniq(t, 'c')}` },
        ],
      });
      t.expect('The second batch webhook was answered 200', (b2.results || []).map((r) => r.status).join(', '), (b2.results || []).length === 2 && b2.results.every((r) => r.status === 200));
      await eventsDone(t, [u1, u2], 4);
      await t.sleep(3000);
      for (const [u, what] of [
        [u1, 'DM + comment'],
        [u2, 'two comments'],
      ]) {
        const rows = await contactsOf(t, [u], { label: `Contacts of @${u.username} (${what})` });
        t.expect(`${what}: one contact`, rows.map((c) => c.public_id).join(', ') || 'none', rows.length === 1);
        if (!rows[0]) continue;
        const { job } = await profileRead(t, u, rows[0]);
        t.expect(`${what}: one contact-profile job`, jobText(job), job?.exists);
        t.expect(`${what}: one profile GET`, `${profileCalls(t, u).length} call(s)`, profileCalls(t, u).length === 1);
      }
    },
  },
  {
    ...base,
    id: 'S-CONT-12',
    title: 'Comment sets the username; a DM does not blank it',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      profileAnswer(t, u, { name: `Anya ${uniq(t)}` });
      t.log('Her profile answer carries no username, so only the comment can set it');
      t.step(`Her comment with from.username = ${u.username}`);
      await commentFrom(t, u, post, `hello ${uniq(t, 'c')}`);
      await eventsDone(t, [u], 1);
      const c = await oneContact(t, u);
      if (!c) return;
      await profileRead(t, u, c);
      expectContact(t, 'After the comment', await contactByPublicId(t, c.public_id, 'Her contact after the comment'), { username: u.username });
      t.step('Her DM (no username)');
      await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 2);
      expectContact(t, 'After the DM', await contactByPublicId(t, c.public_id, 'Her contact after the DM'), { username: u.username });
    },
  },
  {
    ...base,
    id: 'S-CONT-13',
    title: 'New username on a later comment',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      profileAnswer(t, u, { name: `Anya ${uniq(t)}` });
      await commentFrom(t, u, post, `hello ${uniq(t, 'c')}`);
      await eventsDone(t, [u], 1);
      const c = await oneContact(t, u);
      if (!c) return;
      await profileRead(t, u, c);
      const before = await contactByPublicId(t, c.public_id, 'Her contact before the new username');
      expectContact(t, 'First username', before, { username: u.username });
      await t.sleep(1500);
      const newName = `${u.username.slice(0, 24)}_new`;
      t.step(`The same id comments again with from.username = ${newName}`);
      const id = digitsId('8');
      const r = await t.act('custom_item', { user: u, change: changeItem('comments', { id, text: `again ${uniq(t, 'c')}`, from: { id: String(u.id), username: newName }, media: { id: String(post.id), media_product_type: post.product_type || 'FEED' }, timestamp: Math.floor(Date.now() / 1000) }) });
      expectActOk(t, r, 'The second comment');
      await eventsDone(t, [u], 2);
      const after = await contactByPublicId(t, c.public_id, 'Her contact after the new username');
      expectContact(t, 'Username updated and updated_at moved', after, { username: newName, updated_at: (v) => msOf(v) > msOf(before?.updated_at) });
      t.log(`updated_at ${isoOf(before?.updated_at)} → ${isoOf(after?.updated_at)}`);
    },
  },
  {
    ...base,
    id: 'S-CONT-14',
    title: 'Mention author becomes a contact',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-EVENT-04'],
    async run(t) {
      const u = t.newUser();
      t.step('A mention in a comment (the fake answers mentioned_comment with from.id = her id)');
      const r = await t.act('mention', { user: u, where: 'comment' });
      expectActOk(t, r, 'The mention');
      const key = `mention:${r.comment_id}`;
      const ev = await eventsOf(t, [u], { until: allDone(1), timeout: 150_000, label: 'Her event rows' });
      const b25 = t.calls({ code: 'B25' }).filter((x) => String(x.request || '').includes(r.comment_id));
      t.expect(`GET /{ig-user-id}?fields=mentioned_comment.comment_id(${r.comment_id}){…from{id,username}} was called`, b25.map((x) => `${x.status}`).join(', ') || 'none', b25.length >= 1);
      // The mention time is Meta's: mentioned_comment.timestamp of that answer (the change itself carries no time).
      let mentionAt = null;
      try {
        mentionAt = Date.parse(JSON.parse(String(b25[0]?.response || '').split('\n\n').slice(1).join('\n\n')).mentioned_comment.timestamp.replace(/\+0000$/, 'Z'));
      } catch {}
      const row = ev[0];
      t.log(`event ${row?.event_key ?? key}: ${evLine(ev)}; occurred_at ${isoOf(row?.occurred_at)}`);
      const c = await oneContact(t, u);
      const act = (await activitiesOf(t, [u], { label: 'Her activity row' }))[0];
      t.expect('contact_activities: last_message_received_at = the mention time (mentioned_comment.timestamp); last_direct_message_received_at empty', act ? `last ${isoOf(act.last_message_received_at)} (mention ${isoOf(mentionAt)}), last DM ${isoOf(act.last_direct_message_received_at)}` : 'no row', !!act && mentionAt != null && sameTime(act.last_message_received_at, mentionAt, 1000) && act.last_direct_message_received_at === null);
      if (!c) return;
      const { job, calls } = await profileRead(t, u, c);
      t.expect('A contact-profile job and one profile GET', `${jobText(job)}; ${calls.length} GET`, job?.exists && calls.length === 1);
    },
  },
  {
    ...base,
    id: 'S-CONT-15',
    title: 'Comment does not open the DM window',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      t.step('Her first event: a comment');
      await commentFrom(t, u, post, `hello ${uniq(t, 'c')}`);
      await eventsDone(t, [u], 1);
      await oneContact(t, u);
      let a = (await activitiesOf(t, [u], { label: 'Her activity after the comment' }))[0];
      t.expect('After the comment: last_direct_message_received_at empty, comment_count = 1', a ? `last DM ${isoOf(a.last_direct_message_received_at)}, comment_count ${a.comment_count}` : 'no row', !!a && a.last_direct_message_received_at === null && Number(a.comment_count) === 1);
      t.step('Her DM');
      const d = await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 2);
      a = (await activitiesOf(t, [u], { label: 'Her activity after the DM' }))[0];
      t.expect('After the DM: last_direct_message_received_at = the DM time', a ? `${isoOf(a.last_direct_message_received_at)} (DM ${isoOf(d.at)})` : 'no row', !!a && sameTime(a.last_direct_message_received_at, d.at));
      t.step('Her story reply');
      await t.sleep(1200);
      const story = t.story({ name: `cont15 ${uniq(t)}` });
      const s = await t.act('story_reply', { user: u, story_id: story.id, text: `wow ${uniq(t, 's')}` });
      expectActOk(t, s, 'The story reply');
      const sAt = sentTime(t, s);
      await eventsDone(t, [u], 3);
      a = (await activitiesOf(t, [u], { label: 'Her activity after the story reply' }))[0];
      t.expect('After the story reply: last_direct_message_received_at = its time', a ? `${isoOf(a.last_direct_message_received_at)} (story reply ${isoOf(sAt)})` : 'no row', !!a && sameTime(a.last_direct_message_received_at, sAt));
    },
  },
  {
    ...base,
    id: 'S-CONT-16',
    title: 'First message time set once',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('DM 1 (its time 1 min ago)');
      const o = await t.fakeApi('POST', '/test/old-webhook', { type: 'dm', user_id: u.id, text: 'hi', minutes: 1 });
      t.expect('DM 1 answered 200', `${o.status}`, o.status === 200);
      const at1 = timeOfCall(t, o.call_id) ?? o.at_ms;
      await eventsDone(t, [u], 1);
      await oneContact(t, u);
      let a = (await activitiesOf(t, [u], { label: 'Her activity after DM 1' }))[0];
      t.expect('first_message_at = DM 1 time', a ? `${isoOf(a.first_message_at)} (DM 1 ${isoOf(at1)})` : 'no row', !!a && sameTime(a.first_message_at, at1));
      t.step('DM 2 (now, a minute later)');
      const d2 = await dmFrom(t, u, 'hello again');
      await eventsDone(t, [u], 2);
      a = (await activitiesOf(t, [u], { label: 'Her activity after DM 2' }))[0];
      t.expect('first_message_at unchanged after DM 2', a ? `${isoOf(a.first_message_at)} (DM 2 ${isoOf(d2.at)})` : 'no row', !!a && sameTime(a.first_message_at, at1));
    },
  },
  {
    ...base,
    id: 'S-CONT-17',
    title: 'Older event does not move times back',
    lane: 'any',
    restartMode: 'api-alone',
    timeoutMs: 20 * MIN,
    relatedTo: ['S-INTAKE-03'],
    async run(t) {
      const u = t.newUser();
      t.step('DM B with timestamp T (API alone: it waits)');
      const b = await dmFrom(t, u, 'newer B');
      t.step('DM A with timestamp T − 10 min (POST /test/old-webhook)');
      const o = await t.fakeApi('POST', '/test/old-webhook', { type: 'dm', user_id: u.id, text: 'older A', minutes: 10 });
      t.expect('DM A answered 200', `${o.status}`, o.status === 200);
      const rows0 = await eventsOf(t, [u], { until: (r) => r.length >= 2, timeout: 15_000, label: 'Both rows saved' });
      t.expect('Both rows saved (received while the worker is stopped)', evLine(rows0), rows0.length === 2);
      t.step('Waiting up to 15 min for the worker to start (the restart block starts it)');
      const rows = await eventsOf(t, [u], { until: allDone(2), timeout: 15 * MIN, label: 'Both rows after the worker' });
      if (!rows.every((e) => !['received', 'queued'].includes(e.status))) {
        notPossibleIfPassed(t, 'Steps 1–2 checked. Not covered: steps 3–4 need the worker started while this case waits (15 min); it did not start.');
        return;
      }
      const a = (await activitiesOf(t, [u], { until: (r) => r.length > 0, label: 'Her activity row' }))[0];
      t.expect('last_message_received_at and last_direct_message_received_at both = T (DM B)', a ? `${isoOf(a.last_message_received_at)} / ${isoOf(a.last_direct_message_received_at)} (T ${isoOf(b.at)})` : 'no row', !!a && sameTime(a.last_message_received_at, b.at) && sameTime(a.last_direct_message_received_at, b.at));
    },
  },
  {
    ...base,
    id: 'S-CONT-18',
    title: 'Erased contact writes again',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const u = t.newUser();
      await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 1);
      const c1 = await oneContact(t, u);
      if (!c1) return;
      await profileRead(t, u, c1);
      t.step('Erase her: DELETE /api/v1/app/contacts/{contact_id}');
      const del = await t.meepzo.call('DELETE', `${APP}/contacts/${c1.public_id}`);
      t.expect('DELETE /api/v1/app/contacts/{id} answers 2xx', `${del.status}`, del.status >= 200 && del.status < 300);
      const old = await contactByPublicId(t, c1.public_id, 'The old contact after the erase');
      expectContact(t, 'Old row', old, { deleted_at: (v) => v != null, instagram_user_id: null });
      t.step('The same user id sends a new DM');
      await t.sleep(1200);
      await dmFrom(t, u, 'hello again');
      await eventsDone(t, [u], 2);
      const c2 = await oneContact(t, u, 'Her new contact');
      t.expect('A new contact with a new public_id', `${c1.public_id} → ${c2?.public_id ?? 'none'}`, !!c2 && c2.public_id !== c1.public_id);
      if (!c2) return;
      const { job } = await profileRead(t, u, c2);
      t.expect(`A new job contact-profile-${c2.public_id}`, jobText(job), job?.exists);
      await t.sleep(2000);
      const calls = profileCalls(t, u);
      t.expect('A new profile GET (2 in all: one per contact)', calls.map((x) => String(x.request || '').split('\n').find((l) => /X-Request-Id/i.test(l)) || x.status).join(' · ') || 'none', calls.length === 2 && String(calls[1].request || '').includes(`contact-profile-${c2.public_id}`));
    },
  },
  {
    ...base,
    id: 'S-CONT-19',
    title: 'Event from before the erase',
    lane: 'any',
    restartMode: 'scaled-sweeps',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-CONT-18'],
    async run(t) {
      const u = t.newUser();
      await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 1);
      const c1 = await oneContact(t, u);
      if (!c1) return;
      await profileRead(t, u, c1);
      const callsBefore = profileCalls(t, u).length;
      t.step('Erase her');
      const erasedAt = Date.now();
      const del = await t.meepzo.call('DELETE', `${APP}/contacts/${c1.public_id}`);
      t.expect('DELETE /api/v1/app/contacts/{id} answers 2xx', `${del.status}`, del.status >= 200 && del.status < 300);
      const keys = await pollRows(t, 'SELECT k.event_key, k.event_day, k.received_at FROM app.instagram_webhook_event_keys k WHERE k.event_key = $1', [`erased:${u.id}`], (r) => r.length > 0, 10_000);
      t.expect(`app.instagram_webhook_event_keys has erased:${u.id}`, keys?.length ? `${keys[0].event_key} (${keys[0].event_day})` : 'none', keys?.length > 0);
      t.step('POST /test/old-webhook: a DM whose time is 5 min before the erase');
      const o = await t.fakeApi('POST', '/test/old-webhook', { type: 'dm', user_id: u.id, text: 'old one', minutes: 5 + (Date.now() - erasedAt) / MIN });
      t.expect('The old DM answered 200', `${o.status}`, o.status === 200);
      const rows = await eventsOf(t, [u], { until: allDone(2), timeout: 60_000, label: 'Her rows after the old DM' });
      const ev = rows.find((e) => e.event_key === `message:${o.message_id}`);
      t.expect('The old DM: skipped, skip_reason = erased', ev ? `${ev.status}/${ev.skip_reason}` : evLine(rows), ev?.status === 'skipped' && ev.skip_reason === 'erased');
      await t.sleep(3000);
      const live = await contactsOf(t, [u], { label: 'Live contacts of her after the old DM' });
      t.expect('No new contact for her', `${live.length} live contact(s)`, live.length === 0);
      t.expect('No new profile read', `${profileCalls(t, u).length - callsBefore} new GET`, profileCalls(t, u).length === callsBefore);
    },
  },
  {
    ...base,
    id: 'S-CONT-20',
    title: 'Skipped events still record the contact',
    lane: 'any',
    timeoutMs: 8 * MIN,
    relatedTo: ['S-INTAKE-08'],
    async run(t) {
      const chaId = await cha(t);
      const path = `${APP}/social/instagram/accounts/${chaId}/settings`;
      t.step('Case A: the account\'s automation switch off');
      const off = await t.meepzo.call('PATCH', path, { body: { is_automation_enabled: false } });
      let restored = false;
      const restore = async () => {
        if (restored) return;
        const on = await t.meepzo.call('PATCH', path, { body: { is_automation_enabled: true } });
        restored = on.status >= 200 && on.status < 300;
        t.log(`automation switch back on: ${on.status}`);
      };
      t.onEnd(restore);
      t.expect('PATCH …/settings {"is_automation_enabled": false} answers 2xx', `${off.status}`, off.status >= 200 && off.status < 300);
      const u1 = t.newUser({ tag: 'off' });
      await dmFrom(t, u1, 'hi');
      const r1 = await eventsOf(t, [u1], { until: allDone(1), timeout: 60_000, label: 'Her event (switch off)' });
      t.expect('The event is skipped, skip_reason = automation_disabled', evLine(r1), r1[0]?.status === 'skipped' && r1[0]?.skip_reason === 'automation_disabled');
      await oneContact(t, u1, 'Case A: a new contact for her');
      await restore();
      t.expect('The switch is on again', restored ? 'on' : 'PATCH failed', restored);
      await t.sleep(2000);
      t.step('Case B: 21 DMs from another user within 50 s');
      const u2 = t.newUser({ tag: 'flood' });
      const t0 = Date.now();
      let last = null;
      for (let i = 1; i <= 21; i++) {
        last = await dmFrom(t, u2, `msg ${i} ${uniq(t, 'f')}`, i === 1 || i === 21 ? `DM ${i}` : null);
      }
      t.expect('21 DMs sent within 50 s', `${Math.round((Date.now() - t0) / 100) / 10} s`, Date.now() - t0 < 50_000);
      const r2 = await eventsOf(t, [u2], { until: allDone(21), timeout: 90_000, label: 'Her 21 event rows' });
      const lastRow = r2.find((e) => e.event_key === `message:${last.mid}`);
      t.expect('The 21st is skipped, skip_reason = flood', lastRow ? `${lastRow.status}/${lastRow.skip_reason}` : `no row (${r2.length} rows)`, lastRow?.skip_reason === 'flood');
      await oneContact(t, u2, 'Case B: her contact');
      const a = (await activitiesOf(t, [u2], { label: 'Her activity row' }))[0];
      t.expect('last_message_received_at = the 21st DM time', a ? `${isoOf(a.last_message_received_at)} (21st ${isoOf(last.at)})` : 'no row', !!a && sameTime(a.last_message_received_at, last.at));
    },
  },
  {
    ...base,
    id: 'S-CONT-21',
    title: 'Scoped id per account',
    lane: 'alone',
    timeoutMs: 8 * MIN,
    async run(t) {
      const other = t.worlds.allWorlds().find((w) => w.acct.user_id !== t.accountUserId && w.ctx.account()?.webhooks_on && w.ctx.account()?.long_token);
      if (!other) t.notPossible('Needs a second connected fake account (the lanes have only one).');
      const u = t.newUser();
      const name2 = `${u.username.slice(0, 27)}_b`;
      // The same sender id in the second account's world (Instagram ids are scoped per account; the fake makes a
      // new id for every user, so the row is put in its own users table).
      other.ctx.db.prepare('INSERT INTO users (id, username, name, follows, follower_count, created_at) VALUES (?, ?, ?, 0, 50, ?)').run(String(u.id), name2, 'Twin', Date.now());
      const acc1 = t.ctx.account().username;
      const acc2 = other.ctx.account().username;
      t.step(`POST /test/multi: one DM with sender ${u.id} to @${acc1} and to @${acc2}`);
      const m = await t.fakeApi('POST', '/test/multi', { accounts: [acc1, acc2], actions: [{ type: 'dm', user_id: String(u.id), text: 'hi' }] });
      t.expect('The multi-account webhook was answered 200', `${m.post?.status ?? '?'}`, m.post?.status === 200);
      const sql = `SELECT c.public_id, c.instagram_user_id, ca.public_id AS channel_account, ca.provider_account_id FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
        WHERE c.instagram_user_id = $1 ORDER BY c.id`;
      await pollRows(t, sql, [String(u.id)], (r) => r.length >= 2, 60_000);
      const rows = (await t.sql('Contacts with that instagram_user_id', sql, [String(u.id)])) || [];
      const accs = new Set(rows.map((r) => r.provider_account_id));
      t.expect('Two contacts, one per channel_account_id', rows.map((r) => `${r.public_id} @ ${r.channel_account}`).join(', ') || 'none', rows.length === 2 && accs.has(String(t.accountUserId)) && accs.has(String(other.acct.user_id)));
    },
  },
  {
    ...base,
    id: 'S-CONT-22',
    title: 'Profile read waits behind the sending gate',
    lane: 'any',
    restartMode: 'worker-sending-off',
    timeoutMs: 20 * MIN,
    relatedTo: ['S-CONT-04'],
    async run(t) {
      const u = t.newUser();
      const mark = logMark();
      t.step('A DM from a new user while the worker runs with SENDING_ENABLED=false');
      await dmFrom(t, u, 'hi');
      await eventsDone(t, [u], 1);
      const c = await oneContact(t, u, 'Her contact (intake does not wait on the gate)');
      if (!c) return;
      let job = null;
      const end0 = Date.now() + 20_000;
      while (Date.now() < end0) {
        job = await taskJob(t, `contact-profile-${c.public_id}`);
        if (job.exists) break;
        await t.sleep(1000);
      }
      t.expect(`instagram-tasks: contact-profile-${c.public_id} at priority 10, not finished`, jobText(job), job?.exists && job.priority === 10 && !job.finishedOn);
      t.step('Watching it for 75 s: moved back to delayed, no profile GET');
      await t.sleep(75_000);
      const refused = readLog(mark, { msg: 'app.instagram_send.ticket_refused' });
      t.log(`ticket_refused lines since the DM: ${refused.length}`);
      const j2 = await taskJob(t, `contact-profile-${c.public_id}`);
      t.expect('After 75 s: the task still waits (log app.instagram_send.ticket_refused), no profile GET', `${jobText(j2)}; ticket_refused ${refused.length} line(s); ${profileCalls(t, u).length} GET`, j2.exists && !j2.finishedOn && refused.length > 0 && profileCalls(t, u).length === 0);
      t.step('Waiting up to 15 min for the worker to run again with SENDING_ENABLED=true (the restart block does that)');
      const got = await t.waitFor(() => (profileCalls(t, u).length ? true : null), { timeout: 15 * MIN, every: 3000 });
      if (!got) {
        notPossibleIfPassed(t, 'Steps 1–3 checked. Not covered: step 4 needs the worker restarted with SENDING_ENABLED=true while this case waits (15 min); it did not happen.');
        return;
      }
      const j3 = await waitProfileTask(t, c.public_id, 30_000);
      t.expect('After the restart: the task ran and the profile GET happened', `${jobText(j3)}; ${profileCalls(t, u).length} GET`, profileCalls(t, u).length === 1 && !!j3.finishedOn);
    },
  },
];
