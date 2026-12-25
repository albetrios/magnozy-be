// One update of the run artifact (flow test run, 14 Dec 2026):
//   1. writes manual-cards/run.json (run start + title from test-run-2026-12-14/run-start.json, tests running now, update time)
//   2. node manual-cards/build.mjs, then node manual-cards/verify.mjs
//   3. only if verify passes: copies index.html to the publish folder (argv[2]) and prints "READY <counts>"
//   node mockgram/tools/artifact-tick.mjs <artifact-folder>
// It never changes a test result: the page is built only from reports/cases/<id>/latest.json.
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TI = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = process.argv[2];
if (!out) throw new Error('Give the publish folder');
const start = JSON.parse(readFileSync(join(TI, '..', 'test-run-2026-12-14', 'run-start.json'), 'utf8'));
let running = [];
try {
  const s = await (await fetch('http://localhost:4010/test/cases/state')).json();
  running = s.running ? s.current || [] : [];
} catch {}
writeFileSync(join(TI, 'manual-cards', 'run.json'), JSON.stringify({ ...start, running, updatedAt: Date.now() }, null, 1));
for (const f of ['build.mjs', 'verify.mjs']) {
  const r = spawnSync('node', [join(TI, 'manual-cards', f)], { encoding: 'utf8' });
  process.stdout.write(r.stdout.split('\n').slice(-6).join('\n'));
  if (r.status !== 0) {
    console.log(`\nSTOP: ${f} failed (exit ${r.status}). Not publishing.\n${r.stderr.slice(-1500)}`);
    process.exit(1);
  }
}
mkdirSync(out, { recursive: true });
copyFileSync(join(TI, 'manual-cards', 'index.html'), join(out, 'index.html'));
// Counts of this run (same rule as the page: latest.json started at or after the run start).
const dir = join(TI, 'reports', 'cases');
const c = { done: 0, pass: 0, fail: 0, not_run: 0, not_possible: 0 };
const removedP = join(TI, '..', 'test-run-2026-12-14', 'removed.json');
const removed = new Set(existsSync(removedP) ? JSON.parse(readFileSync(removedP, 'utf8')).ids || [] : []);
for (const id of existsSync(dir) ? readdirSync(dir) : []) {
  if (removed.has(id)) continue;
  const p = join(dir, id, 'latest.json');
  if (!existsSync(p)) continue;
  const j = JSON.parse(readFileSync(p, 'utf8'));
  if ((j.card?.startedAt || 0) < start.startedAt) continue;
  c.done++;
  c[j.result] = (c[j.result] || 0) + 1;
}
console.log(`\nREADY ${JSON.stringify(c)} running=${running.join(',') || '-'}`);
