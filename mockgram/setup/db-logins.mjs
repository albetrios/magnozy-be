// Called by setup/start.sh, in the magnozy-be repo root, as:  pnpm exec tsx mockgram/setup/db-logins.mjs
// Makes the test database the way magnozy-be's own setup does (create → migrate → logins → seed),
// but ONLY in Mockgram's own Postgres box (the copy database), never in another Postgres:
//   1. create + migrate the test database (the migrations create the app's roles NOLOGIN)
//   2. turns on the app's database logins (magnozy_be_app, _maintenance, _operator) with
//      `docker exec <KIT_NAME>-postgres psql`, so it can never reach another Postgres,
//      and writes their addresses into Mockgram's own settings file (mockgram/.run/app.env).
//   3. the minimal seed + the sending state. These log in as the app's roles, so they must come
//      after step 2 (else a start after "stop --wipe" fails: the new database has no logins yet).
// Why not magnozy-be's `pnpm db:migrate`: its logins step always connects to localhost:5432,
// which may be your normal Postgres. Here the role list and the SQL come from magnozy-be's
// own tooling/dev/local-database-logins.ts, only the place is Mockgram's box.
// The repo's own .env.local is never written; its values are never used (lib/env.js withAppEnv).
// Settings: MAGNOZY_DIR (the repo), KIT_DIR (the mockgram folder), KIT_NAME, PG_PORT.
import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const load = (path) => import(pathToFileURL(path).href);

const { MAGNOZY_DIR, KIT_DIR, KIT_NAME, PG_PORT } = process.env;
if (!MAGNOZY_DIR || !KIT_DIR || !KIT_NAME || !PG_PORT) throw new Error('db-logins: MAGNOZY_DIR, KIT_DIR, KIT_NAME and PG_PORT are needed');
const box = `${KIT_NAME}-postgres`;
if (box === 'magnozy-be-postgres') throw new Error('db-logins: refusing magnozy-be\'s own box; use a Mockgram box name');

// ---- 1. the test database: create + migrate (same settings as mockgram/start-app.js) ----
// This process loads magnozy-be's code too: hide the repo's .env.local from it first (hide-env-local.cjs).
createRequire(import.meta.url)(join(KIT_DIR, 'hide-env-local.cjs'));
const { withAppEnv, APP_ENV_PATH } = await load(join(KIT_DIR, 'lib', 'env.js'));
const useAppEnv = () => {
  const next = withAppEnv(process.env);
  for (const k of Object.keys(process.env)) if (!(k in next)) delete process.env[k];
  Object.assign(process.env, next);
};
useAppEnv();
await load(join(MAGNOZY_DIR, 'src/shared/config/load-env-files.ts'));
const { prepareDatabase } = await load(join(MAGNOZY_DIR, 'src/scripts/ops/db-prepare.ts'));
const prepare = (seed) =>
  prepareDatabase({ seed, reset: false, enableLocalLogins: false, log: (line) => process.stdout.write(`  ${line}\n`) });
// The sending state step logs in as the app: it waits for step 3 (left out here by hiding its setting).
const sendingId = process.env.SENDING_ENVIRONMENT_ID;
delete process.env.SENDING_ENVIRONMENT_ID;
await prepare('none');
if (sendingId !== undefined) process.env.SENDING_ENVIRONMENT_ID = sendingId;

// ---- 2. the logins, in the kit's box only ----
const logins = await load(join(MAGNOZY_DIR, 'tooling/dev/local-database-logins.ts'));
const roles = logins.localDatabase().logins; // the role list only; its fixed 5432 address is not used
const superuserUrl = `postgresql://magnozy:magnozy@localhost:${PG_PORT}/magnozy`;
const envLocal = readFileSync(APP_ENV_PATH, 'utf8');
const planned = logins.planLocalDatabaseLogins({ envLocal, environment: {}, superuserUrl, logins: roles });
for (const login of planned) {
  const r = spawnSync('docker', ['exec', '-i', box, 'psql', '-U', 'magnozy', '-d', 'magnozy', '-v', 'ON_ERROR_STOP=1', '-q'], {
    input: `${logins.alterRoleStatement(login)};\n`,
    encoding: 'utf8',
  });
  if (r.status !== 0) throw new Error(`db-logins: could not turn on ${login.role} in ${box}: ${(r.stderr || '').trim()}`);
}
writeFileSync(APP_ENV_PATH, logins.applyLocalDatabaseLogins({ envLocal, superuserUrl, planned }), { mode: 0o600 });
console.log(`  logins on in ${box}: ${planned.map((p) => `${p.role} (${p.passwordSource})`).join(', ')}`);

// ---- 3. the minimal seed (permissions, plans) + the sending state, now that the logins work ----
// Read the addresses again from the settings file just written, so the seed logs in the way the app will.
useAppEnv();
await prepare('minimal');
process.exit(0);
