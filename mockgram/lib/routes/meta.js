// Route plug-in "meta": how the fake delivers webhooks, like real Meta (lib/delivery.js).
// api = { req, res, url, m, p, body, raw, w, ctx, bulk, db, env, send, worlds }
// Return a plain object to answer 200 JSON, or { __handled: true } after you answered with api.send / api.res.
//
//   GET  /test/delivery            this world's delivery settings (+ echo timing, retries, presets)
//   POST /test/delivery            change them (merge), { reset: true } for the defaults
//                                  bad_time: 'none' | 'missing' | 'text' | 'zero' | 'negative' | 'future' (+ future_ms) | 'ms_as_seconds' | 'seconds_as_ms'
//   POST /test/batch               { actions: [{ type, ... }], mode: 'one_entry'|'many_entries'|'separate', order?: 'reverse', shuffle?, waitMs?,
//                                    bad_time?, future_ms? }  (bad_time here: for every action without its own delivery.bad_time)
//   POST /test/multi               { accounts: [{ account, actions: [...] }] }  or  { accounts: ['a','b'], actions: [...] }
//   POST /test/resend-new-time     the last webhook again, all times moved to now (TS-50)
//   POST /test/old-webhook         { type, ...action, hours | days | minutes | preset }  (TS-49: days 9)  type 'last' = last webhook, old
//   GET  /test/retries             Meta retry queue;  DELETE /test/retries stops the waiting ones
import { ActionError, runAction } from '../actions.js';
import {
  OLD_PRESETS,
  batchShrink,
  cancelRetries,
  deliveryFor,
  echoTiming,
  normalizeDelivery,
  oldTime,
  resendWithNewTime,
  retryQueueState,
  sendMultiAccount,
  setDelivery,
  withBatch,
  withTime,
} from '../delivery.js';
import { sendWebhook } from '../webhooks.js';

const MAX_ACTIONS = 1000;

function needActions(list) {
  if (!Array.isArray(list) || !list.length) throw new ActionError('Send actions: [{ type, user_id, ... }].');
  if (list.length > MAX_ACTIONS) throw new ActionError(`At most ${MAX_ACTIONS} actions in one batch.`);
}

/** user_id, or username, or the first user of this world. */
function withUser(ctx, a) {
  if (a.user_id) return a;
  if (a.username) {
    const u = ctx.userByName(String(a.username).replace(/^@/, ''));
    if (!u) throw new ActionError(`No user @${a.username} in @${ctx.account().username}'s world.`);
    return { ...a, user_id: u.id };
  }
  const first = ctx.db.prepare('SELECT id FROM users ORDER BY created_at, id LIMIT 1').get();
  return first ? { ...a, user_id: first.id } : a;
}

/** Starts every action right away (in order), so each one queues its webhook in the collector. */
function startAll(ctx, actions) {
  return actions.map((a) =>
    runAction(ctx, withUser(ctx, a)).catch((error) => {
      batchShrink(ctx);
      return { error: error.message };
    }),
  );
}

function state(ctx) {
  return { delivery: deliveryFor(ctx), echo_timing: echoTiming(ctx), retries: retryQueueState(ctx), old_presets: Object.keys(OLD_PRESETS) };
}

async function batch(ctx, body) {
  needActions(body.actions);
  const mode = body.mode || 'one_entry';
  const opts = { size: body.actions.length, waitMs: body.waitMs ?? 3000, mode, order: body.order };
  // bad_time for the whole batch: every action without its own delivery.bad_time gets it.
  let actions = body.actions;
  if (body.bad_time != null && body.bad_time !== '') {
    const bt = { bad_time: body.bad_time, ...(body.future_ms != null ? { future_ms: body.future_ms } : {}) };
    normalizeDelivery(bt); // a wrong mode stops here (400), before any action runs
    actions = actions.map((a) => (a && a.delivery && a.delivery.bad_time != null ? a : { ...a, delivery: { ...((a && a.delivery) || {}), ...bt } }));
  }
  const shuffle = body.shuffle != null ? !!body.shuffle : undefined;
  const before = ctx.delivery;
  if (shuffle !== undefined) ctx.delivery = { ...(ctx.delivery || {}), shuffle };
  try {
    const results = await withBatch(ctx, opts, () => Promise.all(startAll(ctx, actions)));
    return { mode, results };
  } finally {
    if (shuffle !== undefined) ctx.delivery = { ...(ctx.delivery || {}), shuffle: !!(before && before.shuffle) };
  }
}

/** TB-30: every account runs its actions, the webhooks are caught, then all go out in ONE POST. */
async function multi(api) {
  const { body, worlds } = api;
  if (!Array.isArray(body.accounts) || !body.accounts.length) throw new ActionError('Send accounts: [{ account, actions }] or accounts: [names] + actions.');
  const plan = body.accounts.map((x) => (typeof x === 'string' ? { account: x, actions: body.actions } : x));
  for (const p of plan) needActions(p.actions);
  const ws = plan.map((p) => worlds.worldByName(p.account));
  const caught = ws.map(() => {
    let done;
    const promise = new Promise((r) => (done = r));
    return { promise, done, items: [] };
  });
  // Each world's collector hands its items to us instead of sending them.
  const hookFor = (i) => (ctx, items) => {
    caught[i].items.push(...items);
    caught[i].done(items);
  };
  const waitMs = body.waitMs ?? 3000;
  const runs = ws.map((w, i) =>
    withBatch(w.ctx, { size: plan[i].actions.length, waitMs, mode: body.mode || 'one_entry' }, () => Promise.all(startAll(w.ctx, plan[i].actions)), hookFor(i)),
  );
  // A world whose actions all fail never calls its hook: stop waiting after waitMs + 1 s.
  await Promise.all(caught.map((c) => Promise.race([c.promise, new Promise((r) => setTimeout(r, waitMs + 1000))])));
  const r = await sendMultiAccount(
    ws,
    caught.map((c) => c.items),
    { mode: body.mode || 'one_entry' },
  );
  for (const c of caught) for (const it of c.items) it.resolve({ ...r, expect: it.expect });
  const results = await Promise.all(runs);
  return { post: r, results: Object.fromEntries(plan.map((p, i) => [p.account, results[i]])) };
}

async function oldWebhook(ctx, body) {
  const { hours, days, minutes, preset, ...action } = body;
  const at_ms = oldTime(ctx, { hours, days, minutes, preset });
  if (action.type === 'last') {
    if (!ctx.lastWebhookRaw) throw new ActionError('No webhook was sent yet.');
    const tripId = ctx.startTrip('the last webhook again, made old');
    const r = await sendWebhook(ctx, { payload: withTime(JSON.parse(ctx.lastWebhookRaw), at_ms), summary: `the last webhook again, time ${new Date(at_ms).toISOString()}` });
    return { trip_id: tripId, at_ms, ...pick(r) };
  }
  if (!action.type) throw new ActionError('Send type (an action type, or "last").');
  // The action gets at_ms (EVENTS uses it); the delivery override makes sure the webhook carries it too.
  // at_ms_once covers actions that do not pass at_ms on to sendWebhook; the next webhook uses it, then it is gone.
  ctx.delivery = { ...(ctx.delivery || {}), at_ms_once: at_ms };
  try {
    const r = await runAction(ctx, withUser(ctx, { ...action, at_ms, delivery: { ...(action.delivery || {}), at_ms } }));
    return { at_ms, ...r };
  } finally {
    if (ctx.delivery && ctx.delivery.at_ms_once != null) {
      const { at_ms_once, ...rest } = ctx.delivery;
      ctx.delivery = rest;
    }
  }
}

const pick = (r) => ({ sent: r.sent, status: r.status ?? null, call_id: r.callId, why: r.why });

export default async function routes(api) {
  const { m, p, body, ctx } = api;
  try {
    if (p === '/test/delivery' && m === 'GET') return state(ctx);
    if (p === '/test/delivery' && m === 'POST') {
      setDelivery(ctx, body || {});
      return state(ctx);
    }
    if (p === '/test/batch' && m === 'POST') return await batch(ctx, body || {});
    if (p === '/test/multi' && m === 'POST') return await multi(api);
    if (p === '/test/resend-new-time' && m === 'POST') {
      const tripId = ctx.startTrip('the last webhook again with new times');
      return { trip_id: tripId, ...pick(await resendWithNewTime(ctx, { delivery: body && body.delivery })) };
    }
    if (p === '/test/old-webhook' && m === 'POST') return await oldWebhook(ctx, body || {});
    if (p === '/test/retries' && m === 'GET') return retryQueueState(ctx);
    if (p === '/test/retries' && m === 'DELETE') return { cancelled: cancelRetries(ctx), ...retryQueueState(ctx) };
  } catch (error) {
    if (error instanceof ActionError) throw error;
    throw new ActionError(error.message, 400);
  }
  return undefined;
}
