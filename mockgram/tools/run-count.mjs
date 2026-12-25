// Prints how many test runs finished since the run start (flow test run, 14 Dec 2026): every entry of
// reports/cases/<id>/index.json whose start is at or after test-run-2026-12-14/run-start.json startedAt.
//   node mockgram/tools/run-count.mjs            → one number
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const TI = join(dirname(fileURLToPath(import.meta.url)), '..');
const { startedAt } = JSON.parse(readFileSync(join(TI, '..', 'test-run-2026-12-14', 'run-start.json'), 'utf8'));
const dir = join(TI, 'reports', 'cases');
let n = 0;
for (const id of existsSync(dir) ? readdirSync(dir) : []) {
  const p = join(dir, id, 'index.json');
  if (!existsSync(p)) continue;
  let idx = [];
  try {
    idx = JSON.parse(readFileSync(p, 'utf8'));
  } catch {
    continue;
  }
  for (const e of idx) if ((e.startedAt || e.card?.startedAt || 0) >= startedAt) n++;
}
console.log(n);
