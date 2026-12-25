// TB-63: restart the TEST copy's API mid-run (the process on port 3100 only).
//   node mockgram/tools/system/tb63-api-restart.mjs                    shows the plan, does nothing
//   node mockgram/tools/system/tb63-api-restart.mjs --yes-i-asked-the-user [--hard] [--down-sec 5] [--both-ok]
// Pairs with DELIVERY's Meta retry (TB-33): turn retries on in the fake first, so webhooks that got no answer
// while the API was down are sent again, slower and slower, like Meta does.
// Never touches the real meepzo-be (port 3000): it checks the process's own ports and Redis key prefix first.
import { restartPart } from './common.mjs';

await restartPart({
  role: 'api',
  title: 'TB-63 · restart the test copy\'s API (port 3100)',
  why: 'the API stops in the middle of a bulk run and comes back. Expect: Meta (the fake, retry on) sends again; nothing lost.',
  argv: process.argv.slice(2),
});
