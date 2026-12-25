import fs from 'node:fs';
import path from 'node:path';
// Reads one .md list into JSON for the page: groups, cases, the SF grid, bugs, "what the fake learned",
// "still blocked", and the latest result of every case from reports/cases/<ID>/latest.json.
// It also checks the "Quick count" table against the cases it found, and stops with an error if they differ.
// Usage: node parse.mjs <list.md> <out.json> [reports/cases dir]
const [, , src, out, repArg] = process.argv;
const REPORTS = repArg || process.env.TI_CASES_DIR || path.join(path.dirname(src), 'reports', 'cases');
const lines = fs.readFileSync(src, 'utf8').split('\n');
const statusOf = s => /run-tests|✅ RT/.test(s) ? 'rt' : s.includes('✅') ? 'done' : s.includes('🟢') ? 'ready' : s.includes('🔴') ? 'build' : 'check';
const groups = [], bugs = [], learn = [], blocked = [];
let g = null, c = null, mode = null;
for (const raw of lines) {
  const line = raw.trimEnd(); let m;
  if ((m = line.match(/^## ([A-Z]{1,2})\. (.+)$/))) { g = { id: m[1], name: m[2], intro: '', cases: [] }; groups.push(g); c = null; mode = 'group'; continue; }
  if (line.startsWith('## Known bugs')) { mode = 'bugs'; g = null; continue; }
  if (/^## What the fake (must )?learn/.test(line)) { mode = 'learn'; g = null; continue; }
  if (line.startsWith('## Still blocked')) { mode = 'blocked'; g = null; continue; }
  if (line.startsWith('## ')) { mode = null; g = null; continue; }
  if (mode === 'group') {
    // a case heading: "### TS-16. Title" (single) or "### TB-1. Title" (bulk)
    if ((m = line.match(/^### (T[SB]-\d+)\. (.+)$/))) { c = { id: m[1], title: m[2], status: 'check', fields: {}, text: '' }; g.cases.push(c); continue; }
    if (line.startsWith('### ')) { c = null; continue; }
    if (g.id === 'SF') {
      g.matrix ??= { paths: [], rows: [], notes: [] };
      if ((m = line.match(/^\| (\d\d) \| (.+?) \| (.+?) \|$/))) { g.matrix.paths.push({ n: m[1], what: m[2], expect: m[3] }); continue; }
      // a grid row: | Way | CODE | TS-64 ✅ ON | TS-65 🟢 | … |  (each cell starts with its case id)
      if ((m = line.match(/^\| ([^|]+?) \| ([A-Z]{1,2}) \| (.+) \|$/))) {
        const cells = m[3].split('|').map(s => s.trim());
        g.matrix.rows.push({ name: m[1], code: m[2], ids: cells.map(s => (s.match(/^(T[SB]-\d+)\b/) || [])[1] || null), cells: cells.map(statusOf) });
        continue;
      }
      if ((m = line.match(/^- \*\*(.+?)\*\* ?(.+)$/))) { g.matrix.notes.push({ k: m[1].replace(/:$/, ''), v: m[2] }); continue; }
      if (line && !line.startsWith('|') && !line.startsWith('---') && !line.startsWith('```')) g.intro += (g.intro ? ' ' : '') + line;
      continue;
    }
    if (c && (m = line.match(/^- \*\*(\w+):\*\* (.+)$/))) {
      const k = m[1].toLowerCase(); c.fields[k] = m[2];
      if (k === 'status') { c.status = statusOf(m[2]); c.fields.status = m[2].replace(/^(✅ RT|✅ ON|✅|🟢|🔴)\s*/, ''); }
      continue;
    }
    if (line && !line.startsWith('---') && !line.startsWith('#')) {
      if (c) c.text += (c.text ? ' ' : '') + line; else g.intro += (g.intro ? ' ' : '') + line;
    }
    continue;
  }
  if (mode === 'bugs' && (m = line.match(/^\| (\d+) \| (.+?) \| (.+?) \|$/))) { bugs.push({ n: +m[1], bug: m[2], where: m[3] }); continue; }
  if ((mode === 'learn' || mode === 'blocked') && (m = line.match(/^\d+\. \*\*(.+?)\*\* (.+)$/))) {
    (mode === 'learn' ? learn : blocked).push({ name: m[1].replace(/:$/, ''), text: m[2] });
    continue;
  }
}

/* ---------- Latest results (reports/cases/<ID>/latest.json). No report = "never run". ---------- */
const short = (s, n) => { s = String(s ?? '').replace(/\s+/g, ' ').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
function resultOf(id) {
  const file = path.join(REPORTS, id, 'latest.json');
  if (!fs.existsSync(file)) return null;
  try {
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    const card = r.card || {};
    const checks = Array.isArray(r.checks) ? r.checks : [];
    return {
      result: ['pass', 'fail', 'not_possible', 'not_run'].includes(r.result) ? r.result : 'not_run',
      at: card.endedAt || card.startedAt || null,
      mode: card.mode || null,
      runner: card.runner || null,
      account: card.account || null,
      checks: checks.length,
      passed: checks.filter(x => x.pass).length,
      reason: short(r.reason, 240),
      firstFail: short((checks.find(x => !x.pass) || {}).expect, 160),
      webhooks: (r.webhooks || []).length,
      calls: (r.metaCalls || []).length,
      file: r.file || null,
    };
  } catch (e) {
    return { result: 'not_run', at: null, checks: 0, passed: 0, reason: `Could not read the report: ${short(e.message, 120)}` };
  }
}
/* ---------- PRO tests and the proof (v2 pages: TI_PROOF=1) ---------- */
// PRO tests: cases that need the email and phone steps (needs 'pro_plan' in lib/cases). The demo team has them on
// through an entitlement override, so an old "Needs your yes: … PRO plan" result is out of date: show "run again".
let PRO = new Set();
try {
  const { loadCases } = await import(new URL('../../lib/cases/index.js', import.meta.url));
  const { cases } = await loadCases();
  PRO = new Set(cases.filter(c => (c.needs || []).includes('pro_plan')).map(c => c.id));
} catch (e) { console.error('PRO list: could not load lib/cases:', e.message); }
const PROOF = process.env.TI_PROOF === '1';
// "Is this test right?" from the morning review (TI_REVIEW=<json>: { cases: { ID: { verdict, why, source } } }).
let REVIEW = {};
if (process.env.TI_REVIEW) { try { REVIEW = JSON.parse(fs.readFileSync(process.env.TI_REVIEW, 'utf8')).cases || {}; } catch (e) { console.error('review file:', e.message); } }
const cut = (s, n) => short(typeof s === 'string' ? s : JSON.stringify(s ?? ''), n);
function proofOf(id) {
  const file = path.join(REPORTS, id, 'latest.json');
  if (!fs.existsSync(file)) return null;
  try {
    const r = JSON.parse(fs.readFileSync(file, 'utf8'));
    const t0 = r.card?.startedAt || 0;
    const sec = at => (at && t0 ? `+${Math.max(0, Math.round((at - t0) / 1000))}s` : '');
    const wh = (r.webhooks || []).map(w => ({ at: w.at, t: sec(w.at), code: 'A2', what: cut(w.summary || w.kind, 70), st: w.status, bad: (w.failedChecks || []).length > 0 }));
    const mc = (r.metaCalls || []).map(c => ({ at: c.at, t: sec(c.at), code: c.code || c.method, what: cut(c.text || c.path, 70), st: c.status, bad: (c.failedChecks || []).length > 0 }));
    const all = [...wh, ...mc].sort((a, b) => a.at - b.at);
    const timeline = all.length > 16 ? [...all.slice(0, 12), { gap: all.length - 16 }, ...all.slice(-4)] : all;
    const chat = (r.chat || []).slice(-10).map(m => ({ from: m.from, text: cut(m.text, 90) }));
    const db = (r.db?.queries || []).map(q => {
      const rows = Array.isArray(q.rows) ? q.rows : [];
      const cols = rows[0] ? Object.keys(rows[0]).slice(0, 6) : [];
      return { label: cut(q.label, 90), n: rows.length, cols, rows: rows.slice(0, 3).map(x => cols.map(k => cut(x[k], 28))), err: q.error ? cut(q.error, 120) : null };
    });
    return {
      checks: (r.checks || []).map(c => ({ e: cut(c.expect, 140), g: cut(c.got, 80), p: !!c.pass })),
      timeline, chat, db,
      steps: (r.card?.steps || []).slice(0, 8).map(x => cut(x, 120)),
      sql: cut(r.checkYourself?.sql, 900),
      ids: r.checkYourself?.ids ? cut(r.checkYourself.ids, 200) : '',
      note: cut(r.note, 300),
      lane: r.card?.lane ?? null, parallel: r.card?.parallelLanes ?? null, command: cut(r.card?.command, 120),
    };
  } catch (e) { return null; }
}
function withExtras(id, r) {
  if (!r) return r;
  if (PRO.has(id)) {
    r.pro = true;
    if (r.result === 'not_possible' && /PRO plan|email and phone steps/.test(r.reason || '')) {
      r.stale = true;
      r.result = 'not_run';
      r.reason = 'PRO account test. The old result said "needs a PRO plan", but your demo team has PRO on (an override), so this test can run now: run it again.';
    }
  }
  if (PROOF) r.proof = proofOf(id);
  const rv = REVIEW[id];
  if (rv && rv.verdict && rv.verdict !== 'unknown') r.review = { verdict: r.stale ? 'out_of_date' : rv.verdict, why: short(rv.why, 260), source: rv.source || '' };
  return r;
}
for (const gr of groups) {
  for (const cs of gr.cases) { cs.r = withExtras(cs.id, resultOf(cs.id)); if (PRO.has(cs.id)) cs.pro = true; }
  if (gr.matrix) for (const row of gr.matrix.rows) {
    // the case id of each cell comes from the cell itself ("TS-64 ✅ ON"); a cell without one has no result
    const idOf = i => row.ids[i];
    row.results = row.cells.map((_, i) => (idOf(i) ? withExtras(idOf(i), resultOf(idOf(i))) : null));
    row.pro = row.cells.map((_, i) => !!idOf(i) && PRO.has(idOf(i)));
  }
}

/* ---------- Counts ---------- */
const cnt = {}, res = {}; let total = 0, lastAt = 0;
const addRes = r => { const k = r ? r.result : 'never'; res[k] = (res[k] || 0) + 1; if (r && r.at > lastAt) lastAt = r.at; };
const perGroup = {};
for (const gr of groups) {
  const pg = perGroup[gr.id] = { cases: 0 };
  const add = s => { cnt[s] = (cnt[s] || 0) + 1; pg[s] = (pg[s] || 0) + 1; pg.cases++; total++; };
  for (const cs of gr.cases) { add(cs.status); addRes(cs.r); }
  if (gr.matrix) for (const r of gr.matrix.rows) r.cells.forEach((s, i) => { add(s); addRes(r.results[i]); });
}

/* ---------- Check the "Quick count" table: | Group | Topic | Cases | ✅ … | 🟢 | 🔴 | ---------- */
const COL = { '✅': 'done', '✅ RT': 'rt', '✅ ON': 'done', '🟢': 'ready', '🔴': 'build' };
const problems = [];
const qi = lines.findIndex(l => /^### Quick count/.test(l));
if (qi < 0) problems.push('no "### Quick count" table');
else {
  const rows = [];
  for (let i = qi + 1; i < lines.length && !/^#/.test(lines[i]); i++) if (lines[i].startsWith('|')) rows.push(lines[i].split('|').slice(1, -1).map(s => s.trim().replace(/\*\*/g, '')));
  const head = rows[0] || [];
  const want = (cells, have, label) => {
    const n = +cells[2];
    if (n !== have.cases) problems.push(`${label}: Cases ${n} in the table, ${have.cases} found`);
    head.forEach((h, j) => {
      if (j < 3) return;
      const key = COL[h];
      const v = cells[j];
      if (!key || v === '—' || v === '') return;
      // ✅ in the bulk table counts "done" (and run-tests "rt" if any). ✅ ON in the single table = done only.
      const found = h === '✅' ? (have.done || 0) + (have.rt || 0) : have[key] || 0;
      if (+v !== found) problems.push(`${label}: ${h} ${v} in the table, ${found} found`);
    });
  };
  for (const cells of rows.slice(2)) {
    if (cells[0] && perGroup[cells[0]]) want(cells, perGroup[cells[0]], `group ${cells[0]}`);
    else if (/Total/.test(cells[1] || '')) want(cells, { cases: total, ...cnt }, 'Total');
    else if (cells[0]) problems.push(`group ${cells[0]} is in the table but not in the file`);
  }
}

const name = src.split('/').pop();
console.log(name, 'groups', groups.length, 'total', total, JSON.stringify(cnt), 'bugs', bugs.length, 'learned', learn.length, 'blocked', blocked.length);
console.log(name, 'latest results', JSON.stringify(res), 'last run', lastAt ? new Date(lastAt).toISOString() : 'never');
if (problems.length) {
  console.error(`${name}: the Quick count table does not match:\n  - ${problems.join('\n  - ')}`);
  process.exit(1);
}
console.log(name, 'Quick count table matches');
fs.writeFileSync(out, JSON.stringify({ groups, bugs, learn, blocked, results: { counts: res, lastAt: lastAt || null, total } }));
