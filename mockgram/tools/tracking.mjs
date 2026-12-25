// Writes TEST-RUN-TRACKING.md: the whole picture of the flow test run (538 single tests, S-<GROUP>-<NN>).
// Inputs (read only, except the two tracking files it creates when missing and executions.jsonl):
//   - SINGLE-TEST-CASES.md (lib/case-lists.js): the 538 tests
//   - lib/cases/*.js (lib/cases/index.js loadCases): dependsOn, restartMode, needs, lane (some may be missing)
//   - reports/cases/<id>/latest.json, index.json and the run files <time>-<runId>.json
//   - tracking/bugs.json  (kept by hand: [{ id, title, owner, where, details, fix_needed, tests, status, history }])
//   - tracking/runs.jsonl (kept by hand: one line per test cycle { cycle, at, kind, ids, note })
//   - manual-cards/run.json (optional: the run title and start)
//   - test-run-2026-12-14/timer-log.jsonl (optional: each early run of meepzo-be's hourly wait-expiry job by
//     tools/run-timer-now.mjs { at, promoted, planned, end, result, next, waiting, setup }) → section 6 and the
//     "timer" mark in the main table
//   bugs.json may also hold: confidence (how sure the owner is), blocked (tests it blocks, with why), depends
//   (other bug ids). tracking/runs.jsonl is rebuilt by tools/fill-runs.mjs (hand lines without source are kept).
// It also keeps every run it has ever seen in tracking/executions.jsonl (append only), so older runs are never
// dropped, even when a report folder keeps only its last 500 runs.
// Run: node mockgram/tools/tracking.mjs      (env CASES_DIR or TI_CASES_DIR: another reports folder;
//      TRACKING_DIR: another tracking folder; TRACKING_OUT: another .md file — both only for testing)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CASES_DIR = path.resolve(process.env.CASES_DIR || process.env.TI_CASES_DIR || path.join(TI, 'reports', 'cases'));
const TRACK_DIR = path.resolve(process.env.TRACKING_DIR || path.join(TI, 'tracking'));
const OUT = path.resolve(process.env.TRACKING_OUT || path.join(TI, 'TEST-RUN-TRACKING.md'));
const BUGS = path.join(TRACK_DIR, 'bugs.json');
const RUNS = path.join(TRACK_DIR, 'runs.jsonl');
const EXEC = path.join(TRACK_DIR, 'executions.jsonl');
const RUN_JSON = path.join(TI, 'manual-cards', 'run.json');
const TIMER_LOG = path.resolve(process.env.TIMER_LOG || path.join(TI, '..', 'test-run-2026-12-14', 'timer-log.jsonl'));

const STATUS = { pass: 'PASS', fail: 'FAIL', not_run: 'NOT RUN', not_possible: 'NOT POSSIBLE' };
const STATUS_ORDER = ['PASS', 'FAIL', 'NOT RUN', 'NOT POSSIBLE'];
// 'Test setup' is the old name of 'Test environment' (kept so older files still read without a note).
const OWNERS = ['Meepzo backend', 'Instagram / Meta', 'Test environment', 'Test list', 'Test setup'];
const BUG_STATUS = ['open', 'fix approved', 'fixed', 'not a bug', 'user to judge'];
const warnings = [];

const stop = (m) => { console.error(`STOP: ${m}`); process.exit(1); };
const readJson = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } };
const when = (ms) => (ms ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: 'Asia/Kolkata' }) : '—');
const timeOf = (v) => (typeof v === 'number' ? v : Date.parse(v) || null);
/** One table cell: no line breaks, no "|", cut when long. */
const cell = (v, max = 220) => {
  let t = String(v ?? '').replace(/\r?\n+/g, ' ').replace(/\s+/g, ' ').trim();
  if (t.length > max) t = `${t.slice(0, max - 1)}…`;
  return t.replace(/\|/g, '\\|') || '—';
};
const table = (head, rows) => (rows.length
  ? [`| ${head.join(' | ')} |`, `|${head.map(() => '---').join('|')}|`, ...rows.map((r) => `| ${r.join(' | ')} |`)].join('\n')
  : '_None._');
const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;

/* ---------------------------------------------------------------- */
/* Inputs                                                            */
/* ---------------------------------------------------------------- */

const { readCaseLists } = await import('../lib/case-lists.js');
const allSingle = readCaseLists().filter((c) => c.list === 'single');
// Tests the user took out of the run (test-run-2026-12-14/removed.json): left out of every count; history kept.
const removedPath = path.join(TI, '..', 'test-run-2026-12-14', 'removed.json');
const removedInfo = fs.existsSync(removedPath) ? JSON.parse(fs.readFileSync(removedPath, 'utf8')) : null;
const removedIds = new Set(removedInfo?.ids || []);
const listed = allSingle.filter((c) => !removedIds.has(c.id));
if (!listed.length) stop('SINGLE-TEST-CASES.md has no tests.');
const listIds = new Set(listed.map((c) => c.id));
const GROUPS = [...new Map(listed.map((c) => [c.group, c.groupName])).entries()];

// Case definitions: other helpers write them now, so some may be missing or have problems.
let defs = new Map();
let defErrors = [];
try {
  const { loadCases } = await import('../lib/cases/index.js');
  const { cases, errors } = await loadCases();
  defs = new Map(cases.filter((d) => listIds.has(d.id)).map((d) => [d.id, d]));
  defErrors = errors || [];
} catch (e) {
  warnings.push(`Case definitions could not be read: ${e.message}`);
}

// The two hand-kept files: made empty when missing; never overwritten.
fs.mkdirSync(TRACK_DIR, { recursive: true });
if (!fs.existsSync(BUGS)) fs.writeFileSync(BUGS, '[]\n');
if (!fs.existsSync(RUNS)) fs.writeFileSync(RUNS, '');
let bugs;
try {
  bugs = JSON.parse(fs.readFileSync(BUGS, 'utf8'));
} catch (e) {
  stop(`tracking/bugs.json is not valid JSON (${e.message}). Fix it by hand; it is never overwritten.`);
}
if (!Array.isArray(bugs)) stop('tracking/bugs.json must be a list: [ { "id": "BUG-1", … } ]');
bugs.forEach((b, i) => {
  if (!b || typeof b !== 'object') { warnings.push(`bugs.json item ${i + 1} is not an object (left out)`); return; }
  if (!b.id) warnings.push(`bugs.json item ${i + 1} has no id`);
  if (b.owner && !OWNERS.includes(b.owner)) warnings.push(`${b.id}: owner "${b.owner}" is not one of ${OWNERS.join(' / ')}`);
  if (b.status && !BUG_STATUS.includes(b.status)) warnings.push(`${b.id}: status "${b.status}" is not one of ${BUG_STATUS.join(' / ')}`);
  for (const t of b.tests || []) if (!listIds.has(t)) warnings.push(`${b.id}: test ${t} is not in the list`);
});
bugs = bugs.filter((b) => b && typeof b === 'object');
const cycles = [];
fs.readFileSync(RUNS, 'utf8').split('\n').forEach((line, i) => {
  if (!line.trim()) return;
  try {
    const c = JSON.parse(line);
    if (!c || typeof c !== 'object') throw new Error('not an object');
    cycles.push(c);
  } catch (e) {
    warnings.push(`runs.jsonl line ${i + 1} is not valid JSON (left out): ${e.message}`);
  }
});
const run = readJson(RUN_JSON, null);
// Early runs of the hourly wait-expiry job (tools/run-timer-now.mjs): one line each, append only.
const timerRuns = [];
if (fs.existsSync(TIMER_LOG)) {
  fs.readFileSync(TIMER_LOG, 'utf8').split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    try {
      const x = JSON.parse(line);
      if (!x || typeof x !== 'object' || !x.at) throw new Error('no "at"');
      timerRuns.push({ ...x, atMs: timeOf(x.at), waiting: Array.isArray(x.waiting) ? x.waiting : [], setup: Array.isArray(x.setup) ? x.setup : [] });
    } catch (e) {
      warnings.push(`timer-log.jsonl line ${i + 1} is not valid (left out): ${e.message}`);
    }
  });
  timerRuns.sort((a, b) => a.atMs - b.atMs);
}

/* ---------------------------------------------------------------- */
/* Reports: latest of each test + every run ever seen                */
/* ---------------------------------------------------------------- */

const latest = new Map();
for (const id of [...listIds, ...removedIds]) {
  const p = path.join(CASES_DIR, id, 'latest.json');
  if (!fs.existsSync(p)) continue;
  const j = readJson(p, null);
  if (!j) { warnings.push(`${id}/latest.json could not be read (shown as not run yet)`); continue; }
  latest.set(id, j);
}

const summaryOf = (r, file) => {
  const c = r.card || {};
  return {
    caseId: c.caseId,
    runId: c.runId || null,
    file: r.file || file || null,
    result: r.result,
    reason: r.reason || '',
    runner: c.runner || null,
    lane: c.lane ?? null,
    account: c.account || null,
    startedAt: c.startedAt || null,
    endedAt: c.endedAt || null,
    checks: (r.checks || []).length,
    failedChecks: (r.checks || []).filter((x) => !x.pass).length,
  };
};
const keyOf = (e) => `${e.caseId}|${e.runId || e.file || e.startedAt}`;

// Every run ever seen: executions.jsonl first, then what the report folders hold now.
const seen = new Map();
if (fs.existsSync(EXEC)) {
  for (const line of fs.readFileSync(EXEC, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    try { const e = JSON.parse(line); seen.set(keyOf(e), e); } catch { warnings.push('executions.jsonl has a broken line (kept as is, left out here)'); }
  }
}
const fresh = [];
const add = (e) => {
  if (!e.caseId || !e.startedAt) return;
  const k = keyOf(e);
  if (seen.has(k)) return;
  seen.set(k, e);
  fresh.push(e);
};
const RUN_FILE = /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d-[\w-]+\.json$/;
for (const id of fs.existsSync(CASES_DIR) ? fs.readdirSync(CASES_DIR) : []) {
  if (!listIds.has(id)) continue;
  const dir = path.join(CASES_DIR, id);
  const idx = readJson(path.join(dir, 'index.json'), []);
  const inIndex = new Set();
  for (const x of Array.isArray(idx) ? idx : []) {
    inIndex.add(x.file);
    add({ caseId: id, runId: x.runId || null, file: x.file || null, result: x.result, reason: x.reason || '', runner: x.runner || null, lane: x.lane ?? null, account: x.account || null, startedAt: x.startedAt || null, endedAt: x.endedAt || null, checks: x.checks ?? null, failedChecks: x.failedChecks ?? null });
  }
  // Run files not (yet) in the index: read them one by one.
  for (const f of fs.readdirSync(dir)) {
    if (!RUN_FILE.test(f) || inIndex.has(f)) continue;
    const r = readJson(path.join(dir, f), null);
    if (r) add({ ...summaryOf(r, f), caseId: id });
  }
  if (latest.has(id)) add({ ...summaryOf(latest.get(id)), caseId: id });
}
if (fresh.length) fs.appendFileSync(EXEC, fresh.map((e) => JSON.stringify(e)).join('\n') + '\n');
const executions = [...seen.values()].filter((e) => listIds.has(e.caseId)).sort((a, b) => a.startedAt - b.startedAt || a.caseId.localeCompare(b.caseId));

// Timer marks: the early hourly runs a test waited for, and the run of that test going at that moment.
const coveringRun = (id, at) => executions.find((e) => e.caseId === id && e.startedAt <= at && (e.endedAt == null || e.endedAt >= at)) || null;
const timerUses = new Map(); // id → [{ n (1-based run number), tr, covering }]
timerRuns.forEach((tr, i) => {
  for (const id of new Set(tr.waiting)) {
    if (!timerUses.has(id)) timerUses.set(id, []);
    timerUses.get(id).push({ n: i + 1, tr, covering: coveringRun(id, tr.atMs) });
  }
});
/** "timer" when the test's latest run used an early hourly run; "timer (older run)"; "timer (result not in yet)". */
function timerMark(id) {
  const uses = timerUses.get(id);
  if (!uses?.length) return '';
  const j = latest.get(id);
  const lk = j ? keyOf({ ...summaryOf(j), caseId: id }) : null;
  if (uses.some((u) => u.covering && keyOf(u.covering) === lk)) return 'timer';
  if (uses.some((u) => u.covering)) return 'timer (older run)';
  return 'timer (result not in yet)';
}

/* ---------------------------------------------------------------- */
/* Per test: status, reason, bugs, dependencies, wave                */
/* ---------------------------------------------------------------- */

const statusOf = (id) => { const j = latest.get(id); return j ? STATUS[j.result] || String(j.result || '').toUpperCase() : 'NOT RUN'; };
const reasonOf = (id) => { const j = latest.get(id); return j ? j.reason || '' : 'not run yet'; };
const bugsOf = (id) => bugs.filter((b) => (b.tests || []).includes(id));
const depsOf = (id) => (defs.get(id)?.dependsOn || []).filter(Boolean);
// The tests it waits for: dependsOn of its case file; without one, the ids named in a "Blocked: needs …" reason.
const waitsFor = (id) => (defs.has(id) ? depsOf(id) : /^Blocked: needs/i.test(reasonOf(id)) ? [...new Set(reasonOf(id).match(/S-[A-Z]+-\d+/g) || [])] : []);
const notPassing = (id) => waitsFor(id).filter((d) => statusOf(d) !== 'PASS').map((d) => `${d} (${statusOf(d)})`);

function blockedBecause(id) {
  if (statusOf(id) !== 'NOT RUN') return '';
  const reason = reasonOf(id);
  const deps = notPassing(id);
  if (/^Blocked: needs/i.test(reason)) return deps.length ? `needs ${deps.join(', ')} to pass first` : reason.replace(/^Blocked:\s*/i, '');
  if (/restart block/i.test(reason)) return `waits for the restart block${defs.get(id)?.restartMode ? ` (mode "${defs.get(id).restartMode}")` : ''}`;
  if (/time-jump block/i.test(reason)) return 'waits for the time-jump block';
  if (/row-change block/i.test(reason)) return 'waits for the row-change block';
  if (/Waiting for your yes|Needs your yes/i.test(reason)) return 'waits for your yes';
  if (/^Manual test/i.test(reason)) return 'manual test';
  if (/Stopped by you/i.test(reason)) return 'stopped';
  // No result yet: its case file says which later block it waits for (these are not bugs).
  if (!latest.has(id) && defs.has(id)) {
    if (defs.get(id).restartMode) return `waits for the restart block (mode "${defs.get(id).restartMode}")`;
    if (needsOf(id).includes('db_row_change')) return 'waits for the row-change block';
    if (needsOf(id).includes('move_time')) return 'waits for the time-jump block';
  }
  if (!latest.has(id) && !defs.has(id)) return 'no case file yet';
  if (deps.length) return `needs ${deps.join(', ')} to pass first`;
  return '';
}

const WAVE_OF_GROUP = { HOOK: 1, EVENT: 1, INTAKE: 1, CONT: 1, TRIG: 2, PCMT: 3, PSTORY: 3, PDM: 3, PTAG: 3, STEP: 3, PERSON: 3, OFF: 4, RUN: 4, SEND: 4, META: 4, FILE: 4 };
const SETUP = ['S-HOOK-01', 'S-HOOK-09'];
const needsOf = (id) => (defs.get(id)?.needs || []).map((n) => String(n).split(':')[0]);
function waveOf(c) {
  if (SETUP.includes(c.id)) return 0;
  const d = defs.get(c.id);
  if (d?.restartMode) return 7;
  if (needsOf(c.id).includes('db_row_change')) return 6;
  if (needsOf(c.id).includes('move_time')) return 5;
  return WAVE_OF_GROUP[c.group] ?? 4;
}
const WAVES = [
  [0, 'Setup', 'S-HOOK-01 (setup check) and S-HOOK-09 (signed delivery). Everything else waits for them.'],
  [1, 'Webhooks in', 'HOOK, EVENT, INTAKE, CONT: side by side on every free lane.'],
  [2, 'Which automation starts', 'TRIG: side by side.'],
  [3, 'Person paths and steps', 'PCMT, PSTORY, PDM, PTAG, STEP, PERSON: side by side.'],
  [4, 'Off, timing, sending, errors, files', 'OFF, RUN, SEND, META, FILE: side by side; lane "alone" tests one by one at the end.'],
  [5, 'Time jump', 'Tests that need move_time (they move stored times in magnozy_ti). Run with yes "move_time".'],
  [6, 'Row change', 'Tests that need db_row_change (one row in magnozy_ti, then put back). Run with yes "db_row_change".'],
  [7, 'Restart block', 'Tests that need the test copy in a special mode (restartMode), one mode at a time.'],
];

/** "S-HOOK-02–08, S-HOOK-10" : runs of numbers in one group become one range. */
function compact(ids) {
  const sorted = [...ids].sort((a, b) => a.localeCompare(b, 'en', { numeric: true }));
  const out = [];
  let i = 0;
  while (i < sorted.length) {
    const [, g, n] = sorted[i].match(/^(S-[A-Z]+)-(\d+)$/) || [];
    let j = i;
    while (j + 1 < sorted.length) {
      const [, g2, n2] = sorted[j + 1].match(/^(S-[A-Z]+)-(\d+)$/) || [];
      const [, , nj] = sorted[j].match(/^(S-[A-Z]+)-(\d+)$/) || [];
      if (g2 !== g || Number(n2) !== Number(nj) + 1) break;
      j += 1;
    }
    out.push(j > i ? `${sorted[i]}–${sorted[j].split('-').pop()}` : sorted[i]);
    i = j + 1;
  }
  return out.join(', ') || '—';
}

/* ---------------------------------------------------------------- */
/* The Markdown                                                      */
/* ---------------------------------------------------------------- */

const md = [];
const now = Date.now();
md.push(`# Test run tracking: Instagram flow tests (${listed.length} single tests)`);
md.push('');
md.push(`Updated: ${when(now)} IST · made by \`node mockgram/tools/tracking.mjs\` · do not edit by hand (edit \`tracking/bugs.json\`; rebuild \`tracking/runs.jsonl\` with \`node mockgram/tools/fill-runs.mjs\`; then run it again).`);
if (run?.title) md.push(`\nRun: **${cell(run.title)}**, started ${when(run.startedAt)} IST.`);
md.push('');
md.push('Status words: **PASS** = all checks passed · **FAIL** = a check failed or an error · **NOT RUN** = did not run (blocked, waits, or not run yet) · **NOT POSSIBLE** = cannot run now (needs a yes or a feature).');

// 1. Summary
const counts = (ids) => {
  const o = Object.fromEntries(STATUS_ORDER.map((s) => [s, 0]));
  for (const id of ids) o[statusOf(id)] = (o[statusOf(id)] || 0) + 1;
  return o;
};
const all = counts(listIds);
md.push('\n## 1. Summary\n');
md.push(table(['Status', 'Tests'], [...STATUS_ORDER.map((s) => [s, String(all[s] || 0)]), ['**Total**', `**${listed.length}**`]]));
const inRunCount = run?.startedAt ? [...latest.values()].filter((j) => Number(j.card?.startedAt) >= run.startedAt).length : null;
md.push('');
if (inRunCount != null) md.push(`- In this run (report started after ${when(run.startedAt)} IST): ${inRunCount} of ${listed.length}.`);
md.push(`- Bugs: ${bugs.length} in all · ${BUG_STATUS.map((s) => `${bugs.filter((b) => b.status === s).length} ${s}`).join(' · ')}.`);
md.push(`- Case files: ${defs.size} of ${listed.length} tests have a definition${defErrors.length ? ` · ${plural(defErrors.length, 'definition problem')} (see "Notes" at the end)` : ''}.`);
md.push(`- Test cycles in runs.jsonl: ${cycles.length}. Runs seen in all: ${executions.length}.`);
md.push(`- Hourly wait-expiry job run early (timer tool): ${plural(timerRuns.length, 'time')}, used by ${plural(timerUses.size, 'test')} (section 6, mark "timer" in section 3).`);
md.push('\n### Per group\n');
md.push(table(['Group', 'What it covers', 'Tests', 'PASS', 'FAIL', 'NOT RUN', 'NOT POSSIBLE', 'Case files'], GROUPS.map(([g, name]) => {
  const ids = listed.filter((c) => c.group === g).map((c) => c.id);
  const k = counts(ids);
  return [g, cell(name), String(ids.length), String(k.PASS), String(k.FAIL), String(k['NOT RUN']), String(k['NOT POSSIBLE']), String(ids.filter((id) => defs.has(id)).length)];
})));

if (removedIds.size) {
  md.push('\n### Removed by the user\n');
  md.push(`${plural(removedIds.size, 'test')} taken out of the run on ${when(Date.parse(removedInfo.removedAt))} IST by ${cell(removedInfo.by)}. Why: ${cell(removedInfo.reason)} They are not counted above. Their past runs stay in the history.\n`);
  md.push(table(['Test', 'Name', 'Status when removed'], allSingle.filter((c) => removedIds.has(c.id)).map((c) => [c.id, cell(c.title || c.name || ''), statusOf(c.id)])));
}

// 2. Parallel execution plan
md.push('\n## 2. Parallel execution plan\n');
md.push('Waves run one after the other. Inside a wave, tests run side by side on every free lane, except lane "alone" tests (one by one, when nothing else runs). A test whose case file says `restartMode`, `needs: move_time` or `needs: db_row_change` moves to wave 7, 5 or 6. Tests without a case file yet stay in their group\'s wave.\n');
const byWave = new Map(WAVES.map(([w]) => [w, []]));
for (const c of listed) byWave.get(waveOf(c)).push(c.id);
md.push(table(['Wave', 'What', 'How it runs', 'Tests', 'Status now'], WAVES.map(([w, name, how]) => {
  const ids = byWave.get(w);
  const k = counts(ids);
  return [String(w), name, cell(how, 300), String(ids.length), STATUS_ORDER.filter((s) => k[s]).map((s) => `${k[s]} ${s}`).join(', ') || '—'];
})));
for (const [w, name] of WAVES) {
  const ids = byWave.get(w);
  md.push(`\n### Wave ${w}: ${name} (${ids.length})\n`);
  if (!ids.length) { md.push('_No tests yet._'); continue; }
  if (w === 7) {
    const modes = new Map();
    for (const id of ids) { const m = defs.get(id).restartMode; if (!modes.has(m)) modes.set(m, []); modes.get(m).push(id); }
    md.push(table(['Restart mode', 'Tests', 'IDs'], [...modes.entries()].map(([m, list]) => [`\`${cell(m)}\``, String(list.length), compact(list)])));
    continue;
  }
  const alone = ids.filter((id) => defs.get(id)?.lane === 'alone');
  const own = ids.filter((id) => defs.get(id)?.lane === 'own-account');
  const side = ids.filter((id) => !alone.includes(id) && !own.includes(id));
  const rows = side.length || (!own.length && !alone.length) ? [['side by side', String(side.length), compact(side)]] : [];
  if (own.length) rows.push(['own account (keeps one lane)', String(own.length), compact(own)]);
  if (alone.length) rows.push(['alone, one by one', String(alone.length), compact(alone)]);
  md.push(table(['How', 'Tests', 'IDs'], rows));
  const later = ids.filter((id) => depsOf(id).some((d) => listIds.has(d) && waveOf(listed.find((c) => c.id === d)) > w));
  if (later.length) md.push(`\nNote: ${later.map((id) => `${id} depends on ${depsOf(id).join(', ')}`).join('; ')} — a test it needs is in a later wave.`);
}

// 3. All tests
md.push('\n## 3. All tests\n');
md.push(table(['ID', 'Name', 'Group', 'Status', 'Reason / error', 'Problem is at', 'Bug', 'Depends on', 'Blocked because'], listed.map((c) => {
  const bs = bugsOf(c.id);
  return [
    c.id, cell(c.title, 90), c.group, `**${statusOf(c.id)}**${timerMark(c.id) ? ` · ${timerMark(c.id)}` : ''}`, cell(reasonOf(c.id), 220),
    bs.length ? cell([...new Set(bs.map((b) => b.owner || '?'))].join(', ')) : '—',
    bs.length ? bs.map((b) => b.id).join(', ') : '—',
    depsOf(c.id).length ? depsOf(c.id).join(', ') : '—',
    cell(blockedBecause(c.id)),
  ];
})));

// 4. Bugs
md.push('\n## 4. Bugs\n');
const OWNER_ORDER = (o) => { const i = OWNERS.indexOf(o); return i < 0 ? OWNERS.length : i; };
const bugCounts = OWNERS.map((o) => [o, bugs.filter((b) => b.owner === o).length]).filter(([, n]) => n);
md.push(`By owner: ${bugCounts.map(([o, n]) => `${o} ${n}`).join(' · ') || '—'}${bugs.some((b) => !OWNERS.includes(b.owner)) ? ` · other ${bugs.filter((b) => !OWNERS.includes(b.owner)).length}` : ''}. "Sure?" says how sure the owner is; "not sure" is never a fact.\n`);
const listOf = (v) => (Array.isArray(v) ? v.join(' · ') : v || '');
md.push(table(['ID', 'Title', 'Owner', 'Sure?', 'Where', 'Details', 'Fix needed', 'Tests', 'Blocks / depends on', 'Status'], [...bugs].sort((a, b) => OWNER_ORDER(a.owner) - OWNER_ORDER(b.owner)).map((b) => [
  cell(b.id), cell(b.title, 120), cell(b.owner), cell(b.confidence, 120), cell(b.where, 300), cell(b.details, 600), cell(b.fix_needed, 400), cell(compact(b.tests || []), 400),
  cell([listOf(b.blocked), (b.depends || []).length ? `depends on ${listOf(b.depends)}` : ''].filter(Boolean).join(' · '), 300), `**${cell(b.status || 'open')}**`,
])));
// Results keep coming in: tests that do not pass and are not explained by any bug entry (block waits excluded).
const unexplained = listed.filter((c) => {
  const s = statusOf(c.id);
  if (s === 'PASS' || bugsOf(c.id).length) return false;
  if (s === 'NOT RUN' && (!latest.has(c.id) || /^waits for the|^needs |^manual test|^stopped|^waits for your yes/.test(blockedBecause(c.id)))) return false;
  return true;
});
md.push(`\n### Not passing, no bug entry yet (${unexplained.length})\n`);
md.push(unexplained.length ? `Add these to \`tracking/bugs.json\` (or to an existing entry's tests).\n\n${table(['ID', 'Status', 'Reason'], unexplained.map((c) => [c.id, statusOf(c.id), cell(reasonOf(c.id), 220)]))}` : '_None: every FAIL / NOT POSSIBLE / NOT RUN test has a bug entry or waits for a later block._');
for (const b of bugs) {
  md.push(`\n### ${cell(b.id)} history\n`);
  const h = (Array.isArray(b.history) ? b.history : []).filter((x) => x && typeof x === 'object').sort((x, y) => (timeOf(x.at) || 0) - (timeOf(y.at) || 0));
  md.push(h.length ? h.map((x) => `- ${when(timeOf(x.at))} IST: ${cell(x.note, 600)}`).join('\n') : '_No history yet._');
}

// 5. NOT RUN tracking
md.push('\n## 5. NOT RUN tracking\n');
const notRun = listed.filter((c) => statusOf(c.id) === 'NOT RUN');
md.push(`${notRun.length} of ${listed.length} tests are NOT RUN.\n`);
md.push(table(['ID', 'Name', 'Why not run', 'Blocked by (test not passing)', 'Wave'], notRun.map((c) => [
  c.id, cell(c.title, 90), cell(!latest.has(c.id) && blockedBecause(c.id) ? `${reasonOf(c.id)} (${blockedBecause(c.id)})` : reasonOf(c.id), 220),
  notPassing(c.id).length ? notPassing(c.id).join(', ') : '—', String(waveOf(c)),
])));

// 6. Hourly job run early (timer tool)
md.push('\n## 6. Hourly job run early (timer tool)\n');
md.push('`tools/run-timer-now.mjs` (user\'s yes, test copy only) runs meepzo-be\'s own hourly wait-expiry job (`automation-run-wait-expiry-hourly`, cron "0 * * * *") at once by promoting its next delayed run in BullMQ, so time-jump tests do not wait up to an hour. meepzo-be\'s worker and code are unchanged. Each early run uses up one future hh:00 slot; the normal schedule goes on from the slot after it. Read from `test-run-2026-12-14/timer-log.jsonl`. Tests that used it carry the mark "timer" in section 3 ("older run": an earlier run of the test used it; "result not in yet": the run that used it has not finished).\n');
if (!timerRuns.length) {
  md.push('_No early runs yet._');
} else {
  const tIds = (ids) => (ids.length ? compact(ids) : '—');
  md.push(table(['#', 'Ran at (IST)', 'Slot it moved (normal time, IST)', 'Job end', 'Runs scanned / cancelled / orgs failed', 'Next normal run (IST)', 'Tests that used it (waiting)', 'In setup then (got a later run)'], timerRuns.map((x, i) => {
    const r = x.result && typeof x.result === 'object' ? x.result : null;
    return [
      String(i + 1), when(x.atMs), x.planned ? `${when(timeOf(x.planned))} (${new Date(timeOf(x.planned)).toISOString().slice(11, 16)} UTC)` : '—', cell(x.end, 80),
      r ? `${r.scanned ?? '—'} / ${r.cancelled ?? '—'} / ${r.failedOrganizationCount ?? '—'}` : '—',
      x.next ? when(timeOf(x.next)) : '**none (schedule may be broken)**', tIds(x.waiting), tIds(x.setup),
    ];
  })));
  const last = timerRuns[timerRuns.length - 1];
  md.push(`\n${plural(timerRuns.length, 'early run')} from ${when(timerRuns[0].atMs)} to ${when(last.atMs)} IST. Next normal hourly run now: ${last.next ? `**${when(timeOf(last.next))} IST**` : '**none — STOP: the hourly schedule may be broken, do not use the tool again**'} (a test-copy restart re-adds the scheduler; check the delayed set after it).`);
  md.push('\n### Tests that used it\n');
  const S1 = (e) => (e ? STATUS[e.result] || String(e.result).toUpperCase() : '—');
  md.push(table(['Test', 'Name', 'Early run(s)', 'Result of the run that used it', 'Status now', 'Mark'], [...timerUses.keys()].sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).map((id) => {
    const uses = timerUses.get(id);
    return [
      id, cell(listed.find((c) => c.id === id)?.title || '(not in the list)', 80), uses.map((u) => `#${u.n}`).join(', '),
      uses.map((u) => (u.covering ? `${S1(u.covering)} (${when(u.covering.startedAt)})` : 'no result yet')).filter((v, i, a) => a.indexOf(v) === i).join(' · '),
      statusOf(id), timerMark(id) || '—',
    ];
  })));
}

// 7. Fix history and retest results
md.push('\n## 7. Fix history and retest results\n');
const fixRows = bugs.flatMap((b) => (Array.isArray(b.history) ? b.history : []).filter((x) => x && typeof x === 'object').map((x) => ({ at: timeOf(x.at), bug: b.id, status: b.status || 'open', note: x.note })))
  .sort((a, b) => (a.at || 0) - (b.at || 0));
md.push('### Fixes (from bugs.json)\n');
md.push(table(['Time (IST)', 'Bug', 'Bug status now', 'What happened'], fixRows.map((r) => [when(r.at), cell(r.bug), cell(r.status), cell(r.note, 500)])));
md.push('\n### Test cycles (from runs.jsonl)\n');
const firstAfter = (id, at) => executions.find((e) => e.caseId === id && e.startedAt >= at) || null;
const lastBefore = (id, at) => [...executions].reverse().find((e) => e.caseId === id && e.startedAt < at) || null;
const S = (e) => (e ? STATUS[e.result] || String(e.result).toUpperCase() : '—');
md.push(table(['Cycle', 'When (IST)', 'Kind', 'Tests', 'Results so far', 'Note'], cycles.map((c) => {
  const at = timeOf(c.at);
  const ids = Array.isArray(c.ids) ? c.ids : [];
  const k = {};
  for (const id of ids) { const r = S(firstAfter(id, at || 0)); k[r] = (k[r] || 0) + 1; }
  return [cell(c.cycle), when(at), cell(c.kind), String(ids.length), Object.entries(k).map(([s, n]) => `${n} ${s === '—' ? 'no result yet' : s}`).join(', ') || '—', cell(c.note, 300)];
})));
for (const c of cycles.filter((x) => x.kind === 'retest')) {
  const at = timeOf(c.at) || 0;
  md.push(`\n#### Retest cycle ${cell(c.cycle)} (${when(at)} IST)\n`);
  md.push(table(['Test', 'Before', 'After the retest', 'Bug'], (c.ids || []).map((id) => [
    id, S(lastBefore(id, at)), S(firstAfter(id, at)), bugsOf(id).map((b) => `${b.id} (${b.status || 'open'})`).join(', ') || '—',
  ])));
}

// 8. Execution history
md.push('\n## 8. Execution history\n');
md.push(`Every run of every test, oldest first (${executions.length}). Kept in \`tracking/executions.jsonl\`, so no run is ever dropped.\n`);
md.push(table(['#', 'Started (IST)', 'ID', 'Result', 'Checks failed', 'Took', 'Lane', 'Reason', 'Report file'], executions.map((e, i) => [
  String(i + 1), when(e.startedAt), e.caseId, S(e), e.checks != null ? `${e.failedChecks ?? 0}/${e.checks}` : '—',
  e.endedAt && e.startedAt ? `${Math.round((e.endedAt - e.startedAt) / 1000)} s` : '—', e.lane != null ? cell(`${e.lane}${e.account ? ` (${e.account})` : ''}`) : '—',
  cell(e.reason, 200), cell(e.file || e.runId || '—', 60),
])));

// Notes
const notes = [...warnings, ...defErrors.map((e) => `case file ${e.file}${e.id ? ` (${e.id})` : ''}: ${e.error}`)];
if (notes.length) {
  md.push('\n## Notes\n');
  md.push(notes.map((n) => `- ${cell(n, 400)}`).join('\n'));
}

fs.writeFileSync(OUT, `${md.join('\n')}\n`);
console.log(`wrote ${OUT}: ${listed.length} tests · ${STATUS_ORDER.map((s) => `${s} ${all[s] || 0}`).join(' · ')} · ${bugs.length} bugs · ${cycles.length} cycles · ${executions.length} runs (${fresh.length} new) · ${defs.size} case files · ${timerRuns.length} timer runs (${timerUses.size} tests) · ${unexplained.length} not passing with no bug entry`);
if (notes.length) console.log(`${plural(notes.length, 'note')} (see the end of the file)`);
process.exit(0);
