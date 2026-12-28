// Sets the owner's sending limits of EVERY fake account that magnozy-be's TEST copy has connected to the
// highest values magnozy-be allows, so big bulk runs are not held back by the new-account default (150
// opening DMs an hour for an account connected less than 7 days ago):
//   opening_hour_limit 700 · fast_hour_limit 20000 · person_hour_limit 100 · broadcast_hour_limit 2000
//   (+ opening_day_limit 24 × 700 when magnozy-be's day limit is on; today it is off)
// Then prints effective_limits (what sending uses now) for each account.
//
//   node mockgram/tools/ensure-limits.mjs            set them
//   node mockgram/tools/ensure-limits.mjs --show     only print them (no change)
//
// Uses only magnozy-be's NORMAL owner route on the test copy (PATCH /api/v1/app/social/instagram/accounts/
// {cha}/settings, read back with GET /api/v1/app/social/channel-accounts/{cha}). Refuses the real magnozy-be
// (port 3000). No SQL, no file in magnozy-be/ is touched, nothing is started or stopped. Safe to run again.
// Note: TB-46 (big size) sets its own account's opening_hour_limit to none for its run and puts it back after.
import { loadEnv } from '../lib/env.js';
import { brief, call, dataOf, listChannelAccounts, loginDemo } from '../lib/magnozy.js';

const APP_PATH = '/api/v1/app';
export const MAX_LIMITS = { opening_hour_limit: 700, fast_hour_limit: 20000, person_hour_limit: 100, broadcast_hour_limit: 2000 };
const DAY_FACTOR_MAX = 24; // opening_day_limit: from the hour limit to 24 times it

const env = loadEnv();
const say = (s) => console.log(s);
const show = process.argv.includes('--show');

async function fake(path) {
  const r = await fetch(`${env.FAKE_URL}${path}`, { signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`fake ${path}: HTTP ${r.status} ${j.error || ''}`.trim());
  return j;
}

const line = (s) => (s ? JSON.stringify(s.effective_limits || null) : 'no settings');

async function main() {
  if (/:3000\b/.test(env.MAGNOZY_API_URL)) throw new Error(`MAGNOZY_API_URL is ${env.MAGNOZY_API_URL}: that is the REAL magnozy-be. This tool only works on the test copy (port 3100).`);
  say(`magnozy-be test copy: ${env.MAGNOZY_API_URL} · fake: ${env.FAKE_URL}${show ? ' · --show: no change' : ''}\n`);
  const { accounts = [] } = await fake('/test/accounts');
  const fakeIds = new Set(accounts.map((a) => String(a.user_id)));
  const { token } = await loginDemo(env, { log: () => {}, allowSeed: false }); // never runs magnozy-be's seed script
  const chas = (await listChannelAccounts(env, token)).filter((c) => c.connection_status === 'connected' && fakeIds.has(String(c.instagram_user_id)));
  if (!chas.length) throw new Error('No fake account is connected in the test copy.');
  let failed = 0;
  for (const c of chas) {
    const before = c.raw?.instagram?.settings || null;
    if (show) {
      say(`@${c.username} (${c.id}) · owner ${JSON.stringify({ opening: before?.opening_hour_limit ?? null, fast: before?.fast_hour_limit ?? null, person: before?.person_hour_limit ?? null, broadcast: before?.broadcast_hour_limit ?? null })} · in use ${line(before)}`);
      continue;
    }
    const body = { ...MAX_LIMITS };
    if (before?.is_day_limit_enabled) body.opening_day_limit = MAX_LIMITS.opening_hour_limit * DAY_FACTOR_MAX;
    const r = await call(env, 'PATCH', `${APP_PATH}/social/instagram/accounts/${c.id}/settings`, { token, body });
    if (r.status !== 200) {
      failed++;
      say(`@${c.username} (${c.id}): magnozy-be refused: ${brief(r)}`);
      continue;
    }
    const after = dataOf(r);
    say(`@${c.username} (${c.id}): in use ${line(after)} (before ${line(before)})`);
  }
  if (failed) {
    process.exitCode = 1;
    say(`\n${failed} account(s) not changed.`);
  }
}

main().catch((e) => {
  console.error(`ensure-limits: ${e.message}`);
  process.exit(1);
});
