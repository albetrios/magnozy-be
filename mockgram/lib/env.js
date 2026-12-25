// Reads mockgram/.env. On the first run it makes the file with new random local test values.
// meepzo-be gets the same META_* values from start-meepzo.js, so both sides match.
// An older .env with the INSTAGRAM_* names is moved to the META_* names once (same values).
//
// The fake talks to a test-only copy of meepzo-be (start-meepzo.js): its own port (3100), worker
// health port (9190), database (magnozy_ti) and Redis key prefix. A real meepzo-be on port 3000
// with its own database and real Meta values can keep running next to it, untouched.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes, randomInt } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = dirname(dirname(fileURLToPath(import.meta.url)));
export const ENV_PATH = join(ROOT, '.env');
// MEEPZO_DIR may name another checkout of meepzo-be (e.g. the fix worktree `meepzo-be-fix` of 14 Dec 2026), so the
// test copy can run a fix branch while the real meepzo-be keeps running from `meepzo-be`. Default: `../../Magnozy/magnozy-be` (Magnozy-Test-Lab sits beside the Magnozy folder, 16 Dec 2026).
export const MEEPZO_DIR = process.env.MEEPZO_DIR ? process.env.MEEPZO_DIR : join(ROOT, '..', '..', 'Magnozy', 'magnozy-be');

/** meepzo-be's Meta routes (webhook, deauthorize, data deletion) live under this path. */
export const META_PATH_BASE = '/api/v1/app/social/channel-connections/meta';

/** The META_* values meepzo-be reads, in the order they are written to .env. */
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
    '# start-meepzo.js passes the META_* values to meepzo-be, so both sides match.',
    `META_APP_ID=${v.META_APP_ID}`,
    `META_APP_SECRET=${v.META_APP_SECRET}`,
    `META_CONFIG_ID=${v.META_CONFIG_ID}`,
    `META_REDIRECT_URI=${v.META_REDIRECT_URI}`,
    `META_WEBHOOK_VERIFY_TOKEN=${v.META_WEBHOOK_VERIFY_TOKEN}`,
    '',
    '# Where things run. start-meepzo.js starts a test-only meepzo-be on TEST_MEEPZO_PORT with its own',
    '# database and Redis key prefix, so a real meepzo-be on port 3000 is never touched.',
    `FAKE_PORT=${v.FAKE_PORT}`,
    `TEST_MEEPZO_PORT=${v.TEST_MEEPZO_PORT}`,
    `TEST_WORKER_HEALTH_PORT=${v.TEST_WORKER_HEALTH_PORT}`,
    `TEST_DB_NAME=${v.TEST_DB_NAME}`,
    `TEST_REDIS_KEY_PREFIX=${v.TEST_REDIS_KEY_PREFIX}`,
    `MEEPZO_API_URL=${v.MEEPZO_API_URL}`,
    '',
    "# meepzo-be's own local demo login (from its pnpm db:seed:demo-admin defaults).",
    '# meepzo-be signs in by email code; its TEST_MODE gives the code back, so no password is needed.',
    `DEMO_EMAIL=${v.DEMO_EMAIL}`,
    `DEMO_ORG_SLUG=${v.DEMO_ORG_SLUG}`,
    '',
  ];
  writeFileSync(ENV_PATH, lines.join('\n'), { mode: 0o600 });
}

/** Makes .env on the first run, and moves an older .env to the META_* names (keeping its values). */
function prepareEnvFile() {
  const old = existsSync(ENV_PATH) ? parse(readFileSync(ENV_PATH, 'utf8')) : null;
  if (old && META_KEYS.every((k) => old[k]) && old.TEST_MEEPZO_PORT) return;
  const v = { ...(old || {}) };
  for (const [from, to] of Object.entries(OLD_NAMES)) if (!v[to] && v[from]) v[to] = v[from];
  // meepzo-be needs the app secret and the verify token to be at least 32 characters.
  if (!v.META_APP_ID) v.META_APP_ID = digits(16);
  if (!v.META_APP_SECRET || v.META_APP_SECRET.length < 32) v.META_APP_SECRET = randomBytes(32).toString('hex');
  if (!v.META_CONFIG_ID) v.META_CONFIG_ID = digits(16);
  if (!v.META_REDIRECT_URI) v.META_REDIRECT_URI = 'http://localhost:5173/callback/meta';
  if (!v.META_WEBHOOK_VERIFY_TOKEN || v.META_WEBHOOK_VERIFY_TOKEN.length < 32) v.META_WEBHOOK_VERIFY_TOKEN = randomBytes(24).toString('hex');
  v.FAKE_PORT = v.FAKE_PORT || '4010';
  v.TEST_MEEPZO_PORT = v.TEST_MEEPZO_PORT || '3100';
  v.TEST_WORKER_HEALTH_PORT = v.TEST_WORKER_HEALTH_PORT || '9190';
  v.TEST_DB_NAME = v.TEST_DB_NAME || 'magnozy_ti';
  v.TEST_REDIS_KEY_PREFIX = v.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
  // The old default pointed at the real meepzo-be (3000); the fake now uses the test copy.
  if (!v.MEEPZO_API_URL || /:3000\/?$/.test(v.MEEPZO_API_URL)) v.MEEPZO_API_URL = `http://localhost:${v.TEST_MEEPZO_PORT}`;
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
  env.TEST_MEEPZO_PORT = Number(env.TEST_MEEPZO_PORT || 3100);
  env.TEST_WORKER_HEALTH_PORT = Number(env.TEST_WORKER_HEALTH_PORT || 9190);
  env.TEST_DB_NAME = env.TEST_DB_NAME || 'magnozy_ti';
  env.TEST_REDIS_KEY_PREFIX = env.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
  env.MEEPZO_API_URL = (env.MEEPZO_API_URL || `http://localhost:${env.TEST_MEEPZO_PORT}`).replace(/\/$/, '');
  env.WORKER_HEALTH_URL = `http://127.0.0.1:${env.TEST_WORKER_HEALTH_PORT}/livez`;
  // A local-only admin of the test copy (meepzo-be's own admin routes need one), never the real admin.
  env.TEST_ADMIN_EMAIL = env.TEST_ADMIN_EMAIL || 'ti-admin@example.com';
  env.WEBHOOK_PATH = `${META_PATH_BASE}/webhooks/instagram`;
  env.WEBHOOK_URL = `${env.MEEPZO_API_URL}${env.WEBHOOK_PATH}`;
  cached = env;
  return env;
}

/** The META_* values meepzo-be needs, for start-meepzo.js. */
export function meepzoMetaEnv() {
  const env = loadEnv();
  return Object.fromEntries(META_KEYS.map((k) => [k, env[k]]));
}

/** Reads meepzo-be's .env.local (only to copy its database logins; nothing is written there). */
function readMeepzoEnvLocal() {
  const path = join(MEEPZO_DIR, '.env.local');
  return existsSync(path) ? parse(readFileSync(path, 'utf8')) : {};
}

/**
 * F34: meepzo-be's cap on wrongly signed Instagram webhooks per IP and minute ON THE TEST COPY
 * (rate-limit-presets.constants.ts:283): 5000 with RATE_LIMIT_RELAXED_CAPS (env-schema.ts:814, default false;
 * .env.local sets it true and meepzoTestEnv keeps it), else 1200 (production: env-schema.ts:2198 forbids relaxed).
 */
export function testCopyUnsignedWebhookCap() {
  const v = String(process.env.RATE_LIMIT_RELAXED_CAPS ?? readMeepzoEnvLocal().RATE_LIMIT_RELAXED_CAPS ?? 'false').trim().toLowerCase();
  return v === 'true' || v === '1' ? 5000 : 1200;
}

/** The same database login, pointed at the test database. */
function withDatabase(url, name) {
  if (!url) return url;
  const u = new URL(url);
  u.pathname = `/${name}`;
  return u.toString();
}

/**
 * Everything the test-only meepzo-be gets on top of its .env.local: its own port, worker health
 * port, database (same Postgres, same logins, database TEST_DB_NAME), Redis key prefix, and the
 * fake's META_* values. Shell values win over .env.local in meepzo-be, so its file is not changed.
 */
export function meepzoTestEnv() {
  const env = loadEnv();
  const local = readMeepzoEnvLocal();
  const out = {
    ...meepzoMetaEnv(),
    PORT: String(env.TEST_MEEPZO_PORT),
    WORKER_HEALTH_PORT: String(env.TEST_WORKER_HEALTH_PORT),
    REDIS_KEY_PREFIX: env.TEST_REDIS_KEY_PREFIX,
    // Overnight run 2026-12-03: one demo login drives 12+ lanes, so the general API limit (RATE_LIMIT_MAX,
    // 100 a minute in .env.local) is raised to meepzo-be's max for the test copy only (env-schema.ts:890).
    RATE_LIMIT_MAX: '100000',
    // 14 Dec 2026: meepzo-be main (a82e9ec4) builds the Meta login return address as <FRONTEND_URL>/callback/meta and no
    // longer reads META_REDIRECT_URI. The real copy's .env.local now has the tunnel link there, so the test copy pins
    // its own: the fake's META_REDIRECT_URI is http://localhost:5173/callback/meta.
    FRONTEND_URL: 'http://localhost:5173',
    // Overnight run 2026-12-04: 12 big bulk lanes on ONE local worker process. More Instagram intake places and
    // database slots for the test copy only (env-schema.ts:1156, :1184; production runs more worker processes instead).
    WORKER_CONCURRENCY_INSTAGRAM: '12',
    WORKER_INSTAGRAM_DATABASE_SLOTS: '10',
    // F25 (5 Dec): the test copy's file storage is the local stand-in tools/s3-local.mjs (127.0.0.1:4011), never
    // the S3 of .env.local (placeholder bucket + real keys: every inbound-file-copy called real AWS and failed, and
    // meepzo-be's re-adds of those copies starved webhook intake). Dummy keys, so real keys are never used here.
    // meepzo-be: env-schema.ts:1140 S3_ENDPOINT, :1146 S3_FORCE_PATH_STYLE; s3-client-config.util.ts.
    S3_ENDPOINT: `http://127.0.0.1:${env.TEST_S3_PORT || 4011}`,
    S3_FORCE_PATH_STYLE: 'true',
    S3_BUCKET: 'ti-local',
    S3_REGION: 'us-east-1',
    S3_ACCESS_KEY_ID: 'ti-local',
    S3_SECRET_ACCESS_KEY: 'ti-local-secret',
  };
  // Every Postgres address in .env.local (DATABASE_URL, _MIGRATION_, _MAINTENANCE_, _OPERATOR_, …)
  // points at the test database, so no meepzo-be command started from here can reach the real one.
  for (const [key, value] of Object.entries(local)) {
    if (/^postgres(ql)?:\/\//.test(value)) out[key] = withDatabase(value, env.TEST_DB_NAME);
  }
  // The test copy also knows the local test admin (the list from .env.local is kept as it is).
  out.GLOBAL_ADMIN_EMAILS = [local.GLOBAL_ADMIN_EMAILS, env.TEST_ADMIN_EMAIL].filter(Boolean).join(',');
  if (!out.DATABASE_URL) throw new Error(`meepzo-be's .env.local has no DATABASE_URL (looked in ${join(MEEPZO_DIR, '.env.local')})`);
  return out;
}
