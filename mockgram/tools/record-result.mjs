#!/usr/bin/env node
// Records the results of a Mockgram test run, while a person or an AI agent does the tests by hand.
// Each run is one folder: mockgram/report/runs/<run-id>/ with run.json and one <TEST-ID>.json per test.
// The report page is built from it: node mockgram/report/build.mjs (see mockgram/report/README.md).
//
//   node mockgram/tools/record-result.mjs start "<title>"
//   node mockgram/tools/record-result.mjs begin <TEST-ID> [--account <username>]
//   node mockgram/tools/record-result.mjs done <TEST-ID> <pass|fail|not_possible|not_run>
//        --checks '[{"check":"…","happened":"…","ok":true}]' | --checks-file <path>  [--note "<text>"]
//   node mockgram/tools/record-result.mjs end
//   node mockgram/tools/record-result.mjs step <TEST-ID> "<what the test did>"   (optional: a "test step" box in the flow)
// Every command takes --run <run-id> (default: the run in runs/current).
// Env: RUNS_DIR (another runs folder, for testing) · MOCKGRAM_URL (default: FAKE_URL / FAKE_PORT, mockgram/.env,
//      mockgram/setup/kit.env, else http://localhost:4010). Only GET requests are sent to Mockgram.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readTests } from '../report/parse-tests.mjs';
import { trimCall } from '../report/flow.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MOCKGRAM_DIR = path.join(HERE, '..');
const RUNS_DIR = path.resolve(process.env.RUNS_DIR || path.join(MOCKGRAM_DIR, 'report', 'runs'));
const RESULTS = ['pass', 'fail', 'not_possible', 'not_run'];
const PAGE = Math.min(Number(process.env.CALLS_PAGE) || 1000, 1000); // Mockgram's biggest page of /test/calls (CALLS_PAGE: smaller, for testing)

function stop(message) {
  console.error(`record-result: ${message}`);
  process.exit(1);
}

/* ---------------- arguments ---------------- */

const FLAGS = { '--run': 'run', '--account': 'account', '--checks': 'checks', '--checks-file': 'checksFile', '--note': 'note' };
function parseArgs(argv) {
  const pos = [];
  const opt = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    const eq = a.startsWith('--') ? a.indexOf('=') : -1;
    const name = eq > 0 ? a.slice(0, eq) : a;
    if (name.startsWith('--')) {
      if (!FLAGS[name]) stop(`unknown option ${name}. Options: ${Object.keys(FLAGS).join(', ')}`);
      const value = eq > 0 ? a.slice(eq + 1) : argv[(i += 1)];
      if (value === undefined) stop(`${name} needs a value`);
      opt[FLAGS[name]] = value;
    } else pos.push(a);
  }
  return { pos, opt };
}

/* ---------------- where Mockgram is (read only: mockgram/.env is never made or changed here) ---------------- */

function readEnvFile(file) {
  if (!fs.existsSync(file)) return {};
  const out = {};
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^\s*(?:export\s+)?([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^"(.*)"$/, '$1');
  }
  return out;
}
function mockgramUrl() {
  const e = process.env;
  if (e.MOCKGRAM_URL) return e.MOCKGRAM_URL.replace(/\/$/, '');
  if (e.FAKE_URL) return e.FAKE_URL.replace(/\/$/, '');
  if (e.FAKE_PORT) return `http://localhost:${e.FAKE_PORT}`;
  const file = readEnvFile(path.join(MOCKGRAM_DIR, '.env'));
  if (file.FAKE_PORT) return `http://localhost:${file.FAKE_PORT}`;
  const kit = readEnvFile(path.join(MOCKGRAM_DIR, 'setup', 'kit.env'));
  if (kit.FAKE_PORT) return `http://localhost:${kit.FAKE_PORT}`;
  return 'http://localhost:4010';
}
const MOCKGRAM = mockgramUrl();

async function get(pathAndQuery) {
  let res;
  try {
    res = await fetch(`${MOCKGRAM}${pathAndQuery}`, { signal: AbortSignal.timeout(30_000) });
  } catch (e) {
    stop(`Mockgram does not answer at ${MOCKGRAM} (${e.cause?.code || e.message}). Start the kit (bash mockgram/setup/start.sh) or set MOCKGRAM_URL.`);
  }
  const text = await res.text();
  let body;
  try { body = JSON.parse(text); } catch { body = null; }
  if (!res.ok) stop(`Mockgram answered ${res.status} to GET ${pathAndQuery}: ${body?.error?.message || body?.error || text.slice(0, 200)}`);
  return body;
}
const q = (params) => `?${new URLSearchParams(Object.entries(params).filter(([, v]) => v != null && v !== '').map(([k, v]) => [k, String(v)]))}`;

/** The fake account to read: the one asked for (it must exist), else the one Mockgram shows now. */
async function pickAccount(want) {
  const r = await get('/test/accounts');
  const names = (r?.accounts || []).map((a) => a.username);
  if (!want) return r?.active || names[0] || null;
  const clean = String(want).replace(/^@/, '');
  if (!names.includes(clean)) stop(`no fake account @${clean} in Mockgram (${MOCKGRAM}). Accounts: ${names.join(', ') || 'none'}`);
  return clean;
}

/**
 * Every call of one account with an id above `since`, oldest first. Mockgram's /test/calls gives the NEWEST
 * `limit` calls above `since`, so when a page is full the older calls in between are read trip by trip
 * (?trip= pages from old to new). Calls that still cannot be read are counted in `missing`.
 */
async function callsSince(account, since, sinceTrip) {
  const top = (await get(`/test/calls${q({ since, limit: PAGE, account })}`)).calls || [];
  if (top.length < PAGE) return { calls: top, missing: 0 };
  const lowest = top[0].id;
  const older = new Map();
  const lastTrip = top[0].trip_id ?? sinceTrip;
  if (lastTrip - sinceTrip > 50_000) return { calls: top, missing: lowest - since - 1 };
  for (let trip = sinceTrip || 1; trip <= lastTrip; trip += 1) {
    let from = since;
    for (;;) {
      const page = (await get(`/test/calls${q({ trip, since: from, limit: PAGE, account })}`)).calls || [];
      for (const c of page) if (c.id < lowest) older.set(c.id, c);
      if (page.length < PAGE || page[page.length - 1].id >= lowest) break;
      from = page[page.length - 1].id;
    }
  }
  const calls = [...[...older.values()].sort((a, b) => a.id - b.id), ...top];
  return { calls, missing: Math.max(0, lowest - since - 1 - older.size) };
}

/* ---------------- the run folder ---------------- */

const now = () => new Date().toISOString();
const readJson = (file) => JSON.parse(fs.readFileSync(file, 'utf8'));
function writeJson(file, value) {
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(value, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

function runIdOf(opt) {
  if (opt.run) return opt.run;
  const cur = path.join(RUNS_DIR, 'current');
  if (!fs.existsSync(cur)) stop(`no current run in ${RUNS_DIR}. Start one: node mockgram/tools/record-result.mjs start "<title>"`);
  return fs.readFileSync(cur, 'utf8').trim();
}
function runDir(opt) {
  const id = runIdOf(opt);
  if (!/^[\w.-]+$/.test(id)) stop(`bad run id "${id}"`);
  const dir = path.join(RUNS_DIR, id);
  if (!fs.existsSync(path.join(dir, 'run.json'))) stop(`run ${id} not found (no ${path.join(dir, 'run.json')})`);
  return dir;
}

/** Tests may be recorded side by side: run.json changes one at a time (a lock folder, freed after 30 s). */
async function withLock(dir, fn) {
  const lock = path.join(dir, '.lock');
  for (let i = 0; ; i += 1) {
    try { fs.mkdirSync(lock); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 30_000) fs.rmSync(lock, { recursive: true, force: true }); } catch { /* gone */ }
      if (i > 200) stop(`run.json is locked (${lock}). If no other record-result is running, delete that folder.`);
      await new Promise((r) => setTimeout(r, 50));
    }
  }
  try { return await fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}
async function updateRun(dir, change) {
  return withLock(dir, () => {
    const file = path.join(dir, 'run.json');
    const run = readJson(file);
    change(run);
    run.updatedAt = now();
    writeJson(file, run);
    return run;
  });
}

let tests = null;
function knownTest(raw) {
  const id = String(raw || '').toUpperCase();
  if (!/^S-[A-Z]+-\d+$/.test(id)) stop(`"${raw}" is not a test id (like S-HOOK-01)`);
  tests ??= readTests().tests;
  if (!tests.some((t) => t.id === id)) stop(`${id} is not in mockgram/test-cases/INSTAGRAM-TESTS.md`);
  return id;
}

/* ---------------- commands ---------------- */

async function start(pos, opt) {
  const title = pos.join(' ').trim();
  if (!title) stop('start needs a title: start "<title>"');
  if (opt.run && !/^[\w.-]+$/.test(opt.run)) stop(`bad run id "${opt.run}" (letters, digits, - _ . only)`);
  fs.mkdirSync(RUNS_DIR, { recursive: true });
  const d = new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  // The run id is the start time (2026-12-26-1430), or --run <id>; a second run in the same minute gets -2, -3, …
  const base = opt.run || `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}-${p2(d.getHours())}${p2(d.getMinutes())}`;
  let id = base;
  for (let n = 2; ; n += 1) {
    try { fs.mkdirSync(path.join(RUNS_DIR, id)); break; } catch (e) {
      if (e.code !== 'EEXIST') throw e;
      if (opt.run) stop(`run ${opt.run} already exists in ${RUNS_DIR}`);
      id = `${base}-${n}`;
    }
  }
  const t = now();
  writeJson(path.join(RUNS_DIR, id, 'run.json'), { id, title, startedAt: t, running: true, updatedAt: t, runningNow: null, endedAt: null });
  fs.writeFileSync(path.join(RUNS_DIR, 'current'), `${id}\n`);
  console.log(id);
}

async function begin(pos, opt) {
  const id = knownTest(pos[0]);
  const dir = runDir(opt);
  const account = await pickAccount(opt.account);
  const newest = ((await get(`/test/calls${q({ limit: 1, account })}`)).calls || [])[0];
  const trip = ((await get(`/test/trips${q({ limit: 1, account })}`)).trips || [])[0];
  const rec = { id, state: 'running', startedAt: now(), account, mockgram: MOCKGRAM, sinceCallId: newest ? newest.id : 0, sinceTripId: trip ? trip.id : newest?.trip_id ?? 0, steps: [] };
  writeJson(path.join(dir, `${id}.json`), rec);
  const run = await updateRun(dir, (r) => {
    if (!r.running) { r.running = true; r.endedAt = null; console.error(`note: run ${r.id} was ended; it is open again`); }
    r.runningNow = [...new Set([...(r.runningNow || []), id])];
  });
  console.log(`${id} running in ${run.id} · account @${account} · calls after #${rec.sinceCallId}`);
}

function readChecks(opt) {
  if (opt.checks && opt.checksFile) stop('give --checks or --checks-file, not both');
  let text = opt.checks;
  if (opt.checksFile) {
    if (!fs.existsSync(opt.checksFile)) stop(`checks file not found: ${opt.checksFile}`);
    text = fs.readFileSync(opt.checksFile, 'utf8');
  }
  if (text == null) return null;
  let list;
  try { list = JSON.parse(text); } catch (e) { stop(`--checks is not valid JSON (${e.message})`); }
  if (!Array.isArray(list)) stop('--checks must be a JSON array: [{"check":"…","happened":"…","ok":true}]');
  return list.map((k, i) => {
    if (!k || typeof k !== 'object') stop(`check ${i + 1} is not an object`);
    if (typeof k.check !== 'string' || !k.check.trim()) stop(`check ${i + 1} has no "check" text`);
    if (typeof k.ok !== 'boolean') stop(`check ${i + 1} needs "ok": true or false`);
    return { check: k.check.trim(), happened: String(k.happened ?? '').trim(), ok: k.ok };
  });
}

async function done(pos, opt) {
  const id = knownTest(pos[0]);
  const result = String(pos[1] || '').toLowerCase();
  if (!RESULTS.includes(result)) stop(`result must be one of: ${RESULTS.join(', ')} (got "${pos[1] ?? ''}")`);
  const checks = readChecks(opt) ?? [];
  if (['pass', 'fail'].includes(result) && !checks.length) stop(`${result} needs --checks (or --checks-file) with at least one check`);
  const bad = checks.filter((k) => !k.ok);
  if (result === 'pass' && bad.length) stop(`can't record pass: ${bad.length} check(s) have "ok": false (first: "${bad[0].check}"). Record fail, or fix the checks.`);
  if (result === 'fail' && !bad.length) console.error('note: result fail, but every check has "ok": true');
  const dir = runDir(opt);
  const file = path.join(dir, `${id}.json`);
  const old = fs.existsSync(file) ? readJson(file) : null;
  if (old?.state === 'done') stop(`${id} is already done in this run (${old.result}). To run it again: begin ${id} first.`);
  if (!old && ['pass', 'fail'].includes(result)) stop(`${id} was not begun in this run. Run "begin ${id}" before the test, then "done".`);
  const finishedAt = now();
  const rec = old || { id, startedAt: finishedAt, account: null, mockgram: MOCKGRAM, sinceCallId: null, steps: [] };
  let flow = [];
  let missing = 0;
  if (old) {
    const got = await callsSince(rec.account, rec.sinceCallId, rec.sinceTripId ?? 0);
    flow = got.calls.map(trimCall);
    missing = got.missing;
  }
  Object.assign(rec, {
    state: 'done',
    result,
    finishedAt,
    took: Math.round((Date.parse(finishedAt) - Date.parse(rec.startedAt)) / 1000),
    checks,
    note: opt.note ? String(opt.note).trim() : '',
    lastCallId: flow.length ? flow[flow.length - 1].id : rec.sinceCallId,
    missingCalls: missing,
    flow,
  });
  writeJson(file, rec);
  await updateRun(dir, (r) => {
    const left = (r.runningNow || []).filter((x) => x !== id);
    r.runningNow = left.length ? left : null;
  });
  const passed = checks.filter((k) => k.ok).length;
  console.log(`${id} ${result} · ${passed} of ${checks.length} checks ok · ${flow.length} calls in the flow${missing ? ` · ${missing} calls could not be read` : ''}`);
}

async function step(pos, opt) {
  const id = knownTest(pos[0]);
  const text = pos.slice(1).join(' ').trim();
  if (!text) stop('step needs a text: step <TEST-ID> "<what the test did>"');
  const dir = runDir(opt);
  const file = path.join(dir, `${id}.json`);
  if (!fs.existsSync(file) || readJson(file).state !== 'running') stop(`${id} is not running in this run. Run "begin ${id}" first.`);
  await withLock(dir, () => {
    const rec = readJson(file);
    rec.steps = [...(rec.steps || []), { at: now(), text }];
    writeJson(file, rec);
  });
  console.log(`${id}: step saved`);
}

async function end(pos, opt) {
  const dir = runDir(opt);
  const run = await updateRun(dir, (r) => {
    r.running = false;
    r.runningNow = null;
    r.endedAt = now();
  });
  const still = fs.readdirSync(dir).filter((f) => /^S-[A-Z]+-\d+\.json$/.test(f)).map((f) => readJson(path.join(dir, f))).filter((x) => x.state === 'running').map((x) => x.id);
  if (still.length) console.error(`note: begun but not done (shown as not run yet): ${still.join(', ')}`);
  console.log(`${run.id} ended`);
}

const COMMANDS = { start, begin, done, end, step };
const [command, ...rest] = process.argv.slice(2);
if (!COMMANDS[command]) {
  stop(`${command ? `unknown command "${command}". ` : ''}Commands: start "<title>" · begin <TEST-ID> [--account <username>] · done <TEST-ID> <${RESULTS.join('|')}> --checks '<json>' [--note "<text>"] · end · step <TEST-ID> "<text>"`);
}
const { pos, opt } = parseArgs(rest);
await COMMANDS[command](pos, opt);
