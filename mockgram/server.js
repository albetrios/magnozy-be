// Mockgram: a local fake Instagram for magnozy-be.
//   node server.js        then open http://localhost:4010
// It sends webhooks to magnozy-be (Part A of the spec), answers magnozy-be's Instagram API calls
// (Part B, via redirect.cjs) and keeps its own database, mockgram.db.
import http from 'node:http';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { ActionError, addUser, createBulkPost, createPosts, createStory, newConnectCode, runAction, runOwnerAction } from './lib/actions.js';
import { activeAccount, addAccount, cleanUsername, loadRegistry, saveRegistry } from './lib/accounts.js';
import { createBulk, estimate, groupsFor, MAX_USERS, runsStartedOf, STEP_KEYS, STEP_NAMES } from './lib/bulk.js';
import { readOpeningLimit } from './lib/bulk-time.js';
import { openDb, resetDb } from './lib/db.js';
import { loadEnv, ROOT } from './lib/env.js';
import { createContext, DAY, ERRORS } from './lib/fake.js';
import { businessIdOf, handleGraph } from './lib/graph.js';
import { runRoutes } from './lib/routes/index.js';
import { brief, call, connectAccount, dataOf, disconnectAccount, ensureAutomations, goLive, listAutomations, loginDemo, planRefusal, readAccount, readEntitlements, STEP_TEXTS, stepsFor } from './lib/magnozy.js';

const env = loadEnv();

/*
 * Worlds: every fake account has its own world (its own database, call log, error switches and bulk
 * engine), and all of them run at the same time. magnozy-be's calls go to the world of their token, login
 * code or Instagram id, and each world sends its own webhooks. The page shows one world: the "shown" one.
 * The /test/* routes take ?account=<username> to act on another world; without it they use the shown one.
 */
const worlds = new Map();
function getWorld(acct) {
  let w = worlds.get(acct.username);
  if (!w) {
    const c = createContext(openDb(acct), env, acct);
    w = { acct, ctx: c, bulk: createBulk(c) };
    worlds.set(acct.username, w);
  }
  return w;
}
function worldByName(name) {
  const username = cleanUsername(name);
  const acct = loadRegistry().accounts.find((a) => a.username === username);
  if (!acct) throw new ActionError(`No fake account @${name}.`, 404);
  return getWorld(acct);
}
const allWorlds = () => loadRegistry().accounts.map(getWorld);
let shownWorld = getWorld(activeAccount(loadRegistry()));
let ctx = shownWorld.ctx;
let bulk = shownWorld.bulk;
const anyBulkRunning = () => bulkStarting.size > 0 || [...worlds.values()].some((w) => w.bulk.isRunning());

/** Shows another account's world on the page (the other worlds keep running). */
function switchWorld(acct) {
  shownWorld = getWorld(acct);
  ctx = shownWorld.ctx;
  bulk = shownWorld.bulk;
}

/** The world a call from magnozy-be is for: by its token, else its login code (B1), else the Instagram id in its path. */
const tokenIndex = new Map();
function worldForGraph(req, url) {
  const auth = req.headers.authorization || '';
  const token = auth.startsWith('Bearer ') ? auth.slice(7) : '';
  const owns = (w, t) => {
    const a = w.ctx.account();
    return !!a && (a.long_token === t || JSON.parse(a.old_tokens || '[]').includes(t));
  };
  if (token) {
    const known = tokenIndex.get(token);
    if (known && worlds.has(known) && owns(worlds.get(known), token)) return worlds.get(known);
    for (const w of allWorlds()) {
      if (owns(w, token)) {
        tokenIndex.set(token, w.acct.username);
        return w;
      }
    }
  }
  if (/\/oauth\/access_token$/.test(url.pathname)) {
    const code = url.searchParams.get('code') || '';
    const w = allWorlds().find((x) => x.ctx.account().login_code === code);
    if (w) return w;
  }
  const m = /^\/v\d+\.\d+\/(\d+)/.exec(url.pathname);
  if (m) {
    const w = allWorlds().find((x) => x.acct.user_id === m[1]);
    if (w) return w;
  }
  return shownWorld;
}
const guidePostId = (c = ctx) => (c.db.prepare("SELECT id FROM posts WHERE keyword = 'guide' ORDER BY created_at, id LIMIT 1").get() || {}).id;
const HTML = 'text/html; charset=utf-8';
// The pages and their two shared files. Only these names are served from page/.
const PAGES = {
  '/': ['index.html', HTML],
  '/index.html': ['index.html', HTML],
  '/trips': ['trips.html', HTML],
  '/guide': ['guide.html', HTML],
  '/bulk': ['bulk.html', HTML],
  '/app.css': ['app.css', 'text/css; charset=utf-8'],
  '/common.js': ['common.js', 'text/javascript; charset=utf-8'],
};

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > 6 * 1024 * 1024) reject(new ActionError('Body too large', 413));
      else chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks).toString('utf8')));
    req.on('error', reject);
  });
}

function send(res, status, body, headers = {}) {
  const isText = typeof body === 'string';
  res.writeHead(status, { 'Content-Type': isText ? 'text/plain; charset=utf-8' : 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(isText ? body : JSON.stringify(body));
}

/**
 * GET /test/state's users list as JSON text (newest first: created_at DESC, id), read in pages of STATE_PAGE
 * users (keyset on the index idx_users_created) with a break (setImmediate) between pages.
 * F16 (5 Dec): one read of every user of a big account (48k users, 8.6 MB) took 1–3 s on the loop, and
 * overnight-run/scripts/watchdog.sh asks /test/state every ~30 s: every ~32 s no call to the fake was answered
 * (magnozy-be's Send API calls timed out at 10 s and were saved as "maybe sent").
 */
const STATE_PAGE = 1000;
async function stateUsersJson(db) {
  const first = db.prepare('SELECT * FROM users ORDER BY created_at DESC, id LIMIT ?');
  const after = db.prepare('SELECT * FROM users WHERE created_at <= ? AND NOT (created_at = ? AND id <= ?) ORDER BY created_at DESC, id LIMIT ?');
  const parts = [];
  let rows = first.all(STATE_PAGE);
  for (;;) {
    if (rows.length) parts.push(JSON.stringify(rows.map((u) => ({ ...u, follows: !!u.follows, window_open: !!u.last_message_at && Date.now() - u.last_message_at < DAY }))).slice(1, -1));
    if (rows.length < STATE_PAGE) break;
    const last = rows[rows.length - 1];
    await new Promise((r) => setImmediate(r));
    rows = after.all(last.created_at, last.created_at, last.id, STATE_PAGE);
  }
  return `[${parts.join(',')}]`;
}

function placeholderSvg(label) {
  const hue = [...label].reduce((h, c) => (h + c.charCodeAt(0) * 7) % 360, 0);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="320" height="320" viewBox="0 0 320 320"><rect width="320" height="320" fill="hsl(${hue} 45% 82%)"/><text x="160" y="170" font-family="sans-serif" font-size="22" text-anchor="middle" fill="hsl(${hue} 50% 25%)">${label.replace(/[<&>]/g, '')}</text></svg>`;
}

function publicAccount(c = ctx) {
  const a = c.account();
  return {
    id: a.id,
    user_id: a.user_id,
    username: a.username,
    name: a.name,
    account_type: a.account_type,
    has_login_code: !!a.login_code && !a.login_code_used,
    connected: !!a.long_token && !a.app_removed,
    business_id: businessIdOf(a),
    webhooks_on: !!a.webhooks_on,
    subscribed_fields: JSON.parse(a.subscribed_fields || '[]'),
    ice_breakers: JSON.parse(a.ice_breakers || 'null'),
    app_removed: !!a.app_removed,
    token_ends_at: a.token_ends_at,
    token_expires_in: a.token_expires_in,
  };
}

function callsQuery(c, url) {
  const db = c.db;
  const trip = url.searchParams.get('trip');
  const user = url.searchParams.get('user');
  const since = Number(url.searchParams.get('since') || 0);
  const limit = Math.min(Number(url.searchParams.get('limit') || 200), 1000);
  const rows = trip
    ? db.prepare('SELECT * FROM calls WHERE trip_id = ? AND id > ? ORDER BY id LIMIT ?').all(Number(trip), since, limit)
    : user
      ? db.prepare('SELECT * FROM calls WHERE user_id = ? AND id > ? ORDER BY id LIMIT ?').all(user, since, limit)
      : db.prepare('SELECT * FROM (SELECT * FROM calls WHERE id > ? ORDER BY id DESC LIMIT ?) ORDER BY id').all(since, limit);
  return rows.map((r) => ({ ...r, checks: JSON.parse(r.checks || '[]') }));
}

async function testApi(req, res, url, raw) {
  const p = url.pathname;
  const m = req.method;
  // ?account=<username>: act on that account's world; else the shown one.
  const w = url.searchParams.get('account') ? worldByName(url.searchParams.get('account')) : shownWorld;
  const ctx = w.ctx;
  const bulk = w.bulk;
  const db = ctx.db;
  let body = {};
  if (raw) {
    try {
      body = JSON.parse(raw);
    } catch {
      throw new ActionError('Send JSON.');
    }
  }

  // Route plug-ins (lib/routes/*.js) get the first look at every /test/ call.
  const worldsApi = { getWorld, worldByName, allWorlds, shown: () => shownWorld, all: () => worlds };
  if (await runRoutes({ req, res, url, m, p, body, raw, w, ctx, bulk, db, env, send, worlds: worldsApi })) return;

  if (m === 'GET' && p === '/test/state') {
    // F16 (5 Dec): the users list is read and turned into text in pages, with a break between pages (same answer).
    const usersJson = await stateUsersJson(db);
    const posts = db.prepare('SELECT p.*, (SELECT COUNT(*) FROM comments c WHERE c.post_id = p.id AND c.user_id IS NOT NULL) AS comments_count FROM posts p ORDER BY created_at DESC, id DESC').all();
    const stories = db.prepare('SELECT * FROM stories ORDER BY created_at DESC').all().map((s) => ({ ...s, live: Date.now() - s.created_at < DAY }));
    const switches = db.prepare('SELECT * FROM switches ORDER BY id').all().map((s) => ({ ...s, label: ERRORS[s.error]?.label || s.error }));
    const trip = ctx.tripId ? db.prepare('SELECT * FROM trips WHERE id = ?').get(ctx.tripId) : null;
    const lastCall = db.prepare('SELECT MAX(id) AS id FROM calls').get().id || 0;
    // The same JSON text as JSON.stringify({ account, users, posts, … }) (same keys, same order), with the users
    // array put in from its pages.
    const head = JSON.stringify({ account: publicAccount(ctx) });
    const rest = JSON.stringify({
      posts,
      stories,
      switches,
      trip,
      last_call_id: lastCall,
      errors: Object.entries(ERRORS).map(([key, d]) => ({ key, label: d.label, codes: d.codes || [] })),
      magnozy_api_url: env.MAGNOZY_API_URL,
      tests_running: testsRunning(),
      bulk_running: anyBulkRunning(),
      shown_account: shownWorld.acct.username,
    });
    return send(res, 200, `${head.slice(0, -1)},"users":${usersJson},${rest.slice(1)}`, { 'Content-Type': 'application/json' });
  }
  if (m === 'GET' && p === '/test/chat') {
    const user = ctx.user(url.searchParams.get('user'));
    if (!user) throw new ActionError('Unknown user.', 404);
    const messages = db.prepare('SELECT * FROM messages WHERE user_id = ? ORDER BY created_at, rowid').all(user.id).map((x) => ({ ...x, buttons: JSON.parse(x.buttons || 'null'), quick_replies: JSON.parse(x.quick_replies || 'null') }));
    const comments = db.prepare('SELECT * FROM comments WHERE user_id = ? ORDER BY created_at').all(user.id);
    const replies = comments.length
      ? db.prepare(`SELECT * FROM comments WHERE parent_comment_id IN (${comments.map(() => '?').join(',')}) ORDER BY created_at`).all(...comments.map((c) => c.id))
      : [];
    return send(res, 200, { user: { ...user, follows: !!user.follows }, messages, comments, replies });
  }
  if (m === 'GET' && p === '/test/calls') return send(res, 200, { calls: callsQuery(ctx, url) });
  if (m === 'GET' && p === '/test/trips') {
    const limit = Math.min(Number(url.searchParams.get('limit') || 40), 200);
    const trips = db.prepare('SELECT * FROM trips ORDER BY id DESC LIMIT ?').all(limit);
    return send(res, 200, { trips });
  }
  if (m === 'POST' && p === '/test/act') return send(res, 200, await runAction(ctx, body));
  if (m === 'POST' && p === '/test/owner') return send(res, 200, await runOwnerAction(ctx, body.type, { repeat: !!body.repeat }));
  if (m === 'POST' && p === '/test/connect-code') {
    // Plays Meta's login page: checks the login address magnozy-be made (when given) and gives a one-time code.
    const checks = body.login_url ? checkLoginUrl(body.login_url) : [];
    const r = newConnectCode(ctx);
    if (body.login_url) {
      ctx.logCall({
        direction: 'from_app',
        code: 'L1',
        method: 'GET',
        path: '/dialog/oauth',
        summary: 'Meta login page (opened in the browser)',
        request: `GET ${body.login_url}`,
        status: checks.every((c) => c.ok) ? 302 : 400,
        response: `HTTP 302\nLocation: ${env.META_REDIRECT_URI}?code=${r.code}&state=${new URL(body.login_url).searchParams.get('state') || ''}`,
        checks,
      });
      if (!checks.every((c) => c.ok)) throw new ActionError(`The Meta login address is wrong: ${checks.filter((c) => !c.ok).map((c) => c.text).join('; ')}`);
    }
    const state = body.login_url ? new URL(body.login_url).searchParams.get('state') : '<STATE_FROM_START>';
    return send(res, 200, {
      ...r,
      command: `curl -s -X POST ${env.MAGNOZY_API_URL}/api/v1/app/social/channel-connections/meta/callback -H "Authorization: Bearer <YOUR_MAGNOZY_LOGIN_TOKEN>" -H "X-Idempotency-Key: channel-connect:${state}" -H "Content-Type: application/json" -d '${JSON.stringify({ code: r.code, state })}'`,
    });
  }
  if (m === 'POST' && p === '/test/users') return send(res, 200, { user: addUser(ctx, body) });
  if (m === 'PATCH' && p === '/test/users') {
    const user = ctx.user(body.id);
    if (!user) throw new ActionError('Unknown user.', 404);
    if (body.follows !== undefined) db.prepare('UPDATE users SET follows = ? WHERE id = ?').run(body.follows ? 1 : 0, user.id);
    if (body.last_message_hours_ago !== undefined) {
      const h = Number(body.last_message_hours_ago);
      db.prepare('UPDATE users SET last_message_at = ? WHERE id = ?').run(Number.isFinite(h) ? Date.now() - h * 3_600_000 : null, user.id);
    }
    return send(res, 200, { user: ctx.user(user.id) });
  }
  if (m === 'DELETE' && p === '/test/users') {
    // Removes a test user from the fake: their comments (with our replies under them) and messages.
    // Instagram sends no webhook for this, so magnozy-be keeps its contact.
    const user = ctx.user(url.searchParams.get('id'));
    if (!user) throw new ActionError('Unknown user.', 404);
    const own = db.prepare('SELECT id FROM comments WHERE user_id = ?').all(user.id).map((r) => r.id);
    db.exec('BEGIN');
    try {
      if (own.length) db.prepare(`DELETE FROM comments WHERE parent_comment_id IN (${own.map(() => '?').join(',')})`).run(...own);
      db.prepare('DELETE FROM comments WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM messages WHERE user_id = ?').run(user.id);
      db.prepare('DELETE FROM users WHERE id = ?').run(user.id);
      db.exec('COMMIT');
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
    return send(res, 200, { ok: true, deleted: user.username });
  }
  if (m === 'POST' && p === '/test/posts') return send(res, 200, { posts: createPosts(ctx, body) });
  if (m === 'POST' && p === '/test/stories') return send(res, 200, { story: createStory(ctx, body) });
  // POST /test/switches is answered by the "errors" route plug-in (lib/routes/errors.js), for every body.
  if (m === 'DELETE' && p === '/test/switches') {
    const id = url.searchParams.get('id');
    if (id) db.prepare('DELETE FROM switches WHERE id = ?').run(Number(id));
    else db.exec('DELETE FROM switches');
    return send(res, 200, { ok: true });
  }
  if (m === 'POST' && p === '/test/settings') {
    if (body.token_expires_in !== undefined) {
      // 0 = the token never ends (Meta's business login); otherwise 60 s to 60 days, for the next login.
      const n = Number(body.token_expires_in) || 0;
      ctx.updateAccount({ token_expires_in: n <= 0 ? 0 : Math.max(60, Math.min(5183944, n)) });
    }
    return send(res, 200, { account: publicAccount(ctx) });
  }
  if (m === 'POST' && p === '/test/lock') {
    if (body.on && anyBulkRunning()) throw new ActionError('A bulk test is running (/bulk). Run the tests when it finishes, or stop it.', 409);
    testsLockUntil = body.on ? Date.now() + 15 * 60_000 : 0;
    return send(res, 200, { tests_running: testsRunning() });
  }
  if (m === 'POST' && p === '/test/reset') {
    if (testsRunning()) throw new ActionError('The tests are running (run-tests.js). Reset when they finish.', 409);
    if (bulk.isRunning()) throw new ActionError('A bulk test is running on this account. Reset when it finishes, or stop it.', 409);
    resetDb(ctx.db, ctx.acct);
    ctx.tripId = null;
    ctx.lastWebhookRaw = null;
    return send(res, 200, { ok: true, account: publicAccount(ctx) });
  }
  if (m === 'GET' && p === '/test/accounts') {
    const reg = loadRegistry();
    return send(res, 200, { active: shownWorld.acct.username, accounts: reg.accounts.map((a) => ({ username: a.username, name: a.name, id: a.id, user_id: a.user_id, active: a.username === shownWorld.acct.username, connected: publicAccount(getWorld(a).ctx).connected })) });
  }
  if (m === 'POST' && p === '/test/accounts/show') {
    // Shows another fake account's world only. magnozy-be is not called (nothing is disconnected or connected).
    const username = cleanUsername(body.username);
    const reg = loadRegistry();
    let target = reg.accounts.find((a) => a.username === username);
    if (!target && body.create) target = addAccount(reg, username, body.name);
    if (!target) throw new ActionError(`No fake account @${body.username}.`, 404);
    if (target.username !== shownWorld.acct.username) {
      switchWorld(target);
      const fresh = loadRegistry();
      fresh.active = target.username;
      saveRegistry(fresh);
    }
    return send(res, 200, { ok: true, active: target.username, account: publicAccount(getWorld(target).ctx) });
  }
  if (m === 'POST' && p === '/test/accounts/switch') {
    if (anyBulkRunning()) throw new ActionError('A bulk test is running. Switch when it finishes, or stop it.', 409);
    return send(res, 200, await switchAccount(body));
  }
  if (m === 'GET' && p === '/test/bulk/status') {
    const sp = url.searchParams;
    const run = bulk.status({ filter: sp.get('filter'), q: sp.get('q'), limit: sp.get('limit') ?? 400, offset: sp.get('offset') });
    return send(res, 200, { run, starting: bulkStarting.has(ctx.acct.username) || bulkStarting.has('*'), tests_running: testsRunning(), account: ctx.acct.username, shown_account: shownWorld.acct.username });
  }
  if (m === 'POST' && p === '/test/bulk/estimate') {
    const s = bulkSettings(body, { forEstimate: true });
    // magnozy-be's opening hour limit of this account (the slow-lane floor of the estimate).
    const ol = await openingLimitOf(w);
    s.openingHourLimit = ol.limit;
    s.openingHourLimitSource = ol.source;
    return send(res, 200, { estimate: estimate(s), groups: groupsFor(s.steps).map((g) => ({ code: g.code, label: g.label })), settings: s });
  }
  if (m === 'POST' && p === '/test/bulk/start') return send(res, 200, { run: await startBulk(url.searchParams.get('account') ? w : null, body) });
  if (m === 'POST' && p === '/test/bulk/stop') return send(res, 200, { run: bulk.stop() });
  if (m === 'GET' && p === '/test/bulk/reports') return send(res, 200, { reports: bulk.listReports() });
  if (m === 'GET' && p === '/test/bulk/report') {
    try {
      return send(res, 200, { report: bulk.readReport(url.searchParams.get('file')) });
    } catch (error) {
      throw new ActionError(error.message, 404);
    }
  }
  throw new ActionError(`No test route ${m} ${p}`, 404);
}

/**
 * Switches magnozy-be and the fake to another fake account, through magnozy-be's normal routes:
 * 1. disconnect the current account in magnozy-be (it turns the webhooks off: B5), 2. swap the fake's world,
 * 3. connect the new account (start → login code → callback → pick: B1-B6, B13), 4. make its test automations.
 * The fake shows one account at a time, so the old one is disconnected first.
 */
let switching = false;
// run-tests.js holds this while it runs, so nobody switches or resets the fake under it.
let testsLockUntil = 0;
const testsRunning = () => Date.now() < testsLockUntil;
async function switchAccount(body) {
  if (switching) throw new ActionError('A switch is already running.', 409);
  if (testsRunning()) throw new ActionError('The tests are running (run-tests.js). Switch when they finish.', 409);
  const username = cleanUsername(body.username);
  if (!username) throw new ActionError('Username: 1–30 letters, digits, dots or underscores.');
  const reg = loadRegistry();
  let target = reg.accounts.find((a) => a.username === username);
  if (target && body.create) throw new ActionError(`@${username} already exists. Pick it from the list.`);
  if (!target) {
    if (!body.create) throw new ActionError(`No fake account @${username}.`, 404);
    target = addAccount(reg, username, body.name);
  }
  if (target.username === ctx.acct.username) return { ok: true, same: true, active: target.username, steps: [] };
  switching = true;
  const steps = [];
  try {
    const { token } = await loginDemo(env, { allowSeed: true });
    const cur = body.keep_connected ? null : await readAccount(env, token, ctx.account().user_id);
    if (cur && cur.connection_status === 'connected') {
      ctx.startTrip(`switch: disconnect @${ctx.acct.username}`);
      const d = await disconnectAccount(env, token, cur.id);
      if (d.status !== 200 && d.status !== 204) throw new ActionError(`magnozy-be did not disconnect @${ctx.acct.username}: ${brief(d)}`, 502);
      steps.push(`Disconnected @${ctx.acct.username} (B5)`);
    }
    const from = ctx.acct.username;
    switchWorld(target);
    const fresh = loadRegistry();
    fresh.active = target.username;
    saveRegistry(fresh);
    steps.push(`The fake now shows @${target.username} instead of @${from}`);
    const c = await connectAccount(env, token, { igUserId: ctx.account().user_id, account: target.username });
    if (!c.ok) throw new ActionError(`magnozy-be did not connect @${target.username} (at "${c.step}"): ${brief(c.res)}. Run node mockgram/setup.js, or switch back.`, 502);
    steps.push(`Connected @${target.username} (${c.steps.join(' → ')})`);
    const autos = await ensureAutomations(env, token, { guideMediaId: guidePostId(), channelAccountId: c.channelAccountId });
    const made = autos.filter((a) => a.status === 'created').length;
    const failed = autos.filter((a) => a.status === 'failed');
    steps.push(made ? `Made ${made} test automations for @${target.username}` : `The test automations of @${target.username} are back`);
    for (const a of autos) if (a.note) steps.push(a.note);
    if (failed.length) steps.push(`Automations that failed: ${failed.map((a) => `${a.name} (${a.detail})`).join('; ')}`);
    return { ok: !failed.length, active: target.username, steps };
  } finally {
    switching = false;
  }
}

/** Checks the Meta login address magnozy-be made, like Meta's login page would. */
function checkLoginUrl(raw) {
  const checks = [];
  const check = (cond, text) => checks.push({ ok: !!cond, text });
  let u;
  try {
    u = new URL(raw);
  } catch {
    check(false, 'The login address is a web address');
    return checks;
  }
  const q = u.searchParams;
  check(u.hostname === 'www.facebook.com', `Host is www.facebook.com (got ${u.hostname})`);
  check(/^\/(v\d+\.\d+\/)?dialog\/oauth$/.test(u.pathname), `Path is /dialog/oauth (got ${u.pathname})`);
  check(q.get('client_id') === env.META_APP_ID, 'client_id matches META_APP_ID');
  check(q.get('config_id') === env.META_CONFIG_ID, 'config_id matches META_CONFIG_ID');
  check(q.get('redirect_uri') === env.META_REDIRECT_URI, 'redirect_uri matches META_REDIRECT_URI');
  check(q.get('response_type') === 'code', 'response_type is code');
  check(/^[A-Za-z0-9_-]{20,}$/.test(q.get('state') || ''), 'state is a long random text');
  return checks;
}

/**
 * Bulk test: checks everything first, makes the test groups, then starts the engine (lib/bulk.js).
 * body: { users, keyword, per_second | per_minute | per_hour,
 *         steps: { reply, opening, follow, email, phone } each on|off|half (or flat: reply, opening, follow_check, email, phone),
 *         follows: no|yes|half (do the users already follow; old name follow: off|on|mix),
 *         timeout: seconds | 'off', tap_delay?: 'MIN-MAX' seconds, account?, confirm? }
 */
// The accounts whose bulk run is starting now (one start per account at a time; several accounts may start
// side by side). '*' = a start without ?account= (the Bulk page), which may switch the shown account: it
// waits for every other start, and every other start waits for it.
const bulkStarting = new Set();
/** magnozy-be's opening hour limit of one world's account (read-only GET; kept 60 s). */
const openingLimitCache = new Map();
async function openingLimitOf(w) {
  const key = w.acct.username;
  const hit = openingLimitCache.get(key);
  if (hit && Date.now() - hit.at < 60_000) return hit.v;
  const v = await readOpeningLimit(env, null, w.ctx.account()?.user_id || w.acct.user_id);
  openingLimitCache.set(key, { at: Date.now(), v });
  return v;
}
const WORKER_HEALTH = env.WORKER_HEALTH_URL;
function bulkSettings(body, { forEstimate = false } = {}) {
  const users = Math.floor(Number(body.users ?? 10));
  if (!(users >= 1 && users <= MAX_USERS)) throw new ActionError(`Users: 1 to ${MAX_USERS}.`);
  if (!forEstimate && users > 500 && body.confirm !== true) throw new ActionError(`${users} users is more than 500. Confirm first (send confirm: true).`, 428);
  const keyword = String(body.keyword ?? 'guide').trim();
  if (!keyword || keyword.length > 60) throw new ActionError('Keyword: 1–60 characters.');
  const num = (v) => (v != null && v !== '' ? Number(v) : null);
  const [ps, pm, ph] = [num(body.per_second), num(body.per_minute), num(body.per_hour)];
  if ([ps, pm, ph].filter((v) => v != null).length > 1) throw new ActionError('Give one speed: per_second, per_minute or per_hour.');
  const perSecond = ps ?? (pm != null ? pm / 60 : ph != null ? ph / 3600 : 1);
  if (!(perSecond > 0 && perSecond <= 50)) throw new ActionError('Speed: more than 0, at most 50 per second (3000 per minute, 180000 per hour).');
  const flat = !body.steps || typeof body.steps !== 'object';
  const steps = {};
  for (const k of STEP_KEYS) {
    const v = String((flat ? body[k === 'follow' ? 'follow_check' : k] : body.steps[k]) ?? 'on').toLowerCase();
    if (!['on', 'off', 'half'].includes(v)) throw new ActionError(`${STEP_NAMES[k]}: on, off or half.`);
    steps[k] = v;
  }
  const follows = String(body.follows ?? { off: 'no', on: 'yes', mix: 'half' }[body.follow] ?? 'no').toLowerCase();
  if (!['no', 'yes', 'half'].includes(follows)) throw new ActionError('Users already follow: no, yes or half.');
  let timeout = 120;
  if (body.timeout === 'off' || body.timeout === false || body.timeout === null) timeout = null;
  else if (body.timeout !== undefined) {
    timeout = Math.floor(Number(body.timeout));
    if (!(timeout >= 10 && timeout <= 86400)) throw new ActionError('Time limit: 10 to 86400 seconds, or off.');
  }
  // start: comment (users comment on a post, the default) or dm (users send the keyword as a DM; no public reply).
  const start = String(body.start ?? 'comment').toLowerCase();
  if (!['comment', 'dm'].includes(start)) throw new ActionError('Start: comment or dm.');
  if (start === 'dm') steps.reply = 'off';
  // tap_delay: "MIN-MAX" seconds (or { min, max }): each user waits a random time in it before tapping a button.
  let tapDelay = null;
  if (body.tap_delay != null && body.tap_delay !== '' && body.tap_delay !== 'off') {
    const td = typeof body.tap_delay === 'object' ? body.tap_delay : (([a, b]) => ({ min: a, max: b ?? a }))(String(body.tap_delay).split('-'));
    const min = Number(td.min), max = Number(td.max);
    if (!(min >= 0 && max >= min && max <= 3600)) throw new ActionError('Tap delay: MIN-MAX seconds, 0 to 3600, MIN not above MAX.');
    tapDelay = { min, max };
  }
  const unit = ps != null ? 'second' : pm != null ? 'minute' : ph != null ? 'hour' : 'second';
  const r = (v, d) => Math.round(v * 10 ** d) / 10 ** d;
  return { users, keyword, start, perSecond: r(perSecond, 6), perMinute: r(perSecond * 60, 2), perHour: r(perSecond * 3600, 1), unit, steps, follows, timeout, tapDelay };
}

/** The magnozy-be automation for one group: the "TI comment guide" texts, with this group's steps on or off. */
function bulkAutomationBody(name, keyword, postId, cfg, channelAccountId) {
  return {
    name,
    trigger_type: 'comment',
    channel_account_id: channelAccountId,
    target_scope: 'specific',
    target_instagram_media_id: postId,
    keywords: [keyword],
    is_public_reply_enabled: cfg.reply,
    // Always sent: on a plan with "Reply like a person", magnozy-be turns it on when it is not sent.
    is_reply_like_person_enabled: false,
    public_reply_texts: cfg.reply ? [STEP_TEXTS.publicReply] : [],
    steps: stepsFor({ hello: cfg.opening, follow: cfg.follow, email: cfg.email, phone: cfg.phone }),
  };
}

/** The magnozy-be automation for one DM-start group: the user sends the keyword as a DM. */
function bulkDmAutomationBody(name, keyword, cfg, channelAccountId) {
  return {
    name,
    trigger_type: 'dm_keyword',
    channel_account_id: channelAccountId,
    target_scope: 'any',
    keywords: [keyword],
    is_reply_like_person_enabled: false,
    steps: stepsFor({ hello: cfg.opening, follow: cfg.follow, email: cfg.email, phone: cfg.phone }),
  };
}

/** Does magnozy-be's automation already match this group? */
function groupMatches(auto, postId, kw, cfg) {
  const st = auto.steps || {};
  if (postId == null) {
    return auto.trigger_type === 'dm_keyword' && (auto.keywords || []).includes(kw) && !!st.hello?.on === cfg.opening && !!st.follow?.on === cfg.follow && !!st.email?.on === cfg.email && !!st.phone?.on === cfg.phone;
  }
  return (
    auto.target_scope === 'specific' &&
    auto.target_instagram_media_id === postId &&
    (auto.keywords || []).includes(kw) &&
    !!auto.is_public_reply_enabled === cfg.reply &&
    !!st.hello?.on === cfg.opening &&
    !!st.follow?.on === cfg.follow &&
    !!st.email?.on === cfg.email &&
    !!st.phone?.on === cfg.phone
  );
}

/** The error text when magnozy-be refuses a group's automation. */
function groupError(what, name, r) {
  const refused = planRefusal(r);
  if (refused) return `magnozy-be refused the test automation “${name}”: the team's magnozy-be plan has no ${refused.feature}. That is magnozy-be's plan setting: turn that step off here, or change the plan in magnozy-be.`;
  return `magnozy-be did not ${what} the test automation “${name}”: ${brief(r)}`;
}

/**
 * One fake post and one magnozy-be automation per group, made once and used again (bulk_groups remembers them).
 * Uses magnozy-be's normal automation routes: create (a draft), go live; a post the fake lost (Reset)
 * gets a new one and the automation is pointed at it.
 */
async function ensureBulkGroups(ctx, token, channelAccountId, s) {
  const kw = s.keyword;
  const existing = await listAutomations(env, token, { channelAccountId, q: 'TI bulk' });
  const out = [];
  const dm = s.start === 'dm';
  const all = groupsFor(s.steps);
  for (const [gi, g] of all.entries()) {
    // DM start: one dm_keyword automation per group, so each group needs its own keyword.
    const gkw = dm ? (all.length > 1 ? `${kw}${gi + 1}` : kw) : kw;
    const name = dm ? `TI bulk dm ${gkw.slice(0, 30)} · ${g.code}` : `TI bulk ${kw.slice(0, 30)} · ${g.code}`;
    const key = dm ? `dm:${gkw}` : kw;
    const row = ctx.db.prepare('SELECT * FROM bulk_groups WHERE keyword = ? AND code = ?').get(key, g.code);
    const post = dm ? null : (row && row.post_id && ctx.post(row.post_id)) || createBulkPost(ctx, { keyword: kw, label: g.label });
    let auto = existing.find((x) => row && x.id === row.automation_id) || existing.find((x) => x.name === name);
    let made = false;
    const want = dm ? bulkDmAutomationBody(name, gkw, g.cfg, channelAccountId) : bulkAutomationBody(name, kw, post.id, g.cfg, channelAccountId);
    if (!auto) {
      const r = await call(env, 'POST', '/api/v1/app/automations', { token, body: want, idempotent: true });
      if (r.status !== 200 && r.status !== 201) throw new ActionError(groupError('make', name, r), 502);
      auto = dataOf(r);
      made = true;
    } else if (!groupMatches(auto, post ? post.id : null, gkw, g.cfg)) {
      const { name: _n, trigger_type: _t, channel_account_id: _c, ...patch } = want;
      const r = await call(env, 'PATCH', `/api/v1/app/automations/${auto.id}`, { token, body: patch, idempotent: true });
      if (r.status !== 200) throw new ActionError(groupError('update', name, r), 502);
      auto = dataOf(r);
    }
    if (auto.status !== 'live') {
      const r = await goLive(env, token, auto.id);
      if (r.status !== 200) throw new ActionError(groupError('put live', name, r), 502);
      auto = dataOf(r) || auto;
    }
    ctx.db
      .prepare('INSERT INTO bulk_groups (keyword, code, post_id, automation_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(keyword, code) DO UPDATE SET post_id = excluded.post_id, automation_id = excluded.automation_id')
      .run(key, g.code, post ? post.id : null, auto.id, Date.now());
    out.push({ ...g, keyword: gkw, postId: post ? post.id : null, automationId: auto.id, automationName: auto.name || name, startedBefore: runsStartedOf(auto), made });
  }
  return out;
}

/** magnozy-be's plan numbers for the team (read-only), as one line, plus the DMs left this month when known. */
function planLine(ent) {
  if (!ent) return { text: null, left: null };
  const dm = ent.limits?.direct_messages || ent.limits?.messages || null;
  const used = dm ? (dm.used ?? dm.count ?? null) : null;
  const limit = dm ? (dm.limit ?? dm.max ?? null) : null;
  const plan = ent.plan?.name || 'unknown plan';
  const left = used != null && limit != null ? Math.max(0, limit - used) : null;
  return { text: `magnozy-be plan: ${plan}${limit != null ? ` · DMs this month ${used ?? '?'} of ${limit}` : ''}`, left };
}

/** Starts a bulk run on one world: the one given (?account=), else the shown one (body.account switches first). */
async function startBulk(world, body) {
  let w = world || shownWorld;
  if (w.bulk.isRunning()) throw new ActionError(`A bulk run is already running on @${w.acct.username}. Stop it first.`, 409);
  const startKey = world ? w.acct.username : '*';
  if (bulkStarting.has(startKey) || bulkStarting.has(w.acct.username) || bulkStarting.has('*') || (startKey === '*' && bulkStarting.size > 0)) throw new ActionError('A bulk run is starting already.', 409);
  if (switching) throw new ActionError('An account switch is running. Start when it finishes.', 409);
  if (testsRunning()) throw new ActionError('The tests are running (run-tests.js). Start when they finish.', 409);
  const s = bulkSettings(body);
  // More options (reuse, spam, behaviours, noise, speed shape, long runs, triggers, files): lib/bulk.js.
  // All off = the same run as before (s.more is null).
  const more = await import('./lib/bulk.js');
  s.more = more.parseMore(body, s);
  bulkStarting.add(startKey);
  try {
    const steps = [];
    const ping = await call(env, 'GET', `${env.WEBHOOK_PATH}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`);
    if (!ping.status) throw new ActionError(`magnozy-be is not running at ${env.MAGNOZY_API_URL}. Start it: node mockgram/start-app.js`, 503);
    const worker = await fetch(WORKER_HEALTH, { signal: AbortSignal.timeout(3000) }).then((r) => r.status, () => 0);
    if (worker !== 200) throw new ActionError("magnozy-be's worker is not running (it sends the DMs). Start it: node mockgram/start-app.js", 503);
    const want = body.account ? cleanUsername(body.account) : null;
    if (body.account && !want) throw new ActionError('Account: 1–30 letters, digits, dots or underscores.');
    if (!world && want && want !== shownWorld.acct.username) {
      const sw = await switchAccount({ username: want });
      steps.push(...sw.steps);
      w = shownWorld;
    }
    const acc = publicAccount(w.ctx);
    if (!acc.connected || !acc.webhooks_on) throw new ActionError(`@${acc.username} is not connected to magnozy-be. Run: node mockgram/setup.js`, 409);
    const { token } = await loginDemo(env, { allowSeed: false });
    const ma = await readAccount(env, token, w.ctx.account().user_id);
    if (!ma || ma.connection_status !== 'connected') {
      const has = ma ? `@${ma.username} (${ma.connection_status})` : 'no account';
      throw new ActionError(`magnozy-be is not connected to @${acc.username}; it has ${has}. Run: node mockgram/setup.js`, 409);
    }
    // magnozy-be's opening hour limit of this account: the estimate's slow-lane floor (lib/bulk.js estimate).
    const eff = Number(ma.raw?.instagram?.settings?.effective_limits?.opening_hour_limit);
    const ol = eff > 0 ? { limit: eff, source: 'magnozy-be effective_limits' } : await readOpeningLimit(env, token, w.ctx.account().user_id);
    s.openingHourLimit = ol.limit;
    s.openingHourLimitSource = ol.source;
    openingLimitCache.set(w.acct.username, { at: Date.now(), v: ol });
    const plan = planLine(await readEntitlements(env, token));
    if (plan.text) steps.push(plan.text);
    const groups = await ensureBulkGroups(w.ctx, token, ma.id, s);
    const made = groups.filter((g) => g.made).length;
    steps.push(made ? `Made ${made} test automation${made > 1 ? 's' : ''} in magnozy-be (${groups.length} group${groups.length > 1 ? 's' : ''} in all)` : `Using ${groups.length} test group${groups.length > 1 ? 's' : ''} (post + automation each)`);
    // Bulk triggers (case TB-21): one more automation per extra trigger, through magnozy-be's normal automation routes (never SQL).
    const triggerGroups = await more.ensureTriggerGroups({ env, ctx: w.ctx, token, channelAccountId: ma.id, s });
    for (const g of triggerGroups) {
      steps.push(g.blocked ? `Trigger ${g.trigger}: ${g.blocked}` : `Trigger ${g.trigger}: automation “${g.automationName}” ${g.made ? 'made' : 'ready'}`);
      // F31: rival test automations of the same trigger were paused so this group gets its own users.
      if (g.rivalsPaused && g.rivalsPaused.length) steps.push(`Trigger ${g.trigger}: paused rival test automation${g.rivalsPaused.length > 1 ? 's' : ''} ${g.rivalsPaused.map((n) => `“${n}”`).join(', ')} (magnozy-be starts only the oldest live match)`);
      if (g.rivalsLeft && g.rivalsLeft.length) steps.push(`Trigger ${g.trigger}: warning: live rival automation${g.rivalsLeft.length > 1 ? 's' : ''} ${g.rivalsLeft.map((n) => `“${n}”`).join(', ')} left alone (not a test automation); its users will fail`);
    }
    for (const n of more.moreNotes(s.more)) steps.push(n);
    const dms = estimate(s).dms;
    if (plan.left != null && dms > plan.left) steps.push(`Note: this run needs about ${dms} DMs, and magnozy-be's plan has ${plan.left} left this month. magnozy-be stops sending at its limit (its plan, not the fake).`);
    const allGroups = [...groups, ...triggerGroups];
    const run = w.bulk.start(s, {
      groups: allGroups,
      // At the end, magnozy-be's own count of runs started for each group's automation (read-only GET).
      onEnd: async () => {
        await new Promise((r) => setTimeout(r, 2000));
        const t = (await loginDemo(env, { allowSeed: false })).token;
        const all = await listAutomations(env, t, { channelAccountId: ma.id, q: 'TI bulk' });
        const per = allGroups
          .filter((g) => g.automationId)
          .map((g) => {
            const now = all.find((x) => x.id === g.automationId);
            const after = runsStartedOf(now);
            const before = g.startedBefore ?? null;
            return { code: g.code, automationId: g.automationId, startedBefore: before, startedAfter: after, startedDuringRun: after != null && before != null ? after - before : null };
          });
        const known = per.every((x) => x.startedDuringRun != null);
        return { groups: per, startedDuringRun: known ? per.reduce((a, x) => a + x.startedDuringRun, 0) : null };
      },
    });
    return { ...run, steps };
  } catch (error) {
    if (error instanceof ActionError) throw error;
    throw new ActionError(error.message, 409);
  } finally {
    bulkStarting.delete(startKey);
  }
}

async function handler(req, res) {
  const url = new URL(req.url, env.FAKE_URL);
  try {
    const raw = await readBody(req);
    if (req.method === 'GET' && Object.hasOwn(PAGES, url.pathname)) {
      const [file, type] = PAGES[url.pathname];
      return send(res, 200, readFileSync(join(ROOT, 'page', file), 'utf8'), { 'Content-Type': type });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/img/')) {
      const label = url.pathname.replace(/^\/img\//, '').replace(/\.svg$/, '');
      return send(res, 200, placeholderSvg(label), { 'Content-Type': 'image/svg+xml' });
    }
    // Extra page files (page/<name>.js or .css), for example the Play page plug-ins and the Tests page.
    const extra = /^\/([a-z0-9-]+\.(js|css))$/.exec(url.pathname);
    if (req.method === 'GET' && extra && existsSync(join(ROOT, 'page', extra[1]))) {
      return send(res, 200, readFileSync(join(ROOT, 'page', extra[1]), 'utf8'), { 'Content-Type': extra[2] === 'js' ? 'text/javascript; charset=utf-8' : 'text/css; charset=utf-8' });
    }
    if (url.pathname.startsWith('/test/')) return await testApi(req, res, url, raw);
    // Fake CDN files (photos, voice, video, files that magnozy-be downloads). redirect.cjs sends the
    // Instagram file hosts here. The route plug-ins answer them.
    if (url.pathname.startsWith('/cdn/')) {
      const w = url.searchParams.get('account') ? worldByName(url.searchParams.get('account')) : shownWorld;
      const worldsApi = { getWorld, worldByName, allWorlds, shown: () => shownWorld, all: () => worlds };
      if (await runRoutes({ req, res, url, m: req.method, p: url.pathname, body: {}, raw, w, ctx: w.ctx, bulk: w.bulk, db: w.ctx.db, env, send, worlds: worldsApi })) return;
      return send(res, 404, 'Not found');
    }
    // Only Instagram's own paths are treated as API calls. Anything else (a browser asking for
    // /favicon.ico, a typo) is a plain 404 and is not logged as a trip.
    if (!/^\/(oauth\/access_token|access_token|refresh_access_token|v\d+\.\d+\/)/.test(url.pathname)) {
      return send(res, 404, 'Not found');
    }
    const out = await handleGraph(worldForGraph(req, url).ctx, req, url, raw);
    if (!res.writableEnded && !res.destroyed) {
      res.writeHead(out.status, out.headers || {});
      res.end(out.payload);
    }
  } catch (error) {
    if (res.headersSent || res.destroyed) return;
    if (error instanceof ActionError) return send(res, error.status, { error: error.message });
    console.error(error);
    send(res, 500, { error: String(error.message || error) });
  }
}

const servers = [];
function listen(host) {
  const s = http.createServer(handler);
  s.on('error', (e) => {
    if (host === '::1' && (e.code === 'EADDRNOTAVAIL' || e.code === 'EAFNOSUPPORT')) return;
    if (e.code === 'EADDRINUSE') {
      console.error(`Port ${env.FAKE_PORT} is busy on ${host}. Is the fake already running?`);
      process.exit(1);
    }
    throw e;
  });
  s.listen(env.FAKE_PORT, host);
  servers.push(s);
}
listen('127.0.0.1');
listen('::1');

const acc = ctx.account();
allWorlds(); // open every account's world, so each one answers and sends from the start
console.log(`Mockgram is running on ${env.FAKE_URL}`);
console.log(`  account: @${acc.username}  (id ${acc.id}, user_id ${acc.user_id})`);
console.log(`  connected: ${acc.long_token && !acc.app_removed ? 'yes' : 'no'} · webhooks: ${acc.webhooks_on ? 'on' : 'off'}`);
console.log(`  sends webhooks to ${env.WEBHOOK_URL}`);
console.log('  stop with Ctrl+C');
process.on('SIGINT', () => {
  for (const s of servers) s.close();
  for (const w of worlds.values()) w.ctx.db.close();
  process.exit(0);
});
