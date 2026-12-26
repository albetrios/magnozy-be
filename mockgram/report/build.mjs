// Builds the run page: mockgram/report/out/index.html — ONE self-contained file (data, JS and CSS inline,
// nothing loaded from outside), ready to publish as an artifact.
// - Every test of mockgram/test-cases/INSTAGRAM-TESTS.md gets a card (the words come from the list).
// - Result, checks, note and flow come ONLY from the run folder (record-result.mjs writes it):
//   runs/<run-id>/run.json and runs/<run-id>/<TEST-ID>.json. A test without a "done" record: "not run yet".
//   node mockgram/report/build.mjs [--run <run-id>]      (then: node mockgram/report/verify.mjs)
// Env: RUNS_DIR (another runs folder) · OUT_DIR (another output folder) · TESTS_FILE (another test list).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTests } from './parse-tests.mjs';
import { flowOf, shortFlow } from './flow.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNS_DIR = path.resolve(process.env.RUNS_DIR || path.join(HERE, 'runs'));
const OUT_DIR = path.resolve(process.env.OUT_DIR || path.join(HERE, 'out'));
const RESULTS = ['pass', 'fail', 'not_run', 'not_possible'];

function stop(message) {
  console.error(`build: ${message}`);
  process.exit(1);
}

/* ---------------- which run ---------------- */

const args = process.argv.slice(2);
let runId = null;
for (let i = 0; i < args.length; i += 1) {
  if (args[i] === '--run') runId = args[(i += 1)];
  else if (args[i].startsWith('--run=')) runId = args[i].slice(6);
  else stop(`unknown argument "${args[i]}". Use: node mockgram/report/build.mjs [--run <run-id>]`);
}
if (!runId) {
  const cur = path.join(RUNS_DIR, 'current');
  if (!fs.existsSync(cur)) stop(`no run yet in ${RUNS_DIR}. Start one: node mockgram/tools/record-result.mjs start "<title>"`);
  runId = fs.readFileSync(cur, 'utf8').trim();
}
if (!runId || !/^[\w.-]+$/.test(runId)) stop(`bad run id "${runId}"`);
const RUN_DIR = path.join(RUNS_DIR, runId);
const readJson = (file) => {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch (e) { stop(`${file} could not be read: ${e.message}`); }
};
if (!fs.existsSync(path.join(RUN_DIR, 'run.json'))) stop(`run ${runId} not found (no ${path.join(RUN_DIR, 'run.json')})`);
const run = readJson(path.join(RUN_DIR, 'run.json'));
const ms = (iso) => (iso ? Date.parse(iso) : null);

/* ---------------- the tests and their records ---------------- */

const { categories, tests, problems } = readTests();
if (!tests.length) stop('INSTAGRAM-TESTS.md has no tests');
const warnings = problems.map((p) => `test list: ${p}`);
const known = new Set(tests.map((t) => t.id));
const records = new Map();
for (const f of fs.readdirSync(RUN_DIR).filter((x) => /^S-[A-Z]+-\d+\.json$/.test(x))) {
  const rec = readJson(path.join(RUN_DIR, f));
  const id = f.replace(/\.json$/, '');
  if (!known.has(id)) { warnings.push(`${id}: recorded, but not in INSTAGRAM-TESTS.md (left out)`); continue; }
  if (rec.state === 'done' && !RESULTS.includes(rec.result)) { warnings.push(`${id}: unknown result "${rec.result}" (shown as not run yet)`); continue; }
  records.set(id, rec);
}

const cases = tests.map((t, index) => {
  const rec = records.get(t.id);
  const done = rec?.state === 'done';
  const calls = done ? rec.flow || [] : [];
  return {
    id: t.id,
    title: t.title,
    group: t.categoryNo,
    priority: t.priority,
    mockgram: t.mockgram,
    inShort: t.inShort,
    why: t.why,
    before: t.beforeYouStart,
    steps: t.steps,
    passWhen: t.passWhen,
    failWhen: t.failWhen,
    notes: t.notes,
    code: t.code,
    index,
    running: rec?.state === 'running' && run.running !== false, // a begun test of an ended run: "not run yet"
    result: done ? rec.result : null,
    checks: done ? (rec.checks || []).map((k) => ({ check: String(k.check), happened: String(k.happened ?? ''), ok: !!k.ok })) : [],
    note: done ? rec.note || '' : '',
    ranAt: done ? ms(rec.startedAt) : null,
    took: done ? rec.took ?? null : null,
    account: done ? rec.account || null : null,
    calls: calls.length,
    missingCalls: done ? rec.missingCalls || 0 : 0,
    flow: done ? shortFlow(flowOf(calls, { t0: ms(rec.startedAt), steps: (rec.steps || []).map((s) => ({ at: ms(s.at), text: s.text })) })) : [],
  };
});

/* ---------------- order: categories as in the list; failed tests first in each ---------------- */

cases.sort((a, b) => a.group - b.group || (a.result === 'fail' ? 0 : 1) - (b.result === 'fail' ? 0 : 1) || a.index - b.index);
for (const c of cases) delete c.index;
const groups = categories.map((cat) => {
  const mine = cases.filter((c) => c.group === cat.no);
  return [cat.no, cat.name, mine.length, mine.filter((c) => c.result === 'fail').length, mine.filter((c) => c.result).length];
});

/* ---------------- the "This run" box ---------------- */

const count = (r) => cases.filter((c) => c.result === r).length;
const RUN = {
  id: run.id || runId,
  title: run.title || runId,
  startedAt: ms(run.startedAt),
  updatedAt: ms(run.updatedAt),
  endedAt: run.running === false ? ms(run.endedAt) : null,
  running: run.running !== false,
  runningNow: (Array.isArray(run.runningNow) ? run.runningNow : run.runningNow ? [run.runningNow] : []).filter((id) => known.has(id) && records.get(id)?.state === 'running'),
  builtAt: Date.now(),
  total: cases.length,
  done: cases.filter((c) => c.result).length,
  pass: count('pass'),
  fail: count('fail'),
  not_run: count('not_run'),
  not_possible: count('not_possible'),
};
RUN.waiting = RUN.total - RUN.done;

/* ---------------- write ---------------- */

// JSON inside <script>: "<" as \u003c, so no text can end the script early; U+FFFD and line separators escaped too.
const js = (v) => JSON.stringify(v).replace(/</g, '\\u003c').replace(/\uFFFD/g, '\\ufffd').replace(/\u2028/g, '\\u2028').replace(/\u2029/g, '\\u2029');
const htmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const template = fs.readFileSync(path.join(HERE, 'template.html'), 'utf8');
const head = template
  .slice(0, template.indexOf('<script>'))
  .replace(/<title>[^<]*<\/title>/, `<title>${htmlEsc(RUN.title)}</title>`)
  .replace('{{RUN_TITLE}}', htmlEsc(RUN.title));
const app = fs.readFileSync(path.join(HERE, 'app.js'), 'utf8');
const data = `const GROUPS = ${js(groups)};\nconst RUN = ${js(RUN)};\nconst CASES = ${js(cases)};\n`;
fs.mkdirSync(OUT_DIR, { recursive: true });
const out = path.join(OUT_DIR, 'index.html');
fs.writeFileSync(out, `${head}<script>\n${data}\n${app}\n</script>\n</body>\n</html>\n`);

for (const g of groups) console.log(`${g[1]}: ${g[2]} tests · ${g[4]} done${g[3] ? ` · ${g[3]} failed` : ''}`);
if (warnings.length) console.log(`warnings:\n- ${warnings.join('\n- ')}`);
console.log(`run ${RUN.id} "${RUN.title}" · ${RUN.done} of ${RUN.total} done (pass ${RUN.pass}, fail ${RUN.fail}, not run ${RUN.not_run}, not possible ${RUN.not_possible}) · running now: ${RUN.runningNow.join(', ') || '-'}`);
console.log(`built ${cases.length} cards → ${out} (${Math.round(fs.statSync(out).size / 1024)} KB)`);
