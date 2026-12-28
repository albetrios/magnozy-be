// Route plug-in "errors": error switches with percent / mixed, usage headers, the fake's clock, aging things.
// Return undefined when the request is not for this plug-in.
// api = { req, res, url, m, p, body, raw, w, ctx, bulk, db, env, send, worlds }
// Return a plain object to answer 200 JSON, or { __handled: true } after you answered with api.send / api.res.
//
//   GET  /test/errors/catalog          every error kind: key, label, kind, codes, magnozy-be group, status / code / subcode,
//                                      mixable, fields it takes; plus the switch fields and the custom fields
//   GET  /test/switches                the switches that are on (with mode, percent, mixed list, custom, delay_ms)
//   POST /test/switches                every switch body is handled here (DELETE /test/switches stays in server.js):
//                                      {error, target?, times? (1-1,000,000), until_stopped?: true (never runs out),
//                                       percent? (1-100), mix? (mixed only), user? / user_id? (id or @username),
//                                       delay_ms? (wait first, 0-300000), custom? (error 'custom' only:
//                                       {status, code, subcode, type, message, retry_after, headers, body})}
//   GET  /test/usage | POST /test/usage {mode: off|fixed|load|steps, percent, window_min, points, steps, step_min, regain_min, restart}
//   GET  /test/clock | POST /test/clock {advance_ms | preset: '1h'|'60m'|'24h'|'7d'|'8d'|'30d'|'midnight' | offset_ms | reset: true}
//   POST /test/age  {story_id | post_id | comment_id | user_id, hours | days}
import { ActionError } from '../actions.js';
import { CUSTOM_FIELDS, DELAY_MAX_MS, ERRORS, HANG_MAX_MS, MIXABLE, USAGE_DEFAULTS, cleanCustom, cleanDelay, ensureSwitchColumns, switchUserOf } from '../fake.js';
import { advance, ageComment, agePost, ageStory, ageUserWindow, clockState, reset, setOffset } from '../clock.js';

export default async function routes(api) {
  const { m, p, body, ctx } = api;
  if (!p.startsWith('/test/')) return undefined;

  if (m === 'GET' && p === '/test/errors/catalog') return { errors: catalog(), mixable: MIXABLE(), fields: SWITCH_FIELDS, custom_fields: CUSTOM_FIELDS };
  if (m === 'GET' && p === '/test/switches') return { switches: listSwitches(ctx) };
  if (m === 'POST' && p === '/test/switches') return addSwitch(ctx, body);

  if (m === 'GET' && p === '/test/usage') return usageState(ctx);
  if (m === 'POST' && p === '/test/usage') return setUsage(ctx, body);

  if (m === 'GET' && p === '/test/clock') return clockState(ctx);
  if (m === 'POST' && p === '/test/clock') return wrap(() => moveClock(ctx, body));
  if (m === 'POST' && p === '/test/age') return wrap(() => age(ctx, body));
  return undefined;
}

/** Turns a plain Error from lib/clock.js into a 400 answer. */
function wrap(fn) {
  try {
    return fn();
  } catch (e) {
    if (e instanceof ActionError) throw e;
    throw new ActionError(e.message, 400);
  }
}

/** The fields of POST /test/switches. */
const SWITCH_FIELDS = {
  error: 'the kind (a key of this catalog)',
  target: 'call code (B11, B12 …) or any; kinds with codes set it themselves',
  times: 'how many matching calls it hits, 1–1,000,000 (default 1)',
  until_stopped: 'true: hits every matching call until DELETE /test/switches',
  percent: '1–100: fails that share of matching calls at random, never runs out',
  mix: 'mixed only: the kinds it picks from (see mixable)',
  user: 'a fake user (id or @username): only calls about that user (user_id works too)',
  delay_ms: `waits this long first, 0–${DELAY_MAX_MS} (replaces slow's 11 s and wait's 5 s)`,
  custom: 'custom only: see custom_fields',
};

/** What a kind does: error (answers instead), wait, network, custom, changes_answer, webhook or mixed. */
function kindOf(d) {
  if (d.mix) return 'mixed';
  if (d.custom) return 'custom';
  if (d.net) return 'network';
  if ((d.codes || []).includes('webhook')) return 'webhook';
  if (d.answer) return 'error';
  if (d.delay) return 'wait';
  return 'changes_answer';
}

function catalog() {
  const mixable = new Set(MIXABLE());
  return Object.entries(ERRORS).map(([key, d]) => {
    // One sample answer shows the status, code and Retry-After the kind sends.
    const sample = d.answer && !d.custom ? d.answer(null, {}) : null;
    let err = null;
    try {
      err = sample ? JSON.parse(sample.payload).error || null : null;
    } catch {
      // not JSON (502, broken answer)
    }
    const kind = kindOf(d);
    const fields = kind === 'webhook' ? ['times', 'until_stopped', 'percent'] : ['target', 'times', 'until_stopped', 'percent', 'user', 'delay_ms'];
    if (d.mix) fields.push('mix');
    if (d.custom) fields.push('custom');
    return {
      key,
      label: d.label,
      kind,
      codes: d.codes || [],
      group: d.group || null,
      status: sample ? sample.status : null,
      code: err && err.code != null ? err.code : null,
      subcode: err && err.error_subcode != null ? err.error_subcode : null,
      retry_after: sample && sample.headers ? sample.headers['Retry-After'] ?? null : null,
      wait_ms: d.delay || (d.net === 'hang' ? HANG_MAX_MS : null),
      mixable: mixable.has(key),
      mix: d.mix || null,
      fields,
    };
  });
}

const parseJson = (t) => {
  try {
    return t ? JSON.parse(t) : null;
  } catch {
    return null;
  }
};

function listSwitches(ctx) {
  ensureSwitchColumns(ctx.db);
  return ctx.db
    .prepare('SELECT * FROM switches ORDER BY id')
    .all()
    .map((s) => ({
      ...s,
      label: ERRORS[s.error]?.label || s.error,
      mode: Number(s.percent) > 0 ? 'percent' : Number(s.until_stopped) > 0 ? 'until_stopped' : 'times',
      mix: parseJson(s.mix),
      custom: parseJson(s.custom),
      until_stopped: Number(s.until_stopped) > 0,
    }));
}

/**
 * POST /test/switches: every body (server.js's own handler is not reached any more).
 * {error, target, times} as always (times now 1–1,000,000); {until_stopped: true} never runs out;
 * {percent: 1-100} fails that share of matching calls; {mix: [kinds]} for "mixed"; {user | user_id};
 * {delay_ms} waits first; {custom: {...}} for the "custom" kind.
 */
function addSwitch(ctx, body) {
  const def = ERRORS[body.error];
  if (!def) throw new ActionError('Unknown error switch.');
  const percent = Number(body.percent) || 0;
  if (body.mode === 'percent' && !(percent > 0)) throw new ActionError('Give a percent from 1 to 100.');
  if (percent < 0 || percent > 100) throw new ActionError('Give a percent from 1 to 100.');
  let mix = null;
  if (Array.isArray(body.mix) && body.mix.length > 0) {
    if (!def.mix) throw new ActionError('Only the "mixed" switch takes a mix list.');
    const ok = new Set(MIXABLE());
    const bad = body.mix.filter((k) => !ok.has(k));
    if (bad.length) throw new ActionError(`These kinds cannot be mixed: ${bad.join(', ')}.`);
    mix = JSON.stringify(body.mix);
  }
  let custom = null;
  if (body.custom != null) {
    if (!def.custom) throw new ActionError('Only the "custom" switch takes custom.');
    custom = JSON.stringify(wrap(() => cleanCustom(body.custom)));
  } else if (def.custom) {
    throw new ActionError(`The custom switch needs custom: {${Object.keys(CUSTOM_FIELDS).join(', ')}}.`);
  }
  const codes = def.codes || [];
  let delayMs = null;
  if (body.delay_ms != null && body.delay_ms !== '') {
    if (codes.includes('webhook')) throw new ActionError('delay_ms works on Graph calls only (not on webhook switches).');
    delayMs = wrap(() => cleanDelay(body.delay_ms));
  }
  const untilStopped = body.until_stopped === true || body.until_stopped === 'true' || body.until_stopped === 1;
  ensureSwitchColumns(ctx.db);
  const userId = wrap(() => switchUserOf(ctx.db, body));
  const target = codes.includes('webhook') ? 'webhook' : codes.length === 1 ? codes[0] : String(body.target || 'any');
  // percent and until_stopped switches are never counted down (takeSwitch in lib/fake.js).
  const times = percent > 0 ? 1 : untilStopped ? 1_000_000 : Math.max(1, Math.min(1_000_000, Math.floor(Number(body.times)) || 1));
  ctx.db
    .prepare('INSERT INTO switches (error, target, times_left, created_at, percent, mix, user_id, custom, delay_ms, until_stopped) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .run(body.error, target, times, Date.now(), percent > 0 ? Math.round(percent) : null, mix, userId, custom, delayMs, untilStopped ? 1 : null);
  return { switches: listSwitches(ctx) };
}

function usageState(ctx) {
  const u = ctx.usage;
  return { usage: { ...u, started_at: new Date(u.startedAt).toISOString() }, percent_now: ctx.usagePercent(), headers_now: ctx.usageHeaders(null), modes: ['off', 'fixed', 'load', 'steps'] };
}

/** POST /test/usage: changes only the fields given. "restart" (or a new mode) starts the steps from the first one. */
function setUsage(ctx, body) {
  const u = { ...ctx.usage };
  if (body.mode !== undefined) {
    if (!['off', 'fixed', 'load', 'steps'].includes(body.mode)) throw new ActionError('mode must be off, fixed, load or steps.');
    if (body.mode !== u.mode) u.startedAt = ctx.now();
    u.mode = body.mode;
  }
  const num = (v, name, min, max) => {
    const n = Number(v);
    if (!Number.isFinite(n) || n < min || n > max) throw new ActionError(`${name} must be from ${min} to ${max}.`);
    return n;
  };
  if (body.percent !== undefined) u.percent = num(body.percent, 'percent', 0, 100);
  if (body.window_min !== undefined) u.window_min = num(body.window_min, 'window_min', 0.1, 60);
  if (body.step_min !== undefined) u.step_min = num(body.step_min, 'step_min', 0.1, 1440);
  if (body.regain_min !== undefined) u.regain_min = num(body.regain_min, 'regain_min', 0, 1440);
  if (body.steps !== undefined) {
    if (!Array.isArray(body.steps) || !body.steps.length) throw new ActionError('steps must be a list like [50, 80, 95].');
    u.steps = body.steps.map((s) => num(s, 'each step', 0, 100));
  }
  if (body.points !== undefined) {
    if (!Array.isArray(body.points) || !body.points.length) throw new ActionError('points must be a list like [{per_min:10,percent:50}].');
    u.points = body.points.map((x) => ({ per_min: num(x.per_min, 'per_min', 0, 100000), percent: num(x.percent, 'percent', 0, 100) }));
  }
  if (body.reset) Object.assign(u, USAGE_DEFAULTS, { startedAt: ctx.now() });
  if (body.restart) {
    u.startedAt = ctx.now();
    ctx.usageCalls = [];
  }
  ctx.usage = u;
  return usageState(ctx);
}

function moveClock(ctx, body) {
  if (body.reset) reset(ctx);
  else if (body.offset_ms !== undefined) setOffset(ctx, body.offset_ms);
  else if (body.preset !== undefined) advance(ctx, String(body.preset));
  else if (body.advance_ms !== undefined) advance(ctx, Number(body.advance_ms));
  else throw new ActionError('Give advance_ms, preset (1h, 60m, 24h, 7d, 8d, 30d, midnight), offset_ms or reset.');
  return clockState(ctx);
}

/** POST /test/age: makes one story, post, comment or person-window old (in the fake's db only). */
function age(ctx, body) {
  const hours = body.hours !== undefined ? Number(body.hours) : body.days !== undefined ? Number(body.days) * 24 : NaN;
  if (!Number.isFinite(hours)) throw new ActionError('Give hours or days.');
  let out;
  if (body.story_id) out = ageStory(ctx, body.story_id, hours);
  else if (body.post_id) out = agePost(ctx, body.post_id, hours / 24);
  else if (body.comment_id) out = ageComment(ctx, body.comment_id, hours);
  else if (body.user_id) out = ageUserWindow(ctx, body.user_id, hours);
  else throw new ActionError('Give story_id, post_id, comment_id or user_id.');
  return { ok: true, aged: out, note: 'Only the fake\'s db changed. magnozy-be sees the old time when it reads this thing (or in the next webhook).' };
}
