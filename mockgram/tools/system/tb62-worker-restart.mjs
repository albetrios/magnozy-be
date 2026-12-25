// TB-62: restart the TEST copy's worker mid-run (the process on the worker health port, 9190).
//   node mockgram/tools/system/tb62-worker-restart.mjs                    shows the plan, does nothing
//   node mockgram/tools/system/tb62-worker-restart.mjs --yes-i-asked-the-user [--hard] [--down-sec 5] [--both-ok]
// --hard      kill it like a crash (SIGKILL), not a clean stop
// --down-sec  seconds the worker stays down before it starts again (default 5)
// --both-ok   the worker runs under the same start-meepzo.js as the API: restart both (only if the user agreed)
// Never touches the real meepzo-be (port 3000): it checks the process's own ports and Redis key prefix first.
import { restartPart } from './common.mjs';

await restartPart({
  role: 'worker',
  title: 'TB-62 · restart the test copy\'s worker',
  why: 'the worker stops in the middle of a bulk run and comes back. Expect: nothing lost, nothing sent twice.',
  argv: process.argv.slice(2),
});
