// run-timer-now: runs meepzo-be's own hourly wait-expiry job NOW in the TEST COPY, so time-jump tests do not
// wait up to an hour for hh:00 UTC (hh:30 IST). 14 Dec 2026, flow test run (user's yes, test copy only).
//
// What it does (same idea as lib/move-time-jobs.js):
//   - Opens ONLY queue 'automation-run-wait-expiry' under BullMQ prefix 'magnozy:mockgram:bull' (anything else refused).
//   - Finds the ONE delayed job 'repeat:automation-run-wait-expiry-hourly:<ms>' (the scheduler's next run, job name
//     'cancel-long-waiting-automation-runs') and calls BullMQ's Job.promote() on it: meepzo-be's own unchanged worker
//     runs it now. Nothing else is touched: no other job, no scheduler setting, no database row, no meepzo-be file.
//   - Checks the normal schedule stays: after the run, BullMQ (job-scheduler.js:101-108, v6.7.13) adds the next run
//     at the next hh:00 after the promoted slot. The tool prints it and exits 2 (STOP) if no next run appears.
//   - Never the 30-minute missed-comment sweep (its tests count the gaps between sweeps; refused by design).
//
// Safety for the tests: it runs the job only when at least one time-jump test is in its "wait for the hourly job"
// step in two reads 30 s apart. A time-jump test still in setup is listed; it gets the next run of this tool.
// Every run is written to test-run-2026-12-14/timer-log.jsonl (when, which job slot, which tests were waiting).
//
//   node tools/run-timer-now.mjs              one run (after the 30-s double read)
//   node tools/run-timer-now.mjs --dry-run    only shows what it would do
//   node tools/run-timer-now.mjs --watch [--max-min 150] [--gap-min 3]
//                                             repeats: whenever a time-jump test waits for the hourly job, runs it;
//                                             ends when no time-jump test is running or queued (or after max-min)
import { appendFileSync, readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadEnv } from '../lib/env.js';
import { bullPrefix, bullRedis, loadBullmq } from '../lib/move-time-jobs.js';

const QUEUE = 'automation-run-wait-expiry'; // automation-run-wait-expiry.constants.ts:5
const SCHEDULER = 'automation-run-wait-expiry-hourly'; // scheduler.ts:344
const JOB_NAME = 'cancel-long-waiting-automation-runs'; // scheduler.ts:345
const WANT_PREFIX = 'magnozy:mockgram:bull';
const HOURLY_STEP = /hourly (wait-expiry|automation-run-wait-expiry|7-day check)/i;
const PATH_GROUPS = new Set(['PCMT', 'PSTORY', 'PDM', 'PTAG']); // _paths.js / _paths-dm.js: every move_time path waits for the hourly job
const SCORE_FACTOR = 0x1000;
const HERE = fileURLToPath(new URL('.', import.meta.url));
const TI = join(HERE, '..');
const LOG = join(TI, '..', 'test-run-2026-12-14', 'timer-log.jsonl');

const env = loadEnv();
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const watch = args.includes('--watch');
const num = (flag, dflt) => {
  const i = args.indexOf(flag);
  return i >= 0 && Number.isFinite(Number(args[i + 1])) ? Number(args[i + 1]) : dflt;
};
const maxMin = num('--max-min', 150);
const gapMin = num('--gap-min', 3);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const stamp = (ms) => {
  const d = new Date(ms);
  const ist = new Date(ms + 330 * 60_000).toISOString().slice(11, 19);
  return `${d.toISOString().slice(11, 19)} UTC (${ist} IST)`;
};
const say = (s) => console.log(`[${new Date().toISOString().slice(11, 19)}Z] ${s}`);

/* ---------- which tests wait for the hourly job ---------- */
async function fake(path) {
  const r = await fetch(`${env.FAKE_URL}${path}`);
  if (!r.ok) throw new Error(`GET ${path} → ${r.status}`);
  return r.json();
}
function hourlyFromSources(moveIds) {
  // A non-path time-jump test waits for the hourly job when its own case body says so.
  const dir = join(TI, 'lib', 'cases');
  const out = new Set();
  for (const f of readdirSync(dir).filter((x) => /^s-.*\.js$/.test(x))) {
    const src = readFileSync(join(dir, f), 'utf8');
    const marks = [...src.matchAll(/(?:C\(\s*'|id:\s*')(S-[A-Z]+-\d+)'/g)].map((m) => ({ id: m[1], at: m.index }));
    marks.forEach((m, i) => {
      if (!moveIds.has(m.id)) return;
      const body = src.slice(m.at, i + 1 < marks.length ? marks[i + 1].at : src.length);
      if (/wait-expiry|hourly 7-day|WAIT_EXPIRY/i.test(body)) out.add(m.id);
    });
  }
  return out;
}
let hourlyIds = null;
async function hourlyTests() {
  if (hourlyIds) return hourlyIds;
  const { cases } = await fake('/test/cases');
  const move = cases.filter((c) => (c.def?.needs || []).includes('move_time'));
  const moveIds = new Set(move.map((c) => c.id));
  const fromSrc = hourlyFromSources(moveIds);
  hourlyIds = new Set(move.filter((c) => PATH_GROUPS.has(c.group) || fromSrc.has(c.id)).map((c) => c.id));
  return hourlyIds;
}
async function laneRead() {
  const ids = await hourlyTests();
  const s = await fake('/test/cases/state');
  const waiting = [];
  const setup = [];
  for (const l of s.lanes || []) {
    if (!l.caseId || !ids.has(l.caseId)) continue;
    (HOURLY_STEP.test(String(l.step ?? l.status ?? '')) ? waiting : setup).push(l.caseId);
  }
  const queued = (s.queue || []).map((q) => (typeof q === 'string' ? q : q.id)).filter((id) => ids.has(id));
  return { waiting, setup, queued, running: !!s.running };
}
async function doubleRead() {
  const a = await laneRead();
  await sleep(30_000);
  const b = await laneRead();
  const both = b.waiting.filter((id) => a.waiting.includes(id));
  return { ...b, waiting: both, justStarted: b.waiting.filter((id) => !both.includes(id)) };
}

/* ---------- the job ---------- */
async function openQueue() {
  const prefix = bullPrefix(env); // refuses unless TEST_REDIS_KEY_PREFIX is exactly 'magnozy:mockgram:'
  if (prefix !== WANT_PREFIX) throw new Error(`Refused: BullMQ prefix "${prefix}" is not "${WANT_PREFIX}".`);
  const { Queue, version } = loadBullmq();
  const queue = new Queue(QUEUE, { connection: bullRedis(env).options, prefix, skipMetasUpdate: true });
  queue.on('error', () => {});
  await queue.waitUntilReady();
  const want = `${WANT_PREFIX}:${QUEUE}:delayed`;
  if (queue.keys.delayed !== want) {
    await queue.close();
    throw new Error(`Refused: delayed key ${queue.keys.delayed} is not ${want}.`);
  }
  const client = await queue.getBackend().client;
  return { queue, client, version };
}
async function nextRuns(q) {
  const raw = await q.client.zrange(q.queue.keys.delayed, 0, -1, 'WITHSCORES');
  const out = [];
  for (let i = 0; i < raw.length; i += 2) {
    if (raw[i].startsWith(`repeat:${SCHEDULER}:`)) out.push({ id: raw[i], due: Math.floor(Number(raw[i + 1]) / SCORE_FACTOR), slot: Number(raw[i].split(':').pop()) });
  }
  return out;
}

async function runOnce(read) {
  const q = await openQueue();
  try {
    const before = await nextRuns(q);
    if (before.length !== 1) throw new Error(`Refused: expected exactly 1 delayed run of ${SCHEDULER}, found ${before.length} (${before.map((x) => x.id).join(', ') || 'none'}).`);
    const next = before[0];
    const job = await q.queue.getJob(next.id);
    if (!job) throw new Error(`Refused: job ${next.id} not found.`);
    const state = await job.getState();
    const key = job.repeatJobKey ?? job.opts?.repeatJobKey;
    if (job.name !== JOB_NAME || state !== 'delayed' || key !== SCHEDULER)
      throw new Error(`Refused: ${next.id} is name=${job.name} state=${state} scheduler=${key}, not ${JOB_NAME}/delayed/${SCHEDULER}.`);
    say(`Next hourly run: ${next.id}, planned at ${stamp(next.slot)}. Waiting tests: ${read.waiting.join(', ') || 'none'}; in setup: ${read.setup.join(', ') || 'none'}; queued: ${read.queued.length}.`);
    if (dryRun) {
      say('Dry run: nothing changed.');
      return { ok: true, dry: true };
    }
    const at = Date.now();
    await job.promote();
    say(`PROMOTED ${next.id} (planned ${stamp(next.slot)}) at ${stamp(at)}: meepzo-be's worker runs it now.`);
    let end = 'unknown';
    let result = null;
    for (let i = 0; i < 60; i++) {
      await sleep(2000);
      const j = await q.queue.getJob(next.id);
      if (!j) {
        end = 'removed after it ran';
        break;
      }
      const st = await j.getState();
      if (st === 'completed' || st === 'failed') {
        end = st === 'failed' ? `failed: ${j.failedReason}` : 'completed';
        result = j.returnvalue ?? null;
        break;
      }
    }
    say(`Job ${next.id}: ${end}${result !== null ? ` · result ${JSON.stringify(result).slice(0, 300)}` : ''}`);
    let after = [];
    for (let i = 0; i < 15 && !after.length; i++) {
      after = (await nextRuns(q)).filter((x) => x.slot > next.slot);
      if (!after.length) await sleep(2000);
    }
    const entry = { at: new Date(at).toISOString(), promoted: next.id, planned: new Date(next.slot).toISOString(), end, result, next: after[0] ? new Date(after[0].slot).toISOString() : null, waiting: read.waiting, setup: read.setup };
    appendFileSync(LOG, JSON.stringify(entry) + '\n');
    if (!after.length) {
      say(`STOP: no next run of ${SCHEDULER} after the promoted one. The hourly schedule may be broken: do not use this tool again.`);
      return { ok: false, entry };
    }
    say(`Schedule kept: next normal run ${after[0].id} at ${stamp(after[0].slot)}.`);
    return { ok: end === 'completed' || end === 'removed after it ran', entry };
  } finally {
    await q.queue.close().catch(() => {});
  }
}

if (!watch) {
  const read = await doubleRead();
  if (!read.waiting.length) {
    say(`Nothing to do: no time-jump test has waited for the hourly job in both reads (in setup: ${read.setup.join(', ') || 'none'}).`);
    process.exit(0);
  }
  const r = await runOnce(read);
  process.exit(r.ok ? 0 : 2);
}

const stopAt = Date.now() + maxMin * 60_000;
let lastRun = 0;
let idleReads = 0;
// A test is served once: after one early run while it waited, it is not a reason for another run. (Some tests,
// e.g. S-RUN-01 and S-OFF-22, sleep until the planned hh:00 and keep showing their wait step; without this the
// watch would use up a future hourly slot every gap-min for nothing — seen 14 Dec 2026, 3 runs with scanned 0.)
const served = new Set();
say(`Watch mode: up to ${maxMin} min, at most one run every ${gapMin} min, one run per waiting test.`);
while (Date.now() < stopAt) {
  const read = await doubleRead();
  if (!read.waiting.length && !read.setup.length && !read.queued.length) {
    if (++idleReads >= 2) {
      say('No time-jump test running or queued: watch ends.');
      break;
    }
    continue;
  }
  idleReads = 0;
  const fresh = read.waiting.filter((id) => !served.has(id));
  if (fresh.length && Date.now() - lastRun >= gapMin * 60_000) {
    const r = await runOnce({ ...read, waiting: fresh });
    lastRun = Date.now();
    for (const id of fresh) served.add(id);
    if (!r.ok) process.exit(2);
  }
}
process.exit(0);
