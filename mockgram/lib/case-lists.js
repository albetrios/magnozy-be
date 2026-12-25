// Reads the two case lists (BULK-TEST-CASES.md and SINGLE-TEST-CASES.md) into one flat list of cases:
// { id, list: 'bulk'|'single', group, groupName, title, sign, statusText, fields }.
// sign: 'rt' (in run-tests.js), 'done' (done once, e.g. overnight.js), 'ready' (🟢 the fake can do it),
// 'build' (🔴 the fake needs new code), 'check' (no status line, e.g. group L).
// Case ids: TS-<n> (single list) and TB-<n> (bulk list), from the "### TS-16. Title" headings.
// Group SF is a grid (11 ways × 8 paths): each cell becomes one case. Every cell starts with its id, then
// the status, e.g. "TS-65 ✅ RT"; fields.code (the row code, e.g. C) and fields.path (01–08) say which cell.
// Same rules as tools/page-builder/parse.mjs (that file is a script, so it is not imported here).
import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from './env.js';

export const LIST_FILES = { bulk: join(ROOT, 'BULK-TEST-CASES.md'), single: join(ROOT, 'SINGLE-TEST-CASES.md') };

const signOf = (s) => (/run-tests|✅ RT/.test(s) ? 'rt' : s.includes('✅') ? 'done' : s.includes('🟢') ? 'ready' : s.includes('🔴') ? 'build' : 'check');
export const SIGN_TEXT = { rt: '✅ RT', done: '✅ ON', ready: '🟢', build: '🔴', check: '—' };

/**
 * The flow list (14 Dec 2026, meepzo-be-instagram-flow-test-cases.md): "### HOOK" groups (the next bold line is the
 * group name), "#### S-HOOK-01 · Title" cases, "- **What:** …" fields (Steps keeps its numbered lines).
 */
function parseFlowList(text, list) {
  const out = [];
  let group = null;
  let c = null;
  let inSingle = false;
  let field = null;
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    let m;
    if (line.startsWith('## ')) {
      inSingle = /^## SINGLE tests/.test(line);
      group = null;
      c = null;
      continue;
    }
    if (!inSingle) continue;
    if ((m = line.match(/^### ([A-Z]+)$/))) {
      group = { id: m[1], name: m[1] };
      c = null;
      continue;
    }
    if (group && !c && (m = line.match(/^\*\*(.+?)\*\* — \d+ tests$/))) {
      group.name = m[1];
      continue;
    }
    if ((m = line.match(/^#### (S-[A-Z]+-\d+) · (.+)$/))) {
      c = { id: m[1], list, group: group ? group.id : m[1].split('-')[1], groupName: group ? group.name : '', title: m[2], sign: 'check', statusText: '', fields: {} };
      out.push(c);
      field = null;
      continue;
    }
    if (!c) continue;
    if ((m = line.match(/^- \*\*([\w ]+):\*\*\s*(.*)$/))) {
      field = m[1].toLowerCase().replace(/ /g, '_');
      c.fields[field] = m[2];
    } else if (field && /^\s+\S/.test(line)) {
      c.fields[field] = `${c.fields[field] ? `${c.fields[field]}\n` : ''}${line.trim()}`;
    }
  }
  return out;
}

/** Parses one list file's text. */
export function parseList(text, list) {
  if (/\n#### S-[A-Z]+-\d+ · /.test(text)) return parseFlowList(text, list);
  const out = [];
  let group = null;
  let c = null;
  let mode = null;
  const paths = [];
  for (const raw of text.split('\n')) {
    const line = raw.trimEnd();
    let m;
    if ((m = line.match(/^## ([A-Z]{1,2})\. (.+)$/))) {
      group = { id: m[1], name: m[2] };
      c = null;
      mode = 'group';
      continue;
    }
    if (line.startsWith('## ')) {
      mode = null;
      group = null;
      continue;
    }
    if (mode !== 'group') continue;
    if (group.id === 'SF') {
      // The paths table: | 01 | what | expect |
      if ((m = line.match(/^\| (\d\d) \| (.+?) \| (.+?) \|$/))) {
        paths.push({ n: m[1], what: m[2], expect: m[3] });
        continue;
      }
      // The grid: | Way | CODE | TS-64 ✅ ON | … | TS-71 🟢 | (each cell: its id, then the status)
      if ((m = line.match(/^\| ([^|]+?) \| ([A-Z]{1,2}) \| (.+) \|$/))) {
        const cells = m[3].split('|').map((s) => s.trim());
        cells.forEach((cell, i) => {
          const p = paths[i] || { n: String(i + 1).padStart(2, '0'), what: '', expect: '' };
          const cm = cell.match(/^(T[SB]-\d+)\s*(.*)$/);
          if (!cm) return; // a cell without its id is not a case
          out.push({
            id: cm[1],
            list,
            group: 'SF',
            groupName: group.name,
            title: `${m[1]} · path ${p.n}: ${p.what}`,
            sign: signOf(cm[2]),
            statusText: cm[2],
            fields: { what: p.what, expect: p.expect, way: m[1], code: m[2], path: p.n },
          });
        });
      }
      continue;
    }
    if ((m = line.match(/^### (T[SB]-\d+)\. (.+)$/))) {
      c = { id: m[1], list, group: group.id, groupName: group.name, title: m[2], sign: group.id === 'L' ? 'check' : 'check', statusText: '', fields: {} };
      out.push(c);
      continue;
    }
    if (line.startsWith('### ')) {
      c = null;
      continue;
    }
    if (c && (m = line.match(/^- \*\*(\w+):\*\* (.+)$/))) {
      const k = m[1].toLowerCase();
      c.fields[k] = m[2];
      if (k === 'status') {
        c.sign = signOf(m[2]);
        c.statusText = m[2];
      }
    } else if (c && line && !line.startsWith('---') && !line.startsWith('#')) {
      c.fields.text = `${c.fields.text ? `${c.fields.text} ` : ''}${line}`;
    }
  }
  return out;
}

let cache = null;
/** Every case of both lists (bulk first). Read again when a file changes. */
export function readCaseLists() {
  const stamp = Object.values(LIST_FILES).map((p) => (existsSync(p) ? statSync(p).mtimeMs : 0)).join(':');
  if (cache && cache.stamp === stamp) return cache.cases;
  const cases = [];
  for (const [list, path] of Object.entries(LIST_FILES)) {
    if (existsSync(path)) cases.push(...parseList(readFileSync(path, 'utf8'), list));
  }
  cache = { stamp, cases };
  return cases;
}

/** One case of the lists by id, or null. */
export const listCase = (id) => readCaseLists().find((c) => c.id === id) || null;
