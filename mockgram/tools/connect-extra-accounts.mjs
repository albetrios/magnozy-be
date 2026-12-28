// Connects extra fake accounts next to @fake.test.shop in the TEST COPY only (3100 / magnozy_ti), through
// magnozy-be's normal connect routes, and makes their 3 test automations. Safe to run again (skips what is there).
//   node mockgram/tools/connect-extra-accounts.mjs lane2.shop lane3.shop …
// 14 Dec 2026, flow test run (user's yes: more fake accounts for parallel lanes and the multi-account tests).
import { loadEnv } from '../lib/env.js';
import { brief, connectAccount, ensureAutomations, listChannelAccounts, loginDemo, readAccount } from '../lib/magnozy.js';

const env = loadEnv();
if (!String(env.MAGNOZY_API_URL).includes(String(env.TEST_MAGNOZY_PORT))) throw new Error(`not the test copy: ${env.MAGNOZY_API_URL}`);
const names = process.argv.slice(2);
if (!names.length) throw new Error('Give account names: lane2.shop lane3.shop …');

const fake = async (method, path, body) => {
  const r = await fetch(`${env.FAKE_URL}${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(`${method} ${path} → ${r.status} ${JSON.stringify(j).slice(0, 200)}`);
  return j;
};

const { token } = await loginDemo(env, { log: () => {} });
const main = (await fake('GET', '/test/accounts')).active;
for (const name of names) {
  await fake('POST', '/test/accounts/show', { username: name, create: true });
  const st = await fake('GET', `/test/state?account=${encodeURIComponent(name)}`);
  const ig = st.account.user_id;
  let cha;
  const cur = await readAccount(env, token, ig);
  if (cur && cur.connection_status === 'connected') {
    cha = cur.id;
    console.log(`@${name}: already connected (${cha})`);
  } else {
    const c = await connectAccount(env, token, { igUserId: ig, account: name });
    if (!c.ok) throw new Error(`@${name}: connect failed at "${c.step}": ${brief(c.res).slice(0, 300)}`);
    cha = c.channelAccountId;
    console.log(`@${name}: connected (${cha}) · ${c.steps.join(' → ')}`);
  }
  const guide = (st.posts || []).filter((p) => p.keyword === 'guide').sort((x, y) => x.created_at - y.created_at)[0];
  const out = await ensureAutomations(env, token, { guideMediaId: guide && guide.id, channelAccountId: cha });
  console.log(`@${name}: automations ${out.map((x) => `${x.name} ${x.status}`).join(', ')}`);
}
await fake('POST', '/test/accounts/show', { username: main });
const all = await listChannelAccounts(env, token);
console.log(`connected now: ${all.filter((x) => x.connection_status === 'connected').map((x) => `@${x.username}`).join(', ')}`);
