// Starts a test-only copy of magnozy-be's API (pnpm dev) and worker (pnpm dev:worker) for Mockgram, from the
// magnozy-be repo this mockgram/ folder lives in (the code you have checked out).
// Only for these processes (no file of the repo is changed, the repo's .env.local is never written):
//   1. Settings: Mockgram's own file mockgram/.run/app.env (made by setup/prepare-env.mjs from .env.example
//      + safe test values). Every other key the repo's .env.local names is blanked, so none of its real
//      values (database, email, Sentry, Stripe, Meta…) is ever used — see lib/env.js withAppEnv().
//   2. Its own place: API port 3100, worker health port 9190, the COPY database magnozy_ti in Mockgram's own
//      Postgres box, Mockgram's own Redis box + key prefix. It refuses to start if any database or Redis
//      address points anywhere else (lib/env.js copyOnlyProblems).
//   3. The META_* values from mockgram/.env, so both sides match, and redirect.cjs, so this copy's calls to
//      Meta (graph.facebook.com) go to Mockgram.
// Before it starts, it prepares the copy database with magnozy-be's own code: create (first time),
// migrate (new migrations), the reference rows (plans, permissions).
//
//   node mockgram/start-app.js              API and worker
//   node mockgram/start-app.js api          API only
//   node mockgram/start-app.js worker       worker only
//   add --no-prepare to skip the database step
//   add --mode <name> for a special start: see MODES below. Several at once: --mode a,b.
//     A mode changes only the env of the two children. Without --mode nothing changes.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { join } from 'node:path';
import { copyOnlyProblems, loadEnv, MAGNOZY_DIR, ROOT, withAppEnv, withRequire } from './lib/env.js';

const env = loadEnv();
const args = process.argv.slice(2);
// --mode <name>[,<name>] or --mode=<name>: taken out first, so its value is never read as api / worker.
const modeNames = [];
const rest = [];
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--mode') {
    const v = args[i + 1];
    if (!v || v.startsWith('--')) {
      console.error('--mode needs a name, e.g. --mode api-alone');
      process.exit(1);
    }
    modeNames.push(...v.split(','));
    i++;
  } else if (a.startsWith('--mode=')) modeNames.push(...a.slice('--mode='.length).split(','));
  else rest.push(a);
}
const prepare = !rest.includes('--no-prepare');
const asked = rest.find((a) => !a.startsWith('--'))?.toLowerCase() ?? null;

/** Graph calls of the closed-graph mode go here; nothing may listen on it (ECONNREFUSED: list S-META-49). */
const CLOSED_GRAPH_URL = 'http://127.0.0.1:4999';

/**
 * The restart modes (tests marked "Restart mode" in test-cases/INSTAGRAM-TESTS.md). magnozy-be line numbers: commit a82e9ec4.
 *   only:  the one process the mode starts (api or worker); else the usual [api|worker] choice (default both).
 *   set:   values for the children that win over the shell, the test values and magnozy-be's .env.local.
 *   unset: keys the children must not have (see unsetInChild).
 */
const MODES = {
  // No worker, so saved events stay `received` (SINGLE-TEST-CASES.md "Before you start" 3). The worker must be stopped.
  'api-alone': { only: 'api', workerMustBeStopped: true },
  // SENDING_ENABLED (env-schema.ts:420): off, the send and task workers are not registered
  // (worker-registration.registry.ts:570, :590, :627); webhook intake still runs (:507).
  'worker-sending-off': { only: 'worker', set: { SENDING_ENABLED: 'false' } },
  // Extra, not in the list: sending on, but this server's id differs from app.sending_states.environment_id ('local'),
  // so mayTakeTickets says no (sending-state.service.ts:131-134) and every ticket goes back with
  // app.instagram_send.ticket_refused (instagram-send-ticket.processor.ts:98-108). Only with the user's yes.
  'worker-gate-closed': { only: 'worker', set: { SENDING_ENVIRONMENT_ID: 'ti-gate-closed' } },
  // WORKER_CONCURRENCY_INSTAGRAM (env-schema.ts:1135): Instagram intake places of the worker
  // (instagram-webhook.worker.ts:210). The normal test value is 12 (lib/env.js magnozyTestEnv).
  'worker-concurrency-1': { only: 'worker', set: { WORKER_CONCURRENCY_INSTAGRAM: '1' } },
  // SCALED_SWEEPS_ENABLED (env-schema.ts:359): DM engine hardening step 4. Not a time scale (magnozy-be has none).
  'scaled-sweeps': { set: { SCALED_SWEEPS_ENABLED: 'true' } },
  // FAIR_SENDING_ENABLED (env-schema.ts:367): DM engine hardening step 5.
  'fair-sending': { set: { FAIR_SENDING_ENABLED: 'true' } },
  // redirect.cjs:16 sends every Graph call to MOCKGRAM_URL; a port nobody listens on gives ECONNREFUSED.
  'closed-graph': { set: { MOCKGRAM_URL: CLOSED_GRAPH_URL }, mustBeClosed: CLOSED_GRAPH_URL },
  'fair-sending-closed-graph': { includes: ['fair-sending', 'closed-graph'] },
  // SEND_FENCE_ENABLED (env-schema.ts:343): DM engine hardening step 2. Never given to the database step: there it
  // would raise app.sending_states to settings version 2 for good (sending-state.service.ts:84-98, :284-296).
  'send-fence': { set: { SEND_FENCE_ENABLED: 'true' } },
  // LINK_REDIRECT_BASE_URL (env-schema.ts:864, read in app.container.ts:1172); S-STEP-05 expects <this>/l/<code>.
  // https (15 Dec): Instagram (and the fake) take only https button links; the test copy itself serves http.
  'link-redirect-base': { set: { LINK_REDIRECT_BASE_URL: `https://localhost:${env.TEST_MAGNOZY_PORT}` } },
  // META_WEBHOOK_VERIFY_TOKEN (env-schema.ts:525, optional, ≥ 32 when set): unset, the setup check answers
  // 503 instagram_webhook_not_configured (meta-signature.ts:119-127). Only the API reads it.
  'no-verify-token': { only: 'api', unset: ['META_WEBHOOK_VERIFY_TOKEN'] },
  // META_APP_SECRET (env-schema.ts:495, optional, ≥ 32 when set): unset, the webhook POST answers 503. API only: a worker
  // without it takes no events in (isMetaConfigured, worker-registration.registry.ts:507).
  'no-app-secret': { only: 'api', unset: ['META_APP_SECRET'] },
};

/** The modes asked for, with their parts: { names, only, set, unset, workerMustBeStopped, mustBeClosed }. */
function resolveModes(names) {
  const out = { asked: [], names: [], only: null, set: {}, unset: [], workerMustBeStopped: false, mustBeClosed: [] };
  const add = (name, from) => {
    const m = MODES[name];
    if (!m) {
      console.error(`Unknown mode "${name}"${from ? ` (in ${from})` : ''}. Modes: ${Object.keys(MODES).join(', ')}`);
      process.exit(1);
    }
    if (out.names.includes(name)) return;
    out.names.push(name);
    for (const part of m.includes || []) add(part, name);
    if (m.only) {
      if (out.only && out.only !== m.only) {
        console.error(`Modes ${out.names.join(', ')} need different processes (api and worker). Start them one by one.`);
        process.exit(1);
      }
      out.only = m.only;
    }
    for (const [k, v] of Object.entries(m.set || {})) {
      if (k in out.set && out.set[k] !== v) {
        console.error(`Modes ${out.names.join(', ')} give ${k} two values.`);
        process.exit(1);
      }
      out.set[k] = v;
    }
    for (const k of m.unset || []) if (!out.unset.includes(k)) out.unset.push(k);
    if (m.workerMustBeStopped) out.workerMustBeStopped = true;
    if (m.mustBeClosed) out.mustBeClosed.push(m.mustBeClosed);
  };
  for (const n of names.map((s) => s.trim().toLowerCase()).filter(Boolean)) {
    if (!out.asked.includes(n)) out.asked.push(n);
    add(n);
  }
  if (!out.asked.length) {
    console.error(`--mode needs a name. Modes: ${Object.keys(MODES).join(', ')}`);
    process.exit(1);
  }
  const both = out.unset.filter((k) => k in out.set);
  if (both.length) {
    console.error(`Modes ${out.names.join(', ')} both set and unset ${both.join(', ')}.`);
    process.exit(1);
  }
  return out;
}

const mode = modeNames.length ? resolveModes(modeNames) : null;
if (mode?.only && asked && asked !== mode.only) {
  console.error(`Mode ${mode.names.join(', ')} starts the ${mode.only} only, not "${asked}".`);
  process.exit(1);
}
const which = mode?.only || asked || 'both';
if (!['both', 'api', 'worker'].includes(which)) {
  console.error('Use: node mockgram/start-app.js [api|worker] [--no-prepare] [--mode <name>[,<name>]]');
  process.exit(1);
}
if (!existsSync(join(MAGNOZY_DIR, 'package.json'))) {
  console.error(`magnozy-be not found at ${MAGNOZY_DIR}`);
  process.exit(1);
}

const redirectPath = join(ROOT, 'redirect.cjs');
let appEnv;
try {
  appEnv = withAppEnv(process.env);
} catch (e) {
  console.error(e.message);
  process.exit(1);
}
// The children also get redirect.cjs (calls to Meta go to Mockgram); appEnv already hides .env.local.
const childEnv = {
  ...appEnv,
  NODE_OPTIONS: withRequire(appEnv.NODE_OPTIONS, redirectPath),
  MOCKGRAM_URL: env.FAKE_URL,
};

/** The database name of a Postgres address (never the address itself: it holds a password). */
function databaseOf(url) {
  try {
    return decodeURIComponent(new URL(url).pathname.replace(/^\//, ''));
  } catch {
    return '?';
  }
}

/**
 * Puts the mode's values into childEnv and returns the lines to print. The test copy cannot see .env.local
 * (hide-env-local.cjs), so to unset a key it is simply left out.
 */
function applyMode(m) {
  const lines = [];
  for (const [k, v] of Object.entries(m.set)) {
    childEnv[k] = v;
    lines.push(`  ${k}=${v}`);
  }
  for (const k of m.unset) {
    delete childEnv[k];
    lines.push(`  ${k}: unset (left out)`);
  }
  return lines;
}

/** Refusals that keep a mode start on the test copy (3100 / 9190 / test database), never on the real one. */
function modeSafetyProblems() {
  const p = [];
  // NODE_ENV other than local: magnozy-be would load .env.local WITH override (load-env-files.ts:81-84), and its real
  // values (port 3000, database magnozy, real Meta values) would beat the test values.
  if (childEnv.NODE_ENV !== undefined && childEnv.NODE_ENV !== 'local') p.push(`NODE_ENV is "${childEnv.NODE_ENV}" (must be unset or local)`);
  if (childEnv.PORT !== String(env.TEST_MAGNOZY_PORT) || childEnv.PORT === '3000') p.push(`PORT is ${childEnv.PORT} (must be ${env.TEST_MAGNOZY_PORT})`);
  if (childEnv.WORKER_HEALTH_PORT !== String(env.TEST_WORKER_HEALTH_PORT) || childEnv.WORKER_HEALTH_PORT === '9090') p.push(`WORKER_HEALTH_PORT is ${childEnv.WORKER_HEALTH_PORT} (must be ${env.TEST_WORKER_HEALTH_PORT})`);
  if (env.TEST_DB_NAME === 'magnozy') p.push('TEST_DB_NAME is magnozy (the real database)');
  for (const [k, v] of Object.entries(childEnv)) {
    if (typeof v === 'string' && /^postgres(ql)?:\/\//.test(v) && databaseOf(v) !== env.TEST_DB_NAME) p.push(`${k} points at database ${databaseOf(v)} (must be ${env.TEST_DB_NAME})`);
  }
  p.push(...copyOnlyProblems(childEnv, env));
  if (childEnv.REDIS_KEY_PREFIX !== env.TEST_REDIS_KEY_PREFIX) p.push(`REDIS_KEY_PREFIX is ${childEnv.REDIS_KEY_PREFIX} (must be ${env.TEST_REDIS_KEY_PREFIX})`);
  return p;
}

/** Whether something answers on this http://host:port (a short TCP connect). */
function answers(url) {
  const u = new URL(url);
  return new Promise((resolve) => {
    const s = net.connect({ host: u.hostname, port: Number(u.port) });
    const done = (v) => {
      s.destroy();
      resolve(v);
    };
    s.setTimeout(1500, () => done(true));
    s.once('connect', () => done(true));
    s.once('error', () => done(false));
  });
}

const modeLines = mode ? applyMode(mode) : [];

function portBusy(port) {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(true));
    s.once('listening', () => s.close(() => resolve(false)));
    s.listen(port, '0.0.0.0');
  });
}

/**
 * Prepares the test database with magnozy-be's own prepareDatabase: create → migrate → reference rows.
 * Its "logins" step is off (setup/db-logins.mjs does that, in Mockgram's own box only).
 */
function prepareDatabase() {
  const code = `(async () => {
    await import('./src/shared/config/load-env-files.ts');
    const m = await import('./src/scripts/ops/db-prepare.ts');
    await m.prepareDatabase({ seed: 'minimal', reset: false, enableLocalLogins: false, log: (line) => process.stdout.write('  ' + line + '\\n') });
    process.exit(0);
  })().catch((e) => { process.stderr.write('  ✗ ' + (e && e.message ? e.message : String(e)) + '\\n'); process.exit(1); });`;
  // No redirect here: the database step calls nobody.
  const r = spawnSync('pnpm', ['exec', 'tsx', '--eval', code], { cwd: MAGNOZY_DIR, env: appEnv, stdio: 'inherit' });
  return r.status === 0;
}

const children = [];
function start(name, script, color) {
  // detached: the child gets its own process group, so stopping it also stops tsx's inner process.
  const child = spawn('pnpm', [script], { cwd: MAGNOZY_DIR, env: childEnv, stdio: ['ignore', 'pipe', 'pipe'], detached: true });
  const tag = `\x1b[${color}m[${name}]\x1b[0m `;
  const relay = (stream, out) => {
    let rest = '';
    stream.on('data', (chunk) => {
      const lines = (rest + chunk.toString()).split('\n');
      rest = lines.pop();
      for (const line of lines) out.write(tag + line + '\n');
    });
    stream.on('end', () => rest && out.write(tag + rest + '\n'));
  };
  relay(child.stdout, process.stdout);
  relay(child.stderr, process.stderr);
  child.on('exit', (code, signal) => {
    console.log(`${tag}stopped (${signal || `exit ${code}`})`);
    if (!stopping) stopAll(code || 1);
  });
  children.push(child);
}

let stopping = false;
function stopAll(code = 0) {
  if (stopping) return;
  stopping = true;
  for (const child of children) {
    try {
      process.kill(-child.pid, 'SIGINT');
    } catch {}
  }
  setTimeout(() => {
    for (const child of children) {
      try {
        process.kill(-child.pid, 'SIGKILL');
      } catch {}
    }
    process.exit(code);
  }, 4000).unref();
}
process.on('SIGINT', () => stopAll(0));
process.on('SIGTERM', () => stopAll(0));
process.on('SIGHUP', () => stopAll(0));

const busy = [];
if ((which === 'both' || which === 'api') && (await portBusy(env.TEST_MAGNOZY_PORT))) busy.push(`${env.TEST_MAGNOZY_PORT} (test API)`);
if ((which === 'both' || which === 'worker') && (await portBusy(env.TEST_WORKER_HEALTH_PORT))) busy.push(`${env.TEST_WORKER_HEALTH_PORT} (test worker health)`);
if (busy.length) {
  console.error(`Port ${busy.join(' and ')} is already in use. Is the test copy already running? Stop it first.`);
  process.exit(1);
}

if (mode) {
  const problems = modeSafetyProblems();
  if (mode.workerMustBeStopped && (await portBusy(env.TEST_WORKER_HEALTH_PORT))) problems.push(`the test worker still runs (port ${env.TEST_WORKER_HEALTH_PORT}): ${mode.names.join(', ')} means no worker, stop it first`);
  for (const url of mode.mustBeClosed) if (await answers(url)) problems.push(`${url} is not closed (something answers there or the connect hangs); Graph calls must be refused`);
  if (problems.length) {
    console.error(`Mode ${mode.names.join(', ')} not started:\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
  const parts = mode.names.filter((n) => !mode.asked.includes(n));
  console.log(`Mode: ${mode.asked.join(', ')}${parts.length ? ` (= ${mode.names.filter((n) => !MODES[n].includes).join(' + ')})` : ''} → starts: ${which === 'both' ? 'API and worker' : which === 'api' ? 'API only' : 'worker only'}. Env changed for the children only:`);
  console.log(modeLines.length ? modeLines.join('\n') : '  (none)');
  console.log('The database step does not get these values. Back to normal: stop this, start again without --mode.');
  if (which === 'worker' && !(await portBusy(env.TEST_MAGNOZY_PORT))) console.log(`Note: no test API on port ${env.TEST_MAGNOZY_PORT}. Start it too (node mockgram/start-app.js api --no-prepare), or the fake's webhooks go nowhere.`);
}

// Copy database only, always (not just with --mode): refuse when any address could reach a real database.
{
  const problems = modeSafetyProblems();
  if (problems.length) {
    console.error(`Not started (copy database only):\n  - ${problems.join('\n  - ')}`);
    process.exit(1);
  }
}
console.log(`Test copy of magnozy-be: API port ${env.TEST_MAGNOZY_PORT}, worker health ${env.TEST_WORKER_HEALTH_PORT}, COPY database ${env.TEST_DB_NAME} (Mockgram's own Postgres box, port ${env.TEST_PG_PORT}), Redis box port ${env.TEST_REDIS_PORT}, prefix ${env.TEST_REDIS_KEY_PREFIX}`);
console.log("Your own magnozy-be (port 3000, its database, its .env.local values) is not touched.");
if (prepare) {
  console.log(`Preparing database ${env.TEST_DB_NAME} (create, migrate, reference rows)…`);
  if (!prepareDatabase()) {
    console.error(`The database step failed (see above). Fix it, or start with --no-prepare.`);
    process.exit(1);
  }
}
console.log(`Starting magnozy-be (${which}) with the META_* test values and redirect.cjs -> ${childEnv.MOCKGRAM_URL}`);
if (which === 'both' || which === 'api') start('api', 'dev', '35');
if (which === 'both' || which === 'worker') start('worker', 'dev:worker', '36');
