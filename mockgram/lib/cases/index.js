// The case registry: reads every lib/cases/*.js file (not index.js, not files that start with "_"),
// checks each case definition and returns them sorted by list, group and id.
// A file exports an array of case definitions (default export or `export const cases`). See CASE-API.md.
// Files are read again when they change, so new cases show up without a restart of the fake.
import { readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { readCaseLists } from '../case-lists.js';
import { isCaseId } from '../case-report.js';

const DIR = dirname(fileURLToPath(import.meta.url));
export const LANES = ['any', 'bulk', 'own-account', 'alone'];
export const LISTS = ['bulk', 'single'];

/** The list of a case id: TS-… → single, TB-… → bulk (the group is not in the id: see the .md lists). */
export const listOfId = (id) => (/^(TS|S)-/.test(String(id)) ? 'single' : /^TB-/.test(String(id)) ? 'bulk' : null);
/** S-<GROUP>-<NN> ids (flow list, 14 Dec 2026): the steps are in the .md list, so manual.steps is optional. */
const isFlowId = (id) => /^S-[A-Z]+-\d+$/.test(String(id || ''));

/**
 * Checks one definition. Returns a list of problems (empty = fine).
 * listed: the cases of the .md lists (readCaseLists()); when the case is there, its group must match.
 */
export function validateCase(d, listed = readCaseLists()) {
  const p = [];
  if (!d || typeof d !== 'object') return ['not an object'];
  if (!isCaseId(d.id)) p.push(`id "${d.id}" is not a case id (TS-1, TB-1 …)`);
  if (!LISTS.includes(d.list)) p.push(`list must be ${LISTS.join(' or ')}`);
  else if (isCaseId(d.id) && d.list !== listOfId(d.id)) p.push(`list must be "${listOfId(d.id)}" for ${d.id} (TS-… = single, TB-… = bulk)`);
  if (typeof d.group !== 'string' || !d.group.trim()) p.push('group is missing (the section of the .md list, e.g. SC or A)');
  else if (isCaseId(d.id)) {
    const l = listed.find((c) => c.id === d.id);
    if (l && l.group !== d.group) p.push(`group must be "${l.group}" for ${d.id} (as in ${l.list === 'bulk' ? 'BULK' : 'SINGLE'}-TEST-CASES.md)`);
  }
  if (typeof d.title !== 'string' || !d.title.trim()) p.push('title is missing');
  if (d.lane !== undefined && !LANES.includes(d.lane)) p.push(`lane must be ${LANES.join(', ')}`);
  if (d.needs !== undefined && (!Array.isArray(d.needs) || d.needs.some((n) => typeof n !== 'string'))) p.push('needs must be a list of texts');
  if (d.blocked !== undefined && (typeof d.blocked !== 'string' || !d.blocked.trim())) p.push('blocked must be a reason text');
  const manualOnly = (d.needs || []).includes('manual');
  if (!d.blocked && !manualOnly && typeof d.run !== 'function') p.push('run(t) is missing (or set blocked / needs: ["manual"])');
  if (isFlowId(d.id) && !d.manual) { /* optional for the flow list */ }
  else if (!d.manual || !Array.isArray(d.manual.steps) || !d.manual.steps.length) p.push('manual.steps is missing (the steps for a test by hand)');
  else if (d.manual.steps.some((s) => !s || typeof s.text !== 'string' || !s.text.trim())) p.push('every manual step needs a text');
  if (d.timeoutMs !== undefined && !(Number(d.timeoutMs) > 0)) p.push('timeoutMs must be a number of ms');
  if (d.bigTimeoutMs !== undefined && !(Number(d.bigTimeoutMs) > 0)) p.push('bigTimeoutMs must be a number of ms');
  if (d.timeoutFor !== undefined && typeof d.timeoutFor !== 'function') p.push('timeoutFor must be a function (t) → ms');
  if (d.exclusive !== undefined && (typeof d.exclusive !== 'string' || !d.exclusive.trim())) p.push('exclusive must be a text (a key: two cases with the same key never run at the same time)');
  if (d.dependsOn !== undefined && (!Array.isArray(d.dependsOn) || d.dependsOn.some((x) => !isCaseId(x) || x === d.id))) p.push('dependsOn must be a list of other case ids');
  if (d.restartMode !== undefined && (typeof d.restartMode !== 'string' || !d.restartMode.trim())) p.push('restartMode must be a text (the test copy mode the case needs, e.g. "api-alone")');
  return p;
}

const natural = (a, b) => String(a).localeCompare(String(b), 'en', { numeric: true });
export const sortCases = (list) => [...list].sort((a, b) => natural(a.list, b.list) || natural(a.group, b.group) || natural(a.id, b.id));

const loaded = new Map(); // file → { mtime, defs }

/**
 * Every case definition. Returns { cases, errors: [{ file, id?, error }] }.
 * A definition with problems is left out and listed in errors.
 */
export async function loadCases() {
  const files = readdirSync(DIR).filter((f) => f.endsWith('.js') && f !== 'index.js' && !f.startsWith('_')).sort();
  const cases = [];
  const errors = [];
  const seen = new Map();
  const listed = readCaseLists();
  for (const f of files) {
    const path = join(DIR, f);
    let defs;
    try {
      const mtime = statSync(path).mtimeMs;
      const hit = loaded.get(f);
      if (hit && hit.mtime === mtime) defs = hit.defs;
      else {
        const mod = await import(`${pathToFileURL(path).href}?v=${mtime}`);
        defs = mod.default ?? mod.cases;
        loaded.set(f, { mtime, defs });
      }
    } catch (error) {
      errors.push({ file: f, error: `could not load: ${error.message}` });
      continue;
    }
    if (!Array.isArray(defs)) {
      errors.push({ file: f, error: 'must export an array of cases (export default [...])' });
      continue;
    }
    for (const d of defs) {
      const problems = validateCase(d, listed);
      if (problems.length) {
        errors.push({ file: f, id: d && d.id, error: problems.join('; ') });
        continue;
      }
      if (seen.has(d.id)) {
        errors.push({ file: f, id: d.id, error: `id ${d.id} is also in ${seen.get(d.id)}` });
        continue;
      }
      seen.set(d.id, f);
      cases.push({ lane: 'any', needs: [], ...d, file: f });
    }
  }
  return { cases: sortCases(cases), errors };
}

/** One case definition by id, or null. */
export async function caseById(id) {
  const { cases } = await loadCases();
  return cases.find((c) => c.id === id) || null;
}
