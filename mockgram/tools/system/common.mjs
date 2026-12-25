// Shared parts of the TB-61–TB-64 system scripts. They act on the TEST copy of meepzo-be only
// (API port 3100, worker health port 9190, database magnozy_ti, Redis key prefix magnozy:mockgram:).
// Every script prints its plan first and does nothing without --yes-i-asked-the-user.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, openSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = dirname(fileURLToPath(import.meta.url));
export const ROOT = join(HERE, '..', '..'); // mockgram/
export const MEEPZO_DIR = process.env.MEEPZO_DIR || join(ROOT, '..', '..', 'Magnozy', 'magnozy-be');
export const START_SCRIPT = join(ROOT, 'start-meepzo.js');
export const LOG_DIR = join(HERE, 'logs');
export const YES = '--yes-i-asked-the-user';

/** KEY=value lines of a file, read only (missing file = {}). */
export function readEnvFile(path) {
  const out = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

/** The test copy's places, from mockgram/.env (read only), with the same defaults as lib/env.js. */
export function testPlaces() {
  const e = { ...readEnvFile(join(ROOT, '.env')) };
  for (const k of ['TEST_MEEPZO_PORT', 'TEST_WORKER_HEALTH_PORT', 'TEST_DB_NAME', 'TEST_REDIS_KEY_PREFIX']) if (process.env[k]) e[k] = process.env[k];
  const p = {
    apiPort: Number(e.TEST_MEEPZO_PORT || 3100),
    workerPort: Number(e.TEST_WORKER_HEALTH_PORT || 9190),
    db: e.TEST_DB_NAME || 'magnozy_ti',
    prefix: e.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:',
  };
  // Hard stops: these are the REAL meepzo-be's places.
  if (p.apiPort === 3000) die('TEST_MEEPZO_PORT is 3000, the real meepzo-be. Refusing.');
  if (p.db === 'magnozy') die('TEST_DB_NAME is meepzo, the real database. Refusing.');
  if (!/^[a-z0-9_]+$/.test(p.db)) die(`TEST_DB_NAME "${p.db}" is not a plain name. Refusing.`);
  return p;
}

export function die(msg, code = 1) {
  console.error(`\x1b[31m${msg}\x1b[0m`);
  process.exit(code);
}

/** Prints the plan. Without --yes-i-asked-the-user it stops here (exit 2): nothing was done. */
export function planOrStop(title, lines, argv, { extraYes, extraYesWhy } = {}) {
  console.log(`\x1b[1m${title}\x1b[0m`);
  for (const l of lines) console.log(`  - ${l}`);
  if (extraYes && !argv.includes(extraYes)) {
    console.log(`\n\x1b[33m${extraYesWhy}\x1b[0m`);
    console.log(`Nothing was done. When the user said yes, run again with ${YES} ${extraYes}.`);
    process.exit(2);
  }
  if (!argv.includes(YES)) {
    console.log(`\nNothing was done. Ask the user first; when they say yes, run again with ${YES}.`);
    process.exit(2);
  }
}

export function sh(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', ...opts });
  return { ok: r.status === 0, out: (r.stdout || '').trim(), err: (r.stderr || r.error?.message || '').trim() };
}

/** The pid listening on a TCP port (or null). */
export function pidOnPort(port) {
  const r = sh('lsof', ['-nP', `-iTCP:${port}`, '-sTCP:LISTEN', '-t']);
  const pid = Number((r.out.split('\n')[0] || '').trim());
  return pid > 0 ? pid : null;
}

/** The environment of one of your own processes (macOS ps -E), as an object. Values with spaces may be cut. */
export function envOf(pid) {
  const r = sh('ps', ['-E', '-ww', '-o', 'command=', '-p', String(pid)]);
  const out = {};
  for (const part of r.out.split(/\s+/)) {
    const m = /^([A-Z][A-Z0-9_]*)=(.*)$/.exec(part);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

export const commandOf = (pid) => sh('ps', ['-ww', '-o', 'command=', '-p', String(pid)]).out;
export const parentOf = (pid) => Number(sh('ps', ['-o', 'ppid=', '-p', String(pid)]).out) || null;

/** Walks up from a pid to the `node …start-meepzo.js [api|worker|both]` that started it, or null. */
export function startMeepzoAbove(pid) {
  let p = pid;
  for (let i = 0; i < 12 && p && p > 1; i++) {
    const cmd = commandOf(p);
    const m = /start-meepzo\.js(?:\s+(.*))?$/.exec(cmd);
    if (m) {
      const args = (m[1] || '').split(/\s+/).filter(Boolean);
      const which = (args.find((a) => !a.startsWith('--')) || 'both').toLowerCase();
      return { pid: p, which, cmd };
    }
    p = parentOf(p);
  }
  return null;
}

/** Checks that a pid is the TEST copy of meepzo-be (its own Redis prefix and ports), never the real one. */
export function assertTestCopy(pid, places, role) {
  const env = envOf(pid);
  const problems = [];
  if (env.REDIS_KEY_PREFIX !== places.prefix) problems.push(`REDIS_KEY_PREFIX is "${env.REDIS_KEY_PREFIX ?? 'not set'}", not the test prefix "${places.prefix}"`);
  if (String(env.PORT) === '3000') problems.push('PORT is 3000 (the real meepzo-be)');
  if (role === 'api' && String(env.PORT) !== String(places.apiPort)) problems.push(`PORT is ${env.PORT ?? 'not set'}, not ${places.apiPort}`);
  if (role === 'worker' && String(env.WORKER_HEALTH_PORT) !== String(places.workerPort)) problems.push(`WORKER_HEALTH_PORT is ${env.WORKER_HEALTH_PORT ?? 'not set'}, not ${places.workerPort}`);
  if (!commandOf(pid).includes('magnozy-be') && !envOf(pid).PWD?.includes('magnozy-be')) problems.push('it does not look like a magnozy-be process');
  if (problems.length) die(`pid ${pid} may not be the test copy: ${problems.join('; ')}. Refusing.`);
  return env;
}

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Waits until nothing listens on the port (true) or the time is up (false). */
export async function waitPortFree(port, sec = 20) {
  const end = Date.now() + sec * 1000;
  while (Date.now() < end) {
    if (!pidOnPort(port)) return true;
    await sleep(500);
  }
  return false;
}
export async function waitPortUsed(port, sec = 120) {
  const end = Date.now() + sec * 1000;
  while (Date.now() < end) {
    if (pidOnPort(port)) return true;
    await sleep(1000);
  }
  return false;
}

/**
 * Starts `node start-meepzo.js <which> --no-prepare` on its own, its output in tools/system/logs/.
 * env: the environment it gets (default this process's; TB-65 passes one with meepzo-be's test flags).
 */
export function startTestCopy(which, env = process.env) {
  mkdirSync(LOG_DIR, { recursive: true });
  const log = join(LOG_DIR, `start-meepzo-${which}-${new Date().toISOString().replace(/[:.]/g, '-')}.log`);
  const fd = openSync(log, 'a');
  const child = spawn(process.execPath, [START_SCRIPT, which, '--no-prepare'], { cwd: join(ROOT, '..'), env, stdio: ['ignore', fd, fd], detached: true });
  child.unref();
  return { pid: child.pid, log };
}

export const pgidOf = (pid) => Number(sh('ps', ['-o', 'pgid=', '-p', String(pid)]).out) || null;
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** Stops one start-meepzo.js (SIGINT: it stops its own children), then SIGKILL if it is still there after 10 s. */
export async function stopStartMeepzo(pid) {
  try {
    process.kill(pid, 'SIGINT');
  } catch {}
  for (let i = 0; i < 20; i++) {
    await sleep(500);
    if (!alive(pid)) return true;
  }
  try {
    process.kill(pid, 'SIGKILL');
  } catch {}
  return false;
}

/**
 * TB-62 / TB-63: restarts ONE part (api or worker) of the test copy.
 *   1. finds the process listening on the part's port (3100 or 9190) and checks it is the test copy,
 *   2. finds the start-meepzo.js above it; refuses when that one runs api AND worker together
 *      (stopping one part makes start-meepzo.js stop both) unless --both-ok,
 *   3. stops it: soft = SIGINT to start-meepzo.js (meepzo-be shuts down cleanly);
 *      --hard = SIGKILL to the part's own process group first (like a crash),
 *   4. waits --down-sec seconds (default 5), then starts `node start-meepzo.js <part> --no-prepare` again
 *      (its output goes to tools/system/logs/), and waits for the port.
 */
export async function restartPart({ role, title, why, argv }) {
  const places = testPlaces();
  const port = role === 'api' ? places.apiPort : places.workerPort;
  const hard = argv.includes('--hard');
  const bothOk = argv.includes('--both-ok');
  const di = argv.indexOf('--down-sec');
  const downSec = di >= 0 ? Math.max(0, Math.min(600, Number(argv[di + 1]) || 0)) : 5;
  const pid = pidOnPort(port);
  const above = pid ? startMeepzoAbove(pid) : null;
  const plan = [
    `What: ${why}`,
    `Port ${port} (test copy ${role}). The real meepzo-be on port 3000 is never touched (this script refuses port 3000 and checks the Redis prefix "${places.prefix}").`,
    pid ? `Found pid ${pid} on port ${port}${above ? `, started by start-meepzo.js (pid ${above.pid}, part "${above.which}")` : ' (not started by start-meepzo.js)'}.` : `Nothing listens on port ${port} now: the ${role} is not running.`,
    hard ? `Stop: --hard: SIGKILL to the ${role}'s process group (like a crash), then start-meepzo.js ends.` : `Stop: SIGINT to start-meepzo.js (pid ${above ? above.pid : '?'}), so meepzo-be shuts down cleanly.`,
    `Wait ${downSec} s with the ${role} down, then start: node mockgram/start-meepzo.js ${role} --no-prepare (output in tools/system/logs/).`,
    'Risk: webhooks sent while the API is down get no answer (the fake logs them as failed; with DELIVERY\'s Meta retry on they are sent again). Jobs the worker held are retried by meepzo-be.',
  ];
  planOrStop(title, plan, argv);
  if (!pid) die(`Nothing listens on port ${port}. Start the test copy first (node mockgram/start-meepzo.js).`);
  assertTestCopy(pid, places, role);
  if (!above) die(`pid ${pid} was not started by start-meepzo.js, so this script cannot start it again the same way. Refusing.`);
  if (above.which === 'both' && !bothOk) {
    die(
      `The API and the worker run under ONE start-meepzo.js (pid ${above.pid}). Stopping the ${role} makes it stop both.\n` +
        'To restart only one part, start them in two terminals:\n  node mockgram/start-meepzo.js api\n  node mockgram/start-meepzo.js worker --no-prepare\n' +
        'Or, if the user agreed to restart both, run again with --both-ok.',
    );
  }
  const again = above.which === 'both' ? 'both' : role;
  const t0 = Date.now();
  if (hard) {
    const g = pgidOf(pid);
    if (g && g > 1) {
      try {
        process.kill(-g, 'SIGKILL');
      } catch {}
    }
    console.log(`SIGKILL sent to process group ${g} (${role}).`);
    for (let i = 0; i < 20 && alive(above.pid); i++) await sleep(500);
  }
  if (alive(above.pid)) await stopStartMeepzo(above.pid);
  if (!(await waitPortFree(port, 20))) die(`Port ${port} is still in use after the stop. Look at it by hand.`);
  console.log(`The ${again === 'both' ? 'API and worker are' : `${role} is`} down (${((Date.now() - t0) / 1000).toFixed(1)} s). Waiting ${downSec} s…`);
  await sleep(downSec * 1000);
  const started = startTestCopy(again);
  console.log(`Started start-meepzo.js ${again} --no-prepare (pid ${started.pid}). Log: ${started.log}`);
  const up = await waitPortUsed(port, 180);
  console.log(up ? `\x1b[32mThe ${role} is back on port ${port} after ${((Date.now() - t0) / 1000).toFixed(1)} s.\x1b[0m` : `\x1b[31mThe ${role} did not come back on port ${port} within 180 s. Read the log.\x1b[0m`);
  process.exit(up ? 0 : 1);
}
