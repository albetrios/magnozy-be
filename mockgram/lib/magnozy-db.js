// Time tools on magnozy-be's TEST database (magnozy_ti): move one person's stored times back (as if time
// passed for her), move the account's times back (new-account limit, hour counts), give a person an
// email or phone, and read a person's times. Never the real database "magnozy", never port 3000.
//
// How: psql inside magnozy-be's Postgres container (docker exec), like readOnlySql in lib/shared.js,
// but in one BEGIN … COMMIT with a statement limit and a lock limit. writeSql takes only UPDATE, INSERT
// or SELECT (WITH … UPDATE too) on a short list of tables. No route sends free SQL: lib/routes/people.js
// calls only moveTimesBack, moveAccountTimesBack, setContactFields and readPerson.
//
// What moves (read from magnozy-be's source, 14 Dec 2026; paths under src/domains/app/sub-domains/):
// see PERSON_TABLES and ACCOUNT_GROUPS below — each column, its groups and the rule that reads it.
// NOT moved (on purpose):
//  - split keys (partition keys, part of primary/foreign keys): automation_runs.started_at,
//    instagram_outgoing_messages.automation_run_started_at, automation_run_events.automation_run_started_at,
//    automation_comment_logs.created_at, instagram_comments.commented_at, instagram_conversation_messages.sent_at,
//    instagram_webhook_events.created_at (the 6-hour owner-quiet rule and the 20-a-minute flood rule read it:
//    instagram-webhook/workers/instagram-webhook-intake.processor.ts:498);
//  - Redis: gate 1's one-hour list per account and count group (instagram-sending/instagram-send-gate.service.ts:235-257),
//    locks and caches. BullMQ tickets are not moved HERE: a waiting slow/reply/broadcast message with a moved
//    not_before wakes its lane through the repair duty within about 1–2 minutes
//    (instagram-sending/instagram-sending-repair.repository.ts:237-279), but a FAST-lane message keeps its delayed
//    job in instagram-send-fast and the repair counts that job as present (:286-316, queues/instagram-send-fast.queue.ts:141-148),
//    so POST /test/magnozy/move-time brings those jobs to the new not_before itself (lib/move-time-jobs.js).
// magnozy-be has no daily sending limit (DAY_LIMIT_ENABLED = false, instagram-sending/instagram-sending.constants.ts:31).
// Its "day" is the team's time zone: tenancy.organizations.timezone (default Asia/Kolkata).
import { spawn } from 'node:child_process';
import { ActionError } from './actions.js';
import { bindSql, readOnlySql, sqlLiteral, testDbContainer } from './shared.js';

const MINUTE_S = 60;
const HOUR_S = 3600;
const DAY_S = 86_400;
const MAX_DAYS = 400;

/** The shift in one transaction: set once with set_config, read by every UPDATE. */
const SHIFT = "make_interval(secs => current_setting('magnozy_test.shift_s')::float8)";

/* ------------------------------------------------------------------ */
/* What moves for one person                                           */
/* ------------------------------------------------------------------ */

/** The person groups a caller may pick ('all' = every one). */
export const PERSON_GROUPS = ['window', 'opening', 'messages', 'runs', 'comments', 'limits', 'broadcast', 'conversation', 'contact'];

/**
 * Every table and time column moved for one person, with the groups that move it.
 * future: a planned time (not counted for to: 'before_midnight').
 * rows(t, target): the SQL condition "rows of the people in target" (target = SELECT organization_id, contact_id).
 */
export const PERSON_TABLES = [
  {
    table: 'app.contact_activities',
    rows: (t, target) => `(${t}.organization_id, ${t}.contact_id) IN (${target})`,
    columns: [
      // 24-hour chat window (24 h − 15 min): contact/contact-chat-window.util.ts:18, contact/contact.constants.ts:161;
      // read by the fast lane (instagram-sending/instagram-fast-lane.service.ts:153), slow lane (…slow-lane.service.ts:360),
      // broadcast lane (…broadcast-lane.service.ts:276), runs (automation/automation-run/automation-run.service.ts:391).
      { name: 'last_direct_message_received_at', groups: ['window'] },
      // Click-to-Direct ad window (7 days − 15 min): contact/contact-chat-window.util.ts:21, contact/contact.constants.ts:173.
      { name: 'ad_conversation_started_at', groups: ['window'] },
      // "Last active" (list sort, segments): no sending rule.
      { name: 'last_message_received_at', groups: ['window'] },
      { name: 'first_message_at', groups: ['window'] },
      { name: 'last_story_activity_at', groups: ['window'] },
      // Segment "commented in the last N days".
      { name: 'last_comment_at', groups: ['comments'] },
      // One opening DM per person per 24 h (D8): instagram-sending/instagram-slow-lane.service.ts:369-372.
      { name: 'last_opening_message_at', groups: ['opening'] },
      { name: 'last_message_sent_at', groups: ['messages'] },
      // One broadcast per person per 24 h: instagram-sending/instagram-broadcast-lane.service.ts:284-291;
      // segment cooldown: broadcast/broadcast-segment/broadcast-segment-condition.repository.ts:781.
      { name: 'last_broadcast_at', groups: ['broadcast'] },
    ],
  },
  {
    table: 'app.instagram_outgoing_messages',
    rows: (t, target) => `(${t}.organization_id, ${t}.contact_id) IN (${target})`,
    columns: [
      // A waiting message goes at not_before: the 24-hour person rule delays it to last opening + 24 h
      // (instagram-slow-lane.service.ts:377), the nudge (60 min, automation-run.service.ts:3582), list waits
      // (automation-run.service.ts:2843), hello waits; the repair wakes it once due (sending-repair.repository.ts:237-279, :295-320).
      { name: 'not_before', groups: ['messages', 'opening', 'limits'], future: true },
      // The 7-day clock: private reply until comment + 7 days − 30 min (instagram-slow-lane.service.ts:337,
      // instagram-fast-lane.service.ts:197); public reply / hide until + 7 days; "new" comment under 60 min
      // (instagram-slow-lane.service.ts:198); urgent under 12 h left (:306).
      { name: 'trigger_occurred_at', groups: ['messages', 'comments', 'runs'] },
      { name: 'sending_at', groups: ['messages', 'limits'] },
      // Her hour limit (60 a hour): sent_at > now() − 1 hour,
      // instagram-sending/instagram-outgoing-message/instagram-outgoing-message.repository.ts:823-842.
      { name: 'sent_at', groups: ['messages', 'limits'] },
      { name: 'owner_retry_at', groups: ['messages'] },
      { name: 'created_at', groups: ['messages'] },
      { name: 'updated_at', groups: ['messages'] },
    ],
  },
  {
    table: 'app.automation_runs',
    rows: (t, target) => `(${t}.organization_id, ${t}.contact_id) IN (${target})`,
    columns: [
      // The run's 7-day clock (D9), copied into each message's trigger_occurred_at (automation-run.service.ts:3052).
      // Both trigger_occurred_at columns move together (any of runs, messages, comments).
      { name: 'trigger_occurred_at', groups: ['runs', 'comments', 'messages'] },
      // direct_message_sent_at and waiting_since_at move together (automation-run.service.ts:3316 compares them).
      { name: 'direct_message_sent_at', groups: ['runs'] },
      { name: 'last_step_at', groups: ['runs'] },
      // A run waits at most 7 days, then the hourly check cancels it wait_expired:
      // automation/automation-run/automation-run.repository.ts:91-98, automation-run.service.ts:1303.
      { name: 'waiting_since_at', groups: ['runs'] },
      { name: 'completed_at', groups: ['runs'] },
      { name: 'failed_at', groups: ['runs'] },
      { name: 'cancelled_at', groups: ['runs'] },
      { name: 'created_at', groups: ['runs'] },
      { name: 'updated_at', groups: ['runs'] },
    ],
  },
  {
    table: 'app.automation_run_events',
    rows: (t, target) =>
      `(${t}.organization_id, ${t}.automation_run_id, ${t}.automation_run_started_at) IN (SELECT r.organization_id, r.id, r.started_at FROM app.automation_runs r WHERE (r.organization_id, r.contact_id) IN (${target}))`,
    // "When it happened" in the outcomes: no rule.
    columns: [{ name: 'created_at', groups: ['runs'] }],
  },
  {
    table: 'app.automation_comment_logs',
    rows: (t, target) => `(${t}.organization_id, ${t}.contact_id) IN (${target})`,
    // The comment log's step times (what happened; segments read button_clicked_at). created_at is its split key
    // and updated_at must stay ≥ it, so both stay.
    columns: ['comment_occurred_at', 'public_reply_at', 'opening_dm_at', 'button_clicked_at', 'follow_at', 'follow_confirmed_at', 'email_at', 'phone_at', 'messages_at', 'hidden_at', 'error_at'].map((name) => ({ name, groups: ['comments'] })),
  },
  {
    table: 'app.instagram_conversations',
    rows: (t, target) => `(${t}.organization_id, ${t}.contact_id) IN (${target})`,
    columns: [
      // A taken chat is given back after 24 h with no team message:
      // instagram-conversation/instagram-conversation-upkeep.repository.ts:42-46 (taken_at, last_team_message_at, updated_at).
      { name: 'taken_at', groups: ['conversation'] },
      { name: 'last_team_message_at', groups: ['conversation'] },
      { name: 'snoozed_until', groups: ['conversation'], future: true },
      { name: 'last_read_at', groups: ['conversation'] },
      { name: 'last_message_at', groups: ['conversation'] },
      { name: 'first_response_at', groups: ['conversation'] },
      { name: 'last_response_at', groups: ['conversation'] },
      { name: 'created_at', groups: ['conversation'] },
      { name: 'updated_at', groups: ['conversation'] },
    ],
  },
  {
    table: 'app.contacts',
    rows: (t, target) => `(${t}.organization_id, ${t}.id) IN (${target})`,
    // Shown times only (no rule reads their age). created_at / updated_at stay.
    columns: ['first_seen_at', 'follow_checked_at', 'email_collected_at', 'phone_collected_at', 'opted_out_at', 'automations_off_at'].map((name) => ({ name, groups: ['contact'] })),
  },
];

/* ------------------------------------------------------------------ */
/* What moves for one account                                          */
/* ------------------------------------------------------------------ */

/** The account groups a caller may pick ('all' = every one). */
export const ACCOUNT_GROUPS = ['new_account', 'limits'];

/** The tables writeSql may change. */
const WRITABLE_TABLES = new Set([...PERSON_TABLES.map((x) => x.table), 'app.channel_accounts', 'app.instagram_send_minute_counts', 'app.instagram_send_lanes']);

/* ------------------------------------------------------------------ */
/* Guards                                                              */
/* ------------------------------------------------------------------ */

const BANNED_WORDS = /\b(delete|merge|drop|alter|create|truncate|grant|revoke|copy|call|vacuum|reindex|cluster|refresh|lock|listen|notify|reset|begin|commit|rollback|savepoint|prepare|execute|discard|import)\b/i;
// Functions that act on the server (set_config is allowed only for magnozy_test.* names, checked apart).
const SIDE_EFFECT_FNS = /\b(pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|pg_sleep\w*|lo_\w+|pg_read_\w+|pg_ls_\w+|pg_stat_reset\w*|dblink\w*|pg_advisory\w*|nextval|setval|pg_notify|txid_\w+|pg_switch_wal|pg_create_\w+|pg_drop_\w+|pg_file_\w+|pg_logical_\w+|query_to_xml\w*)\s*\(/i;
/** The SQL without its quoted texts and comments (to look for words safely). */
const stripLiterals = (sql) => sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, '""').replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');

/**
 * Checks the env points at the test copy. Returns null when fine, else the reason.
 * Refused: no TEST_DB_NAME, a name that is not plain, "magnozy"; MAGNOZY_API_URL missing or on port 3000.
 */
export function envRefusal(env) {
  const dbName = String(env?.TEST_DB_NAME ?? '').trim();
  if (!dbName) return 'Refused: TEST_DB_NAME is empty (it must name the test database, magnozy_ti).';
  if (!/^[a-z0-9_]+$/.test(dbName)) return `Refused: database "${dbName}" is not a plain name.`;
  if (dbName === 'magnozy') return 'Refused: "magnozy" is the REAL database. Only the test database (magnozy_ti) may be changed.';
  // Only a test database name (magnozy_ti, or another name that ends in _ti) may be written.
  if (!/_ti$/.test(dbName)) return `Refused: database "${dbName}" is not a test database (its name must end in _ti, like magnozy_ti).`;
  const api = String(env?.MAGNOZY_API_URL ?? '').trim();
  if (!api) return 'Refused: MAGNOZY_API_URL is empty (it must point at the test copy on port 3100).';
  let url;
  try {
    url = new URL(api);
  } catch {
    return `Refused: MAGNOZY_API_URL "${api}" is not a web address.`;
  }
  if (url.port === '3000') return `Refused: MAGNOZY_API_URL (${api}) uses port 3000, the REAL magnozy-be.`;
  if (Number(env?.TEST_MAGNOZY_PORT) === 3000) return 'Refused: TEST_MAGNOZY_PORT is 3000, the REAL magnozy-be.';
  return null;
}

/**
 * Checks one write statement. Throws with a simple reason if not allowed. Returns it without a last ";".
 * Allowed: one UPDATE, INSERT, SELECT or WITH statement; UPDATE / INSERT only on WRITABLE_TABLES.
 */
export function guardWrite(sql) {
  const s = String(sql || '').trim().replace(/;\s*$/, '');
  const bare = stripLiterals(s).trim();
  if (!/^(update|insert|select|with)\b/i.test(bare)) throw new Error('Only UPDATE, INSERT or SELECT statements are allowed.');
  if (bare.includes(';')) throw new Error('One statement at a time.');
  const w = BANNED_WORDS.exec(bare);
  if (w) throw new Error(`The word "${w[1]}" is not allowed here.`);
  const f = SIDE_EFFECT_FNS.exec(bare);
  if (f) throw new Error(`The function "${f[1]}" is not allowed here.`);
  for (const m of s.matchAll(/set_config\s*\(\s*([^,)]*)/gi)) {
    if (!/^'magnozy_test\.[a-z_]+'$/.test(m[1].trim())) throw new Error('set_config is allowed only for magnozy_test.* names.');
  }
  for (const m of bare.matchAll(/\bupdate\s+(?:only\s+)?([a-z_][a-z0-9_.]*)/gi)) {
    if (/^set$/i.test(m[1])) continue; // ON CONFLICT … DO UPDATE SET
    if (!WRITABLE_TABLES.has(m[1].toLowerCase())) throw new Error(`UPDATE of ${m[1]} is not allowed.`);
  }
  for (const m of bare.matchAll(/\binsert\s+into\s+([a-z_][a-z0-9_.]*)/gi)) {
    if (!WRITABLE_TABLES.has(m[1].toLowerCase())) throw new Error(`INSERT into ${m[1]} is not allowed.`);
  }
  return s;
}

/* ------------------------------------------------------------------ */
/* writeSql                                                            */
/* ------------------------------------------------------------------ */

/** Reads the result lines: each line that starts with "@@" is one JSON answer. */
function parseResults(out) {
  const results = [];
  for (const line of String(out ?? '').split('\n')) {
    if (!line.startsWith('@@')) continue;
    try {
      results.push(JSON.parse(line.slice(2)));
    } catch {
      results.push({ unreadable: line.slice(0, 300) });
    }
  }
  return results;
}

/**
 * Runs write statements on the test database (magnozy_ti) in ONE transaction: BEGIN, a statement limit
 * (statementTimeoutMs, default 20 s, 1–120 s), a lock limit (5 s), a check that psql is really on the test
 * database, the statements, COMMIT. Any error rolls everything back. sql: one statement or a list; params
 * fill $1, $2, … as literals. A statement that should show something prints one line '@@' || json.
 * dryRun: true gives the exact psql input back and runs nothing.
 * The whole transaction has a limit too (transactionTimeoutMs, default statement limit + 10 s), set by Postgres 17's
 * transaction_timeout: past it Postgres ends the session and nothing is saved. The local wait (timeoutMs) is 15 s
 * longer, so a local give-up never races a COMMIT that is still running.
 * Returns { ok, results, sql } or { error, sql }.
 */
export async function writeSql(sql, params = [], { env, statementTimeoutMs = 20_000, transactionTimeoutMs, timeoutMs, dryRun = false } = {}) {
  const refusal = envRefusal(env);
  if (refusal) return { error: refusal, refused: true };
  const list = Array.isArray(sql) ? sql : [sql];
  if (!list.length) return { error: 'No statement.' };
  let statements;
  try {
    statements = list.map((s) => guardWrite(bindSql(s, params)));
  } catch (error) {
    return { error: error.message, refused: true, sql: list.join(';\n') };
  }
  const stmtMs = Math.round(Number(statementTimeoutMs));
  if (!Number.isFinite(stmtMs) || stmtMs < 1000 || stmtMs > 120_000) return { error: `statementTimeoutMs must be 1000–120000 (got ${statementTimeoutMs}).` };
  const txMs = Math.round(Number(transactionTimeoutMs ?? stmtMs + 10_000));
  if (!Number.isFinite(txMs) || txMs < stmtMs || txMs > 300_000) return { error: `transactionTimeoutMs must be ${stmtMs}–300000 (got ${transactionTimeoutMs}).` };
  const waitMs = Math.max(Number(timeoutMs) || 0, txMs + 15_000);
  const dbName = String(env.TEST_DB_NAME).trim();
  const input = [
    `-- psql runs with PGOPTIONS='-c transaction_timeout=${txMs}': past ${Math.round(txMs / 1000)} s Postgres ends it and nothing is saved.`,
    'BEGIN;',
    `SET LOCAL statement_timeout = '${stmtMs}ms';`,
    "SET LOCAL lock_timeout = '5000ms';",
    // Division by zero (and so no COMMIT) unless psql is on the test database.
    `SELECT 1 / (current_database() = ${sqlLiteral(dbName)})::int AS test_database_check;`,
    ...statements.map((s) => `${s};`),
    'COMMIT;',
    '',
  ].join('\n');
  if (dryRun) return { ok: true, dry_run: true, database: dbName, sql: input };
  const box = testDbContainer(env);
  if (box.error) return { error: box.error, sql: input };
  const { container } = box;
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    let timer = null;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ...r, sql: input });
    };
    let child;
    try {
      child = spawn('docker', ['exec', '-i', '-e', `PGOPTIONS=-c transaction_timeout=${txMs}`, container, 'sh', '-c', `psql -U "$POSTGRES_USER" -d ${dbName} -q -At -v ON_ERROR_STOP=1`], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      return finish({ error: `docker did not start: ${error.message}` });
    }
    timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ error: `no answer from Postgres in ${Math.round(waitMs / 1000)} s. Postgres ends a transaction after ${Math.round(txMs / 1000)} s without saving, but it may have finished just before: check GET /test/magnozy/person before you try again`, unknown: true });
    }, waitMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => finish({ error: `docker: ${e.message}` }));
    child.on('close', (code) => {
      if (code !== 0) return finish({ error: `${(err || `psql ended with ${code}`).trim().split('\n').slice(-2).join(' ')} (nothing was saved)` });
      finish({ ok: true, results: parseResults(out) });
    });
    child.stdin.on('error', () => {}); // docker may end before reading (the close handler answers)
    child.stdin.end(input);
  });
}

/* ------------------------------------------------------------------ */
/* Helpers for the high-level functions                                */
/* ------------------------------------------------------------------ */

const isDigits = (v) => /^\d{1,64}$/.test(String(v ?? ''));

/** Throws the env refusal as a 403. */
function needTestEnv(env) {
  const refusal = envRefusal(env);
  if (refusal) throw new ActionError(refusal, 403);
}

/** A failed psql run as a clear error (503 when Postgres could not be reached). */
function dbError(r, what) {
  const reach = /docker|daemon|no answer|No such container|is not running|connect|ENOENT|socket/i.test(r.error || '');
  const hint = reach ? ' Is Docker (OrbStack) running, with magnozy-be\'s Postgres container up?' : '';
  return new ActionError(`${what}: ${r.error}${hint}`, reach ? 503 : 500);
}

/** One amount as seconds: exactly one of minutes, hours or days (> 0, at most 400 days). */
export function amountSeconds({ minutes, hours, days } = {}) {
  const given = [
    ['minutes', minutes, MINUTE_S],
    ['hours', hours, HOUR_S],
    ['days', days, DAY_S],
  ].filter(([, v]) => v !== undefined && v !== null && v !== '');
  if (given.length !== 1) throw new ActionError('Give exactly one of minutes, hours or days.');
  const [name, v, unit] = given[0];
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new ActionError(`${name} must be a number above 0.`);
  const s = n * unit;
  if (s > MAX_DAYS * DAY_S) throw new ActionError(`At most ${MAX_DAYS} days at a time.`);
  return s;
}

/** The groups asked for (a list or "a,b"), checked; 'all' or nothing = every group. */
function groupsOf(what, all) {
  if (what === undefined || what === null || what === '') return [...all];
  const list = (Array.isArray(what) ? what : String(what).split(',')).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  if (!list.length || list.includes('all')) return [...all];
  const bad = list.filter((x) => !all.includes(x));
  if (bad.length) throw new ActionError(`Unknown group ${bad.join(', ')}. Use ${[...all, 'all'].join(', ')}.`);
  return [...new Set(list)];
}

/** SELECT organization_id, id of the person's live contacts (on one account when given). Also used by lib/move-time-jobs.js. */
export function personTarget(igUserId, accountUserId) {
  return `SELECT c.organization_id, c.id FROM app.contacts c JOIN app.channel_accounts ca ON ca.organization_id = c.organization_id AND ca.id = c.channel_account_id WHERE c.deleted_at IS NULL AND ca.channel = 'instagram' AND c.instagram_user_id = ${sqlLiteral(igUserId)}${accountUserId ? ` AND ca.provider_account_id = ${sqlLiteral(accountUserId)}` : ''}`;
}

/** SELECT organization_id, id of the account's channel accounts in magnozy-be. */
function accountTarget(accountUserId) {
  return `SELECT ca.organization_id, ca.id FROM app.channel_accounts ca WHERE ca.channel = 'instagram' AND ca.provider_account_id = ${sqlLiteral(accountUserId)}`;
}

/**
 * One UPDATE that moves `cols` back by the transaction's shift on the rows `where` (and extraWhere),
 * printing '@@' { table, columns, rows, examples: [{ id, <col>: [old, new] }] } (at most 3 examples).
 */
function moveStatement({ table, where, cols, extraWhere = '' }) {
  const set = cols.map((c) => `${c} = t.${c} - s.v`).join(', ');
  const anyNotNull = cols.map((c) => `t.${c} IS NOT NULL`).join(' OR ');
  const ret = cols.map((c) => `t.${c}`).join(', ');
  const example = cols.map((c) => `'${c}', CASE WHEN m.${c} IS NOT NULL THEN jsonb_build_array(m.${c} + m.shift, m.${c}) END`).join(', ');
  return `WITH s AS (SELECT ${SHIFT} AS v),
moved AS (
  UPDATE ${table} t SET ${set}
  FROM s
  WHERE ${where}
    AND (${anyNotNull})${extraWhere}
  RETURNING t.id, s.v AS shift, ${ret}
)
SELECT '@@' || jsonb_build_object('table', '${table}', 'columns', to_jsonb(ARRAY[${cols.map((c) => `'${c}'`).join(', ')}]), 'rows', (SELECT count(*) FROM moved),
  'examples', coalesce((SELECT jsonb_agg(e) FROM (SELECT jsonb_strip_nulls(jsonb_build_object('id', m.id, ${example})) AS e FROM moved m LIMIT 3) x), '[]'::jsonb))::text`;
}

/** The person's live contacts in magnozy-be (read-only). Throws a clear 404 when there is none. */
async function findPersonContacts(env, igUserId, accountUserId) {
  const r = await readOnlySql(
    `SELECT c.id AS contact_id, c.organization_id, c.username, ca.provider_account_id AS account_instagram_id, ca.connection_status
     FROM app.contacts c JOIN app.channel_accounts ca ON ca.organization_id = c.organization_id AND ca.id = c.channel_account_id
     WHERE c.deleted_at IS NULL AND ca.channel = 'instagram' AND c.instagram_user_id = $1${accountUserId ? ' AND ca.provider_account_id = $2' : ''}
     ORDER BY c.id`,
    accountUserId ? [igUserId, accountUserId] : [igUserId],
    { env },
  );
  if (r.error) throw dbError(r, 'Could not read magnozy-be\'s test database');
  if (!r.rows.length) {
    const where = accountUserId ? ` on account ${accountUserId}` : '';
    throw new ActionError(`magnozy-be has no contact for Instagram user ${igUserId}${where} yet: send a DM or comment from this user first.`, 404);
  }
  return r.rows;
}

/* ------------------------------------------------------------------ */
/* moveTimesBack                                                       */
/* ------------------------------------------------------------------ */

/**
 * Moves one person's stored times back in magnozy-be's test database, as if that much time passed for her.
 * opts: { igUserId (her Instagram id = the fake user's id), accountUserId? (the account's Instagram id),
 *   minutes | hours | days | to: 'before_midnight', what?: groups (default all),
 *   accountTimes?: true (every account group) or a list of new_account, limits (needs accountUserId and an amount),
 *   dryRun? }
 * to: 'before_midnight' moves her times so the newest one (planned times not counted) is one minute
 * before the last midnight in the team's time zone (tenancy.organizations.timezone).
 * Only rows of her contacts (on that account when given). With accountTimes the account's times move too, by the
 * same shift (whole minutes), in the SAME transaction: all of it is saved, or none of it.
 * Returns { moved: [{ table, columns, rows, examples }], shift_seconds, groups, contacts, account_times? }
 * (or the SQL with dryRun).
 */
export async function moveTimesBack(env, { igUserId, accountUserId, minutes, hours, days, to, what, accountTimes = null, dryRun = false } = {}) {
  needTestEnv(env);
  const withAccount = accountTimes !== undefined && accountTimes !== null && accountTimes !== false;
  if (withAccount && to !== undefined && to !== null && to !== '') throw new ActionError('Account times need minutes, hours or days (not to: "before_midnight").');
  if (withAccount && !accountUserId) throw new ActionError('Account times need the account (accountUserId).');
  // Every check runs before anything is written: a bad group or amount changes nothing.
  const person = planPersonMove({ igUserId, accountUserId, minutes, hours, days, to, what, roundToMinute: withAccount });
  const acct = withAccount ? planAccountMove({ accountUserId, minutes, hours, days, what: accountTimes === true ? undefined : accountTimes, withShift: false }) : null;
  if (acct && acct.seconds !== person.seconds) throw new ActionError('Person and account shifts differ (a bug in the fake).', 500);
  const statements = [...person.statements, ...(acct ? acct.statements : [])];
  const asked = withAccount ? amountSeconds({ minutes, hours, days }) : null;
  const rounded = withAccount && asked !== person.seconds ? { rounded: `Rounded to whole minutes (asked ${asked} s, moved ${person.seconds} s), so her times and the account's move the same.` } : {};

  if (dryRun) {
    const r = await writeSql(statements, [], { env, dryRun: true });
    if (r.error) throw new ActionError(r.error, r.refused ? 403 : 400);
    return {
      dry_run: true,
      groups: person.groups,
      shift_seconds: person.seconds,
      ...rounded,
      person_sql: person.target,
      ...(acct ? { account_times: { groups: acct.groups, shift_seconds: acct.seconds } } : {}),
      sql: r.sql,
      note: 'Nothing was run. The real run first checks the person (and the account) exist (read-only), then runs this in ONE transaction.',
    };
  }

  const contacts = await findPersonContacts(env, String(igUserId), person.account);
  const accounts = acct ? await findAccounts(env, String(accountUserId)) : null;
  const r = await writeSql(statements, [], { env });
  if (r.error) throw r.refused ? new ActionError(r.error, 403) : dbError(r, 'Moving the times failed');
  const shift = r.results.find((x) => x.step === 'shift');
  const midnight = r.results.find((x) => x.step === 'midnight');
  const moved = r.results.filter((x) => x.table && !ACCOUNT_TABLES.has(x.table));
  const accountMoved = r.results.filter((x) => x.table && ACCOUNT_TABLES.has(x.table));
  const seconds = shift ? Number(shift.shift_seconds) : person.seconds;
  return {
    groups: person.groups,
    shift_seconds: seconds,
    shift_text: secondsText(seconds),
    ...rounded,
    ...(midnight ? { midnight: midnight.contacts } : {}),
    contacts: contacts.map((c) => ({ contact_id: c.contact_id, organization_id: c.organization_id, username: c.username, account_instagram_id: c.account_instagram_id })),
    moved,
    rows_changed: moved.reduce((n, x) => n + Number(x.rows || 0), 0),
    not_moved: 'Split keys (automation_runs.started_at, message/comment-log/webhook-event split keys) and Redis (gate 1 hour list, locks, caches) do not move. BullMQ: a waiting fast-lane message\'s delayed ticket (instagram-send-fast) is brought to its new not_before by POST /test/magnozy/move-time right after the move (see jobs in its answer); a waiting message of the other lanes is woken by the repair within about 1–2 minutes.',
    ...(acct
      ? {
          account_times: {
            groups: acct.groups,
            shift_seconds: acct.seconds,
            shift_text: secondsText(acct.seconds),
            accounts,
            moved: accountMoved,
            rows_changed: accountMoved.reduce((n, x) => n + Number(x.rows || 0), 0),
            not_moved: ACCOUNT_NOT_MOVED,
          },
        }
      : {}),
  };
}

/** Checks one person move and builds its statements (nothing runs). roundToMinute: whole minutes (with account times). */
function planPersonMove({ igUserId, accountUserId, minutes, hours, days, to, what, roundToMinute = false }) {
  if (!isDigits(igUserId)) throw new ActionError('igUserId must be the person\'s Instagram id (digits).');
  if (accountUserId != null && accountUserId !== '' && !isDigits(accountUserId)) throw new ActionError('accountUserId must be the account\'s Instagram id (digits).');
  const account = accountUserId ? String(accountUserId) : null;
  const groups = groupsOf(what, PERSON_GROUPS);
  let seconds = null;
  if (to !== undefined && to !== null && to !== '') {
    if (to !== 'before_midnight') throw new ActionError('to must be "before_midnight".');
    if ([minutes, hours, days].some((v) => v !== undefined && v !== null && v !== '')) throw new ActionError('Give to: "before_midnight" or an amount, not both.');
  } else {
    seconds = amountSeconds({ minutes, hours, days });
    if (roundToMinute) seconds = wholeMinutes(seconds);
  }

  const target = personTarget(String(igUserId), account);
  const plan = PERSON_TABLES.map((spec) => ({ spec, cols: spec.columns.filter((c) => c.groups.some((g) => groups.includes(g))) })).filter((x) => x.cols.length);

  const statements = [];
  if (seconds !== null) {
    statements.push(`SELECT '@@' || jsonb_build_object('step', 'shift', 'shift_seconds', set_config('magnozy_test.shift_s', '${seconds}', true)::float8)::text`);
  } else {
    // The newest past time of each contact (planned times left out) against one minute before its team's last midnight.
    const newestParts = plan
      .map(({ spec, cols }) => {
        const past = cols.filter((c) => !c.future).map((c) => `t.${c.name}`);
        if (!past.length) return null;
        const g = past.length === 1 ? past[0] : `greatest(${past.join(', ')})`;
        return `(SELECT max(${g}) FROM ${spec.table} t WHERE ${spec.rows('t', 'SELECT c.organization_id, c.id')})`;
      })
      .filter(Boolean);
    const newest = newestParts.length === 1 ? newestParts[0] : `greatest(${newestParts.join(',\n      ')})`;
    const perContact = `SELECT c.id AS contact_id, o.timezone AS time_zone,
      (date_trunc('day', now() AT TIME ZONE o.timezone) AT TIME ZONE o.timezone) - interval '1 minute' AS target,
      ${newest} AS newest
    FROM app.contacts c JOIN tenancy.organizations o ON o.id = c.organization_id
    WHERE (c.organization_id, c.id) IN (${target})`;
    statements.push(`SELECT '@@' || jsonb_build_object('step', 'midnight', 'contacts', coalesce(jsonb_agg(p), '[]'::jsonb))::text FROM (${perContact}) p`);
    statements.push(
      `SELECT '@@' || jsonb_build_object('step', 'shift', 'shift_seconds', set_config('magnozy_test.shift_s', coalesce((SELECT greatest(max(extract(epoch FROM p.newest - p.target)), 0)::text FROM (${perContact}) p WHERE p.newest IS NOT NULL), '0'), true)::float8)::text`,
    );
  }
  for (const { spec, cols } of plan) {
    statements.push(moveStatement({ table: spec.table, where: spec.rows('t', target), cols: cols.map((c) => c.name) }));
  }
  return { account, groups, seconds, target, statements };
}

/* ------------------------------------------------------------------ */
/* moveAccountTimesBack                                                */
/* ------------------------------------------------------------------ */

const ACCOUNT_TABLES = new Set(['app.channel_accounts', 'app.instagram_send_minute_counts', 'app.instagram_send_lanes']);
const ACCOUNT_NOT_MOVED = 'Gate 1 (Redis, one-hour list per account) does not move: with FAIR_SENDING_ENABLED off it can still hold opening DMs until its own hour passes.';

/** Seconds rounded to whole minutes (minute counts stay on whole minutes); at least 1 minute. */
function wholeMinutes(raw) {
  const seconds = Math.round(raw / MINUTE_S) * MINUTE_S;
  if (seconds < MINUTE_S) throw new ActionError('Account times move by at least 1 minute.');
  return seconds;
}

/** The account's channel accounts in magnozy-be (read-only). Throws a clear 404 when there is none. */
async function findAccounts(env, accountUserId) {
  const found = await readOnlySql(
    "SELECT ca.id, ca.organization_id, ca.display_name, ca.connection_status, ca.connected_at FROM app.channel_accounts ca WHERE ca.channel = 'instagram' AND ca.provider_account_id = $1 ORDER BY ca.id",
    [String(accountUserId)],
    { env },
  );
  if (found.error) throw dbError(found, 'Could not read magnozy-be\'s test database');
  if (!found.rows.length) throw new ActionError(`magnozy-be has no channel account for Instagram account ${accountUserId}: connect it first.`, 404);
  return found.rows;
}

/**
 * Checks one account move and builds its statements (nothing runs).
 * withShift false: the caller's statements already set the shift (moveTimesBack with accountTimes).
 * Groups:
 *  - new_account: channel_accounts.connected_at — 150 opening DMs an hour (not 600) for 7 days after connect:
 *    instagram-account/instagram-account-settings/instagram-account-settings.serializer.ts:50-56, read every turn
 *    (instagram-sending/instagram-slow-lane.service.ts:85) and by the watch (instagram-sending-watch.service.ts:349).
 *  - limits: instagram_send_minute_counts.minute_start — the account's hour limit sums the last 61 minutes
 *    (instagram-sending/instagram-send-minute-count.repository.ts:62-80, instagram-send-gate.service.ts:596-602);
 *    and instagram_send_lanes.next_run_at of a lane asleep on 'hour_limit' (the repair re-tickets a late lane:
 *    instagram-sending-repair.repository.ts:165-185). Gate 1's Redis hour list does NOT move.
 */
function planAccountMove({ accountUserId, minutes, hours, days, what, withShift = true }) {
  if (!isDigits(accountUserId)) throw new ActionError('accountUserId must be the account\'s Instagram id (digits).');
  const groups = groupsOf(what, ACCOUNT_GROUPS);
  const seconds = wholeMinutes(amountSeconds({ minutes, hours, days }));
  const accounts = accountTarget(String(accountUserId));
  const statements = withShift ? [`SELECT '@@' || jsonb_build_object('step', 'shift', 'shift_seconds', set_config('magnozy_test.shift_s', '${seconds}', true)::float8)::text`] : [];
  if (groups.includes('new_account')) {
    statements.push(moveStatement({ table: 'app.channel_accounts', where: `(t.organization_id, t.id) IN (${accounts}) AND t.connection_status <> 'revoked'`, cols: ['connected_at'] }));
  }
  if (groups.includes('limits')) {
    // Two steps, so the key (account, group, minute_start) never meets itself on the way: far back first, then to the place.
    const far = 'make_interval(secs => 3153600000)';
    statements.push(`UPDATE app.instagram_send_minute_counts t SET minute_start = t.minute_start - ${far} WHERE (t.organization_id, t.channel_account_id) IN (${accounts})`);
    statements.push(`WITH s AS (SELECT ${SHIFT} AS v),
moved AS (
  UPDATE app.instagram_send_minute_counts t SET minute_start = t.minute_start + ${far} - s.v
  FROM s
  WHERE (t.organization_id, t.channel_account_id) IN (${accounts})
    AND t.minute_start < now() - make_interval(secs => 1576800000)
  RETURNING s.v AS shift, t.count_group, t.minute_start, t.count
)
SELECT '@@' || jsonb_build_object('table', 'app.instagram_send_minute_counts', 'columns', to_jsonb(ARRAY['minute_start']), 'rows', (SELECT count(*) FROM moved),
  'examples', coalesce((SELECT jsonb_agg(e) FROM (SELECT jsonb_build_object('count_group', m.count_group, 'count', m.count, 'minute_start', jsonb_build_array(m.minute_start + m.shift, m.minute_start)) AS e FROM moved m ORDER BY m.minute_start DESC LIMIT 3) x), '[]'::jsonb))::text`);
    statements.push(moveStatement({ table: 'app.instagram_send_lanes', where: `(t.organization_id, t.channel_account_id) IN (${accounts})`, cols: ['next_run_at'], extraWhere: " AND t.state = 'sleeping' AND t.wait_reason = 'hour_limit'" }));
  }
  return { groups, seconds, statements };
}

/**
 * Moves one account's times back in magnozy-be's test database (alone; to move a person's times too, in the same
 * transaction, use moveTimesBack with accountTimes).
 * opts: { accountUserId (the account's Instagram id), minutes | hours | days (whole minutes), what?, dryRun? }
 * Returns { moved: [...], shift_seconds, groups } (or the SQL with dryRun).
 */
export async function moveAccountTimesBack(env, { accountUserId, minutes, hours, days, what, dryRun = false } = {}) {
  needTestEnv(env);
  const plan = planAccountMove({ accountUserId, minutes, hours, days, what });
  if (dryRun) {
    const r = await writeSql(plan.statements, [], { env, dryRun: true });
    if (r.error) throw new ActionError(r.error, r.refused ? 403 : 400);
    return { dry_run: true, groups: plan.groups, shift_seconds: plan.seconds, sql: r.sql, note: 'Nothing was run.' };
  }
  const accounts = await findAccounts(env, String(accountUserId));
  const r = await writeSql(plan.statements, [], { env });
  if (r.error) throw r.refused ? new ActionError(r.error, 403) : dbError(r, 'Moving the account times failed');
  const moved = r.results.filter((x) => x.table);
  return {
    groups: plan.groups,
    shift_seconds: plan.seconds,
    shift_text: secondsText(plan.seconds),
    accounts,
    moved,
    rows_changed: moved.reduce((n, x) => n + Number(x.rows || 0), 0),
    not_moved: ACCOUNT_NOT_MOVED,
  };
}

/* ------------------------------------------------------------------ */
/* setContactFields                                                    */
/* ------------------------------------------------------------------ */

const EMAIL_RE = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/; // contact/contact.constants.ts:23 (chk_contacts_email)
const PHONE_RE = /^\+?[0-9]{10,15}$/; // shared/constants/record-fields.constants.ts:67 (chk_contacts_phone)

/**
 * A person who "already has" an email and/or phone in magnozy-be (or not: null clears it).
 * magnozy-be has no route for this (PATCH /app/contacts/:id takes note, tags, pause, properties only:
 * contact/contact.dto.ts:317-325), so it is SQL on the test database, in exactly the columns the run reads to
 * skip the question: contacts.email / contacts.phone (automation/automation-run/automation-run.service.ts:2808),
 * with email_collected_at / phone_collected_at (the CHECKs want both set or both empty).
 * opts: { igUserId, accountUserId?, email?, phone?, dryRun? }
 */
export async function setContactFields(env, { igUserId, accountUserId, email, phone, dryRun = false } = {}) {
  needTestEnv(env);
  if (!isDigits(igUserId)) throw new ActionError('igUserId must be the person\'s Instagram id (digits).');
  if (accountUserId != null && accountUserId !== '' && !isDigits(accountUserId)) throw new ActionError('accountUserId must be the account\'s Instagram id (digits).');
  if (email === undefined && phone === undefined) throw new ActionError('Give email and/or phone (null clears it).');
  const set = [];
  const out = {};
  if (email !== undefined) {
    if (email === null || email === '') {
      set.push('email = NULL', 'email_collected_at = NULL');
      out.email = null;
    } else {
      const e = String(email).trim().toLowerCase();
      if (e.length > 254 || !EMAIL_RE.test(e)) throw new ActionError(`"${email}" is not an email magnozy-be keeps (lower case, like name@example.com).`);
      set.push(`email = ${sqlLiteral(e)}`, 'email_collected_at = now()');
      out.email = e;
    }
  }
  if (phone !== undefined) {
    if (phone === null || phone === '') {
      set.push('phone = NULL', 'phone_collected_at = NULL');
      out.phone = null;
    } else {
      const p = String(phone).replace(/[\s().-]/g, '');
      if (!PHONE_RE.test(p)) throw new ActionError(`"${phone}" is not a phone magnozy-be keeps (an optional +, then 10–15 digits).`);
      set.push(`phone = ${sqlLiteral(p)}`, 'phone_collected_at = now()');
      out.phone = p;
    }
  }
  set.push('updated_at = greatest(t.updated_at, now())');
  const target = personTarget(String(igUserId), accountUserId ? String(accountUserId) : null);
  const statement = `WITH changed AS (
  UPDATE app.contacts t SET ${set.join(', ')}
  WHERE (t.organization_id, t.id) IN (${target})
  RETURNING t.id, t.organization_id, t.username, t.email, t.email_collected_at, t.phone, t.phone_collected_at
)
SELECT '@@' || jsonb_build_object('table', 'app.contacts', 'rows', (SELECT count(*) FROM changed), 'contacts', coalesce((SELECT jsonb_agg(to_jsonb(changed)) FROM changed), '[]'::jsonb))::text`;
  if (dryRun) {
    const r = await writeSql([statement], [], { env, dryRun: true });
    if (r.error) throw new ActionError(r.error, r.refused ? 403 : 400);
    return { dry_run: true, set: out, sql: r.sql, note: 'Nothing was run.' };
  }
  await findPersonContacts(env, String(igUserId), accountUserId ? String(accountUserId) : null);
  const r = await writeSql([statement], [], { env });
  if (r.error) throw r.refused ? new ActionError(r.error, 403) : dbError(r, 'Saving the email/phone failed');
  const res = r.results.find((x) => x.table) || { rows: 0, contacts: [] };
  return { set: out, rows_changed: Number(res.rows || 0), contacts: res.contacts, how: 'SQL on magnozy_ti (magnozy-be has no route that sets a contact\'s email or phone).' };
}

/* ------------------------------------------------------------------ */
/* readPerson                                                          */
/* ------------------------------------------------------------------ */

/**
 * Read-only: one person's stored times, email and phone in magnozy-be's test database, with the times the
 * rules give from them (window end, next opening DM, run wait end, private-reply end).
 * opts: { igUserId, accountUserId? }. Returns { contacts: [...] } (empty when magnozy-be has none yet).
 */
export async function readPerson(env, { igUserId, accountUserId } = {}) {
  needTestEnv(env);
  if (!isDigits(igUserId)) throw new ActionError('igUserId must be the person\'s Instagram id (digits).');
  if (accountUserId != null && accountUserId !== '' && !isDigits(accountUserId)) throw new ActionError('accountUserId must be the account\'s Instagram id (digits).');
  const r = await readOnlySql(
    `SELECT c.id AS contact_id, c.public_id, c.organization_id, o.timezone AS time_zone, now() AS db_now,
  (date_trunc('day', now() AT TIME ZONE o.timezone) AT TIME ZONE o.timezone) AS team_last_midnight,
  ca.provider_account_id AS account_instagram_id, ca.display_name AS account_name, ca.connection_status AS account_status,
  ca.connected_at AS account_connected_at, ca.connected_at + interval '7 days' AS new_account_limit_ends_at,
  c.username, c.email, c.email_collected_at, c.phone, c.phone_collected_at,
  c.first_seen_at, c.is_following_account, c.follow_checked_at, c.followers_count, c.opted_out_at, c.automations_off_at,
  to_jsonb(a) - 'id' - 'organization_id' - 'contact_id' - 'channel_account_id' AS activity,
  greatest(a.last_direct_message_received_at + interval '1425 minutes', a.ad_conversation_started_at + interval '10065 minutes') AS chat_window_ends_at,
  a.last_opening_message_at + interval '24 hours' AS next_opening_dm_allowed_at,
  a.last_broadcast_at + interval '24 hours' AS next_broadcast_allowed_at,
  (SELECT count(*) FROM app.instagram_outgoing_messages m WHERE m.organization_id = c.organization_id AND m.contact_id = c.id AND m.status = 'sent' AND m.sent_at > now() - interval '1 hour') AS sent_to_her_last_hour,
  (SELECT jsonb_build_object('state', v.state, 'taken_by', v.taken_by, 'taken_at', v.taken_at, 'last_team_message_at', v.last_team_message_at,
      'idle_release_after', greatest(v.taken_at, v.last_team_message_at) + interval '24 hours', 'snoozed_until', v.snoozed_until,
      'last_message_at', v.last_message_at, 'updated_at', v.updated_at)
    FROM app.instagram_conversations v WHERE v.organization_id = c.organization_id AND v.contact_id = c.id) AS conversation,
  (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (
    SELECT r.public_id, r.trigger_type, r.status, r.current_step, r.waiting_for, r.cancel_reason, r.started_at, r.trigger_occurred_at,
      r.trigger_occurred_at + interval '10050 minutes' AS private_reply_ends_at, r.waiting_since_at,
      r.waiting_since_at + interval '7 days' AS wait_ends_at, r.direct_message_sent_at, r.last_step_at, r.ended_at
    FROM app.automation_runs r WHERE r.organization_id = c.organization_id AND r.contact_id = c.id
    ORDER BY r.started_at DESC, r.id DESC LIMIT 10) x) AS runs,
  (SELECT coalesce(jsonb_agg(x), '[]'::jsonb) FROM (
    SELECT m.public_id, m.message_type, m.lane, m.channel, m.status, m.reason, m.not_before, m.trigger_occurred_at, m.sending_at, m.sent_at, m.created_at
    FROM app.instagram_outgoing_messages m WHERE m.organization_id = c.organization_id AND m.contact_id = c.id
    ORDER BY m.created_at DESC, m.id DESC LIMIT 15) x) AS messages
FROM app.contacts c
JOIN app.channel_accounts ca ON ca.organization_id = c.organization_id AND ca.id = c.channel_account_id
JOIN tenancy.organizations o ON o.id = c.organization_id
LEFT JOIN app.contact_activities a ON a.organization_id = c.organization_id AND a.contact_id = c.id
WHERE c.deleted_at IS NULL AND ca.channel = 'instagram' AND c.instagram_user_id = $1${accountUserId ? ' AND ca.provider_account_id = $2' : ''}
ORDER BY c.id`,
    accountUserId ? [String(igUserId), String(accountUserId)] : [String(igUserId)],
    { env },
  );
  if (r.error) throw dbError(r, 'Could not read magnozy-be\'s test database');
  return {
    contacts: r.rows,
    ...(r.rows.length ? {} : { note: `magnozy-be has no contact for Instagram user ${igUserId} yet: send a DM or comment from this user first.` }),
  };
}

/** 90061 → "1 d 1 h 1 min 1 s". */
function secondsText(s) {
  if (s === null || s === undefined || !Number.isFinite(s)) return null;
  if (s <= 0) return '0 s (nothing to move)';
  let left = Math.round(s);
  const d = Math.floor(left / DAY_S);
  left -= d * DAY_S;
  const h = Math.floor(left / HOUR_S);
  left -= h * HOUR_S;
  const m = Math.floor(left / MINUTE_S);
  const sec = left - m * MINUTE_S;
  return [d && `${d} d`, h && `${h} h`, m && `${m} min`, sec && `${sec} s`].filter(Boolean).join(' ');
}
