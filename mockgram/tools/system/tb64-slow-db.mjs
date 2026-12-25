// TB-64: the TEST database busy for a short time, so meepzo-be's webhook intake cannot write.
// Expect (TB-64): meepzo-be answers 503 with Retry-After: 1, and Meta (the fake, retry on) sends again.
//
// How: one transaction on magnozy_ti takes a SHARE lock on one table (default app.instagram_webhook_events),
// holds it for --sec seconds with pg_sleep, then ROLLS BACK. SHARE mode lets reads go on and makes every
// INSERT/UPDATE/DELETE on that table wait. It writes and changes no row, but it is NOT a plain read-only
// SELECT (a lock blocks meepzo-be's writes), so the rules count it as a database change:
//   it needs the user's yes for "database change" (--db-yes) on top of --yes-i-asked-the-user.
// Only the test database (TEST_DB_NAME, magnozy_ti) is used; the script refuses "meepzo" (the real one).
// The real meepzo-be uses its own database, so a table lock in magnozy_ti does not touch it.
// A plain long read (pg_sleep in a read-only SELECT) would NOT slow meepzo-be, and heavy reads would
// slow the whole Postgres server (the real copy too), so neither is offered.
//
//   node mockgram/tools/system/tb64-slow-db.mjs                         shows the plan, does nothing
//   node mockgram/tools/system/tb64-slow-db.mjs --yes-i-asked-the-user --db-yes [--sec 20] [--table app.instagram_webhook_events]
// Uses Docker: docker exec <MEEPZO_PG_CONTAINER, default magnozy-be-postgres> psql -d magnozy_ti.
import { spawnSync } from 'node:child_process';
import { die, planOrStop, testPlaces } from './common.mjs';

const argv = process.argv.slice(2);
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] != null ? argv[i + 1] : def;
};
const places = testPlaces();
const sec = Math.max(1, Math.min(120, Number(opt('sec', 20)) || 20));
const table = String(opt('table', 'app.instagram_webhook_events'));
if (!/^app\.[a-z_]{1,63}$/.test(table)) die('--table: app.<table name>, letters and _ only.');
const container = process.env.MEEPZO_PG_CONTAINER || 'magnozy-be-postgres';

planOrStop(
  `TB-64 · hold a SHARE lock on ${table} in ${places.db} for ${sec} s`,
  [
    `Needs your yes: database change. One transaction in database "${places.db}" (test copy only): LOCK TABLE ${table} IN SHARE MODE; SELECT pg_sleep(${sec}); ROLLBACK.`,
    'No row is written or changed (ROLLBACK at the end), but meepzo-be\'s writes to that table wait while the lock is held.',
    `lock_timeout 5 s (if the lock cannot be taken fast, it gives up) and statement_timeout ${sec + 30} s (it can never hang).`,
    `Runs through: docker exec ${container} psql -d ${places.db}.`,
    'Expect: webhooks answered 503 + Retry-After: 1 while it lasts; the fake (Meta retry on) sends them again; nothing lost.',
  ],
  argv,
  { extraYes: '--db-yes', extraYesWhy: 'Needs your yes: database change. A table lock is not a plain read-only SELECT. Ask the user, and add --db-yes only after they said yes.' },
);

const sql = [
  `SET lock_timeout = '5s';`,
  `SET statement_timeout = '${(sec + 30) * 1000}';`,
  'BEGIN;',
  `LOCK TABLE ${table} IN SHARE MODE;`,
  `SELECT 'locked', now();`,
  `SELECT pg_sleep(${sec});`,
  'ROLLBACK;',
  `SELECT 'released', now();`,
].join('\n');
const t0 = Date.now();
console.log(`Locking ${table} in ${places.db} for ${sec} s…`);
const r = spawnSync('docker', ['exec', '-i', container, 'sh', '-c', `psql -U "$POSTGRES_USER" -d ${places.db} -At -v ON_ERROR_STOP=1`], { input: sql, encoding: 'utf8' });
if (r.status !== 0) die(`It did not work: ${(r.stderr || r.error?.message || '').trim().split('\n').slice(-3).join(' ')}`);
console.log(r.stdout.trim());
console.log(`\x1b[32mReleased after ${((Date.now() - t0) / 1000).toFixed(1)} s. Nothing was changed (rolled back).\x1b[0m`);
