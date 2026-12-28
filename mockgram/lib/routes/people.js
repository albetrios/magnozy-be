// Route plug-in "people": one person's times and contact fields in magnozy-be's TEST database (magnozy_ti),
// and a fake user's own profile. Return undefined when the request is not for this plug-in.
// api = { req, res, url, m, p, body, raw, w, ctx, bulk, db, env, send, worlds }
// Return a plain object to answer 200 JSON, or { __handled: true } after you answered with api.send / api.res.
//
//   POST /test/magnozy/move-time  {user, minutes | hours | days | to: 'before_midnight', what?, account?, dry_run?}
//                                moves her stored times back in magnozy_ti, as if that time passed for her
//                                what: list or "a,b" of window, opening, messages, runs, comments, limits,
//                                broadcast, conversation, contact, all (default all)
//                                account: true (or a list of new_account, limits) also moves the account's times
//                                (needs minutes, hours or days)
//                                jobs: each moved waiting FAST-lane message's delayed BullMQ ticket (instagram-send-fast,
//                                prefix magnozy:mockgram:bull) is promoted (new not_before passed) or its delay changed
//                                (still ahead): lib/move-time-jobs.js, loaded fresh at each call (no fake restart)
//   POST /test/magnozy/contact    {user, email?, phone?, dry_run?}  she "already has" an email / phone (null clears)
//   GET  /test/magnozy/person?user=<id or @username>              her stored times, email and phone (read-only)
//   POST /test/users/profile     {user, follower_count?, name?}   the FAKE's own users row (what B10 answers)
//
// user = a fake user id or @username of this world (?account=<username> picks the world). In magnozy-be she is
// found by her Instagram id (users.id) on this world's account (account.user_id). Free SQL is never taken:
// these routes call only the functions of lib/magnozy-db.js. The real magnozy-be (port 3000, database magnozy)
// is refused there.
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ActionError } from '../actions.js';
import { moveTimesBack, readPerson, setContactFields } from '../magnozy-db.js';

/** lib/move-time-jobs.js, imported again whenever the file changed (?v=<mtime>), so its edits need no fake restart. */
const JOBS_URL = new URL('../move-time-jobs.js', import.meta.url);
async function loadMoveTimeJobs() {
  const v = Math.round(statSync(fileURLToPath(JOBS_URL)).mtimeMs);
  return import(`${JOBS_URL.href}?v=${v}`);
}

export default async function routes(api) {
  const { m, p, body, ctx, env, url } = api;
  if (!p.startsWith('/test/magnozy/') && p !== '/test/users/profile') return undefined;

  if (m === 'POST' && p === '/test/magnozy/move-time') return moveTime(ctx, env, body);
  if (m === 'POST' && p === '/test/magnozy/contact') return contact(ctx, env, body);
  if (m === 'GET' && p === '/test/magnozy/person') return person(ctx, env, url.searchParams.get('user'));
  if (m === 'POST' && p === '/test/users/profile') return profile(ctx, body);
  return undefined;
}

/** The fake user from an id or @username of this world, or a 404. */
function fakeUser(ctx, value) {
  let v = value;
  if (v && typeof v === 'object') v = v.id ?? v.username;
  const s = String(v ?? '').trim();
  if (!s) throw new ActionError('Give user: a fake user id or @username.');
  const name = s.replace(/^@/, '');
  const u = (!s.startsWith('@') && ctx.user(s)) || ctx.userByName(name);
  if (!u) throw new ActionError(`No fake user ${s} in this world (@${ctx.account().username}).`, 404);
  return u;
}

/** Who she is on both sides: the fake user, her Instagram id and the account's Instagram id. */
function whoOf(ctx, value) {
  const u = fakeUser(ctx, value);
  const acc = ctx.account();
  return { user: { id: String(u.id), username: u.username }, igUserId: String(u.id), accountUserId: String(acc.user_id), account: acc.username };
}

const truthy = (v) => v === true || v === 'true' || v === 1 || v === '1';

/** POST /test/magnozy/move-time */
async function moveTime(ctx, env, body) {
  const who = whoOf(ctx, body.user ?? body.user_id ?? body.username);
  const dryRun = truthy(body.dry_run);
  const amount = { minutes: body.minutes, hours: body.hours, days: body.days };
  let accountTimes = null;
  if (body.account !== undefined && body.account !== null && body.account !== false) {
    if (body.to) throw new ActionError('Account times need minutes, hours or days (not to: "before_midnight").');
    accountTimes = body.account === true || truthy(body.account) ? true : body.account;
  }
  // Her times and the account's times move in ONE transaction (all saved, or none), after every check passed.
  // Then the moved waiting fast-lane messages' BullMQ delayed tickets follow (lib/move-time-jobs.js).
  const args = { igUserId: who.igUserId, accountUserId: who.accountUserId, ...amount, to: body.to, what: body.what, accountTimes, dryRun };
  let moved;
  let jobs;
  let jobsLib = null;
  try {
    jobsLib = await loadMoveTimeJobs();
  } catch (error) {
    jobs = { jobs: [], jobs_error: `lib/move-time-jobs.js did not load: ${error.message}` };
  }
  if (jobsLib) ({ result: moved, jobs } = await jobsLib.moveTimesWithFastJobs(env, moveTimesBack, args));
  else moved = await moveTimesBack(env, args);
  const { account_times: accountPart, ...person } = moved;
  const out = { ok: true, dry_run: dryRun || undefined, user: who.user, account: `@${who.account}`, account_user_id: who.accountUserId, person };
  if (accountPart) out.account_times = accountPart;
  Object.assign(out, jobs);
  out.note = 'Only magnozy_ti changed (never the real magnozy). The fake\'s own times did not move: use POST /test/age or the clock for those.';
  if (jobs?.jobs_error) out.note += ` WARNING: the BullMQ ticket step had an error (${jobs.jobs_error}): a moved fast-lane DM may still wait for its old time (see jobs).`;
  return out;
}

/** POST /test/magnozy/contact */
async function contact(ctx, env, body) {
  const who = whoOf(ctx, body.user ?? body.user_id ?? body.username);
  const fields = {};
  if (Object.hasOwn(body, 'email')) fields.email = body.email;
  if (Object.hasOwn(body, 'phone')) fields.phone = body.phone;
  const r = await setContactFields(env, { igUserId: who.igUserId, accountUserId: who.accountUserId, ...fields, dryRun: truthy(body.dry_run) });
  return { ok: true, user: who.user, account: `@${who.account}`, ...r };
}

/** GET /test/magnozy/person?user= */
async function person(ctx, env, user) {
  const who = whoOf(ctx, user);
  const r = await readPerson(env, { igUserId: who.igUserId, accountUserId: who.accountUserId });
  return { ok: true, user: who.user, account: `@${who.account}`, account_user_id: who.accountUserId, ...r };
}

/** POST /test/users/profile: changes the fake user's follower_count and/or name (the fake's db only). */
function profile(ctx, body) {
  const u = fakeUser(ctx, body.user ?? body.user_id ?? body.username);
  const fields = {};
  if (body.follower_count !== undefined) {
    const n = Number(body.follower_count);
    if (!Number.isInteger(n) || n < 0 || n > 1_000_000_000) throw new ActionError('follower_count must be a whole number from 0 to 1000000000.');
    fields.follower_count = n;
  }
  if (body.name !== undefined) {
    const name = String(body.name ?? '').trim();
    if (!name || name.length > 100) throw new ActionError('name must be 1–100 characters.');
    fields.name = name;
  }
  const keys = Object.keys(fields);
  if (!keys.length) throw new ActionError('Give follower_count and/or name.');
  ctx.db.prepare(`UPDATE users SET ${keys.map((k) => `${k} = ?`).join(', ')} WHERE id = ?`).run(...keys.map((k) => fields[k]), String(u.id));
  const after = ctx.user(u.id);
  return {
    ok: true,
    user: { id: after.id, username: after.username, name: after.name, follower_count: after.follower_count, follows: !!after.follows },
    changed: keys,
    note: 'Only the fake\'s db changed. magnozy-be sees it at its next profile read of this user (B10).',
  };
}
