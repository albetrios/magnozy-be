// Shared state of the fake: the database, the current trip, the call log and the error switches.
import { randomBytes } from 'node:crypto';
import { validateHeaderName, validateHeaderValue } from 'node:http';

export const DAY = 86_400_000;
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const randomToken = (n = 24) => randomBytes(n).toString('base64url');

/** Meta's Graph error body. */
export function graphError(code, subcode, type, message) {
  const error = { message, type: type || 'OAuthException', code };
  if (subcode) error.error_subcode = subcode;
  error.fbtrace_id = `AFake${randomBytes(6).toString('hex')}`;
  return { error };
}

/**
 * Error switches. "codes" says which calls a switch can hit (empty = any API call).
 * "answer" is what the fake sends instead of a success: answer(sw, info) gets the switch row and the call info.
 * "delay" waits first (a switch's own delay_ms replaces it). "net": 'cut' or 'hang' (no answer at all).
 * "group" is what magnozy-be calls the answer (instagram-sending.constants.ts INSTAGRAM_SEND_ERROR_CODE_GROUPS,
 * and its fallbacks: other 10 / 200–299 wrong_permission, other 100 bad_text, any other code try_later,
 * 429 with no code too_fast, 5xx try_later, no answer or an unreadable one no_answer).
 * "noMix": never picked by the mixed switch.
 */
export const ERRORS = {
  token_expired: { label: 'Token expired (190 / 463)', group: 'login_expired', answer: () => json(400, graphError(190, 463, 'OAuthException', 'Error validating access token: Session has expired.')) },
  token_dead: { label: 'Token dead (190)', group: 'login_expired', answer: () => json(400, graphError(190, null, 'OAuthException', 'Invalid OAuth access token - Cannot parse access token')) },
  permission_missing: { label: 'Permission missing (10)', group: 'wrong_permission', answer: () => json(400, graphError(10, null, 'OAuthException', 'Application does not have permission for this action')) },
  outside_window: { label: 'Outside 24 hours (10 / 2534022)', group: 'window_closed', codes: ['B11'], answer: () => json(400, graphError(10, 2534022, 'OAuthException', 'This message is sent outside of allowed window.')) },
  no_user: { label: 'No such user (100 / 2534014)', group: 'person', codes: ['B11'], answer: () => json(400, graphError(100, 2534014, 'IGApiException', 'No matching user found')) },
  quick_reply_refused: { label: 'Quick reply refused (100 / 2534015)', group: 'bad_text', codes: ['B11'], when: (info) => info.hasQuickReplies, answer: () => json(400, graphError(100, 2534015, 'IGApiException', 'Quick replies are not supported for this message.')) },
  too_many: { label: 'Too many requests (429)', group: 'app_limit', answer: () => ({ ...json(429, graphError(4, null, 'OAuthException', 'Application request limit reached')), headers: { 'Content-Type': 'application/json', 'Retry-After': '2' } }) },
  down: { label: 'Instagram down (500)', group: 'try_later', answer: () => json(500, graphError(2, null, 'OAuthException', 'An unexpected error has occurred. Please retry your request later.')) },
  bad_gateway: { label: 'Bad gateway (502)', group: 'try_later', answer: () => ({ status: 502, headers: { 'Content-Type': 'text/plain' }, payload: 'Bad Gateway' }) },
  slow: { label: 'Too slow (answers after 11 s)', group: 'no_answer', delay: 11_000 },
  bad_json: { label: 'Broken answer (200, not JSON)', group: 'no_answer', answer: () => ({ status: 200, headers: { 'Content-Type': 'text/html' }, payload: '<html><body>Sorry, something went wrong.</body></html>' }) },
  scopes_missing: { label: 'Missing permission at login (B6)', codes: ['B6'], modifies: true },
  wrong_signature: { label: 'Wrong webhook signature', codes: ['webhook'] },

  // More of Meta's errors (cases TS-57–TS-63). "group" is what magnozy-be calls it (instagram-sending.constants.ts).
  rate_4: { label: 'Rate limit (4)', group: 'app_limit', answer: () => json(400, graphError(4, null, 'OAuthException', '(#4) Application request limit reached')) },
  rate_17: { label: 'Rate limit (17)', group: 'too_fast', answer: () => json(400, graphError(17, null, 'OAuthException', '(#17) User request limit reached')) },
  rate_32: { label: 'Rate limit (32)', group: 'too_fast', answer: () => json(400, graphError(32, null, 'OAuthException', '(#32) Page request limit reached')) },
  rate_613: { label: 'Rate limit (613)', group: 'too_fast', answer: () => json(400, graphError(613, null, 'OAuthException', '(#613) Calls to this api have exceeded the rate limit.')) },
  rate_80002: { label: 'Rate limit (80002)', group: 'too_fast', answer: () => json(400, graphError(80002, null, 'OAuthException', '(#80002) There have been too many calls to this Instagram account.')) },
  app_limit: { label: 'App limit (4, no subcode)', group: 'app_limit', answer: () => json(400, graphError(4, null, 'OAuthException', '(#4) Application request limit reached')) },
  account_flagged: { label: 'Account flagged (4 / 2207051)', group: 'account_flagged', answer: () => json(400, graphError(4, 2207051, 'OAuthException', '(#4) This action was blocked. Please try again later.')) },
  user_blocked_551: { label: 'Person not available (551)', group: 'person', codes: ['B11'], answer: () => json(400, graphError(551, null, 'OAuthException', 'This person isn\'t available right now.')) },
  user_unavailable_1545041: { label: 'Person not available (551 / 1545041)', group: 'person', codes: ['B11'], answer: () => json(400, graphError(551, 1545041, 'OAuthException', 'This person isn\'t available right now.')) },
  user_gone_2018001: { label: 'No such user (100 / 2018001)', group: 'person', codes: ['B11'], answer: () => json(400, graphError(100, 2018001, 'OAuthException', 'No matching user found')) },
  user_gone_2534014: { label: 'No such user, any call (100 / 2534014)', group: 'person', answer: () => json(400, graphError(100, 2534014, 'IGApiException', 'No matching user found')) },
  blocked_368: { label: 'Blocked for spam (368)', group: 'blocked', answer: () => json(400, graphError(368, null, 'OAuthException', 'The action attempted has been deemed abusive or is otherwise disallowed')) },
  access_off: { label: 'Message access off (10 / 2534077)', group: 'access_off', answer: () => json(400, graphError(10, 2534077, 'OAuthException', 'Messaging access is turned off for this account.')) },
  comment_gone: { label: 'Comment gone (100 / 33)', group: 'comment_gone', answer: () => json(400, graphError(100, 33, 'GraphMethodException', 'Unsupported post request. Object with ID does not exist, cannot be loaded due to missing permissions, or does not support this operation.')) },
  window_closed_2018278: { label: 'Outside window, Messenger code (10 / 2018278)', group: 'window_closed', codes: ['B11'], answer: () => json(400, graphError(10, 2018278, 'OAuthException', 'Message sent outside of allowed window.')) },

  // Every other code of magnozy-be's list (and one of each fallback). Meta answers 400, or 500 for code 1 / 2.
  perm_200: { label: 'Permissions error (200)', group: 'wrong_permission', answer: () => json(400, graphError(200, null, 'OAuthException', '(#200) Permissions error')) },
  access_off_200: { label: 'Message access off (200 / 2534041)', group: 'access_off', answer: () => json(400, graphError(200, 2534041, 'OAuthException', '(#200) Access to messages is turned off for this Instagram account.')) },
  app_not_approved: { label: 'App not approved (200 / 2018028)', group: 'app_not_approved', answer: () => json(400, graphError(200, 2018028, 'OAuthException', '(#200) Cannot message users who are not admins, developers or testers of the app until the permission is reviewed and the app is live.')) },
  app_limit_341: { label: 'App limit (341)', group: 'app_limit', answer: () => json(400, graphError(341, null, 'OAuthException', '(#341) Application limit reached')) },
  rate_80006: { label: 'Rate limit (80006)', group: 'too_fast', answer: () => json(400, graphError(80006, null, 'OAuthException', '(#80006) There have been too many messaging requests to this account. Wait a while before trying again.')) },
  blocked_1893063: { label: 'Blocked from sending (10 / 1893063)', group: 'blocked', answer: () => json(400, graphError(10, 1893063, 'OAuthException', '(#10) This account is restricted from sending messages right now.')) },
  blocked_2534029: { label: 'Blocked from sending (100 / 2534029)', group: 'blocked', answer: () => json(400, graphError(100, 2534029, 'IGApiException', 'This action is restricted for this account right now.')) },
  blocked_613: { label: 'Blocked, rate code (613 / 2018338)', group: 'blocked', answer: () => json(400, graphError(613, 2018338, 'OAuthException', '(#613) Calls to this api have exceeded the rate limit. Sending is blocked for a while.')) },
  other_app: { label: 'Another app owns the chat (10 / 2018300)', group: 'other_app', codes: ['B11'], answer: () => json(400, graphError(10, 2018300, 'OAuthException', '(#10) Cannot send this message because another app is controlling this thread.')) },
  owned_elsewhere: { label: 'Chat handled elsewhere (100 / 2534037)', group: 'conversation_owned_elsewhere', codes: ['B11'], answer: () => json(400, graphError(100, 2534037, 'IGApiException', 'This conversation is handled by another app or by Meta Business Agent.')) },
  person_2018108: { label: 'Person not taking messages (10 / 2018108)', group: 'person', codes: ['B11'], answer: () => json(400, graphError(10, 2018108, 'OAuthException', '(#10) This person isn\'t receiving messages from you right now.')) },
  person_1545041: { label: 'Person not available, code 1545041 (as magnozy-be lists it)', group: 'person', codes: ['B11'], answer: () => json(400, graphError(1545041, null, 'OAuthException', 'This person isn\'t available right now.')) },
  comment_gone_2534025: { label: 'Comment gone (100 / 2534025)', group: 'comment_gone', answer: () => json(400, graphError(100, 2534025, 'IGApiException', 'The comment you are replying to was deleted or cannot be found.')) },
  unknown_1: { label: 'Unknown error (1, HTTP 500)', group: 'try_later', answer: () => json(500, graphError(1, null, 'OAuthException', 'An unknown error occurred')) },
  unknown_code: { label: 'Code magnozy-be does not know (999999)', group: 'try_later', answer: () => json(400, graphError(999999, null, 'OAuthException', '(#999999) An unexpected error happened.')) },
  bad_param: { label: 'Invalid parameter (100)', group: 'bad_text', answer: () => json(400, graphError(100, null, 'OAuthException', '(#100) Invalid parameter')) },
  reply_sent: { label: 'Private reply already sent (10 / 2534023, private replies only)', group: 'wrong_permission', codes: ['B11'], when: (info) => info.privateReply, answer: () => json(400, graphError(10, 2534023, 'OAuthException', 'A private reply has already been sent to this comment.')) },
  too_many_no_wait: { label: 'Too many requests (429, no Retry-After)', group: 'app_limit', answer: () => json(429, graphError(4, null, 'OAuthException', 'Application request limit reached')) },
  too_many_bare: { label: 'Too many requests (429, no Meta code, no Retry-After)', group: 'too_fast', answer: () => ({ status: 429, headers: { 'Content-Type': 'text/plain' }, payload: 'Too Many Requests' }) },
  ok_no_message_id: { label: 'DM sent, but the answer has no message_id (200)', codes: ['B11'], modifies: true, when: (info) => !info.senderAction },

  // Your own answer: switches.custom (JSON, see cleanCustom). Waits and network trouble.
  custom: { label: 'Custom answer (your own status, code, headers, body)', custom: true, noMix: true, answer: (sw) => customAnswer(sw) },
  wait: { label: 'Slow answer: waits delay_ms (5 s if not given), then the normal answer', delay: 5_000 },
  cut: { label: 'Cut the connection, no answer (a reset: the fake cannot refuse a connection)', group: 'no_answer', net: 'cut' },
  hang: { label: 'Hang: no answer until the caller gives up (cut after 120 s)', group: 'no_answer', net: 'hang', noMix: true },

  // TB-42: each hit picks one of these at random (a switch can carry its own list in switches.mix).
  mixed: { label: 'Mixed: 500 / 502 / slow / broken (picks one each time)', mix: ['down', 'bad_gateway', 'slow', 'bad_json'] },
};

/** Kinds a "mixed" switch may pick: every kind that answers, waits or cuts, except webhook, one-call, custom and hang. */
export const MIXABLE = () => Object.keys(ERRORS).filter((k) => {
  const d = ERRORS[k];
  return !d.mix && !d.noMix && (d.answer || d.delay || d.net) && !(d.codes || []).length;
});

/** The longest a "hang" switch holds a call before it cuts it, and the longest delay_ms. */
export const HANG_MAX_MS = 120_000;
export const DELAY_MAX_MS = 300_000;

/** delay_ms of a switch: a whole number of ms, 0 to DELAY_MAX_MS. Throws a plain Error otherwise. */
export function cleanDelay(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0 || n > DELAY_MAX_MS) throw new Error(`delay_ms must be from 0 to ${DELAY_MAX_MS}.`);
  return Math.round(n);
}

/** The fields a custom switch takes (POST /test/switches {error: 'custom', custom: {...}}). */
export const CUSTOM_FIELDS = {
  status: 'HTTP status, 200–599 (default 400)',
  code: 'Meta error code (left out: the error has no code, so magnozy-be reads only the status)',
  subcode: 'error_subcode (left out: none)',
  type: 'error type (default OAuthException)',
  message: 'error message (default "An unknown error occurred")',
  retry_after: 'Retry-After header in seconds (null or left out: no header)',
  headers: 'more headers, e.g. {"x-app-usage": "..."}; they win over the fake\'s own',
  body: 'raw text sent as-is instead of Meta\'s JSON ("" = empty body, "{}" = empty JSON)',
};
const NO_HEADERS = new Set(['content-length', 'transfer-encoding', 'connection']);

/** Checks a custom switch's fields and returns a clean copy. Throws a plain Error (the routes make it a 400). */
export function cleanCustom(c) {
  if (!c || typeof c !== 'object' || Array.isArray(c)) throw new Error('custom must be an object like {status: 400, code: 1, message: "…"}.');
  const bad = Object.keys(c).filter((k) => !Object.hasOwn(CUSTOM_FIELDS, k));
  if (bad.length) throw new Error(`Unknown custom field: ${bad.join(', ')}. Fields: ${Object.keys(CUSTOM_FIELDS).join(', ')}.`);
  const out = {};
  const whole = (v, name, min, max) => {
    const n = Number(v);
    if (typeof v === 'boolean' || v === '' || !Number.isInteger(n) || n < min || n > max) throw new Error(`custom.${name} must be a whole number from ${min} to ${max}.`);
    return n;
  };
  if (c.status != null) out.status = whole(c.status, 'status', 200, 599);
  if (c.code != null) out.code = whole(c.code, 'code', 0, Number.MAX_SAFE_INTEGER);
  if (c.subcode != null) out.subcode = whole(c.subcode, 'subcode', 0, Number.MAX_SAFE_INTEGER);
  for (const k of ['type', 'message']) {
    if (c[k] == null) continue;
    if (typeof c[k] !== 'string' || c[k].length > 2000) throw new Error(`custom.${k} must be text (up to 2000 characters).`);
    out[k] = c[k];
  }
  if (c.retry_after != null && c.retry_after !== '') {
    const v = typeof c.retry_after === 'number' ? String(Math.max(0, c.retry_after)) : String(c.retry_after);
    try {
      validateHeaderValue('Retry-After', v);
    } catch {
      throw new Error('custom.retry_after cannot be sent as a header.');
    }
    out.retry_after = v;
  }
  if (c.headers != null) {
    if (typeof c.headers !== 'object' || Array.isArray(c.headers)) throw new Error('custom.headers must be an object like {"x-app-usage": "…"}.');
    out.headers = {};
    for (const [k, v] of Object.entries(c.headers)) {
      if (NO_HEADERS.has(k.toLowerCase())) throw new Error(`custom.headers cannot set ${k} (Node sets it).`);
      try {
        validateHeaderName(k);
        validateHeaderValue(k, String(v));
      } catch {
        throw new Error(`custom.headers: ${k} is not a valid header.`);
      }
      out.headers[k] = String(v);
    }
  }
  if (c.body != null) {
    out.body = typeof c.body === 'string' ? c.body : JSON.stringify(c.body);
    if (out.body.length > 1_000_000) throw new Error('custom.body is too long (1 MB at most).');
  }
  return out;
}

/** The answer of a custom switch (its row's custom column). forceHeaders go on top of the usage headers. */
export function customAnswer(sw) {
  let c = {};
  try {
    c = JSON.parse((sw && sw.custom) || '{}') || {};
  } catch {
    // a bad row: answer the defaults
  }
  const headers = { 'Content-Type': 'application/json' };
  let payload;
  if (c.body != null) {
    payload = String(c.body);
    if (payload.trim()) {
      try {
        JSON.parse(payload);
      } catch {
        headers['Content-Type'] = 'text/plain';
      }
    }
  } else {
    // Meta's error shape, in Meta's key order. No code given: the error has no code.
    const error = { message: c.message ?? 'An unknown error occurred', type: c.type || 'OAuthException' };
    if (c.code != null) error.code = c.code;
    if (c.subcode != null) error.error_subcode = c.subcode;
    error.fbtrace_id = `AFake${randomBytes(6).toString('hex')}`;
    payload = JSON.stringify({ error });
  }
  if (c.retry_after != null) headers['Retry-After'] = String(c.retry_after);
  return { status: c.status || 400, headers, payload, forceHeaders: c.headers && Object.keys(c.headers).length ? c.headers : null };
}

/** Puts extra headers on top of h; a name in another case replaces the old one (no double Content-Type). */
export function mergeHeaders(h, extra) {
  for (const [k, v] of Object.entries(extra || {})) {
    for (const old of Object.keys(h)) if (old.toLowerCase() === k.toLowerCase()) delete h[old];
    h[k] = v;
  }
  return h;
}

/**
 * POST /test/switches {user | user_id}: the fake user a switch is for (id, @username or {id}), or null for
 * every call. Returns the user id as text; throws a plain Error (the routes turn it into a 400) when unknown.
 */
export function switchUserOf(db, body = {}) {
  let u = body.user_id ?? body.user ?? null;
  if (u && typeof u === 'object') u = u.id ?? null;
  if (u == null || u === '') return null;
  u = String(u).trim().replace(/^@/, '');
  const row = db.prepare('SELECT id FROM users WHERE id = ? OR username = ?').get(u, u);
  if (!row) throw new Error(`No fake user ${u}.`);
  return String(row.id);
}

/**
 * Adds the new switch columns to old .db files. Safe to call many times.
 * percent (percent mode), mix (mixed list), user_id (one fake user), custom (JSON of a custom answer),
 * delay_ms (wait first), until_stopped (1 = never runs out until DELETE /test/switches).
 */
export function ensureSwitchColumns(db) {
  for (const col of ['percent INTEGER', 'mix TEXT', 'user_id TEXT', 'custom TEXT', 'delay_ms INTEGER', 'until_stopped INTEGER']) {
    try {
      db.exec(`ALTER TABLE switches ADD COLUMN ${col}`);
    } catch {
      // the column is there already
    }
  }
}

/**
 * Usage headers like Meta's (x-app-usage and x-business-use-case-usage). Modes:
 *  off   - what the fake always sent: x-app-usage with 1 % and no business header
 *  fixed - always { percent }
 *  load  - rises with the Graph calls of the last window_min minutes (points: calls per minute → percent)
 *  steps - goes through steps (e.g. 50 → 80 → 95), one step every step_min minutes of the fake's clock
 * regain_min > 0 adds estimated_time_to_regain_access (minutes) to the business header.
 */
export const USAGE_DEFAULTS = {
  mode: 'off',
  percent: 50,
  window_min: 1,
  points: [
    { per_min: 10, percent: 50 },
    { per_min: 20, percent: 80 },
    { per_min: 30, percent: 95 },
  ],
  steps: [50, 80, 95],
  step_min: 5,
  regain_min: 0,
};

/** Percent for "load" mode: a line through (0,0) and the points, up to 100. */
export function loadPercent(perMin, points) {
  const pts = [{ per_min: 0, percent: 0 }, ...[...points].sort((a, b) => a.per_min - b.per_min)];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    if (perMin <= b.per_min) return Math.round(a.percent + ((perMin - a.per_min) / Math.max(1e-9, b.per_min - a.per_min)) * (b.percent - a.percent));
  }
  return Math.min(100, pts[pts.length - 1].percent);
}

/** A mixed switch: picks one kind from its own list (switches.mix, JSON) or the default list. */
function pickMixed(s, def) {
  let list = def.mix;
  try {
    const own = JSON.parse(s.mix || 'null');
    if (Array.isArray(own) && own.length) list = own;
  } catch {
    // bad list: use the default one
  }
  list = list.filter((k) => ERRORS[k] && !ERRORS[k].mix && !ERRORS[k].noMix);
  if (!list.length) list = def.mix;
  return { ...s, error: list[Math.floor(Math.random() * list.length)], mixed_from: s.error };
}

export function json(status, body, headers) {
  return { status, headers: { 'Content-Type': 'application/json', ...(headers || {}) }, payload: JSON.stringify(body) };
}

export function createContext(db, env, acct) {
  // ctx.db and ctx.acct change when you switch to another fake account (ctx.switchTo).
  const ctx = { db, env, acct, tripId: null, tripStartedAt: 0, lastWebhookRaw: null };

  // The fake's own clock. Clock control moves only the FAKE's time (never magnozy-be's).
  // Use ctx.now() (ms) / ctx.nowSec() for every timestamp the fake makes.
  ctx.clockOffset = 0;
  ctx.now = () => Date.now() + ctx.clockOffset;
  ctx.nowSec = () => Math.floor(ctx.now() / 1000);
  // How the fake delivers webhooks (filled in by lib/delivery.js). Echo modes: normal | early | late | missing.
  ctx.delivery = { echo: 'normal' };
  // Old .db files get the new switch columns (percent, mix).
  ensureSwitchColumns(db);

  // Usage headers (lib/routes/errors.js changes ctx.usage). graph.js merges ctx.usageHeaders(code) into every answer.
  ctx.usage = { ...USAGE_DEFAULTS, startedAt: ctx.now() };
  ctx.usageCalls = []; // times (ms) of recent Graph answers, for "load" mode
  ctx.usagePercent = () => {
    const u = ctx.usage;
    if (u.mode === 'fixed') return Math.max(0, Math.min(100, Number(u.percent) || 0));
    if (u.mode === 'load') {
      const windowMs = Math.max(0.1, Number(u.window_min) || 1) * 60_000;
      const since = Date.now() - windowMs;
      ctx.usageCalls = ctx.usageCalls.filter((t) => t >= since);
      return loadPercent(ctx.usageCalls.length / (windowMs / 60_000), u.points || USAGE_DEFAULTS.points);
    }
    if (u.mode === 'steps') {
      const steps = u.steps && u.steps.length ? u.steps : USAGE_DEFAULTS.steps;
      const i = Math.floor((ctx.now() - u.startedAt) / (Math.max(0.1, Number(u.step_min) || 5) * 60_000));
      const step = steps[Math.min(Math.max(i, 0), steps.length - 1)];
      return Math.max(0, Math.min(100, Number(step) || 0));
    }
    return 1;
  };
  ctx.usageHeaders = (code) => {
    if (code) ctx.usageCalls.push(Date.now());
    if (ctx.usageCalls.length > 5000) ctx.usageCalls.splice(0, ctx.usageCalls.length - 5000);
    const u = ctx.usage;
    const pct = ctx.usagePercent();
    const appUsage = JSON.stringify({ call_count: pct, total_cputime: pct, total_time: pct });
    if (u.mode === 'off' && !(u.regain_min > 0)) return { 'x-app-usage': appUsage };
    const igId = (ctx.account() || {}).user_id || ctx.acct?.user_id || '0';
    const buc = { [igId]: [{ type: 'instagram', call_count: pct, total_cputime: pct, total_time: pct, estimated_time_to_regain_access: Math.max(0, Number(u.regain_min) || 0) }] };
    return { 'x-app-usage': appUsage, 'x-business-use-case-usage': JSON.stringify(buc) };
  };

  ctx.account = () => ctx.db.prepare('SELECT * FROM account LIMIT 1').get();
  ctx.updateAccount = (fields) => {
    const keys = Object.keys(fields);
    ctx.db.prepare(`UPDATE account SET ${keys.map((k) => `${k} = ?`).join(', ')}`).run(...keys.map((k) => fields[k]));
  };
  ctx.user = (id) => (id ? ctx.db.prepare('SELECT * FROM users WHERE id = ?').get(String(id)) : undefined);
  ctx.userByName = (name) => ctx.db.prepare('SELECT * FROM users WHERE username = ?').get(String(name));
  ctx.post = (id) => (id ? ctx.db.prepare('SELECT * FROM posts WHERE id = ?').get(String(id)) : undefined);
  ctx.story = (id) => (id ? ctx.db.prepare('SELECT * FROM stories WHERE id = ?').get(String(id)) : undefined);
  ctx.comment = (id) => (id ? ctx.db.prepare('SELECT * FROM comments WHERE id = ?').get(String(id)) : undefined);
  ctx.message = (id) => (id ? ctx.db.prepare('SELECT * FROM messages WHERE id = ?').get(String(id)) : undefined);

  /** A trip groups one action and every call that follows it. */
  ctx.startTrip = (label, userId) => {
    const r = ctx.db.prepare('INSERT INTO trips (label, user_id, created_at) VALUES (?, ?, ?)').run(label, userId ?? null, Date.now());
    ctx.tripId = Number(r.lastInsertRowid);
    ctx.tripStartedAt = Date.now();
    return ctx.tripId;
  };
  /** A call that comes with no action (a picker, the daily check) gets its own trip after 60 s. */
  ctx.tripForIncoming = (label) => {
    if (!ctx.tripId || Date.now() - ctx.tripStartedAt > 60_000) ctx.startTrip(label);
    return ctx.tripId;
  };

  ctx.mask = (text) => {
    if (text == null) return text;
    let s = String(text);
    if (env.META_APP_SECRET) s = s.split(env.META_APP_SECRET).join('<META_APP_SECRET>');
    if (env.META_WEBHOOK_VERIFY_TOKEN) s = s.split(env.META_WEBHOOK_VERIFY_TOKEN).join('<VERIFY_TOKEN>');
    return s;
  };

  ctx.logCall = (c) => {
    const r = ctx.db
      .prepare(
        `INSERT INTO calls (trip_id, direction, code, method, path, summary, request, status, response, checks, ms, created_at, user_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        c.tripId ?? ctx.tripId ?? null,
        c.direction,
        c.code,
        c.method,
        c.path,
        c.summary ?? null,
        ctx.mask(c.request ?? null),
        c.status ?? null,
        ctx.mask(c.response ?? null),
        JSON.stringify(c.checks || []),
        c.ms ?? null,
        Date.now(),
        c.userId ?? null,
      );
    return Number(r.lastInsertRowid);
  };

  /**
   * Takes one use of the first switch that fits this call, or returns null.
   * "times" mode: the switch ends after times_left hits. "percent" mode (percent 1–100): it fails that
   * share of matching calls at random and never runs out (until you turn it off).
   * A "mixed" switch returns a copy whose .error is the kind it picked this time (mixed_from = 'mixed').
   * A switch with user_id only fits calls about that fake user (info.userId, built in lib/graph.js); other calls skip it.
   * until_stopped = 1: the switch fires on every matching call and never runs out (until DELETE /test/switches).
   */
  ctx.takeSwitch = (code, info = {}) => {
    const rows = ctx.db.prepare('SELECT * FROM switches WHERE times_left > 0 ORDER BY id').all();
    for (const s of rows) {
      const def = ERRORS[s.error];
      if (!def) continue;
      const isWebhook = code === 'webhook';
      const defCodes = def.codes || [];
      if (isWebhook !== defCodes.includes('webhook')) continue;
      if (!isWebhook && defCodes.length && !defCodes.includes(code)) continue;
      if (s.target !== 'any' && s.target !== code) continue;
      if (s.user_id != null && s.user_id !== '' && String(s.user_id) !== String(info.userId ?? '')) continue; // made for another user: not used up
      if (def.when && !def.when(info)) continue;
      const percent = Number(s.percent) || 0;
      if (percent > 0) {
        if (Math.random() * 100 >= percent) continue; // this call is lucky
      } else if (Number(s.until_stopped) > 0) {
        // stays on: times_left is not counted down
      } else if (s.times_left <= 1) ctx.db.prepare('DELETE FROM switches WHERE id = ?').run(s.id);
      else ctx.db.prepare('UPDATE switches SET times_left = times_left - 1 WHERE id = ?').run(s.id);
      return def.mix ? pickMixed(s, def) : s;
    }
    return null;
  };

  return ctx;
}
