// Runs test cases on the fake's case runner and waits for the end (flow test run, 14 Dec 2026).
// If a batch is running, the cases JOIN it (free lanes take them at once); else they start a new batch.
// Prints only this helper's own cases and ends when all of them have a result.
//   node mockgram/tools/run-cases.mjs S-HOOK-01 S-HOOK-02 …      (ids)
//   node mockgram/tools/run-cases.mjs --group HOOK               (a whole group)
//   --yes restart_test_copy,mode:api-alone   (yes keys for this run)   --quiet (only the summary)
//   --since <epoch ms>   keep an earlier place in the start queue (default: now)
// Prints one line per case: id result · reason. Exit 0 when the run ended (whatever the results).
import { mkdirSync, rmdirSync, statSync, writeFileSync, readdirSync, unlinkSync } from 'node:fs';
import { dirname, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';

const FAKE = process.env.FAKE_URL || 'http://localhost:4010';
// Start lock: the fake checks "is a run going?" and then awaits before it marks the new run, so two
// helpers that POST at the same moment could both start (two batches on the same lanes). Only one
// helper at a time may check-and-start; the lock is a folder (mkdir is atomic) and is dropped once
// the fake says our run started. A lock older than 2 minutes is stale (a helper that died) and is removed.
const LOCK = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'test-run-2026-12-14', 'run-start.lock');
function takeLock() {
  try {
    mkdirSync(LOCK);
    return true;
  } catch {
    try {
      if (Date.now() - statSync(LOCK).mtimeMs > 120000) rmdirSync(LOCK);
    } catch {}
    return false;
  }
}
function dropLock() {
  try {
    rmdirSync(LOCK);
  } catch {}
}
// Start queue (first come, first served): each waiting helper has a ticket file named
// <wait-since ms>-<pid> in run-queue/. Only the helper with the oldest live ticket may take the start lock,
// so no helper keeps losing the race. Tickets of helpers that died are removed.
const QDIR = join(dirname(LOCK), 'run-queue');
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};
let TICKET = null;
function dropTicket() {
  if (!TICKET) return;
  try {
    unlinkSync(TICKET);
  } catch {}
  TICKET = null;
}
function myTurn() {
  let names = [];
  try {
    names = readdirSync(QDIR).filter((n) => /^\d+-\d+$/.test(n)).sort();
  } catch {
    return true;
  }
  for (const n of names) {
    const pid = Number(n.split('-')[1]);
    if (pid !== process.pid && !alive(pid)) {
      try {
        unlinkSync(join(QDIR, n));
      } catch {}
      continue;
    }
    return TICKET ? n === basename(TICKET) : true;
  }
  return true;
}
process.on('exit', dropTicket);
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(sig, () => {
    dropTicket();
    process.exit(130);
  });
const args = process.argv.slice(2);
const opt = (k) => {
  const i = args.indexOf(k);
  return i >= 0 ? args.splice(i, 2)[1] : null;
};
const group = opt('--group');
const yes = (opt('--yes') || '').split(',').filter(Boolean);
const quiet = args.includes('--quiet') ? (args.splice(args.indexOf('--quiet'), 1), true) : false;
const since = Number(opt('--since')) || Date.now();
const ids = args;
if (!group && !ids.length) throw new Error('Give case ids or --group GROUP');

const get = async (p) => (await fetch(`${FAKE}${p}`)).json();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

mkdirSync(QDIR, { recursive: true });
TICKET = join(QDIR, `${String(since).padStart(15, '0')}-${process.pid}`);
writeFileSync(TICKET, JSON.stringify({ since, group, ids, yes }));
let started = null;
let before = 0;
let prevBatch = null;
for (let i = 0; ; i++) {
  const s = await get('/test/cases/state');
  if ((!s.running || s.joinable) && myTurn() && takeLock()) {
    let r, j;
    try {
      const s2 = await get('/test/cases/state');
      before = (s2.results || []).length;
      prevBatch = s2.batchId || null;
      if (s2.running && !s2.joinable) {
        dropLock();
        await sleep(2000);
        continue;
      }
      r = await fetch(`${FAKE}/test/cases/run`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(group ? { group } : { ids }), yes }) });
      j = await r.json().catch(() => ({}));
      // hold the lock until the fake shows a run going (or the start failed)
      if (r.ok) for (let k = 0; k < 20 && !(await get('/test/cases/state')).running; k++) await sleep(250);
    } finally {
      dropLock();
    }
    if (r.ok) {
      dropTicket();
      started = j;
      break;
    }
    if (r.status !== 409) throw new Error(`run → ${r.status} ${JSON.stringify(j).slice(0, 400)}`);
  }
  if (i % 12 === 0) console.log(`waiting: another run is going (${(s.current || []).join(', ') || 'starting'})…`);
  await sleep(5000);
}
const batchId = started?.batchId || started?.batch?.id || null;
// A new batch starts its results at 0; a joined batch already had `before` results.
const from = started?.joined && batchId === prevBatch ? before : 0;
const mine = new Set(started?.ids || ids);
if (started?.joined) console.log(`joined the running batch ${batchId} with ${mine.size} case(s)`);
const got = new Map();
for (;;) {
  await sleep(4000);
  const s = await get('/test/cases/state');
  const sameBatch = !batchId || !s.batchId || s.batchId === batchId;
  if (sameBatch) {
    for (const x of (s.results || []).slice(from)) {
      if (!mine.has(x.id) || got.has(x.id)) continue;
      got.set(x.id, x);
      if (!quiet) console.log(`${x.id} ${x.result}${x.reason ? ` · ${String(x.reason).slice(0, 300)}` : ''}`);
    }
  }
  if (got.size >= mine.size || !sameBatch || !s.running) {
    const r = [...got.values()];
    const n = (k) => r.filter((x) => x.result === k).length;
    const missing = [...mine].filter((id) => !got.has(id));
    console.log(`END total ${mine.size} · pass ${n('pass')} · fail ${n('fail')} · not run ${n('not_run')} · not possible ${n('not_possible')}${missing.length ? ` · no result seen for: ${missing.join(', ')}` : ''}`);
    break;
  }
}
