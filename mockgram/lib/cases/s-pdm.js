// Group PDM (flow list, 14 Dec 2026): person paths for every DM way to start — 7 ways × 8 paths = S-PDM-01…56.
// The table is WAYS × PATHS in _paths-dm.js: id = way index × 8 + path number, title = "<way>: <path>".
// Paths 4 and 6 move magnozy_ti's stored times back (60 min, then 7 days): needs move_time.
// Catch-all ways (First DM, Default reply) and keyword-free starts (starter question, ig.me link) catch any matching
// event of THEIR account only; lanes run one case at a time per account, and every case deletes its automation at
// the end, so no exclusive key is needed. The base "TI DM price" only answers "price", which no PDM text contains.
import { statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

// The fake re-imports this file by its mtime, but a plain `import './_paths-dm.js'` stays cached in Node until the
// fake restarts: import the helper with its own mtime too, so an edit of the helper is used (touch this file after).
const helperUrl = new URL('./_paths-dm.js', import.meta.url);
const { WAYS, PATHS, runPath } = await import(`${helperUrl.href}?v=${Math.round(statSync(fileURLToPath(helperUrl)).mtimeMs)}`);

const cases = [];
WAYS.forEach((way, w) => {
  for (const path of PATHS) {
    const nn = w * 8 + path.n;
    const related = [way.trig];
    if (path.n === 7 && way.restarts) related.push('S-TRIG-67');
    if (path.n === 8 && way.trigger === 'first_message') related.push('S-TRIG-12', 'S-TRIG-51');
    if (path.n === 8 && way.trigger === 'default_reply') related.push('S-TRIG-66');
    cases.push({
      id: `S-PDM-${String(nn).padStart(2, '0')}`,
      list: 'single',
      group: 'PDM',
      title: `${way.label}: ${path.title}`,
      lane: 'any',
      ...(path.moveTime ? { needs: ['move_time'] } : {}),
      relatedTo: related,
      timeoutMs: path.timeoutMs,
      run: (t) => runPath(t, way, path),
    });
  }
});

export default cases;
