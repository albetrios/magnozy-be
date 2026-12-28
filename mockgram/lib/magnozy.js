// A small client for magnozy-be's own API (login, team switch, connect, accounts, automations).
// Used by setup.js, the tools and the server. It only calls magnozy-be's normal routes.
import { randomUUID } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { MAGNOZY_DIR, withAppEnv } from './env.js';

export class MagnozyError extends Error {
  constructor(message, res) {
    super(message);
    this.res = res;
  }
}

const APP = '/api/v1/app';
const CONNECT = `${APP}/social/channel-connections`;

/** magnozy-be wants 16–255 characters of letters, digits and . _ : ~ + / = - only. */
export function idempotencyKey(raw) {
  let k = String(raw).replace(/[^A-Za-z0-9._:~+/=-]/g, '-');
  if (k.length < 16) k = `${k}-${'0'.repeat(16)}`.slice(0, 16);
  return k.slice(0, 255);
}

// Demo tokens this module got from magnozy-be. A long case can outlive one (magnozy-be's access token TTL), so a 401 on
// such a token logs in again and retries once (overnight run 2026-12-04: TB-18 got "Invalid or expired token").
const demoTokens = new Set();
// F43 (6 Dec): second-team tokens (loginSecondTeam) expire the same way: magnozy-be access tokens last 15 min
// (magnozy-be/src/shared/constants/ttl.constants.ts:62 ACCESS_TOKEN_EXPIRY_SECONDS = 900). TB-44 (45 min) got 401
// "Invalid or expired token" on its late checks and its disconnect. Each such token is kept with how to sign in
// again; a 401 on it signs in again once (fresh) and retries once, and the old token then maps to the fresh one,
// so later calls of the same case that still hold the old token use the fresh one at once.
const secondTokens = new Map(); // token -> { email, team }
const freshTokenOf = new Map(); // F43: expired token -> the token of the fresh sign-in
const secondRefreshing = new Map(); // F43: `${email}|${team}` -> one sign-in in flight (many calls 401 at once)
/** F43 (6 Dec): the newest token for one that was renewed (follows old → fresh → fresher). */
function currentToken(token) {
  let tk = token;
  for (let i = 0; i < 20 && freshTokenOf.has(tk); i++) tk = freshTokenOf.get(tk);
  return tk;
}
/** F43 (6 Dec): signs the second team in again (fresh) for an expired token. Returns the new token or null. */
async function renewSecondToken(env, token) {
  const who = secondTokens.get(token);
  if (!who) return null;
  const key = `${who.email}|${who.team}`;
  let p = secondRefreshing.get(key);
  if (!p) {
    p = loginSecondTeam(env, { email: who.email, team: who.team, fresh: true })
      .then((v) => v?.token || null)
      .catch(() => null)
      .finally(() => secondRefreshing.delete(key));
    secondRefreshing.set(key, p);
  }
  const fresh = await p;
  if (fresh && fresh !== token) freshTokenOf.set(token, fresh);
  return fresh && fresh !== token ? fresh : null;
}
/**
 * F21: magnozy-be sheds load with 503 + Retry-After "so clients back off instead of hot-looping"
 * (src/shared/middlewares/core/overload-guard.middleware.ts:14, 90-106). Like a real client, call() backs off and
 * tries again: GET/HEAD always; a write only when it carries an idempotency key, and the SAME key on every try
 * (magnozy-be answers a repeated key once). At most 6 tries, about 75 s. opts.noRetry turns it off.
 */
const RETRY_503 = { tries: 6, maxWaitSec: 20 };
export async function call(env, method, path, opts = {}) {
  if (opts.idempotent === true) opts = { ...opts, idempotent: randomUUID() }; // one key for every try
  // F43 (6 Dec): a second-team token already renewed: use the fresh one.
  if (opts.token && freshTokenOf.has(opts.token)) opts = { ...opts, token: currentToken(opts.token) };
  const safe = /^(GET|HEAD)$/i.test(method) || !!opts.idempotent;
  let res = await callOnce(env, method, path, opts);
  for (let i = 1; i < RETRY_503.tries && res.status === 503 && safe && !opts.noRetry; i++) {
    const ra = Number(res.headers?.get?.('retry-after'));
    const waitSec = Math.min(RETRY_503.maxWaitSec, (Number.isFinite(ra) && ra > 0 ? ra : 1) * i * 2);
    await new Promise((r) => setTimeout(r, waitSec * 1000));
    res = await callOnce(env, method, path, opts);
  }
  if (res.status === 401 && opts.token && demoTokens.has(opts.token) && !opts.noRefresh) {
    const fresh = await loginDemo(env, { allowSeed: false, fresh: true }).catch(() => null);
    if (fresh?.token && fresh.token !== opts.token) return callOnce(env, method, path, { ...opts, token: fresh.token });
  }
  // F43 (6 Dec): the same for a second-team token (loginSecondTeam): sign in again once, retry once.
  if (res.status === 401 && opts.token && secondTokens.has(opts.token) && !opts.noRefresh) {
    const fresh = await renewSecondToken(env, opts.token);
    if (fresh) return callOnce(env, method, path, { ...opts, token: fresh });
  }
  return res;
}
async function callOnce(env, method, path, { token, body, idempotent } = {}) {
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (idempotent) headers['X-Idempotency-Key'] = typeof idempotent === 'string' ? idempotencyKey(idempotent) : randomUUID();
  let res;
  try {
    res = await fetch(`${env.MAGNOZY_API_URL}${path}`, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(30_000),
    });
  } catch (error) {
    return { status: 0, json: null, text: `magnozy-be did not answer: ${error.cause?.code || error.message}` };
  }
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, json, text, headers: res.headers };
}

/** The body inside magnozy-be's { data, meta } envelope (or the body itself). */
export const dataOf = (r) => (r.json && Object.hasOwn(r.json, 'data') ? r.json.data : r.json);
export const reasonOf = (r) => r.json?.error?.reason || r.json?.error?.code || '';
/** magnozy-be's list of problems (errors[] with field and reason), as short text. */
export const problemsOf = (r) => {
  const list = r.json?.errors || r.json?.error?.errors || r.json?.error?.details;
  return Array.isArray(list) && list.length ? ` ${list.map((e) => `${e.field || ''} ${e.reason || e.message || ''}`.trim()).join('; ')}` : '';
};
export const brief = (r) => {
  if (!r.json?.error) return `${r.status} ${r.text.slice(0, 200)}`;
  const e = r.json.error;
  const feature = e.feature ? ` (feature ${e.feature})` : '';
  return `${r.status} ${`${e.code || ''} ${e.reason || ''}${feature} ${e.detail || ''}`.trim()}${problemsOf(r)}`;
};

/** magnozy-be answers on its webhook route (any answer means it is up). */
export async function waitForMagnozy(env, seconds = 90) {
  const end = Date.now() + seconds * 1000;
  while (Date.now() < end) {
    const r = await call(env, 'GET', `${env.WEBHOOK_PATH}?hub.mode=subscribe&hub.verify_token=x&hub.challenge=1`);
    if (r.status) return true;
    await new Promise((res) => setTimeout(res, 1500));
  }
  return false;
}

export function runDemoAdminSeed(env) {
  // Against the test copy's database (magnozy_ti), never the real one.
  const r = spawnSync('pnpm', ['db:seed:demo-admin'], { cwd: MAGNOZY_DIR, encoding: 'utf8', env: { ...withAppEnv(process.env), DEMO_EMAIL: env.DEMO_EMAIL } });
  return { ok: r.status === 0, output: `${r.stdout || ''}${r.stderr || ''}` };
}

/**
 * Signs in by email code (magnozy-be has no password sign-in now). magnozy-be's TEST_MODE gives the
 * code back in the send-code answer (debug_verification_code), so no inbox is needed.
 */
async function emailLogin(env) {
  const sent = await call(env, 'POST', '/api/v1/auth/email/send-code', { body: { email: env.DEMO_EMAIL } });
  const code = dataOf(sent)?.debug_verification_code;
  if (sent.status >= 300 || !code) return { sent, login: null, code: null };
  const login = await call(env, 'POST', '/api/v1/auth/email/login', { body: { email: env.DEMO_EMAIL, code } });
  return { sent, login, code };
}

let cachedLogin = null;

/** Logs in with magnozy-be's local demo admin and switches to the demo team. The token is kept 5 minutes. */
export async function loginDemo(env, { log = () => {}, allowSeed = true, fresh = false } = {}) {
  if (!fresh && cachedLogin && cachedLogin.until > Date.now()) return cachedLogin.value;
  try {
    return await loginOnce(env, { log, allowSeed });
  } catch (error) {
    // A new database has the login but not the demo team yet: magnozy-be's demo seed makes both.
    if (!(error instanceof NoTeamError) || !allowSeed) throw error;
    log(`${error.message}. Running magnozy-be's pnpm db:seed:demo-admin once…`);
    const seed = runDemoAdminSeed(env);
    if (!seed.ok) throw new MagnozyError(`pnpm db:seed:demo-admin failed:\n${seed.output.slice(-1500)}`, error.res);
    return loginOnce(env, { log, allowSeed: false });
  }
}

class NoTeamError extends MagnozyError {}

async function loginOnce(env, { log, allowSeed }) {
  let { sent, login } = await emailLogin(env);
  if ((!login || login.status !== 200) && allowSeed && sent.status !== 0) {
    log(`Login failed (${login ? brief(login) : brief(sent)}). Running magnozy-be's pnpm db:seed:demo-admin once…`);
    const seed = runDemoAdminSeed(env);
    if (!seed.ok) throw new MagnozyError(`pnpm db:seed:demo-admin failed:\n${seed.output.slice(-1500)}`, sent);
    ({ sent, login } = await emailLogin(env));
  }
  if (!login) {
    if (sent.status === 200) throw new MagnozyError("magnozy-be sent no code back. It must run with TEST_MODE=true (Mockgram's app.env sets it) (it gives the code back only then).", sent);
    throw new MagnozyError(`Login failed (send code): ${brief(sent)}`, sent);
  }
  const d = dataOf(login) || {};
  if (login.status !== 200 || !d.access_token) {
    if (d.mfa_required) throw new MagnozyError(`The demo login needs MFA. Use an email that is not in GLOBAL_ADMIN_EMAILS (now ${env.DEMO_EMAIL}).`, login);
    throw new MagnozyError(`Login failed: ${brief(login)}`, login);
  }
  let token = d.access_token;
  let organization = null;
  const ctxRes = await call(env, 'GET', '/api/v1/auth/me/context', { token });
  const active = dataOf(ctxRes)?.active_organization;
  if (active && active.slug === env.DEMO_ORG_SLUG) {
    organization = active;
  } else {
    const orgsRes = await call(env, 'GET', '/api/v1/users/me/organizations?limit=50', { token });
    const list = dataOf(orgsRes);
    const orgs = Array.isArray(list) ? list : list?.items || list?.organizations || [];
    const target = orgs.find((o) => (o.slug || o.organization?.slug) === env.DEMO_ORG_SLUG) || orgs.find((o) => String(o.type || o.organization?.type || '').toLowerCase() === 'team');
    if (!target) throw new NoTeamError(`Team "${env.DEMO_ORG_SLUG}" not found for ${env.DEMO_EMAIL}`, orgsRes);
    const orgId = target.id || target.organization?.id;
    const sw = await call(env, 'POST', '/api/v1/auth/switch-to-organization', { token, body: { organization_id: orgId } });
    const sd = dataOf(sw) || {};
    if (sw.status !== 200 || !sd.access_token) throw new MagnozyError(`Team switch failed: ${brief(sw)}`, sw);
    token = sd.access_token;
    organization = sd.active_organization;
  }
  const value = { token, organization };
  demoTokens.add(token);
  cachedLogin = { value, until: Date.now() + 4 * 60_000 };
  return value;
}
export const forgetLogin = () => {
  cachedLogin = null;
};

/**
 * Connects the fake account like magnozy-be's app does, with no browser:
 * 1. start: magnozy-be gives the Meta login address (with a one-use state),
 * 2. the fake gives a one-time login code (what Meta would send to the redirect page),
 * 3. callback: magnozy-be swaps the code for a token (B1) and reads the business (B2),
 *    the Instagram accounts (B3) and the permissions (B6),
 * 4. pick: magnozy-be adds the account (B3, B13) and turns its webhooks on (B4).
 * Returns { ok, step, res, steps, channelAccountId }.
 */
export async function connectAccount(env, token, { igUserId, account, log = () => {} } = {}) {
  const steps = [];
  const start = await call(env, 'POST', `${CONNECT}/meta/start`, { token, body: {} });
  const loginUrl = dataOf(start)?.login_url;
  if (start.status !== 200 || !loginUrl) return { ok: false, step: 'start', res: start, steps };
  const state = new URL(loginUrl).searchParams.get('state');
  steps.push('magnozy-be gave the Meta login address');
  const codeRes = await fetch(`${env.FAKE_URL}/test/connect-code${account ? `?account=${encodeURIComponent(account)}` : ''}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ login_url: loginUrl }),
  });
  const codeBody = await codeRes.json();
  if (!codeRes.ok) return { ok: false, step: 'login', res: { status: codeRes.status, json: codeBody, text: JSON.stringify(codeBody) }, steps };
  steps.push('the fake gave a one-time login code');
  const code = codeBody.code;
  const cb = await call(env, 'POST', `${CONNECT}/meta/callback`, { token, body: { code: codeBody.code, state }, idempotent: `channel-connect:${state}` });
  const cd = dataOf(cb);
  if (cb.status !== 200 && cb.status !== 201) return { ok: false, step: 'callback', res: cb, steps, code };
  const connId = cd?.channel_connection?.id;
  const offered = (cd?.accounts || []).map((a) => `@${a.username} (${a.state})`).join(', ');
  steps.push(`magnozy-be ${cd?.is_reconnect ? 'reconnected' : 'saved'} the Meta login; accounts offered: ${offered || 'none'}`);
  log(steps[steps.length - 1]);
  const wanted = igUserId || cd?.accounts?.[0]?.provider_account_id;
  const offer = (cd?.accounts || []).find((a) => a.provider_account_id === wanted);
  if (!offer) return { ok: false, step: 'callback', res: { ...cb, text: `The fake account ${wanted} was not offered: ${offered}` }, steps };
  if (offer.state === 'connected_here' && offer.channel_account_id) {
    steps.push('the account was already connected');
    return { ok: true, step: 'done', res: cb, steps, code, channelAccountId: offer.channel_account_id, connectionId: connId };
  }
  const pick = await call(env, 'POST', `${CONNECT}/${connId}/accounts`, { token, body: { channel: 'instagram', provider_account_ids: [wanted] }, idempotent: true });
  const pd = dataOf(pick);
  const result = (pd?.results || []).find((x) => x.provider_account_id === wanted);
  if ((pick.status !== 200 && pick.status !== 201) || !result || !['connected', 'already_connected'].includes(result.result)) {
    return { ok: false, step: 'pick', res: pick, steps, result };
  }
  steps.push(`magnozy-be connected the account (${result.result})`);
  return { ok: true, step: 'done', res: pick, steps, code, channelAccountId: result.channel_account?.id, connectionId: connId };
}

/** magnozy-be's Instagram channel accounts of the team, each with its Instagram details. */
export async function listChannelAccounts(env, token) {
  const r = await call(env, 'GET', `${APP}/social/channel-accounts?channel=instagram`, { token });
  if (r.status !== 200) throw new MagnozyError(`magnozy-be did not list the accounts: ${brief(r)}`, r);
  const list = dataOf(r);
  const items = Array.isArray(list) ? list : list?.items || [];
  const out = [];
  for (const a of items) {
    const one = await call(env, 'GET', `${APP}/social/channel-accounts/${a.id}`, { token });
    out.push(normalizeAccount(one.status === 200 ? dataOf(one) : a));
  }
  return out;
}

function normalizeAccount(a) {
  const ig = a.instagram || {};
  return {
    id: a.id,
    connection_status: a.connection_status,
    username: ig.username || a.display_name,
    instagram_user_id: ig.instagram_user_id || ig.provider_account_id || null,
    is_webhook_subscribed: ig.is_webhook_subscribed ?? null,
    is_paused: !!a.is_paused,
    is_automation_enabled: a.is_automation_enabled !== false,
    raw: a,
  };
}

/** magnozy-be's channel account for one Instagram account id (the connected one first), or null. */
export async function readAccount(env, token, igUserId) {
  const all = await listChannelAccounts(env, token);
  const mine = all.filter((a) => !igUserId || a.instagram_user_id === igUserId);
  return mine.find((a) => a.connection_status === 'connected') || mine[0] || null;
}

/** Disconnects one channel account (magnozy-be turns its webhooks off: B5). */
export async function disconnectAccount(env, token, channelAccountId) {
  return call(env, 'DELETE', `${APP}/social/channel-accounts/${channelAccountId}`, { token });
}

/** What the team's magnozy-be plan allows and has used (read-only), or null. */
export async function readEntitlements(env, token) {
  const r = await call(env, 'GET', '/api/v1/billing/entitlements', { token });
  return r.status === 200 ? dataOf(r) : null;
}

/** Every automation of one channel account (magnozy-be pages them, 100 at a time). q filters by name. */
export async function listAutomations(env, token, { channelAccountId, q } = {}) {
  const out = [];
  let after = null;
  for (let page = 0; page < 50; page++) {
    const params = new URLSearchParams({ limit: '100', channel_account_id: channelAccountId });
    if (q) params.set('q', q);
    if (after) params.set('after', after);
    const r = await call(env, 'GET', `${APP}/automations?${params}`, { token });
    if (r.status !== 200) throw new MagnozyError(`magnozy-be did not list the automations: ${brief(r)}`, r);
    const d = dataOf(r);
    out.push(...(Array.isArray(d) ? d : d?.items || []));
    const next = r.json?.meta?.pagination;
    if (!next || !next.has_more || !next.next) break;
    after = next.next;
  }
  return out;
}

/** The texts of the steps, shared by the test automations and the bulk groups. */
export const STEP_TEXTS = {
  publicReply: 'Sent you a DM!',
  hello: { text: 'Want the free styling guide?', button: 'Send me the link' },
  follow: { text: 'Please follow us first, then tap the button.', profile: 'Visit profile', following: "I'm following" },
  email: 'Please share your email to continue!',
  phone: 'Please share your phone number to continue!',
  final: { text: 'Here is your guide!', title: 'Get the guide', url: 'https://example.com/guide' },
};

/** magnozy-be's steps object for a comment automation: each of hello, follow, email, phone on or off. */
export function stepsFor({ hello = true, follow = true, email = true, phone = true } = {}) {
  const t = STEP_TEXTS;
  return {
    hello: { on: hello, versions: [{ text: t.hello.text, buttons: [{ title: t.hello.button, action: 'next' }] }] },
    follow: { on: follow, versions: [{ text: t.follow.text, profile_button_title: t.follow.profile, following_button_title: t.follow.following }] },
    email: { on: email, wordings: [t.email] },
    phone: { on: phone, wordings: [t.phone] },
    messages: [{ kind: 'text', wait_minutes: 0, text: t.final.text, buttons: [{ title: t.final.title, url: t.final.url }] }],
  };
}

/** The 3 test automations of one channel account. The comment one is aimed at the account's own GUIDE post. */
export function testAutomations(guideMediaId, channelAccountId, { email = true, phone = true } = {}) {
  return [
    {
      name: 'TI comment guide',
      trigger_type: 'comment',
      channel_account_id: channelAccountId,
      target_scope: 'specific',
      target_instagram_media_id: guideMediaId,
      keywords: ['guide'],
      is_public_reply_enabled: true,
      // Always sent: on a plan with "Reply like a person", magnozy-be turns it on when it is not sent.
      is_reply_like_person_enabled: false,
      public_reply_texts: [STEP_TEXTS.publicReply],
      steps: stepsFor({ email, phone }),
    },
    {
      name: 'TI DM price',
      trigger_type: 'dm_keyword',
      channel_account_id: channelAccountId,
      target_scope: 'any',
      keywords: ['price'],
      is_reply_like_person_enabled: false,
      steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Here is our price list.', buttons: [{ title: 'Price list', url: 'https://example.com/prices' }] }] },
    },
    {
      name: 'TI story sale',
      trigger_type: 'story_reply',
      channel_account_id: channelAccountId,
      target_scope: 'any',
      keywords: ['sale'],
      is_reply_like_person_enabled: false,
      steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Here are the sale details.', buttons: [{ title: 'See the sale', url: 'https://example.com/sale' }] }] },
    },
  ];
}

/** Turns an automation on (draft or paused → live). */
export async function goLive(env, token, automationId) {
  return call(env, 'POST', `${APP}/automations/${automationId}/go-live`, { token, idempotent: true });
}

/**
 * A plan refusal from magnozy-be: { feature } when the team's plan lacks a PRO part, else null.
 * A save answers 403 plan_lacks_feature; go-live answers 409 automation_not_ready with a
 * features.<key> plan_lacks_feature problem.
 */
export const planRefusal = (r) => {
  if (r.status === 403 && reasonOf(r) === 'plan_lacks_feature') return { feature: r.json?.error?.feature || 'a PRO feature' };
  const list = r.json?.errors || r.json?.error?.errors || r.json?.error?.details || [];
  const plan = Array.isArray(list) ? list.filter((e) => e && e.reason === 'plan_lacks_feature') : [];
  if (r.status === 409 && plan.length) return { feature: plan.map((e) => String(e.field || '').replace(/^(body\.)?features\./, '')).join(', ') };
  return null;
};

/**
 * goLive, tried once more after magnozy-be's 10-second lock on status changes (409 automation_recently_changed).
 * A disconnect pauses the automations, so a connect right after it always meets that lock.
 */
async function goLiveAfterLock(env, token, automationId) {
  const live = await goLive(env, token, automationId);
  if (live.status !== 409 || reasonOf(live) !== 'automation_recently_changed') return live;
  await new Promise((r) => setTimeout(r, 11_000));
  return goLive(env, token, automationId);
}

/** Puts an automation live. If magnozy-be's plan lacks the email or phone ask, turns those steps off first. */
async function goLiveWithinPlan(env, token, auto) {
  let live = await goLiveAfterLock(env, token, auto.id);
  const refused = planRefusal(live);
  if (!refused || auto.trigger_type !== 'comment') return { live, note: null };
  const note = `magnozy-be's plan for this team has no ${refused.feature}, so the email and phone steps are off. Change the plan in magnozy-be to test them.`;
  const st = auto.steps || {};
  const steps = { ...st, email: { ...(st.email || { wordings: [STEP_TEXTS.email] }), on: false }, phone: { ...(st.phone || { wordings: [STEP_TEXTS.phone] }), on: false } };
  const patch = await call(env, 'PATCH', `${APP}/automations/${auto.id}`, { token, body: { steps }, idempotent: true });
  if (patch.status !== 200) return { live: patch, note };
  live = await goLiveAfterLock(env, token, auto.id);
  return { live, note };
}

/**
 * Makes the test automations the channel account is missing and puts each one live.
 * When magnozy-be's plan for the team lacks the email or phone ask, "TI comment guide" is made
 * without them (that is magnozy-be's plan, the fake does not change it). Returns [{ name, status, id, detail, note }].
 */
export async function ensureAutomations(env, token, { guideMediaId, channelAccountId } = {}) {
  const items = await listAutomations(env, token, { channelAccountId, q: 'TI ' });
  const out = [];
  for (const a of testAutomations(guideMediaId, channelAccountId)) {
    let found = items.find((x) => x.name === a.name);
    let status = 'exists';
    let note;
    if (!found) {
      let r = await call(env, 'POST', `${APP}/automations`, { token, body: a, idempotent: true });
      const refused = planRefusal(r);
      if (refused && a.steps.email) {
        note = `magnozy-be's plan for this team has no ${refused.feature}, so the email and phone steps are off. Change the plan in magnozy-be to test them.`;
        r = await call(env, 'POST', `${APP}/automations`, { token, body: { ...a, steps: stepsFor({ email: false, phone: false }) }, idempotent: true });
      }
      if (r.status !== 201 && r.status !== 200) {
        out.push({ name: a.name, status: 'failed', detail: brief(r) });
        continue;
      }
      found = dataOf(r);
      status = 'created';
    } else if (a.trigger_type === 'comment') {
      // Keep it on the GUIDE post, and turn email and phone on when the plan allows them now.
      // magnozy-be's LIST row has no steps and no target (automation.serializer.ts serializeAutomationListRow):
      // read the full automation first, so only what is really different is patched (a live edit is real work).
      const full = await call(env, 'GET', `${APP}/automations/${found.id}`, { token });
      if (full.status === 200 && dataOf(full)) found = { ...found, ...dataOf(full) };
      const patch = {};
      if (guideMediaId && found.target_instagram_media_id !== guideMediaId) Object.assign(patch, { target_scope: 'specific', target_instagram_media_id: guideMediaId });
      const s = found.steps || {};
      if (!s.email?.on || !s.phone?.on) patch.steps = a.steps;
      if (Object.keys(patch).length) {
        let r = await call(env, 'PATCH', `${APP}/automations/${found.id}`, { token, body: patch, idempotent: true });
        const refused = planRefusal(r);
        if (refused && patch.steps) {
          note = `magnozy-be's plan for this team has no ${refused.feature}, so the email and phone steps are off. Change the plan in magnozy-be to test them.`;
          delete patch.steps;
          r = Object.keys(patch).length ? await call(env, 'PATCH', `${APP}/automations/${found.id}`, { token, body: patch, idempotent: true }) : { status: 200, json: { data: found }, same: true };
        }
        if (r.status === 200) {
          found = dataOf(r) || found;
          if (!r.same) status = 'updated';
        } else {
          out.push({ name: a.name, status: 'failed', id: found.id, detail: `update: ${brief(r)}` });
          continue;
        }
      }
    }
    if (found.status !== 'live') {
      const { live, note: planNote } = await goLiveWithinPlan(env, token, found);
      if (planNote) note = planNote;
      if (live.status !== 200) {
        out.push({ name: a.name, status: 'failed', id: found.id, detail: `go live: ${brief(live)}`, note });
        continue;
      }
      found = dataOf(live) || found;
    }
    out.push({ name: a.name, status, id: found.id, live: found.status, steps: found.steps, note });
  }
  return out;
}

/* ==================================================================================
 * Setup helpers for the case runners (E). Every one uses magnozy-be's NORMAL routes only:
 * no SQL, no seed scripts. Anything that needs a database change answers { needsYes, why }.
 * ================================================================================== */

/**
 * Triggers magnozy-be will not put live yet: an untested Meta feature (instagram-sending.constants.ts:80,
 * APP_UNTESTED_META_TRIGGER_TYPES). The events can still be sent and stored.
 */
export const UNTESTED_TRIGGERS = ['story_repost', 'ad_comment', 'live_comment', 'ad_message', 'mention'];

/** One page of a list answer: the items, whatever the envelope. */
const itemsOf = (r) => {
  const d = dataOf(r);
  return Array.isArray(d) ? d : d?.items || d?.organizations || [];
};

/** Email-code sign-in for any email (magnozy-be's TEST_MODE gives the code back). An unknown email is signed up. */
async function emailCodeLogin(env, email) {
  const sent = await call(env, 'POST', '/api/v1/auth/email/send-code', { body: { email } });
  const code = dataOf(sent)?.debug_verification_code;
  if (sent.status >= 300 || !code) {
    if (sent.status === 200) throw new MagnozyError('magnozy-be sent no code back. It must run with TEST_MODE=true (it gives the code back only then).', sent);
    throw new MagnozyError(`Sign-in failed for ${email} (send code): ${brief(sent)}`, sent);
  }
  const login = await call(env, 'POST', '/api/v1/auth/email/login', { body: { email, code } });
  const d = dataOf(login) || {};
  if (login.status !== 200 || !d.access_token) {
    if (d.mfa_required) throw new MagnozyError(`${email} needs MFA. Use an email that is not in GLOBAL_ADMIN_EMAILS.`, login);
    throw new MagnozyError(`Sign-in failed for ${email}: ${brief(login)}`, login);
  }
  return d.access_token;
}

const secondCache = new Map();

/**
 * A second magnozy-be person with their own team, for cases that need two teams (TB-53 and the like).
 * Only magnozy-be's normal routes:
 *   1. POST /auth/email/send-code + /auth/email/login (TEST_MODE gives the code; a new email is signed up),
 *   2. GET /users/me/organizations, and POST /tenancy/organizations { name } when the team is not there yet
 *      (the person becomes its owner; a new team starts on magnozy-be's Free plan),
 *   3. POST /auth/switch-to-organization.
 * Returns { token, organization, email, teamMade } or { needsYes: 'database change', why } when magnozy-be
 * refuses for a plan or limit reason (changing that is a database change: ask the user first).
 * Options: email (default env.SECOND_EMAIL or ti-team2@example.com), team (default env.SECOND_TEAM_NAME or "TI second team").
 */
export async function loginSecondTeam(env, { email, team, fresh = false, log = () => {} } = {}) {
  email = String(email || env.SECOND_EMAIL || 'ti-team2@example.com').trim().toLowerCase();
  team = String(team || env.SECOND_TEAM_NAME || 'TI second team').trim();
  if (email === String(env.DEMO_EMAIL || '').toLowerCase()) throw new MagnozyError('The second team needs another email than DEMO_EMAIL.');
  const key = `${email}|${team}`;
  const hit = secondCache.get(key);
  if (!fresh && hit && hit.until > Date.now()) return hit.value;
  let token = await emailCodeLogin(env, email);
  log(`Signed in as ${email}`);
  const orgsRes = await call(env, 'GET', '/api/v1/users/me/organizations?limit=50', { token });
  if (orgsRes.status !== 200) throw new MagnozyError(`magnozy-be did not list the teams of ${email}: ${brief(orgsRes)}`, orgsRes);
  const name = (o) => o.name || o.organization?.name;
  const type = (o) => String(o.type || o.organization?.type || '').toLowerCase();
  let org = itemsOf(orgsRes).find((o) => name(o) === team && type(o) !== 'personal');
  let teamMade = false;
  if (!org) {
    const made = await call(env, 'POST', '/api/v1/tenancy/organizations', { token, body: { name: team }, idempotent: `ti-second-team:${email}:${team}` });
    if (made.status !== 200 && made.status !== 201) {
      // A plan, team limit or "teams are off" refusal is magnozy-be's setting: changing it is a database change.
      if ([402, 403, 409, 422].includes(made.status)) return { needsYes: 'database change', why: `magnozy-be refused a new team for ${email}: ${brief(made)}` };
      throw new MagnozyError(`magnozy-be did not make the team "${team}": ${brief(made)}`, made);
    }
    org = dataOf(made);
    teamMade = true;
    log(`Made the team "${team}"`);
  }
  const orgId = org.id || org.organization?.id;
  const sw = await call(env, 'POST', '/api/v1/auth/switch-to-organization', { token, body: { organization_id: orgId } });
  const sd = dataOf(sw) || {};
  if (sw.status !== 200 || !sd.access_token) {
    if (reasonOf(sw) === 'mfa_required') return { needsYes: 'database change', why: `the team "${team}" asks for MFA: ${brief(sw)}` };
    throw new MagnozyError(`Team switch failed for ${email}: ${brief(sw)}`, sw);
  }
  token = sd.access_token;
  const value = { token, organization: sd.active_organization || org, email, team, teamMade };
  secondCache.set(key, { value, until: Date.now() + 5 * 60_000 });
  secondTokens.set(token, { email, team }); // F43 (6 Dec): call() signs in again on a 401 for this token
  return value;
}

const CONV = `${APP}/social/instagram/conversations`;

/** The team inbox conversation of one test user (by username, on one channel account), or null. */
export async function findConversation(env, token, { username, channelAccountId } = {}) {
  const name = String(username || '').replace(/^@/, '');
  if (name.length < 2) throw new MagnozyError('Give the username (2–64 characters) of the person.');
  const params = new URLSearchParams({ q: name, limit: '20' });
  if (channelAccountId) params.set('channel_account_id', channelAccountId);
  const r = await call(env, 'GET', `${CONV}?${params}`, { token });
  if (r.status !== 200) throw new MagnozyError(`magnozy-be did not list the inbox: ${brief(r)}`, r);
  return itemsOf(r).find((c) => c.contact?.username === name) || null;
}

/**
 * TS-39 / TB-56: a team member takes over one chat, like the inbox page does:
 * POST /app/social/instagram/conversations/{id}/take (every automation DM to the person waits while it is held),
 * then, when `reply` is given, POST …/{id}/messages { text } (the member's own DM, sent through magnozy-be).
 * Returns { ok, conversation, took, replied, res }.
 */
export async function takeOverConversation(env, token, { username, channelAccountId, conversationId, reply } = {}) {
  const conv = conversationId ? { id: conversationId } : await findConversation(env, token, { username, channelAccountId });
  if (!conv) return { ok: false, conversation: null, took: null, replied: null, res: null, why: `No inbox chat for @${username} yet (the person must message first).` };
  const took = await call(env, 'POST', `${CONV}/${conv.id}/take`, { token, body: {}, idempotent: true });
  const out = { ok: took.status === 200, conversation: dataOf(took) || conv, took: { status: took.status, detail: took.status === 200 ? 'taken' : brief(took) }, replied: null, res: took };
  if (out.ok && reply) {
    const sent = await call(env, 'POST', `${CONV}/${conv.id}/messages`, { token, body: { text: String(reply) }, idempotent: true });
    out.replied = { status: sent.status, detail: sent.status === 200 || sent.status === 201 ? 'sent' : brief(sent), message: dataOf(sent) };
    out.ok = out.ok && (sent.status === 200 || sent.status === 201);
  }
  return out;
}

/** Gives the chat back to the automations: POST …/{id}/release. */
export async function releaseConversation(env, token, { username, channelAccountId, conversationId } = {}) {
  const conv = conversationId ? { id: conversationId } : await findConversation(env, token, { username, channelAccountId });
  if (!conv) return { ok: false, why: `No inbox chat for @${username}.` };
  const r = await call(env, 'POST', `${CONV}/${conv.id}/release`, { token, body: {}, idempotent: true });
  return { ok: r.status === 200, status: r.status, detail: r.status === 200 ? 'released' : brief(r), conversation: dataOf(r) };
}

/** Makes a draft automation (POST /app/automations). Returns { ok, automation, res, refused }. */
export async function createAutomation(env, token, body) {
  const r = await call(env, 'POST', `${APP}/automations`, { token, body, idempotent: true });
  const ok = r.status === 200 || r.status === 201;
  return { ok, automation: ok ? dataOf(r) : null, res: r, refused: ok ? null : planRefusal(r), detail: ok ? 'made' : brief(r) };
}

/** Pauses an automation (live → paused). */
export async function pauseAutomation(env, token, automationId, { mode = 'keep' } = {}) {
  // magnozy-be's pause route needs { mode } ('keep' lets runs in progress finish).
  return call(env, 'POST', `${APP}/automations/${automationId}/pause`, { token, body: { mode }, idempotent: true });
}

/**
 * One automation of any trigger, made once by name and put live: list → create or patch → go live.
 * body: magnozy-be's automation fields ({ name, trigger_type, channel_account_id, steps, … }).
 * Returns { ok, automation, made, live, blocked, needsYes } — blocked says why magnozy-be will not put it live
 * (an untested trigger, a missing field, the plan). A plan refusal also gives needsYes: 'database change'.
 */
export async function ensureAutomationOfTrigger(env, token, body) {
  const list = await listAutomations(env, token, { channelAccountId: body.channel_account_id, q: body.name });
  let auto = list.find((a) => a.name === body.name) || null;
  let made = false;
  if (!auto) {
    const c = await createAutomation(env, token, body);
    if (!c.ok) return { ok: false, automation: null, made: false, live: false, blocked: `create: ${c.detail}`, needsYes: c.refused ? 'database change' : undefined };
    auto = c.automation;
    made = true;
  } else {
    const { name: _n, trigger_type: _t, channel_account_id: _c, ...patch } = body;
    if (Object.keys(patch).length) {
      const r = await call(env, 'PATCH', `${APP}/automations/${auto.id}`, { token, body: patch, idempotent: true });
      if (r.status !== 200) return { ok: false, automation: auto, made, live: auto.status === 'live', blocked: `update: ${brief(r)}`, needsYes: planRefusal(r) ? 'database change' : undefined };
      auto = dataOf(r) || auto;
    }
  }
  if (auto.status === 'live') return { ok: true, automation: auto, made, live: true, blocked: null };
  const live = await goLive(env, token, auto.id);
  if (live.status !== 200) {
    const untested = UNTESTED_TRIGGERS.includes(body.trigger_type) ? ` (magnozy-be refuses go-live for "${body.trigger_type}": untested Meta feature)` : '';
    return { ok: false, automation: auto, made, live: false, blocked: `go live: ${brief(live)}${untested}`, needsYes: planRefusal(live) ? 'database change' : undefined };
  }
  return { ok: true, automation: dataOf(live) || auto, made, live: true, blocked: null };
}

/** One channel account's contacts (GET /app/contacts). q: username, name, email or phone (3+ characters). */
export async function listContacts(env, token, { channelAccountId, q, limit = 100, automationId } = {}) {
  const params = new URLSearchParams({ channel_account_id: channelAccountId, limit: String(limit) });
  if (q) params.set('q', q);
  if (automationId) params.set('automation_id', automationId);
  const r = await call(env, 'GET', `${APP}/contacts?${params}`, { token });
  if (r.status !== 200) throw new MagnozyError(`magnozy-be did not list the contacts: ${brief(r)}`, r);
  return itemsOf(r);
}

/** The magnozy-be contact of one test user (exact username), or null. */
export async function findContact(env, token, { channelAccountId, username } = {}) {
  const name = String(username || '').replace(/^@/, '');
  const list = await listContacts(env, token, { channelAccountId, q: name.length >= 3 ? name : undefined });
  return list.find((c) => c.username === name) || null;
}

/**
 * The runs of one person, through the API (no SQL): GET /app/contacts/{id}/automation-outcomes —
 * her runs, the automation messages sent or skipped (with the reason), and her ignored events.
 * Returns { items, windows, truncated } or throws.
 */
export async function contactOutcomes(env, token, contactId, { automationId } = {}) {
  const params = new URLSearchParams();
  if (automationId) params.set('automation_id', automationId);
  const r = await call(env, 'GET', `${APP}/contacts/${contactId}/automation-outcomes${params.size ? `?${params}` : ''}`, { token });
  if (r.status !== 200) throw new MagnozyError(`magnozy-be did not give the outcomes: ${brief(r)}`, r);
  const d = dataOf(r) || {};
  return { items: Array.isArray(d) ? d : d.items || d.entries || [], windows: d.windows || null, truncated: !!(d.is_truncated ?? r.json?.meta?.is_truncated) };
}

/** listRuns: the runs (outcomes) of one test user by username: findContact + contactOutcomes. */
export async function listRunsOf(env, token, { channelAccountId, username, automationId } = {}) {
  const contact = await findContact(env, token, { channelAccountId, username });
  if (!contact) return { contact: null, items: [], why: `magnozy-be has no contact @${username} yet` };
  return { contact, ...(await contactOutcomes(env, token, contact.id, { automationId })) };
}
