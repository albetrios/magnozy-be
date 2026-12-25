// TB-26 big outside a case batch: starts the 8-hour long bulk run ("steady load for many hours") on ONE fake
// account through the fake's normal bulk route (POST /test/bulk/start?account=…, the same as the Bulk page
// with More options → Long runs). The settings are TB-26's big size (lib/cases/bulk-d.js, lib/bulk-time.js
// mergeBig): 0.5 users a second for 8 hours, 30 % comments and 70 % DMs, a health sample every 60 s.
// When it ends, the report is reports/bulk-<start time>-<account>.json; a batch with big: true then checks
// it in TB-26 (it must have started after 20:00 India time tonight) and runs only the smoke version.
//
//   node mockgram/tools/soak-tb26.mjs --account fourth.shop          start it
//   node mockgram/tools/soak-tb26.mjs --account fourth.shop --dry    only print what it would do
// Before the start it turns on Meta-style webhook retry for that account (POST /test/delivery {retry:{on,speed:1}}).
//   (--force: start even when the comment rate is over the account's opening hour limit)
//
// Start it BEFORE a case batch, or on an account the batch does not use: a batch takes only accounts with no
// bulk run (case-runner.js lanesNow), and a lane stops a bulk run it finds on its own account before a case.
// The tool refuses when a batch is running with this account as a lane, or a bulk run is going on it.
// Refuses the real meepzo-be (port 3000). Nothing is started or stopped but this one bulk run.
import { join } from 'node:path';
import { REPORTS_DIR } from '../lib/bulk.js';
import { commentShare, perSecondOf, postBulkStart, readOpeningLimit, sizeFor, usersOf, withStepFloor } from '../lib/bulk-time.js';
import { loadEnv } from '../lib/env.js';

const env = loadEnv();
const say = (s) => console.log(s);
const arg = (name) => {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : null;
};
const dry = process.argv.includes('--dry');
const force = process.argv.includes('--force');

async function fake(path) {
  const r = await fetch(`${env.FAKE_URL}${path}`, { signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`fake ${path}: HTTP ${r.status} ${j.error || ''}`.trim());
  return j;
}

/** The report file name lib/bulk.js writes (local time of the start, the account). */
function reportName(startedAt, account) {
  const d = new Date(startedAt);
  const p = (n, l = 2) => String(n).padStart(l, '0');
  return `bulk-${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}_${p(d.getHours())}-${p(d.getMinutes())}-${p(d.getSeconds())}-${String(account).replace(/[^a-z0-9]+/gi, '-')}.json`;
}

async function main() {
  if (/:3000\b/.test(env.MEEPZO_API_URL)) throw new Error(`MEEPZO_API_URL is ${env.MEEPZO_API_URL}: that is the REAL meepzo-be. This tool only works on the test copy (port 3100).`);
  const account = String(arg('account') || '').replace(/^@/, '');
  if (!account) throw new Error('Say which fake account: --account <username> (one the case batch does not use).');

  const { default: cases } = await import('../lib/cases/bulk-d.js');
  const def = cases.find((c) => c.id === 'TB-26');
  if (!def) throw new Error('TB-26 is not in lib/cases/bulk-d.js.');
  const { size, big } = sizeFor(def, true);
  if (!big || !(size.long?.durationHours > 0)) throw new Error('TB-26 has no long big size.');

  const { accounts = [] } = await fake('/test/accounts');
  const acct = accounts.find((a) => a.username === account);
  if (!acct) throw new Error(`No fake account @${account}. Fake accounts: ${accounts.map((a) => a.username).join(', ')}`);
  if (!acct.connected) throw new Error(`@${account} is not connected in the fake.`);

  const batch = await fake('/test/cases/state').catch(() => null);
  if (batch?.running && (batch.lanes || []).some((l) => l.account === account)) throw new Error(`A case batch is running and uses @${account} as a lane (it would stop this run). Pick another account or wait.`);
  const st = await fake(`/test/bulk/status?account=${encodeURIComponent(account)}&limit=0`);
  if (st.run && ['running', 'stopping', 'finishing'].includes(st.run.state)) throw new Error(`A bulk run is already going on @${account} (${st.run.state}).`);

  const ol = await readOpeningLimit(env, null, acct.user_id);
  const perHour = Math.round(perSecondOf(size) * commentShare(size) * 3600);
  say(`@${account}: TB-26 big, ${size.long.durationHours} h at ${perSecondOf(size)}/s (about ${usersOf(size)} users), comments ${Math.round(commentShare(size) * 100)} % = ${perHour} opening DMs an hour.`);
  say(`meepzo-be's opening hour limit of @${account}: ${ol.limit} (${ol.source}).`);
  if (perHour > ol.limit && !force) throw new Error(`${perHour} opening DMs an hour is more than the limit ${ol.limit}: the queue would grow for 8 hours and users would fail. Raise the limit (node mockgram/tools/ensure-limits.mjs) or add --force.`);
  // F19: the soak runs beside a case batch (up to --lanes N big bulk lanes, default 9) that shares meepzo-be's ONE
  // webhook intake. Measured here: the intake reads ~350 events a minute and its backlog reached ~11,000 under
  // 9 big lanes (≈ 31 min). A soak user's step must outlast that backlog: step limit ≥ 900 s, so the hard cap
  // (3×, lib/bulk.js STEP_EXTEND, only while meepzo-be still makes progress) is 45 min. The check "every user
  // done, none stuck" is unchanged; only how long a user may wait in the shared queue.
  const lanes = Number(arg('lanes') ?? 9);
  const f0 = withStepFloor(size, ol.limit, ol.source, { lanes });
  const SOAK_STEP_MIN_SEC = lanes >= 8 ? 900 : 300;
  const f = (f0.options.timeout ?? 0) >= SOAK_STEP_MIN_SEC ? f0 : { options: { ...f0.options, timeout: SOAK_STEP_MIN_SEC }, note: `${f0.note ? `${f0.note} ` : ''}Soak step time limit ${SOAK_STEP_MIN_SEC} s: it shares meepzo-be's one webhook intake with ${lanes} case lanes (backlog up to ~31 min seen).` };
  if (f.note) say(f.note);
  say(`Settings: ${JSON.stringify(f.options)}`);
  if (dry) {
    say('\n--dry: nothing started (retry not turned on).');
    return;
  }
  // Meta resends a webhook meepzo-be did not answer 200 (e.g. a 503): the soak account does the same.
  const dl = await fetch(`${env.FAKE_URL}/test/delivery?account=${encodeURIComponent(account)}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ retry: { on: true, speed: 1 } }), signal: AbortSignal.timeout(20_000) });
  const dj = await dl.json().catch(() => ({}));
  if (!dl.ok) throw new Error(`The fake did not turn on retry: ${dj.error || `HTTP ${dl.status}`}`);
  say(`Meta-style retry on @${account}: ${JSON.stringify(dj.delivery?.retry ?? dj.retry ?? dj)}`);
  const res = await postBulkStart(env.FAKE_URL, account, f.options, { waitMs: 2 * 60_000 });
  if (!res.ok) throw new Error(`The fake did not start the run: ${res.json?.error || `HTTP ${res.status}`}`);
  const run = res.json?.run || {};
  for (const s of run.steps || []) say(`  ${s}`);
  const startedAt = run.startedAt || Date.now();
  say(`\nStarted at ${new Date(startedAt).toISOString()} on @${account}. It ends about ${new Date(startedAt + size.long.durationHours * 3_600_000).toISOString()} (+ the last users).`);
  say(`Report (when it ends): ${join(REPORTS_DIR, reportName(startedAt, account))}`);
  say(`Status: GET ${env.FAKE_URL}/test/bulk/status?account=${encodeURIComponent(account)}&limit=0 · the Bulk page shows it too.`);
  say('Then run the batch with big: true: TB-26 checks this report and runs its smoke version.');
}

main().catch((e) => {
  console.error(`soak-tb26: ${e.message}`);
  process.exit(1);
});
