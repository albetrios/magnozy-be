// Proof reports for the test cases (BULK-TEST-CASES.md and SINGLE-TEST-CASES.md).
// One JSON file per run:  reports/cases/<CASE-ID>/<YYYY-MM-DD_HH-MM-SS>-<runId>.json
// plus latest.json (a copy of the newest run) and index.json (the history, newest last).
//
// A report holds the run card, every webhook the fake sent, every Meta call meepzo-be made, the chat,
// read-only rows from meepzo-be's test database (magnozy_ti), the checks, the result and the reason.
// Format: see CASE-API.md ("Report format").
//
// Database proof is READ-ONLY: it uses the same way as bulk-test.js --check-db (psql inside meepzo-be's
// Postgres Docker container), only for statements that start with SELECT or WITH, inside a
// BEGIN READ ONLY transaction that always ends with ROLLBACK. The real database "magnozy" is refused.
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { mkdir, rename, unlink, writeFile } from 'node:fs/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { listCase } from './case-lists.js';
import { ROOT, loadEnv } from './env.js';

// TI_CASES_DIR moves the reports elsewhere (only for testing this file).
export const CASES_DIR = process.env.TI_CASES_DIR || join(ROOT, 'reports', 'cases');
export const RESULTS = ['pass', 'fail', 'not_possible', 'not_run'];
const HISTORY_MAX = 500;

/** Case ids: TS-1 … TS-156 (old single list), TB-1 … TB-70 (old bulk list), S-<GROUP>-<NN> (flow list, 14 Dec 2026). */
export const isCaseId = (id) => /^T[SB]-\d{1,3}$/.test(String(id || '')) || /^S-[A-Z]{3,7}-\d{2,3}$/.test(String(id || ''));

/**
 * Which run-tests.js test proves which case. A case proved by several tests (TS-65 is the whole comment
 * path) gets one report after its last test, with every test's checks in it.
 */
export const RUN_TESTS_CASES = {
  'webhook setup check (A1)': ['TS-1'],
  'post picker lists new posts (B7)': ['TS-2'],
  'story picker lists a new story (B8)': ['TS-3'],
  'token check (B3, B6, B13)': ['TS-4'],
  'comment “guide” → DM with a button (private reply)': ['TS-16', 'TS-65'],
  'tap → follow check → follow request': ['TS-65'],
  'follow, tap “I\'m following” → next step (email question, or the final message)': ['TS-65'],
  'email → phone question': ['TS-65'],
  'phone → final message with the link': ['TS-65'],
  'public reply under the comment (B12), spaced out by meepzo-be': ['TS-17'],
  'comment with no keyword → no reply, no DM': ['TS-18'],
  'DM “price” → DM to recipient.id': ['TS-28'],
  'story reply “sale” → DM': ['TS-29'],
  'react, read, edit, delete → saved, no calls back': ['TS-31'],
  'same webhook twice → one run only': ['TS-32'],
  'wrong signature → 400, nothing runs': ['TS-33'],
  'quick reply refused → same question as plain text': ['TS-51'],
  'outside 24 hours → this send fails, no retry': ['TS-52'],
  'Instagram down once (500) → not sent again (meepzo-be marks it "unknown", so a person never gets it twice)': ['TS-53'],
  '429 → meepzo-be pauses sending, no quick retry': ['TS-54'],
  'too slow (no answer in 10 s) → not sent twice at once': ['TS-55'],
  'bad gateway (502) → not sent twice at once': ['TS-56'],
  'connect again → login address, B1, B2, B3, B6, account picked': ['TS-5'],
  'login code used twice → refused': ['TS-6'],
  'missing permission at login → 422 provider_permissions_missing': ['TS-7'],
  'disconnect → webhooks off (B5), connect again': ['TS-8'],
  'token expired → account expired, events skipped, connect fixes it': ['TS-11'],
  'owner removes the app (A3) → connect again': ['TS-12'],
  'owner deletes data (A4) → same code twice, connect again': ['TS-13'],
};

/* ------------------------------------------------------------------ */
/* Small helpers                                                       */
/* ------------------------------------------------------------------ */

const pad = (n) => String(n).padStart(2, '0');
/** Local time as YYYY-MM-DD_HH-MM-SS (the same as the bulk reports). */
export const stamp = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}_${pad(d.getHours())}-${pad(d.getMinutes())}-${pad(d.getSeconds())}`;
};
export const newRunId = () => `${Date.now().toString(36)}${randomBytes(2).toString('hex')}`;
const caseDir = (id) => {
  if (!isCaseId(id)) throw new Error(`Unknown case id: ${id}`);
  return join(CASES_DIR, id);
};
const parse = (s, fallback = null) => {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};
/** Writes a file in one step (a reader never sees half a file). */
function writeAtomic(path, text) {
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  writeFileSync(tmp, text);
  renameSync(tmp, path);
}
/** The same, without blocking the event loop (the fake answers meepzo-be's calls on that loop). */
export async function writeAtomicAsync(path, text) {
  const tmp = `${path}.${process.pid}.${randomBytes(3).toString('hex')}.tmp`;
  try {
    await writeFile(tmp, text);
    await rename(tmp, path);
  } catch (e) {
    await unlink(tmp).catch(() => {});
    throw e;
  }
}

/**
 * JSON.stringify(value, null, space) in small pieces: it gives the event loop back (setImmediate) every ~15 ms,
 * so a big report never stalls the fake's answers to meepzo-be (F6, 5 Dec: a ~16 s stall made meepzo-be's
 * sends time out). Same text as JSON.stringify for plain data (objects, arrays, strings, numbers, booleans, null, toJSON).
 */
export async function stringifyAsync(value, space = 0) {
  const pad = space ? ' '.repeat(space) : '';
  const nl = space ? '\n' : '';
  const colon = space ? ': ' : ':';
  let last = Date.now();
  const breathe = async () => {
    if (Date.now() - last < 15) return;
    await new Promise((res) => setImmediate(res));
    last = Date.now();
  };
  const flat = (v, ind) => {
    const t = JSON.stringify(v, null, space);
    return t !== undefined && space && ind ? t.replace(/\n/g, `\n${ind}`) : t;
  };
  async function walk(v, ind, depth, key) {
    if (v !== null && typeof v === 'object' && typeof v.toJSON === 'function') v = v.toJSON(key);
    if (v === null || typeof v !== 'object') return flat(v, ind);
    const isArr = Array.isArray(v);
    // Small parts in one go; the top levels and long lists piece by piece.
    if (!(isArr ? v.length > 50 || depth < 2 : depth < 2)) return flat(v, ind);
    await breathe();
    const inner = ind + pad;
    const parts = [];
    if (isArr) {
      for (let i = 0; i < v.length; i++) {
        const t = await walk(v[i], inner, depth + 1, String(i));
        parts.push(t === undefined ? 'null' : t);
        if (i % 100 === 99) await breathe();
      }
      return parts.length ? `[${nl}${parts.map((x) => inner + x).join(`,${nl}`)}${nl}${ind}]` : '[]';
    }
    for (const k of Object.keys(v)) {
      const t = await walk(v[k], inner, depth + 1, k);
      if (t !== undefined) parts.push(`${JSON.stringify(k)}${colon}${t}`);
    }
    return parts.length ? `{${nl}${parts.map((x) => inner + x).join(`,${nl}`)}${nl}${ind}}` : '{}';
  }
  return walk(value, '', 0, '');
}

/* ------------------------------------------------------------------ */
/* Event-loop lag (F6): a stalled loop is a stalled fake               */
/* ------------------------------------------------------------------ */

// Every second: the longest event-loop delay (perf_hooks monitorEventLoopDelay) and how late the tick itself came.
// A stall of warnMs or more is logged at once and kept (with its time); the rest is kept as one max per minute
// (7 days). Bulk and case reports carry loopLagBetween(start, end), so a stall shows in the proof.
export const LOOP_LAG = { everyMs: 1000, warnMs: 1000, keepMs: 7 * 86_400_000, resolutionMs: 20 };
let lagMon = null;
/** Starts the monitor once per process (the timer never keeps a process alive). */
export function startLoopLagMonitor() {
  if (lagMon) return lagMon;
  const h = monitorEventLoopDelay({ resolution: LOOP_LAG.resolutionMs });
  h.enable();
  const mon = { h, since: Date.now(), last: Date.now(), minutes: [], stalls: [] };
  lagMon = mon;
  const timer = setInterval(() => {
    const now = Date.now();
    const histMs = Number.isFinite(h.max) ? Math.round(h.max / 1e6) : 0;
    h.reset();
    const ms = Math.max(histMs, now - mon.last - LOOP_LAG.everyMs);
    const from = mon.last;
    mon.last = now;
    const minute = Math.floor(from / 60_000) * 60_000;
    const top = mon.minutes[mon.minutes.length - 1];
    if (top && top[0] === minute) top[1] = Math.max(top[1], ms);
    else mon.minutes.push([minute, ms]);
    if (ms >= LOOP_LAG.warnMs) {
      mon.stalls.push({ endedAt: now, ms });
      console.warn(`[event loop] blocked ~${ms} ms (${new Date(now - ms).toISOString()} → ${new Date(now).toISOString()}): no call to the fake was answered meanwhile`);
    }
    const cut = now - LOOP_LAG.keepMs;
    while (mon.minutes.length && mon.minutes[0][0] < cut) mon.minutes.shift();
    while (mon.stalls.length && mon.stalls[0].endedAt < cut) mon.stalls.shift();
  }, LOOP_LAG.everyMs);
  timer.unref();
  return mon;
}
/**
 * The event-loop lag of this process between two times (ms): { maxMs (largest per-second max of the minutes
 * touched), stalls (each ≥ warnMs: endedAt, ms; at most 50), stallCount, warnMs, since (monitor start), note }.
 * null when the monitor is not running.
 */
export function loopLagBetween(from, to = Date.now()) {
  if (!lagMon) return null;
  let maxMs = 0;
  for (const [minute, ms] of lagMon.minutes) if (minute + 60_000 > from && minute <= to) maxMs = Math.max(maxMs, ms);
  const stalls = lagMon.stalls.filter((x) => x.endedAt >= from && x.endedAt - x.ms <= to);
  const out = { maxMs, stallCount: stalls.length, stalls: stalls.slice(0, 50).map((x) => ({ ...x, endedAtIso: new Date(x.endedAt).toISOString() })), warnMs: LOOP_LAG.warnMs, since: lagMon.since };
  if (lagMon.since > from) out.note = `the monitor started ${Math.round((lagMon.since - from) / 1000)} s after this window began (a fake restart): the part before is not measured`;
  return out;
}

const short = (s, n = 160) => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim();
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

/* ------------------------------------------------------------------ */
/* Read-only SQL on meepzo-be's test database                          */
/* ------------------------------------------------------------------ */

const WRITE_WORDS = /\b(insert|update|delete|merge|drop|alter|create|truncate|grant|revoke|copy|call|vacuum|reindex|cluster|refresh|lock|listen|notify|set|reset|begin|commit|rollback|savepoint|prepare|execute|discard)\b/i;
// Functions that act on the server even inside a SELECT.
const SIDE_EFFECT_FNS = /\b(pg_terminate_backend|pg_cancel_backend|pg_reload_conf|pg_rotate_logfile|set_config|pg_sleep\w*|lo_\w+|pg_read_\w+|pg_ls_\w+|pg_stat_reset\w*|dblink\w*|pg_advisory\w*|nextval|setval|pg_notify|txid_\w+|pg_switch_wal|pg_create_\w+|pg_drop_\w+)\s*\(/i;
/** The SQL without its quoted texts and comments (to look for write words safely). */
const stripLiterals = (sql) => sql.replace(/'(?:[^']|'')*'/g, "''").replace(/"(?:[^"]|"")*"/g, '""').replace(/--[^\n]*/g, ' ').replace(/\/\*[\s\S]*?\*\//g, ' ');

/** A value as a SQL literal: digits as they are, texts quoted, arrays as ARRAY[...]::text[]. */
export function sqlLiteral(v) {
  if (v === null || v === undefined) return 'NULL';
  if (Array.isArray(v)) return v.length ? `ARRAY[${v.map(sqlLiteral).join(',')}]::text[]` : 'ARRAY[]::text[]';
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v === 'boolean') return v ? 'true' : 'false';
  if (v instanceof Date) return `'${v.toISOString()}'::timestamptz`;
  return `'${String(v).replace(/'/g, "''")}'`;
}

/** Puts params in for $1, $2, … (as literals). */
export function bindSql(sql, params = []) {
  return String(sql).replace(/\$(\d+)/g, (m, n) => {
    const i = Number(n) - 1;
    if (i < 0 || i >= params.length) throw new Error(`SQL has ${m} but only ${params.length} params`);
    return sqlLiteral(params[i]);
  });
}

/**
 * Checks a statement is one read-only SELECT (or WITH … SELECT). Throws with a simple reason if not.
 * Returns the statement without a last ";".
 */
export function guardReadOnly(sql) {
  const s = String(sql || '').trim().replace(/;\s*$/, '');
  const bare = stripLiterals(s).trim();
  if (!/^(select|with)\b/i.test(bare)) throw new Error('Only SELECT or WITH statements are allowed (read-only).');
  if (bare.includes(';')) throw new Error('Only one statement is allowed.');
  const w = WRITE_WORDS.exec(bare);
  if (w) throw new Error(`The word "${w[1]}" is not allowed in a read-only check.`);
  const f = SIDE_EFFECT_FNS.exec(bare);
  if (f) throw new Error(`The function "${f[1]}" is not allowed in a read-only check.`);
  return s;
}

/**
 * Reads the json_agg answer out of psql's output. psql prints a json_agg of 2 or more rows over several
 * lines (one row per line), so the whole list is read: from the first "[" to the last "]".
 * Returns { rows } or { error } (with a short look at what came back).
 */
export function parsePsqlJson(out) {
  const text = String(out ?? '').trim();
  if (!text) return { rows: [] };
  const from = text.indexOf('[');
  const to = text.lastIndexOf(']');
  if (from === -1 || to < from) return { error: `Could not read the answer (no JSON list in it): ${short(text, 200)}` };
  const rows = parse(text.slice(from, to + 1));
  if (!Array.isArray(rows)) return { error: `Could not read the answer (not a JSON list, ${text.length} characters): ${short(text, 200)}` };
  return { rows };
}

/**
 * Runs one read-only SELECT on the test database (magnozy_ti) and returns the rows as objects.
 * Same way as bulk-test.js --check-db: psql inside meepzo-be's Postgres container (docker exec).
 * Wrapped in BEGIN READ ONLY … ROLLBACK, with a statement limit (statementTimeoutMs, default 20 s; 1–120 s)
 * and a wait for psql of timeoutMs (default: the statement limit + 10 s). Never the real database "magnozy".
 * Returns { rows } or { error }.
 */
export async function readOnlySql(sql, params = [], { env = loadEnv(), statementTimeoutMs = 20_000, timeoutMs = Number(statementTimeoutMs) + 10_000 } = {}) {
  let stmt;
  try {
    stmt = guardReadOnly(bindSql(sql, params));
  } catch (error) {
    return { error: error.message, sql: String(sql) };
  }
  const dbName = String(env.TEST_DB_NAME || 'magnozy_ti');
  if (!/^[a-z0-9_]+$/.test(dbName) || dbName === 'magnozy') return { error: `Refused: database "${dbName}" is not the test database.`, sql: stmt };
  const stmtMs = Math.round(Number(statementTimeoutMs));
  if (!Number.isFinite(stmtMs) || stmtMs < 1000 || stmtMs > 120_000) return { error: `statementTimeoutMs must be 1000–120000 (got ${statementTimeoutMs}).`, sql: stmt };
  // Same container as lib/meepzo-db.js writeSql: .env first, then the shell, then the default.
  const container = env.MEEPZO_PG_CONTAINER || process.env.MEEPZO_PG_CONTAINER || 'magnozy-be-postgres';
  const input = `BEGIN READ ONLY;\nSET LOCAL statement_timeout = '${stmtMs}ms';\nSELECT coalesce(json_agg(q), '[]'::json) FROM (\n${stmt}\n) q;\nROLLBACK;\n`;
  return new Promise((resolve) => {
    let out = '';
    let err = '';
    let done = false;
    const finish = (r) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ ...r, sql: stmt });
    };
    let child;
    try {
      child = spawn('docker', ['exec', '-i', container, 'sh', '-c', `psql -U "$POSTGRES_USER" -d ${dbName} -q -At -v ON_ERROR_STOP=1`], { stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      return finish({ error: `docker did not start: ${error.message}` });
    }
    const timer = setTimeout(() => {
      child.kill('SIGKILL');
      finish({ error: `no answer from Postgres in ${Math.round(timeoutMs / 1000)} s` });
    }, timeoutMs);
    child.stdout.on('data', (d) => (out += d));
    child.stderr.on('data', (d) => (err += d));
    child.on('error', (e) => finish({ error: `docker: ${e.message}` }));
    child.on('close', (code) => {
      if (code !== 0) return finish({ error: (err || `psql ended with ${code}`).trim().split('\n').slice(-2).join(' ') });
      // json_agg prints 2+ rows over several lines: read the whole answer, not only the last line.
      finish(parsePsqlJson(out));
    });
    child.stdin.end(input);
  });
}

/* ------------------------------------------------------------------ */
/* Proof from the fake's own database (calls and messages tables)      */
/* ------------------------------------------------------------------ */

/** The kind of a webhook, from its summary (comment, dm, tap, echo, …). */
export function webhookKind(c) {
  if (c.code === 'A1') return 'setup_check';
  if (c.code === 'A3') return 'app_removed';
  if (c.code === 'A4') return 'data_deletion';
  const s = String(c.summary || '');
  const rules = [
    [/^echo of our public reply/, 'echo_public_reply'],
    [/^echo/, 'echo'],
    [/^comment/, 'comment'],
    [/^DM\b/, 'dm'],
    [/^story reply/, 'story_reply'],
    [/^tap/, 'tap'],
    [/shares email/, 'email'],
    [/shares phone/, 'phone'],
    [/^reaction/, 'reaction'],
    [/^read receipt/, 'read'],
    [/^edited/, 'edit'],
    [/^deleted/, 'delete'],
    [/same delivery again/, 'repeat'],
  ];
  for (const [re, k] of rules) if (re.test(s)) return k;
  const w = /^([a-z_]+)/i.exec(s);
  return w ? w[1].toLowerCase() : 'other';
}

/** One fake call row as report webhook or Meta call. */
export function callToProof(c) {
  const at = c.created_at;
  if (c.direction === 'to_app') return { side: 'webhook', item: { id: c.id, at, kind: webhookKind(c), summary: c.summary || '', status: c.status ?? null, user: c.user_id || null, failedChecks: failedChecksOf(c) } };
  return { side: 'meta', item: { id: c.id, at, code: c.code, method: c.method, path: c.path, status: c.status ?? null, text: c.summary || '', user: c.user_id || null, failedChecks: failedChecksOf(c) } };
}
const failedChecksOf = (c) => {
  const list = typeof c.checks === 'string' ? parse(c.checks, []) : c.checks || [];
  return list.filter((x) => !x.ok).map((x) => x.text);
};

/** Splits call rows into { webhooks, metaCalls }. */
export function splitCalls(rows) {
  const webhooks = [];
  const metaCalls = [];
  for (const c of rows || []) {
    const p = callToProof(c);
    (p.side === 'webhook' ? webhooks : metaCalls).push(p.item);
  }
  return { webhooks, metaCalls };
}

/** One fake message row as a chat line. */
export function messageToChat(m) {
  const buttons = typeof m.buttons === 'string' ? parse(m.buttons, null) : m.buttons;
  const qr = typeof m.quick_replies === 'string' ? parse(m.quick_replies, null) : m.quick_replies;
  const line = { at: m.created_at, from: m.sender === 'app' ? 'app' : 'user', user: m.user_id, kind: m.kind, text: m.text ?? '', status: m.status };
  if (buttons && buttons.length) line.buttons = buttons.map((b) => b.title || b.payload || '?');
  if (qr && qr.length) line.quickReplies = qr.map((q) => q.title || q.content_type || q.payload || '?');
  return line;
}

/**
 * Reads the proof of one case from a fake world's SQLite database.
 * opts: { fromCallId, toCallId } (preferred: the calls of this world while the case ran), else
 * { fromMs, toMs } (a time window); userIds (chat of these users; empty = no chat). maxCalls caps the list.
 */
export function collectFromDb(db, { fromCallId = null, toCallId = null, fromMs = 0, toMs = Date.now() + 2000, userIds = [], tripIds = [], maxCalls = 2000 } = {}) {
  let rows;
  if (fromCallId != null) {
    rows = db.prepare('SELECT * FROM calls WHERE id > ? AND id <= ? ORDER BY id LIMIT ?').all(fromCallId, toCallId ?? Number.MAX_SAFE_INTEGER, maxCalls);
  } else if (tripIds.length) {
    rows = db.prepare(`SELECT * FROM calls WHERE trip_id IN (${tripIds.map(() => '?').join(',')}) ORDER BY id LIMIT ?`).all(...tripIds.map(Number), maxCalls);
  } else {
    rows = db.prepare('SELECT * FROM calls WHERE created_at >= ? AND created_at <= ? ORDER BY id LIMIT ?').all(fromMs, toMs, maxCalls);
  }
  const { webhooks, metaCalls } = splitCalls(rows);
  let chat = [];
  const ids = [...new Set(userIds.filter(Boolean).map(String))];
  if (ids.length) {
    const from = fromMs || (rows[0] ? rows[0].created_at - 5000 : 0);
    chat = db
      .prepare(`SELECT * FROM messages WHERE user_id IN (${ids.map(() => '?').join(',')}) AND created_at >= ? AND created_at <= ? ORDER BY created_at, rowid`)
      .all(...ids, from, toMs)
      .map(messageToChat);
  }
  return { webhooks, metaCalls, chat, callIds: rows.length ? [rows[0].id, rows[rows.length - 1].id] : null, truncated: rows.length >= maxCalls };
}

/** Opens a fake account's database read-only (for tools that run outside the server). */
export function openWorldReadOnly(acct) {
  const path = join(ROOT, acct.db);
  if (!existsSync(path)) return null;
  return new DatabaseSync(path, { readOnly: true });
}

/* ------------------------------------------------------------------ */
/* Standard database proof for one case                                */
/* ------------------------------------------------------------------ */

const digitsOnly = (list) => [...new Set((list || []).map(String).filter((x) => /^\d{1,64}$/.test(x)))];

/**
 * The standard read-only queries for a case: webhook events, automation runs and contacts of the
 * case's test users on this account. Returns [{ label, sql, params }].
 */
export function standardQueries({ accountUserId, userIds, startedAt }) {
  const ids = digitsOnly(userIds);
  if (!ids.length || !/^\d+$/.test(String(accountUserId || ''))) return [];
  const since = new Date((startedAt || Date.now()) - 60_000).toISOString();
  return [
    {
      label: 'Webhook events meepzo-be saved (app.instagram_webhook_events)',
      sql: `SELECT e.public_id, e.contact_instagram_user_id AS user_id, e.event_kind, e.status, e.skip_reason, e.ignored_reason, e.error_message, e.occurred_at, e.created_at, e.processed_at
FROM app.instagram_webhook_events e
WHERE e.instagram_user_id = $1 AND e.contact_instagram_user_id = ANY($2) AND e.created_at >= $3::timestamptz
ORDER BY e.created_at, e.id`,
      params: [String(accountUserId), ids, since],
    },
    {
      label: 'Automation runs (app.automation_runs)',
      sql: `SELECT r.public_id, c.instagram_user_id AS user_id, a.public_id AS automation_id, a.name AS automation, r.trigger_type, r.status, r.current_step, r.waiting_for, r.cancel_reason, r.error_message, r.started_at, r.ended_at
FROM app.automation_runs r
JOIN app.contacts c ON c.id = r.contact_id
JOIN app.automations a ON a.id = r.automation_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2)
ORDER BY r.started_at, r.id`,
      params: [String(accountUserId), ids],
    },
    {
      label: 'Contacts (app.contacts)',
      sql: `SELECT c.public_id, c.instagram_user_id AS user_id, c.username, c.email, c.phone, c.is_following_account, c.tags, c.opted_out_at, c.came_in_via, c.deleted_at
FROM app.contacts c
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2)
ORDER BY c.id`,
      params: [String(accountUserId), ids],
    },
  ];
}

/** Runs queries ([{ label, sql, params }]) read-only. Returns [{ label, sql, rows } | { label, sql, error }]. */
export async function runQueries(queries, opts) {
  const out = [];
  for (const q of queries) {
    const r = await readOnlySql(q.sql, q.params || [], opts);
    out.push(r.error ? { label: q.label, sql: r.sql || q.sql, error: r.error } : { label: q.label, sql: r.sql, rows: r.rows });
  }
  return out;
}

/** "Check it yourself" SQL: the queries with their values filled in, to paste into DBeaver (magnozy_ti). */
export function checkYourselfOf(queries, ids = {}) {
  const sql = queries.map((q) => {
    let text;
    try {
      text = bindSql(q.sql, q.params || []);
    } catch {
      text = q.sql;
    }
    return `-- ${q.label}\n${text.trim()};`;
  });
  return { sql: sql.join('\n\n'), ids };
}

/* ------------------------------------------------------------------ */
/* Writing and reading reports                                         */
/* ------------------------------------------------------------------ */

/**
 * Starts a case run: returns the run object to pass to finishCaseRun.
 * card: { caseId, title, list, group, lane, account, mode: 'auto'|'manual', runner, command, steps, parallelLanes }
 */
export function startCaseRun(card) {
  if (!isCaseId(card.caseId)) throw new Error(`Unknown case id: ${card.caseId}`);
  startLoopLagMonitor();
  const startedAt = card.startedAt || Date.now();
  return { card: { runId: newRunId(), mode: 'auto', ...card, startedAt, endedAt: null }, startedAt };
}

/** The simple-English reason when none was given. */
function defaultReason(result, checks) {
  if (result === 'pass') return checks.length ? `All ${checks.length} checks passed.` : 'Passed.';
  if (result === 'fail') {
    const bad = checks.filter((c) => !c.pass);
    return bad.length ? `${bad.length} of ${checks.length} checks failed: ${short(bad[0].expect, 120)}` : 'Failed.';
  }
  if (result === 'not_run') return 'Not run.';
  return 'Not possible.';
}

/**
 * Finishes a run and writes its report. data: { result?, reason?, checks, webhooks, metaCalls, chat,
 * db: { queries }, checkYourself, bulk, log, note, otherLanes (how many other lanes ran at the same time), error }.
 * result: when not given, pass when every check passed (and there is at least one), else fail.
 * Returns the report.
 */
export function finishCaseRun(run, data = {}) {
  const card = { ...run.card, endedAt: data.endedAt || Date.now() };
  // Flow list (14 Dec 2026): the automation settings the case really used (t.settings), for the run artifact.
  if (data.settings) card.settings = data.settings;
  const checks = (data.checks || []).map((c) => ({ expect: String(c.expect ?? ''), got: c.got === undefined ? '' : typeof c.got === 'string' ? c.got : JSON.stringify(c.got), pass: !!c.pass }));
  let result = data.result;
  if (!RESULTS.includes(result)) result = checks.length && checks.every((c) => c.pass) ? 'pass' : 'fail';
  let reason = data.reason || (result === 'fail' && !checks.length ? 'The case made no checks.' : defaultReason(result, checks));
  if (result === 'fail' && data.otherLanes > 0 && !/maybe from load/.test(reason)) {
    reason += ` (maybe from load: ${data.otherLanes} other lane${data.otherLanes > 1 ? 's' : ''} ran at the same time)`;
  }
  const report = {
    version: 1,
    card,
    result,
    reason,
    checks,
    webhooks: data.webhooks || [],
    metaCalls: data.metaCalls || [],
    chat: data.chat || [],
    db: { queries: (data.db && data.db.queries) || [] },
    checkYourself: data.checkYourself || { sql: '', ids: {} },
    log: data.log || [],
  };
  if (data.note) report.note = data.note;
  if (data.bulk) report.bulk = data.bulk;
  if (data.truncated) report.truncated = true;
  // F6: the event-loop lag of this process while the case ran (a stall of ≥ 1 s is listed with its time).
  const lag = loopLagBetween(card.startedAt, card.endedAt);
  if (lag) report.loopLag = lag;
  writeReport(report);
  return report;
}

/*
 * Writing a report never blocks the event loop (F6): the text is built in pieces (stringifyAsync) and written
 * with fs.promises to a tmp file, then renamed (a reader never sees half a file; same paths as before).
 * writeReport returns at once with the file name; the writes of one case run one after the other (latest.json
 * and index.json stay in order). A report not on disk yet when the process exits (a CLI's process.exit) is
 * written then, synchronously. whenReportsSaved() waits for all.
 */
const writeChains = new Map(); // case id → the promise of its last write
const unsaved = new Set(); // { report, done }
let exitHook = false;

/** Writes one report, latest.json and the history index (in the background; returns the report's file name). */
export function writeReport(report) {
  const id = report.card.caseId;
  const file = `${stamp(report.card.startedAt)}-${report.card.runId}.json`;
  report.file = file;
  const job = { report, done: false };
  unsaved.add(job);
  if (!exitHook) {
    exitHook = true;
    process.on('exit', () => {
      for (const j of unsaved) {
        if (j.done) continue;
        try {
          writeReportSync(j.report);
        } catch (e) {
          console.error(`case report ${j.report.card.caseId} not saved: ${e.message}`);
        }
      }
    });
  }
  const p = (writeChains.get(id) || Promise.resolve())
    .then(() => writeReportNow(job))
    .catch((e) => console.error(`case report ${id} not saved: ${e.message}`))
    .finally(() => {
      unsaved.delete(job);
      if (writeChains.get(id) === p) writeChains.delete(id);
    });
  writeChains.set(id, p);
  return file;
}

async function writeReportNow(job) {
  const { report } = job;
  const id = report.card.caseId;
  const dir = caseDir(id);
  await mkdir(dir, { recursive: true });
  const text = await stringifyAsync(report, 1);
  await writeAtomicAsync(join(dir, report.file), text);
  await writeAtomicAsync(join(dir, 'latest.json'), text);
  const idx = readIndex(id);
  idx.push(summaryOf(report));
  await writeAtomicAsync(join(dir, 'index.json'), JSON.stringify(idx.slice(-HISTORY_MAX)));
  job.done = true;
}

/** The old synchronous write (only at process exit, for a report still on its way). */
function writeReportSync(report) {
  const id = report.card.caseId;
  const dir = caseDir(id);
  mkdirSync(dir, { recursive: true });
  const text = JSON.stringify(report, null, 1);
  writeAtomic(join(dir, report.file), text);
  writeAtomic(join(dir, 'latest.json'), text);
  const idx = readIndex(id).filter((x) => x.file !== report.file);
  idx.push(summaryOf(report));
  writeAtomic(join(dir, 'index.json'), JSON.stringify(idx.slice(-HISTORY_MAX)));
}

/** Resolves when every report given to writeReport so far is on disk. */
export async function whenReportsSaved() {
  while (writeChains.size) await Promise.all([...writeChains.values()]);
}

/** The short line of a report kept in the history index. */
export function summaryOf(r) {
  const c = r.card || {};
  return {
    file: r.file,
    runId: c.runId,
    caseId: c.caseId,
    result: r.result,
    reason: r.reason,
    mode: c.mode,
    runner: c.runner || null,
    lane: c.lane ?? null,
    account: c.account || null,
    startedAt: c.startedAt,
    endedAt: c.endedAt,
    checks: (r.checks || []).length,
    failedChecks: (r.checks || []).filter((x) => !x.pass).length,
  };
}

function readIndex(id) {
  const p = join(caseDir(id), 'index.json');
  if (!existsSync(p)) return [];
  const list = parse(readFileSync(p, 'utf8'), []);
  return Array.isArray(list) ? list : [];
}

/** The newest report of a case, or null. */
export function readLatest(id) {
  const p = join(caseDir(id), 'latest.json');
  return existsSync(p) ? parse(readFileSync(p, 'utf8')) : null;
}

/** One report of a case by its run id or file name, or null. */
export function readReport(id, run) {
  if (!run) return readLatest(id);
  const idx = readIndex(id);
  const row = idx.find((x) => x.runId === run || x.file === run);
  const file = row ? row.file : String(run);
  if (!/^[\w-]+\.json$/.test(file) || file === 'index.json') return null;
  const p = join(caseDir(id), file);
  return existsSync(p) ? parse(readFileSync(p, 'utf8')) : null;
}

/** The last n runs of a case (newest first), from its index. */
export function history(id, n = 20) {
  return readIndex(id).slice(-Math.max(1, n)).reverse();
}

/** The newest result of every case that has run: { [caseId]: summary }. */
export function allLatest() {
  const out = {};
  if (!existsSync(CASES_DIR)) return out;
  for (const id of readdirSync(CASES_DIR)) {
    if (!isCaseId(id)) continue;
    const idx = readIndex(id);
    if (idx.length) out[id] = idx[idx.length - 1];
    else {
      const r = readLatest(id);
      if (r) out[id] = summaryOf(r);
    }
  }
  return out;
}

/**
 * Saves a manual test (done by hand on the Play page). The calls and chat of that time window are
 * read from the world's database. m: { id, result, note, steps, startedAt, endedAt, account,
 * accountUserId, userIds, title, list, group }. db: the world's SQLite (optional).
 */
export async function saveManualResult(m, { db = null, env, withDb = true } = {}) {
  if (!RESULTS.includes(m.result)) throw new Error('result: pass, fail, not_possible or not_run.');
  const startedAt = Number(m.startedAt) || Date.now() - 10 * 60_000;
  const endedAt = Number(m.endedAt) || Date.now();
  if (!(endedAt >= startedAt)) throw new Error('startedAt must be before endedAt.');
  const run = startCaseRun({ caseId: m.id, title: m.title || '', list: m.list || null, group: m.group || null, lane: null, account: m.account || null, mode: 'manual', runner: 'by hand', steps: m.steps || [], startedAt });
  let proof = { webhooks: [], metaCalls: [], chat: [] };
  let userIds = digitsOnly(m.userIds || []);
  if (db) {
    proof = collectFromDb(db, { fromMs: startedAt, toMs: endedAt + 2000, userIds });
    if (!userIds.length) {
      // No users given: the users the calls of that window were about.
      userIds = digitsOnly([...proof.webhooks, ...proof.metaCalls].map((c) => c.user));
      if (userIds.length) proof.chat = collectFromDb(db, { fromMs: startedAt, toMs: endedAt + 2000, userIds }).chat;
    }
  }
  const queries = standardQueries({ accountUserId: m.accountUserId, userIds, startedAt });
  const dbProof = withDb && queries.length ? await runQueries(queries, { env }) : [];
  const note = String(m.note || '').slice(0, 4000);
  return finishCaseRun(run, {
    endedAt,
    result: m.result,
    reason: note ? short(note, 300) : `Marked ${m.result.replace('_', ' ')} by hand.`,
    note,
    checks: (m.checks || []).map((c) => ({ expect: c.expect, got: c.got, pass: c.pass })),
    ...proof,
    db: { queries: dbProof },
    checkYourself: checkYourselfOf(queries, { users: userIds.slice(0, 50), account: m.accountUserId || null }),
  });
}

/* ------------------------------------------------------------------ */
/* Bulk run report → case report (with the 5 group L checks)           */
/* ------------------------------------------------------------------ */

export const GROUP_L = {
  'TB-66': 'One contact per user',
  'TB-67': 'One run per user per automation',
  'TB-68': 'No message sent twice, none lost',
  'TB-69': 'All counts match',
  'TB-70': 'No webhook stuck',
};

/** meepzo-be's contact delete is an ERASE in place, not a soft delete keeping her id (see ERASE_RULE). */
export const ERASE_RULE = 'contact.service.ts:1222 deleteContact → contact.repository.ts:679-700 erase (instagram_user_id, username … set NULL, deleted_at set, public id kept); her runs, DM rows and send calls stay on the erased row (the erasure steps, app.container.ts:730-758 and :932 → automation-run.service.ts:881 eraseContactRunCopies, only cancel her open runs and waiting messages)';

/**
 * The contacts a case itself erased (DELETE /app/contacts/:id) during the run: [{ userId, contactId (con_…) }],
 * only users of the run, each once. Their old contact keeps its public id (meepzo-be ERASE_RULE) but no longer
 * her instagram_user_id, so the group L queries find her old rows by that public id (and only when that row
 * really is erased: deleted_at set, instagram_user_id NULL).
 */
export function erasedOf(erased, userIds) {
  const run = new Set(digitsOnly(userIds));
  const seen = new Set();
  const out = [];
  for (const x of erased || []) {
    const userId = String(x?.userId ?? '');
    const contactId = String(x?.contactId ?? '');
    if (!run.has(userId) || !/^[a-z0-9_]+$/.test(contactId) || seen.has(contactId)) continue;
    seen.add(contactId);
    out.push({ userId, contactId });
  }
  return out;
}

/** The group L queries for one bulk run (read-only). erased: erasedOf() (the contacts the case erased; none: the queries are as before). */
export function groupLQueries({ accountUserId, userIds, automationIds, startedAt, endedAt, erased = [], paused = null }) {
  const ids = digitsOnly(userIds);
  const autos = [...new Set((automationIds || []).filter((a) => /^[a-z0-9_]+$/.test(a || '')))];
  const acct = String(accountUserId || '');
  const from = new Date((startedAt || Date.now()) - 60_000).toISOString();
  const to = new Date((endedAt || Date.now()) + 10 * 60_000).toISOString();
  // Erased contacts (ERASE_RULE): e = her erased old contact (matched by its public id, only when erased), so
  // her old rows count for her again. ER false (no erased contact): the SQL is exactly as before.
  const er = erasedOf(erased, ids);
  const ER = er.length > 0;
  const erParams = ER ? [er.map((x) => x.contactId), er.map((x) => x.userId)] : [];
  const erJoin = (p) => (ER ? `\n  LEFT JOIN unnest($${p}::text[], $${p + 1}::text[]) AS e(contact_id, user_id) ON e.contact_id = c.public_id AND c.deleted_at IS NOT NULL AND c.instagram_user_id IS NULL` : '');
  const erWho = ER ? '(c.instagram_user_id = ANY($2) OR e.user_id IS NOT NULL)' : 'c.instagram_user_id = ANY($2)';
  const erUser = ER ? 'coalesce(c.instagram_user_id, e.user_id)' : 'c.instagram_user_id';
  // F27 (TB-57): the owner paused the run's automations mid-run (mode keep). Per user: when meepzo-be processed her
  // first keyword comment of the window, and how many runs of the run's automations she has.
  const pausedQ = paused && paused.from && paused.to
    ? {
        'TB-69paused': {
          label: 'TB-69 · per run user: when her comment was processed (vs the pause) and her runs',
          sql: `WITH ev AS (SELECT e.contact_instagram_user_id AS user_id, min(e.processed_at) AS processed_at
  FROM app.instagram_webhook_events e
  WHERE e.channel_account_id IN (SELECT ca.id FROM app.channel_accounts ca WHERE ca.provider_account_id = $1) AND e.event_kind = 'comment' AND e.status = 'processed'
    AND e.created_at BETWEEN $4::timestamptz AND $5::timestamptz AND e.contact_instagram_user_id = ANY($2)
  GROUP BY 1),
rr AS (SELECT c.instagram_user_id AS user_id, count(*)::int AS runs
  FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id JOIN app.automations a ON a.id = r.automation_id
  WHERE a.public_id = ANY($3) AND c.instagram_user_id = ANY($2) GROUP BY 1),
cl AS (SELECT l.commenter_instagram_user_id AS user_id, count(*) FILTER (WHERE l.overall_status = 'nothing_matched')::int AS nothing_matched
  FROM app.automation_comment_logs l
  WHERE l.created_at BETWEEN $4::timestamptz AND $5::timestamptz AND l.commenter_instagram_user_id = ANY($2) GROUP BY 1)
SELECT u.id AS user_id, (extract(epoch FROM ev.processed_at) * 1000)::bigint AS processed_ms, coalesce(rr.runs, 0) AS runs, coalesce(cl.nothing_matched, 0) AS nothing_matched
FROM unnest($2::text[]) AS u(id) LEFT JOIN ev ON ev.user_id = u.id LEFT JOIN rr ON rr.user_id = u.id LEFT JOIN cl ON cl.user_id = u.id`,
          params: [acct, ids, autos, from, to],
        },
      }
    : {};
  return {
    ...pausedQ,
    'TB-66': {
      label: 'TB-66 · users with more than one contact (expect none)',
      sql: `SELECT c.instagram_user_id AS user_id, count(*) AS contacts
FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) AND c.deleted_at IS NULL
GROUP BY 1 HAVING count(*) > 1 ORDER BY 2 DESC LIMIT 200`,
      params: [acct, ids],
    },
    'TB-66count': {
      label: 'TB-66 · contacts of the run users',
      sql: `SELECT count(*) AS contacts, count(DISTINCT c.instagram_user_id) AS users, count(c.email) AS emails, count(c.phone) AS phones
FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) AND c.deleted_at IS NULL`,
      params: [acct, ids],
    },
    'TB-67': {
      label: 'TB-67 · users with more than one run of the same automation (expect none)',
      sql: `SELECT c.instagram_user_id AS user_id, a.public_id AS automation_id, count(*) AS runs
FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id JOIN app.automations a ON a.id = r.automation_id
WHERE a.public_id = ANY($1) AND c.instagram_user_id = ANY($2)
GROUP BY 1, 2 HAVING count(*) > 1 ORDER BY 3 DESC LIMIT 200`,
      params: [autos, ids],
    },
    'TB-67status': {
      label: 'TB-67 · runs of the run users by status',
      sql: `SELECT r.status, count(*) AS runs
FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id JOIN app.automations a ON a.id = r.automation_id
WHERE a.public_id = ANY($1) AND c.instagram_user_id = ANY($2)
GROUP BY 1 ORDER BY 1`,
      params: [autos, ids],
    },
    // TB-68 counts meepzo-be's SENT CALLS, not its rows: a question asked again (wrong email) reuses the SAME
    // row (one per run + type + number): reopened to waiting, asks + 1, and the new send's Meta id replaces the
    // old one (instagram-outgoing-message.service.ts:527-563 reuseRunPlace → instagram-outgoing-message.repository.ts:400-432
    // reopenAsWaiting). Every call to Meta is one row of app.instagram_send_attempts (instagram_message_id = OUR
    // row id, result_group 'sent' when Meta took it; instagram-send-attempt.schema.ts:24-73). Meta's id per
    // attempt (provider_message_id) is written only with the send fence on (SEND_FENCE_ENABLED).
    'TB-68': {
      label: "TB-68 · DMs meepzo-be sent to the run users: sent calls to Meta (app.instagram_send_attempts), rows, re-asks and stored message ids (not public replies, not follow checks)",
      sql: `WITH dm AS (
  SELECT m.organization_id, m.id, m.status, m.asks, m.instagram_message_id${ER ? `, ${erUser} AS user_id, (e.user_id IS NOT NULL) AS erased` : ''}
  FROM app.instagram_outgoing_messages m JOIN app.contacts c ON c.id = m.contact_id${erJoin(5)}
  JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
  WHERE ca.provider_account_id = $1 AND ${erWho}
    AND m.message_type NOT IN ('public_reply', 'hide_comment', 'follow_check')
    AND m.created_at >= $3::timestamptz AND m.created_at <= $4::timestamptz),
att AS (
  SELECT a.instagram_message_id AS row_id, a.result_group, a.provider_message_id${ER ? ', dm.user_id, dm.erased' : ''}
  FROM app.instagram_send_attempts a JOIN dm ON dm.organization_id = a.organization_id AND dm.id = a.instagram_message_id
  WHERE a.started_at >= $3::timestamptz AND a.started_at <= $4::timestamptz),
per_row AS (SELECT dm.id, dm.asks, count(att.row_id) FILTER (WHERE att.result_group = 'sent') AS sent
  FROM dm LEFT JOIN att ON att.row_id = dm.id GROUP BY dm.id, dm.asks)
SELECT (SELECT count(*) FROM att WHERE result_group = 'sent')::int AS sent_attempts,
  (SELECT count(*) FROM per_row WHERE sent > 0)::int AS rows_sent,
  (SELECT count(*) FROM dm WHERE status = 'sent')::int AS rows_status_sent,
  (SELECT coalesce(sum(asks), 0) FROM dm)::int AS asks,
  (SELECT count(*) FROM per_row WHERE sent > 1 + asks)::int AS rows_sent_more_than_asked,
  (SELECT count(provider_message_id) FROM att WHERE result_group = 'sent')::int AS attempt_ids,
  (SELECT count(DISTINCT provider_message_id) FROM att WHERE result_group = 'sent')::int AS distinct_attempt_ids,
  (SELECT count(instagram_message_id) FROM dm)::int AS row_ids,
  (SELECT count(DISTINCT instagram_message_id) FROM dm)::int AS distinct_row_ids,
  (SELECT json_object_agg(g, n) FROM (SELECT coalesce(result_group, 'open') AS g, count(*)::int AS n FROM att GROUP BY 1) x) AS attempts_by_result${
    ER
      ? `,
  (SELECT count(*) FROM dm WHERE erased)::int AS erased_rows,
  (SELECT count(DISTINCT user_id) FROM dm WHERE erased)::int AS erased_users_with_rows,
  (SELECT count(*) FROM att WHERE erased AND result_group = 'sent')::int AS erased_sent_attempts,
  (SELECT count(*) FROM att WHERE user_id = ANY($6::text[]) AND result_group = 'sent')::int AS erased_users_sent_attempts`
      : ''
  }`,
      params: [acct, ids, from, to, ...erParams],
    },
    'TB-68ids': {
      label: 'TB-68 · every Instagram message id meepzo-be stored for these DMs (rows, and sent attempts when the fence keeps them): each must be one the fake received',
      sql: `WITH dm AS (
  SELECT m.organization_id, m.id, m.instagram_message_id
  FROM app.instagram_outgoing_messages m JOIN app.contacts c ON c.id = m.contact_id${erJoin(5)}
  JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
  WHERE ca.provider_account_id = $1 AND ${erWho}
    AND m.message_type NOT IN ('public_reply', 'hide_comment', 'follow_check')
    AND m.created_at >= $3::timestamptz AND m.created_at <= $4::timestamptz)
SELECT DISTINCT x.message_id FROM (
  SELECT dm.instagram_message_id AS message_id FROM dm
  UNION ALL
  SELECT a.provider_message_id FROM app.instagram_send_attempts a JOIN dm ON dm.organization_id = a.organization_id AND dm.id = a.instagram_message_id
  WHERE a.result_group = 'sent' AND a.started_at >= $3::timestamptz AND a.started_at <= $4::timestamptz) x
WHERE x.message_id IS NOT NULL`,
      params: [acct, ids, from, to, ...erParams],
    },
    // "Maybe sent" calls: a DM call to Meta that did NOT end 'sent' (no answer in meepzo-be's 10 s Graph time limit,
    // a 5xx, a lost worker: result_group 'no_answer', 'try_later', … or still open). meepzo-be marks such a DM
    // `unknown` and never sends it again by itself — her next message or tap may send it once more (D17, AU25:
    // automation-run.service.ts:2985-2994; instagram-send-error.util.ts:426-429, :482-488). The call may have reached
    // Meta, so a DM the fake received for it is not "lost or extra": TB-68 matches each such call to a DM the fake
    // received for the same user, the same payload (meepzo-be's payload_fingerprint = SHA-256 of [her id, text,
    // attachment type]: instagram-outgoing-message.util.ts:175-205, written by instagram-send-compose.service.ts:376-383)
    // and a close time. Its row's status says if meepzo-be still holds it as unknown or proved it sent later (an echo).
    'TB-68maybe': {
      label: "TB-68 · DM calls to Meta that did not end 'sent' (meepzo-be's 'unknown': it may have reached Meta), with the payload fingerprint and the call time",
      sql: `WITH dm AS (
  SELECT m.organization_id, m.id, m.status, m.message_type, m.instagram_message_id, ${erUser} AS user_id
  FROM app.instagram_outgoing_messages m JOIN app.contacts c ON c.id = m.contact_id${erJoin(5)}
  JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
  WHERE ca.provider_account_id = $1 AND ${erWho}
    AND m.message_type NOT IN ('public_reply', 'hide_comment', 'follow_check')
    AND m.created_at >= $3::timestamptz AND m.created_at <= $4::timestamptz)
SELECT dm.id AS row_id, dm.user_id, dm.status AS row_status, dm.message_type, dm.instagram_message_id AS row_message_id,
  a.id AS attempt_id, coalesce(a.result_group, 'open') AS result_group, a.http_status, a.duration_milliseconds,
  (SELECT count(*) FROM app.instagram_send_attempts s WHERE s.organization_id = dm.organization_id AND s.instagram_message_id = dm.id
    AND s.result_group = 'sent' AND s.started_at >= $3::timestamptz AND s.started_at <= $4::timestamptz)::int AS row_sent_calls,
  (extract(epoch FROM coalesce(a.call_started_at, a.started_at)) * 1000)::bigint AS call_at, a.payload_fingerprint
FROM app.instagram_send_attempts a JOIN dm ON dm.organization_id = a.organization_id AND dm.id = a.instagram_message_id
WHERE a.result_group IS DISTINCT FROM 'sent' AND a.started_at >= $3::timestamptz AND a.started_at <= $4::timestamptz
ORDER BY call_at, a.id LIMIT 5000`,
      params: [acct, ids, from, to, ...erParams],
    },
    // Per user: how many identical DMs meepzo-be may explain — its re-asks (asks, one per reopen) and the sent
    // rows of her runs after the first (another post's flow, TB-4). Only users with any (the others: 0).
    'TB-68users': {
      label: 'TB-68 · run users whose same DM may come twice: re-asks (asks) and sent DMs of a second run',
      sql: `WITH dm AS (
  SELECT ${erUser} AS user_id, m.asks, m.automation_run_id,
    first_value(m.automation_run_id) OVER (PARTITION BY ${erUser} ORDER BY m.automation_run_started_at NULLS LAST, m.automation_run_id NULLS LAST) AS first_run
  FROM app.instagram_outgoing_messages m JOIN app.contacts c ON c.id = m.contact_id${erJoin(5)}
  JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
  WHERE ca.provider_account_id = $1 AND ${erWho} AND m.status = 'sent'
    AND m.message_type NOT IN ('public_reply', 'hide_comment', 'follow_check')
    AND m.created_at >= $3::timestamptz AND m.created_at <= $4::timestamptz)
SELECT user_id, sum(asks)::int AS asks, count(*) FILTER (WHERE automation_run_id IS DISTINCT FROM first_run)::int AS other_run_rows
FROM dm GROUP BY 1
HAVING sum(asks) > 0 OR count(*) FILTER (WHERE automation_run_id IS DISTINCT FROM first_run) > 0
ORDER BY 1`,
      params: [acct, ids, from, to, ...erParams],
    },
    // Every automation of the account, not only the run's own: meepzo-be gives an event to the OLDEST
    // matching live automation, so an older one with the same trigger may answer the run users.
    'TB-69': {
      label: 'TB-69 · runs of the run users by automation and status (every automation of the account)',
      sql: `SELECT a.public_id AS automation_id, a.name AS automation, r.status, count(*) AS runs
FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id${erJoin(5)} JOIN app.automations a ON a.id = r.automation_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND ${erWho}
  AND r.started_at >= $3::timestamptz AND r.started_at <= $4::timestamptz
GROUP BY 1, 2, 3 ORDER BY 1, 3`,
      params: [acct, ids, from, to, ...erParams],
    },
    // TB-69 · each run user's run(s) and how they ended, to match her behaviour's end exactly: a run waits
    // for the opening button / email / phone (automation-run.service.ts:3191, :3118-3125; values
    // automation-run.constants.ts:43-49) or is cancelled with "opted_out" by her stop word
    // (automation-run.service.ts:3546-3572 cancelOpenRunsOfContact → end cancelled with the reason; reasons :59-69).
    // With erased contacts (ERASE_RULE): on_erased = a run on her erased old contact; after_erase = a run on her
    // new live contact started after her erase (her next event made that contact: the case's own post-delete events).
    'TB-69users': {
      label: "TB-69 · every run of the run users (every automation of the account): status, what it waits for, why it was cancelled",
      sql: `SELECT ${erUser} AS user_id, a.public_id AS automation_id, r.status, r.waiting_for, r.cancel_reason${
        ER ? `, a.name AS automation, c.public_id AS contact_id, (e.user_id IS NOT NULL) AS on_erased, (x.deleted_at IS NOT NULL AND r.started_at > x.deleted_at) AS after_erase` : ''
      }
FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id${erJoin(5)} JOIN app.automations a ON a.id = r.automation_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id${
        ER
          ? `
LEFT JOIN (SELECT e2.user_id, max(o.deleted_at) AS deleted_at FROM unnest($5::text[], $6::text[]) AS e2(contact_id, user_id)
  JOIN app.contacts o ON o.public_id = e2.contact_id AND o.deleted_at IS NOT NULL AND o.instagram_user_id IS NULL GROUP BY 1) x ON x.user_id = c.instagram_user_id`
          : ''
      }
WHERE ca.provider_account_id = $1 AND ${erWho}
  AND r.started_at >= $3::timestamptz AND r.started_at <= $4::timestamptz
ORDER BY 1, r.started_at`,
      params: [acct, ids, from, to, ...erParams],
    },
    // TB-69 · the month DM counter (meepzo-be app.message_month_counts: one row per organization, period and
    // slot = channel account internal id % 16, raised in the send's claim and given back only when the DM goes
    // back to waiting: instagram-sending/message-month-count.schema.ts:16-30, message-month-count.repository.ts:199-230,
    // instagram-send-gate.service.ts:654-656, instagram-send-error.util.ts:217-252). It keeps no history, so a
    // delta over the run window cannot be read afterwards; instead, in ONE read (one snapshot: a claim raises
    // the count and claims the DM in the same commit), this account's slot must lie between the counted DMs
    // tried this period on that slot's accounts (sent / unknown / sending: meepzo-be's own daily rule WC-20,
    // instagram-sending-repair.repository.ts:566-591) and every counted DM claimed or settled this period
    // (any status but waiting). Slot-scoped, so other lanes' accounts (other slots) cannot change it.
    'TB-69month': {
      label: "TB-69 · month DM counter of this account's slot vs the counted DMs this period (read in one snapshot)",
      sql: `WITH acc AS (
  SELECT ca.id, ca.organization_id FROM app.channel_accounts ca
  WHERE ca.provider_account_id = $1
  ORDER BY (ca.connection_status = 'connected') DESC, ca.id DESC LIMIT 1),
p AS (SELECT max(m.period_start) AS period_start FROM app.message_month_counts m JOIN acc ON m.organization_id = acc.organization_id)
SELECT p.period_start::text AS period_start, acc.id % 16 AS slot,
  (SELECT count(*)::int FROM app.channel_accounts s WHERE s.organization_id = acc.organization_id AND s.id % 16 = acc.id % 16) AS slot_accounts,
  (SELECT coalesce(sum(m.count), 0)::int FROM app.message_month_counts m
    WHERE m.organization_id = acc.organization_id AND m.slot = acc.id % 16 AND m.period_start = p.period_start) AS counted,
  (SELECT count(*)::int FROM app.instagram_outgoing_messages o
    WHERE o.organization_id = acc.organization_id AND o.channel_account_id % 16 = acc.id % 16 AND o.is_counted_as_direct_message
      AND o.status IN ('sent', 'unknown', 'sending')
      AND coalesce(o.sent_at, o.sending_at, o.updated_at) >= (p.period_start::timestamp AT TIME ZONE g.timezone)) AS tried,
  (SELECT count(*)::int FROM app.instagram_outgoing_messages o
    WHERE o.organization_id = acc.organization_id AND o.channel_account_id % 16 = acc.id % 16 AND o.is_counted_as_direct_message
      AND o.status <> 'waiting'
      AND o.updated_at >= (p.period_start::timestamp AT TIME ZONE g.timezone)) AS settled
FROM acc CROSS JOIN p JOIN tenancy.organizations g ON g.id = acc.organization_id`,
      params: [acct],
    },
    // TB-69 · unread counts: a contact's message (not a reaction) adds 1 (instagram-conversation-message.service.ts:806-823),
    // only "mark read" sets it again (instagram-conversation.service.ts:604-640). So a chat never read has
    // unread = her messages (not reactions). Only the run users' chats (new users: made in the run window).
    'TB-69unread': {
      label: "TB-69 · unread counts of the run users' chats (never read: unread = her messages, reactions left out)",
      sql: `SELECT count(*)::int AS chats, count(*) FILTER (WHERE v.last_read_at IS NULL)::int AS never_read,
  count(*) FILTER (WHERE v.last_read_at IS NULL AND v.unread_count <> v.contact_messages)::int AS wrong,
  coalesce(sum(v.unread_count), 0)::int AS unread, coalesce(sum(v.contact_messages), 0)::int AS contact_messages,
  (array_agg(v.user_id || ': ' || v.unread_count || ' unread, ' || v.contact_messages || ' messages') FILTER (WHERE v.last_read_at IS NULL AND v.unread_count <> v.contact_messages))[1:5] AS examples
FROM (
  SELECT c.instagram_user_id AS user_id, cv.unread_count, cv.last_read_at,
    (SELECT count(*) FROM app.instagram_conversation_messages m
      WHERE m.organization_id = cv.organization_id AND m.instagram_conversation_id = cv.id
        AND m.sender_type = 'contact' AND m.kind <> 'reaction')::int AS contact_messages
  FROM app.instagram_conversations cv JOIN app.contacts c ON c.id = cv.contact_id
  JOIN app.channel_accounts ca ON ca.id = cv.channel_account_id
  WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2)) v`,
      params: [acct, ids],
    },
    // TB-69 · tag counts: app.contact_tag_counts (+ the deltas not folded yet, when meepzo-be appends deltas)
    // = live contacts of the account holding the tag: meepzo-be's own recount truth (contact.repository.ts:1272-1296,
    // contact-tag-count.schema.ts:17-29). For the tags the run users hold; the count is this account's only.
    'TB-69tags': {
      label: "TB-69 · tag counts of the run users' tags (count + pending deltas = live contacts of the account with the tag)",
      sql: `WITH acc AS (SELECT ca.id, ca.organization_id FROM app.channel_accounts ca WHERE ca.provider_account_id = $1),
tg AS (SELECT DISTINCT unnest(c.tags) AS tag, c.channel_account_id, acc.organization_id
  FROM app.contacts c JOIN acc ON acc.id = c.channel_account_id
  WHERE c.instagram_user_id = ANY($2) AND c.deleted_at IS NULL)
SELECT tg.tag,
  (SELECT count(*)::int FROM app.contacts c WHERE c.channel_account_id = tg.channel_account_id AND c.deleted_at IS NULL AND tg.tag = ANY(c.tags)) AS contacts,
  coalesce((SELECT k.contact_count FROM app.contact_tag_counts k
    WHERE k.organization_id = tg.organization_id AND k.channel_account_id = tg.channel_account_id AND k.tag = tg.tag), 0)::int AS counted,
  coalesce((SELECT sum(d.change) FROM app.contact_tag_count_deltas d
    WHERE d.organization_id = tg.organization_id AND d.channel_account_id = tg.channel_account_id AND d.tag = tg.tag), 0)::int AS pending
FROM tg ORDER BY 1 LIMIT 200`,
      params: [acct, ids],
    },
    'TB-70': {
      label: 'TB-70 · webhook events still not finished (received or queued; expect none)',
      sql: `SELECT e.status, e.event_kind, count(*) AS events
FROM app.instagram_webhook_events e
WHERE e.instagram_user_id = $1 AND e.created_at >= $2::timestamptz AND e.created_at <= $3::timestamptz
  AND e.status IN ('received', 'queued')
GROUP BY 1, 2 ORDER BY 3 DESC`,
      params: [acct, from, to],
    },
    'TB-70all': {
      label: 'TB-70 · every webhook event of the run window by status',
      sql: `SELECT e.status, coalesce(e.skip_reason, '') AS skip_reason, count(*) AS events
FROM app.instagram_webhook_events e
WHERE e.instagram_user_id = $1 AND e.created_at >= $2::timestamptz AND e.created_at <= $3::timestamptz
GROUP BY 1, 2 ORDER BY 3 DESC`,
      params: [acct, from, to],
    },
  };
}

const num = (v) => (v == null || v === '' ? null : Number(v));

/** TB-68: a received DM may come this long before (clock skew) or after (slow answer, a stalled loop) its call began. */
export const MAYBE_SENT_WINDOW = { beforeMs: 2000, afterMs: 120_000 };
const FP_ATTACHMENT_TYPES = [null, 'template', 'image', 'audio', 'video', 'file'];
/** meepzo-be's payload fingerprint (instagram-outgoing-message.util.ts:195-205): SHA-256 hex of JSON [her id, text, attachment type]. */
export const payloadFingerprint = (userId, text, attachmentType) => createHash('sha256').update(JSON.stringify([String(userId), text ?? null, attachmentType ?? null])).digest('hex');
/** The fingerprints a fake DM may have: the fake keeps the text and the kind, not the attachment type, so every type is tried. */
function fingerprintsOf(m) {
  const out = new Set();
  for (const text of new Set([m.text ?? null, null])) for (const t of FP_ATTACHMENT_TYPES) out.add(payloadFingerprint(m.user_id, text, t));
  return out;
}

/**
 * TB-68: matches meepzo-be's "maybe sent" calls (DM calls that did not end 'sent', TB-68maybe rows) to DMs the
 * fake received. Each DM once, each call once, oldest call first:
 *  - by id: a row meepzo-be proved sent later (status sent, no sent call) whose stored Meta id the fake received;
 *  - else a DM of the same user that meepzo-be stored no id for, with the call's payload fingerprint (when the call
 *    has one) and received MAYBE_SENT_WINDOW around the call's start; the closest in time wins.
 * Returns { matched: [{ user, rowId, rowStatus, attemptId, resultGroup, callAt, messageId, receivedAt, how }], usedIds, storedIds }.
 */
export function matchMaybeSent({ fakeMsgs, storedIds, maybeRows, window = MAYBE_SENT_WINDOW }) {
  const fakeById = new Map(fakeMsgs.map((m) => [String(m.id), m]));
  const free = new Map(); // user → her received DMs whose id meepzo-be did not store
  for (const m of fakeMsgs) {
    if (storedIds.has(String(m.id))) continue;
    const k = String(m.user_id);
    if (!free.has(k)) free.set(k, []);
    free.get(k).push(m);
  }
  const fps = new Map();
  const fpOf = (m) => {
    if (!fps.has(m.id)) fps.set(m.id, fingerprintsOf(m));
    return fps.get(m.id);
  };
  const usedIds = new Set();
  const matched = [];
  const rows = [...maybeRows].sort((a, b) => (num(a.call_at) || 0) - (num(b.call_at) || 0));
  for (const y of rows) {
    const user = String(y.user_id);
    const at = num(y.call_at) || 0;
    let hit = null;
    let how = null;
    const own = y.row_message_id != null ? String(y.row_message_id) : null;
    if (y.row_status === 'sent' && !num(y.row_sent_calls) && own && fakeById.has(own) && !usedIds.has(own)) {
      hit = fakeById.get(own);
      how = 'by its stored id (proved sent later)';
    } else {
      let best = null;
      for (const m of free.get(user) || []) {
        if (usedIds.has(String(m.id))) continue;
        const d = m.created_at - at;
        if (d < -window.beforeMs || d > window.afterMs) continue;
        if (y.payload_fingerprint && !fpOf(m).has(String(y.payload_fingerprint))) continue;
        if (!best || Math.abs(d) < Math.abs(best.created_at - at)) best = m;
      }
      if (best) {
        hit = best;
        how = y.payload_fingerprint ? 'same user + payload fingerprint + time' : 'same user + time (the call has no fingerprint)';
      }
    }
    if (!hit) continue;
    usedIds.add(String(hit.id));
    matched.push({ user, rowId: y.row_id, rowStatus: y.row_status, attemptId: y.attempt_id, resultGroup: y.result_group, callAt: at, messageId: String(hit.id), receivedAt: hit.created_at, text: short(hit.text, 60), how });
  }
  return { matched, usedIds, storedIds };
}

/**
 * How meepzo-be must have ended a bulk user's run(s), from her behaviour (lib/bulk.js expectFor → u.verdict.meepzo),
 * for TB-69. Only users the fake marked done; null = no fixed end (not done, or comes back on a DM / story: meepzo-be
 * may start a new run: trigger = her group's trigger). A user without a verdict (a plain run) completes. waiting_for / cancel_reason are checked
 * only when set here. meepzo-be values: waiting_for automation-run.constants.ts:43-49, cancel reasons :59-69.
 */
function runEndOf(u, trigger = 'comment') {
  if (!u || u.status !== 'done') return null;
  const v = u.verdict;
  if (!v || !('meepzo' in v)) return { status: 'completed' };
  // comes_back on a comment: one opening per person per 24 h, so no new run and the first one completed.
  // lib/bulk.js expectFor reads u.trigger, which a bulk user does not carry (the trigger is her group's), so
  // its verdict says null for every comes_back user: read the group's trigger here (a missing one = comment).
  if (v.behaviour === 'comes_back') return trigger === 'comment' ? { status: 'completed' } : null;
  const m = v.meepzo;
  if (!m || !Array.isArray(m.status)) return null;
  switch (v.behaviour) {
    case 'stop':
      // Her "stop" answers her first DM (lib/bulk.js): the run is cancelled for the stop word, unless that
      // first DM was already the final one (the run had completed).
      return u.reached && u.reached.final != null ? { status: 'completed' } : { status: 'cancelled', cancel_reason: 'opted_out' };
    case 'never_tap':
    case 'no_answer':
      return m.waiting_for ? { status: 'waiting', waiting_for: m.waiting_for } : { status: 'waiting' };
    default:
      return m.status.length === 1 ? { status: m.status[0] } : null;
  }
}

/**
 * Turns a bulk run report (reports/bulk-*.json, from lib/bulk.js) into a case report body, with the
 * 5 group L checks as read-only SQL. opts: { db (the world's SQLite, for the fake's own counts and the
 * user proofs; opened read-only from accounts when missing), env, withDb (false: no SQL), samples (5) }.
 * Returns { checks, db, bulk, result, reason, checkYourself, webhooks, metaCalls, chat }.
 * Write it with finishCaseRun(startCaseRun({...card}), body), or use bulkReportToCase().
 */
// windowEndAt (ms, optional): when the case waited on after the run for meepzo-be to finish (big size, lib/bulk-wait.js
// settle), the proof window (run end + 10 min) reaches at least to this time, so what meepzo-be did late is in it.
// erased (optional): the contacts the case itself erased during the run, [{ userId, contactId }] (erasedOf, ERASE_RULE):
// only for them, TB-68 and TB-69 also read the rows meepzo-be keeps on the erased contact, and TB-69 counts the run of
// each one's next event (on her new contact) as the case's own, only when it is exactly one per erased user.
export async function bulkToCaseReport(br, caseId, { db = null, env, withDb = true, samples: sampleCount = 5, accounts = null, windowEndAt = null, erased = null, paused = null } = {}) {
  if (!br || !Array.isArray(br.users)) throw new Error('Not a bulk run report (no users).');
  let ownDb = null;
  if (!db && accounts) {
    const acct = accounts.find((a) => a.username === br.account);
    if (acct) db = ownDb = openWorldReadOnly(acct);
  }
  try {
    const startedAt = br.startedAt;
    const endedAt = br.endedAt || br.now || Date.now();
    const winEnd = Math.max(endedAt, Number(windowEndAt) || 0);
    const started = br.users.filter((u) => u.id && u.status !== 'not started' && u.status !== 'pending');
    const userIds = digitsOnly(started.map((u) => u.id));
    const autos = (br.groups || []).map((g) => g.automationId).filter(Boolean);
    const c = br.counts || {};
    const totals = {
      users: c.total ?? br.users.length,
      started: c.started ?? started.length,
      done: c.done ?? 0,
      failed: c.failed ?? 0,
      stopped: c.stopped ?? 0,
      waiting: c.waiting ?? 0,
      notStarted: c['not started'] ?? 0,
      webhooks: br.calls?.webhooks?.total ?? null,
      apiCalls: br.calls?.api?.total ?? null,
      totalMs: br.summary?.totalMs ?? endedAt - startedAt,
      state: br.state,
      groups: (br.groups || []).map((g) => ({ code: g.code, automationId: g.automationId, ...g.counts })),
    };

    // The fake's own count of DMs it received for these users (status sent), in the run window.
    // fakeMsgs: those DMs (id, user, text, time), for TB-68's id and "same DM twice" checks.
    let fakeDms = null;
    let fakeMsgs = null;
    if (db && userIds.length) {
      fakeMsgs = [];
      for (let i = 0; i < userIds.length; i += 500) {
        const part = userIds.slice(i, i + 500);
        fakeMsgs.push(...db.prepare(`SELECT id, user_id, kind, text, buttons, created_at FROM messages WHERE sender = 'app' AND status = 'sent' AND created_at >= ? AND created_at <= ? AND user_id IN (${part.map(() => '?').join(',')})`).all(startedAt - 1000, winEnd + 10 * 60_000, ...part));
      }
      fakeDms = fakeMsgs.length;
    } else if (br.calls?.api?.kinds?.B11 != null) {
      fakeDms = null; // B11 calls include refused ones; only the database count is exact
    }

    const er = erasedOf(erased, userIds);
    const erUsers = new Set(er.map((x) => x.userId));
    const Q = groupLQueries({ accountUserId: br.accountUserId, userIds, automationIds: autos, startedAt, endedAt: winEnd, erased: er, paused });
    const ran = {};
    if (withDb && userIds.length) for (const [k, q] of Object.entries(Q)) ran[k] = await readOnlySql(q.sql, q.params, { env });
    const rowsOf = (k) => (ran[k] && !ran[k].error ? ran[k].rows : null);
    const errOf = (k) => (ran[k] && ran[k].error) || (!withDb ? 'database checks off' : !userIds.length ? 'no users started' : null);

    const groupL = [];
    const L = (id, expect, got, pass, keys) => groupL.push({ id, title: GROUP_L[id], expect, got, pass: pass === null ? null : !!pass, sql: keys.map((k) => bindSql(Q[k].sql, Q[k].params)).join(';\n\n') });

    // TB-66
    {
      const dup = rowsOf('TB-66');
      const cnt = rowsOf('TB-66count');
      if (!dup || !cnt) L('TB-66', 'No user has two contacts', `could not check: ${errOf('TB-66') || errOf('TB-66count')}`, null, ['TB-66', 'TB-66count']);
      else L('TB-66', `No user has two contacts (${userIds.length} users started)`, `${dup.length} users with copies · ${cnt[0]?.contacts ?? 0} contacts for ${cnt[0]?.users ?? 0} users`, dup.length === 0, ['TB-66', 'TB-66count']);
    }
    // TB-67
    const byStatus = {};
    {
      const dup = rowsOf('TB-67');
      const st = rowsOf('TB-67status');
      for (const r of st || []) byStatus[r.status] = num(r.runs);
      if (!dup || !st) L('TB-67', 'One run per user per automation', `could not check: ${errOf('TB-67') || errOf('TB-67status')}`, null, ['TB-67', 'TB-67status']);
      else L('TB-67', 'One run per user per automation, none left running', `${dup.length} doubles · runs: ${Object.entries(byStatus).map(([k, v]) => `${k} ${v}`).join(', ') || 'none'}`, dup.length === 0 && !byStatus.running, ['TB-67', 'TB-67status']);
    }
    // TB-68: meepzo-be's sent CALLS (app.instagram_send_attempts, result 'sent'), not its rows: a re-asked
    // question is the same row sent again (see the TB-68 query). Exact parts:
    //  (1) DMs the fake received = sent calls + "maybe sent" calls the fake really received: a call that did not end
    //      'sent' (meepzo-be's `unknown`: a time-out may still have reached Meta; it never resends it by itself, D17)
    //      counts only when a DM the fake received matches it (same user, same payload fingerprint, received
    //      2 s before to 120 s after the call began; each DM once); with the send fence on (a Meta id per sent call)
    //      every DM the fake received must be a stored id or such a match, so an extra DM still fails;
    //  (2) every Instagram message id meepzo-be stored (rows; sent attempts when the fence keeps them) is one the fake received;
    //  (3) no message id twice: the fake's received ids, meepzo-be's rows' ids, meepzo-be's sent attempts' ids;
    //  (4) no row sent more often than 1 + its re-asks (asks), and per user no identical DM (same text) within
    //      10 min of the same one, beyond what meepzo-be explains: her re-asks + the sent DMs of her later runs.
    {
      const TB68_KEYS = ['TB-68', 'TB-68ids', 'TB-68users', 'TB-68maybe'];
      const TWICE_MS = 10 * 60_000;
      const title = "DMs the fake received = meepzo-be's sent calls to Meta (app.instagram_send_attempts) + its 'unknown' (maybe sent) calls the fake really received (same user, payload, time; listed); with the send fence on, every DM the fake received is matched one by one; every message id meepzo-be stored is one the fake received; no message id twice; no DM sent again without a re-ask";
      const r = rowsOf('TB-68');
      const idRows = rowsOf('TB-68ids');
      const userRows = rowsOf('TB-68users');
      const maybeRows = rowsOf('TB-68maybe');
      if (!r || !r[0] || !idRows || !userRows || !maybeRows) L('TB-68', title, `could not check: ${errOf('TB-68') || errOf('TB-68ids') || errOf('TB-68users') || errOf('TB-68maybe') || 'no row'}`, null, TB68_KEYS);
      else {
        const x = r[0];
        const sent = num(x.sent_attempts) ?? 0;
        const rowsSent = num(x.rows_sent) ?? 0;
        const asks = num(x.asks) ?? 0;
        const overAsked = num(x.rows_sent_more_than_asked) ?? 0;
        const attemptIds = num(x.attempt_ids) ?? 0;
        const attemptIdDup = attemptIds - (num(x.distinct_attempt_ids) ?? 0);
        const rowIdDup = (num(x.row_ids) ?? 0) - (num(x.distinct_row_ids) ?? 0);
        const results = x.attempts_by_result ? Object.entries(typeof x.attempts_by_result === 'string' ? parse(x.attempts_by_result, {}) : x.attempts_by_result).map(([k, v]) => `${k} ${v}`).join(', ') : 'none';
        const head = `meepzo-be sent calls ${sent} (${rowsSent} DM rows, ${asks} re-asks; all calls: ${results}) · the fake received ${fakeDms ?? '?'}`;
        if (fakeMsgs == null) L('TB-68', title, `${head}; the fake's DMs are not known (no fake database)`, null, TB68_KEYS);
        else {
          const fakeIds = new Set(fakeMsgs.map((m) => String(m.id)));
          const fakeIdDup = fakeMsgs.length - fakeIds.size;
          const missing = idRows.map((y) => String(y.message_id)).filter((id) => !fakeIds.has(id));
          // (4) identical DMs per user within 10 min, against what meepzo-be explains for her.
          const explained = new Map(userRows.map((y) => [String(y.user_id), (num(y.asks) || 0) + (num(y.other_run_rows) || 0)]));
          const byUser = new Map();
          for (const m of fakeMsgs) {
            const k = String(m.user_id);
            if (!byUser.has(k)) byUser.set(k, []);
            byUser.get(k).push(m);
          }
          const twice = [];
          for (const [user, list] of byUser) {
            list.sort((a, b) => a.created_at - b.created_at);
            const last = new Map(); // same DM (text; a DM without text: its kind and buttons) → when it last came
            let repeats = 0;
            for (const m of list) {
              const key = m.text != null && m.text !== '' ? `t:${m.text}` : `k:${m.kind}:${m.buttons || ''}`;
              const prev = last.get(key);
              if (prev != null && m.created_at - prev <= TWICE_MS) repeats++;
              last.set(key, m.created_at);
            }
            const ok = explained.get(user) || 0;
            if (repeats > ok) twice.push(`${user}: ${repeats} same DM(s) again, meepzo-be explains ${ok}`);
          }
          // (1) the "maybe sent" calls the fake really received.
          const maybe = matchMaybeSent({ fakeMsgs, storedIds: new Set(idRows.map((y) => String(y.message_id))), maybeRows });
          const fenceOn = attemptIds === sent;
          // With the fence on every sent call's Meta id is stored, so a DM the fake received is a stored id or a matched maybe-sent call.
          const unexplained = fenceOn ? fakeMsgs.filter((m) => !maybe.storedIds.has(String(m.id)) && !maybe.usedIds.has(String(m.id))) : null;
          const want = sent + maybe.matched.length;
          // Erased contacts (only the case's own, ERASE_RULE): their DM rows and sent calls stay on the erased contact,
          // found by its public id and counted in "sent" above. Exact: every erased contact is found erased with her DM
          // rows, and the fake's DMs to these users (old + new contact) = meepzo-be's sent calls to them + maybe sent.
          let erasedText = null;
          let erasedOk = true;
          let erasedCounts = null;
          if (er.length) {
            const eRows = num(x.erased_rows) ?? 0;
            const eWith = num(x.erased_users_with_rows) ?? 0;
            const eSent = num(x.erased_sent_attempts) ?? 0;
            const eUserSent = num(x.erased_users_sent_attempts) ?? 0;
            const eFake = fakeMsgs.filter((m) => erUsers.has(String(m.user_id))).length;
            const eMaybe = maybe.matched.filter((y) => erUsers.has(String(y.user))).length;
            erasedOk = eWith === er.length && eFake === eUserSent + eMaybe;
            erasedCounts = { contacts: er.length, withRows: eWith, rows: eRows, sentCalls: eSent, usersSentCalls: eUserSent, fake: eFake, maybe: eMaybe };
            erasedText = `erased by the owner: ${er.length} contacts (meepzo-be erases in place, the rows stay: ${ERASE_RULE}) · found erased with their DM rows ${eWith} of ${er.length}: ${eRows} DM rows, ${eSent} sent calls (counted above) · the erased users' DMs (old + new contact): the fake received ${eFake} = meepzo-be sent calls ${eUserSent} + maybe sent received ${eMaybe}`;
          }
          const parts = [
            head,
            ...(erasedText ? [erasedText] : []),
            `maybe sent (calls that did not end 'sent': ${maybeRows.length}${maybeRows.length >= 5000 ? '+' : ''}) the fake received ${maybe.matched.length}${maybe.matched.length ? ` (${maybe.matched.slice(0, 5).map((y) => `${y.user} row ${y.rowId} ${y.rowStatus} ${y.resultGroup} → ${y.messageId} ${y.how}`).join('; ')}${maybe.matched.length > 5 ? '; …' : ''})` : ''} · sent calls + maybe sent received ${want} vs the fake received ${fakeDms}`,
            unexplained ? `DMs the fake received that match no meepzo-be id or call ${unexplained.length}${unexplained.length ? ` (${unexplained.slice(0, 5).map((m) => `${m.user_id}: ${m.id}`).join(', ')})` : ''}` : 'DMs matched one by one: not possible (send fence off: no Meta id per sent call), the count decides',
            `message ids meepzo-be stored ${idRows.length}, not received by the fake ${missing.length}${missing.length ? ` (${missing.slice(0, 5).join(', ')})` : ''}`,
            `ids twice: fake ${fakeIdDup}, meepzo-be rows ${rowIdDup}, meepzo-be sent calls ${attemptIdDup}${attemptIds ? '' : " (meepzo-be keeps no Meta id per call: send fence off)"}`,
            `rows sent more often than 1 + re-asks ${overAsked}`,
            `users with the same DM again within 10 min beyond meepzo-be's re-asks and later runs ${twice.length}${twice.length ? ` (${twice.slice(0, 5).join('; ')})` : ''}`,
          ];
          const pass = erasedOk && want === fakeDms && (!unexplained || unexplained.length === 0) && missing.length === 0 && fakeIdDup === 0 && rowIdDup === 0 && attemptIdDup === 0 && overAsked === 0 && twice.length === 0;
          L('TB-68', title, parts.join(' · '), pass, TB68_KEYS);
          const last = groupL[groupL.length - 1];
          last.counts = { erased: erasedCounts, sent, maybeSentCalls: maybeRows.length, maybeSentReceived: maybe.matched.length, fakeDms, unexplained: unexplained ? unexplained.length : null, rowsSent, asks, missingIds: missing.length, fakeIdDup, rowIdDup, attemptIdDup, overAsked, twice: twice.length };
          // Every maybe-sent call the fake received, for the proof (at most 500).
          last.maybeSent = maybe.matched.slice(0, 500);
        }
      }
    }
    // TB-69: the run users' runs in EVERY automation of the account. meepzo-be gives an event to the oldest
    // matching live automation, so an older one with the same trigger may answer instead of the run's
    // own. When that query did not work: only the run's own automations (TB-67status), as before.
    {
      const own = new Set(autos);
      const all = rowsOf('TB-69');
      let runs = Object.values(byStatus).reduce((a, b) => a + (b || 0), 0);
      let ownRuns = runs;
      let completed = byStatus.completed ?? 0;
      const others = new Map(); // public id of an automation that is not the run's own → { automation, automationId, runs }
      if (all) {
        runs = 0;
        ownRuns = 0;
        completed = 0;
        for (const r of all) {
          const n = num(r.runs) || 0;
          runs += n;
          if (r.status === 'completed') completed += n;
          if (own.has(r.automation_id)) ownRuns += n;
          else {
            const o = others.get(r.automation_id) || { automation: r.automation || 'no name', automationId: r.automation_id, runs: 0 };
            o.runs += n;
            others.set(r.automation_id, o);
          }
        }
      }
      // Erased contacts (only the case's own, ERASE_RULE): her bulk run stays on her erased contact (found by its
      // public id, counted in runs above), and her next event after the erase (the case's own, e.g. TB-59's "price"
      // DM) makes a new contact and a new run. Those runs are the case's own, not the bulk's, only when EXACTLY one
      // per erased user: one run of the run's own automation on the erased contact, one completed run of another
      // automation on her new contact after the erase, and no other. Anything else: nothing is taken off, TB-69 fails.
      let caseRuns = null; // { n, completed, ok, text }
      if (er.length) {
        const ur0 = rowsOf('TB-69users');
        if (!ur0) caseRuns = { n: 0, completed: 0, ok: null, text: `erased by the owner: ${er.length} contacts; their runs could not be read (${errOf('TB-69users')})` };
        else {
          const old = new Map();
          const later = new Map();
          const add = (m, k, r) => m.set(k, [...(m.get(k) || []), r]);
          for (const r of ur0) {
            if (r.on_erased) add(old, String(r.user_id), r);
            if (r.after_erase) add(later, String(r.user_id), r);
          }
          const bad = [];
          for (const x of er) {
            const o = old.get(x.userId) || [];
            const l = later.get(x.userId) || [];
            if (o.length !== 1 || !own.has(o[0].automation_id)) bad.push(`${x.userId}: ${o.length} run(s) on her erased contact ${x.contactId} (want 1 of the run's own automation)`);
            if (l.length !== 1 || own.has(l[0].automation_id) || l[0].status !== 'completed') bad.push(`${x.userId}: after her erase ${l.length ? l.map((r) => `${r.automation_id} ${r.status}`).join(', ') : 'no run'} (want 1 completed run of another automation)`);
          }
          const laterAll = [...later.values()].flat();
          const byAuto = new Map();
          for (const r of laterAll) byAuto.set(r.automation_id, { name: r.automation || 'no name', n: (byAuto.get(r.automation_id)?.n || 0) + 1 });
          const ok = bad.length === 0 && laterAll.length === er.length;
          const oldN = [...old.values()].reduce((a, l) => a + l.length, 0);
          caseRuns = {
            n: laterAll.length,
            completed: laterAll.filter((r) => r.status === 'completed').length,
            ok,
            text: `erased by the owner: ${er.length} contacts (meepzo-be erases in place, the runs stay: ${ERASE_RULE}) · their bulk runs on the erased contacts ${oldN} (counted above) · the case's own runs after the erase (her next event, new contact) ${laterAll.length}${byAuto.size ? ` (${[...byAuto].map(([id, v]) => `${v.name} (${id}) ${v.n}`).join(', ')})` : ''}, want exactly ${er.length} (1 per erased user)${bad.length ? ` · wrong ${bad.length}: ${bad.slice(0, 5).join('; ')}` : ''}`,
          };
        }
      }
      const caseN = caseRuns?.ok ? caseRuns.n : 0;
      const caseCompleted = caseRuns?.ok ? caseRuns.completed : 0;
      const parts = [];
      let ends = null; // { completing, wrong }: the run ends by behaviour (null: not read)
      let pass = all || rowsOf('TB-67status') ? true : null;
      if (pass !== null) {
        if (caseRuns) parts.push(caseRuns.text);
        if (caseRuns && caseRuns.ok !== true) pass = false;
        const pz = paused && paused.from && paused.to ? rowsOf('TB-69paused') : null;
        if (paused && paused.from && paused.to) {
          // F27 (TB-57): meepzo-be starts a run only for a comment it processed while the automation was live
          // (automation.service.ts:733 pauseAutomation; a paused automation does not match). Exact: processed before the
          // pause call started → exactly 1 run; processed after the pause call answered → 0 runs; inside the call (a few
          // seconds) → 0 or 1; every run user has her processed comment. Runs in database = the users with a run.
          if (!pz) {
            parts.push(`runs vs the pause: could not check (${errOf('TB-69paused')})`);
            pass = false;
          } else {
            // F38 (6 Dec): processed_at is the intake transaction's START (Postgres now(): instagram-webhook-event.repository.ts:741),
            // but the automation is chosen later in that same transaction by a plain SELECT of live automations
            // (automation.repository.ts:827-845, READ COMMITTED). A transaction that started just before the pause can read
            // the automations after the pause committed: meepzo-be then logs nothing_matched (automation-run.overview.md:55-59)
            // and starts no run, as designed. Exact: such a user counts as "decided after the pause" only when her
            // transaction started at most 15 s before the pause call, she has 0 runs, AND meepzo-be's own comment log
            // says nothing_matched. Every other user processed before the pause still needs exactly 1 run.
            const LATE_MS = 15_000;
            const lateDecided = pz.filter((x) => x.processed_ms != null && Number(x.processed_ms) < paused.from && Number(x.processed_ms) >= paused.from - LATE_MS && Number(x.runs) === 0 && Number(x.nothing_matched) > 0);
            const lateSet = new Set(lateDecided.map((x) => x.user_id));
            const before = pz.filter((x) => x.processed_ms != null && Number(x.processed_ms) < paused.from && !lateSet.has(x.user_id));
            const after = pz.filter((x) => x.processed_ms != null && Number(x.processed_ms) > paused.to);
            const inCall = pz.filter((x) => x.processed_ms != null && Number(x.processed_ms) >= paused.from && Number(x.processed_ms) <= paused.to);
            const noEvent = pz.filter((x) => x.processed_ms == null);
            const wrongBefore = before.filter((x) => Number(x.runs) !== 1);
            const wrongAfter = after.filter((x) => Number(x.runs) !== 0);
            const wrongIn = inCall.filter((x) => Number(x.runs) > 1);
            const want = before.length + inCall.filter((x) => Number(x.runs) === 1).length;
            parts.push(`paused mid-run (keep) ${new Date(paused.from).toISOString()}–${new Date(paused.to).toISOString()}: comment processed before the pause ${before.length} users (want 1 run each, wrong ${wrongBefore.length}) · during the pause call ${inCall.length} (0 or 1 run; ${inCall.filter((x) => Number(x.runs) === 1).length} with a run, wrong ${wrongIn.length}) · after the pause ${after.length} (want 0 runs, wrong ${wrongAfter.length}) · no processed comment ${noEvent.length}`);
            if (lateDecided.length) parts.push(`started ≤ 15 s before the pause but meepzo-be chose the automation after the pause committed (0 runs, its comment log: nothing_matched; F38): ${lateDecided.length} (${lateDecided.slice(0, 5).map((x) => `${x.user_id} ${Math.round((paused.from - Number(x.processed_ms)) / 100) / 10} s before`).join(', ')})`);
            parts.push(`runs in database ${runs}${caseN ? ` − the case's own runs after the erase ${caseN} = ${runs - caseN}` : ''} · users started ${started.length} · want ${want} (the users with a run by the pause rule)`);
            if (wrongBefore.length || wrongAfter.length || wrongIn.length || noEvent.length || runs - caseN !== want || pz.length !== started.length) pass = false;
          }
        } else {
          parts.push(`runs in database ${runs}${caseN ? ` − the case's own runs after the erase ${caseN} = ${runs - caseN}` : ''} · users started ${started.length}`);
          if (runs - caseN !== started.length) pass = false;
        }
        // How each run must end follows her behaviour, not "done in the fake" (a never-tap user is done when
        // her run waits). Users the fake marked done, each with the end of lib/bulk.js expectFor (u.verdict.meepzo):
        // completes → every run of hers completed; never_tap / no_answer → waiting for the button / email / phone;
        // stop → cancelled, opted_out (completed only when her first DM was already the final one).
        const ur = rowsOf('TB-69users');
        if (!ur) {
          parts.push(`run ends by behaviour: could not check (${errOf('TB-69users')})`);
          if (pass === true) pass = null;
        } else {
          const runsBy = new Map();
          for (const r of ur) {
            if (caseN && r.after_erase) continue; // the case's own run after her erase (checked above)
            const k = String(r.user_id);
            if (!runsBy.has(k)) runsBy.set(k, []);
            runsBy.get(k).push(r);
          }
          const groups = new Map(); // expected end → { users, ok, behaviours }
          const wrong = [];
          let unchecked = 0;
          let uncheckedCompleted = 0; // completed runs of users not checked (they count in "completed runs" too)
          let completing = 0;
          let completingRuns = 0;
          for (const u of started) {
            const e = runEndOf(u, br.groups?.[u.g]?.trigger || 'comment');
            if (!e) {
              unchecked++;
              uncheckedCompleted += (runsBy.get(String(u.id)) || []).filter((r) => r.status === 'completed').length;
              continue;
            }
            if (e.status === 'completed') {
              completing++;
              completingRuns += (runsBy.get(String(u.id)) || []).length;
            }
            const key = [e.status, e.waiting_for, e.cancel_reason].filter(Boolean).join(' ');
            const g = groups.get(key) || { users: 0, ok: 0, behaviours: new Set() };
            groups.set(key, g);
            g.users++;
            g.behaviours.add(u.verdict?.behaviour || 'normal');
            const mine = runsBy.get(String(u.id)) || [];
            const bad = mine.filter((r) => r.status !== e.status || (e.waiting_for !== undefined && (r.waiting_for || null) !== e.waiting_for) || (e.cancel_reason !== undefined && (r.cancel_reason || null) !== e.cancel_reason));
            if (mine.length && !bad.length) g.ok++;
            else wrong.push(`${u.id} (${u.verdict?.behaviour || 'normal'}): want ${key}, got ${mine.length ? mine.map((r) => [r.status, r.waiting_for, r.cancel_reason].filter(Boolean).join(' ')).join(', ') : 'no run'}`);
          }
          // Exact: completed runs = the runs of the users whose behaviour completes (+ completed runs of users not checked).
          const wantCompleted = completingRuns + uncheckedCompleted;
          parts.push(`completed runs ${completed}${caseCompleted ? ` − the case's own after the erase ${caseCompleted} = ${completed - caseCompleted}` : ''} · users whose behaviour should complete ${completing} (their runs ${completingRuns}${uncheckedCompleted ? ` + ${uncheckedCompleted} completed runs of users not checked` : ''})`);
          parts.push(`run ends by behaviour: ${[...groups].map(([k, g]) => `${k} ${g.ok}/${g.users} (${[...g.behaviours].join(', ')})`).join(' · ') || 'no done user'}${unchecked ? ` · ${unchecked} user(s) not checked (not done in the fake, or no fixed end)` : ''}`);
          if (wrong.length) parts.push(`wrong ends ${wrong.length}: ${wrong.slice(0, 5).join('; ')}`);
          if (wrong.length) pass = false;
          if (completed - caseCompleted !== wantCompleted || completingRuns < completing) pass = false;
          ends = { completing, wrong: wrong.length };
        }
        const api = br.meepzo?.startedDuringRun;
        if (api != null) {
          // meepzo-be's API count is for the run's own automations: it is compared with their runs.
          parts.push(`meepzo-be's own count (API) ${api}${others.size ? ` · runs of the run's own automations ${ownRuns}` : ''}`);
          if (api !== ownRuns) pass = false;
        }
        if (others.size) parts.push(`answered by other automations: ${[...others.values()].map((o) => `${o.automation} (${o.automationId}) ${o.runs}`).join(', ')}${ownRuns ? ` (and the run's own: ${ownRuns})` : " (none by the run's own)"}${caseN ? ` (of these, the case's own runs after the erase: ${caseN})` : ''}`);
        if (!all) parts.push(`only the run's own automations were counted (the others could not be read: ${errOf('TB-69')})`);
      }
      // The other counters (each read in one snapshot; see the queries for meepzo-be's rules). A sub-check
      // that could not be read makes TB-69 "could not check" (never a pass); a wrong one fails it.
      const subs = {};
      const sub = (key, ok, text) => {
        subs[key] = ok;
        parts.push(text);
        if (ok === false) pass = false;
        else if (ok === null && pass === true) pass = null;
      };
      {
        const m = rowsOf('TB-69month');
        const r = m && m[0];
        if (!m) sub('month', null, `month DM counter: could not check (${errOf('TB-69month')})`);
        else if (!r) sub('month', null, 'month DM counter: could not check (no channel account row for this account)');
        else {
          const counted = num(r.counted) ?? 0;
          const tried = num(r.tried) ?? 0;
          const settledN = num(r.settled) ?? 0;
          sub('month', tried <= counted && counted <= settledN, `month DM counter (period ${r.period_start || 'none'}, slot ${r.slot} of ${r.slot_accounts} account(s)) ${counted} · counted DMs tried ${tried} ≤ it ≤ claimed or settled ${settledN}`);
        }
      }
      {
        const u = rowsOf('TB-69unread');
        const r = u && u[0];
        if (!u || !r) sub('unread', null, `unread counts: could not check (${errOf('TB-69unread') || 'no row'})`);
        else sub('unread', (num(r.wrong) ?? 0) === 0, `unread counts: ${num(r.never_read) ?? 0} of ${num(r.chats) ?? 0} chats never read, ${num(r.wrong) ?? 0} wrong${r.examples ? ` (${[].concat(r.examples).join('; ')})` : ''}`);
      }
      {
        const tg = rowsOf('TB-69tags');
        if (!tg) sub('tags', null, `tag counts: could not check (${errOf('TB-69tags')})`);
        else {
          const wrong = tg.filter((x) => (num(x.counted) ?? 0) + (num(x.pending) ?? 0) !== (num(x.contacts) ?? 0));
          sub('tags', wrong.length === 0, tg.length ? `tag counts: ${tg.length} tag(s), ${wrong.length} wrong${wrong.length ? ` (${wrong.slice(0, 5).map((x) => `${x.tag}: ${x.counted}+${x.pending} vs ${x.contacts} contacts`).join('; ')})` : ''}` : 'tag counts: the run users hold no tag');
        }
      }
      L(
        'TB-69',
        "Counts match: runs (every automation of the account) = users started; every done user's run(s) ended as her behaviour says (completes → completed; never tap → waiting opening_message_button; no answer → waiting email / phone; stop → cancelled opted_out), so completed runs = the runs of the users whose behaviour completes; meepzo-be API count = runs of the run's own automations; month DM counter of this account's slot between the counted DMs tried this period and those claimed or settled (no window delta: the counter keeps no history; one snapshot, slot-scoped, so other lanes cannot skew it); never-read chats of the run users: unread = her messages; the run users' tags: count + pending deltas = live contacts of the account with the tag",
        pass === null ? `could not check: ${[errOf('TB-69') || errOf('TB-67status'), errOf('TB-69users') && `run ends: ${errOf('TB-69users')}`, ...Object.entries(subs).filter(([, v]) => v === null).map(([k]) => `${k}: ${errOf(`TB-69${k}`) || 'no row'}`)].filter(Boolean).join('; ')} · ${parts.join(' · ')}` : parts.join(' · '),
        pass,
        ['TB-69', 'TB-69users', 'TB-67status', 'TB-69month', 'TB-69unread', 'TB-69tags'],
      );
      // The numbers behind the text, for cases that check TB-69 their own way (subsOk: the counter sub-checks;
      // a case that recomputes pass from runs must AND it, else the counters would be dropped).
      const subsOk = Object.values(subs).every((v) => v === true) ? true : Object.values(subs).some((v) => v === false) ? false : null;
      groupL[groupL.length - 1].counts = { erased: caseRuns ? { contacts: er.length, caseRuns: caseRuns.n, ok: caseRuns.ok } : null, runs, ownRuns, completed, completing: ends?.completing ?? null, wrongEnds: ends?.wrong ?? null, others: [...others.values()], subs, subsOk };
    }
    // TB-70
    {
      const r = rowsOf('TB-70');
      if (!r) L('TB-70', 'No webhook stuck in received or queued', `could not check: ${errOf('TB-70')}`, null, ['TB-70', 'TB-70all']);
      else {
        const n = r.reduce((a, x) => a + (num(x.events) || 0), 0);
        L('TB-70', 'No webhook stuck in received or queued', n ? `${n} not finished: ${r.map((x) => `${x.status} ${x.event_kind} ${x.events}`).join(', ')}` : 'none stuck', n === 0, ['TB-70', 'TB-70all']);
      }
    }

    // Users with full proof: 5 samples (done ones first) and every failed one (at most 100).
    const failedList = br.users.filter((u) => u.status === 'failed' || u.status === 'stopped');
    const sampleList = started.filter((u) => u.status === 'done').slice(0, sampleCount);
    while (sampleList.length < sampleCount && started.length > sampleList.length) {
      const next = started.find((u) => !sampleList.includes(u));
      if (!next) break;
      sampleList.push(next);
    }
    const proofIds = digitsOnly([...sampleList, ...failedList.slice(0, 100)].map((u) => u.id));
    let proofRows = {};
    if (withDb && proofIds.length) {
      const sq = standardQueries({ accountUserId: br.accountUserId, userIds: proofIds, startedAt });
      const rr = await runQueries(sq, { env });
      proofRows = { events: rr[0], runs: rr[1], contacts: rr[2] };
    }
    const userProof = (u) => {
      const p = { n: u.n, username: u.username, id: u.id, group: br.groups?.[u.g]?.code || null, status: u.status, step: u.step || null, reason: u.reason || null, ms: u.ms ?? null };
      if (db && u.id) {
        const rows = db.prepare('SELECT * FROM calls WHERE user_id = ? AND created_at >= ? AND created_at <= ? ORDER BY id LIMIT 300').all(String(u.id), startedAt - 1000, winEnd + 10 * 60_000);
        Object.assign(p, splitCalls(rows));
        p.chat = db.prepare('SELECT * FROM messages WHERE user_id = ? ORDER BY created_at, rowid LIMIT 300').all(String(u.id)).map(messageToChat);
      }
      const mine = (q) => (q && q.rows ? q.rows.filter((r) => String(r.user_id) === String(u.id)) : q && q.error ? [{ error: q.error }] : []);
      if (withDb) p.db = { events: mine(proofRows.events), runs: mine(proofRows.runs), contacts: mine(proofRows.contacts) };
      return p;
    };

    const checks = [
      { expect: `Every user finished (${totals.users} users)`, got: `${totals.done} done · ${totals.failed} failed · ${totals.stopped} stopped · ${totals.notStarted} not started · state ${br.state}`, pass: totals.done === totals.users && br.state === 'done' },
      ...groupL.map((l) => ({ expect: `${l.id} ${l.title}: ${l.expect}`, got: l.got, pass: l.pass === true })),
    ];
    const unknown = groupL.filter((l) => l.pass === null);
    const failedL = groupL.filter((l) => l.pass === false);
    let result = checks.every((x) => x.pass) ? 'pass' : 'fail';
    let reason;
    if (result === 'pass') reason = `All ${totals.users} users finished and the 5 group L checks passed.`;
    else {
      const bits = [];
      if (!checks[0].pass) bits.push(`${totals.done} of ${totals.users} users finished${totals.failed ? `, ${totals.failed} failed` : ''}${br.state !== 'done' ? ` (run ${br.state})` : ''}`);
      if (failedL.length) bits.push(`${failedL.map((l) => l.id).join(', ')} failed`);
      if (unknown.length) bits.push(`${unknown.map((l) => l.id).join(', ')} could not be checked (${unknown[0].got.replace(/^could not check: /, '')})`);
      reason = `${bits.join('; ')}.`;
    }
    const allQueries = Object.entries(Q).map(([k, q]) => ({ label: q.label, sql: bindSql(q.sql, q.params), ...(ran[k] ? (ran[k].error ? { error: ran[k].error } : { rows: ran[k].rows.slice(0, 200) }) : { error: errOf(k) || 'not run' }) }));
    return {
      result,
      reason,
      checks,
      webhooks: [],
      metaCalls: [],
      chat: [],
      db: { queries: allQueries },
      checkYourself: {
        sql: Object.values(Q).map((q) => `-- ${q.label}\n${bindSql(q.sql, q.params).trim()};`).join('\n\n'),
        ids: { account: br.accountUserId, automations: autos, users: userIds.slice(0, 50), usersTotal: userIds.length, bulkReport: br.reportFile || null },
      },
      bulk: {
        reportFile: br.reportFile || null,
        settings: br.settings || null,
        totals,
        groupL,
        samples: sampleList.map(userProof),
        failedUsers: failedList.slice(0, 100).map(userProof),
        failedUsersTotal: failedList.length,
        meepzo: br.meepzo || null,
      },
    };
  } finally {
    if (ownDb) ownDb.close();
  }
}

/** Writes a case report straight from a bulk report file (for bulk-test.js and the page's past runs). */
export async function bulkReportToCase(br, caseId, { title = '', lane = null, runner = 'bulk', command = null, group = null, ...opts } = {}) {
  // The group (A … L) is not in the id (TB-6): it comes from BULK-TEST-CASES.md.
  const run = startCaseRun({ caseId, title, list: 'bulk', group: group || listCase(caseId)?.group || null, lane, account: br.account, mode: 'auto', runner, command, startedAt: br.startedAt });
  const body = await bulkToCaseReport(br, caseId, opts);
  return finishCaseRun(run, { ...body, endedAt: br.endedAt || Date.now() });
}
