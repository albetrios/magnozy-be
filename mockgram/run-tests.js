// Plays every trip with no clicks and checks what meepzo-be sends back.
//   node run-tests.js              all tests (not the "stops" group)
//   node run-tests.js comment      one group: setup, comment, events, errors, connect, account
//   node run-tests.js stops        errors that make meepzo-be pause its sending (429: 15 minutes,
//                                  Instagram down 3 times: 5 minutes). Run it on its own, when you want.
// Needs: the fake (node server.js), meepzo-be's test copy (node start-meepzo.js) and node setup.js once.
// Each test uses new test users, so it can run again and again.
// meepzo-be decides its own pace (opening DMs and public replies are spaced out), so the tests
// wait for each user's own calls and do not expect a fixed speed.
// Each test shows as a trip on the fake page (http://localhost:4010).
import { loadEnv } from './lib/env.js';
import { brief, call, connectAccount, disconnectAccount, ensureAutomations, listAutomations, loginDemo, readAccount, reasonOf, waitForMeepzo } from './lib/meepzo.js';
import { checkYourselfOf, finishCaseRun, messageToChat, RUN_TESTS_CASES, runQueries, splitCalls, standardQueries, startCaseRun } from './lib/case-report.js';
import { listCase } from './lib/case-lists.js';

const env = loadEnv();
const F = env.FAKE_URL;
const ONLY = process.argv[2];
const RUN = Date.now().toString(36).slice(-4);
let POST_GUIDE = '18030000000000001'; // set from the active account's GUIDE post in main()
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const C = { g: (s) => `\x1b[32m${s}\x1b[0m`, r: (s) => `\x1b[31m${s}\x1b[0m`, d: (s) => `\x1b[2m${s}\x1b[0m`, y: (s) => `\x1b[33m${s}\x1b[0m` };

class Fail extends Error {}
class Skip extends Error {}
// The test running now: its checks and test users go into the case reports (reports/cases/, see lib/case-report.js).
let CUR = null;
const expect = (cond, msg) => {
  if (CUR) CUR.checks.push({ expect: msg, got: cond ? 'yes' : 'no', pass: !!cond });
  if (!cond) throw new Fail(msg);
};

async function fake(method, path, body) {
  const r = await fetch(F + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json();
  if (!r.ok) throw new Fail(`fake ${method} ${path}: ${j.error}`);
  return j;
}
const act = (a) => fake('POST', '/test/act', a);
const callsOf = async (trip) => (await fake('GET', `/test/calls?trip=${trip}`)).calls;
/** Every call about one test user (a webhook from them, a call meepzo-be made for them), after a call id. */
const callsOfUser = async (userId, since = 0) => (await fake('GET', `/test/calls?user=${userId}&since=${since}&limit=1000`)).calls;
const callsSince = async (id) => (await fake('GET', `/test/calls?since=${id}&limit=500`)).calls;
const lastCallId = async () => (await fake('GET', '/test/state')).last_call_id;
const fromApp = (cs, code) => cs.filter((c) => c.direction === 'from_app' && (!code || c.code === code));
const echoes = (cs) => cs.filter((c) => c.code === 'A2' && /^echo/.test(c.summary || ''));
const failedChecks = (cs) => cs.flatMap((c) => c.checks.filter((x) => !x.ok).map((x) => `#${c.id} ${c.code}: ${x.text}`));
const sw = (error, target = 'any', times = 1) => fake('POST', '/test/switches', { error, target, times });
let userN = 0;
const newUser = async (tag, follows = false) => {
  const u = (await fake('POST', '/test/users', { username: `t${RUN}_${++userN}_${tag}`.slice(0, 30), follows })).user;
  if (CUR) CUR.users.push(u.id);
  return u;
};

/** Waits for calls after a call id (for calls that come with no trip of their own). */
async function waitForCalls(since, pred, ms = 30_000) {
  const end = Date.now() + ms;
  let cs = [];
  while (Date.now() < end) {
    cs = await callsSince(since);
    if (pred(cs)) return cs;
    await sleep(400);
  }
  return cs;
}

/** Waits until one user's calls (after a call id) match. */
async function waitUser(userId, since, pred, ms = 90_000) {
  const end = Date.now() + ms;
  let cs = [];
  while (Date.now() < end) {
    cs = await callsOfUser(userId, since);
    if (pred(cs)) return cs;
    await sleep(500);
  }
  return cs;
}
const isEcho = (c) => c.code === 'A2' && /^echo of our DM/.test(c.summary || '');
const dmsOf = (cs) => fromApp(cs, 'B11');

async function waitFor(trip, pred, ms = 30_000) {
  const end = Date.now() + ms;
  let cs = [];
  while (Date.now() < end) {
    cs = await callsOf(trip);
    if (pred(cs)) return cs;
    await sleep(400);
  }
  return cs;
}
const quiet = async (trip, ms) => {
  await sleep(ms);
  return callsOf(trip);
};
const statuses = (cs) => cs.map((c) => c.status).join(', ');
const noFailedChecks = (cs, allow = () => false) => {
  const f = failedChecks(cs).filter((t) => !allow(t));
  expect(!f.length, `failed checks: ${f.join(' | ')}`);
};

const S = { token: null, cha: null, igId: null };
const tests = [];
const T = (group, name, fn) => tests.push({ group, name, fn });

// ---------------- setup ----------------
T('setup', 'webhook setup check (A1)', async () => {
  const r = await fake('POST', '/test/owner', { type: 'verify' });
  expect(r.ok, `A1 answer was ${r.status}`);
});

T('setup', 'post picker lists new posts (B7)', async () => {
  const { posts } = await fake('POST', '/test/posts', { count: 2, mode: 'random' });
  const before = await lastCallId();
  const r = await call(env, 'GET', `/api/v1/app/social/instagram/accounts/${S.cha}/media?limit=50`, { token: S.token });
  expect(r.status === 200, `picker answered ${brief(r)}`);
  expect(posts.every((p) => r.text.includes(p.id)), 'the new posts are in the picker');
  const b7 = fromApp(await callsSince(before), 'B7');
  expect(b7.length === 1 && b7[0].status === 200, `B7 seen once with 200 (got ${statuses(b7)})`);
  noFailedChecks(b7);
});

T('setup', 'story picker lists a new story (B8)', async () => {
  const { story } = await fake('POST', '/test/stories', { keyword: 'sale', name: `Test story ${RUN}` });
  const before = await lastCallId();
  const r = await call(env, 'GET', `/api/v1/app/social/instagram/accounts/${S.cha}/stories?limit=50`, { token: S.token });
  expect(r.status === 200, `story picker answered ${brief(r)}`);
  expect(r.text.includes(story.id), 'the new story is in the picker');
  const b8 = fromApp(await callsSince(before), 'B8');
  expect(b8.length === 1 && b8[0].status === 200, `B8 seen once with 200 (got ${statuses(b8)})`);
  noFailedChecks(b8);
});

T('setup', 'token check (B3, B6, B13)', async () => {
  throw new Skip("meepzo-be's worker runs it by itself on a timer; starting it by hand needs a runtime check");
});

// ---------------- comment run ----------------
// meepzo-be: the opening DM is a private reply (its slow lane, spaced out); the public reply comes on
// its own, at least 20 s after the account's last one. Email and phone run only when meepzo-be's plan
// for the team has them (setup turns them off otherwise).
T('comment', 'comment “guide” → DM with a button (private reply)', async () => {
  S.u = await newUser('guide');
  S.uSince = await lastCallId();
  const r = await act({ type: 'comment', user_id: S.u.id, post_id: POST_GUIDE, text: 'guide' });
  expect(r.status === 200, `webhook answer ${r.status}`);
  const cs = await waitUser(S.u.id, S.uSince, (x) => dmsOf(x).length && x.some(isEcho), 120_000);
  expect(fromApp(cs, 'B10').length >= 1, 'B10 profile read for a new user');
  const b11 = dmsOf(cs);
  expect(b11.length === 1 && b11[0].status === 200, `one B11 DM (got ${statuses(b11) || 'none in 120 s'})`);
  expect(/"comment_id":\s*"\d+"/.test(b11[0].request), 'B11 goes to recipient.comment_id (a private reply)');
  expect(b11[0].request.includes('"postback"'), 'B11 has a postback button');
  expect(cs.filter(isEcho).every((c) => c.status === 200), 'the echo got 200');
  noFailedChecks(cs);
});

T('comment', 'tap → follow check → follow request', async () => {
  if (!S.u) throw new Skip('needs the test before it');
  const since = await lastCallId();
  await act({ type: 'tap', user_id: S.u.id });
  const cs = await waitUser(S.u.id, since, (x) => dmsOf(x).length && x.some(isEcho));
  expect(fromApp(cs, 'B10').length >= 1, 'B10 follow check');
  const b11 = dmsOf(cs);
  expect(b11.length === 1 && b11[0].status === 200, `one B11 (got ${statuses(b11) || 'none'})`);
  expect(b11[0].request.includes("I'm following") && b11[0].request.includes('web_url'), 'follow request has “I\'m following” + profile link');
  expect(/"recipient":\s*\{\s*"id"/.test(b11[0].request), 'B11 goes to recipient.id (the tap opened the window)');
  noFailedChecks(cs);
});

T('comment', 'follow, tap “I\'m following” → next step (email question, or the final message)', async () => {
  if (!S.u) throw new Skip('needs the test before it');
  await fake('PATCH', '/test/users', { id: S.u.id, follows: true });
  const since = await lastCallId();
  await act({ type: 'tap', user_id: S.u.id, title: "I'm following" });
  const cs = await waitUser(S.u.id, since, (x) => dmsOf(x).length && x.some(isEcho), 150_000);
  const b11 = dmsOf(cs);
  expect(fromApp(cs, 'B10').length >= 1, 'the follow check ran again after the tap');
  if (S.emailOn) expect(b11.length === 1 && b11[0].request.includes('user_email'), `B11 asks for email (quick reply user_email) (got ${statuses(b11) || 'none'})`);
  else expect(b11.length === 1 && b11[0].request.includes('Get the guide') && b11[0].request.includes('web_url'), `email/phone are off (plan): the final message with the link (got ${statuses(b11) || 'none'})`);
  noFailedChecks(cs);
});

T('comment', 'email → phone question', async () => {
  if (!S.u) throw new Skip('needs the test before it');
  if (!S.emailOn) throw new Skip("the email step is off: meepzo-be's plan for the team has no email_ask");
  const since = await lastCallId();
  await act({ type: 'email', user_id: S.u.id });
  const cs = await waitUser(S.u.id, since, (x) => dmsOf(x).length && x.some(isEcho));
  const b11 = dmsOf(cs);
  expect(b11.length === 1 && b11[0].request.includes('user_phone_number'), 'B11 asks for the phone number');
  noFailedChecks(cs);
});

T('comment', 'phone → final message with the link', async () => {
  if (!S.u) throw new Skip('needs the test before it');
  if (!S.phoneOn) throw new Skip("the phone step is off: meepzo-be's plan for the team has no phone_ask");
  const since = await lastCallId();
  await act({ type: 'phone', user_id: S.u.id });
  const cs = await waitUser(S.u.id, since, (x) => dmsOf(x).length && x.some(isEcho));
  const b11 = dmsOf(cs);
  expect(b11.length === 1 && b11[0].request.includes('Get the guide') && b11[0].request.includes('web_url'), 'final message with the “Get the guide” link');
  noFailedChecks(cs);
});

T('comment', 'public reply under the comment (B12), spaced out by meepzo-be', async () => {
  if (!S.u) throw new Skip('needs the first comment test');
  const cs = await waitUser(S.u.id, S.uSince, (x) => fromApp(x, 'B12').length && x.some((c) => c.code === 'A2' && /public reply/.test(c.summary || '')), 180_000);
  const b12 = fromApp(cs, 'B12');
  expect(b12.length === 1 && b12[0].status === 200, `one B12 public reply (got ${statuses(b12) || 'none in 180 s'})`);
  expect(b12[0].request.includes('Sent you a DM!'), 'the reply text is “Sent you a DM!”');
  noFailedChecks(b12);
});

// ---------------- other events ----------------
T('events', 'comment with no keyword → no reply, no DM', async () => {
  const u = await newUser('nokey');
  const since = await lastCallId();
  const r = await act({ type: 'comment', user_id: u.id, post_id: POST_GUIDE, text: 'nice!' });
  expect(r.status === 200, `webhook answer ${r.status}`);
  await sleep(10_000);
  const cs = await callsOfUser(u.id, since);
  expect(!dmsOf(cs).length && !fromApp(cs, 'B12').length, `no B11 or B12 (got ${fromApp(cs).map((c) => c.code).join(', ')})`);
  noFailedChecks(cs);
});

T('events', 'DM “price” → DM to recipient.id', async () => {
  S.dmUser = await newUser('price');
  const since = await lastCallId();
  await act({ type: 'dm', user_id: S.dmUser.id, text: 'price?' });
  const cs = await waitUser(S.dmUser.id, since, (x) => dmsOf(x).length && x.some(isEcho));
  const b11 = dmsOf(cs);
  expect(b11.length === 1 && b11[0].status === 200, `one B11 (got ${statuses(b11) || 'none'})`);
  expect(/"recipient":\s*\{\s*"id"/.test(b11[0].request) && b11[0].request.includes('Price list'), 'DM with the price list link, to recipient.id');
  noFailedChecks(cs);
});

T('events', 'story reply “sale” → DM', async () => {
  const st = (await fake('GET', '/test/state')).stories.find((s) => s.live);
  expect(st, 'a live story exists');
  const u = await newUser('sale');
  const since = await lastCallId();
  await act({ type: 'story_reply', user_id: u.id, story_id: st.id, text: 'sale' });
  const cs = await waitUser(u.id, since, (x) => dmsOf(x).length && x.some(isEcho));
  const b11 = dmsOf(cs);
  expect(b11.length === 1 && b11[0].request.includes('See the sale'), 'DM with the sale link');
  expect(!fromApp(cs, 'B12').length, 'no B12 for a story reply');
  noFailedChecks(cs);
});

T('events', 'react, read, edit, delete → saved, no calls back', async () => {
  if (!S.dmUser) throw new Skip('needs the DM test');
  const since = await lastCallId();
  for (const type of ['react', 'read', 'edit', 'delete']) {
    const r = await act({ type, user_id: S.dmUser.id });
    expect(r.status === 200, `${type}: webhook answer ${r.status}`);
  }
  await sleep(6000);
  const cs = await callsOfUser(S.dmUser.id, since);
  expect(!dmsOf(cs).length && !fromApp(cs, 'B12').length, `no DM or reply back (got ${fromApp(cs).map((c) => c.code).join(', ')})`);
});

T('events', 'same webhook twice → one run only', async () => {
  const u = await newUser('twice');
  const since = await lastCallId();
  await act({ type: 'comment', user_id: u.id, post_id: POST_GUIDE, text: 'guide' });
  await waitUser(u.id, since, (x) => dmsOf(x).length, 120_000);
  const r2 = await act({ type: 'resend_last' });
  expect(r2.status === 200, `second delivery answer ${r2.status}`);
  await sleep(10_000);
  const b11 = dmsOf(await callsOfUser(u.id, since));
  expect(b11.length === 1, `one opening DM only (got ${b11.length})`);
});

T('events', 'wrong signature → 400, nothing runs', async () => {
  await sw('wrong_signature');
  const u = await newUser('badsig');
  const since = await lastCallId();
  const r = await act({ type: 'comment', user_id: u.id, post_id: POST_GUIDE, text: 'guide' });
  expect(r.status === 400, `meepzo-be answered ${r.status}`);
  await sleep(6000);
  const cs = await callsOfUser(u.id, since);
  expect(!fromApp(cs).length, 'no call back');
  noFailedChecks(cs);
});

// ---------------- errors (meepzo-be keeps sending after these) ----------------
T('errors', 'quick reply refused → same question as plain text', async () => {
  if (!S.emailOn) throw new Skip("needs the email step: meepzo-be's plan for the team has no email_ask");
  const u = await newUser('qr', true);
  const since = await lastCallId();
  await act({ type: 'comment', user_id: u.id, post_id: POST_GUIDE, text: 'guide' });
  await waitUser(u.id, since, (x) => dmsOf(x).length && x.some(isEcho), 120_000);
  await sw('quick_reply_refused');
  const tapAt = await lastCallId();
  await act({ type: 'tap', user_id: u.id });
  const cs = await waitUser(u.id, tapAt, (x) => dmsOf(x).length >= 2);
  const b11 = dmsOf(cs);
  expect(b11.length === 2, `two B11 (got ${statuses(b11)})`);
  expect(b11[0].status === 400 && b11[0].request.includes('user_email'), 'first: the email question, refused with 400');
  expect(b11[1].status === 200 && !b11[1].request.includes('quick_replies') && b11[1].request.includes('email'), 'second: the same question as plain text');
});

T('errors', 'outside 24 hours → this send fails, no retry', async () => {
  const u = await newUser('window');
  await sw('outside_window', 'B11');
  const since = await lastCallId();
  await act({ type: 'dm', user_id: u.id, text: 'price' });
  await waitUser(u.id, since, (x) => dmsOf(x).length);
  await sleep(8000);
  const b11 = dmsOf(await callsOfUser(u.id, since));
  expect(b11.length === 1 && b11[0].status === 400, `exactly one B11 with 400 (got ${statuses(b11)})`);
});

T('errors', 'Instagram down once (500) → not sent again (meepzo-be marks it "unknown", so a person never gets it twice)', async () => {
  const u = await newUser('down');
  await sw('down', 'B11', 1);
  const since = await lastCallId();
  await act({ type: 'dm', user_id: u.id, text: 'price' });
  await waitUser(u.id, since, (x) => dmsOf(x).length, 60_000);
  await sleep(45_000);
  const b11 = dmsOf(await callsOfUser(u.id, since));
  expect(b11.length === 1 && b11[0].status === 500, `exactly one B11, answered 500, and no second try in 45 s (got ${statuses(b11) || 'none'})`);
});

// ---------------- stops (only with: node run-tests.js stops) ----------------
// These make meepzo-be pause the account's sending: every DM waits until the pause ends.
T('stops', '429 → meepzo-be pauses sending, no quick retry', async () => {
  const u = await newUser('many');
  await sw('too_many', 'B11');
  const since = await lastCallId();
  await act({ type: 'dm', user_id: u.id, text: 'price' });
  await waitUser(u.id, since, (x) => dmsOf(x).length);
  await sleep(15_000);
  const b11 = dmsOf(await callsOfUser(u.id, since));
  expect(b11.length === 1 && b11[0].status === 429, `one B11 with 429 and no quick retry (got ${statuses(b11)})`);
  const st = await call(env, 'GET', `/api/v1/app/social/instagram/accounts/${S.cha}/sending-status`, { token: S.token });
  console.log(C.d(`    meepzo-be sending status: ${st.status === 200 ? JSON.stringify(st.json.data).slice(0, 300) : brief(st)}`));
});

T('stops', 'too slow (no answer in 10 s) → not sent twice at once', async () => {
  const u = await newUser('slow');
  await sw('slow', 'B11');
  const since = await lastCallId();
  await act({ type: 'dm', user_id: u.id, text: 'price' });
  await sleep(24_000);
  const b11 = dmsOf(await callsOfUser(u.id, since));
  expect(b11.length <= 1, `at most one B11 in 24 s (got ${b11.length})`);
});

T('stops', 'bad gateway (502) → not sent twice at once', async () => {
  const u = await newUser('gw');
  await sw('bad_gateway', 'B11');
  const since = await lastCallId();
  await act({ type: 'dm', user_id: u.id, text: 'price' });
  await sleep(12_000);
  const b11 = dmsOf(await callsOfUser(u.id, since));
  expect(b11.length <= 1 && (!b11.length || b11[0].status === 502), `at most one B11, with 502 (got ${statuses(b11)})`);
});

// ---------------- connect ----------------
T('connect', 'connect again → login address, B1, B2, B3, B6, account picked', async () => {
  const before = await lastCallId();
  const c = await connectAccount(env, S.token, { igUserId: S.igId });
  expect(c.ok, `connect failed at "${c.step}": ${brief(c.res)}`);
  if (c.channelAccountId) S.cha = c.channelAccountId;
  const cs = await callsSince(before);
  const login = fromApp(cs, 'L1');
  expect(login.length === 1, 'the fake checked the Meta login address (L1)');
  for (const code of ['B1', 'B2', 'B3', 'B6']) expect(fromApp(cs, code).some((x) => x.status === 200), `${code} answered 200 (got ${statuses(fromApp(cs, code)) || 'no call'})`);
  noFailedChecks(cs);
});

T('connect', 'login code used twice → refused', async () => {
  const c = await connectAccount(env, S.token, { igUserId: S.igId });
  expect(c.ok, `first connect failed at "${c.step}": ${brief(c.res)}`);
  const code = c.code;
  expect(code, 'connect gave back the login code it used');
  const start = await call(env, 'POST', '/api/v1/app/social/channel-connections/meta/start', { token: S.token, body: {} });
  const state = new URL(start.json.data.login_url).searchParams.get('state');
  const again = await call(env, 'POST', '/api/v1/app/social/channel-connections/meta/callback', { token: S.token, body: { code, state }, idempotent: `channel-connect:${state}` });
  expect(again.status >= 400 && again.status < 500, `second use of the code is refused with 4xx (got ${brief(again)})`);
  console.log(C.d(`    meepzo-be answered ${brief(again)}`));
});

T('connect', 'missing permission at login → 422 provider_permissions_missing', async () => {
  await sw('scopes_missing');
  const c = await connectAccount(env, S.token, { igUserId: S.igId });
  expect(!c.ok && c.step === 'callback', `connect should stop at the callback (stopped at ${c.step}: ${brief(c.res)})`);
  expect(c.res.status === 422 && reasonOf(c.res) === 'provider_permissions_missing', `callback: ${brief(c.res)}`);
});

async function reconnectAndProve(label) {
  const c = await connectAccount(env, S.token, { igUserId: S.igId });
  expect(c.ok, `${label}: connect again failed at "${c.step}": ${brief(c.res)}`);
  if (c.channelAccountId) S.cha = c.channelAccountId;
  const autos = await ensureAutomations(env, S.token, { guideMediaId: POST_GUIDE, channelAccountId: S.cha });
  expect(!autos.some((a) => a.status === 'failed'), `automations: ${autos.map((a) => a.detail).filter(Boolean).join('; ')}`);
  const u = await newUser('back');
  const since = await lastCallId();
  await act({ type: 'dm', user_id: u.id, text: 'price' });
  const cs = await waitUser(u.id, since, (x) => dmsOf(x).some((c) => c.status === 200), 120_000);
  expect(dmsOf(cs).some((c) => c.status === 200), `${label}: a DM works again after connecting (got ${statuses(dmsOf(cs)) || 'no DM in 120 s'})`);
}

T('connect', 'disconnect → webhooks off (B5), connect again', async () => {
  const before = await lastCallId();
  const r = await disconnectAccount(env, S.token, S.cha);
  expect(r.status === 200 || r.status === 204, `disconnect: ${brief(r)}`);
  const b5 = fromApp(await waitForCalls(before, (cs) => fromApp(cs, 'B5').length, 10_000), 'B5');
  expect(b5.length === 1 && b5[0].status === 200, `B5 turned webhooks off (got ${statuses(b5) || 'no call'})`);
  expect(!(await fake('GET', '/test/state')).account.webhooks_on, 'the fake now sends no events');
  await reconnectAndProve('after disconnect');
});

// ---------------- account-breaking (last) ----------------
T('account', 'token expired → account expired, events skipped, connect fixes it', async () => {
  const u = await newUser('exp');
  await sw('token_expired', 'B11');
  const since = await lastCallId();
  await act({ type: 'dm', user_id: u.id, text: 'price' });
  const cs = await waitUser(u.id, since, (x) => dmsOf(x).length, 120_000);
  expect(dmsOf(cs)[0]?.status === 400, `B11 got 190 / 463 (got ${statuses(dmsOf(cs)) || 'no DM'})`);
  await sleep(1500);
  const u2 = await newUser('exp2');
  const since2 = await lastCallId();
  const r2 = await act({ type: 'dm', user_id: u2.id, text: 'price' });
  expect(r2.status === 200, `next webhook still answered 200 (got ${r2.status})`);
  await sleep(8000);
  expect(!dmsOf(await callsOfUser(u2.id, since2)).length, 'no DM while the login is expired');
  await reconnectAndProve('after token expired');
});

T('account', 'owner removes the app (A3) → connect again', async () => {
  const r = await fake('POST', '/test/owner', { type: 'remove' });
  expect(r.ok, `A3 answer ${r.status}`);
  await reconnectAndProve('after remove app');
});

T('account', 'owner deletes data (A4) → same code twice, connect again', async () => {
  const r1 = await fake('POST', '/test/owner', { type: 'delete' });
  expect(r1.ok, `A4 answer ${r1.status}`);
  const r2 = await fake('POST', '/test/owner', { type: 'delete', repeat: true });
  expect(r2.ok && r2.body?.confirmation_code === r1.body?.confirmation_code, 'the same request gets the same confirmation code');
  await reconnectAndProve('after delete data');
});

// ---------------- case reports ----------------
// Each test proves one or more cases of SINGLE-TEST-CASES.md (RUN_TESTS_CASES in lib/case-report.js).
// After the last test of a case, its proof report is written to reports/cases/<CASE-ID>/. The checks
// above are not changed by this: it only records them.
function caseReports(list, account) {
  const parts = new Map(); // case id → [{ test, cur, calls, chat }]
  const wanted = (id) => list.filter((t) => (RUN_TESTS_CASES[t.name] || []).includes(id));
  async function proofOf(cur) {
    const calls = (await fake('GET', `/test/calls?since=${cur.since}&limit=1000`).catch(() => ({ calls: [] }))).calls;
    const chat = [];
    for (const id of cur.users) {
      const c = await fake('GET', `/test/chat?user=${id}`).catch(() => null);
      if (c) chat.push(...c.messages.filter((m) => m.created_at >= cur.startedAt - 1000).map(messageToChat));
    }
    return { calls, chat };
  }
  /** The case result from its tests: fail if one failed, else pass if one passed, else why they were skipped. */
  function verdict(items) {
    const fail = items.find((x) => x.cur.result === 'fail');
    if (fail) return { result: 'fail', reason: `${fail.test.name}: ${fail.cur.reason}` };
    const skips = items.filter((x) => x.cur.result === 'skip').map((x) => x.cur.reason);
    if (items.some((x) => x.cur.result === 'pass')) return { result: 'pass', reason: null, note: skips.length ? `Skipped parts: ${[...new Set(skips)].join('; ')}` : null };
    const why = skips[0] || 'skipped';
    if (/plan/i.test(why)) return { result: 'not_possible', reason: `Needs your yes: database change (${why})` };
    if (/worker runs it|timer|runtime check/i.test(why)) return { result: 'not_possible', reason: why };
    return { result: 'not_run', reason: why };
  }
  return {
    async done(t, cur) {
      const ids = RUN_TESTS_CASES[t.name] || [];
      if (!ids.length) return;
      try {
        const proof = await proofOf(cur);
        for (const id of ids) {
          const items = [...(parts.get(id) || []), { test: t, cur, ...proof }];
          parts.set(id, items);
          if (items.length < wanted(id).length) continue;
          const startedAt = items[0].cur.startedAt;
          const run = startCaseRun({ caseId: id, title: items.map((x) => x.test.name).join(' + '), list: 'single', group: listCase(id)?.group || null, lane: null, account: account.username, mode: 'auto', runner: 'run-tests.js', command: `node mockgram/run-tests.js ${t.group}`, steps: items.map((x) => x.test.name), startedAt });
          const userIds = items.flatMap((x) => x.cur.users);
          const queries = standardQueries({ accountUserId: account.user_id, userIds, startedAt });
          const v = verdict(items);
          finishCaseRun(run, {
            ...v,
            checks: items.flatMap((x) => x.cur.checks),
            ...splitCalls(items.flatMap((x) => x.calls)),
            chat: items.flatMap((x) => x.chat),
            db: { queries: queries.length ? await runQueries(queries, { env }) : [] },
            checkYourself: checkYourselfOf(queries, { account: account.user_id, users: userIds }),
          });
          parts.delete(id);
        }
      } catch (error) {
        console.log(C.d(`    (case report not saved: ${error.message})`));
      }
    },
  };
}

// ---------------- runner ----------------
async function main() {
  const state = await fetch(`${F}/test/state`).then((r) => r.json()).catch(() => null);
  if (!state) {
    console.log(C.r('The fake is not running. Start it: node server.js'));
    process.exit(1);
  }
  if (!(await waitForMeepzo(env, 30))) {
    console.log(C.r(`meepzo-be is not answering on ${env.MEEPZO_API_URL}. Start it: node start-meepzo.js`));
    process.exit(1);
  }
  if (!state.account.connected) {
    console.log(C.r('The account is not connected. Run: node setup.js'));
    process.exit(1);
  }
  const guide = state.posts.filter((p) => p.keyword === 'guide').pop();
  if (guide) POST_GUIDE = guide.id;
  S.token = (await loginDemo(env, { allowSeed: false })).token;
  S.igId = state.account.user_id;
  const acc = await readAccount(env, S.token, S.igId);
  if (!acc || acc.connection_status !== 'connected') {
    console.log(C.r(`meepzo-be has no connected account for @${state.account.username}. Run: node setup.js`));
    process.exit(1);
  }
  S.cha = acc.id;
  console.log(`Account @${state.account.username} (${S.cha}) · GUIDE post ${POST_GUIDE}`);
  await fake('DELETE', '/test/switches');
  await fake('POST', '/test/lock', { on: true });
  process.on('SIGINT', () => fake('POST', '/test/lock', { on: false }).finally(() => process.exit(130)));

  const autos = await listAutomations(env, S.token, { channelAccountId: S.cha, q: 'TI comment guide' });
  // The list leaves out the steps: read the automation itself.
  const listed = autos.find((a) => a.name === 'TI comment guide');
  const one = listed ? await call(env, 'GET', `/api/v1/app/automations/${listed.id}`, { token: S.token }) : null;
  const guideAuto = one && one.status === 200 ? one.json.data : listed;
  S.emailOn = !!guideAuto?.steps?.email?.on;
  S.phoneOn = !!guideAuto?.steps?.phone?.on;
  if (!S.emailOn || !S.phoneOn) console.log(C.y("Note: meepzo-be's plan for this team has the email and/or phone step off, so those tests are skipped."));
  const list = tests.filter((t) => (ONLY ? t.group === ONLY : t.group !== 'stops'));
  console.log(`Mockgram · ${list.length} tests${ONLY ? ` (group ${ONLY})` : ''}\n`);
  let passed = 0;
  let failed = 0;
  let skipped = 0;
  const cases = caseReports(list, state.account);
  for (const t of list) {
    const started = Date.now();
    let line;
    CUR = { checks: [], users: [], startedAt: started, since: await lastCallId().catch(() => 0) };
    try {
      await t.fn();
      passed++;
      line = `${C.g('✓')} ${t.name}`;
      CUR.result = 'pass';
    } catch (error) {
      if (error instanceof Skip) {
        skipped++;
        line = `${C.y('–')} ${t.name}\n    ${C.d(`skipped: ${error.message}`)}`;
        CUR.result = 'skip';
      } else {
        failed++;
        line = `${C.r('✗')} ${t.name}\n    ${C.d(error instanceof Fail ? error.message : String(error.stack || error))}`;
        CUR.result = 'fail';
      }
      CUR.reason = error instanceof Fail || error instanceof Skip ? error.message : String(error.message || error);
    } finally {
      await fake('DELETE', '/test/switches').catch(() => {});
    }
    await cases.done(t, CUR);
    CUR = null;
    const secs = ((Date.now() - started) / 1000).toFixed(1);
    const [first, ...rest] = line.split('\n');
    console.log(`${first.padEnd(70)} ${C.d(`${secs} s`)}${rest.length ? `\n${rest.join('\n')}` : ''}`);
  }
  console.log(`\n${C.g(`${passed} passed`)} · ${failed ? C.r(`${failed} failed`) : '0 failed'} · ${skipped} skipped`);
  console.log(C.d(`Every test is a trip on ${F}`));
  await fake('POST', '/test/lock', { on: false }).catch(() => {});
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(C.r(error.message));
  process.exit(1);
});
