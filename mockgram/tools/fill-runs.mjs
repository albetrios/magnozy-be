// Rebuilds tracking/runs.jsonl (the test cycles that tools/tracking.mjs shows) from the result histories.
// 14 Dec 2026, flow test run. Read only, except tracking/runs.jsonl (written atomically).
//
// Shape (the one tracking.mjs reads): one line per test cycle { cycle, at, kind, ids, note } plus
//   batch   the fake case runner's batch id (card.batchId), or null when a run has none
//   runs    every run of that cycle: { id, at, result, reason, lane, file }   (reason cut to 160 characters)
//   source  "fill-runs" (lines without it were written by hand: they are kept as they are)
// One cycle = one batch of the case runner. A batch that has both first runs and re-runs becomes two lines:
// "<batch>" (kind "first run") and "<batch> retest" (kind "retest", so tracking.mjs shows Before / After).
// Runs come only from what is on disk: run files <time>-<runId>.json, index.json and tracking/executions.jsonl
// (runs seen earlier). Nothing is invented: a run with no batch id goes into the cycle "no batch id".
// Only the listed tests (SINGLE-TEST-CASES.md minus test-run-2026-12-14/removed.json).
//
// Run: node mockgram/tools/fill-runs.mjs        (env CASES_DIR / TRACKING_DIR as in tracking.mjs)
//      add --dry-run to only print what it would write.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TI = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const CASES_DIR = path.resolve(process.env.CASES_DIR || process.env.TI_CASES_DIR || path.join(TI, 'reports', 'cases'));
const TRACK_DIR = path.resolve(process.env.TRACKING_DIR || path.join(TI, 'tracking'));
const RUNS = path.join(TRACK_DIR, 'runs.jsonl');
const EXEC = path.join(TRACK_DIR, 'executions.jsonl');
const DRY = process.argv.includes('--dry-run');
const SOURCE = 'fill-runs';
const RUN_FILE = /^\d{4}-\d\d-\d\d_\d\d-\d\d-\d\d-[\w-]+\.json$/;

const readJson = (p, fallback) => { try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch { return fallback; } };
const iso = (ms) => (ms ? new Date(ms).toISOString() : null);
const ist = (ms) => new Date(ms + 330 * 60_000).toISOString().slice(11, 16);
const short = (s, n = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
const warnings = [];

// The listed tests.
const { readCaseLists } = await import('../lib/case-lists.js');
const removedPath = path.join(TI, '..', 'test-run-2026-12-14', 'removed.json');
const removedIds = new Set(readJson(removedPath, {})?.ids || []);
const listIds = new Set(readCaseLists().filter((c) => c.list === 'single' && !removedIds.has(c.id)).map((c) => c.id));
if (!listIds.size) { console.error('STOP: SINGLE-TEST-CASES.md has no tests.'); process.exit(1); }

// Every run on disk (same key as tracking.mjs: caseId | runId or file or startedAt).
const runs = new Map();
const keyOf = (e) => `${e.id}|${e.runId || e.file || e.startedAt}`;
const put = (e, overwrite) => {
  if (!e.id || !e.startedAt || !listIds.has(e.id)) return;
  const k = keyOf(e);
  if (runs.has(k) && !overwrite) return;
  runs.set(k, e);
};
for (const id of fs.existsSync(CASES_DIR) ? fs.readdirSync(CASES_DIR) : []) {
  if (!listIds.has(id)) continue;
  const dir = path.join(CASES_DIR, id);
  if (!fs.statSync(dir).isDirectory()) continue;
  // 1. run files: the only place with the batch id
  for (const f of fs.readdirSync(dir)) {
    if (!RUN_FILE.test(f)) continue;
    const r = readJson(path.join(dir, f), null);
    if (!r?.card) { warnings.push(`${id}/${f} could not be read (left out)`); continue; }
    const c = r.card;
    put({ id, runId: c.runId || null, file: f, startedAt: c.startedAt, endedAt: c.endedAt || null, result: r.result, reason: r.reason || '', lane: c.lane ?? null, batch: c.batchId || null, lanes: c.parallelLanes ?? null }, true);
  }
  // 2. index.json rows whose run file is gone
  const idx = readJson(path.join(dir, 'index.json'), []);
  for (const x of Array.isArray(idx) ? idx : []) {
    put({ id, runId: x.runId || null, file: x.file || null, startedAt: x.startedAt, endedAt: x.endedAt || null, result: x.result, reason: x.reason || '', lane: x.lane ?? null, batch: null, lanes: null }, false);
  }
}
// 3. runs tracking.mjs saw earlier (kept even when a report folder dropped them)
if (fs.existsSync(EXEC)) {
  for (const line of fs.readFileSync(EXEC, 'utf8').split('\n')) {
    if (!line.trim()) continue;
    let x;
    try { x = JSON.parse(line); } catch { warnings.push('executions.jsonl has a broken line (left out)'); continue; }
    put({ id: x.caseId, runId: x.runId || null, file: x.file || null, startedAt: x.startedAt, endedAt: x.endedAt || null, result: x.result, reason: x.reason || '', lane: x.lane ?? null, batch: null, lanes: null }, false);
  }
}

// Cycles: one per batch, split into first runs and re-runs.
const all = [...runs.values()].sort((a, b) => a.startedAt - b.startedAt || a.id.localeCompare(b.id));
const seenBefore = new Set(); // tests that already had a run
const byBatch = new Map();
for (const e of all) {
  const b = e.batch || null;
  const k = b || 'no batch id';
  if (!byBatch.has(k)) byBatch.set(k, { batch: b, first: [], again: [] });
  (seenBefore.has(e.id) ? byBatch.get(k).again : byBatch.get(k).first).push(e);
  seenBefore.add(e.id);
}
const RESULT_WORD = { pass: 'pass', fail: 'fail', not_run: 'not run', not_possible: 'not possible' };
const countText = (list) => {
  const k = {};
  for (const e of list) k[RESULT_WORD[e.result] || e.result] = (k[RESULT_WORD[e.result] || e.result] || 0) + 1;
  return Object.entries(k).map(([w, n]) => `${n} ${w}`).join(', ');
};
const lines = [];
for (const [k, g] of byBatch) {
  for (const [part, list] of [['first run', g.first], ['retest', g.again]]) {
    if (!list.length) continue;
    const ids = [...new Set(list.map((e) => e.id))];
    const start = Math.min(...list.map((e) => e.startedAt));
    const end = Math.max(...list.map((e) => e.endedAt || e.startedAt));
    const lanes = [...new Set(list.map((e) => e.lanes).filter((x) => x != null))];
    const label = g.batch ? `batch ${g.batch}` : 'runs without a batch id';
    const note = `${label}: ${list.length} run${list.length === 1 ? '' : 's'} of ${ids.length} test${ids.length === 1 ? '' : 's'}`
      + `${part === 'retest' ? ' (each had an earlier run)' : ' (first run of each test)'}, ${ist(start)}–${ist(end)} IST`
      + `${lanes.length ? `, ${lanes.join('/')} lanes` : ''} · results: ${countText(list)}`;
    lines.push({
      cycle: part === 'retest' && g.first.length ? `${k} retest` : k,
      at: iso(start),
      kind: part,
      ids,
      note,
      batch: g.batch,
      runs: list.map((e) => ({ id: e.id, at: iso(e.startedAt), result: e.result, reason: short(e.reason), lane: e.lane, file: e.file || e.runId || null })),
      source: SOURCE,
    });
  }
}

// Lines written by hand (no source "fill-runs") are kept.
const kept = [];
if (fs.existsSync(RUNS)) {
  fs.readFileSync(RUNS, 'utf8').split('\n').forEach((line, i) => {
    if (!line.trim()) return;
    try {
      const c = JSON.parse(line);
      if (c?.source !== SOURCE) kept.push(c);
    } catch {
      warnings.push(`runs.jsonl line ${i + 1} is not valid JSON: kept as it is`);
      kept.push({ __raw: line });
    }
  });
}
const out = [...kept, ...lines].sort((a, b) => (Date.parse(a.at) || 0) - (Date.parse(b.at) || 0));
const text = out.map((c) => (c.__raw !== undefined ? c.__raw : JSON.stringify(c))).join('\n') + (out.length ? '\n' : '');

const nRetest = lines.filter((c) => c.kind === 'retest').length;
const summary = `${all.length} runs of ${new Set(all.map((e) => e.id)).size} tests · ${byBatch.size} batches → ${lines.length} cycles (${nRetest} retest) · ${kept.length} hand-written line(s) kept`;
if (DRY) {
  console.log(`dry run, would write ${RUNS}: ${summary}`);
} else {
  fs.mkdirSync(TRACK_DIR, { recursive: true });
  const tmp = `${RUNS}.tmp-${process.pid}`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, RUNS);
  console.log(`wrote ${RUNS}: ${summary}`);
}
if (warnings.length) console.log(`notes:\n- ${warnings.join('\n- ')}`);
