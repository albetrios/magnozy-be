// Helpers for the INTAKE and CONT groups of the flow list (s-intake.js, s-cont.js). Not a case file (it starts with "_").
// Everything is read-only on magnozy_ti (t.sql / readOnlySql) except what _flow.js withOwnerDb does for the approved
// row-change cases. Fake-world writes (the fake's own SQLite: a comment in a post's list, a user row in another
// world) are the fake's state, never meepzo-be's.
import { readOnlySql } from '../case-report.js';
import { ids } from '../db.js';
import { MIN, deliveryOf, entryOf, changeItem, redisRead, signedPost } from './_flow.js';

const idOf = (u) => String(u && typeof u === 'object' ? u.id : u);
export const APP = '/api/v1/app';
export const DONE = (e) => e && !['received', 'queued'].includes(e.status);
export const ACTIVE_STATUSES = ['received', 'queued'];

/** ms of a SQL time (null stays null). */
export const msOf = (v) => (v == null ? null : new Date(v).getTime());
/** ISO text of a time in ms, or 'NULL'. */
export const isoOf = (v) => (v == null ? 'NULL' : new Date(v).toISOString());
/** Two times are the same instant (within tolerance ms). */
export const sameTime = (a, b, tol = 0) => a != null && b != null && Math.abs(msOf(a) - msOf(b)) <= tol;

/** The items of a meepzo-be list answer ({ data: [...] } or { data: { items } }). */
export function listItems(r) {
  const d = r?.json && Object.hasOwn(r.json, 'data') ? r.json.data : r?.json;
  if (Array.isArray(d)) return d;
  if (d && Array.isArray(d.items)) return d.items;
  return [];
}

/* ------------------------------------------------------------------ */
/* contacts                                                             */
/* ------------------------------------------------------------------ */

export const CONTACT_COLS =
  'c.id, c.public_id, c.channel_account_id, c.instagram_user_id, c.username, c.full_name, c.profile_picture_url, c.followers_count, c.is_following_account, c.follow_checked_at, c.is_followed_by_account, c.first_seen_at, c.deleted_at, c.created_at, c.updated_at';

const CONTACTS_SQL = `SELECT ${CONTACT_COLS}, ca.provider_account_id AS account_ig_id FROM app.contacts c
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) ORDER BY c.id`;

/** Live contacts of these people on this lane's account (an erased one has no instagram_user_id). until: wait first. */
export async function contactsOf(t, users, { label = 'Contacts of these people (app.contacts)', until, timeout = 30_000, account } = {}) {
  const params = [String(account ?? t.accountUserId), users.map(idOf)];
  if (until) await pollRows(t, CONTACTS_SQL, params, until, timeout);
  return (await t.sql(label, CONTACTS_SQL, params)) || [];
}

/** One contact row by its public id (also an erased one). */
export async function contactByPublicId(t, publicId, label = 'The contact by its public id') {
  const rows = await t.sql(label, `SELECT ${CONTACT_COLS} FROM app.contacts c WHERE c.public_id = $1`, [publicId]);
  return rows && rows[0] ? rows[0] : null;
}

const ACTIVITY_SQL = `SELECT c.instagram_user_id AS user_id, c.public_id, a.last_message_received_at, a.last_direct_message_received_at, a.first_message_at,
  a.last_comment_at, a.comment_count, a.last_story_activity_at
FROM app.contact_activities a JOIN app.contacts c ON c.id = a.contact_id JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = ANY($2) ORDER BY c.id`;

/** The activity rows (app.contact_activities) of these people's live contacts. */
export async function activitiesOf(t, users, { label = 'Activity rows (app.contact_activities)', until, timeout = 30_000 } = {}) {
  const params = [String(t.accountUserId), users.map(idOf)];
  if (until) await pollRows(t, ACTIVITY_SQL, params, until, timeout);
  return (await t.sql(label, ACTIVITY_SQL, params)) || [];
}

/** Polls a read-only query (not kept in the report) until until(rows) or the time is up. */
export async function pollRows(t, sql, params, until, timeout = 30_000, every = 1000) {
  const end = Date.now() + timeout;
  let rows = null;
  for (;;) {
    const r = await readOnlySql(sql, params, { env: t.env });
    rows = r.rows || null;
    if (rows && until(rows)) return rows;
    if (Date.now() >= end) return rows;
    await t.sleep(every);
  }
}

/* ------------------------------------------------------------------ */
/* events                                                               */
/* ------------------------------------------------------------------ */

const EV_COLS = 'e.public_id, e.event_kind, e.event_key, e.status, e.skip_reason, e.contact_instagram_user_id, e.intake_group, e.error_message, e.attempt_count, e.occurred_at, e.created_at, e.processed_at, e.request_id, e.last_attempted_at, e.next_attempt_at';

/** Event rows of these people (since the case started minus 1 min), oldest first. until: wait first. */
export async function eventsOf(t, users, { label = 'Event rows of these people', until, timeout = 60_000, since } = {}) {
  const sql = `SELECT ${EV_COLS} FROM app.instagram_webhook_events e
WHERE e.instagram_user_id = $1 AND e.contact_instagram_user_id = ANY($2) AND e.created_at >= $3::timestamptz ORDER BY e.created_at, e.id`;
  const params = [String(t.accountUserId), users.map(idOf), new Date(since ?? t.startedAt - MIN).toISOString()];
  if (until) await pollRows(t, sql, params, until, timeout, 1500);
  return (await t.sql(label, sql, params)) || [];
}

/** Event rows of these keys on this account, oldest first. */
export async function eventsOfKeys(t, keys, { label = 'Event rows of these keys', until, timeout = 60_000 } = {}) {
  const sql = `SELECT ${EV_COLS} FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.event_key = ANY($2) ORDER BY e.created_at, e.id`;
  const params = [String(t.accountUserId), keys.map(String)];
  if (until) await pollRows(t, sql, params, until, timeout, 1500);
  return (await t.sql(label, sql, params)) || [];
}

/** All rows done (not received / queued) and at least n of them. */
export const allDone = (n) => (rows) => rows.length >= n && rows.every(DONE);

/** "kind status/skip" text of event rows. */
export const evLine = (rows) => (rows || []).map((e) => `${e.event_kind} ${e.status}${e.skip_reason ? `/${e.skip_reason}` : ''}`).join(', ') || 'none';

/* ------------------------------------------------------------------ */
/* the fake's answers                                                   */
/* ------------------------------------------------------------------ */

/**
 * The profile read (B10 GET /{igsid}?fields=…) of ONE user answers this body (status 200), once: a custom switch for
 * that user only, so no other call uses it up.
 */
export function profileAnswer(t, user, body, { times = 1 } = {}) {
  const text = JSON.stringify({ id: idOf(user), ...body });
  t.setSwitch('custom', { target: 'B10', user, times, custom: { status: 200, body: text } });
  (t.profileBodies ||= {})[idOf(user)] = text;
  t.log(`B10 for @${user.username || idOf(user)} answers ${JSON.stringify(body).slice(0, 300)}`);
}

/**
 * Ends the case not_possible when the fake did not give a user the answer profileAnswer set (her switch was removed
 * by something else: on 14 Dec two batches ran on the same lanes at once — case-runner.js run() checks "running"
 * before two awaits — and the other case's end cleared this world's switches).
 */
export function needOwnAnswer(t, user, calls) {
  const want = t.profileBodies?.[idOf(user)];
  if (!want || !calls?.length) return;
  // The fake prints the body with spaces and its own key order: compare field by field.
  const text = String(calls[0].response || '');
  const i = text.indexOf('\n\n');
  let got = null;
  try {
    got = JSON.parse(i >= 0 ? text.slice(i + 2) : text);
  } catch {
    got = null;
  }
  const exp = JSON.parse(want);
  const same = !!got && Object.keys(exp).every((k) => JSON.stringify(got[k]) === JSON.stringify(exp[k]));
  if (!same) {
    t.notPossible(`The fake did not give @${user.username} the profile answer this case set (its switch was removed by another case on the same lane: two batches ran at once). Not a meepzo-be result.`);
  }
}

/**
 * Ends the case not_possible when another case made contacts on this lane's account during this case (two batches
 * on the same lane): then an account-wide count cannot be judged. mine: how many contacts this case made.
 */
export async function needLaneAlone(t, mine, what) {
  const r = await readOnlySql(
    `SELECT count(*)::int AS n FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.created_at >= $2::timestamptz`,
    [String(t.accountUserId), new Date(t.startedAt - 2000).toISOString()],
    { env: t.env },
  );
  const n = Number(r.rows?.[0]?.n);
  if (Number.isFinite(n) && n > mine) t.notPossible(`${n - mine} other contact(s) were made on this account during the case (another case ran on the same lane: two batches at once), so ${what} cannot be judged. Not a meepzo-be result.`);
}

/** A full good profile answer (https picture, numbers, follow flags). */
export const goodProfile = (user, extra = {}) => ({
  name: `Name ${user.username}`,
  username: user.username,
  profile_pic: `https://scontent.xx.fbcdn.net/v/t51/${user.id}_pic.jpg`,
  follower_count: 1234,
  is_user_follow_business: true,
  is_business_follow_user: false,
  ...extra,
});

/** The B10 (profile read) calls about one user since the case started. */
export const profileCalls = (t, user) => t.calls({ code: 'B10', user });

/* ------------------------------------------------------------------ */
/* Redis (read only): the contact-profile task                         */
/* ------------------------------------------------------------------ */

/** HGETALL of a BullMQ job on instagram-tasks: { exists, name, priority, data, opts, finishedOn, processedOn, failedReason }. */
export async function taskJob(t, jobId, queue = 'instagram-tasks') {
  const prefix = t.env.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
  const key = `${prefix}bull:${queue}:${jobId}`;
  const r = await redisRead(t, ['HGETALL', key]);
  if (r.error) return { key, error: r.error, exists: false };
  const vals = [];
  for (const line of String(r.text || '').split('\n')) {
    const m = /^\s*\d+\)\s+"(.*)"\s*$/.exec(line);
    if (!m) continue;
    try {
      vals.push(JSON.parse(`"${m[1]}"`));
    } catch {
      vals.push(m[1]);
    }
  }
  const h = {};
  for (let i = 0; i + 1 < vals.length; i += 2) h[vals[i]] = vals[i + 1];
  return { key, exists: Object.keys(h).length > 0, name: h.name ?? null, priority: h.priority != null ? Number(h.priority) : null, data: h.data ?? null, opts: h.opts ?? null, finishedOn: h.finishedOn ? Number(h.finishedOn) : null, processedOn: h.processedOn ? Number(h.processedOn) : null, failedReason: h.failedReason ?? null, delay: h.delay != null ? Number(h.delay) : null };
}

/** Waits until the contact-profile task of this contact finished (or the time is up). Returns the job. */
export async function waitProfileTask(t, contactPublicId, timeout = 60_000) {
  const end = Date.now() + timeout;
  let job = null;
  for (;;) {
    job = await taskJob(t, `contact-profile-${contactPublicId}`);
    if (job.finishedOn || job.failedReason || Date.now() >= end) return job;
    await t.sleep(1000);
  }
}

/** Text of a task job for a check. */
export const jobText = (j) => (j?.error ? `Redis read failed: ${j.error}` : j?.exists ? `name ${j.name}, priority ${j.priority}${j.finishedOn ? ', finished' : j.processedOn ? ', running' : ', waiting'}${j.failedReason ? `, failed: ${j.failedReason}` : ''}` : 'no such job');

/** Every job id on a queue matching a pattern (SCAN, read-only). */
export async function scanJobs(t, pattern, queue = 'instagram-tasks') {
  const prefix = t.env.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
  const out = new Set();
  let cursor = '0';
  for (let i = 0; i < 200; i++) {
    const r = await redisRead(t, ['SCAN', cursor, 'MATCH', `${prefix}bull:${queue}:${pattern}`, 'COUNT', '2000']);
    if (r.error) break;
    const lines = String(r.text || '').split('\n').map((l) => l.replace(/^\s*\d+\)\s+/, '').replace(/^"|"$/g, '').trim()).filter(Boolean);
    if (!lines.length) break;
    cursor = lines[0];
    for (const l of lines.slice(1)) out.add(l.replace(`${prefix}bull:${queue}:`, ''));
    if (cursor === '0') break;
  }
  return [...out];
}

/* ------------------------------------------------------------------ */
/* the account's own day count                                          */
/* ------------------------------------------------------------------ */

/** new_contacts per day of this account (all slots added), and the organization's today. */
export async function newContactDays(t, label) {
  const sql = `SELECT d.day_date::text AS day_date, sum(d.new_contacts)::int AS new_contacts,
  (now() AT TIME ZONE coalesce(o.timezone, 'UTC'))::date::text AS org_today
FROM app.instagram_analytics_day_counts d JOIN app.channel_accounts ca ON ca.id = d.channel_account_id
JOIN tenancy.organizations o ON o.id = ca.organization_id
WHERE ca.provider_account_id = $1 AND d.automation_id IS NULL AND d.broadcast_id IS NULL AND d.instagram_media_id IS NULL
GROUP BY d.day_date, o.timezone ORDER BY d.day_date`;
  const params = [String(t.accountUserId)];
  if (label) return (await t.sql(label, sql, params)) || [];
  return (await readOnlySql(sql, params, { env: t.env })).rows || [];
}

/* ------------------------------------------------------------------ */
/* posts and comments for the missed-comment look                       */
/* ------------------------------------------------------------------ */

/** The next 30-minute sweep mark (UTC minutes 00 and 30) at or after a time in ms. */
export const nextSweepAt = (after) => Math.ceil(after / (30 * MIN)) * 30 * MIN;

/** The stored post row (app.instagram_media) of a media id on this account. */
export async function mediaRow(t, mediaId, label) {
  const sql = `SELECT m.id, m.instagram_media_id, m.comments_checked_at, m.comments_next_check_at, m.last_comment_at, m.unavailable_at, m.published_at
FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id WHERE ca.provider_account_id = $1 AND m.instagram_media_id = $2`;
  const rows = label ? await t.sql(label, sql, [String(t.accountUserId), String(mediaId)]) : (await readOnlySql(sql, [String(t.accountUserId), String(mediaId)], { env: t.env })).rows;
  return rows && rows[0] ? rows[0] : null;
}

/** The account's watched posts in the order a round reads them (due ones, never read first, then by id). */
export async function dueOrder(t, label) {
  const sql = `SELECT m.id, m.instagram_media_id, m.comments_checked_at, m.comments_next_check_at, (m.comments_next_check_at <= now()) AS due
FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
WHERE ca.provider_account_id = $1 AND m.comments_next_check_at IS NOT NULL AND (m.media_product_type IS NULL OR m.media_product_type <> 'live')
ORDER BY m.comments_checked_at ASC NULLS FIRST, m.id ASC`;
  const rows = label ? await t.sql(label, sql, [String(t.accountUserId)]) : (await readOnlySql(sql, [String(t.accountUserId)], { env: t.env })).rows;
  return rows || [];
}

/** Waits until the post is watched (comments_next_check_at set). Returns the row. */
export async function waitWatched(t, mediaId, timeout = 60_000) {
  const end = Date.now() + timeout;
  let row = null;
  while (Date.now() < end) {
    row = await mediaRow(t, mediaId);
    if (row && row.comments_next_check_at) return row;
    await t.sleep(1000);
  }
  return row;
}

/** The B18 (list comments) calls of a media id after a call id. */
export const commentReads = (t, mediaId, after = t.since) => t.calls((c) => c.code === 'B18' && c.id > after && String(c.path || '').includes(`/${mediaId}/comments`));

/**
 * Waits for the missed-comment look to read these posts (B18 calls for each), at most until `until` (ms). Steps say
 * when the next sweep is. Returns the B18 calls by media id.
 */
export async function waitLook(t, mediaIds, { after = t.since, until, every = 2000, label = 'the missed-comment look' } = {}) {
  const sweep = nextSweepAt(Date.now());
  t.step(`waiting for ${label}: meepzo-be's 30-minute sweep (next at ${new Date(sweep).toISOString().slice(11, 16)} UTC), then the look reads the due posts`);
  for (;;) {
    const got = Object.fromEntries(mediaIds.map((m) => [m, commentReads(t, m, after)]));
    if (mediaIds.every((m) => got[m].length)) return got;
    if (Date.now() >= until) return got;
    await t.sleep(every);
  }
}

/**
 * A comment the fake lists on a post, whose webhook meepzo-be refused (a wrong signature): the comment row is put in
 * the fake's list (as the comment action does) and the same change is posted with a wrong signature.
 * Returns { id, at, status, raw }.
 */
export async function refusedComment(t, user, post, text, { atMs } = {}) {
  const ctx = t.ctx;
  const at = atMs ?? Date.now();
  const id = ids.comment(ctx.db);
  ctx.db.prepare('INSERT INTO comments (id, post_id, user_id, text, created_at) VALUES (?, ?, ?, ?, ?)').run(id, String(post.id), user ? String(user.id) : null, text, at);
  if (user && !t.users.includes(String(user.id))) t.users.push(String(user.id));
  const value = { id, text, from: { id: String(user.id), username: user.username }, media: { id: String(post.id), media_product_type: post.product_type || 'FEED' }, timestamp: Math.floor(at / 1000) };
  const body = deliveryOf([entryOf(t, { time: Math.floor(at / 1000), changes: [changeItem('comments', value)] })]);
  const r = await signedPost(t, body, { signature: 'bad', label: `comment “${text}” by @${user.username} with a WRONG signature (meepzo-be must refuse it; the comment stays in the post's list)`, user });
  const raw = JSON.stringify(body);
  return { id, at, status: r.status, raw, body };
}

/** A comment by the ACCOUNT itself in a post's list (user_id empty), no webhook. Returns { id, at }. */
export function ownComment(t, post, text, atMs = Date.now()) {
  const id = ids.comment(t.ctx.db);
  t.ctx.db.prepare('INSERT INTO comments (id, post_id, user_id, text, created_at) VALUES (?, ?, NULL, ?, ?)').run(id, String(post.id), text, atMs);
  return { id, at: atMs };
}
