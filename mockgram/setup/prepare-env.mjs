// Called by setup/start.sh. Writes Mockgram's OWN settings files only (both are not saved in git):
//   1. mockgram/.run/app.env  the test copy's settings: made from magnozy-be's .env.example (so it always has
//      every key the app knows) + safe test values: TEST_MODE on, no real email / Sentry / Stripe / Google /
//      PostHog / S3 keys, local Postgres + Redis in Mockgram's own Docker boxes, new random local keys.
//      The repo's own .env.local is never read for values and never written.
//   2. mockgram/.env          the fake's own file (made by the fake on first use) + the chosen ports
//      and Mockgram's Docker box names (the fake's database tools use `docker exec <box>`).
// Settings it reads: PG_PORT, REDIS_PORT, API_PORT, WORKER_PORT, WEB_PORT, FAKE_PORT, S3_PORT, KIT_NAME.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const MG = dirname(dirname(fileURLToPath(import.meta.url))); // the mockgram folder
const REPO = dirname(MG); // magnozy-be
const MARKER = '# Mockgram test copy only (made by mockgram/setup/prepare-env.mjs). Not saved in git.';
const e = process.env;
const need = (k) => {
  if (!e[k]) throw new Error(`prepare-env: ${k} is not set`);
  return e[k];
};
const PG_PORT = need('PG_PORT');
const REDIS_PORT = need('REDIS_PORT');
const API_PORT = need('API_PORT');
const WORKER_PORT = need('WORKER_PORT');
const WEB_PORT = need('WEB_PORT');
const FAKE_PORT = need('FAKE_PORT');
const S3_PORT = need('S3_PORT');
const KIT_NAME = need('KIT_NAME');
if (KIT_NAME === 'magnozy-be') throw new Error("prepare-env: KIT_NAME magnozy-be is the app's own Docker project; use another name");

/** Sets KEY=value (replaces the line, or adds it at the end). */
function upsert(text, key, value) {
  const re = new RegExp(`^${key}=.*$`, 'm');
  return re.test(text) ? text.replace(re, () => `${key}=${value}`) : `${text.replace(/\n*$/, '\n')}${key}=${value}\n`;
}
/** The raw value of KEY in an env text (undefined when the file does not name it). */
function rawValue(text, key) {
  const m = new RegExp(`^${key}=(.*)$`, 'm').exec(text);
  return m ? m[1] : undefined;
}

// ---- 1. the test copy's settings: .run/app.env --------------------------------------------------------
const example = join(REPO, '.env.example');
if (!existsSync(example)) throw new Error(`prepare-env: ${example} is missing (is mockgram/ inside magnozy-be?)`);
const appEnvPath = join(MG, '.run', 'app.env');
mkdirSync(dirname(appEnvPath), { recursive: true });
const old = existsSync(appEnvPath) ? readFileSync(appEnvPath, 'utf8') : '';
if (old && !old.startsWith(MARKER)) throw new Error(`prepare-env: ${appEnvPath} was not made by Mockgram. Not touching it.`);

let text = `${MARKER}\n# Base: magnozy-be's .env.example, read again at every start. Safe test values are set at the end.\n\n${readFileSync(example, 'utf8')}`;
// A placeholder like `sk_test_...`, `re_...` or `...` is not a real value: left empty (the app then treats it as off).
text = text.replace(/^([A-Z][A-Z0-9_]*)=(\S*\.\.\.)\s*$/gm, '$1=');

// Local random keys: made once on this machine, kept at the next start.
const KEEP = ['JWT_PRIVATE_KEY', 'JWT_PUBLIC_KEY', 'SECRETS_ENCRYPTION_KEY', 'METRICS_SCRAPE_TOKEN', 'OPS_ADMIN_TOKEN'];
if (KEEP.every((k) => rawValue(old, k))) {
  for (const k of KEEP) text = upsert(text, k, rawValue(old, k));
} else {
  const { privateKey, publicKey } = generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  });
  const oneLine = (pem) => pem.replace(/\n/g, '\\n').replace(/\\n$/, '');
  text = upsert(text, 'JWT_PRIVATE_KEY', `"${oneLine(privateKey)}"`);
  text = upsert(text, 'JWT_PUBLIC_KEY', `"${oneLine(publicKey)}"`);
  text = upsert(text, 'SECRETS_ENCRYPTION_KEY', randomBytes(32).toString('hex'));
  text = upsert(text, 'METRICS_SCRAPE_TOKEN', randomBytes(24).toString('hex'));
  text = upsert(text, 'OPS_ADMIN_TOKEN', randomBytes(24).toString('hex'));
  console.log('prepare-env: new local random keys made');
}
// The app's database logins (setup/db-logins.mjs writes them): kept, so the logins keep working.
for (const k of (old.match(/^DATABASE_[A-Z_]*URL=/gm) || []).map((s) => s.slice(0, -1))) text = upsert(text, k, rawValue(old, k));

// Every Postgres address → Mockgram's own Postgres box; Redis → Mockgram's own Redis box.
text = text.replace(/^([A-Z0-9_]+=postgres(?:ql)?:\/\/[^@\s]+@)[^/\s]+\//gm, `$1localhost:${PG_PORT}/`);
text = text.replace(/^(REDIS_[A-Z_]*URL=rediss?:\/\/)(?:[^@/\s]*@)?[^/\s]+/gm, `$1localhost:${REDIS_PORT}`);
text = upsert(text, 'REDIS_URL', `redis://localhost:${REDIS_PORT}`);
// Safe test values, always.
const SAFE = {
  TEST_MODE: 'true',
  DATABASE_SSL_ENABLED: 'false',
  DATABASE_SSL_REJECT_UNAUTHORIZED: 'false',
  // No real email, ever: a fake email key (email counts as "on") + reserved addresses (@example.com) skipped.
  RESEND_API_KEY: 'not-a-real-key-mockgram-sends-no-email',
  EMAIL_FROM_ADDRESS: 'noreply@example.com',
  MAIL_RESERVED_DOMAIN_SKIP_ENABLED: 'true',
  // No error reporting to Sentry, no payments, no Google sign-in, no analytics.
  SENTRY_DSN: '',
  SENTRY_DEBUG: 'false',
  STRIPE_SECRET_KEY: '',
  STRIPE_WEBHOOK_SECRET: '',
  OAUTH_GOOGLE_CLIENT_ID: '',
  OAUTH_GOOGLE_CLIENT_SECRET: '',
  POSTHOG_KEY: '',
  ALLOWED_ORIGINS: `http://localhost:${API_PORT},http://localhost:${WEB_PORT},http://localhost:5173`,
};
for (const [k, v] of Object.entries(SAFE)) text = upsert(text, k, v);
writeFileSync(appEnvPath, text, { mode: 0o600 });
console.log(`prepare-env: ${appEnvPath} → Postgres ${PG_PORT}, Redis ${REDIS_PORT} (Mockgram's own boxes), website ${WEB_PORT}`);

// ---- 2. the fake's own .env ---------------------------------------------------------------------------
const fakeEnv = join(MG, '.env');
// The fake makes its file (random test META values) on first use.
const { loadEnv } = await import(join(MG, 'lib', 'env.js'));
loadEnv();
let f = readFileSync(fakeEnv, 'utf8');
f = upsert(f, 'FAKE_PORT', FAKE_PORT);
f = upsert(f, 'TEST_MAGNOZY_PORT', API_PORT);
f = upsert(f, 'TEST_WORKER_HEALTH_PORT', WORKER_PORT);
f = upsert(f, 'MAGNOZY_API_URL', `http://localhost:${API_PORT}`);
f = upsert(f, 'TEST_S3_PORT', S3_PORT);
f = upsert(f, 'TEST_PG_PORT', PG_PORT);
f = upsert(f, 'TEST_REDIS_PORT', REDIS_PORT);
f = upsert(f, 'MAGNOZY_PG_CONTAINER', `${KIT_NAME}-postgres`);
f = upsert(f, 'MAGNOZY_REDIS_CONTAINER', `${KIT_NAME}-redis`);
writeFileSync(fakeEnv, f, { mode: 0o600 });
console.log(`prepare-env: ${fakeEnv} → fake ${FAKE_PORT}, files ${S3_PORT}, API ${API_PORT}, worker ${WORKER_PORT}, boxes ${KIT_NAME}-*`);
