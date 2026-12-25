// Makes sure EVERY fake account that meepzo-be's TEST copy has connected has its 3 test automations
// ("TI comment guide", "TI DM price", "TI story sale"), live, and the guide's email and phone steps ON when
// the team's plan allows them. Why: setup.js made @second.shop's guide while the team was still on Free, so
// its email and phone steps were turned off (lib/meepzo.js goLiveWithinPlan) and never turned back on.
//
//   node mockgram/tools/ensure-automations.mjs
//
// Run it BETWEEN test rounds (it stops when a case batch or a bulk run is going: a live edit cancels the
// automation's waiting messages). Safe to run again: it only changes what is missing or off.
// Uses only: the fake's GET /test/accounts and GET /test/state?account=…, and meepzo-be's NORMAL API on the
// test copy (lib/meepzo.js loginDemo, listChannelAccounts, readEntitlements, ensureAutomations). No SQL,
// no file in meepzo-be/ is touched, nothing is started or stopped.
import { loadEnv } from '../lib/env.js';
import { call, dataOf, ensureAutomations, listChannelAccounts, loginDemo, readEntitlements } from '../lib/meepzo.js';

const APP_PATH = '/api/v1/app';

const env = loadEnv();
const say = (s) => console.log(s);

/** One fake route (JSON), or throws with a short reason. */
async function fake(path) {
  const r = await fetch(`${env.FAKE_URL}${path}`, { signal: AbortSignal.timeout(20_000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`fake ${path}: HTTP ${r.status} ${j.error || ''}`.trim());
  return j;
}

/** A feature switch of the entitlements answer (features.feature_switches.<key>, older answers features.<key>). */
const featureOn = (ent, key) => !!(ent?.features?.feature_switches?.[key] ?? ent?.features?.[key]);

/** Pads a table cell. */
const pad = (v, n) => {
  const s = String(v ?? '');
  return s.length > n ? `${s.slice(0, n - 1)}…` : s.padEnd(n);
};

async function main() {
  if (/:3000\b/.test(env.MEEPZO_API_URL)) throw new Error(`MEEPZO_API_URL is ${env.MEEPZO_API_URL}: that is the REAL meepzo-be. This tool only works on the test copy (port 3100).`);
  say(`meepzo-be test copy: ${env.MEEPZO_API_URL} · fake: ${env.FAKE_URL}\n`);

  // Not while tests run: a live edit of an automation cancels its waiting messages.
  const cases = await fake('/test/cases/state').catch(() => null);
  if (cases && cases.running) throw new Error('A case batch is running on the Tests page. Run this tool between rounds.');

  const { accounts = [] } = await fake('/test/accounts');
  const { token, organization } = await loginDemo(env, { log: () => {}, allowSeed: false }); // never runs meepzo-be's seed script
  say(`Logged in to the test copy, team "${organization?.name || env.DEMO_ORG_SLUG || '?'}".`);
  const ent = await readEntitlements(env, token);
  const planEmail = featureOn(ent, 'email_ask');
  const planPhone = featureOn(ent, 'phone_ask');
  say(`Plan: ${ent?.plan?.name || ent?.plan?.code || '?'} · email ask ${planEmail ? 'allowed' : 'NOT allowed'} · phone ask ${planPhone ? 'allowed' : 'NOT allowed'}\n`);

  // meepzo-be's channel accounts (the same pick as lib/meepzo.js readAccount: the connected one first).
  const chas = await listChannelAccounts(env, token);
  const rows = [];
  let failed = 0;
  for (const a of accounts) {
    const mine = chas.filter((c) => c.instagram_user_id === a.user_id);
    const cha = mine.find((c) => c.connection_status === 'connected') || null;
    if (!cha) {
      rows.push({ account: a.username, cha: mine[0] ? `${mine[0].id} (${mine[0].connection_status})` : 'not in meepzo-be', name: '-', status: 'skipped', live: '-', email: '-', phone: '-', note: 'not connected in the test copy' });
      continue;
    }
    const state = await fake(`/test/state?account=${encodeURIComponent(a.username)}`);
    if (state.bulk_running) {
      rows.push({ account: a.username, cha: cha.id, name: '-', status: 'skipped', live: '-', email: '-', phone: '-', note: 'a bulk run is going on this account: run again later' });
      continue;
    }
    // The GUIDE post: the oldest post with the keyword "guide" (the same rule as the case runner's t.guidePost()).
    const guide = (state.posts || []).filter((p) => p.keyword === 'guide').sort((x, y) => x.created_at - y.created_at || String(x.id).localeCompare(String(y.id)))[0];
    if (!guide) {
      rows.push({ account: a.username, cha: cha.id, name: '-', status: 'failed', live: '-', email: '-', phone: '-', note: 'the fake account has no GUIDE post' });
      failed++;
      continue;
    }
    let autos;
    try {
      autos = await ensureAutomations(env, token, { guideMediaId: guide.id, channelAccountId: cha.id });
    } catch (error) {
      rows.push({ account: a.username, cha: cha.id, name: '-', status: 'failed', live: '-', email: '-', phone: '-', note: error.message });
      failed++;
      continue;
    }
    for (const x of autos) {
      let steps = x.steps;
      let live = x.live;
      // Read it back (normal API) so the table shows what meepzo-be has now.
      if (x.id) {
        const one = await call(env, 'GET', `${APP_PATH}/automations/${x.id}`, { token });
        if (one.status === 200 && dataOf(one)) {
          steps = dataOf(one).steps || steps;
          live = dataOf(one).status || live;
        }
      }
      const isGuide = x.name === 'TI comment guide';
      const email = isGuide ? (steps?.email?.on ? 'on' : 'OFF') : '-';
      const phone = isGuide ? (steps?.phone?.on ? 'on' : 'OFF') : '-';
      let note = x.note || x.detail || '';
      if (isGuide && ((planEmail && email !== 'on') || (planPhone && phone !== 'on'))) note = `${note ? `${note} · ` : ''}the plan allows email/phone but a step is still off`.trim();
      if (x.status === 'failed' || (isGuide && ((planEmail && email !== 'on') || (planPhone && phone !== 'on'))) || live !== 'live') failed++;
      rows.push({ account: a.username, cha: cha.id, name: x.name, status: x.status, live: live || '?', email, phone, note: isGuide ? `${note}${note ? ' · ' : ''}guide post ${guide.id}` : note });
    }
  }

  const W = { account: 16, cha: 28, name: 18, status: 9, live: 8, email: 6, phone: 6 };
  say(`${pad('account', W.account)} ${pad('channel account', W.cha)} ${pad('automation', W.name)} ${pad('result', W.status)} ${pad('status', W.live)} ${pad('email', W.email)} ${pad('phone', W.phone)} note`);
  say('-'.repeat(120));
  for (const r of rows) say(`${pad(r.account, W.account)} ${pad(r.cha, W.cha)} ${pad(r.name, W.name)} ${pad(r.status, W.status)} ${pad(r.live, W.live)} ${pad(r.email, W.email)} ${pad(r.phone, W.phone)} ${r.note || ''}`);
  say(failed ? `\n${failed} problem(s): see the rows above.` : '\nAll connected accounts have their 3 test automations live (email and phone on where the plan allows).');
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(`Stopped: ${error.message}`);
  if (error.res) console.error(String(error.res.text || '').slice(0, 800));
  process.exit(1);
});
