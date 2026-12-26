// Checks the built page (out/index.html) against the test list and the run folder. Prints READY, or the
// problems and exits 1. It reads the run folder on its own (not through build.mjs), so a build mistake shows.
// - Every test of INSTAGRAM-TESTS.md is on the page exactly once, in its own category (218 cards).
// - A test recorded "done" in the run: same result, same checks (count, order, ok, words), every call of its
//   flow counted once with its status. Any other test: no result, no checks, no flow.
// - The "This run" box: title and counts equal the recorded results; category counts are right; failed first.
// - The page loads nothing from outside, and its script runs with no error: every card is drawn once in a
//   small fake browser, and each recorded check must show on its card.
//   node mockgram/report/verify.mjs [--run <run-id>]     Env: RUNS_DIR, OUT_DIR, TESTS_FILE (same as build.mjs)
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { readTests } from './parse-tests.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RUNS_DIR = path.resolve(process.env.RUNS_DIR || path.join(HERE, 'runs'));
const OUT_DIR = path.resolve(process.env.OUT_DIR || path.join(HERE, 'out'));
const RESULT_TEXT = { pass: 'PASS', fail: 'FAIL', not_run: 'NOT RUN', not_possible: 'NOT POSSIBLE' };
const problems = [];
const bad = (p) => problems.push(p);
function finish() {
  if (problems.length) {
    console.log(`${problems.length} problem${problems.length > 1 ? 's' : ''}:\n- ${problems.slice(0, 100).join('\n- ')}${problems.length > 100 ? `\n… and ${problems.length - 100} more` : ''}`);
    process.exit(1);
  }
  console.log('READY');
  process.exit(0);
}

/* ---------------- the page and its data ---------------- */

const htmlPath = path.join(OUT_DIR, 'index.html');
if (!fs.existsSync(htmlPath)) { bad(`no page at ${htmlPath}: run node mockgram/report/build.mjs first`); finish(); }
const html = fs.readFileSync(htmlPath, 'utf8');
const dataLine = (name) => {
  const m = html.match(new RegExp(`^const ${name} = (.*);$`, 'm'));
  if (!m) { bad(`index.html: no ${name} data`); return null; }
  try { return JSON.parse(m[1]); } catch (e) { bad(`index.html: ${name} data is not valid (${e.message})`); return null; }
};
const GROUPS = dataLine('GROUPS');
const RUN = dataLine('RUN');
const CASES = dataLine('CASES');
if (!GROUPS || !RUN || !CASES) finish();

/* ---------------- the run folder, read on its own ---------------- */

const argv = process.argv.slice(2);
const runArg = argv[0] === '--run' ? argv[1] : argv[0]?.startsWith('--run=') ? argv[0].slice(6) : null;
const runId = runArg || RUN.id;
if (runArg && runArg !== RUN.id) bad(`the page is for run ${RUN.id}, not ${runArg}`);
const runDir = path.join(RUNS_DIR, String(runId));
let run = null;
try { run = JSON.parse(fs.readFileSync(path.join(runDir, 'run.json'), 'utf8')); } catch (e) { bad(`run ${runId}: run.json could not be read in ${RUNS_DIR} (${e.message})`); finish(); }
const done = new Map();
const running = new Set();
for (const f of fs.readdirSync(runDir).filter((x) => /^S-[A-Z]+-\d+\.json$/.test(x))) {
  const r = JSON.parse(fs.readFileSync(path.join(runDir, f), 'utf8'));
  if (r.state === 'done' && RESULT_TEXT[r.result]) done.set(r.id, r);
  else if (r.state === 'running' && run.running !== false) running.add(r.id);
}

/* ---------------- every test once, in its category ---------------- */

const { tests, categories } = readTests();
const byId = new Map();
for (const c of CASES) {
  if (byId.has(c.id)) bad(`${c.id}: shown twice`);
  byId.set(c.id, c);
}
if (CASES.length !== tests.length) bad(`${CASES.length} cards ≠ ${tests.length} tests in the list`);
for (const t of tests) {
  const c = byId.get(t.id);
  if (!c) { bad(`${t.id}: missing from the page`); continue; }
  if (c.group !== t.categoryNo) bad(`${t.id}: category ${c.group} ≠ list ${t.categoryNo}`);
  if (c.title !== t.title) bad(`${t.id}: title differs from the list`);
  if (c.steps.length !== t.steps.length) bad(`${t.id}: ${c.steps.length} planned steps ≠ list ${t.steps.length}`);
}
for (const id of done.keys()) if (!byId.has(id)) bad(`${id}: recorded in the run but not on the page`);

/* ---------------- each card against its record ---------------- */

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const key = (side, status) => `${side}|${status ?? 'null'}`;
for (const c of CASES) {
  const r = done.get(c.id);
  if (!r) {
    if (c.result != null) bad(`${c.id}: shows result ${c.result}, but has no "done" record in this run`);
    if (c.checks.length || c.flow.length) bad(`${c.id}: shows checks or a flow, but has no "done" record`);
    if (!!c.running !== running.has(c.id)) bad(`${c.id}: running mark differs from the run folder`);
    continue;
  }
  if (c.result !== r.result) bad(`${c.id}: result ${c.result} ≠ recorded ${r.result}`);
  const rc = r.checks || [];
  if (c.checks.length !== rc.length) bad(`${c.id}: ${c.checks.length} checks ≠ recorded ${rc.length}`);
  rc.forEach((k, i) => {
    const s = c.checks[i];
    if (!s || s.ok !== !!k.ok || s.check !== String(k.check) || s.happened !== String(k.happened ?? '')) bad(`${c.id}: check ${i + 1} differs from the record`);
  });
  if (r.result === 'pass' && rc.some((k) => !k.ok)) bad(`${c.id}: recorded pass with a failed check`);
  if ((c.note || '') !== (r.note || '')) bad(`${c.id}: note differs from the record`);
  // Flow: every call of the record once, with its side and status (a shortened flow's gap row still counts them).
  const want = {};
  for (const call of r.flow || []) { const k = key(call.dir === 'to_app' ? 'user' : 'app', call.status); want[k] = (want[k] || 0) + 1; }
  const have = {};
  let shown = 0;
  for (const row of c.flow) {
    if (row.side === 'user' || row.side === 'app') { have[key(row.side, row.status)] = (have[key(row.side, row.status)] || 0) + row.count; shown += row.count; }
    else if (row.side === 'gap') { for (const [k, n] of Object.entries(row.statuses || {})) have[k] = (have[k] || 0) + n; shown += row.count; }
    else if (row.side !== 'step') bad(`${c.id}: flow row of unknown side ${row.side}`);
  }
  if (shown !== (r.flow || []).length) bad(`${c.id}: flow shows ${shown} calls ≠ recorded ${(r.flow || []).length}`);
  else if (!same(Object.entries(want).sort(), Object.entries(have).sort())) bad(`${c.id}: flow statuses ${JSON.stringify(have)} ≠ recorded ${JSON.stringify(want)}`);
  if (c.calls !== (r.flow || []).length) bad(`${c.id}: call count ${c.calls} ≠ recorded ${(r.flow || []).length}`);
}

/* ---------------- the "This run" box and the categories ---------------- */

const fromRecords = { done: done.size, pass: 0, fail: 0, not_run: 0, not_possible: 0 };
for (const r of done.values()) fromRecords[r.result] += 1;
for (const [k, n] of Object.entries(fromRecords)) if (RUN[k] !== n) bad(`This run box: ${k} ${RUN[k]} ≠ recorded ${n}`);
if (RUN.total !== tests.length) bad(`This run box: total ${RUN.total} ≠ ${tests.length} tests`);
if (RUN.waiting !== RUN.total - RUN.done) bad('This run box: "not run yet" ≠ total − done');
if (RUN.title !== (run.title || runId)) bad(`This run box: title "${RUN.title}" ≠ run.json "${run.title}"`);
const title = (html.match(/<title>([^<]*)<\/title>/) || [])[1];
const htmlEsc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
if (title !== htmlEsc(RUN.title)) bad(`<title> "${title}" ≠ the run title`);
if (!html.includes(`<h1 id="runtitle">${htmlEsc(RUN.title)}</h1>`)) bad('the header is not the run title');
if (!same(GROUPS.map((g) => g[0]), categories.map((c) => c.no))) bad('the category list differs from INSTAGRAM-TESTS.md');
for (const [no, name, size, fails, doneN] of GROUPS) {
  const mine = CASES.filter((c) => c.group === no);
  if (size !== mine.length) bad(`category ${name}: size ${size} ≠ ${mine.length} cards`);
  if (fails !== mine.filter((c) => c.result === 'fail').length) bad(`category ${name}: failed count differs`);
  if (doneN !== mine.filter((c) => c.result).length) bad(`category ${name}: done count differs`);
  const firstOther = mine.findIndex((c) => c.result !== 'fail');
  if (firstOther >= 0 && mine.slice(firstOther).some((c) => c.result === 'fail')) bad(`category ${name}: a failed test is not at the top`);
}

/* ---------------- one file, nothing from outside ---------------- */

const code = html.replace(/^const (GROUPS|RUN|CASES) = .*;$/gm, '');
if (/<(script|link|img|iframe)[^>]+(src|href)\s*=/i.test(code) || /url\(\s*["']?(https?:)?\/\//i.test(code) || /@import/i.test(code) || /\bfetch\(|XMLHttpRequest|new WebSocket/.test(code)) bad('index.html loads something from outside');

/* ---------------- the script runs: every card drawn in a small fake browser ---------------- */

const script = (html.match(/<script>([\s\S]*)<\/script>/) || [])[1];
if (!script) bad('index.html: no script');
else {
  const listeners = {};
  const els = {};
  const el = (id) => (els[id] ??= {
    id, innerHTML: '', textContent: '', style: {}, dataset: {}, className: '', scrollTop: 0, scrollHeight: 0, clientHeight: 0, offsetHeight: 0,
    classList: { toggle() {}, add() {}, remove() {}, contains: () => false },
    addEventListener(type, fn) { (listeners[`${id}:${type}`] ??= []).push(fn); },
    querySelector: (s) => el(`q:${s}`), querySelectorAll: () => [], append() {}, appendChild() {}, remove() {}, scrollTo() {}, closest: () => null,
    getBoundingClientRect: () => ({ top: 0, left: 0, width: 0, height: 0 }),
  });
  const win = { addEventListener: (type, fn) => (listeners[`window:${type}`] ??= []).push(fn), matchMedia: () => ({ matches: false }) };
  const sandbox = {
    window: win, location: { hash: '' }, console,
    document: { getElementById: el, querySelector: (s) => el(`q:${s}`), querySelectorAll: () => [], createElement: () => el(`new:${Math.random()}`), title: '' },
    getComputedStyle: () => ({ overflowY: 'auto' }),
  };
  const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  try {
    vm.runInNewContext(script, sandbox, { filename: 'index.html script', timeout: 20_000 });
    const stats = el('runstats').innerHTML;
    for (const want of [`<b>Done</b>${RUN.done} of ${RUN.total}`, `✓ ${RUN.pass} passed`, `✗ ${RUN.fail} failed`, `– ${RUN.not_run} not run`, `⊘ ${RUN.not_possible} not possible`, `${RUN.waiting} not run yet`]) {
      if (!stats.includes(want)) bad(`This run box on the page does not show "${want}"`);
    }
    for (const c of CASES) {
      sandbox.location.hash = `#${c.id.toLowerCase()}`;
      for (const fn of listeners['window:hashchange'] || []) fn();
      const details = el('details').innerHTML;
      const flow = el('flow').innerHTML;
      if (!details.includes(`${c.id} · `)) { bad(`${c.id}: its card did not draw`); continue; }
      if (!el('list').innerHTML.includes(`href="#${c.id.toLowerCase()}"`)) bad(`${c.id}: not in the open category of the left list`);
      if (!c.result) {
        if (!details.includes('NOT RUN YET')) bad(`${c.id}: card does not say NOT RUN YET`);
        continue;
      }
      if (!details.includes(`<span class="big">${RESULT_TEXT[c.result]}</span>`)) bad(`${c.id}: card does not show ${RESULT_TEXT[c.result]}`);
      c.checks.forEach((k, i) => {
        if (!details.includes(esc(k.check)) || !details.includes(esc(k.happened))) bad(`${c.id}: check ${i + 1} is not shown on the card`);
      });
      const boxes = (flow.match(/class="num"/g) || []).length;
      const rows = c.flow.filter((x) => x.side === 'user' || x.side === 'app').length;
      if (boxes !== rows) bad(`${c.id}: flow draws ${boxes} boxes ≠ ${rows} rows`);
    }
  } catch (e) {
    bad(`the page script fails: ${e.message}`);
  }
}

console.log(`${CASES.length} cards checked · run ${RUN.id} (${done.size} recorded done: pass ${fromRecords.pass}, fail ${fromRecords.fail}, not run ${fromRecords.not_run}, not possible ${fromRecords.not_possible}) · runs: ${RUNS_DIR}`);
finish();
