// Progress-based waits for the bulk cases (groups A–L), BIG size only.
//
// With the big sizes on many lanes at once, magnozy-be (one api + one worker) is slower but correct: a fixed wait
// made for the small size ends before it is done. So a wait here first does what it did before (the fixed
// wait). When that is over and the thing is not done yet, a big run (t.big) waits on WHILE magnozy-be still makes
// progress: in the last PROGRESS_QUIET_MS (5 min) this case's account got webhook events finished, runs started
// or ended, contacts made or DMs sent (read-only SQL on magnozy_ti), or the wait's own count rose (e.g. users with
// their DM in the fake), or this account still has events waiting while magnozy-be finishes other accounts' events
// (its intake works through one backlog). It stops at the hard limit (lib/bulk-time.js waitHardEndAt: the case time
// limit minus a margin). Then the check runs exactly as before: nothing is made weaker, only the wait is longer.
// The report log (and the report note) says when a wait was extended, why, how long it waited, the backlog
// (received / queued events of the account and of all accounts) and the progress rate.
// A snapshot read that fails under load ("canceling statement due to statement timeout") is "unknown", never
// "no progress" (F13, TB-56): the wait goes on and stops only after PROGRESS_QUIET_MS of failed reads in a row
// with no progress seen (waitStep); the summary counts the failed reads. A wait without its own count (one
// user's DM) watches this account's DMs in the fake instead (laneDmCount), so the slow lane moving counts.
import { PROGRESS_QUIET_MS, waitHardEndAt } from './bulk-time.js';
import { readOnlySql } from './shared.js';

const MIN = 60_000;
/** A snapshot is read again after this long (many waits of one case share it). */
const SNAP_TTL_MS = 15_000;
const QUIET_SQL = `${Math.round(PROGRESS_QUIET_MS / 1000)} seconds`;

/** Is the progress-based wait on for this case? Only for a bulk case run with the big size (batch big: true). */
export const progressOn = (t) => t?.big === true && t?.def?.list === 'bulk';

/** The hard end (ms) of a wait of this case: its time limit minus a margin (lib/bulk-time.js). */
export const hardEndOf = (t) => waitHardEndAt(Number(t?.caseEndsAt), Number(t?.timeLimitMs));

const mins = (ms) => (ms >= MIN ? `${Math.round(ms / 6000) / 10} min` : `${Math.round(ms / 1000)} s`);
const clock = (ms) => new Date(ms).toISOString().slice(11, 16);

/* ---------------- what magnozy-be did (read-only SQL) ---------------- */

// Two reads, so the one a wait mainly needs stays cheap under load (bug F2: one big 14-count SELECT took ~26 s
// with a 5k–11k webhook backlog, over the 20 s statement limit):
// WAIT_SQL (fast, uses the partial "pending" index): events still received / queued of one account (by its
// Instagram id, $1) since a time ($2), and of all accounts (last 2 days).
export const WAIT_SQL = `SELECT
 count(*) FILTER (WHERE e.instagram_user_id = $1 AND e.created_at >= $2::timestamptz AND e.status = 'received') AS acct_received,
 count(*) FILTER (WHERE e.instagram_user_id = $1 AND e.created_at >= $2::timestamptz AND e.status = 'queued') AS acct_queued,
 count(*) FILTER (WHERE e.created_at >= now() - interval '2 days' AND e.status = 'received') AS all_received,
 count(*) FILTER (WHERE e.created_at >= now() - interval '2 days' AND e.status = 'queued') AS all_queued
FROM app.instagram_webhook_events e
WHERE e.status IN ('received', 'queued') AND e.created_at >= LEAST($2::timestamptz, now() - interval '2 days')`;

// PROGRESS_SQL (slower: seq scans of today's partitions): what got done; "recent" = in the last PROGRESS_QUIET_MS
// ($3). One scan per table (FILTER), read with a longer statement limit, and only an extra progress signal: a
// wait never ends because this read failed.
export const PROGRESS_SQL = `WITH ca AS (SELECT id FROM app.channel_accounts WHERE provider_account_id = $1),
ev AS (SELECT count(*) AS acct_finished, count(*) FILTER (WHERE coalesce(e.processed_at, e.updated_at) >= now() - $3::interval) AS acct_finished_recent
  FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.created_at >= $2::timestamptz AND e.status NOT IN ('received', 'queued')),
al AS (SELECT count(*) AS all_finished_recent FROM app.instagram_webhook_events e
  WHERE e.created_at >= now() - interval '2 days' AND e.status NOT IN ('received', 'queued') AND coalesce(e.processed_at, e.updated_at) >= now() - $3::interval),
ru AS (SELECT count(*) AS runs, count(*) FILTER (WHERE r.started_at >= now() - $3::interval OR r.ended_at >= now() - $3::interval) AS runs_recent
  FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id WHERE c.channel_account_id IN (SELECT id FROM ca) AND r.started_at >= $2::timestamptz),
co AS (SELECT count(*) FILTER (WHERE c.created_at >= $2::timestamptz) AS contacts, count(*) FILTER (WHERE c.created_at >= now() - $3::interval) AS contacts_recent
  FROM app.contacts c WHERE c.channel_account_id IN (SELECT id FROM ca) AND c.created_at >= LEAST($2::timestamptz, now() - $3::interval)),
om AS (SELECT count(*) FILTER (WHERE m.status = 'sent') AS sent, count(*) FILTER (WHERE m.status = 'sent' AND m.sent_at >= now() - $3::interval) AS sent_recent,
  count(*) FILTER (WHERE m.status IN ('waiting', 'sending') AND (m.not_before IS NULL OR m.not_before <= now() + interval '2 minutes')) AS due
  FROM app.instagram_outgoing_messages m WHERE m.channel_account_id IN (SELECT id FROM ca) AND m.created_at >= $2::timestamptz)
SELECT * FROM ev, al, ru, co, om`;
/** Statement limits (ms): the fast read keeps the usual 20 s; the progress read gets 60 s. */
const WAIT_SQL_TIMEOUT_MS = 20_000;
const PROGRESS_SQL_TIMEOUT_MS = 60_000;
/** The progress read is kept this long (its counts look back PROGRESS_QUIET_MS anyway). */
const PROGRESS_TTL_MS = 60_000;

const numRow = (row) => Object.fromEntries(Object.entries(row || {}).map(([k, v]) => [k, Number(v) || 0]));
const cache = new WeakMap(); // t → Map(key → { at, promise })
const sinceIso = (since) => new Date((Number(since) || Date.now()) - MIN).toISOString();

function cached(t, key, ttl, fresh, make) {
  let m = cache.get(t);
  if (!m) cache.set(t, (m = new Map()));
  const hit = m.get(key);
  if (!fresh && hit && Date.now() - hit.at < ttl) return hit.promise;
  const promise = make();
  m.set(key, { at: Date.now(), promise });
  return promise;
}

/** The fast read (WAIT_SQL): { acct_received, acct_queued, all_received, all_queued, at } or { error }. Never throws. */
export function waitSnapshot(t, { account = t.accountUserId, since = t.startedAt, fresh = false } = {}) {
  return cached(t, `wait|${account}|${since}`, SNAP_TTL_MS, fresh, () =>
    readOnlySql(WAIT_SQL, [String(account), sinceIso(since)], { env: t.env, statementTimeoutMs: WAIT_SQL_TIMEOUT_MS })
      .then((r) => (r.error ? { error: r.error, at: Date.now() } : { ...numRow(r.rows?.[0]), at: Date.now() }))
      .catch((e) => ({ error: e.message, at: Date.now() })),
  );
}

/** The slower read (PROGRESS_SQL): the done / recent counts, or { error }. Never throws. */
export function progressSnapshot(t, { account = t.accountUserId, since = t.startedAt, fresh = false } = {}) {
  return cached(t, `progress|${account}|${since}`, PROGRESS_TTL_MS, fresh, () =>
    readOnlySql(PROGRESS_SQL, [String(account), sinceIso(since), QUIET_SQL], { env: t.env, statementTimeoutMs: PROGRESS_SQL_TIMEOUT_MS })
      .then((r) => (r.error ? { error: r.error, at: Date.now() } : { ...numRow(r.rows?.[0]), at: Date.now() }))
      .catch((e) => ({ error: e.message, at: Date.now() })),
  );
}

/**
 * What magnozy-be did for one account since a time: the fast read + the progress read (not kept in the report:
 * only the summary is). Never throws. { error } when the fast read failed; { …fast, progressError } when only
 * the progress read failed (its counts are then missing, not 0).
 */
export async function snapshot(t, { account = t.accountUserId, since = t.startedAt, fresh = false } = {}) {
  const w = await waitSnapshot(t, { account, since, fresh });
  if (w.error) return { error: w.error, at: w.at };
  const p = await progressSnapshot(t, { account, since, fresh });
  if (p.error) return { ...w, progressError: p.error };
  return { ...p, ...w };
}

const orQ = (v) => (v == null ? '?' : v);
/** The backlog in words: "this account received R, queued Q · all accounts received A, queued B". */
export const backlogText = (s) =>
  s && !s.error ? `this account: received ${s.acct_received}, queued ${s.acct_queued}, due DMs ${orQ(s.due)} · all accounts: received ${s.all_received}, queued ${s.all_queued}` : `not readable (${s?.error || 'no answer'})`;
/** The progress of the last PROGRESS_QUIET_MS in words. */
export const rateText = (s) => {
  if (!s || s.error) return 'not readable';
  if (s.progressError) return `progress counts not readable (${s.progressError})`;
  const per = PROGRESS_QUIET_MS / MIN;
  const r = (x) => Math.round((x / per) * 10) / 10;
  return `last ${per} min: this account ${s.acct_finished_recent} events finished (${r(s.acct_finished_recent)}/min), ${s.runs_recent} runs started or ended, ${s.contacts_recent} contacts made, ${s.sent_recent} DMs sent (${r(s.sent_recent)}/min) · all accounts ${s.all_finished_recent} events finished (${r(s.all_finished_recent)}/min)`;
};

/** Which signals (keys) count as progress. 'global' = this account still has events waiting while magnozy-be finishes other events. */
export const ALL_SIGNALS = ['events', 'runs', 'contacts', 'sent', 'global'];

/** Did magnozy-be make progress in the last PROGRESS_QUIET_MS (by the snapshot)? Returns the reasons (empty = none or not readable). */
export function progressReasons(s, signals = ALL_SIGNALS) {
  if (!s || s.error || s.progressError) return [];
  const on = new Set(signals);
  const out = [];
  if (on.has('events') && s.acct_finished_recent > 0) out.push(`${s.acct_finished_recent} events of this account finished`);
  if (on.has('runs') && s.runs_recent > 0) out.push(`${s.runs_recent} runs started or ended`);
  if (on.has('contacts') && s.contacts_recent > 0) out.push(`${s.contacts_recent} contacts made`);
  if (on.has('sent') && s.sent_recent > 0) out.push(`${s.sent_recent} DMs sent`);
  if (on.has('global') && s.acct_received + s.acct_queued > 0 && s.all_finished_recent > 0) out.push(`this account still has ${s.acct_received + s.acct_queued} events waiting while magnozy-be finished ${s.all_finished_recent} events of all accounts (one intake backlog)`);
  return out;
}

/* ---------------- magnozy-be pausing on purpose (F12, TB-7) ---------------- */

// After a fake freeze magnozy-be's watch stops every account (app.sending_states.all_stop_until: 5 · 10 · 20 ·
// 40 min), then one test send, then a 5-min release spread (all_release_started_at), then half speed. A lane can
// also be in its own error stop (or its organization's stop, written on each lane). Then nothing moves on
// purpose: "no progress" is not a stall. While such a pause (or its test / release) holds, or ended less than
// PAUSE_GRACE_MS ago, the waits go on (still at most until their hard limit / cap). Read-only, one cheap query.
export const PAUSE_GRACE_MS = 2 * MIN;
/** instagram-sending.constants.ts:437 allReleaseSpreadMinutes: 5. */
export const RELEASE_SPREAD_MS = 5 * MIN;
/** The all-accounts test (stop over, no release yet) counts at most this long after the stop's end. */
export const TEST_DUE_MAX_MS = 10 * MIN;
/** magnozy-be's rules (file:line in magnozy-be/src/domains/app/sub-domains/instagram-sending/). */
export const PAUSE_RULES = {
  all_stop: 'sending-state.service.ts:187-188 all-accounts stop (started by instagram-sending-watch.service.ts:186-193, 5·10·20·40 min: instagram-sending.constants.ts:624)',
  all_test: 'sending-state.service.ts:190-195 the one all-accounts test after the stop',
  all_release: 'sending-state.service.ts:196-198 + instagram-send-core.service.ts:866 release spread (5 min, instagram-sending.constants.ts:437)',
  lane_stop: "instagram-send-lane.service.ts:518 the lane's error stop (organization stop: :577)",
  lane_hold: 'instagram-send-core.service.ts:861-866 the lane held (wait_reason stop/test)',
};
/** sending_states (one row; RLS-exempt for the superuser psql of readOnlySql) + this account's send lanes ($1: Instagram id). */
export const PAUSE_SQL = `SELECT s.all_stop_reason, s.all_stop_until, s.testing_until AS all_testing_until, s.all_release_started_at,
 (SELECT coalesce(json_agg(json_build_object('lane', l.lane, 'state', l.state, 'stop_reason', l.stop_reason, 'stop_until', l.stop_until, 'wait_reason', l.wait_reason, 'next_run_at', l.next_run_at) ORDER BY l.lane), '[]'::json)
   FROM app.instagram_send_lanes l JOIN app.channel_accounts ca ON ca.id = l.channel_account_id
   WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked') AS lanes
FROM (SELECT 1) one LEFT JOIN app.sending_states s ON s.id = 1`;

const tsOf = (v) => {
  if (v == null || v === '') return null;
  const n = v instanceof Date ? v.getTime() : typeof v === 'number' ? v : Date.parse(v);
  return Number.isFinite(n) ? n : null;
};

/**
 * Is magnozy-be pausing on purpose now? Pure (unit-checkable). row: a PAUSE_SQL row (or null); now: ms; lanes:
 * only these lanes' own stops count (null: every lane of the account). The all-accounts pause always counts.
 * Returns { active, items: [{ kind, lane, until, text, rule }], until, text, rule }.
 */
export function pauseState(row, now, { lanes = null, graceMs = PAUSE_GRACE_MS, spreadMs = RELEASE_SPREAD_MS, testMaxMs = TEST_DUE_MAX_MS } = {}) {
  const items = [];
  const reason = row?.all_stop_reason;
  const stopEnd = tsOf(row?.all_stop_until);
  if (reason != null && stopEnd != null) {
    const rel = tsOf(row.all_release_started_at);
    const testEnd = tsOf(row.all_testing_until);
    if (stopEnd > now - graceMs) {
      items.push({ kind: 'all_stop', lane: null, until: stopEnd, text: `magnozy-be's all-accounts pause (${reason}) until ${clock(stopEnd)} UTC`, rule: PAUSE_RULES.all_stop });
    } else if (rel == null) {
      if ((testEnd != null && testEnd > now - graceMs) || now - stopEnd < testMaxMs) {
        const until = Math.max(testEnd ?? 0, now);
        items.push({ kind: 'all_test', lane: null, until, text: `magnozy-be's all-accounts pause (${reason}) ended ${clock(stopEnd)} UTC; its one test send ${testEnd != null && testEnd > now ? `runs until ${clock(testEnd)} UTC` : 'is due'} before the release`, rule: PAUSE_RULES.all_test });
      }
    } else if (rel + spreadMs > now - graceMs) {
      items.push({ kind: 'all_release', lane: null, until: rel + spreadMs, text: `magnozy-be's release after its all-accounts pause (${reason}), spread until ${clock(rel + spreadMs)} UTC`, rule: PAUSE_RULES.all_release });
    }
  }
  const want = lanes ? new Set(lanes) : null;
  for (const l of Array.isArray(row?.lanes) ? row.lanes : []) {
    if (!l || (want && !want.has(l.lane))) continue;
    const su = tsOf(l.stop_until);
    const nr = tsOf(l.next_run_at);
    if (l.stop_reason != null && su != null && su > now - graceMs) {
      items.push({ kind: 'lane_stop', lane: l.lane, until: su, text: `this account's ${l.lane} lane stopped (${l.stop_reason}) until ${clock(su)} UTC`, rule: PAUSE_RULES.lane_stop });
    } else if ((l.wait_reason === 'stop' || l.wait_reason === 'test') && nr != null && nr > now - graceMs) {
      items.push({ kind: 'lane_hold', lane: l.lane, until: nr, text: `this account's ${l.lane} lane held (${l.wait_reason}) until ${clock(nr)} UTC`, rule: PAUSE_RULES.lane_hold });
    }
  }
  if (!items.length) return { active: false, items, until: null, text: null, rule: null };
  return { active: true, items, until: Math.max(...items.map((i) => i.until)), text: items.map((i) => i.text).join('; '), rule: [...new Set(items.map((i) => i.rule))].join('; ') };
}

/** The pause read (PAUSE_SQL) of one account: { row, at } or { error }. Never throws. */
export function pauseSnapshot(t, { account = t.accountUserId, fresh = false } = {}) {
  return cached(t, `pause|${account}`, SNAP_TTL_MS, fresh, () =>
    readOnlySql(PAUSE_SQL, [String(account)], { env: t.env, statementTimeoutMs: WAIT_SQL_TIMEOUT_MS })
      .then((r) => (r.error ? { error: r.error } : { row: r.rows?.[0] || null, at: Date.now() }))
      .catch((e) => ({ error: e.message })),
  );
}
/** pauseState of this account now ({ active: false, error } when not readable). */
export async function magnozyPausing(t, { account = t.accountUserId } = {}) {
  const s = await pauseSnapshot(t, { account });
  if (s.error) return { active: false, error: s.error, items: [] };
  return pauseState(s.row, Date.now());
}
/** Keeps the pauses a wait went through (rec: { since, until, items: { kind|lane: item } }; the latest item of each kind). */
export function notePause(rec, p, now = Date.now()) {
  if (!p?.active) return rec || null;
  const r = rec || { since: now, until: p.until, items: {} };
  r.until = Math.max(r.until, p.until);
  for (const i of p.items) r.items[`${i.kind}|${i.lane || ''}`] = i;
  return r;
}
/** "waited through magnozy-be's all-accounts pause (instagram_down) until HH:MM UTC (rule file:line)" ('' when none). */
export function pauseText(rec) {
  if (!rec) return '';
  const l = Object.values(rec.items || {});
  return `waited through ${l.map((i) => `${i.text} (rule ${i.rule})`).join('; ')} — magnozy-be pausing on purpose, counted as "keep waiting" (not "no progress") until ${clock(rec.until)} UTC + ${mins(PAUSE_GRACE_MS)}`;
}

/* ---------------- report notes ---------------- */

/**
 * Keeps a line about an extended wait for the report note (t.waitNotes, set by case-runner.js makeT). Waits of
 * one group (e.g. many users' DM waits) become one line: how many were extended and the longest.
 */
export function addWaitNote(t, group, text, waitedMs) {
  if (!Array.isArray(t.waitNotes)) t.waitNotes = [];
  const g = t.waitNotes.find((x) => x.group === group);
  if (!g) t.waitNotes.push({ group, text, n: 1, longestMs: waitedMs });
  else {
    g.n++;
    if (waitedMs > g.longestMs) Object.assign(g, { text, longestMs: waitedMs });
  }
}
/** The report note part of the waits (case-runner.js puts it in the note). */
export function waitNotesText(t) {
  const l = Array.isArray(t?.waitNotes) ? t.waitNotes : [];
  if (!l.length) return null;
  return `Waits extended for the big size (magnozy-be was still making progress): ${l.map((g) => (g.n > 1 ? `${g.group} ×${g.n}, the longest: ${g.text}` : g.text)).join(' | ')}`;
}

/* ---------------- the wait ---------------- */

/** This account's DMs in the fake (B11 from magnozy-be, 200), read again at most every SNAP_TTL_MS (shared by the waits of one case). */
export function laneDmCount(t) {
  return cached(t, 'lane-dms', SNAP_TTL_MS, false, async () => {
    try {
      return typeof t.calls === 'function' ? t.calls({ code: 'B11', dir: 'app', status: 200 }).length : null;
    } catch {
      return null;
    }
  });
}

/** A new state for waitStep (one per waitProgress extension). */
export const newWaitState = () => ({ reads: 0, failedReads: 0, failStreakAt: null, lastErr: null, lastProgressAt: null, lastKey: null, lastAt: null });

/**
 * The decision of waitProgress for one snapshot (pure, so it can be tested). snap: a snapshot() result (may be
 * { error } or { …, progressError }); now: ms. opts: reasons = progressReasons(snap, signals); localMoveAt = when
 * the wait's own count (or this account's DMs in the fake) last rose (null: never); signals; quietMs.
 * Returns { action: 'wait' | 'stop', why, reasons, unknown } (unknown: this snapshot was not readable). A snapshot
 * seen again (same `at`: the reads are cached 15 s and the wait looks every `every` ms) is counted once. Rules:
 *  - progress (reasons, or the wait's own count rose in the last quietMs) → wait.
 *  - readable and no progress → stop (as before; the caller still keeps waiting while magnozy-be pauses on purpose).
 *  - NOT readable (F13: "canceling statement due to statement timeout" under load) = unknown, never "stalled":
 *    with the fast read readable, a change of the waiting counts counts as progress (this account's received +
 *    queued; all accounts' while this account has some: as settleStep). Stop only once the reads failed in a
 *    row for quietMs and no progress was seen for quietMs (the last readable progress, count rise or
 *    waiting-count change), i.e. both. The hard end stays the caller's.
 */
export function waitStep(st, snap, now, { reasons = [], localMoveAt = null, signals = ALL_SIGNALS, quietMs = PROGRESS_QUIET_MS } = {}) {
  const newRead = snap?.at == null || snap.at !== st.lastAt;
  if (snap?.at != null) st.lastAt = snap.at;
  if (newRead) st.reads++;
  const out = [...reasons];
  const localMoving = localMoveAt != null && now - localMoveAt < quietMs;
  if (localMoving) out.unshift(`the count rose ${mins(now - localMoveAt)} ago`);
  const fastOk = !!snap && !snap.error;
  const readable = fastOk && !snap.progressError;
  if (fastOk) {
    const acct = (Number(snap.acct_received) || 0) + (Number(snap.acct_queued) || 0);
    const key = `${acct}|${acct > 0 ? (Number(snap.all_received) || 0) + (Number(snap.all_queued) || 0) : ''}`;
    const moved = st.lastKey != null && key !== st.lastKey;
    st.lastKey = key;
    if (moved && !readable && (signals.includes('events') || signals.includes('global'))) out.push('the waiting event counts changed (progress counts not readable)');
  }
  if (readable) {
    st.failStreakAt = null;
  } else {
    if (newRead) st.failedReads++;
    st.failStreakAt ??= now;
    st.lastErr = snap?.error || snap?.progressError || 'no answer';
  }
  if (out.length) {
    st.lastProgressAt = now;
    return { action: 'wait', why: 'progress', reasons: out, unknown: !readable };
  }
  if (readable) return { action: 'stop', why: `no progress of magnozy-be for ${mins(quietMs)}`, reasons: out, unknown: false };
  const seen = [st.lastProgressAt, localMoveAt].filter((x) => x != null);
  const lastSeen = seen.length ? Math.max(...seen) : null;
  const failedFor = now - st.failStreakAt;
  if (failedFor >= quietMs && (lastSeen == null || now - lastSeen >= quietMs)) {
    return {
      action: 'stop',
      why: `no progress seen for ${mins(lastSeen == null ? failedFor : now - lastSeen)}: magnozy_ti not readable for ${mins(failedFor)} in a row (${st.failedReads} failed reads; last: ${st.lastErr})`,
      reasons: out,
      unknown: true,
    };
  }
  return { action: 'wait', why: `magnozy_ti not readable (${st.lastErr}): unknown, not "no progress"`, reasons: out, unknown: true };
}

/**
 * Waits until check() says done. First the fixed wait as before (baseMs, a check every `every` ms). Then, for a
 * big run only (progressOn), on while magnozy-be makes progress (see the top of this file), at most until the
 * hard limit. check: async () → { done, have?, need?, text? } (have: a count that rises when things happen).
 * opts: label (for the log), group (report note group; default = label), account / since (whose progress, from
 * when; default this case's account since the case started), signals (ALL_SIGNALS), every (2000), quietLog (no
 * log line unless the wait was extended), moves (() → a count that rises when things happen; used when check
 * gives no `have`; default for this case's own account with the 'sent' signal: this account's DMs in the fake,
 * laneDmCount, so a one-user wait sees the slow lane move). An unreadable snapshot is "unknown", not "no
 * progress" (waitStep). Returns the last check result + { waitedMs, extended, why, snap, failedReads }.
 */
export async function waitProgress(t, opts) {
  const { label, check, baseMs = 0, every = 2000, account = t.accountUserId, since = t.startedAt, signals = ALL_SIGNALS, quietLog = false } = opts;
  const group = opts.group || label;
  const moves = !progressOn(t) ? null : typeof opts.moves === 'function' ? opts.moves : String(account) === String(t.accountUserId) && signals.includes('sent') ? () => laneDmCount(t) : null;
  const t0 = Date.now();
  let last = (await check()) || {};
  let lastHave = last.have;
  let lastMoves = null;
  let localMoveAt = null; // when the count (or, without one, this account's DMs) last rose (null: not yet)
  const readMoves = async () => {
    if (!moves || last.have != null) return;
    const raw = await Promise.resolve()
      .then(() => moves())
      .catch(() => null);
    const m = raw == null ? NaN : Number(raw);
    if (!Number.isFinite(m)) return;
    if (lastMoves != null && m > lastMoves) localMoveAt = Date.now();
    lastMoves = m;
  };
  await readMoves();
  const look = async () => {
    last = (await check()) || {};
    if (last.have != null && last.have !== lastHave) {
      lastHave = last.have;
      localMoveAt = Date.now();
    }
    await readMoves();
  };
  const baseEnd = t0 + Math.max(0, Number(baseMs) || 0);
  while (!last.done && Date.now() < baseEnd) {
    await t.sleep(Math.max(1, Math.min(every, baseEnd - Date.now())));
    await look();
  }
  const out = (extra = {}) => ({ ...last, waitedMs: Date.now() - t0, extended: false, why: last.done ? 'done' : 'fixed wait over', ...extra });
  if (last.done || !progressOn(t)) return out();

  const count = () => (last.need != null ? `${last.have ?? '?'}/${last.need}` : last.text || 'not done');
  const moveText = () => (last.have != null || lastMoves == null ? `the count rose to ${count()}` : `this account's DMs in the fake rose to ${lastMoves}`);
  const hardEnd = hardEndOf(t);
  if (Date.now() >= hardEnd) {
    t.log(`${label}: ${count()} after the fixed wait of ${mins(Date.now() - t0)}; not extended: the case time limit is near (hard end ${clock(hardEnd)} UTC).`);
    return out({ why: 'hard limit' });
  }
  const extStart = Date.now();
  const haveAtExt = last.have;
  const st = newWaitState();
  let snap = await snapshot(t, { account, since });
  const firstSnap = snap;
  let d = waitStep(st, snap, Date.now(), { reasons: progressReasons(snap, signals), localMoveAt, signals });
  let reasons = d.reasons.map((r) => (r.startsWith('the count rose') ? `${moveText()} ${mins(Date.now() - localMoveAt)} ago` : r));
  const failNote = () => (st.failedReads ? ` · ${st.failedReads} of ${st.reads} snapshot reads failed (last: ${st.lastErr})` : '');
  let lastFailLog = 0;
  let loggedStreak = null;
  const logFail = () => {
    if (!d.unknown || d.action !== 'wait' || st.failStreakAt == null) return;
    if (loggedStreak !== st.failStreakAt || Date.now() - lastFailLog >= 2 * MIN) {
      loggedStreak = st.failStreakAt;
      lastFailLog = Date.now();
      t.log(`${label}: magnozy_ti snapshot not readable (failed read #${st.failedReads}: ${st.lastErr}) — counted as unknown, not as "no progress"; stop only after ${mins(PROGRESS_QUIET_MS)} without seen progress, at most until ${clock(hardEnd)} UTC`);
    }
  };
  // F12: no progress, but magnozy-be pausing on purpose (its all-accounts pause / release, a lane stop) → keep waiting.
  let pauseRec = null;
  if (d.action === 'stop') {
    const p = await magnozyPausing(t, { account });
    if (p.active) {
      pauseRec = notePause(pauseRec, p);
      pauseRec.lastText = p.text;
      reasons = [`no progress, but magnozy-be is pausing on purpose: ${p.text} (rule ${p.rule}); kept as "keep waiting", not "no progress"`];
      d = { ...d, action: 'wait' };
    }
  }
  if (d.action === 'stop') {
    if (!quietLog) t.log(`${label}: ${count()} after the fixed wait of ${mins(Date.now() - t0)}; not extended: no progress of magnozy-be in the last ${mins(PROGRESS_QUIET_MS)} (${rateText(snap)}; backlog ${backlogText(snap)}).`);
    return out({ why: 'no progress', snap, failedReads: st.failedReads });
  }
  const startWhy = reasons.length ? `magnozy-be is still making progress (${reasons.join('; ')})` : `magnozy_ti not readable now (${st.lastErr}): unknown, not "no progress"`;
  t.step(`${label}: ${count()} after the fixed wait of ${mins(Date.now() - t0)} — wait EXTENDED (big size): ${startWhy}; waiting on while it does, at most until ${clock(hardEnd)} UTC`);
  t.log(`${label}: backlog ${backlogText(snap)}`);
  logFail();
  let why = null;
  let lastLog = Date.now();
  for (;;) {
    if (last.done) {
      why = 'done';
      break;
    }
    if (Date.now() >= hardEnd) {
      why = `hard limit reached (the case time limit minus a margin: ${clock(hardEnd)} UTC)`;
      break;
    }
    await t.sleep(Math.max(1, Math.min(every, hardEnd - Date.now())));
    await look();
    if (last.done) continue;
    snap = await snapshot(t, { account, since });
    d = waitStep(st, snap, Date.now(), { reasons: progressReasons(snap, signals), localMoveAt, signals });
    if (d.action === 'stop') {
      // F12: magnozy-be pausing on purpose (or < PAUSE_GRACE_MS since): keep waiting, up to the same hard end.
      const p = await magnozyPausing(t, { account });
      if (p.active) {
        const isNew = pauseRec?.lastText !== p.text;
        pauseRec = notePause(pauseRec, p);
        pauseRec.lastText = p.text;
        if (isNew) t.step(`${label}: ${count()} — no progress, but magnozy-be is pausing on purpose (${p.text}; rule ${p.rule}): keep waiting, at most until ${clock(hardEnd)} UTC`);
        continue;
      }
      why = d.why;
      break;
    }
    logFail();
    if (Date.now() - lastLog >= 2 * MIN) {
      lastLog = Date.now();
      t.log(`${label}: still waiting (${mins(Date.now() - t0)} so far): ${count()} · ${rateText(snap)} · backlog ${backlogText(snap)}${failNote()}`);
    }
  }
  const total = Date.now() - t0;
  const extMs = Date.now() - extStart;
  const localRate = last.have != null && haveAtExt != null && extMs > 0 ? ` · the count went ${haveAtExt} → ${last.have} in the extension (${Math.round(((last.have - haveAtExt) / (extMs / MIN)) * 10) / 10}/min)` : '';
  const endSnap = snap && !snap.error ? snap : firstSnap;
  const pauseNote = pauseRec ? ` · ${pauseText(pauseRec)}` : '';
  const summary = `${label}: waited ${mins(total)} (fixed ${mins(extStart - t0)} + extended ${mins(extMs)}, big size: magnozy-be was still making progress); ended: ${why}; ${count()}${localRate} · ${rateText(endSnap)} · backlog at the end: ${backlogText(endSnap)}${failNote()}${pauseNote}`;
  t.step(`${label}: ${why === 'done' ? 'done' : 'stopped waiting'} after ${mins(total)} (extended ${mins(extMs)}: ${why})`);
  t.log(summary);
  addWaitNote(t, group, summary, total);
  return { ...last, waitedMs: total, extended: true, why, snap: endSnap, failedReads: st.failedReads, ...(pauseRec ? { pause: pauseRec } : {}) };
}

/** Settle: a read every SETTLE_EVERY_MS; an error is logged at most every SETTLE_ERROR_LOG_MS (and counted). */
const SETTLE_EVERY_MS = 15_000;
const SETTLE_ERROR_LOG_MS = 2 * MIN;

/** A new state for settleStep (t0: when the settle wait started). */
export const newSettleState = (t0) => ({ t0, okReads: 0, errors: 0, firstOkAt: null, lastKey: null, moveAt: null });

/**
 * The settle decision for one read (pure, so it can be tested). read: { error } or { left, allWaiting } (left =
 * this account's events still received/queued + its users' runs still running; allWaiting = received/queued of
 * all accounts). prog: the progress read (progressSnapshot, or null), may be { error }.
 * Returns { action: 'done' | 'stop' | 'wait', why, reasons }. Rules:
 *  - left 0 → done. A read error is NEVER done: it waits (retries) up to the hard limit.
 *  - hard limit → stop (and says when every read failed).
 *  - progress = the progress read's reasons (last PROGRESS_QUIET_MS), or this account's waiting count changed, or
 *    (while it has events waiting) the all-accounts waiting count changed, in the last PROGRESS_QUIET_MS → wait.
 *  - no progress: with a readable progress read → stop (as before); with an unreadable one → stop only once the
 *    waiting counts were seen unchanged for PROGRESS_QUIET_MS.
 *  - F12: instead of such a stop, while magnozy-be pauses on purpose (pause: a pauseState that is active — its
 *    all-accounts pause / test / release spread, a lane stop, or < PAUSE_GRACE_MS since) → wait (why 'pausing'),
 *    still at most until the hard limit.
 */
export function settleStep(st, read, prog, now, { hardEnd, quietMs = PROGRESS_QUIET_MS, signals = ALL_SIGNALS, pause = null } = {}) {
  const ok = read && !read.error && Number.isFinite(read.left);
  if (ok && read.left === 0) return { action: 'done', why: 'done', reasons: [] };
  if (ok) {
    st.okReads++;
    st.firstOkAt ??= now;
    const key = `${read.left}|${read.left > 0 ? read.allWaiting : ''}`;
    if (st.lastKey != null && key !== st.lastKey) st.moveAt = now;
    st.lastKey = key;
  } else st.errors++;
  if (now >= hardEnd) {
    return {
      action: 'stop',
      why: st.okReads === 0 ? `hard limit reached and magnozy_ti was never readable (${st.errors} snapshot errors): the checks run without a settle wait` : `hard limit reached (the case time limit minus a margin: ${clock(hardEnd)} UTC)`,
      reasons: [],
    };
  }
  if (!ok) return { action: 'wait', why: `snapshot error: ${read?.error || 'no answer'}`, reasons: [] };
  const reasons = progressReasons(prog, signals);
  if (st.moveAt != null && now - st.moveAt < quietMs) reasons.unshift(`the waiting counts changed ${mins(now - st.moveAt)} ago`);
  if (reasons.length) return { action: 'wait', why: 'progress', reasons };
  const progReadable = prog && !prog.error;
  const stalled = progReadable || now - (st.moveAt ?? st.firstOkAt) >= quietMs;
  if (stalled && pause?.active) return { action: 'wait', why: 'pausing', reasons: [`no progress, but magnozy-be is pausing on purpose: ${pause.text} (rule ${pause.rule}); kept as "keep waiting", not "no progress"`], pause };
  if (progReadable) return { action: 'stop', why: `no progress of magnozy-be for ${mins(quietMs)}`, reasons };
  if (now - (st.moveAt ?? st.firstOkAt) >= quietMs) return { action: 'stop', why: `no change in the waiting counts for ${mins(quietMs)} (progress counts not readable: ${prog?.error || 'no answer'})`, reasons };
  return { action: 'wait', why: `progress counts not readable (${prog?.error || 'no answer'}); watching the waiting counts`, reasons };
}

/**
 * Waits until magnozy-be has finished this account's webhook events (none left received or queued since `since`)
 * and, when `users` is given, none of their runs is left 'running' (their DM still waiting). Before the group L
 * checks (TB-67, TB-69, TB-70) and in place of the fixed "settle" sleeps. baseMs: the fixed sleep as before
 * (always done). The rest only for a big run (progressOn): a read every 15 s while magnozy-be makes progress, at
 * most until the hard limit (settleStep). A read error never counts as done (bug F2): it is logged and retried.
 * Every outcome is logged (not needed / waited N / stopped and why / read errors).
 * Returns { done, text, waitedMs, extended, why, snap, errors } (extended: it waited past the first read), or null.
 */
export async function settle(t, { label = 'magnozy-be finishing its work', baseMs = 0, account = t.accountUserId, since = t.startedAt, users = null } = {}) {
  if (baseMs > 0) await t.sleep(baseMs);
  if (!progressOn(t)) return null;
  const ids = users ? [...new Set([...users].map((u) => String(u?.id ?? u)).filter((x) => /^\d+$/.test(x)))] : null;
  const runningOf = async () => {
    if (!ids || !ids.length) return { n: 0 };
    const r = await readOnlySql(
      `SELECT count(*) AS n FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) AND r.started_at >= $3::timestamptz AND r.status = 'running'`,
      [String(account), ids, sinceIso(since)],
      { env: t.env },
    ).catch((e) => ({ error: e.message }));
    return r.error ? { error: r.error } : { n: Number(r.rows?.[0]?.n || 0) };
  };
  const read = async () => {
    const w = await waitSnapshot(t, { account, since, fresh: true });
    if (w.error) return { error: `events count: ${w.error}` };
    const running = await runningOf();
    if (running.error) return { error: `running runs count: ${running.error}`, w };
    const waiting = w.acct_received + w.acct_queued;
    return {
      w,
      left: waiting + running.n,
      allWaiting: w.all_received + w.all_queued,
      text: `${waiting} events of this account received/queued${ids ? ` · ${running.n} runs of the ${ids.length} users still running` : ''}`,
    };
  };
  const hardEnd = hardEndOf(t);
  const t0 = Date.now();
  const st = newSettleState(t0);
  let progErrors = 0;
  let lastErrLog = 0;
  let lastErr = null;
  let lastLog = t0;
  let slept = false;
  let r;
  let prog = null;
  let d;
  let pauseRec = null;
  for (;;) {
    r = await read();
    prog = r.error || r.left === 0 ? prog : await progressSnapshot(t, { account, since });
    // F12: the pause read (cheap, kept 15 s) only when it can matter: this account still has work left.
    const pause = r.error || r.left === 0 ? null : await magnozyPausing(t, { account });
    d = settleStep(st, r, r.error || r.left === 0 ? null : prog, Date.now(), { hardEnd, pause });
    if (d.pause) {
      const isNew = pauseRec?.lastText !== d.pause.text;
      pauseRec = notePause(pauseRec, d.pause);
      pauseRec.lastText = d.pause.text;
      if (isNew && slept) t.step(`${label}: ${r.text} — no progress, but magnozy-be is pausing on purpose (${d.pause.text}; rule ${d.pause.rule}): keep waiting, at most until ${clock(hardEnd)} UTC`);
    }
    if (r.error) {
      lastErr = r.error;
      if (st.errors === 1 || Date.now() - lastErrLog >= SETTLE_ERROR_LOG_MS) {
        lastErrLog = Date.now();
        t.log(`${label}: magnozy_ti snapshot error #${st.errors} (not counted as done; trying again every ${mins(SETTLE_EVERY_MS)} until ${clock(hardEnd)} UTC): ${r.error}`);
      }
    } else if (prog?.error && d.action !== 'done') {
      progErrors++;
      if (progErrors === 1) t.log(`${label}: progress counts not readable (${prog.error}); the waiting counts are still read`);
    }
    if (d.action !== 'wait') break;
    if (!slept) {
      slept = true;
      t.step(`${label}: ${r.text || 'not readable yet'} — wait EXTENDED (big size): ${d.reasons.length ? `magnozy-be is still making progress (${d.reasons.join('; ')})` : d.why}; at most until ${clock(hardEnd)} UTC`);
      if (!r.error) t.log(`${label}: backlog ${backlogText({ ...prog, ...r.w })}`);
    } else if (Date.now() - lastLog >= 2 * MIN) {
      lastLog = Date.now();
      t.log(`${label}: still waiting (${mins(Date.now() - t0)} so far): ${r.text || `not readable (${r.error})`} · ${prog && !prog.error ? rateText(prog) : 'progress counts not readable'}`);
    }
    await t.sleep(Math.max(1, Math.min(SETTLE_EVERY_MS, hardEnd - Date.now())));
  }
  const total = Date.now() - t0;
  const snap = r.w ? (prog && !prog.error ? { ...prog, ...r.w } : { ...r.w, progressError: prog?.error || 'not read' }) : { error: lastErr || r.error };
  const errs = st.errors ? ` · ${st.errors} snapshot errors (last: ${lastErr})` : '';
  const progErrs = progErrors ? ` · progress counts not readable ${progErrors}×` : '';
  const state = r.text || 'not readable';
  const tail = snap.error ? '' : ` · ${rateText(snap)} · backlog${slept ? ' at the end' : ''}: ${backlogText(snap)}`;
  let summary;
  if (!slept && d.action === 'done') summary = `${label}: settle wait not needed: ${state} (read in ${mins(total)})`;
  else if (!slept) summary = `${label}: settle wait not extended: ${d.why}; ${state}${errs}${tail}`;
  else summary = `${label}: settle waited ${mins(total)} (big size); ended: ${d.why}; ${state}${errs}${progErrs}${tail}`;
  if (pauseRec) summary += ` · ${pauseText(pauseRec)}`;
  if (slept) t.step(`${label}: ${d.action === 'done' ? 'done' : 'stopped waiting'} after ${mins(total)} (${d.why})`);
  t.log(summary);
  if (slept || st.errors) addWaitNote(t, label, summary, total);
  return { done: d.action === 'done', text: state, waitedMs: total, extended: slept, why: d.why, snap, errors: st.errors, ...(pauseRec ? { pause: pauseRec } : {}) };
}

/**
 * For a case's own wait loop (e.g. TB-50's "until the cut shows, at most 20 min"): call it each time the loop's
 * fixed time is over. Big size only: true while magnozy-be made progress in the last PROGRESS_QUIET_MS and the
 * hard limit is not reached (the first true says on the lane that the wait was extended, and why). state: an
 * object the caller keeps ({}). Call endWait(t, state, why) after the loop: it writes the summary.
 */
export async function keepWaiting(t, state, { label, account = t.accountUserId, since = t.startedAt, signals = ALL_SIGNALS } = {}) {
  if (!progressOn(t)) return false;
  const hardEnd = hardEndOf(t);
  state.label = label;
  state.startedAt ??= Date.now();
  if (Date.now() >= hardEnd) {
    state.why = `hard limit reached (the case time limit minus a margin: ${clock(hardEnd)} UTC)`;
    return false;
  }
  const snap = await snapshot(t, { account, since });
  state.snap = snap;
  const reasons = progressReasons(snap, signals);
  if (!reasons.length) {
    // F12: no progress, but magnozy-be pausing on purpose (or < PAUSE_GRACE_MS since): keep waiting (hard limit above).
    const p = await magnozyPausing(t, { account });
    if (p.active) {
      const isNew = state.pause?.lastText !== p.text;
      state.pause = notePause(state.pause, p);
      state.pause.lastText = p.text;
      if (!state.extendedAt) {
        state.extendedAt = Date.now();
        t.step(`${label}: fixed wait over — wait EXTENDED (big size): no progress, but magnozy-be is pausing on purpose (${p.text}; rule ${p.rule}); at most until ${clock(hardEnd)} UTC`);
        t.log(`${label}: backlog ${backlogText(snap)}`);
      } else if (isNew) t.step(`${label}: no progress, but magnozy-be is pausing on purpose (${p.text}; rule ${p.rule}): keep waiting, at most until ${clock(hardEnd)} UTC`);
      return true;
    }
    state.why = snap.error || snap.progressError ? `magnozy_ti not readable (${snap.error || snap.progressError})` : `no progress of magnozy-be for ${mins(PROGRESS_QUIET_MS)}`;
    if (!state.extendedAt) t.log(`${label}: not extended: ${state.why} (backlog ${backlogText(snap)}).`);
    return false;
  }
  if (!state.extendedAt) {
    state.extendedAt = Date.now();
    t.step(`${label}: fixed wait over — wait EXTENDED (big size): magnozy-be is still making progress (${reasons.join('; ')}); at most until ${clock(hardEnd)} UTC`);
    t.log(`${label}: backlog ${backlogText(snap)}`);
  }
  return true;
}
/** The summary of a keepWaiting loop (only when it was extended). */
export function endWait(t, state, why) {
  if (!state?.extendedAt) return;
  const extMs = Date.now() - state.extendedAt;
  const summary = `${state.label}: extended ${mins(extMs)} (big size: magnozy-be was still making progress); ended: ${why || state.why || 'done'} · ${rateText(state.snap)} · backlog at the end: ${backlogText(state.snap)}${state.pause ? ` · ${pauseText(state.pause)}` : ''}`;
  t.log(summary);
  addWaitNote(t, state.label, summary, extMs);
}
