// Reads mockgram/.env. On the first run it makes the file with new random local test values.
// magnozy-be gets the same META_* values from start-app.js, so both sides match.
// An older .env with the INSTAGRAM_* names is moved to the META_* names once (same values).
//
// The fake talks to a test-only copy of magnozy-be (start-app.js): its own port (3100), worker
// health port (9190), database (magnozy_ti) and Redis key prefix. A real magnozy-be on port 3000
// with its own database and real Meta values can keep running next to it, untouched.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes, randomInt } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const ENV_PATH = join(ROOT, '.env');
// Mockgram lives in magnozy-be's own repo (the mockgram/ folder), so the app it tests is the folder above it:
// the code you have checked out. MAGNOZY_DIR may name another checkout of magnozy-be instead.
export const MAGNOZY_DIR = process.env.MAGNOZY_DIR ? process.env.MAGNOZY_DIR : dirname(ROOT);
// The test copy's own settings: made by setup/prepare-env.mjs from magnozy-be's .env.example + safe test
// values (not saved in git). The repo's own .env.local is never written, and its values are never used.
export const APP_ENV_PATH = process.env.MOCKGRAM_APP_ENV ? process.env.MOCKGRAM_APP_ENV : join(ROOT, '.run', 'app.env');

/** magnozy-be's Meta routes (webhook, deauthorize, data deletion) live under this path. */
export const META_PATH_BASE = '/api/v1/app/social/channel-connections/meta';

/** The META_* values magnozy-be reads, in the order they are written to .env. */
export const META_KEYS = ['META_APP_ID', 'META_APP_SECRET', 'META_CONFIG_ID', 'META_REDIRECT_URI', 'META_WEBHOOK_VERIFY_TOKEN'];
const OLD_NAMES = {
  INSTAGRAM_APP_ID: 'META_APP_ID',
  INSTAGRAM_APP_SECRET: 'META_APP_SECRET',
  INSTAGRAM_REDIRECT_URI: 'META_REDIRECT_URI',
  INSTAGRAM_WEBHOOK_VERIFY_TOKEN: 'META_WEBHOOK_VERIFY_TOKEN',
};

function digits(n) {
  let s = String(randomInt(1, 10));
  while (s.length < n) s += String(randomInt(0, 10));
  return s;
}

function parse(text) {
  const out = {};
  for (const line of text.split(/\r?\n/)) {
    const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

function writeEnvFile(v) {
  const lines = [
    '# Mockgram: local test values only. Made on first start. Never put real values here.',
    '# start-app.js passes the META_* values to magnozy-be, so both sides match.',
    `META_APP_ID=${v.META_APP_ID}`,
    `META_APP_SECRET=${v.META_APP_SECRET}`,
    `META_CONFIG_ID=${v.META_CONFIG_ID}`,
    `META_REDIRECT_URI=${v.META_REDIRECT_URI}`,
    `META_WEBHOOK_VERIFY_TOKEN=${v.META_WEBHOOK_VERIFY_TOKEN}`,
    '',
    '# Where things run. start-app.js starts a test-only magnozy-be on TEST_MAGNOZY_PORT with its own',
    '# database and Redis key prefix, so a real magnozy-be on port 3000 is never touched.',
    `FAKE_PORT=${v.FAKE_PORT}`,
    `TEST_MAGNOZY_PORT=${v.TEST_MAGNOZY_PORT}`,
    `TEST_WORKER_HEALTH_PORT=${v.TEST_WORKER_HEALTH_PORT}`,
    `TEST_DB_NAME=${v.TEST_DB_NAME}`,
    `TEST_REDIS_KEY_PREFIX=${v.TEST_REDIS_KEY_PREFIX}`,
    `MAGNOZY_API_URL=${v.MAGNOZY_API_URL}`,
    '',
    "# magnozy-be's own local demo login (from its pnpm db:seed:demo-admin defaults).",
    '# magnozy-be signs in by email code; its TEST_MODE gives the code back, so no password is needed.',
    `DEMO_EMAIL=${v.DEMO_EMAIL}`,
    `DEMO_ORG_SLUG=${v.DEMO_ORG_SLUG}`,
    '',
  ];
  writeFileSync(ENV_PATH, lines.join('\n'), { mode: 0o600 });
}

/** Makes .env on the first run, and moves an older .env to the META_* names (keeping its values). */
function prepareEnvFile() {
  const old = existsSync(ENV_PATH) ? parse(readFileSync(ENV_PATH, 'utf8')) : null;
  if (old && META_KEYS.every((k) => old[k]) && old.TEST_MAGNOZY_PORT) return;
  const v = { ...(old || {}) };
  for (const [from, to] of Object.entries(OLD_NAMES)) if (!v[to] && v[from]) v[to] = v[from];
  // magnozy-be needs the app secret and the verify token to be at least 32 characters.
  if (!v.META_APP_ID) v.META_APP_ID = digits(16);
  if (!v.META_APP_SECRET || v.META_APP_SECRET.length < 32) v.META_APP_SECRET = randomBytes(32).toString('hex');
  if (!v.META_CONFIG_ID) v.META_CONFIG_ID = digits(16);
  if (!v.META_REDIRECT_URI) v.META_REDIRECT_URI = 'http://localhost:5173/callback/meta';
  if (!v.META_WEBHOOK_VERIFY_TOKEN || v.META_WEBHOOK_VERIFY_TOKEN.length < 32) v.META_WEBHOOK_VERIFY_TOKEN = randomBytes(24).toString('hex');
  v.FAKE_PORT = v.FAKE_PORT || '4010';
  v.TEST_MAGNOZY_PORT = v.TEST_MAGNOZY_PORT || '3100';
  v.TEST_WORKER_HEALTH_PORT = v.TEST_WORKER_HEALTH_PORT || '9190';
  v.TEST_DB_NAME = v.TEST_DB_NAME || 'magnozy_ti';
  v.TEST_REDIS_KEY_PREFIX = v.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
  // The old default pointed at the real magnozy-be (3000); the fake now uses the test copy.
  if (!v.MAGNOZY_API_URL || /:3000\/?$/.test(v.MAGNOZY_API_URL)) v.MAGNOZY_API_URL = `http://localhost:${v.TEST_MAGNOZY_PORT}`;
  v.DEMO_EMAIL = v.DEMO_EMAIL || 'demo@example.com';
  v.DEMO_ORG_SLUG = v.DEMO_ORG_SLUG || 'demo-org';
  writeEnvFile(v);
}

let cached = null;

/** Returns the values from .env (made on first use), with shell values winning. */
export function loadEnv() {
  if (cached) return cached;
  prepareEnvFile();
  const fileValues = parse(readFileSync(ENV_PATH, 'utf8'));
  const env = { ...fileValues };
  for (const key of Object.keys(fileValues)) {
    if (process.env[key]) env[key] = process.env[key];
  }
  env.FAKE_PORT = Number(env.FAKE_PORT || 4010);
  env.FAKE_URL = `http://localhost:${env.FAKE_PORT}`;
  env.TEST_MAGNOZY_PORT = Number(env.TEST_MAGNOZY_PORT || 3100);
  env.TEST_WORKER_HEALTH_PORT = Number(env.TEST_WORKER_HEALTH_PORT || 9190);
  env.TEST_DB_NAME = env.TEST_DB_NAME || 'magnozy_ti';
  env.TEST_REDIS_KEY_PREFIX = env.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
  env.MAGNOZY_API_URL = (env.MAGNOZY_API_URL || `http://localhost:${env.TEST_MAGNOZY_PORT}`).replace(/\/$/, '');
  env.WORKER_HEALTH_URL = `http://127.0.0.1:${env.TEST_WORKER_HEALTH_PORT}/livez`;
  // A local-only admin of the test copy (magnozy-be's own admin routes need one), never the real admin.
  env.TEST_ADMIN_EMAIL = env.TEST_ADMIN_EMAIL || 'ti-admin@example.com';
  env.WEBHOOK_PATH = `${META_PATH_BASE}/webhooks/instagram`;
  env.WEBHOOK_URL = `${env.MAGNOZY_API_URL}${env.WEBHOOK_PATH}`;
  cached = env;
  return env;
}

/** The META_* values magnozy-be needs, for start-app.js. */
export function magnozyMetaEnv() {
  const env = loadEnv();
  return Object.fromEntries(META_KEYS.map((k) => [k, env[k]]));
}

/** Reads the test copy's own settings file (setup/prepare-env.mjs makes it; pnpm mockgram:start runs that). */
export function readAppEnv({ required = true } = {}) {
  if (existsSync(APP_ENV_PATH)) return parse(readFileSync(APP_ENV_PATH, 'utf8'));
  if (!required) return {};
  throw new Error(`Mockgram's app settings are missing (${APP_ENV_PATH}). Start Mockgram first: pnpm mockgram:start`);
}

/** The key NAMES in the repo's own .env.local (its values are never read here). */
export function repoEnvLocalKeys() {
  const path = join(MAGNOZY_DIR, '.env.local');
  const keys = new Set();
  if (!existsSync(path)) return keys;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Za-z_][\w.-]*)\s*[=:]/.exec(line);
    if (m) keys.add(m[1]);
  }
  return keys;
}

/** The preload that hides the repo's .env.local from the test copy (see hide-env-local.cjs). */
export const HIDE_ENV_LOCAL = join(ROOT, 'hide-env-local.cjs');

/** NODE_OPTIONS with `--require <file>` added once (quoted: the path may have spaces). */
export function withRequire(nodeOptions, file) {
  const flag = `--require "${file}"`;
  const now = String(nodeOptions || '');
  return now.includes(file) ? now : [now, flag].filter(Boolean).join(' ');
}

/**
 * The env for a test-copy process: `base` (usually process.env) + the test copy's settings, and NOTHING of the
 * repo's own .env.local:
 *   - NODE_OPTIONS loads hide-env-local.cjs, so magnozy-be cannot see .env.local at all (no value of it loads);
 *   - every key .env.local names is removed from the inherited env too (a shell may have exported one);
 *   - then the test values: an empty one is left out (magnozy-be refuses some empty values, e.g. SENTRY_DSN).
 *   - NODE_ENV=local (another NODE_ENV would make magnozy-be load more env files).
 */
export function withAppEnv(base = process.env) {
  const want = magnozyTestEnv();
  const out = { ...base };
  for (const k of repoEnvLocalKeys()) delete out[k];
  for (const [k, v] of Object.entries(want)) {
    if (v !== '' && v !== undefined) out[k] = v;
    else delete out[k];
  }
  out.NODE_ENV = 'local';
  out.NODE_OPTIONS = withRequire(out.NODE_OPTIONS, HIDE_ENV_LOCAL);
  return out;
}

/**
 * F34: magnozy-be's cap on wrongly signed Instagram webhooks per IP and minute ON THE TEST COPY
 * (rate-limit-presets.constants.ts:283): 5000 with RATE_LIMIT_RELAXED_CAPS (env-schema.ts:814, default false;
 * .env.local sets it true and magnozyTestEnv keeps it), else 1200 (production: env-schema.ts:2198 forbids relaxed).
 */
export function testCopyUnsignedWebhookCap() {
  const v = String(process.env.RATE_LIMIT_RELAXED_CAPS ?? readAppEnv({ required: false }).RATE_LIMIT_RELAXED_CAPS ?? 'false').trim().toLowerCase();
  return v === 'true' || v === '1' ? 5000 : 1200;
}

/** The same database login, pointed at the test database. */
function withDatabase(url, name) {
  if (!url) return url;
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/** The port of an address (its default when it names none). */
function portOf(url, fallback) {
  try {
    return Number(new URL(url).port || fallback);
  } catch {
    return NaN;
  }
}

/**
 * Everything the test-only magnozy-be gets: the test copy's own settings file (setup/prepare-env.mjs), plus its
 * own port, worker health port, database (TEST_DB_NAME in Mockgram's own Postgres box), Redis key prefix and the
 * fake's META_* values. Use withAppEnv() to start a magnozy-be process with it.
 *
 * Copy database only: every Postgres address must point at the test database in Mockgram's OWN Postgres box
 * (TEST_PG_PORT), and Redis at Mockgram's own Redis box (TEST_REDIS_PORT). Anything else → it refuses, so a
 * test can never reach a real database.
 */
export function magnozyTestEnv() {
  const env = loadEnv();
  const app = readAppEnv();
  const out = {
    ...app,
    ...magnozyMetaEnv(),
    PORT: String(env.TEST_MAGNOZY_PORT),
    WORKER_HEALTH_PORT: String(env.TEST_WORKER_HEALTH_PORT),
    REDIS_KEY_PREFIX: env.TEST_REDIS_KEY_PREFIX,
    // One demo login drives many lanes, so the general API limit is raised to magnozy-be's max (test copy only).
    RATE_LIMIT_MAX: '100000',
    // magnozy-be builds the Meta login return address as <FRONTEND_URL>/callback/meta; the fake's
    // META_REDIRECT_URI is http://localhost:5173/callback/meta.
    FRONTEND_URL: 'http://localhost:5173',
    // Many fake accounts on ONE local worker process: more Instagram intake places and database slots.
    WORKER_CONCURRENCY_INSTAGRAM: '12',
    WORKER_INSTAGRAM_DATABASE_SLOTS: '10',
    // File storage is the local stand-in tools/s3-local.mjs, never a real S3. Dummy keys only.
    S3_ENDPOINT: `http://127.0.0.1:${env.TEST_S3_PORT || 4011}`,
    S3_FORCE_PATH_STYLE: 'true',
    S3_BUCKET: 'ti-local',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY_ID: 'ti-local',
    S3_SECRET_ACCESS_KEY: 'ti-local-secret',
  };
  // Every Postgres address points at the test database.
  for (const [key, value] of Object.entries(app)) {
    if (/^postgres(ql)?:\/\//.test(value)) out[key] = withDatabase(value, env.TEST_DB_NAME);
  }
  // The test copy also knows the local test admin (an @example.com address).
  out.GLOBAL_ADMIN_EMAILS = [app.GLOBAL_ADMIN_EMAILS, env.TEST_ADMIN_EMAIL].filter(Boolean).join(',');
  const problems = copyOnlyProblems(out, env);
  if (problems.length) throw new Error(`Mockgram refuses to use these settings (copy database only):\n  - ${problems.join('\n  - ')}`);
  return out;
}

/** Why these settings could reach something that is not Mockgram's own copy (empty list = safe). */
export function copyOnlyProblems(values, env = loadEnv()) {
  const p = [];
  const pgPort = Number(env.TEST_PG_PORT || 0);
  const redisPort = Number(env.TEST_REDIS_PORT || 0);
  if (!pgPort || !redisPort) p.push('TEST_PG_PORT / TEST_REDIS_PORT are not set in mockgram/.env (start with: pnpm mockgram:start)');
  if (env.TEST_DB_NAME === 'magnozy') p.push('TEST_DB_NAME is magnozy (the normal database)');
  if (!values.DATABASE_URL) p.push('there is no DATABASE_URL');
  const local = (host) => host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]';
  for (const [k, v] of Object.entries(values)) {
    if (typeof v !== 'string') continue;
    if (/^postgres(ql)?:\/\//.test(v)) {
      let u;
      try {
        u = new URL(v);
      } catch {
        p.push(`${k} is not a valid address`);
        continue;
      }
      if (!local(u.hostname)) p.push(`${k} points at host ${u.hostname} (must be localhost)`);
      if (pgPort && portOf(v, 5432) !== pgPort) p.push(`${k} points at port ${portOf(v, 5432)} (must be Mockgram's own Postgres box, port ${pgPort})`);
      if (decodeURIComponent(u.pathname.replace(/^\//, '')) !== env.TEST_DB_NAME) p.push(`${k} points at database ${u.pathname.slice(1)} (must be ${env.TEST_DB_NAME})`);
    }
    if (/^REDIS_[A-Z_]*URL$/.test(k) && v) {
      let u;
      try {
        u = new URL(v);
      } catch {
        p.push(`${k} is not a valid address`);
        continue;
      }
      if (!local(u.hostname)) p.push(`${k} points at host ${u.hostname} (must be localhost)`);
      if (redisPort && portOf(v, 6379) !== redisPort) p.push(`${k} points at port ${portOf(v, 6379)} (must be Mockgram's own Redis box, port ${redisPort})`);
    }
  }
  return p;
}
