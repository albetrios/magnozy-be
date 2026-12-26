// Reads the Instagram test list (mockgram/test-cases/INSTAGRAM-TESTS.md, "Format 6") into plain data.
// One "### S-XXX-NN · Title" block = one test. Nothing is run: this only reads the text.
//   import { readTests } from './parse-tests.mjs'  →  { categories, tests, problems }
//   node mockgram/report/parse-tests.mjs            →  prints the count per category (a quick check)
// TESTS_FILE (env) may point at another copy of the list (for testing).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
export const TESTS_FILE = path.resolve(process.env.TESTS_FILE || path.join(HERE, '..', 'test-cases', 'INSTAGRAM-TESTS.md'));

/** "| a | b \| c |" → ["a", "b | c"] (an escaped pipe stays inside its cell). */
export function cells(line) {
  const inner = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return inner.split(/(?<!\\)\|/).map((c) => c.trim().replace(/\\\|/g, '|'));
}
const isRule = (line) => /^\|(\s*:?-{3,}:?\s*\|)+\s*$/.test(line.trim());

// "**Label:** text" paragraphs of a test block → the field they fill.
const LABELS = {
  'Why it matters': 'why',
  'Before you start': 'beforeYouStart',
  Code: 'code',
  Note: 'note',
  Check: 'check',
  'Real Instagram check needed': 'realCheck',
};
// The notes, in the order and with the words the page shows.
export const NOTE_KINDS = [
  ['note', 'Note'],
  ['check', 'Check'],
  ['realCheck', 'Real Instagram check needed'],
];

function newTest(id, title, category) {
  return {
    id,
    title,
    category: category ? category.name : '',
    categoryNo: category ? category.no : null,
    priority: '',
    mockgram: '',
    resultInList: '',
    inShort: [],
    why: '',
    beforeYouStart: '',
    steps: [],
    passWhen: '',
    failWhen: '',
    notes: [],
    code: '',
    line: 0,
  };
}

/** Parses the text of INSTAGRAM-TESTS.md. problems = lines it did not understand (should be none). */
export function parseTests(text) {
  const lines = text.split(/\r?\n/);
  const categories = [];
  const tests = [];
  const problems = [];
  let cat = null;
  let t = null;
  let mode = ''; // '', 'table', 'short', 'steps', 'para' (inside a note paragraph)
  const finish = () => {
    if (t) tests.push(t);
    t = null;
    mode = '';
  };

  lines.forEach((raw, i) => {
    const line = raw.trimEnd();
    const n = i + 1;
    let m;
    if ((m = /^## (\d+)\. (.+?) \((\d+)\)\s*$/.exec(line))) {
      finish();
      cat = { no: Number(m[1]), name: `${m[1]}. ${m[2]}`, short: m[2], count: Number(m[3]), about: '', line: n };
      categories.push(cat);
      return;
    }
    if (/^## /.test(line)) { finish(); cat = null; return; }
    if ((m = /^### (S-[A-Z]+-\d+) · (.+)$/.exec(line))) {
      finish();
      t = newTest(m[1], m[2].trim(), cat);
      t.line = n;
      return;
    }
    if (/^### /.test(line)) { finish(); if (cat) problems.push(`line ${n}: heading is not "### S-XXX-NN · Title"`); return; }
    if (!t) {
      // The one-line "what it covers" under a category heading.
      if (cat && !cat.about && line && !line.startsWith('|') && !line.startsWith('-')) cat.about = line;
      return;
    }
    if (!line.trim()) { mode = ''; return; } // a blank line ends a table, a list or a paragraph
    if (/^-{3,}$/.test(line.trim())) return; // the rule between categories

    if (line.startsWith('|')) {
      if (isRule(line)) return;
      const c = cells(line);
      if (c[0] === 'Category' && c[1] === 'Priority') { mode = 'table'; return; }
      if (c[0] === '#' && c[1] === 'Do') { mode = 'steps'; return; }
      if (mode === 'table' && c.length >= 4) {
        if (c[0] !== t.category) problems.push(`${t.id}: category "${c[0]}" ≠ heading "${t.category}"`);
        [, t.priority, t.mockgram, t.resultInList] = c;
        return;
      }
      if (mode === 'steps' && c.length >= 3) {
        t.steps.push({ n: c[0], do: c[1], check: c.slice(2).join(' | ') });
        return;
      }
      problems.push(`${t.id} line ${n}: table row not understood`);
      return;
    }
    if (line === '**In short**') { mode = 'short'; return; }
    if (line === '**Steps**') { mode = 'steps'; return; }
    if (mode === 'short' && (m = /^- \*\*(\w+)\*\* (.+)$/.exec(line))) {
      t.inShort.push({ key: m[1], text: m[2].trim() });
      return;
    }
    if ((m = /^\*\*Pass when:\*\*\s*(.*?)\s*(?:\*\*Fail when:\*\*\s*(.*))?$/.exec(line))) {
      t.passWhen = m[1].trim();
      t.failWhen = (m[2] || '').trim();
      mode = '';
      return;
    }
    if ((m = /^\*\*Fail when:\*\*\s*(.*)$/.exec(line))) { t.failWhen = m[1].trim(); return; }
    if ((m = /^\*\*([^*]+?):\*\*\s*(.*)$/.exec(line)) && LABELS[m[1]]) {
      const key = LABELS[m[1]];
      if (['note', 'check', 'realCheck'].includes(key)) { t.notes.push({ kind: key, text: m[2].trim() }); mode = 'para'; }
      else { t[key] = m[2].trim(); mode = ''; }
      return;
    }
    // A plain line: it goes on with the note above it (no blank line between), or it is a note of its own.
    if (mode === 'para') { t.notes[t.notes.length - 1].text += ` ${line.trim()}`; return; }
    if (mode === '' && !line.startsWith('#')) { t.notes.push({ kind: 'note', text: line.trim() }); mode = 'para'; return; }
    problems.push(`${t.id} line ${n}: not understood: ${line.slice(0, 80)}`);
  });
  finish();

  // Checks: every test has the parts the page needs, ids are unique, counts match the headings.
  const seen = new Set();
  for (const x of tests) {
    if (seen.has(x.id)) problems.push(`${x.id}: listed twice`);
    seen.add(x.id);
    if (!x.category) problems.push(`${x.id}: not under a category heading`);
    if (!x.priority) problems.push(`${x.id}: no Category | Priority | Mockgram | Result table`);
    if (x.inShort.length === 0) problems.push(`${x.id}: no "In short" lines`);
    if (!x.steps.length) problems.push(`${x.id}: no steps`);
    if (!x.passWhen) problems.push(`${x.id}: no "Pass when"`);
  }
  for (const c of categories) {
    const have = tests.filter((x) => x.categoryNo === c.no).length;
    if (have !== c.count) problems.push(`category ${c.name}: heading says ${c.count}, found ${have}`);
  }
  return { categories, tests, problems };
}

/** Reads and parses the list file. Throws a clear error when the file is missing. */
export function readTests(file = TESTS_FILE) {
  if (!fs.existsSync(file)) throw new Error(`test list not found: ${file}`);
  return parseTests(fs.readFileSync(file, 'utf8'));
}

// node parse-tests.mjs → counts per category; exit 1 when a line was not understood.
if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const { categories, tests, problems } = readTests();
  for (const c of categories) console.log(`${c.name}: ${tests.filter((x) => x.categoryNo === c.no).length}`);
  console.log(`total: ${tests.length} tests in ${categories.length} categories`);
  if (problems.length) {
    console.log(`${problems.length} problem(s):\n- ${problems.join('\n- ')}`);
    process.exit(1);
  }
}
