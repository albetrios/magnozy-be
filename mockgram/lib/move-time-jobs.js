// move-time and meepzo-be's BullMQ fast tickets (test copy only).
//
// The gap (found by S-PSTORY-04, 14 Dec 2026): POST /test/meepzo/move-time moves a waiting outgoing message's
// not_before back in magnozy_ti, but a FAST-lane message (lane 'fast', e.g. a run's 60-min nudge) also has a BullMQ
// DELAYED job in queue instagram-send-fast for the OLD time. meepzo-be's repair (listLateFastMessages →
// addMissingInstagramSendFastMessages) counts a delayed job as "present" and adds none, so the DM still went at the
// real time. This module brings each such job to the moved row's new not_before, right after the move:
//   - new not_before already passed  → Job.promote()          (action 'promoted': it runs now)
//   - new not_before still ahead     → Job.changeDelay(left)  (action 'delay_changed': it runs at the new time)
//   - job already due at/before that → nothing               (action 'none')
// When the job runs, meepzo-be checks not_before again (instagram-send-core.service.ts sendFastMessage →
// readFastReadiness: 'later' puts the ticket back), so a ticket can never send before the row allows it.
//
// What meepzo-be does (read from its source, 14 Dec 2026; paths under src/):
//  - queue name 'instagram-send-fast', job name 'instagram-send-fast-message', job id
//    `fast-<igm_…>-<tries>`, or `fast-<igm_…>-r<asks>-<tries>` when asks > 0 (the repair passes m.tries and m.asks):
//    domains/app/sub-domains/instagram-sending/queues/instagram-send-fast.queue.ts:19-22, :63-76;
//    instagram-sending-repair.service.ts:346-356; instagram-sending-repair.repository.ts:125-128, :286-316.
//  - BullMQ prefix = `${REDIS_KEY_PREFIX}bull` (infrastructure/queue/connection.ts:87-89; the test copy gets
//    REDIS_KEY_PREFIX=magnozy:mockgram: from lib/env.js meepzoTestEnv), connection = REDIS_BULLMQ_URL or REDIS_URL
//    (infrastructure/cache/redis-url.util.ts:19-24), from meepzo-be's .env.local (start-meepzo.js does not set them).
//  - a delayed job's due time is its score in the '<prefix>:<queue>:delayed' sorted set / 4096 (BullMQ 6
//    getDelayedScore.lua); changeDelay(ms) sets it to now + ms (changeDelay-4.lua).
//
// Safety: only queue instagram-send-fast under the prefix 'magnozy:mockgram:bull' (anything else is refused); only the
// job ids of rows the move really changed (same rows before and after, not_before moved by exactly the shift, still
// waiting in the fast lane); a job is changed only when it is 'delayed', its name and data name that same message,
// and it is due later than the new time. The Queue opens with skipMetasUpdate (no write to the queue's meta hash);
// a dry run only reads. BullMQ is meepzo-be's own copy (node_modules/bullmq, read-only use; nothing installed here).
//
// lib/routes/people.js loads this file with import(`…?v=<mtime>`) at each call, so edits here apply without a fake
// restart. Its only entry point is moveTimesWithFastJobs; the rest is exported for tests.
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { readOnlySql } from './case-report.js';
import { MEEPZO_DIR } from './env.js';
import { amountSeconds, envRefusal, personTarget } from './meepzo-db.js';

export const FAST_QUEUE_NAME = 'instagram-send-fast';
export const FAST_JOB_NAME = 'instagram-send-fast-message';
/** The only Redis key prefix this module works under (the test copy's). */
export const TEST_REDIS_PREFIX = 'magnozy:mockgram:';
/** The person groups that move instagram_outgoing_messages.not_before (lib/meepzo-db.js PERSON_TABLES). */
const NOT_BEFORE_GROUPS = ['messages', 'opening', 'limits'];
/** A job due at most this much after the new time is left alone. */
const DUE_SLACK_MS = 1000;
/** Rows "moved by the shift": before − after equals the shift within this (float seconds → ms). */
const SHIFT_SLACK_MS = 2;
/** The whole job step (connect, read, change, close) gives up after this. */
const JOBS_TIMEOUT_MS = 20_000;
const SCORE_FACTOR = 0x1000;

/* ------------------------------------------------------------------ */
/* Small pure helpers                                                  */
/* ------------------------------------------------------------------ */

/** meepzo-be's instagramSendFastMessageJobId (instagram-send-fast.queue.ts:63-76). */
export function fastJobId({ publicId, tries, asks }) {
  const t = Number(tries ?? 0);
  const a = Number(asks ?? 0);
  if (!/^igm_[a-z0-9]+$/.test(String(publicId)) || !Number.isInteger(t) || t < 0 || !Number.isInteger(a) || a < 0) {
    throw new Error(`Not a fast message key: ${JSON.stringify({ publicId, tries, asks })}`);
  }
  return a > 0 ? `fast-${publicId}-r${a}-${t}` : `fast-${publicId}-${t}`;
}

/** The BullMQ prefix of the test copy, or throws when the env is not the test copy's. */
export function bullPrefix(env) {
  const refusal = envRefusal(env);
  if (refusal) throw new Error(refusal);
  const p = String(env?.TEST_REDIS_KEY_PREFIX ?? '');
  if (p !== TEST_REDIS_PREFIX) throw new Error(`Refused: Redis key prefix "${p}" is not the test copy's "${TEST_REDIS_PREFIX}".`);
  return `${p}bull`;
}

/** Does this move (what = groups) move not_before? Same rule as meepzo-db.js groupsOf ('all' or nothing = every group). */
export function movesNotBefore(what) {
  if (what === undefined || what === null || what === '') return true;
  const list = (Array.isArray(what) ? what : String(what).split(',')).map((x) => String(x).trim().toLowerCase()).filter(Boolean);
  if (!list.length || list.includes('all')) return true;
  return list.some((g) => NOT_BEFORE_GROUPS.includes(g));
}

const iso = (ms) => (ms === null || ms === undefined || !Number.isFinite(ms) ? null : new Date(ms).toISOString());

function withTimeout(promise, ms, what) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => (timer = setTimeout(() => reject(new Error(`${what}: no answer in ${Math.round(ms / 1000)} s`)), ms)))]).finally(() => clearTimeout(timer));
}

/* ------------------------------------------------------------------ */
/* Redis / BullMQ                                                      */
/* ------------------------------------------------------------------ */

/** REDIS_* lines of meepzo-be's .env.local (read only). */
function meepzoRedisEnv() {
  const path = join(MEEPZO_DIR, '.env.local');
  const out = {};
  if (!existsSync(path)) return out;
  for (const line of readFileSync(path, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(REDIS_[A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}

/**
 * The test copy's BullMQ Redis: REDIS_BULLMQ_URL or REDIS_URL, shell first, then meepzo-be's .env.local
 * (env.TEST_REDIS_URL, when set in mockgram/.env, wins). Returns { url (no password), options }.
 */
export function bullRedis(env) {
  const local = meepzoRedisEnv();
  const pick = (k) => String(process.env[k] || local[k] || '').trim();
  const raw = String(env?.TEST_REDIS_URL || '').trim() || pick('REDIS_BULLMQ_URL') || pick('REDIS_URL') || 'redis://localhost:6379';
  const u = new URL(raw);
  if (!/^rediss?:$/.test(u.protocol)) throw new Error(`Redis URL is not redis:// (${u.protocol}).`);
  const db = Number(u.pathname.replace(/^\//, '') || 0);
  const options = {
    host: u.hostname || 'localhost',
    port: Number(u.port || 6379),
    db: Number.isInteger(db) ? db : 0,
    ...(u.username ? { username: decodeURIComponent(u.username) } : {}),
    ...(u.password ? { password: decodeURIComponent(u.password) } : {}),
    ...(u.protocol === 'rediss:' ? { tls: { rejectUnauthorized: true } } : {}),
    // As meepzo-be's producers (connection.ts:120-127): fail fast, never buffer.
    maxRetriesPerRequest: null,
    enableOfflineQueue: false,
    commandTimeout: 10_000,
    connectTimeout: 5_000,
  };
  return { url: `${u.protocol}//${options.host}:${options.port}/${options.db}`, options };
}

/** meepzo-be's own BullMQ (CommonJS build), by absolute path. */
export function loadBullmq() {
  const dir = join(MEEPZO_DIR, 'node_modules', 'bullmq');
  const require = createRequire(import.meta.url);
  const lib = require(dir);
  let version = null;
  try {
    version = JSON.parse(readFileSync(join(dir, 'package.json'), 'utf8')).version;
  } catch {}
  return { ...lib, version };
}

/**
 * Opens the test copy's instagram-send-fast queue (read and per-job changes only; no meta write).
 * Returns { queue, client, delayedKey, prefix, redis, version, close }.
 */
export async function openFastQueue(env) {
  const prefix = bullPrefix(env);
  const redis = bullRedis(env);
  const { Queue, version } = loadBullmq();
  const queue = new Queue(FAST_QUEUE_NAME, { connection: redis.options, prefix, skipMetasUpdate: true });
  let lastError = null;
  queue.on('error', (e) => (lastError = e)); // an unheard 'error' event would crash the fake
  const close = async () => {
    try {
      await withTimeout(queue.close(), 3000, 'closing the queue');
    } catch {
      try {
        await queue.disconnect();
      } catch {}
    }
  };
  try {
    await withTimeout(queue.waitUntilReady(), 8000, `Redis ${redis.url}`);
  } catch (e) {
    await close();
    throw new Error(`${e.message}${lastError ? ` (${lastError.message})` : ''}`);
  }
  const delayedKey = queue.keys.delayed;
  const want = `${prefix}:${FAST_QUEUE_NAME}:delayed`;
  if (delayedKey !== want) {
    await close();
    throw new Error(`Refused: the queue's delayed key is ${delayedKey}, not ${want}.`);
  }
  const client = await queue.getBackend().client;
  return { queue, client, delayedKey, prefix, redis, version, close };
}

/** A delayed job's due time (ms) from its score, or null when it is not in the delayed set. */
async function dueMsOf(fq, jobId) {
  const score = await fq.client.zscore(fq.delayedKey, jobId);
  return score === null || score === undefined ? null : Math.floor(Number(score) / SCORE_FACTOR);
}

/**
 * Looks at one moved row's ticket and decides (nothing changes here).
 * row: { public_id, tries, asks, message_type?, new_ms (the new not_before in ms, or null when not known yet) }.
 * Returns { message, message_type, jobId, from, would, due_at, new_not_before, why?, job? }.
 */
export async function inspectFastJob(fq, row, nowMs = Date.now()) {
  const jobId = fastJobId({ publicId: row.public_id, tries: row.tries, asks: row.asks });
  const base = { message: row.public_id, ...(row.message_type ? { message_type: row.message_type } : {}), jobId, new_not_before: iso(row.new_ms) };
  const job = await fq.queue.getJob(jobId);
  if (!job) return { ...base, from: 'missing', would: 'none', why: 'no job with this id (the repair adds one once the message is over a minute late)' };
  const state = await job.getState();
  if (state !== 'delayed') return { ...base, from: state, would: 'none', why: `the job is ${state}, not delayed` };
  if (job.name !== FAST_JOB_NAME || job.data?.instagramMessagePublicId !== row.public_id) {
    return { ...base, from: 'delayed', would: 'none', why: `the job's name/data (${job.name}, ${job.data?.instagramMessagePublicId}) is not this message: left alone` };
  }
  const dueMs = await dueMsOf(fq, jobId);
  const out = { ...base, from: 'delayed', due_at: iso(dueMs), job };
  if (row.new_ms === null || row.new_ms === undefined) return { ...out, would: 'promoted or delay_changed', why: 'the shift (to: before_midnight) is worked out inside the move' };
  if (dueMs === null) return { ...out, would: 'none', why: 'not in the delayed set any more' };
  const target = Math.max(row.new_ms, nowMs);
  if (dueMs <= target + DUE_SLACK_MS) return { ...out, would: 'none', why: 'the job is already due at or before the new time' };
  return { ...out, would: row.new_ms <= nowMs ? 'promoted' : 'delay_changed' };
}

/** Carries out one decision from inspectFastJob. Returns the entry with action (and due_after). */
export async function applyFastJob(fq, entry, { ErrorCode } = {}) {
  const { job, ...rest } = entry;
  if (!job || (entry.would !== 'promoted' && entry.would !== 'delay_changed')) return { ...rest, action: 'none' };
  const notInState = (e) => e?.code === (ErrorCode?.JobNotInState ?? -3) || e?.code === (ErrorCode?.JobNotExist ?? -1);
  const newMs = Date.parse(entry.new_not_before);
  let action = entry.would;
  try {
    const left = Math.round(newMs - Date.now());
    if (action === 'promoted' || left <= 0) {
      await job.promote();
      action = 'promoted';
    } else {
      await job.changeDelay(left);
    }
  } catch (e) {
    if (!notInState(e)) throw e;
    return { ...rest, action: 'none', why: 'the job left the delayed state just before the change (it runs, or it finished)' };
  }
  const dueAfter = action === 'delay_changed' ? await dueMsOf(fq, entry.jobId) : null;
  return { ...rest, action, ...(dueAfter !== null ? { due_after: iso(dueAfter) } : { state_after: await job.getState().catch(() => null) }) };
}

/* ------------------------------------------------------------------ */
/* Rows                                                                */
/* ------------------------------------------------------------------ */

/** Her waiting fast-lane messages with a not_before (read-only), same people as the move (personTarget). */
export async function readWaitingFastRows(env, { igUserId, accountUserId }) {
  const target = personTarget(String(igUserId), accountUserId ? String(accountUserId) : null);
  const r = await readOnlySql(
    `SELECT m.organization_id, m.id, m.public_id, m.message_type, m.lane, m.status, m.tries, m.asks,
       (extract(epoch FROM m.not_before) * 1000)::float8 AS not_before_ms
     FROM app.instagram_outgoing_messages m
     WHERE (m.organization_id, m.contact_id) IN (${target})
       AND m.lane = 'fast' AND m.status = 'waiting' AND m.not_before IS NOT NULL
     ORDER BY m.id`,
    [],
    { env },
  );
  if (r.error) throw new Error(`reading her waiting fast messages: ${r.error}`);
  return r.rows.map((x) => ({ ...x, key: `${x.organization_id}:${x.id}`, not_before_ms: Number(x.not_before_ms) }));
}

/**
 * The rows the move really changed: in both reads, still waiting in the fast lane, and not_before earlier by the shift.
 * Returns [{ public_id, tries, asks, message_type, old_ms, new_ms }].
 */
export function movedRows(before, after, shiftSeconds) {
  const shiftMs = Number(shiftSeconds) * 1000;
  if (!Number.isFinite(shiftMs) || shiftMs <= 0) return [];
  const old = new Map(before.map((x) => [x.key, x]));
  const out = [];
  for (const a of after) {
    const b = old.get(a.key);
    if (!b || b.public_id !== a.public_id) continue;
    if (Math.abs(b.not_before_ms - a.not_before_ms - shiftMs) > SHIFT_SLACK_MS) continue;
    out.push({ public_id: a.public_id, tries: a.tries, asks: a.asks, message_type: a.message_type, old_ms: b.not_before_ms, new_ms: a.not_before_ms });
  }
  return out;
}

/* ------------------------------------------------------------------ */
/* Entry point for lib/routes/people.js                                */
/* ------------------------------------------------------------------ */

/** Runs fn with the fast queue open (always closed after). */
async function withFastQueue(env, fn) {
  const fq = await openFastQueue(env);
  try {
    return await fn(fq);
  } finally {
    await fq.close();
  }
}

/**
 * The jobs part for rows (decide, and apply unless dryRun). Errors are given back, never thrown: one job's error is
 * kept on its entry (and in jobs_error), and the entries done before a timeout or a lost connection are still listed.
 */
export async function fastJobsFor(env, rows, { dryRun = false } = {}) {
  if (!rows.length) return { jobs: [] };
  const jobs = [];
  const errors = [];
  const info = {};
  try {
    await withTimeout(
      withFastQueue(env, async (fq) => {
        Object.assign(info, { jobs_queue: `${fq.prefix}:${FAST_QUEUE_NAME}`, jobs_redis: fq.redis.url, jobs_bullmq: fq.version });
        const { ErrorCode } = loadBullmq();
        for (const row of rows) {
          let entry = null;
          try {
            entry = await inspectFastJob(fq, row);
            if (dryRun) {
              const { job, ...rest } = entry;
              jobs.push({ ...rest, action: 'none' });
            } else {
              jobs.push(await applyFastJob(fq, entry, { ErrorCode }));
            }
          } catch (e) {
            const { job, ...rest } = entry || { message: row.public_id };
            jobs.push({ ...rest, action: 'none', error: e.message });
            errors.push(`${row.public_id}: ${e.message}`);
          }
        }
      }),
      JOBS_TIMEOUT_MS,
      'BullMQ fast tickets',
    );
  } catch (e) {
    errors.push(e.message);
  }
  return { jobs, ...info, ...(errors.length ? { jobs_error: errors.join('; ') } : {}) };
}

/**
 * moveTimesBack (lib/meepzo-db.js, passed in) plus the fast tickets of the rows it moved.
 * args: moveTimesBack's own options ({ igUserId, accountUserId, minutes|hours|days|to, what, accountTimes, dryRun }).
 * Returns { result (moveTimesBack's answer, unchanged), jobs: { jobs: [...], jobs_note?, jobs_error?, jobs_queue?, jobs_redis?, jobs_bullmq? } }.
 * Each jobs[] entry: { message, message_type, jobId, from ('delayed' | 'missing' | another BullMQ state), would, action
 * ('promoted' | 'delay_changed' | 'none'; always 'none' in a dry run), new_not_before, due_at (before), due_after?, why? }.
 * Errors of moveTimesBack go up unchanged; errors of the ticket step come back as jobs.jobs_error (the move is saved).
 */
export async function moveTimesWithFastJobs(env, moveTimesBack, args) {
  const dryRun = !!args.dryRun;
  const touches = movesNotBefore(args.what);
  if (dryRun) {
    const result = await moveTimesBack(env, args);
    if (!touches) return { result, jobs: { jobs: [], jobs_note: 'This move does not move not_before (groups), so no ticket changes.' } };
    let rows;
    try {
      rows = await readWaitingFastRows(env, args);
    } catch (e) {
      return { result, jobs: { jobs: [], jobs_error: e.message } };
    }
    let shift = null;
    if (!args.to) {
      try {
        shift = Number(result.shift_seconds ?? amountSeconds(args));
      } catch {}
    }
    const planned = rows.map((x) => ({ public_id: x.public_id, tries: x.tries, asks: x.asks, message_type: x.message_type, new_ms: shift === null ? null : x.not_before_ms - shift * 1000 }));
    const jobs = await fastJobsFor(env, planned, { dryRun: true });
    return { result, jobs: { ...jobs, jobs_note: 'Dry run: no ticket changed. "would" is what the real move does to each waiting fast-lane message\'s delayed ticket.' } };
  }

  // Real run: her waiting fast rows before, the move, the same rows after.
  let before = null;
  let beforeError = null;
  if (touches) {
    try {
      before = await readWaitingFastRows(env, args);
    } catch (e) {
      beforeError = e.message;
    }
  }
  const result = await moveTimesBack(env, args);
  if (!touches) return { result, jobs: { jobs: [], jobs_note: 'This move does not move not_before (groups), so no ticket changes.' } };
  if (beforeError) return { result, jobs: { jobs: [], jobs_error: `before the move: ${beforeError}` } };
  if (!before.length) return { result, jobs: { jobs: [], jobs_note: 'She had no waiting fast-lane message with a not_before.' } };
  let after;
  try {
    after = await readWaitingFastRows(env, args);
  } catch (e) {
    return { result, jobs: { jobs: [], jobs_error: `after the move: ${e.message}` } };
  }
  const rows = movedRows(before, after, result.shift_seconds);
  if (!rows.length) return { result, jobs: { jobs: [], jobs_note: 'No waiting fast-lane message was moved (shift 0, or they left waiting meanwhile).' } };
  const jobs = await fastJobsFor(env, rows, { dryRun: false });
  return { result, jobs };
}
