// Flow list, group HOOK: webhook setup, signature and delivery (SINGLE-TEST-CASES.md "### HOOK", S-HOOK-01 … 37).
// Helpers: ./_flow.js (read _flow.md). meepzo-be code: src/domains/app/sub-domains/instagram-webhook/
//   instagram-webhook-ingress.plugin.ts (signature, unsigned cap), instagram-webhook.routes.ts (415, 413),
//   instagram-webhook.controller.ts / .service.ts (GET check, receiveDelivery, entry store), …-event-classifier.util.ts.
import { testCopyUnsignedWebhookCap } from '../env.js';
import { reconnectAndProve, dmsOf, statuses } from './_helpers.js';
import {
  DAY,
  MIN,
  accountRow,
  actCall,
  baseSettings,
  changeItem,
  countEvents,
  deliveryOf,
  digitsId,
  dmItem,
  entryOf,
  errorFields,
  eventsByKeys,
  expectActOk,
  expectFields,
  expectLog,
  expectOk,
  expectRefused,
  hmacHex,
  intakeJob,
  keyRows,
  logMark,
  logText,
  makeAutomation,
  ms,
  newMid,
  notPossibleIfPassed,
  openOwnerSession,
  pollSql,
  rawHttp,
  readLog,
  readMetric,
  sha256,
  signatureOf,
  signedPost,
  startLive,
  uniq,
  userInWorld,
  utcDay,
  verifyGet,
  verifyToken,
  waitLog,
  withOwnerDb,
} from './_flow.js';
import { eventsOfKeys, nextSweepAt, refusedComment, waitLook, waitWatched } from './_intake-cont.js';

const base = { list: 'single', group: 'HOOK' };
const UNKNOWN_METRIC = 'instagram_webhook_unknown_account_entries_total';

/* ---------------- small helpers of this group ---------------- */

/** The right setup-check params, with changes (a value undefined leaves the param out). */
const P = (t, extra = {}) => ({ 'hub.mode': 'subscribe', 'hub.verify_token': verifyToken(t), 'hub.challenge': 'abc123', ...extra });
/** The raw query text with the right mode and token and this challenge part (already URL-encoded). */
const rawQuery = (t, challengePart) => `hub.mode=subscribe&hub.verify_token=${encodeURIComponent(verifyToken(t))}${challengePart}`;
const bodyHas = (r, text) => String(r.text || '').includes(text);
const ctOf = (r) => r.headers?.['content-type'] || 'none';

/** Adds the 3 checks of a good setup-check answer: 200, text/plain; charset=utf-8, body exactly the challenge. */
function expectChallenge(t, r, challenge, label) {
  t.expect(`${label}: 200`, `${r.status}${r.status !== 200 ? ` ${String(r.text).slice(0, 160)}` : ''}`, r.status === 200);
  t.expect(`${label}: Content-Type is text/plain; charset=utf-8`, ctOf(r), ctOf(r) === 'text/plain; charset=utf-8');
  t.expect(`${label}: the body is exactly the challenge (no JSON, no quotes)`, JSON.stringify(String(r.text).slice(0, 300)), r.text === challenge);
}

/** Adds the checks of a refused setup check: status + reason/code, and the challenge is not in the body. */
function expectCheckRefused(t, r, { status = 400, reason, code, challenge = 'abc123', field }, label) {
  const got = `${r.status} ${r.json?.error?.code || ''}${r.json?.error?.reason ? ` / ${r.json.error.reason}` : ''}`;
  t.expect(`${label}: ${status}${code ? ` ${code}` : ''}${reason ? ` (reason ${reason})` : ''}`, got, r.status === status && (!reason || r.json?.error?.reason === reason) && (!code || r.json?.error?.code === code));
  if (field) t.expect(`${label}: error.errors[] names ${field}`, errorFields(r).join(', ') || 'none', errorFields(r).some((f) => f.includes(field)));
  if (challenge) t.expect(`${label}: the body does not echo "${challenge}"`, String(r.text).slice(0, 200), r.text !== challenge && !(challenge.length > 2 && bodyHas(r, challenge)));
}

/** One signed DM delivery for the lane's account (a new fake user unless given). Returns { r, mid, key, user, body }. */
async function signedDm(t, { user, text = 'hi', mid, timestamp, signature, contentType, label, entry = {}, object } = {}) {
  const u = user || t.newUser();
  const item = dmItem(t, { from: u, text, mid, timestamp });
  const body = deliveryOf([entryOf(t, { messaging: [item], ...entry })], object === undefined ? {} : { object });
  const r = await signedPost(t, body, { signature, contentType, label });
  return { r, mid: item.message.mid, key: `message:${item.message.mid}`, user: u, body };
}

/** The event rows of these keys (waits up to 8 s for at least `n` rows; n = 0 reads at once). */
const rowsOf = (t, keys, { n = 1, label, account, timeout = 8000 } = {}) =>
  eventsByKeys(t, Array.isArray(keys) ? keys : [keys], { label, account, until: n > 0 ? (r) => r.length >= n : undefined, timeout });

/** "No event row and no key row for these keys". */
async function expectNoRows(t, keys, label) {
  const list = Array.isArray(keys) ? keys : [keys];
  await t.sleep(1000);
  const ev = await eventsByKeys(t, list, { label: `${label}: event rows (none expected)` });
  const kr = await keyRows(t, list, { label: `${label}: key rows (none expected)` });
  t.expect(`${label}: no row in app.instagram_webhook_events`, ev ? `${ev.length} row(s)` : 'query failed', Array.isArray(ev) && ev.length === 0);
  t.expect(`${label}: no row in app.instagram_webhook_event_keys`, kr ? `${kr.length} row(s)` : 'query failed', Array.isArray(kr) && kr.length === 0);
}

/** The same count of the account's event rows as before (since the case started). */
async function expectCountSame(t, before, label) {
  await t.sleep(1500);
  const after = await countEvents(t, { since: t.startedAt - MIN, label: `${label}: event rows of the account` });
  t.expect(`${label}: the account's event row count is unchanged`, `${before} → ${after}`, after === before);
}

/** True when the test copy runs with RATE_LIMIT_RELAXED_CAPS=true (caps 5000). */
const relaxedCaps = () => testCopyUnsignedWebhookCap() === 5000;

/** Sends `n` requests side by side (at most `width` at once); returns the statuses counted. */
async function flood(n, make, width = 40) {
  const counts = {};
  let next = 0;
  let last = null;
  const worker = async () => {
    while (next < n) {
      next++;
      const r = await make(next);
      counts[r.status] = (counts[r.status] || 0) + 1;
      last = r;
    }
  };
  await Promise.all(Array.from({ length: width }, worker));
  return { counts, last };
}
const countsText = (c) => Object.entries(c).map(([s, k]) => `${k}× ${s}`).join(', ') || 'none';

export default [
  /* ======================= setup check (GET, route 60) ======================= */
  {
    ...base,
    id: 'S-HOOK-01',
    title: 'Setup check answers the challenge',
    lane: 'any',
    timeoutMs: 60_000,
    async run(t) {
      t.step('GET setup check: subscribe, right token, challenge abc123');
      const r = await verifyGet(t, P(t), { label: 'setup check (right token, challenge abc123)' });
      expectChallenge(t, r, 'abc123', 'Right mode and token');
      t.step("The fake's own setup check (A1, random challenge)");
      const own = await t.owner('verify');
      t.expect("The fake's own setup check (A1, random challenge) also gets 200 and its challenge back", `${own.status ?? 'no answer'}${own.ok ? '' : ' (its checks failed)'}`, own.status === 200 && own.ok === true);
    },
  },
  {
    ...base,
    id: 'S-HOOK-02',
    title: 'Setup check refuses wrong token',
    lane: 'any',
    dependsOn: ['S-HOOK-01'],
    timeoutMs: 60_000,
    async run(t) {
      const right = verifyToken(t);
      const other = `${right}x9`;
      const i = Math.floor(right.length / 2);
      const same = `${right.slice(0, i)}${right[i] === 'a' ? 'b' : 'a'}${right.slice(i + 1)}`;
      t.step('Wrong token of another length');
      const r1 = await verifyGet(t, P(t, { 'hub.verify_token': other }), { label: 'setup check (wrong token, other length)' });
      expectCheckRefused(t, r1, { reason: 'invalid_webhook_verify_token' }, 'Wrong token (other length)');
      t.step('Wrong token of the same length (one character changed)');
      const r2 = await verifyGet(t, P(t, { 'hub.verify_token': same }), { label: 'setup check (wrong token, same length)' });
      t.expect('The second wrong token has the same length as the right one', `${same.length} vs ${right.length}`, same.length === right.length && same !== right);
      expectCheckRefused(t, r2, { reason: 'invalid_webhook_verify_token' }, 'Wrong token (same length)');
    },
  },
  {
    ...base,
    id: 'S-HOOK-03',
    title: 'Setup check refuses wrong mode',
    lane: 'any',
    dependsOn: ['S-HOOK-01'],
    timeoutMs: 60_000,
    async run(t) {
      t.step('mode unsubscribe, right token');
      const r1 = await verifyGet(t, P(t, { 'hub.mode': 'unsubscribe' }), { label: 'setup check (mode unsubscribe)' });
      expectCheckRefused(t, r1, { reason: 'invalid_webhook_verify_token' }, 'Mode unsubscribe');
      t.step('Control: mode subscribe');
      const r2 = await verifyGet(t, P(t), { label: 'setup check (control: mode subscribe)' });
      expectChallenge(t, r2, 'abc123', 'Control (mode subscribe)');
    },
  },
  {
    ...base,
    id: 'S-HOOK-04',
    title: 'Setup check with no verify token set',
    lane: 'any',
    restartMode: 'no-verify-token',
    timeoutMs: 2 * MIN,
    async run(t) {
      t.step('GET with all three params (any token) while META_WEBHOOK_VERIFY_TOKEN is unset');
      const r = await verifyGet(t, P(t, { 'hub.verify_token': 'any-token-the-test-sends' }), { label: 'setup check (no verify token set in meepzo-be)' });
      expectCheckRefused(t, r, { status: 503, reason: 'instagram_webhook_not_configured' }, 'No verify token set');
      t.step('A DM from the fake still gets 200 OK (the POST uses META_APP_SECRET)');
      const u = t.newUser();
      const a = await t.act('dm', { user: u, text: 'hi' });
      expectActOk(t, a, 'The DM webhook while no verify token is set');
      t.log('Step 4 (token back, restart, right token → 200 abc123) is S-HOOK-01 after the restart block puts the token back.');
    },
  },
  {
    ...base,
    id: 'S-HOOK-05',
    title: 'Setup check challenge length edge',
    lane: 'any',
    dependsOn: ['S-HOOK-01'],
    timeoutMs: 60_000,
    async run(t) {
      const c256 = 'a'.repeat(256);
      t.step('Challenge of 256 characters');
      const r1 = await verifyGet(t, P(t, { 'hub.challenge': c256 }), { label: 'setup check (challenge of 256 characters)' });
      expectChallenge(t, r1, c256, '256-character challenge');
      t.step('Challenge of 257 characters');
      const r2 = await verifyGet(t, P(t, { 'hub.challenge': `${c256}a` }), { label: 'setup check (challenge of 257 characters)' });
      expectCheckRefused(t, r2, { code: 'invalid_field', field: 'hub.challenge', challenge: `${c256}a` }, '257-character challenge');
    },
  },
  {
    ...base,
    id: 'S-HOOK-06',
    title: 'Setup check challenge with a space',
    lane: 'any',
    dependsOn: ['S-HOOK-01'],
    timeoutMs: 60_000,
    async run(t) {
      t.step('hub.challenge=a%20b');
      const r1 = await verifyGet(t, rawQuery(t, '&hub.challenge=a%20b'), { label: 'setup check (challenge a%20b)' });
      expectCheckRefused(t, r1, { code: 'invalid_field', field: 'hub.challenge', challenge: 'a b' }, 'Challenge "a b" (a%20b)');
      t.step('hub.challenge=a+b');
      const r2 = await verifyGet(t, rawQuery(t, '&hub.challenge=a+b'), { label: 'setup check (challenge a+b)' });
      expectCheckRefused(t, r2, { code: 'invalid_field', field: 'hub.challenge', challenge: 'a b' }, 'Challenge "a b" (a+b)');
      t.step('Control: hub.challenge=ab');
      const r3 = await verifyGet(t, rawQuery(t, '&hub.challenge=ab'), { label: 'setup check (control: challenge ab)' });
      expectChallenge(t, r3, 'ab', 'Control (challenge ab)');
    },
  },
  {
    ...base,
    id: 'S-HOOK-07',
    title: 'Setup check missing a param',
    lane: 'any',
    dependsOn: ['S-HOOK-01'],
    timeoutMs: 60_000,
    async run(t) {
      const cases = [
        ['No hub.challenge', P(t, { 'hub.challenge': undefined }), 'hub.challenge'],
        ['Empty hub.challenge', P(t, { 'hub.challenge': '' }), 'hub.challenge'],
        ['No hub.mode', P(t, { 'hub.mode': undefined }), 'hub.mode'],
        ['No hub.verify_token', P(t, { 'hub.verify_token': undefined }), 'hub.verify_token'],
      ];
      for (const [label, params, field] of cases) {
        t.step(label);
        const r = await verifyGet(t, params, { label: `setup check (${label})` });
        expectCheckRefused(t, r, { code: 'invalid_field', field }, label);
      }
      t.step('All three right plus hub.foo=1&other=x');
      const r = await verifyGet(t, { ...P(t, { 'hub.challenge': 'extra123' }), 'hub.foo': '1', other: 'x' }, { label: 'setup check (extra params hub.foo, other)' });
      expectChallenge(t, r, 'extra123', 'Extra params are ignored');
    },
  },
  {
    ...base,
    id: 'S-HOOK-08',
    title: 'Setup check rate limit',
    lane: 'alone',
    dependsOn: ['S-HOOK-01'],
    timeoutMs: 6 * MIN,
    async run(t) {
      const cap = relaxedCaps() ? 5000 : 60;
      t.log(`The test copy runs with RATE_LIMIT_RELAXED_CAPS=${relaxedCaps()}: the setup-check cap is ${cap} a minute (the list's 60 is for the flag off).`);
      t.step('One quiet minute first');
      await t.sleep(61_000);
      const url = (n) => `${t.env.WEBHOOK_URL}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(verifyToken(t))}&hub.challenge=rl${n}`;
      const first = await verifyGet(t, P(t, { 'hub.challenge': 'rl0' }), { label: 'setup check 1 (rate-limit run)' });
      t.expect(`The answer names the cap: X-RateLimit-Limit = ${cap}`, first.headers?.['x-ratelimit-limit'] || 'none', Number(first.headers?.['x-ratelimit-limit']) === cap);
      const remaining = Number(first.headers?.['x-ratelimit-remaining']);
      t.must('The first answer is 200 with X-RateLimit-Remaining', `${first.status}, remaining ${first.headers?.['x-ratelimit-remaining'] ?? 'none'}`, first.status === 200 && Number.isFinite(remaining));
      t.step(`Send ${remaining} more right GETs in the same minute`);
      const started = Date.now();
      const f = await flood(remaining, (n) => rawHttp({ url: url(n) }));
      const took = Date.now() - started;
      t.expect(`All ${cap} GETs of the minute (1 + ${remaining}) answer 200`, `1× 200 + ${countsText(f.counts)} in ${Math.round(took / 1000)} s`, (f.counts[200] || 0) === remaining && took < 55_000);
      t.step('One more GET in the same minute');
      const over = await verifyGet(t, P(t, { 'hub.challenge': 'rlover' }), { label: `setup check ${cap + 1} (over the cap)` });
      t.expect(`GET number ${cap + 1} in the minute answers 429`, `${over.status}`, over.status === 429);
      t.expect('The 429 has Retry-After', over.headers?.['retry-after'] || 'none', Number(over.headers?.['retry-after']) > 0);
      const rl = ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'].map((k) => `${k}: ${over.headers?.[k] ?? 'none'}`);
      t.expect('The 429 has the X-RateLimit-* headers', rl.join(', '), ['x-ratelimit-limit', 'x-ratelimit-remaining', 'x-ratelimit-reset'].every((k) => over.headers?.[k] != null));
      const wait = Math.min(70, Number(over.headers?.['retry-after']) || 60);
      t.step(`Wait for Retry-After (${wait} s)`);
      await t.sleep((wait + 1) * 1000);
      const after = await verifyGet(t, P(t, { 'hub.challenge': 'rlafter' }), { label: 'setup check after Retry-After' });
      expectChallenge(t, after, 'rlafter', 'After Retry-After');
    },
  },

  /* ======================= delivery (POST, route 61) ======================= */
  {
    ...base,
    id: 'S-HOOK-09',
    title: 'Signed delivery is saved and answered OK',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const mark = logMark();
      t.step('The fake sends a signed DM "hello" (A2)');
      const a = await t.act('dm', { user: u, text: 'hello' });
      const call = actCall(t, a);
      expectActOk(t, a, 'The signed DM');
      const key = `message:${a.message_id}`;
      t.step('Rows in magnozy_ti');
      const rows = await rowsOf(t, key, { label: 'The event row of the DM' });
      t.expect('One row in app.instagram_webhook_events for message:<mid>', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 1);
      const row = rows?.[0];
      if (row) {
        t.expect('The row was saved before the answer (created_at ≤ the answer time)', `created ${new Date(ms(row.created_at)).toISOString()}, answer logged ${new Date(call.call?.created_at).toISOString()}`, ms(row.created_at) <= Number(call.call?.created_at));
        t.expect('The row has the request id', row.request_id || 'none', !!row.request_id);
      }
      const kr = await keyRows(t, [key]);
      t.expect('One row in app.instagram_webhook_event_keys with the same key', `${kr?.length ?? 'query failed'} row(s)`, kr?.length === 1);
      t.step('API log');
      const rid = row?.request_id;
      const stored = await expectLog(t, 'API log: instagram.webhook.entry_stored for this request', mark, { msg: 'instagram.webhook.entry_stored', requestId: rid });
      const recv = await expectLog(t, 'API log: instagram.webhook.delivery_received with storedEventCount 1', mark, { msg: 'instagram.webhook.delivery_received', requestId: rid }, { test: (o) => o.storedEventCount === 1 });
      if (stored && recv && stored.length && recv.length) {
        const all = readLog(mark, { requestId: rid }).map((o) => o.msg);
        t.expect('API log: entry_stored comes before delivery_received', all.join(' → '), all.indexOf('instagram.webhook.entry_stored') >= 0 && all.indexOf('instagram.webhook.entry_stored') < all.indexOf('instagram.webhook.delivery_received'));
      }
    },
  },
  {
    ...base,
    id: 'S-HOOK-10',
    title: 'Wrong signature is refused',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('Fake error switch wrong_signature (sha256= + 64 zeros), then a DM "sig-test"');
      t.setSwitch('wrong_signature', { times: 1 });
      const a = await t.act('dm', { user: u, text: 'sig-test' });
      const c = actCall(t, a);
      let reason = null;
      try {
        reason = JSON.parse(c.body)?.error?.reason;
      } catch {}
      t.expect('The fake call log: 400 invalid_webhook_signature', `${c.status} ${reason || c.body.slice(0, 120)}`, c.status === 400 && reason === 'invalid_webhook_signature');
      await expectNoRows(t, [`message:${a.message_id}`], 'The wrongly signed DM');
      t.step('The same wrong signature sent by the case (to read its request id for the log check)');
      const mark = logMark();
      const d = await signedDm(t, { user: u, text: 'sig-test', signature: 'bad', label: 'signed POST with sha256= + 64 zeros (to find its log line)' });
      expectRefused(t, d.r, 400, 'invalid_webhook_signature', 'The wrong signature');
      const lines = await expectLog(t, 'API log: instagram.webhook.signature_rejected with hasSignatureHeader true', mark, { msg: 'instagram.webhook.signature_rejected', requestId: d.r.requestId }, { test: (o) => o.hasSignatureHeader === true });
      if (lines && lines.length) {
        const text = JSON.stringify(lines[0]);
        t.expect('The log line holds no header value and no body', logText(lines), !text.includes('sha256=') && !text.includes('0000000000') && !text.includes(d.mid) && !text.includes('sig-test'));
      }
    },
  },
  {
    ...base,
    id: 'S-HOOK-11',
    title: 'Missing signature is refused before the body is read',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const before = await countEvents(t, { since: t.startedAt - MIN });
      const mark = logMark();
      t.step('POST a 6 MiB application/json body with no signature header');
      const d = deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: t.newUser(), text: 'big unsigned' })] })]);
      const head = JSON.stringify(d).slice(0, -1);
      const big = `${head},"pad":"${'x'.repeat(6 * 1024 * 1024 - head.length - 10)}"}`;
      const r1 = await signedPost(t, big, { signature: 'none', label: 'unsigned POST of 6 MiB (application/json)', agent: false });
      t.expect('6 MiB unsigned body: 400 invalid_webhook_signature (not 413)', `${r1.status} ${r1.json?.error?.reason || String(r1.text).slice(0, 100)} (${r1.bytes} bytes sent)`, r1.status === 400 && r1.json?.error?.reason === 'invalid_webhook_signature');
      t.expect('6 MiB unsigned body: the answer comes back at once (under 2 s)', `${r1.ms} ms`, r1.ms < 2000);
      t.step('POST a small text/plain body with no signature header');
      const r2 = await signedPost(t, 'hello', { signature: 'none', contentType: 'text/plain', label: 'unsigned POST, Content-Type text/plain' });
      t.expect('Small text/plain unsigned body: 400 (not 415)', `${r2.status} ${r2.json?.error?.reason || ''}`, r2.status === 400 && r2.json?.error?.reason === 'invalid_webhook_signature');
      t.step('API log and rows');
      const l1 = await expectLog(t, 'API log (6 MiB): signature_rejected with hasSignatureHeader false', mark, { msg: 'instagram.webhook.signature_rejected', requestId: r1.requestId }, { test: (o) => o.hasSignatureHeader === false });
      if (l1 && l1.length) t.expect('API log (6 MiB): hasRawBody false (the body was not read)', logText(l1), l1[0].hasRawBody === false);
      await expectLog(t, 'API log (text/plain): signature_rejected with hasSignatureHeader false', mark, { msg: 'instagram.webhook.signature_rejected', requestId: r2.requestId }, { test: (o) => o.hasSignatureHeader === false });
      await expectCountSame(t, before, 'After the unsigned posts');
    },
  },
  {
    ...base,
    id: 'S-HOOK-12',
    title: 'Signature checked on raw bytes',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const mid = newMid(t, 'raw');
      const obj = deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid, text: 'hi' })] })]);
      const compact = JSON.stringify(obj);
      const pretty = JSON.stringify(obj, null, 2);
      const sig = signatureOf(t, compact);
      t.step('Same JSON pretty-printed, sent with the signature of the compact bytes');
      const r1 = await signedPost(t, pretty, { signature: sig, label: 'pretty-printed body with the compact body\'s signature' });
      expectRefused(t, r1, 400, 'invalid_webhook_signature', 'Re-spaced body');
      await expectNoRows(t, [`message:${mid}`], 'After the re-spaced body');
      t.step('The exact signed bytes');
      const r2 = await signedPost(t, compact, { signature: sig, label: 'the exact compact bytes with their signature' });
      expectOk(t, r2, 'The exact bytes');
      const rows = await rowsOf(t, `message:${mid}`);
      t.expect('The row is saved for the exact bytes', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 1);
    },
  },
  {
    ...base,
    id: 'S-HOOK-13',
    title: 'Signature hex case ignored',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      t.step('DM with sha256= + the right hex in upper case');
      const d = await signedDm(t, { signature: 'upper', label: 'signed POST, signature hex in upper case' });
      expectOk(t, d.r, 'Upper-case hex');
      const rows = await rowsOf(t, d.key);
      t.expect('A row with event_key message:<mid>', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 1);
    },
  },
  {
    ...base,
    id: 'S-HOOK-14',
    title: 'Signature with wrong prefix or length',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const variants = [
        ['sha1=<40 hex HMAC-SHA1>', (raw) => `sha1=${hmacHex(raw, t.env.META_APP_SECRET, 'sha1')}`],
        ['sha256= + the first 63 hex characters', (raw) => signatureOf(t, raw).slice(0, 7 + 63)],
        ['sha256= + the right 64 hex + one more character', (raw) => `${signatureOf(t, raw)}0`],
      ];
      const keys = [];
      for (const [label, sigOf] of variants) {
        t.step(label);
        const mid = newMid(t, 'sig');
        keys.push(`message:${mid}`);
        const raw = JSON.stringify(deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid, text: 'hi' })] })]));
        const r = await signedPost(t, raw, { signature: sigOf(raw), label: `signed POST, ${label}` });
        expectRefused(t, r, 400, 'invalid_webhook_signature', label);
      }
      await expectNoRows(t, keys, 'The three refused DMs');
    },
  },
  {
    ...base,
    id: 'S-HOOK-15',
    title: 'Unsigned posts are rate limited',
    lane: 'alone',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 6 * MIN,
    async run(t) {
      const cap = testCopyUnsignedWebhookCap();
      t.log(`The test copy runs with RATE_LIMIT_RELAXED_CAPS=${relaxedCaps()}: the unsigned cap is ${cap} a minute (the list's 1200 is for the flag off).`);
      t.step('One quiet minute first (no unsigned posts from any lane: this case runs alone)');
      await t.sleep(61_000);
      t.step(`Send ${cap} refused posts in one minute (half no signature, half 64 zeros)`);
      const zeros = `sha256=${'0'.repeat(64)}`;
      const started = Date.now();
      const f = await flood(cap, (n) =>
        rawHttp({ method: 'POST', url: t.env.WEBHOOK_URL, headers: { 'Content-Type': 'application/json', ...(n % 2 ? {} : { 'X-Hub-Signature-256': zeros }) }, body: '{}' }),
      );
      const took = Date.now() - started;
      t.expect(`All ${cap} refused posts answer 400`, `${countsText(f.counts)} in ${Math.round(took / 1000)} s`, (f.counts[400] || 0) === cap && took < 55_000);
      t.step(`Post number ${cap + 1} (no signature)`);
      const over = await signedPost(t, '{}', { signature: 'none', label: `unsigned POST number ${cap + 1} in the minute` });
      t.expect(`Unsigned post number ${cap + 1} answers 429`, `${over.status} ${String(over.text).slice(0, 120)}`, over.status === 429);
      t.expect('The 429 has Retry-After', over.headers?.['retry-after'] || 'none', Number(over.headers?.['retry-after']) > 0);
      t.step('A right signed DM in the same minute');
      const d = await signedDm(t, { label: 'right signed DM while the unsigned cap is used up' });
      expectOk(t, d.r, 'The signed DM (never counted)');
      const rows = await rowsOf(t, d.key);
      t.expect('The signed DM row is saved', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 1);
      const wait = Math.min(70, Number(over.headers?.['retry-after']) || 60);
      t.step(`Wait for Retry-After (${wait} s)`);
      await t.sleep((wait + 1) * 1000);
      const after = await signedPost(t, '{}', { signature: 'none', label: 'unsigned POST after Retry-After' });
      t.expect('After Retry-After an unsigned post answers 400 again', `${after.status} ${after.json?.error?.reason || ''}`, after.status === 400 && after.json?.error?.reason === 'invalid_webhook_signature');
    },
  },
  {
    ...base,
    id: 'S-HOOK-16',
    title: 'App secret not set',
    lane: 'any',
    restartMode: 'no-app-secret',
    timeoutMs: 2 * MIN,
    async run(t) {
      const before = await countEvents(t, { since: t.startedAt - MIN });
      t.step('A DM signed with the old secret');
      const d = await signedDm(t, { label: 'signed DM (old secret) while META_APP_SECRET is unset' });
      expectRefused(t, d.r, 503, 'instagram_webhook_not_configured', 'Signed DM');
      t.step('A POST with no signature header');
      const r2 = await signedPost(t, '{}', { signature: 'none', label: 'unsigned POST while META_APP_SECRET is unset' });
      expectRefused(t, r2, 503, 'instagram_webhook_not_configured', 'Unsigned POST (the secret is read before the header)');
      await expectCountSame(t, before, 'With no app secret');
      t.step('The GET setup check with the right token');
      const g = await verifyGet(t, P(t, { 'hub.challenge': 'nosecret1' }), { label: 'setup check while META_APP_SECRET is unset' });
      expectChallenge(t, g, 'nosecret1', 'Setup check (reads only the verify token)');
    },
  },
  {
    ...base,
    id: 'S-HOOK-17',
    title: 'Body over 5 MiB',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 3 * MIN,
    async run(t) {
      const LIMIT = 5 * 1024 * 1024;
      const u = t.newUser();
      const padded = (mid, size) => {
        const obj = { ...deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid, text: 'big' })] })]), pad: '' };
        const len0 = Buffer.byteLength(JSON.stringify(obj));
        obj.pad = 'x'.repeat(size - len0);
        return JSON.stringify(obj);
      };
      const midA = newMid(t, 'over');
      const midB = newMid(t, 'exact');
      const over = padded(midA, LIMIT + 1);
      const exact = padded(midB, LIMIT);
      t.step(`POST ${Buffer.byteLength(over)} bytes (5 MiB + 1), right signature`);
      const r1 = await signedPost(t, over, { label: 'signed POST of 5 MiB + 1 byte', agent: false, pauseMs: 1500 });
      t.expect('5 MiB + 1 byte: 413', `${r1.status} ${String(r1.text).slice(0, 120)} (${r1.bytes} bytes)`, r1.status === 413 && r1.bytes === LIMIT + 1);
      t.step(`POST exactly ${Buffer.byteLength(exact)} bytes (5 MiB), right signature`);
      const r2 = await signedPost(t, exact, { label: 'signed POST of exactly 5 MiB', timeoutMs: 60_000, agent: false });
      t.expect('Exactly 5 MiB: the body has 5,242,880 bytes', `${r2.bytes}`, r2.bytes === LIMIT);
      expectOk(t, r2, 'Exactly 5 MiB');
      const rowsB = await rowsOf(t, `message:${midB}`, { label: 'Row of the 5 MiB DM' });
      t.expect('The 5 MiB DM has a row', `${rowsB?.length ?? 'query failed'} row(s)`, rowsB?.length === 1);
      await expectNoRows(t, [`message:${midA}`], 'The 5 MiB + 1 DM');
    },
  },
  {
    ...base,
    id: 'S-HOOK-18',
    title: 'Non-JSON content type',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const mid = newMid(t, 'ct');
      const raw = JSON.stringify(deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid, text: 'hi' })] })]));
      t.step('Signed DM with Content-Type text/plain');
      const r1 = await signedPost(t, raw, { contentType: 'text/plain', label: 'signed DM, Content-Type text/plain' });
      t.expect('Content-Type text/plain: 415', `${r1.status} ${String(r1.text).slice(0, 120)}`, r1.status === 415);
      await expectNoRows(t, [`message:${mid}`], 'After the text/plain post');
      t.step('Control: the same bytes with application/json');
      const r2 = await signedPost(t, raw, { label: 'the same signed bytes, Content-Type application/json' });
      expectOk(t, r2, 'Control (application/json)');
      const rows = await rowsOf(t, `message:${mid}`);
      t.expect('The control row is saved', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 1);
    },
  },
  {
    ...base,
    id: 'S-HOOK-19',
    title: 'Signed broken JSON',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const before = await countEvents(t, { since: t.startedAt - MIN });
      const mark = logMark();
      t.step('Body {bad (4 bytes), right signature, application/json');
      const r = await signedPost(t, '{bad', { label: 'signed broken JSON {bad' });
      expectOk(t, r, 'Signed {bad');
      await expectLog(t, 'API log: instagram.webhook.unreadable_body', mark, { msg: 'instagram.webhook.unreadable_body', requestId: r.requestId });
      await expectCountSame(t, before, 'After {bad');
    },
  },
  {
    ...base,
    id: 'S-HOOK-20',
    title: 'Wrong envelope shape',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const before = await countEvents(t, { since: t.startedAt - MIN });
      const goodEntry = entryOf(t, { messaging: [dmItem(t, { from: t.newUser(), text: 'no object' })] });
      const bodies = [
        ['{"entry":{}}', { entry: {} }],
        ['{"object":"instagram","entry":{}}', { object: 'instagram', entry: {} }],
        ['{"entry":[<a good DM entry>]} (no object)', { entry: [goodEntry] }],
      ];
      for (const [label, body] of bodies) {
        t.step(label);
        const mark = logMark();
        const r = await signedPost(t, body, { label: `signed ${label}` });
        expectOk(t, r, label);
        await expectLog(t, `API log (${label}): instagram.webhook.unreadable_body`, mark, { msg: 'instagram.webhook.unreadable_body', requestId: r.requestId });
      }
      await expectCountSame(t, before, 'After the three odd shapes');
    },
  },
  {
    ...base,
    id: 'S-HOOK-21',
    title: 'Object that is not instagram',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const mark = logMark();
      t.step('Signed {"object":"page", entry: [a good DM entry]}');
      const d = await signedDm(t, { object: 'page', label: 'signed delivery with object "page"' });
      expectOk(t, d.r, 'Object page');
      await expectLog(t, 'API log: instagram.webhook.unsupported_object', mark, { msg: 'instagram.webhook.unsupported_object', requestId: d.r.requestId });
      await expectNoRows(t, [d.key], 'The object-page DM');
    },
  },
  {
    ...base,
    id: 'S-HOOK-22',
    title: 'Entry without a valid id is dropped',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const [a, b, c] = [newMid(t, 'e-a'), newMid(t, 'e-b'), newMid(t, 'e-c')];
      const body = deliveryOf([
        entryOf(t, { id: null, messaging: [dmItem(t, { from: u, mid: a })] }),
        entryOf(t, { id: 'abc', time: null, messaging: [dmItem(t, { from: u, mid: b })] }),
        entryOf(t, { time: null, messaging: [dmItem(t, { from: u, mid: c })] }),
      ]);
      const mark = logMark();
      t.step('One delivery: entry with no id, entry with id "abc", good entry');
      const r = await signedPost(t, body, { label: 'signed delivery: no-id entry, "abc" entry, good entry' });
      expectOk(t, r, 'Three entries');
      const rows = await rowsOf(t, [`message:${a}`, `message:${b}`, `message:${c}`], { label: 'Rows of e-a, e-b, e-c' });
      t.expect('Only message:e-c has a row', (rows || []).map((x) => x.event_key.split(':').pop()).join(', ') || 'none', rows?.length === 1 && rows[0].event_key === `message:${c}`);
      const lines = await waitLog(t, mark, { msg: 'instagram.webhook.entry_without_account_id', requestId: r.requestId }, { count: 2 });
      t.expect('API log: entry_without_account_id twice, entryIndex 0 and 1', logText(lines), lines.length === 2 && lines.map((o) => o.entryIndex).sort().join(',') === '0,1');
      await expectLog(t, 'API log: delivery_received with droppedEntryCount 2', mark, { msg: 'instagram.webhook.delivery_received', requestId: r.requestId }, { test: (o) => o.droppedEntryCount === 2 });
    },
  },
  {
    ...base,
    id: 'S-HOOK-23',
    title: 'Items that are not objects are dropped',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const mid = newMid(t, 'i-a');
      const body = deliveryOf([entryOf(t, { messaging: ['hello', dmItem(t, { from: t.newUser(), mid }), 42] })]);
      const mark = logMark();
      t.step('messaging: ["hello", <DM i-a>, 42]');
      const r = await signedPost(t, body, { label: 'signed entry with messaging ["hello", DM, 42]' });
      expectOk(t, r, 'Mixed items');
      const rows = await rowsOf(t, `message:${mid}`);
      t.expect('A row for message:i-a', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 1);
      await expectLog(t, 'API log: items_not_objects with droppedItemCount 2', mark, { msg: 'instagram.webhook.items_not_objects', requestId: r.requestId }, { test: (o) => o.droppedItemCount === 2 });
    },
  },
  {
    ...base,
    id: 'S-HOOK-24',
    title: 'Entry with only changed_fields',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const before = await countEvents(t, { since: t.startedAt - MIN });
      const mark = logMark();
      t.step('Entry with changed_fields ["comments"] and no changes / messaging');
      const r = await signedPost(t, deliveryOf([entryOf(t, { changed_fields: ['comments'] })]), { label: 'signed entry with only changed_fields' });
      expectOk(t, r, 'Only changed_fields');
      await expectLog(t, 'API log: instagram.webhook.entry_without_values', mark, { msg: 'instagram.webhook.entry_without_values', requestId: r.requestId });
      await expectCountSame(t, before, 'After the changed_fields entry');
    },
  },
  {
    ...base,
    id: 'S-HOOK-25',
    title: 'Unknown account id',
    lane: 'any',
    exclusive: 'unknown-account-metric',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const unknown = '17841499999999999';
      const owned = await t.sql('No channel account has this id', 'SELECT count(*)::int AS n FROM app.channel_accounts WHERE provider_account_id = $1', [unknown]);
      t.must(`No account has the id ${unknown}`, `${owned?.[0]?.n ?? 'query failed'}`, owned?.[0]?.n === 0);
      const m0 = await readMetric(t, UNKNOWN_METRIC);
      const mark = logMark();
      t.step(`Signed entry with id ${unknown} and one DM`);
      const d = await signedDm(t, { entry: { id: unknown }, label: `signed DM for unknown account ${unknown}` });
      expectOk(t, d.r, 'Unknown account');
      await t.sleep(1000);
      const rows = await t.sql('Event rows of the unknown id', 'SELECT count(*)::int AS n FROM app.instagram_webhook_events WHERE instagram_user_id = $1', [unknown]);
      t.expect(`No row with instagram_user_id ${unknown}`, `${rows?.[0]?.n ?? 'query failed'}`, rows?.[0]?.n === 0);
      await expectLog(t, 'API log: instagram.webhook.unknown_account with instagramUserId and eventCount 1', mark, { msg: 'instagram.webhook.unknown_account', requestId: d.r.requestId }, { test: (o) => String(o.instagramUserId) === unknown && o.eventCount === 1 });
      const m1 = await readMetric(t, UNKNOWN_METRIC);
      t.expect(`Metric ${UNKNOWN_METRIC} is up by 1`, `${m0} → ${m1}`, m0 != null && m1 === m0 + 1);
    },
  },
  {
    ...base,
    id: 'S-HOOK-26',
    title: 'Disconnected account',
    lane: 'own-account',
    exclusive: 'unknown-account-metric',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 5 * MIN,
    async run(t) {
      const lib = t.meepzo.lib;
      const cha = await t.meepzo.channelAccount(true);
      t.must("meepzo-be has the lane's channel account", cha?.id || 'none', !!cha?.id);
      let reconnected = false;
      t.onEnd(async () => {
        if (!reconnected) await reconnectAndProve(t, 'Clean-up: connect the account again');
      });
      t.step('Disconnect the account (DELETE /social/channel-accounts/:id)');
      const del = await lib.disconnectAccount(t.env, await t.meepzo.token(), cha.id);
      t.must('meepzo-be disconnects the account', `${del.status} ${lib.brief(del).slice(0, 160)}`, del.status < 300);
      const acc = await accountRow(t, { label: 'The account after the disconnect' });
      t.expect('connection_status is revoked', acc?.connection_status || 'none', acc?.connection_status === 'revoked');
      const m0 = await readMetric(t, UNKNOWN_METRIC);
      const mark = logMark();
      t.step('Signed DM entry for the revoked account');
      const sentAt = Date.now();
      const d = await signedDm(t, { label: 'signed DM for the revoked account' });
      expectOk(t, d.r, 'Revoked account');
      await expectNoRows(t, [d.key], 'The DM to the revoked account');
      const n = await countEvents(t, { since: sentAt - 1000, label: 'New event rows of the account after the disconnect' });
      t.expect('No new row for the account', `${n}`, n === 0);
      await expectLog(t, 'API log: instagram.webhook.unknown_account for the revoked account', mark, { msg: 'instagram.webhook.unknown_account', requestId: d.r.requestId }, { test: (o) => String(o.instagramUserId) === String(t.accountUserId) });
      const m1 = await readMetric(t, UNKNOWN_METRIC);
      t.expect(`Metric ${UNKNOWN_METRIC} is up by 1`, `${m0} → ${m1}`, m0 != null && m1 === m0 + 1);
      t.step('Reconnect, then a new DM is saved');
      reconnected = await reconnectAndProve(t, 'Reconnect');
      reconnected = reconnected !== false;
      const u = t.newUser();
      const a = await t.act('dm', { user: u, text: 'hi again' });
      expectActOk(t, a, 'The DM after the reconnect');
      const rows = await rowsOf(t, `message:${a.message_id}`, { label: 'Row of the DM after the reconnect' });
      t.expect('The DM after the reconnect is saved', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 1);
    },
  },
  {
    ...base,
    id: 'S-HOOK-27',
    title: 'Deleted organization',
    // Alone: every lane's account is on the same demo team, so while deleted_at is set no lane can work. The window
    // is kept to a few seconds (set → one DM → checks → put back). A throw-away second team would need a 13th fake
    // account (it switches the fake's active account and joins allWorlds() of other cases), so it is not used.
    lane: 'alone',
    exclusive: 'unknown-account-metric',
    needs: ['db_row_change'],
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 4 * MIN,
    async run(t) {
      const db = await openOwnerSession(t, { label: 'organization deleted_at' });
      const q = await db.query(
        `SELECT o.id, o.public_id, o.deleted_at::text AS deleted_at FROM tenancy.organizations o
           JOIN app.channel_accounts ca ON ca.organization_id = o.id
          WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected'`,
        [String(t.accountUserId)],
      );
      t.must('Setup: the team that holds the account (one connected channel account)', q.rows.map((r) => `${r.public_id} deleted_at ${r.deleted_at ?? 'NULL'}`).join(', ') || 'none', q.rows.length === 1 && q.rows[0].deleted_at == null);
      const { id: orgId, public_id: orgPublicId } = q.rows[0];
      let setAt = null;
      let restored = false;
      const restore = async () => {
        if (restored || !setAt) return;
        // Only our own value is undone (a team someone else deleted later stays deleted).
        const r = await withOwnerDb(t, (c) => c.query('UPDATE tenancy.organizations SET deleted_at = NULL WHERE id = $1 AND deleted_at = $2::timestamptz', [orgId, setAt]), { label: 'put back deleted_at' });
        restored = true;
        t.log(`DB put back: tenancy.organizations ${orgPublicId} deleted_at = NULL (${r.rowCount} row).`);
      };
      t.onEnd(restore);
      const m0 = await readMetric(t, UNKNOWN_METRIC);
      t.step(`DB change on magnozy_ti: tenancy.organizations.deleted_at = now() on ${orgPublicId}; the channel account stays connected`);
      const u = await db.query('UPDATE tenancy.organizations SET deleted_at = now() WHERE id = $1 AND deleted_at IS NULL RETURNING deleted_at::text AS deleted_at', [orgId]);
      setAt = u.rows[0]?.deleted_at ?? null;
      t.log(`DB change: tenancy.organizations ${orgPublicId} deleted_at NULL → ${setAt ?? '(no row changed)'}`);
      t.must('Setup: the team is marked deleted', `${u.rowCount} row · deleted_at ${setAt ?? 'NULL'}`, u.rowCount === 1 && !!setAt);
      const mark = logMark();
      let d;
      try {
        t.step('A DM for the account');
        d = await signedDm(t, { label: 'signed DM for the deleted team\'s account' });
        expectOk(t, d.r, 'Deleted team');
        const n = await countEvents(t, { since: d.r.sentAt ? d.r.sentAt - 1000 : Date.now() - 5000, label: 'New event rows of the account' });
        t.expect('No new row in app.instagram_webhook_events', `${n}`, n === 0);
        await expectLog(t, 'API log: instagram.webhook.unknown_account (the organization read skips the deleted team)', mark, { msg: 'instagram.webhook.unknown_account', requestId: d.r.requestId }, { test: (o) => String(o.instagramUserId) === String(t.accountUserId) });
        const m1 = await readMetric(t, UNKNOWN_METRIC);
        t.expect(`Metric ${UNKNOWN_METRIC} is up by 1`, `${m0} → ${m1}`, m0 != null && m1 === m0 + 1);
      } finally {
        t.step('Set deleted_at back to NULL');
        await restore();
      }
      if (d) await expectNoRows(t, [d.key], 'The DM for the deleted team');
      const back = (await db.query('SELECT public_id, deleted_at::text AS deleted_at FROM tenancy.organizations WHERE id = $1', [orgId])).rows;
      t.must('Clean-up: deleted_at is NULL again', back?.[0] ? `${back[0].public_id} deleted_at ${back[0].deleted_at ?? 'NULL'}` : 'no row', !!back?.[0] && back[0].deleted_at == null);
      // Clean-up proof (not a list check): the team works again.
      const a = await t.act('dm', { user: t.newUser(), text: 'hi again' });
      const rows = a?.message_id ? await rowsOf(t, `message:${a.message_id}`, { label: 'Row of a DM after the put-back' }) : null;
      t.log(`After the put-back a new DM is ${rows?.length === 1 ? 'saved again' : `NOT saved (${rows?.length ?? 'query failed'} rows): tell the orchestrator`}.`);
      if (rows?.length !== 1) t.note = [t.note, 'A DM after the deleted_at put-back was not saved.'].filter(Boolean).join(' ');
    },
  },
  {
    ...base,
    id: 'S-HOOK-28',
    title: 'Bad entry in a batch is given up',
    lane: 'alone',
    blocked:
      'Needs your yes: database change (ALTER TABLE app.instagram_webhook_event_keys ADD CONSTRAINT ti_refuse_marker … — a schema change, not in the approved row-change list)',
    async run(t) {
      t.notPossible('Needs your yes: database change (a CHECK constraint on app.instagram_webhook_event_keys).');
    },
  },
  {
    ...base,
    id: 'S-HOOK-29',
    title: 'One account fails, the other is kept',
    lane: 'alone',
    needs: ['db_row_change', 'more_accounts:2'],
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 4 * MIN,
    async run(t) {
      const other = t.worlds.allWorlds().find((w) => w.acct.user_id !== t.accountUserId && w.ctx.account()?.webhooks_on && w.ctx.account()?.long_token);
      t.must('A second connected fake account (B)', other ? `@${other.acct.username}` : 'none', !!other);
      const B = String(other.acct.user_id);
      const db1 = await openOwnerSession(t, { label: 'row change' });
      const q = await db1.query(
        `SELECT ia.id, ia.last_event_received_at::text AS last_event_received_at FROM app.instagram_accounts ia JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id
         WHERE ia.instagram_user_id = $1 AND ca.connection_status = 'connected'`,
        [B],
      );
      t.must("B's app.instagram_accounts row (connected)", `${q.rows.length} row(s)`, q.rows.length === 1);
      const { id: rowId, last_event_received_at: old } = q.rows[0];
      t.log(`Saved B's last_event_received_at = ${old ?? 'NULL'} (row ${rowId}, exact text); it is put back at the end.`);
      let restored = false;
      let db2 = null;
      const restore = async () => {
        if (restored) return;
        if (db2) await db2.close(); // the lock first (ROLLBACK), or the put-back would wait for it
        await withOwnerDb(t, (c) => c.query('UPDATE app.instagram_accounts SET last_event_received_at = $2::timestamptz WHERE id = $1', [rowId, old]), { label: 'put back' });
        restored = true;
        t.log("B's last_event_received_at is put back.");
      };
      t.onEnd(restore);
      await db1.query('UPDATE app.instagram_accounts SET last_event_received_at = NULL WHERE id = $1', [rowId]);
      t.step("Second session: BEGIN; SELECT … FOR UPDATE on B's row (kept open)");
      db2 = await openOwnerSession(t, { label: 'row lock' });
      await db2.query('BEGIN');
      await db2.query('SELECT 1 FROM app.instagram_accounts WHERE id = $1 FOR UPDATE', [rowId]);
      const uA = t.newUser();
      const uB = userInWorld(other, `${t.def.id.toLowerCase().replace(/-/g, '')}_${Date.now().toString(36)}`.slice(0, 30));
      const midA = newMid(t, 'A');
      const midB = newMid(t, 'B');
      const body = deliveryOf([
        entryOf(t, { messaging: [dmItem(t, { from: uA, mid: midA, text: 'hi A' })] }),
        entryOf(t, { id: B, messaging: [dmItem(t, { from: uB, to: B, mid: midB, text: 'hi B' })] }),
      ]);
      const mark = logMark();
      t.step('One delivery with a DM for A and a DM for B');
      const r = await signedPost(t, body, { label: 'signed delivery: DM for A + DM for B (B row locked)' });
      t.expect('The answer is 503, not 200', `${r.status} ${String(r.text).slice(0, 160)}`, r.status === 503);
      t.expect('Retry-After: 1', r.headers?.['retry-after'] || 'none', r.headers?.['retry-after'] === '1');
      t.expect('It comes after about 3 seconds (the store time limit)', `${r.ms} ms`, r.ms >= 2000 && r.ms <= 15_000);
      const rowsA = await rowsOf(t, `message:${midA}`, { label: "A's row" });
      t.expect("A's row message:<mid A> is saved", `${rowsA?.length ?? 'query failed'} row(s)`, rowsA?.length === 1);
      const rowsB = await rowsOf(t, `message:${midB}`, { n: 0, account: B, label: "B's row (none expected yet)" });
      t.expect('B has no row', `${rowsB?.length ?? 'query failed'} row(s)`, rowsB?.length === 0);
      await expectLog(t, "API log: instagram.webhook.entry_store_failed for B's entry", mark, { msg: 'instagram.webhook.entry_store_failed', requestId: r.requestId }, { test: (o) => !o.instagramUserId || String(o.instagramUserId) === B });
      t.step('ROLLBACK the second session, send the same bytes again');
      await db2.query('ROLLBACK');
      await db2.close();
      const mark2 = logMark();
      const r2 = await signedPost(t, r.raw, { label: 'the same bytes again (lock gone)' });
      expectOk(t, r2, 'The same bytes again');
      const rowsB2 = await rowsOf(t, `message:${midB}`, { account: B, label: "B's row after the resend" });
      t.expect('B is saved now', `${rowsB2?.length ?? 'query failed'} row(s)`, rowsB2?.length === 1);
      const rowsA2 = await rowsOf(t, `message:${midA}`, { label: "A's rows after the resend" });
      t.expect('A is still one row (a repeat)', `${rowsA2?.length ?? 'query failed'} row(s)`, rowsA2?.length === 1);
      await expectLog(t, 'API log of the resend: storedEventCount 1, duplicateEventCount 1 (A counts as a repeat)', mark2, { msg: 'instagram.webhook.delivery_received', requestId: r2.requestId }, { test: (o) => o.storedEventCount === 1 && o.duplicateEventCount === 1 });
      await restore();
    },
  },
  {
    ...base,
    id: 'S-HOOK-30',
    title: 'Big delivery is saved in batches',
    lane: 'alone',
    needs: ['db_row_change', 'more_accounts:10'],
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 9 * MIN,
    async run(t) {
      const worlds = t.worlds.allWorlds().filter((w) => w.ctx.account()?.webhooks_on && w.ctx.account()?.long_token && w.acct.user_id !== t.accountUserId).slice(0, 9);
      t.log(`Accounts used: this lane + ${worlds.length} more (${worlds.length + 1} of the list's 10; the plan has ${worlds.length + 1} connected).`);
      const u = t.newUser();
      const keys = [];
      const many = (n, tag) =>
        Array.from({ length: n }, (_, i) => {
          const mid = newMid(t, `${tag}${i}`);
          keys.push(`message:${mid}`);
          return dmItem(t, { from: u, mid, text: 'hi' });
        });
      const entries = [entryOf(t, { messaging: many(600, 'big') })];
      for (const w of worlds) {
        const wu = userInWorld(w, `s30_${Date.now().toString(36)}_${w.acct.user_id.slice(-4)}`.slice(0, 30));
        const mid = newMid(t, `w${w.acct.user_id.slice(-4)}`);
        keys.push(`message:${mid}`);
        entries.push(entryOf(t, { id: String(w.acct.user_id), messaging: [dmItem(t, { from: wu, to: w.acct.user_id, mid, text: 'hi' })] }));
      }
      const want = 600 + worlds.length;
      let mark = logMark();
      t.step(`One delivery: ${entries.length} entries (this account 600 DMs, the others 1 each)`);
      const r = await signedPost(t, deliveryOf(entries), { label: `signed delivery: ${entries.length} entries, ${want} DMs`, timeoutMs: 60_000 });
      expectOk(t, r, 'The big delivery');
      const cnt = await pollSql(t, 'SELECT count(*)::int AS n FROM app.instagram_webhook_events WHERE event_key = ANY($1)', [keys], (x) => x[0]?.n >= want, { timeout: 15_000 });
      t.expect(`${want} new rows in app.instagram_webhook_events`, `${cnt?.[0]?.n ?? 'query failed'}`, cnt?.[0]?.n === want);
      let lines = await waitLog(t, mark, { msg: 'instagram.webhook.entry_stored', requestId: r.requestId }, { count: entries.length });
      const mine = lines.filter((o) => String(o.instagramUserId) === String(t.accountUserId));
      t.expect(`API log: one entry_stored line per account (${entries.length})`, `${lines.length} line(s)`, lines.length === entries.length && new Set(lines.map((o) => String(o.instagramUserId))).size === entries.length);
      t.expect('API log: this account has one line with eventCount 600 (one entry is never split)', logText(mine), mine.length === 1 && mine[0].eventCount === 600);
      t.expect('API log: each other account one line with eventCount 1', lines.filter((o) => String(o.instagramUserId) !== String(t.accountUserId)).map((o) => o.eventCount).join(',') || 'none', lines.filter((o) => String(o.instagramUserId) !== String(t.accountUserId)).every((o) => o.eventCount === 1));
      t.step('Batch check: 3 entries of 150 DMs for this account');
      mark = logMark();
      const r2 = await signedPost(t, deliveryOf([entryOf(t, { messaging: many(150, 'b1') }), entryOf(t, { messaging: many(150, 'b2') }), entryOf(t, { messaging: many(150, 'b3') })]), { label: 'signed delivery: 3 entries × 150 DMs', timeoutMs: 60_000 });
      expectOk(t, r2, '3 × 150');
      lines = await waitLog(t, mark, { msg: 'instagram.webhook.entry_stored', requestId: r2.requestId }, { count: 3 });
      t.expect('API log: 3 entry_stored lines (150 + 150 is over 250: a new batch each time)', logText(lines), lines.length === 3 && lines.every((o) => o.eventCount === 150 && o.entryCount === 1));
      t.step('Batch check: 2 entries of 100 DMs');
      mark = logMark();
      const r3 = await signedPost(t, deliveryOf([entryOf(t, { messaging: many(100, 'c1') }), entryOf(t, { messaging: many(100, 'c2') })]), { label: 'signed delivery: 2 entries × 100 DMs', timeoutMs: 60_000 });
      expectOk(t, r3, '2 × 100');
      lines = await waitLog(t, mark, { msg: 'instagram.webhook.entry_stored', requestId: r3.requestId }, { count: 1, timeout: 6000 });
      await t.sleep(1000);
      lines = readLog(mark, { msg: 'instagram.webhook.entry_stored', requestId: r3.requestId });
      t.expect('API log: one entry_stored line with entryCount 2 (200 items in one batch)', logText(lines), lines.length === 1 && lines[0].entryCount === 2 && lines[0].eventCount === 200);

      // Step 5 (DB change on magnozy_ti, as S-HOOK-29 but on all 10 accounts): each account's
      // last_event_received_at is set NULL so every store unit runs the stamp update, and a second owner session
      // holds FOR UPDATE row locks on the 10 rows. One delivery with one DM per account then makes each store unit
      // wait on its lock (3 s store time limit). A third session watches pg_stat_activity for the store
      // connections that wait on the lock session (pg_blocking_pids). Locks are held at most 20 s.
      t.step('Step 5: row locks on all 10 accounts (as S-HOOK-29), one delivery with a DM for each, watch pg_stat_activity');
      const ids10 = [String(t.accountUserId), ...worlds.map((w) => String(w.acct.user_id))];
      t.must('Setup: 10 connected accounts for step 5', `${ids10.length}`, ids10.length === 10);
      const dbA = await openOwnerSession(t, { label: 'row change' });
      const accs = (
        await dbA.query(
          `SELECT ia.id, ia.instagram_user_id, ia.last_event_received_at::text AS last FROM app.instagram_accounts ia
             JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id
            WHERE ia.instagram_user_id = ANY($1) AND ca.connection_status = 'connected'`,
          [ids10],
        )
      ).rows;
      t.must("Setup: the 10 accounts' app.instagram_accounts rows (connected)", `${accs.length} row(s)`, accs.length === 10);
      t.log(`Saved last_event_received_at of the 10 rows (exact text; put back at the end where still NULL): ${accs.map((a) => `${a.instagram_user_id}=${a.last ?? 'NULL'}`).join(', ')}`);
      const rowIds = accs.map((a) => a.id);
      let lockDb = null;
      let watchDb = null;
      let putDone = false;
      const putBack = async () => {
        if (putDone) return;
        putDone = true;
        if (lockDb) await lockDb.close(); // the locks first (ROLLBACK), or the put-back would wait for them
        if (watchDb) await watchDb.close();
        let n = 0;
        await withOwnerDb(
          t,
          async (c) => {
            for (const a of accs) n += (await c.query('UPDATE app.instagram_accounts SET last_event_received_at = $2::timestamptz WHERE id = $1 AND last_event_received_at IS NULL', [a.id, a.last])).rowCount;
          },
          { label: 'put back' },
        );
        t.log(`DB put back: last_event_received_at of ${n} of the 10 rows (the others had a new stamp already).`);
      };
      t.onEnd(putBack);
      const nulled = await dbA.query('UPDATE app.instagram_accounts SET last_event_received_at = NULL WHERE id = ANY($1)', [rowIds]);
      t.log(`DB change: app.instagram_accounts.last_event_received_at = NULL on ${nulled.rowCount} rows`);
      await dbA.close();
      lockDb = await openOwnerSession(t, { label: 'row locks' });
      await lockDb.query('BEGIN');
      await lockDb.query('SELECT 1 FROM app.instagram_accounts WHERE id = ANY($1) FOR UPDATE', [rowIds]);
      const lockPid = (await lockDb.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
      watchDb = await openOwnerSession(t, { label: 'watch' });
      const lockedAt = Date.now();
      t.log(`Row locks held by backend ${lockPid} on the 10 rows`);
      const u5 = t.newUser();
      const entries5 = [entryOf(t, { messaging: [dmItem(t, { from: u5, mid: newMid(t, 's5'), text: 'hi' })] })];
      for (const w of worlds) {
        const wu = userInWorld(w, `s30l_${Date.now().toString(36)}_${w.acct.user_id.slice(-4)}`.slice(0, 30));
        entries5.push(entryOf(t, { id: String(w.acct.user_id), messaging: [dmItem(t, { from: wu, to: w.acct.user_id, mid: newMid(t, `l${w.acct.user_id.slice(-4)}`), text: 'hi' })] }));
      }
      let posted = false;
      const pending = signedPost(t, deliveryOf(entries5), { label: `signed delivery: ${entries5.length} entries, one DM each (rows locked)`, timeoutMs: 60_000 }).finally(() => {
        posted = true;
      });
      pending.catch(() => {});
      const watchSql = `SELECT a.pid, a.wait_event_type, a.wait_event, left(regexp_replace(a.query, '\\s+', ' ', 'g'), 140) AS query FROM pg_stat_activity a WHERE $1 = ANY(pg_blocking_pids(a.pid))`;
      let maxStore = 0;
      let maxAll = 0;
      let peak = [];
      let polls = 0;
      while (!posted && Date.now() - lockedAt < 20_000) {
        const w = (await watchDb.query(watchSql, [lockPid])).rows;
        polls++;
        const store = w.filter((x) => /instagram_accounts/i.test(x.query || ''));
        maxAll = Math.max(maxAll, w.length);
        if (store.length > maxStore) {
          maxStore = store.length;
          peak = store;
        }
        await t.sleep(100);
      }
      const heldMs = Date.now() - lockedAt;
      await lockDb.query('ROLLBACK').catch(() => {});
      await lockDb.close();
      t.log(`Locks released after ${heldMs} ms (${polls} looks at pg_stat_activity)`);
      const r5 = await pending.catch((e) => ({ status: `error ${e.message}` }));
      t.log(`The locked delivery answered ${r5.status}${r5.ms != null ? ` after ${r5.ms} ms` : ''}${r5.headers?.['retry-after'] ? ` (Retry-After ${r5.headers['retry-after']})` : ''}`);
      t.log(`Most store connections waiting on the locks at once: ${maxStore} (all backends waiting on the locks: ${maxAll}). At the peak: ${peak.map((x) => `pid ${x.pid} ${x.wait_event_type}/${x.wait_event}: ${x.query}`).join(' | ') || 'none'}`);
      t.must('Setup: the slow save ran (at least one webhook store connection waited on the row locks)', `${maxStore}`, maxStore >= 1);
      t.expect('pg_stat_activity shows at most 8 webhook store connections (10 accounts locked)', `${maxStore} at once`, maxStore >= 1 && maxStore <= 8);
      await putBack();
    },
  },
  {
    ...base,
    id: 'S-HOOK-31',
    title: 'Intake job queued after saving',
    lane: 'any',
    restartMode: 'api-alone',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 3 * MIN,
    async run(t) {
      const u = t.newUser();
      const post = t.guidePost();
      const live = await startLive(t);
      const dm = dmItem(t, { from: u, text: 'hello intake' });
      const body = deliveryOf([
        entryOf(t, {
          changes: [
            changeItem('comments', { id: digitsId('8'), text: 'hello intake', from: { id: u.id, username: u.username }, media: { id: post.id, media_product_type: post.product_type || 'FEED' } }),
            changeItem('live_comments', { id: digitsId('7'), text: 'hello live', from: { id: u.id, username: u.username }, media: { id: live.id, media_product_type: 'LIVE' } }),
          ],
          messaging: [dm],
        }),
      ]);
      t.step('One entry: a comment, a Live comment and a DM (API alone: jobs wait)');
      const r = await signedPost(t, body, { label: 'signed entry: comment + Live comment + DM' });
      expectOk(t, r, 'Three kinds');
      const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
      const jobs = {};
      for (const g of ['comments', 'live', 'messages']) {
        jobs[g] = await intakeJob(t, g);
        t.expect(`Queue instagram-webhook: one intake-${g} job with deduplication id intake-${g}-<account public id>`, jobs[g].error ? `Redis read failed: ${jobs[g].error}` : `${jobs[g].key.split(':de:')[1]} → job ${jobs[g].jobId ?? 'none'} (${jobs[g].name ?? 'no name'})`, !!jobs[g].jobId && jobs[g].name === `intake-${g}` && jobs[g].key.endsWith(`:de:intake-${g}-${cha}`));
      }
      t.step('Another DM while intake-messages still waits');
      const d2 = await signedDm(t, { user: u, text: 'second while waiting', label: 'signed DM while intake-messages waits' });
      expectOk(t, d2.r, 'The second DM');
      const j2 = await intakeJob(t, 'messages');
      t.expect('No second intake-messages job (the same job id)', `${jobs.messages.jobId} → ${j2.jobId}`, !!j2.jobId && j2.jobId === jobs.messages.jobId);
      const rows = await rowsOf(t, d2.key);
      t.expect('The new row is received', rows?.[0]?.status || 'no row', rows?.[0]?.status === 'received');
      notPossibleIfPassed(t, 'Steps 1–3 checked. Not covered: steps 4–5 (Redis down for the test copy, then the stuck-event pick-up) need your yes for the TB-61 relay script.');
    },
  },
  {
    ...base,
    id: 'S-HOOK-32',
    title: 'Same delivery twice saves once',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 3 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'each webhook sent twice (delivery repeat 2)');
      await t.delivery({ repeat: 2 });
      const u = t.newUser();
      const since = t.lastCallId();
      const mark = logMark();
      t.step('The fake sends the DM "price" twice (same bytes)');
      const a = await t.act('dm', { user: u, text: 'price' });
      await t.delivery({ reset: true });
      const posts = t.calls({ code: 'A2', user: u, after: since }).filter((c) => /copy \d of 2/.test(c.summary || '') && !/echo/i.test(c.summary || ''));
      const answers = posts.map((c) => `${c.status} ${String(c.response || '').split('\n\n')[1]?.slice(0, 60) || ''}`);
      t.expect('Both POSTs answer 200 OK', answers.join(' · ') || 'no calls', posts.length === 2 && posts.every((c) => c.status === 200 && String(c.response || '').trim().endsWith('\n\nOK')));
      const key = `message:${a.message_id}`;
      const rows = await rowsOf(t, key, { label: 'Event rows of the DM' });
      t.expect('One row in app.instagram_webhook_events for message:<mid>', `${rows?.length ?? 'query failed'}`, rows?.length === 1);
      const kr = await keyRows(t, [key]);
      t.expect('One row in app.instagram_webhook_event_keys', `${kr?.length ?? 'query failed'}`, kr?.length === 1);
      const rid = rows?.[0]?.request_id;
      const second = await waitLog(t, mark, { msg: 'instagram.webhook.entry_stored', where: (o) => String(o.instagramUserId) === String(t.accountUserId) && o.requestId !== rid && o.eventCount === 1 && o.storedEventCount === 0 });
      const rid2 = second[0]?.requestId;
      t.expect('API log: the second POST stored nothing (entry_stored storedEventCount 0)', logText(second), !!rid2);
      if (rid2) await expectLog(t, 'API log of the second POST: delivery_received storedEventCount 0, duplicateEventCount 1', mark, { msg: 'instagram.webhook.delivery_received', requestId: rid2 }, { test: (o) => o.storedEventCount === 0 && o.duplicateEventCount === 1 });
      t.step('Only one automation reply DM');
      await t.waitFor(({ calls }) => dmsOf(calls.filter((c) => c.user_id === String(u.id))).some((c) => c.status === 200), { timeout: 90_000 });
      await t.sleep(10_000);
      const dms = dmsOf(t.calls({ user: u, after: since }));
      t.expect('Only one reply DM (B11) in the fake call log', statuses(dms) || 'none', dms.filter((c) => c.status === 200).length === 1);
    },
  },
  {
    ...base,
    id: 'S-HOOK-33',
    title: 'Same item twice in one delivery',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const m1 = newMid(t, 'dup-1');
      const item = dmItem(t, { from: u, mid: m1 });
      t.step('One entry with the same DM twice');
      const r1 = await signedPost(t, deliveryOf([entryOf(t, { messaging: [item, item] })]), { label: 'signed entry with the same DM twice' });
      expectOk(t, r1, 'Same item twice');
      await t.sleep(800);
      const rows1 = await rowsOf(t, `message:${m1}`, { label: 'Rows of dup-1' });
      t.expect('One row for message:dup-1', `${rows1?.length ?? 'query failed'}`, rows1?.length === 1);
      const m2 = newMid(t, 'dup-2');
      const item2 = dmItem(t, { from: u, mid: m2 });
      t.step('Two entries of the same account, each with mid dup-2');
      const r2 = await signedPost(t, deliveryOf([entryOf(t, { messaging: [item2] }), entryOf(t, { messaging: [item2] })]), { label: 'signed delivery: two entries with the same DM' });
      expectOk(t, r2, 'Same item in two entries');
      await t.sleep(800);
      const rows2 = await rowsOf(t, `message:${m2}`, { label: 'Rows of dup-2' });
      t.expect('One row for message:dup-2', `${rows2?.length ?? 'query failed'}`, rows2?.length === 1);
    },
  },
  {
    ...base,
    id: 'S-HOOK-34',
    title: 'Same key a day later',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const now = Date.now();
      const M = newMid(t, 'M');
      const keyM = `message:${M}`;
      t.step('DM M with timestamp now − 24 h');
      const r1 = await signedPost(t, deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid: M, timestamp: now - DAY })] })]), { label: 'signed DM M, 24 hours old' });
      expectOk(t, r1, 'M (24 h old)');
      const rows1 = await rowsOf(t, keyM, { label: 'Rows of M' });
      t.expect('One row for message:<M>', `${rows1?.length ?? 'query failed'}`, rows1?.length === 1);
      const k1 = await keyRows(t, [keyM], { label: 'Key rows of M' });
      t.expect(`One key row, event_day = yesterday (${utcDay(now - DAY)})`, (k1 || []).map((k) => k.event_day).join(', ') || 'none', k1?.length === 1 && k1[0].event_day === utcDay(now - DAY));
      t.step('M again with timestamp now');
      const r2 = await signedPost(t, deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid: M, timestamp: Date.now() })] })]), { label: 'signed DM M again, time now' });
      expectOk(t, r2, 'M again (now)');
      await t.sleep(1000);
      const rows2 = await rowsOf(t, keyM, { label: 'Rows of M after the resend' });
      const k2 = await keyRows(t, [keyM], { label: 'Key rows of M after the resend' });
      t.expect('Still one row for message:<M>', `${rows2?.length ?? 'query failed'}`, rows2?.length === 1);
      t.expect("Still one key row (yesterday's event_day)", (k2 || []).map((k) => k.event_day).join(', ') || 'none', k2?.length === 1 && k2[0].event_day === utcDay(now - DAY));
      t.step('Control: N at now − 3 days, then at now');
      const N = newMid(t, 'N');
      const r3 = await signedPost(t, deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid: N, timestamp: now - 3 * DAY })] })]), { label: 'signed DM N, 3 days old' });
      expectOk(t, r3, 'N (3 days old)');
      const r4 = await signedPost(t, deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid: N, timestamp: Date.now() })] })]), { label: 'signed DM N again, time now' });
      expectOk(t, r4, 'N again (now)');
      const rowsN = await rowsOf(t, `message:${N}`, { n: 2, label: 'Rows of N' });
      t.expect('Two rows for message:<N> (3 days apart is outside ±2)', `${rowsN?.length ?? 'query failed'}`, rowsN?.length === 2);
    },
  },
  {
    ...base,
    id: 'S-HOOK-35',
    title: 'Very long id gets a hashed key',
    lane: 'any',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const start = newMid(t, 'long');
      const mid = `${start}${'x'.repeat(600 - start.length)}`;
      const key = `message:sha256:${sha256(mid)}`;
      t.step('DM whose mid has 600 characters');
      const d = await signedDm(t, { mid, label: 'signed DM with a 600-character mid' });
      expectOk(t, d.r, 'Long mid');
      const rows = await rowsOf(t, key, { label: 'Row with the hashed key' });
      t.expect('The row has event_key message:sha256:<SHA-256 of the mid>', rows?.[0]?.event_key || 'no row with that key', rows?.length === 1);
      t.expect('length(event_key) = 79', `${rows?.[0]?.event_key?.length ?? 'none'}`, rows?.[0]?.event_key?.length === 79);
      t.step('The same bytes again');
      const r2 = await signedPost(t, d.r.raw, { label: 'the same bytes again (long mid)' });
      expectOk(t, r2, 'Same bytes again');
      await t.sleep(1000);
      const rows2 = await rowsOf(t, key, { label: 'Rows with the hashed key after the resend' });
      t.expect('No second row (duplicates still caught)', `${rows2?.length ?? 'query failed'}`, rows2?.length === 1);
    },
  },
  {
    ...base,
    id: 'S-HOOK-36',
    title: 'NUL and broken characters in text',
    lane: 'any',
    restartMode: 'api-alone',
    dependsOn: ['S-HOOK-09'],
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const textOf = (key) =>
        t.sql(`Saved text of ${key}`, `SELECT e.event_key, e.status, e.payload->'message'->>'text' AS text, encode(convert_to(e.payload->'message'->>'text', 'UTF8'), 'hex') AS hex FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.event_key = $2`, [String(t.accountUserId), key]);
      t.step('DM with "a\\u0000b" (JSON escape in the raw body)');
      const m1 = newMid(t, 'nul');
      const raw1 = JSON.stringify(deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid: m1, text: 'a\u0000b' })] })]));
      t.log(`raw body holds ${raw1.includes('a\\u0000b') ? 'a\\u0000b' : 'no escape (!)'}`);
      const r1 = await signedPost(t, raw1, { label: 'signed DM with a NUL in the text' });
      expectOk(t, r1, 'NUL text');
      await rowsOf(t, `message:${m1}`);
      const s1 = await textOf(`message:${m1}`);
      t.expect('The saved text is "ab" (NUL removed)', s1?.[0] ? `${JSON.stringify(s1[0].text)} (hex ${s1[0].hex}, ${s1[0].status})` : 'no row', s1?.[0]?.hex === '6162');
      t.step('DM with "x\\ud800y" (a lone surrogate)');
      const m2 = newMid(t, 'sur');
      const raw2 = JSON.stringify(deliveryOf([entryOf(t, { messaging: [dmItem(t, { from: u, mid: m2, text: 'x\ud800y' })] })]));
      t.log(`raw body holds ${raw2.includes('x\\ud800y') ? 'x\\ud800y' : 'no escape (!)'}`);
      const r2 = await signedPost(t, raw2, { label: 'signed DM with a lone surrogate in the text' });
      expectOk(t, r2, 'Lone surrogate text');
      await rowsOf(t, `message:${m2}`);
      const s2 = await textOf(`message:${m2}`);
      t.expect('The saved text is x, U+FFFD, y', s2?.[0] ? `${JSON.stringify(s2[0].text)} (hex ${s2[0].hex}, ${s2[0].status})` : 'no row', s2?.[0]?.hex === '78efbfbd79');
    },
  },
  {
    ...base,
    id: 'S-HOOK-37',
    title: 'Event-received stamp',
    lane: 'any',
    needs: ['db_row_change'],
    dependsOn: ['S-HOOK-09'],
    // Setup ~3 min (up to 10 more if a usage wait must pass), steps 1–3 ~6 min, step 4 waits for the next 30-minute
    // missed-comment sweep (≤ 30 min) + the look.
    timeoutMs: 55 * MIN,
    async run(t) {
      const stampSql = `SELECT ia.last_event_received_at, ia.webhooks_silent_since FROM app.instagram_accounts ia JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected'`;
      const params = [String(t.accountUserId)];
      const iso = (v) => (v == null ? 'NULL' : new Date(v).toISOString());

      // ---- Setup for step 4 first, so its webhooks are over before the stamp is set ----
      // The missed-comment look pauses at a high stored usage (round 80 %, full pass 60 %): a reading an earlier case
      // left on this account is cleared first (fixed 1 % on one Graph answer, then usage off).
      const usageSql = `SELECT max(u.usage_percent)::int AS usage_percent, max(u.wait_until) AS wait_until, count(*)::int AS rows FROM app.channel_connection_usages u
        JOIN app.channel_accounts ca ON ca.channel_connection_id = u.channel_connection_id WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked'`;
      const usage = async () => (await pollSql(t, usageSql, params, null))?.[0] || null;
      const usageOk = (r) => !r || !r.rows || (Number(r.usage_percent) < 60 && (!r.wait_until || ms(r.wait_until) <= Date.now()));
      let u0 = await usage();
      if (!usageOk(u0)) {
        t.step(`Setup: this account's stored Meta usage is ${u0.usage_percent} % (left by an earlier case): clear it first`);
        const waitEnd = ms(u0.wait_until) || 0;
        while (Date.now() < waitEnd + 1000 && Date.now() < t.startedAt + 10 * MIN) await t.sleep(2000);
        try {
          await t.fakeApi('POST', '/test/usage', { mode: 'fixed', percent: 1, regain_min: 0 });
          await t.act('dm', { user: t.newUser({ tag: 'usage' }), text: 'price' });
          const end = Date.now() + 2 * MIN;
          while (Date.now() < end && !usageOk(await usage())) await t.sleep(1500);
        } finally {
          await t.fakeApi('POST', '/test/usage', { mode: 'off', regain_min: 0 }).catch(() => {});
        }
        u0 = await usage();
      }
      t.must("Setup: meepzo-be's stored usage reading of this account is low (the missed-comment look reads)", u0?.rows ? `${u0.usage_percent} %, wait_until ${iso(u0.wait_until)}` : 'no reading', usageOk(u0));
      t.step('Setup for step 4: post P watched by the missed-comment check (a live comment automation and one comment that reaches it)');
      const P = t.post({ keyword: '' });
      const pAuto = await makeAutomation(t, { trigger: 'comment', post: P, message: `Here ${uniq(t)}` });
      const c0 = await t.act('comment', { user: t.newUser({ tag: 'watch' }), post_id: P.id, text: pAuto.keywords[0] });
      expectActOk(t, c0, 'The watch comment on P');
      const watched = await waitWatched(t, P.id, 90_000);
      t.must('Setup: P is watched (app.instagram_media.comments_next_check_at set)', watched ? `next check ${iso(watched.comments_next_check_at)}` : 'no media row', !!watched?.comments_next_check_at);
      t.step("Let the account's webhooks settle (no new event row for 20 s: P's comment, the reply and its echoes)");
      {
        let n0 = -1;
        let quiet = Date.now();
        const end = Date.now() + 3 * MIN;
        while (Date.now() < end) {
          const n = await countEvents(t, { since: t.startedAt - MIN });
          if (n !== n0) {
            n0 = n;
            quiet = Date.now();
          } else if (Date.now() - quiet >= 20_000) break;
          await t.sleep(2000);
        }
      }

      // ---- DB change on magnozy_ti (owner login): the stamp 10 min ago, the silence mark set ----
      const db = await openOwnerSession(t, { label: 'stamp setup' });
      const q = await db.query(
        `SELECT ia.id, ia.last_event_received_at::text AS last, ia.webhooks_silent_since::text AS silent FROM app.instagram_accounts ia
           JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected'`,
        params,
      );
      t.must("Setup: the account's app.instagram_accounts row (connected)", `${q.rows.length} row(s)`, q.rows.length === 1);
      const { id: rowId, last: oldLast, silent: oldSilent } = q.rows[0];
      const set = await db.query(
        `UPDATE app.instagram_accounts SET last_event_received_at = now() - interval '10 minutes', webhooks_silent_since = now() - interval '1 hour'
          WHERE id = $1 RETURNING last_event_received_at::text AS last, webhooks_silent_since::text AS silent`,
        [rowId],
      );
      const ours = set.rows[0];
      t.log(`DB change: last_event_received_at ${oldLast ?? 'NULL'} → ${ours.last} (10 min ago); webhooks_silent_since ${oldSilent ?? 'NULL'} → ${ours.silent} (1 h ago)`);
      await db.close();
      // Put back: only a value that is still ours goes back (a stamp meepzo-be wrote since is its real state).
      t.onEnd(() =>
        withOwnerDb(
          t,
          async (c) => {
            const a = await c.query('UPDATE app.instagram_accounts SET last_event_received_at = $2::timestamptz WHERE id = $1 AND last_event_received_at = $3::timestamptz', [rowId, oldLast, ours.last]);
            const b = await c.query('UPDATE app.instagram_accounts SET webhooks_silent_since = $2::timestamptz WHERE id = $1 AND webhooks_silent_since = $3::timestamptz', [rowId, oldSilent, ours.silent]);
            t.log(`DB put back: last_event_received_at ${a.rowCount ? `→ ${oldLast ?? 'NULL'}` : 'kept (meepzo-be stamped it since)'}; webhooks_silent_since ${b.rowCount ? `→ ${oldSilent ?? 'NULL'}` : 'kept (meepzo-be changed it since)'}`);
          },
          { label: 'put back' },
        ),
      );
      await accountRow(t, { label: 'The account before (after the DB change)' });

      t.step('A new DM');
      const t1 = Date.now();
      const d1 = await signedDm(t, { label: 'new signed DM (stamp expected)' });
      expectOk(t, d1.r, 'DM 1');
      const s1 = await pollSql(t, stampSql, params, (x) => ms(x[0]?.last_event_received_at) >= t1 - 2000, { timeout: 10_000 });
      await accountRow(t, { label: 'The account after DM 1' });
      const stamp1 = ms(s1?.[0]?.last_event_received_at);
      t.expect('last_event_received_at is now about now', stamp1 ? new Date(stamp1).toISOString() : 'NULL', stamp1 != null && stamp1 >= t1 - 2000 && stamp1 <= Date.now() + 2000);
      t.expect('webhooks_silent_since is NULL', s1?.[0]?.webhooks_silent_since ?? 'NULL', s1?.[0]?.webhooks_silent_since == null);
      t.step('Within 5 minutes, another new DM');
      await t.sleep(5000);
      const d2 = await signedDm(t, { label: 'second new signed DM within 5 minutes' });
      expectOk(t, d2.r, 'DM 2');
      await rowsOf(t, d2.key);
      await t.sleep(1500);
      const s2 = (await pollSql(t, stampSql, params, null))?.[0];
      t.expect('last_event_received_at does not move (5-minute throttle)', `${new Date(stamp1).toISOString()} → ${s2?.last_event_received_at ? new Date(s2.last_event_received_at).toISOString() : 'NULL'}`, ms(s2?.last_event_received_at) === stamp1);
      t.step('Wait over 5 minutes, then the same bytes again');
      await t.sleep(Math.max(0, stamp1 + 5 * MIN + 15_000 - Date.now()));
      const r3 = await signedPost(t, d2.r.raw, { label: 'the same bytes as DM 2 again, over 5 minutes later' });
      expectOk(t, r3, 'Same bytes again');
      await t.sleep(2000);
      const rows3 = await rowsOf(t, d2.key, { label: 'Rows of DM 2 after the resend' });
      t.expect('No new row for the repeat', `${rows3?.length ?? 'query failed'}`, rows3?.length === 1);
      const s3 = (await pollSql(t, stampSql, params, null))?.[0];
      await accountRow(t, { label: 'The account after the repeat' });
      t.expect('last_event_received_at does not move for the repeat', `${new Date(stamp1).toISOString()} → ${s3?.last_event_received_at ? new Date(s3.last_event_received_at).toISOString() : 'NULL'}`, ms(s3?.last_event_received_at) === stamp1);

      // ---- Step 4: a comment the fake never delivered, found by the missed-comment check ----
      t.step("Step 4: a comment on P whose webhook meepzo-be refuses (wrong signature); it stays in the fake's list");
      const u4 = t.newUser({ tag: 'missed' });
      const rc = await refusedComment(t, u4, P, `nice ${uniq(t, 'm')}`);
      t.must('Setup: meepzo-be refused that webhook (nothing saved by a webhook)', `${rc.status}`, rc.status >= 400);
      // DB change on magnozy_ti: P due now, so the next 30-minute sweep reads it (not the one after).
      const mdb = await openOwnerSession(t, { label: 'P due now' });
      const m0 = (
        await mdb.query(
          `SELECT m.id, m.comments_next_check_at::text AS next FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
            WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected' AND m.instagram_media_id = $2`,
          [String(t.accountUserId), String(P.id)],
        )
      ).rows[0];
      t.must("Setup: P's app.instagram_media row", m0 ? `row ${m0.id}, next check ${m0.next ?? 'NULL'}` : 'no row', !!m0?.next);
      const m1 = (await mdb.query("UPDATE app.instagram_media SET comments_next_check_at = now() - interval '1 minute' WHERE id = $1 RETURNING comments_next_check_at::text AS next", [m0.id])).rows[0];
      t.log(`DB change: P comments_next_check_at ${m0.next} → ${m1.next} (due now)`);
      await mdb.close();
      t.onEnd(() =>
        withOwnerDb(t, (c) => c.query('UPDATE app.instagram_media SET comments_next_check_at = $2::timestamptz WHERE id = $1 AND comments_next_check_at = $3::timestamptz', [m0.id, m0.next, m1.next]), { label: 'put back P' }).then((r) =>
          t.log(`DB put back: P comments_next_check_at ${r.rowCount ? `→ ${m0.next}` : 'kept (the look set its own next check)'}`),
        ),
      );
      const after = t.lastCallId();
      const sweep = nextSweepAt(Date.now() + 5000);
      const reads = await waitLook(t, [String(P.id)], { after, until: sweep + 6 * MIN, label: 'the missed-comment check of P' });
      const pReads = reads[String(P.id)] || [];
      t.must("Setup: the missed-comment check read P (the fake's call log: GET /{P}/comments)", pReads.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none', pReads.length > 0);
      const rows4 = await eventsOfKeys(t, [`comment:${rc.id}`], { until: (x) => x.length > 0, timeout: 60_000, label: 'Row of the missed comment' });
      const s4 = (await pollSql(t, stampSql, params, null))?.[0];
      await accountRow(t, { label: 'The account after the missed-comment row' });
      t.expect(`Its row comment:${rc.id} is saved`, rows4.map((e) => `${e.status} · request_id ${e.request_id}`).join(', ') || 'none', rows4.length === 1);
      // Any webhook row of the account after the throttle window would also move the stamp: listed for the reader.
      const hooks = await t.sql(
        'Webhook rows of the account since the 5-minute window ended (none expected; they would move the stamp too)',
        `SELECT e.event_key, e.event_kind, e.request_id, e.created_at FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.created_at > $2::timestamptz AND e.request_id NOT LIKE 'missed-comments-%' ORDER BY e.id`,
        [String(t.accountUserId), new Date(stamp1 + 5 * MIN).toISOString()],
      );
      t.expect(
        'last_event_received_at does not move for the missed-comment row',
        `${iso(stamp1)} → ${iso(s4?.last_event_received_at)} · webhook rows since the window: ${(hooks || []).length}`,
        ms(s4?.last_event_received_at) === stamp1,
      );
      t.log(`webhooks_silent_since after the look: ${iso(s4?.webhooks_silent_since)}`);
    },
  },
];
