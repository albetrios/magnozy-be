// Called by setup/start.sh. Writes the settings files of the kit's OWN copies only:
//   1. <MEEPZO_DIR>/.env.local  made from setup/be.env.example, with new random keys (first time only)
//      and the chosen Postgres / Redis / website ports. Refuses a .env.local that the kit did not make,
//      so a normal working copy of magnozy-be (with real keys) is never overwritten.
//   2. mockgram/.env      the fake's own file (made by the fake on first use) + the chosen ports
//      and the kit's Docker box names (the fake's database tools use `docker exec <box>`).
// Settings it reads: MEEPZO_DIR, PG_PORT, REDIS_PORT, API_PORT, WORKER_PORT, WEB_PORT, FAKE_PORT,
// S3_PORT, KIT_NAME.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = dirname(dirname(fileURLToPath(import.meta.url)));
const MARKER = 'QA TEST KIT only (branch mockgram-test-kit)';
const OLD_MARKER = 'QA TEST KIT only (branch magnozy-test-kit)'; // copies made by the kit's first branch
const e = process.env;
const need = (k) => {
  if (!e[k]) throw new Error(`prepare-env: ${k} is not set`);
  return e[k];
};
const BE = need('MEEPZO_DIR');
const PG_PORT = need('PG_PORT');
const REDIS_PORT = need('REDIS_PORT');
const API_PORT = need('API_PORT');
const WORKER_PORT = need('WORKER_PORT');
const WEB_PORT = need('WEB_PORT');
const FAKE_PORT = need('FAKE_PORT');
const S3_PORT = need('S3_PORT');
const KIT_NAME = need('KIT_NAME');

/** Sets KEY=value (replaces the line, or adds it at the end). */
function upsert(text, key, value) {
  const re = new RegExp(`^${key}=.*$`, 'm');
  return re.test(text) ? text.replace(re, () => `${key}=${value}`) : `${text.replace(/\n*$/, '\n')}${key}=${value}\n`;
}

// ---- 1. magnozy-be copy: .env.local -------------------------------------------------------------
const envLocal = join(BE, '.env.local');
let text;
if (existsSync(envLocal)) {
  text = readFileSync(envLocal, 'utf8');
  if (!text.includes(MARKER) && !text.includes(OLD_MARKER)) {
    console.error(`prepare-env: ${envLocal} was not made by the test kit. Not touching it.`);
    console.error('  Use another APPS_DIR for the kit (the default is the qa-apps folder next to the kit).');
    process.exit(1);
  }
} else {
  text = readFileSync(join(KIT, 'setup', 'be.env.example'), 'utf8');
  // New random keys, made here, written only to this copy (same way as magnozy-be's setup-local.ts).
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
  console.log(`prepare-env: made ${envLocal} (new random keys)`);
}
// Every Postgres address → the kit's Postgres port; Redis → the kit's Redis port.
text = text.replace(/^([A-Z0-9_]+=postgres(?:ql)?:\/\/[^@\s]+@)(localhost|127\.0\.0\.1):\d+\//gm, `$1localhost:${PG_PORT}/`);
text = upsert(text, 'REDIS_URL', `redis://localhost:${REDIS_PORT}`);
// Always kept on for the kit: test mode, and plain (no SSL) connections to the local Postgres.
text = upsert(text, 'TEST_MODE', 'true');
text = upsert(text, 'DATABASE_SSL_ENABLED', 'false');
text = upsert(text, 'DATABASE_SSL_REJECT_UNAUTHORIZED', 'false');
// No real email, ever: a fake email key (email counts as "on") + reserved addresses (@example.com) skipped.
text = upsert(text, 'RESEND_API_KEY', 'not-a-real-key-the-kit-sends-no-email');
text = upsert(text, 'EMAIL_FROM_ADDRESS', 'noreply@example.com');
text = upsert(text, 'MAIL_RESERVED_DOMAIN_SKIP_ENABLED', 'true');
text = upsert(text, 'ALLOWED_ORIGINS', `http://localhost:${API_PORT},http://localhost:${WEB_PORT},http://localhost:5173`);
writeFileSync(envLocal, text, { mode: 0o600 });
console.log(`prepare-env: ${envLocal} → Postgres ${PG_PORT}, Redis ${REDIS_PORT}, website ${WEB_PORT}`);

// ---- 2. the fake's own .env ---------------------------------------------------------------------
const fakeEnv = join(KIT, 'mockgram', '.env');
// The fake makes its file (random test META values) on first use.
const { loadEnv } = await import(join(KIT, 'mockgram', 'lib', 'env.js'));
loadEnv();
let f = readFileSync(fakeEnv, 'utf8');
f = upsert(f, 'FAKE_PORT', FAKE_PORT);
f = upsert(f, 'TEST_MEEPZO_PORT', API_PORT);
f = upsert(f, 'TEST_WORKER_HEALTH_PORT', WORKER_PORT);
f = upsert(f, 'MEEPZO_API_URL', `http://localhost:${API_PORT}`);
f = upsert(f, 'TEST_S3_PORT', S3_PORT);
f = upsert(f, 'MEEPZO_PG_CONTAINER', `${KIT_NAME}-postgres`);
f = upsert(f, 'MEEPZO_REDIS_CONTAINER', `${KIT_NAME}-redis`);
writeFileSync(fakeEnv, f, { mode: 0o600 });
console.log(`prepare-env: ${fakeEnv} → fake ${FAKE_PORT}, files ${S3_PORT}, API ${API_PORT}, worker ${WORKER_PORT}, boxes ${KIT_NAME}-*`);
