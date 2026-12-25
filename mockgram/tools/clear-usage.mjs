#!/usr/bin/env node
// Clears a high Meta usage reading that meepzo-be stored for one fake account (app.channel_connection_usages),
// the way Meta would: one Graph answer with a low x-business-use-case-usage header.
//
//   node tools/clear-usage.mjs <account username>        e.g. node tools/clear-usage.mjs fake.test.shop
//
// Steps: (1) refuse when a case batch runs (GET /test/cases/state); (2) print the stored rows (read-only SQL on
// magnozy_ti); refuse while a wait_until is in the future (prints how long to wait); (3) POST /test/usage
// {mode:'fixed', percent:1, regain_min:0} on that account's world; (4) a new fake user DMs "price" (the base
// automation 'TI DM price' answers, so meepzo-be makes a Graph call and reads the headers); (5) read-only poll,
// at most 3 min, until the connection's highest stored percent is below 80; (6) always POST /test/usage
// {mode:'off', regain_min:0}; (7) print the rows after. Never writes the database. Exit 0 = cleared, 1 = not.
import { readOnlySql } from '../lib/case-report.js';
import { loadEnv } from '../lib/env.js';

const env = loadEnv();
const FAKE = env.FAKE_URL || 'http://localhost:4010';
const name = String(process.argv[2] || '').replace(/^@/, '');
if (!name) {
  console.log('Give the fake account username, e.g.: node tools/clear-usage.mjs fake.test.shop');
  process.exit(2);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const q = `account=${encodeURIComponent(name)}`;
async function fake(method, path, body) {
  const sep = path.includes('?') ? '&' : '?';
  const r = await fetch(`${FAKE}${path}${sep}${q}`, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`fake ${method} ${path}: ${r.status} ${j.error || ''}`);
  return j;
}

const state = await (await fetch(`${FAKE}/test/cases/state`)).json();
if (state.running) {
  console.log(`Refused: a case batch is running (${(state.current || []).join(', ') || state.batchId}). Run this when no batch runs.`);
  process.exit(1);
}
const accounts = (await (await fetch(`${FAKE}/test/accounts`)).json()).accounts || [];
const acct = accounts.find((a) => a.username === name);
if (!acct) {
  console.log(`Refused: no fake account @${name} (known: ${accounts.map((a) => a.username).join(', ')}).`);
  process.exit(1);
}

const SQL = `SELECT u.id, u.channel_connection_id, u.asset_id, u.usage_type, u.usage_percent, u.wait_until, u.read_at, u.updated_at
FROM app.channel_connection_usages u
JOIN app.channel_accounts ca ON ca.channel_connection_id = u.channel_connection_id
WHERE ca.provider_account_id = $1 ORDER BY u.id`;
async function rows() {
  const r = await readOnlySql(SQL, [String(acct.user_id)], { env });
  if (r.error) throw new Error(`read-only SQL: ${r.error}`);
  return r.rows || [];
}
const top = (rs) => rs.reduce((m, r) => Math.max(m, Number(r.usage_percent) || 0), 0);
const show = (label, rs) => {
  console.log(`${label} (@${name}, Instagram id ${acct.user_id}): ${rs.length} row(s)`);
  for (const r of rs) console.log(`  id ${r.id} · connection ${r.channel_connection_id} · asset ${r.asset_id} · ${r.usage_type} · ${r.usage_percent} % · wait_until ${r.wait_until ?? 'none'} · read_at ${r.read_at}`);
};

const before = await rows();
show('Before', before);
const waitMs = before.reduce((m, r) => Math.max(m, r.wait_until ? Date.parse(r.wait_until) - Date.now() : 0), 0);
if (waitMs > 0) {
  console.log(`Refused: meepzo-be's usage wait is still on for ${Math.ceil(waitMs / 1000)} s (until ${new Date(Date.now() + waitMs).toISOString()}). A send now would be held. Run again after that.`);
  process.exit(1);
}
if (!before.length || top(before) < 80) console.log(`Note: the highest stored percent is ${top(before)} % (below 80); clearing anyway.`);

let ok = false;
try {
  await fake('POST', '/test/usage', { mode: 'fixed', percent: 1, regain_min: 0 });
  console.log(`Fake usage of @${name}: fixed 1 %, no regain time.`);
  const last = (await fake('GET', '/test/calls?limit=1')).calls?.[0]?.id || 0;
  const user = (await fake('POST', '/test/users', { username: `clearusage_${Date.now().toString(36)}` })).user;
  console.log(`New fake user @${user.username} DMs "price" (the 'TI DM price' automation answers through the fake).`);
  const act = await fake('POST', '/test/act', { type: 'dm', user_id: user.id, text: 'price' });
  console.log(`  webhook answered ${act.status ?? '?'}`);
  const end = Date.now() + 3 * 60_000;
  let seen = null;
  for (;;) {
    const calls = (await fake('GET', `/test/calls?since=${last}&limit=200`)).calls || [];
    seen = calls.find((c) => c.direction === 'from_app' && c.status === 200) || seen;
    const now = await rows();
    if (seen && top(now) < 80) {
      ok = true;
      break;
    }
    if (Date.now() >= end) break;
    await sleep(2000);
  }
  console.log(seen ? `Graph call answered with usage 1 %: ${seen.code} ${seen.method} ${seen.path} → ${seen.status}` : 'No Graph call from meepzo-be within 3 min.');
} finally {
  await fake('POST', '/test/usage', { mode: 'off', regain_min: 0 }).catch((e) => console.log(`Could not set the fake usage back to off: ${e.message}`));
  console.log(`Fake usage of @${name}: off again.`);
}
show('After', await rows());
console.log(ok ? 'Cleared: the highest stored percent is below 80.' : 'NOT cleared within 3 min.');
process.exit(ok ? 0 : 1);
