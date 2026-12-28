// One-time setup, run after the fake and magnozy-be are running:
//   node setup.js
// 1. Checks magnozy-be has the same META_* test values (the webhook setup check, A1).
// 2. Logs in to magnozy-be with its local demo admin, by email code (runs pnpm db:seed:demo-admin once if needed).
// 3. Connects the fake account through magnozy-be's normal connect routes:
//    start → login code → callback (B1, B2, B3, B6) → pick the account (B3, B13, B4).
// 4. Opens the post picker once (B7), so you can see the fake's posts in magnozy-be.
// 5. Makes the test automations and puts them live: comment "guide", DM "price", story reply "sale".
// Running it again is safe: it skips what is already there.
import { loadEnv } from './lib/env.js';
import { brief, call, connectAccount, dataOf, ensureAutomations, loginDemo, readAccount, waitForMagnozy } from './lib/magnozy.js';

const env = loadEnv();
const say = (s) => console.log(s);
const okMark = '\x1b[32m✓\x1b[0m';
const badMark = '\x1b[31m✗\x1b[0m';
const noteMark = '\x1b[33m!\x1b[0m';

async function main() {
  say('Mockgram setup\n');
  const fake = await fetch(`${env.FAKE_URL}/test/state`).then((r) => r.json()).catch(() => null);
  if (!fake) {
    say(`${badMark} The fake is not running. Start it first: node server.js`);
    process.exit(1);
  }
  say(`${okMark} Mockgram is running (${env.FAKE_URL})`);

  if (!(await waitForMagnozy(env, 60))) {
    say(`${badMark} magnozy-be is not answering on ${env.MAGNOZY_API_URL}. Start it: node start-app.js`);
    process.exit(1);
  }
  const verify = await call(env, 'GET', `${env.WEBHOOK_PATH}?hub.mode=subscribe&hub.verify_token=${encodeURIComponent(env.META_WEBHOOK_VERIFY_TOKEN)}&hub.challenge=42`);
  if (verify.status === 503) {
    say(`${badMark} magnozy-be has no META_* values. Start it with: node start-app.js (not plain pnpm dev)`);
    process.exit(1);
  }
  if (verify.status !== 200 || verify.text !== '42') {
    say(`${badMark} magnozy-be's verify token is different from mockgram/.env (${brief(verify)}). Restart: node start-app.js`);
    process.exit(1);
  }
  say(`${okMark} magnozy-be is running with the same META_* test values`);

  const { token, organization } = await loginDemo(env, { log: say });
  say(`${okMark} logged in as ${env.DEMO_EMAIL} (email code), team "${organization?.name || env.DEMO_ORG_SLUG}"`);

  const igId = fake.account.user_id;
  let acc = await readAccount(env, token, igId);
  const fakeConnected = fake.account.connected && fake.account.webhooks_on;
  if (acc && acc.connection_status === 'connected' && fakeConnected) {
    say(`${okMark} account @${fake.account.username} is already connected (${acc.id})`);
  } else {
    const c = await connectAccount(env, token, { igUserId: igId });
    if (!c.ok) {
      say(`${badMark} connect failed at "${c.step}": ${brief(c.res)}`);
      process.exit(1);
    }
    say(`${okMark} connected @${fake.account.username}: ${c.steps.join(' → ')}`);
    acc = await readAccount(env, token, igId);
  }
  if (!acc) {
    say(`${badMark} magnozy-be has no account for @${fake.account.username} after connect`);
    process.exit(1);
  }

  const media = await call(env, 'GET', `/api/v1/app/social/instagram/accounts/${acc.id}/media?limit=25`, { token });
  const posts = dataOf(media);
  if (media.status === 200) say(`${okMark} post picker shows ${Array.isArray(posts) ? posts.length : '?'} posts from the fake (B7)`);
  else say(`${badMark} post picker: ${brief(media)}`);

  const guide = (fake.posts || []).filter((p) => p.keyword === 'guide').pop();
  const autos = await ensureAutomations(env, token, { guideMediaId: guide && guide.id, channelAccountId: acc.id });
  for (const a of autos) {
    if (a.status === 'failed') say(`${badMark} automation "${a.name}": ${a.detail}`);
    else say(`${okMark} automation "${a.name}" ${a.status}, ${a.live || 'live'}`);
    if (a.note) say(`  ${noteMark} ${a.note}`);
  }
  const failed = autos.some((a) => a.status === 'failed');
  say(failed ? '\nSetup finished with problems (see above).' : `\nAll set. Open ${env.FAKE_URL} to play. Test cases: test-cases/INSTAGRAM-TESTS.md`);
  process.exit(failed ? 1 : 0);
}

main().catch((error) => {
  console.error(`${badMark} ${error.message}`);
  if (error.res) console.error(String(error.res.text || '').slice(0, 800));
  process.exit(1);
});
