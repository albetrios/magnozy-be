// Puts the latest result of every case into the two test lists (BULK-TEST-CASES.md, SINGLE-TEST-CASES.md).
//   node mockgram/tools/results-to-md.mjs
// For each case it writes one line "- **Result:** …" under its heading (pass / fail / not possible / not run / never run,
// the time, checks passed, the reason and the proof link), and a "Latest results" summary near the top of each list
// (between the results:start / results:end marks). Run it again any time: it replaces what it wrote before.
// It reads mockgram/reports/cases/<ID>/latest.json only; it changes nothing else in the lists.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REPORTS = path.join(ROOT, 'reports', 'cases');
const PROOF = 'http://localhost:4010/tests#report=';
const ICON = { pass: '✅ pass', fail: '❌ fail', not_possible: '⛔ not possible', not_run: '⏸ not run', never: '— never run' };
const SF_PATHS = ['01', '02', '03', '04', '05', '06', '07', '08'];

const short = (s, n) => {
  s = String(s ?? '').replace(/\s+/g, ' ').replace(/\|/g, '/').trim();
  return s.length > n ? `${s.slice(0, n - 1)}…` : s;
};
const ist = (ms) =>
  ms ? new Date(ms).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', hour12: false }) + ' IST' : '';

let latest = function latest(id) {
  const f = path.join(REPORTS, id, 'latest.json');
  if (!fs.existsSync(f)) return null;
  try {
    const r = JSON.parse(fs.readFileSync(f, 'utf8'));
    const checks = Array.isArray(r.checks) ? r.checks : [];
    return {
      result: ICON[r.result] ? r.result : 'not_run',
      at: r.card?.endedAt || r.card?.startedAt || null,
      took: r.card?.startedAt && r.card?.endedAt ? Math.max(0, Math.round((new Date(r.card.endedAt) - new Date(r.card.startedAt)) / 1000)) : null,
      mode: r.card?.mode || 'auto',
      checks: checks.length,
      passed: checks.filter((c) => c.pass).length,
      reason: r.reason || '',
    };
  } catch {
    return { result: 'not_run', at: null, mode: '', checks: 0, passed: 0, reason: 'The report file could not be read.' };
  }
};
// PRO tests (needs 'pro_plan'): the demo team has PRO on through an override, so an old "needs a PRO plan" result is out of date.
let PRO = new Set();
try {
  const { loadCases } = await import(new URL('../lib/cases/index.js', import.meta.url));
  PRO = new Set((await loadCases()).cases.filter((c) => (c.needs || []).includes('pro_plan')).map((c) => c.id));
} catch (e) {
  console.error('PRO list: could not load lib/cases:', e.message);
}
const latestRaw = latest;
// eslint-disable-next-line no-func-assign
latest = (id) => {
  const r = latestRaw(id);
  if (r && PRO.has(id) && r.result === 'not_possible' && /PRO plan|email and phone steps/.test(r.reason)) {
    return { ...r, result: 'not_run', reason: 'PRO account test: the old result said "needs a PRO plan", but the demo team has PRO on (override). Run it again.' };
  }
  return r;
};
const key = (r) => (r ? r.result : 'never');

function resultLine(id) {
  const r = latest(id);
  if (!r) return `- **Result:** ${ICON.never}. Run it on the Tests page: <http://localhost:4010/tests#manual=${id}>`;
  const took = r.took == null ? null : r.took < 60 ? `took ${r.took} s` : `took ${Math.floor(r.took / 60)} min ${r.took % 60} s`;
  const bits = [PRO.has(id) ? 'PRO test' : null, ICON[r.result], ist(r.at), took, r.mode === 'manual' ? 'by hand' : null, r.checks ? `checks ${r.passed}/${r.checks}` : null].filter(Boolean);
  const reason = r.result === 'pass' ? '' : ` · ${short(r.reason, 180)}`;
  const shot = fs.existsSync(path.join(REPORTS, id, 'screenshot.jpg')) ? ` · screenshot: [${id}](reports/cases/${id}/screenshot.jpg)` : ' · screenshot: none yet';
  return `- **Result:** ${bits.join(' · ')}${reason} · proof: <${PROOF}${id}>${shot}`;
}

function update(file) {
  const src = fs.readFileSync(file, 'utf8');
  // 1. Drop the lines and the summary this tool wrote before.
  let lines = src.split('\n').filter((l) => !l.startsWith('- **Result:** '));
  let text = lines.join('\n').replace(/\n<!-- results:start -->[\s\S]*?<!-- results:end -->\n/, '\n');
  lines = text.split('\n');

  // 2. One Result line per case: after the last "- **Field:**" line of the case (or right under its heading).
  const out = [];
  const ids = [];
  const groups = new Map();
  let group = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const gm = line.match(/^## ([A-Z]{1,2})\. (.+)$/);
    if (gm) group = { id: gm[1], name: gm[2], ids: [] };
    if (gm) groups.set(group.id, group);
    out.push(line);
    // a case heading: "### TS-16. Title" (single) or "### TB-1. Title" (bulk)
    const m = line.match(/^### (T[SB]-\d+)\. /);
    if (!m) continue;
    const id = m[1];
    ids.push(id);
    group?.ids.push(id);
    // copy the case's field lines, then add ours
    while (i + 1 < lines.length && lines[i + 1].startsWith('- **')) out.push(lines[++i]);
    out.push(resultLine(id));
  }

  // 3. The SF grid (single list only): 11 ways × 8 paths. Each cell starts with its case id: "TS-64 ✅ ON".
  const sfRows = [];
  const sfStart = out.findIndex((l) => l.startsWith('## SF.'));
  if (sfStart >= 0) {
    for (const l of out.slice(sfStart)) {
      const m = l.match(/^\| ([^|]+?) \| ([A-Z]{1,2}) \| (.+) \|$/);
      if (m && m[2] !== 'Code') {
        const ids = m[3].split('|').map((s) => (s.trim().match(/^(T[SB]-\d+)\b/) || [])[1] || null);
        sfRows.push({ name: m[1], code: m[2], ids });
      }
      if (l.startsWith('## SG.')) break;
    }
    // One result line per grid case (result, time, took, checks, proof, screenshot), just before the next group.
    const sgAt = out.findIndex((l, i) => i > sfStart && l.startsWith('## SG.'));
    if (sfRows.length && sgAt > 0) {
      const lines = [];
      for (const r of sfRows) for (const id of r.ids.filter(Boolean)) lines.push(resultLine(id).replace('- **Result:** ', `- **Result:** **${id}** (${r.code}) · `));
      let at = sgAt;
      while (at > 0 && (out[at - 1] === '' || out[at - 1].startsWith('---'))) at--;
      out.splice(at, 0, '', ...lines);
    }
    const sg = sfRows.length ? groups.get('SF') : null;
    if (sg) for (const r of sfRows) sg.ids.push(...r.ids.filter(Boolean));
  }

  // 4. The summary near the top: counts per group, and the SF grid with results.
  const count = (list) => {
    const o = { pass: 0, fail: 0, not_possible: 0, not_run: 0, never: 0 };
    for (const id of list) o[key(latest(id))]++;
    return o;
  };
  const all = [...groups.values()].flatMap((g) => g.ids);
  const tot = count(all);
  const newest = all.map((id) => latest(id)?.at || 0).reduce((a, b) => Math.max(a, b), 0);
  const sum = [
    '<!-- results:start -->',
    '## Latest results',
    '',
    `Made by \`node mockgram/tools/results-to-md.mjs\` from \`reports/cases/<ID>/latest.json\`. Last run: **${ist(newest) || 'none yet'}**.`,
    'Live proof while tests run: <http://localhost:4010/tests>. One case: `http://localhost:4010/tests#report=<ID>` (on the Mac that runs the fake).',
    '',
    `**${all.length} cases:** ✅ ${tot.pass} pass · ❌ ${tot.fail} fail · ⛔ ${tot.not_possible} not possible · ⏸ ${tot.not_run} not run · — ${tot.never} never run`,
    '',
    '| Group | Cases | ✅ pass | ❌ fail | ⛔ not possible | ⏸ not run | — never |',
    '|---|---|---|---|---|---|---|',
    ...[...groups.values()].map((g) => {
      const c = count(g.ids);
      return `| ${g.id} | ${g.ids.length} | ${c.pass} | ${c.fail} | ${c.not_possible} | ${c.not_run} | ${c.never} |`;
    }),
  ];
  if (sfRows.length) {
    const mark = { pass: '✅', fail: '❌', not_possible: '⛔', not_run: '⏸', never: '—' };
    sum.push('', '**SF grid (last result):**', '', `| Way | ${SF_PATHS.join(' | ')} |`, `|---|${SF_PATHS.map(() => '---').join('|')}|`);
    for (const r of sfRows) {
      const ids = r.ids.filter(Boolean);
      const span = ids.length ? ` (${ids[0]}…${ids[ids.length - 1]})` : '';
      sum.push(`| ${r.code} ${r.name}${span} | ${SF_PATHS.map((p, i) => (r.ids[i] ? mark[key(latest(r.ids[i]))] : '?')).join(' | ')} |`);
    }
  }
  const bad = all.filter((id) => ['fail', 'not_possible', 'not_run'].includes(key(latest(id))));
  if (bad.length) {
    sum.push('', '**Not passing now:**', '');
    for (const id of bad) {
      const r = latest(id);
      sum.push(`- \`${id}\` ${ICON[r.result]}: ${short(r.reason, 160)}`);
    }
  }
  sum.push('<!-- results:end -->', '');

  // put it right before the first group ("## SA." / "## A.")
  const at = out.findIndex((l) => /^## [A-Z]{1,2}\. /.test(l));
  out.splice(at, 0, ...sum);
  fs.writeFileSync(file, out.join('\n'));
  return { file: path.basename(file), cases: all.length, ...tot };
}

for (const f of ['BULK-TEST-CASES.md', 'SINGLE-TEST-CASES.md']) console.log(update(path.join(ROOT, f)));
