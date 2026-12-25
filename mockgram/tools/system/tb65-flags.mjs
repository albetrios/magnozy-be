// TB-65: restart the TEST copy of meepzo-be (API port 3100 and worker health port 9190) with meepzo-be's
// DM-engine test flags on, and back again.
//   node mockgram/tools/system/tb65-flags.mjs state                            read only: the flags each part runs with, and if it answers
//   node mockgram/tools/system/tb65-flags.mjs on                               shows the plan, does nothing
//   node mockgram/tools/system/tb65-flags.mjs on  --yes-i-asked-the-user       restart API + worker with the 4 flags = true
//   node mockgram/tools/system/tb65-flags.mjs off --yes-i-asked-the-user       restart them with the flags as before
//
// The flags (meepzo-be src/shared/config/env-schema.ts:372-403, each `booleanString('false')`: "true"/"1" = on):
// RESUME_SWEEPS_ENABLED, SCALED_SWEEPS_ENABLED, FAIR_SENDING_ENABLED, META_CALLBACK_VERIFY_ENABLED.
// They reach meepzo-be as process environment values: start-meepzo.js passes its own environment on, and
// meepzo-be's load-env-files.ts (NODE_ENV unset → .env.local is the primary file, loaded WITHOUT override)
// lets a shell value win; .env.local does not set these 4 keys either. meepzo-be's files are never changed.
//
// Safety (same as TB-62 / TB-63): only the processes on the test ports, checked with their own PORT,
// WORKER_HEALTH_PORT and Redis key prefix (ps -E); port 3000 / database meepzo (the real copy) are refused.
// "on" saves the flags the parts ran with before in tools/system/logs/tb65-before.json; "off" puts those back
// (no file = the 4 keys unset, meepzo-be's default false).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import {
  LOG_DIR,
  assertTestCopy,
  die,
  envOf,
  pidOnPort,
  planOrStop,
  sleep,
  startMeepzoAbove,
  startTestCopy,
  stopStartMeepzo,
  testPlaces,
  waitPortFree,
} from './common.mjs';

const FLAGS = ['SCALED_SWEEPS_ENABLED', 'FAIR_SENDING_ENABLED', 'RESUME_SWEEPS_ENABLED', 'META_CALLBACK_VERIFY_ENABLED'];
const BEFORE_FILE = join(LOG_DIR, 'tb65-before.json');
const isOn = (v) => v === 'true' || v === '1';

const argv = process.argv.slice(2);
const mode = (argv.find((a) => !a.startsWith('--')) || 'state').toLowerCase();
if (!['state', 'on', 'off'].includes(mode)) die('Use: tb65-flags.mjs state | on | off [--yes-i-asked-the-user]');

const places = testPlaces();
const flagsOf = (pid) => {
  const e = pid ? envOf(pid) : {};
  return Object.fromEntries(FLAGS.map((k) => [k, e[k] ?? null]));
};

/** GET a local health address: its HTTP status, or 0 when nothing answers. */
async function statusOf(url) {
  try {
    const r = await fetch(url, { signal: AbortSignal.timeout(5000) });
    return r.status;
  } catch {
    return 0;
  }
}
const apiReady = async () => (await statusOf(`http://127.0.0.1:${places.apiPort}/readyz`)) === 200;
async function workerReady() {
  const s = await statusOf(`http://127.0.0.1:${places.workerPort}/readyz`);
  if (s === 200) return true;
  // A worker without /readyz: its /livez answering 200 is enough.
  return s === 404 && (await statusOf(`http://127.0.0.1:${places.workerPort}/livez`)) === 200;
}

/** What runs now: pids, the start-meepzo.js above each part, the flags, and whether both answer. */
async function stateNow() {
  const apiPid = pidOnPort(places.apiPort);
  const workerPid = pidOnPort(places.workerPort);
  return {
    api: { port: places.apiPort, pid: apiPid, flags: flagsOf(apiPid), ready: await apiReady() },
    worker: { port: places.workerPort, pid: workerPid, flags: flagsOf(workerPid), ready: await workerReady() },
    before: existsSync(BEFORE_FILE) ? JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) : null,
  };
}

if (mode === 'state') {
  console.log(JSON.stringify(await stateNow(), null, 2));
  process.exit(0);
}

const apiPid = pidOnPort(places.apiPort);
const workerPid = pidOnPort(places.workerPort);
const apiAbove = apiPid ? startMeepzoAbove(apiPid) : null;
const workerAbove = workerPid ? startMeepzoAbove(workerPid) : null;
const saved = existsSync(BEFORE_FILE) ? JSON.parse(readFileSync(BEFORE_FILE, 'utf8')) : null;
const want = mode === 'on' ? Object.fromEntries(FLAGS.map((k) => [k, 'true'])) : saved?.flags || Object.fromEntries(FLAGS.map((k) => [k, null]));
const show = (f) => FLAGS.map((k) => `${k}=${f[k] ?? '(unset)'}`).join(' ');
planOrStop(
  `TB-65 · restart the test copy with meepzo-be's test flags ${mode === 'on' ? 'ON' : 'back as before'}`,
  [
    `API port ${places.apiPort}${apiPid ? ` (pid ${apiPid}${apiAbove ? `, start-meepzo.js pid ${apiAbove.pid} part "${apiAbove.which}"` : ''})` : ' (not running)'}, worker health port ${places.workerPort}${workerPid ? ` (pid ${workerPid}${workerAbove ? `, start-meepzo.js pid ${workerAbove.pid} part "${workerAbove.which}"` : ''})` : ' (not running)'}.`,
    `Now: API ${show(flagsOf(apiPid))} · worker ${show(flagsOf(workerPid))}.`,
    `After: ${show(want)}${mode === 'off' ? (saved ? ` (saved ${saved.savedAt})` : ' (no saved file: the 4 keys unset = meepzo-be default false)') : ''}.`,
    'Stop: SIGINT to each start-meepzo.js (meepzo-be shuts down cleanly), then start it again with --no-prepare (output in tools/system/logs/).',
    `Ready when http://127.0.0.1:${places.apiPort}/readyz and the worker's health port ${places.workerPort} answer 200 (at most 180 s).`,
    'The real meepzo-be (port 3000, database meepzo) is never touched; meepzo-be\'s files are not changed.',
  ],
  argv,
);
const same = (f) => FLAGS.every((k) => (want[k] == null ? f[k] == null : f[k] === want[k]));
/** This process's environment with the 4 flags set to `want` (null = unset). */
const envFor = () => {
  const env = { ...process.env };
  for (const k of FLAGS) {
    delete env[k];
    if (want[k] != null) env[k] = want[k];
  }
  return env;
};
const startShape = (shape) => {
  const env = envFor();
  const started = shape === 'both' ? [startTestCopy('both', env)] : [startTestCopy('api', env), startTestCopy('worker', env)];
  for (const s of started) console.log(`Started start-meepzo.js ${shape === 'both' ? 'both' : '(api / worker)'} --no-prepare (pid ${s.pid}). Log: ${s.log}`);
};

if (!apiPid && !workerPid && mode === 'off' && saved?.shape) {
  // "off" after an "on" that stopped the test copy but could not bring it back: start it again, flags as before.
  console.log(`The test copy is down. Starting it again as before (${saved.shape}) with ${show(want)}.`);
  startShape(saved.shape);
} else {
  if (!apiPid || !workerPid) die(`The test copy is not running (API ${apiPid ? 'up' : 'down'}, worker ${workerPid ? 'up' : 'down'}). Start it first: node mockgram/start-meepzo.js`);
  assertTestCopy(apiPid, places, 'api');
  assertTestCopy(workerPid, places, 'worker');
  if (!apiAbove || !workerAbove) die('The API or the worker was not started by start-meepzo.js, so this script cannot start it again the same way. Refusing.');
  const shape = apiAbove.pid === workerAbove.pid ? 'both' : 'parts';
  if (shape === 'parts' && (apiAbove.which !== 'api' || workerAbove.which !== 'worker')) die(`Unexpected start-meepzo.js parts (API under "${apiAbove.which}", worker under "${workerAbove.which}"). Refusing.`);
  const nowApi = flagsOf(apiPid);
  const nowWorker = flagsOf(workerPid);
  if (same(nowApi) && same(nowWorker)) {
    console.log(`The API and the worker already run with ${show(want)}. Nothing restarted.`);
  } else {
    if (mode === 'on') {
      // Keep the first "before": a second "on" (flags partly on already) must not overwrite it.
      const already = FLAGS.some((k) => isOn(nowApi[k]) || isOn(nowWorker[k]));
      if (!(saved && already)) {
        mkdirSync(LOG_DIR, { recursive: true });
        writeFileSync(BEFORE_FILE, JSON.stringify({ savedAt: new Date().toISOString(), flags: nowApi, worker: nowWorker, shape }, null, 2));
        console.log(`Saved the flags as before in ${BEFORE_FILE}.`);
      }
    }
    const t0 = Date.now();
    for (const pid of new Set([apiAbove.pid, workerAbove.pid])) await stopStartMeepzo(pid);
    if (!(await waitPortFree(places.apiPort, 20)) || !(await waitPortFree(places.workerPort, 20))) die('A test port is still in use after the stop. Look at it by hand.');
    console.log(`The test copy is down (${((Date.now() - t0) / 1000).toFixed(1)} s). Starting it again…`);
    await sleep(1000);
    startShape(shape);
  }
}

const end = Date.now() + 180_000;
let st = await stateNow();
while (!(st.api.ready && st.worker.ready) && Date.now() < end) {
  await sleep(2000);
  st = await stateNow();
}
const flagsOk = same(st.api.flags) && same(st.worker.flags);
console.log(JSON.stringify({ mode, api: st.api, worker: st.worker, want }, null, 2));
if (!(st.api.ready && st.worker.ready)) die(`The test copy did not answer in 180 s (API ready ${st.api.ready}, worker ready ${st.worker.ready}). Read the logs in tools/system/logs/.`);
if (!flagsOk) die(`The test copy answers, but its flags are not ${show(want)}: API ${show(st.api.flags)} · worker ${show(st.worker.flags)}.`);
console.log(`\x1b[32mThe test copy answers (API /readyz and worker health 200) with ${show(want)}.\x1b[0m`);
process.exit(0);
