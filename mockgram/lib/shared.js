// Small shared helpers for Mockgram: safe file writes, a JSON writer that does not block the event loop,
// the event-loop lag monitor, and read-only SQL on magnozy-be's test database (magnozy_ti).
//
// Read-only SQL: psql inside the kit's Postgres container (docker exec), only for statements that start
// with SELECT or WITH, inside a BEGIN READ ONLY transaction that always ends with ROLLBACK.
// The real database "magnozy" is refused.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { rename, unlink, writeFile } from 'node:fs/promises';
import { monitorEventLoopDelay } from 'node:perf_hooks';
import { loadEnv } from './env.js';

const parse = (s, fallback = null) => {
  try {
    return JSON.parse(s);
  } catch {
    return fallback;
  }
};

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
// (7 days). Bulk reports carry loopLagBetween(start, end), so a stall shows in the proof.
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
/* Read-only SQL on magnozy-be's test database                         */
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
 * psql inside meepzo-be's Postgres container (docker exec).
 * Wrapped in BEGIN READ ONLY … ROLLBACK, with a statement limit (statementTimeoutMs, default 20 s; 1–120 s)
 * and a wait for psql of timeoutMs (default: the statement limit + 10 s). Never the real database "magnozy".
 * Returns { rows } or { error }.
 */
/**
 * The Docker box of the COPY database (Mockgram's own Postgres box, made by setup/start.sh).
 * Refuses magnozy-be's own development box, so a Mockgram tool can never read or write your normal database.
 * Returns { container } or { error }.
 */
export function testDbContainer(env = loadEnv()) {
  const container = String(env.MEEPZO_PG_CONTAINER || process.env.MEEPZO_PG_CONTAINER || 'mockgram-postgres').trim();
  if (container === 'magnozy-be-postgres' || container === 'meepzo-postgres') {
    return { error: `Refused: ${container} is magnozy-be's own database box, not Mockgram's copy. Start Mockgram with pnpm mockgram:start.` };
  }
  return { container };
}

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
  // Same box as lib/meepzo-db.js writeSql: Mockgram's own Postgres box (never magnozy-be's own box).
  const box = testDbContainer(env);
  if (box.error) return { error: box.error, sql: stmt };
  const { container } = box;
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
