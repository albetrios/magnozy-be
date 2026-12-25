// Sets up TB-45's own team on meepzo-be's TEST copy, once:
//   1. signs in as ti-creator-cap@example.com and makes the team "TI creator cap team" when it is not there
//      (meepzo-be's normal sign-up routes: lib/meepzo.js loginSecondTeam; a new team starts on Free),
//   2. makes the fake account @ti.creator.cap.shop (accounts.json, its own database file) when it is not there
//      and connects it to that team (meepzo-be's normal connect routes: lib/meepzo.js connectAccount),
//   3. sets that account's owner sending limits to the top (PATCH .../settings, like tools/ensure-limits.mjs:
//      opening 700 · fast 20000 · person 100 · broadcast 2000 an hour),
//   4. PRINTS the one SQL line that gives the team a local Creator subscription (the same shape as the demo
//      team's Studio row). It does NOT run it: you run it in DBeaver on magnozy_ti. Run this tool again after:
//      it then shows "Creator, limit 10 000" and nothing to do.
//
//   node tools/setup-cap-teams.mjs            (from mockgram/, with the fake and the test copy running)
//
// Never the real meepzo-be (refuses port 3000). No database write (only read-only SELECTs, lib/case-report.js
// readOnlySql). Nothing is started or stopped; no file in meepzo-be/ is touched. Safe to run again.
import { randomInt } from 'node:crypto';
import { addAccount, loadRegistry } from '../lib/accounts.js';
import { readOnlySql } from '../lib/case-report.js';
import { loadEnv } from '../lib/env.js';
import { brief, call, connectAccount, dataOf, listChannelAccounts, loginSecondTeam, readEntitlements } from '../lib/meepzo.js';

// The same names as CREATOR_CAP in lib/cases/bulk-h.js (TB-45).
const CAP = { email: 'ti-creator-cap@example.com', team: 'TI creator cap team', account: 'ti.creator.cap.shop', name: 'TI Creator Cap Shop', plan: 'Creator' };
// The same top values as tools/ensure-limits.mjs MAX_LIMITS (meepzo-be's highest owner limits).
const MAX_LIMITS = { opening_hour_limit: 700, fast_hour_limit: 20000, person_hour_limit: 100, broadcast_hour_limit: 2000 };
const APP = '/api/v1/app';

const env = loadEnv();
const say = (s = '') => console.log(s);

async function sql(label, text, params = []) {
  const r = await readOnlySql(text, params, { env });
  if (r.error) throw new Error(`${label}: could not read magnozy_ti (${r.error})`);
  return r.rows || [];
}

/** 'sub_' + 21 lowercase letters or digits, like meepzo-be's public ids. */
function subId() {
  const abc = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let s = 'sub_';
  for (let i = 0; i < 21; i++) s += abc[randomInt(abc.length)];
  return s;
}

async function main() {
  if (/:3000\b/.test(String(env.MEEPZO_API_URL))) throw new Error(`MEEPZO_API_URL is ${env.MEEPZO_API_URL}: that is the REAL meepzo-be. This tool only works on the test copy (port 3100).`);
  if (String(env.TEST_DB_NAME || 'magnozy_ti') === 'magnozy') throw new Error('TEST_DB_NAME is magnozy (the real database). This tool only works on magnozy_ti.');
  say(`meepzo-be test copy: ${env.MEEPZO_API_URL} · fake: ${env.FAKE_URL} · database: ${env.TEST_DB_NAME || 'magnozy_ti'}\n`);

  // 1. The team.
  const s = await loginSecondTeam(env, { email: CAP.email, team: CAP.team });
  if (s.needsYes) throw new Error(`meepzo-be refused: ${s.why}`);
  say(`1. Team "${CAP.team}" (${CAP.email}): ${s.teamMade ? 'made now (Free)' : 'already there'}`);

  // 2. The fake account, connected to the team.
  const reg = loadRegistry();
  let acct = reg.accounts.find((a) => a.username === CAP.account);
  if (!acct) {
    acct = addAccount(reg, CAP.account, CAP.name);
    say(`2. Made the fake account @${acct.username} (${acct.user_id})`);
  } else say(`2. Fake account @${acct.username} (${acct.user_id}) is there`);
  const listed = await fetch(`${env.FAKE_URL}/test/accounts`, { signal: AbortSignal.timeout(20_000) }).then((r) => r.json());
  if (!(listed.accounts || []).some((a) => a.username === CAP.account)) throw new Error(`The fake (${env.FAKE_URL}) does not list @${CAP.account}. Is it running?`);
  let cha = (await listChannelAccounts(env, s.token)).find((a) => a.instagram_user_id === acct.user_id && a.connection_status === 'connected');
  if (cha) say(`   connected to the team already (${cha.id})`);
  else {
    const con = await connectAccount(env, s.token, { igUserId: acct.user_id, account: acct.username });
    if (!con.ok) throw new Error(`Connect stopped at "${con.step}": ${brief(con.res).slice(0, 300)}`);
    say(`   connected: ${con.steps.join(' → ')} (${con.channelAccountId})`);
    cha = { id: con.channelAccountId };
  }

  // 3. The owner limits at the top.
  const r = await call(env, 'PATCH', `${APP}/social/instagram/accounts/${cha.id}/settings`, { token: s.token, body: MAX_LIMITS });
  if (r.status !== 200) throw new Error(`meepzo-be refused the limits: ${brief(r)}`);
  say(`3. Sending limits in use: ${JSON.stringify(dataOf(r)?.effective_limits || null)}`);

  // 4. The plan.
  const ent = await readEntitlements(env, s.token);
  const dm = ent?.limits?.direct_messages || {};
  say(`4. Plan now: ${ent?.plan?.name || '?'} · DMs this month ${dm.used ?? '?'} of ${dm.limit ?? '?'}`);
  const org = s.organization || {};
  const orgPublicId = [org.public_id, org.id].find((x) => /^org_/.test(String(x || '')));
  if (!orgPublicId) throw new Error(`No org_ id in meepzo-be's answer: ${JSON.stringify(org).slice(0, 200)}`);
  const [o] = await sql('the team', 'SELECT id, owner_user_id FROM tenancy.organizations WHERE public_id = $1', [orgPublicId]);
  if (!o) throw new Error(`Team ${orgPublicId} not found in magnozy_ti.`);
  const [plan] = await sql('the plan', 'SELECT id, name FROM billing.plans WHERE name = $1 AND is_active ORDER BY id LIMIT 1', [CAP.plan]);
  if (!plan) throw new Error(`No active "${CAP.plan}" plan in billing.plans.`);
  const subs = await sql('subscriptions', `SELECT s.public_id, p.name AS plan, s.status FROM billing.subscriptions s JOIN billing.plans p ON p.id = s.plan_id WHERE s.organization_id = $1 ORDER BY s.id`, [o.id]);
  const overrides = await sql('overrides', 'SELECT key, value FROM billing.organization_entitlement_overrides WHERE organization_id = $1 AND deleted_at IS NULL AND (expires_at IS NULL OR expires_at > now())', [o.id]);
  if (overrides.length) say(`   Warning: the team has entitlement overrides (${overrides.map((x) => x.key).join(', ')}): TB-45 wants none.`);
  const live = subs.filter((x) => ['ACTIVE', 'TRIALING'].includes(String(x.status).toUpperCase()));
  if (live.some((x) => x.plan === CAP.plan) && ent?.plan?.name === CAP.plan) {
    say(`\nDone: "${CAP.team}" is on ${CAP.plan} (${live.map((x) => x.public_id).join(', ')}). Nothing to run. TB-45 can run.`);
    return;
  }
  if (live.length) {
    say(`\nThe team already has a live subscription: ${live.map((x) => `${x.public_id} ${x.plan} ${x.status}`).join(', ')}. Not printing a second one; change it by hand if you want Creator.`);
    process.exitCode = 1;
    return;
  }
  say(`\nRun this ONE line in DBeaver on magnozy_ti (team id ${o.id}, ${CAP.plan} plan id ${plan.id}, owner user id ${o.owner_user_id}), then run this tool again to check:\n`);
  say(`insert into billing.subscriptions (public_id, organization_id, plan_id, billing_cycle, status, current_period_start, current_period_end, created_by_user_id) values ('${subId()}', ${Number(o.id)}, ${Number(plan.id)}, 'MONTHLY', 'ACTIVE', now(), now() + interval '1 month', ${Number(o.owner_user_id)});`);
  say(`\n(meepzo-be may keep the old plan in its cache for a short time: if the check still says Free, wait a minute.)`);
}

main().catch((e) => {
  console.error(`setup-cap-teams: ${e.message}`);
  process.exit(1);
});
