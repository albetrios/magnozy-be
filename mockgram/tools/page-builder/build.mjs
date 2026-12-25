import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
// Builds the two artifact pages from ../../BULK-TEST-CASES.md and ../../SINGLE-TEST-CASES.md,
// with the latest result of every case from ../../reports/cases/<ID>/latest.json (none = "never run").
// The pages are self-contained: the data is put inside the HTML, nothing is fetched later.
// Usage (from the Meepzo folder): node mockgram/tools/page-builder/build.mjs [singleUrl] [bulkUrl]
// Another reports folder: TI_CASES_DIR=/path/to/reports/cases node mockgram/tools/page-builder/build.mjs
process.chdir(path.dirname(fileURLToPath(import.meta.url)));
// v2 pages (TI_V2=1): titles end in "v2", files out/*-v2.html, and every case has a "See the proof" link
// to the fake's Tests page. Their own links come as args (after the first publish).
const V2 = process.env.TI_V2 === '1';
const singleUrl = process.argv[2] || (V2 ? '' : '');
const bulkUrl = process.argv[3] || (V2 ? '' : '');
const PROOF_BASE = process.env.TI_PROOF_BASE || 'http://localhost:4010/tests';
fs.mkdirSync('out', { recursive: true });
execFileSync(process.execPath, ['parse.mjs', '../../BULK-TEST-CASES.md', 'out/bulk.json'], { stdio: 'inherit' });
execFileSync(process.execPath, ['parse.mjs', '../../SINGLE-TEST-CASES.md', 'out/single.json'], { stdio: 'inherit' });
const totalOf = f => { const d = JSON.parse(fs.readFileSync(f, 'utf8')); return d.groups.reduce((n, g) => n + g.cases.length + (g.matrix ? g.matrix.rows.reduce((m, r) => m + r.cells.length, 0) : 0), 0); };
const nB = totalOf('out/bulk.json'), nS = totalOf('out/single.json');
const tpl = fs.readFileSync('template.html', 'utf8');
const head = tpl.slice(0, tpl.indexOf('<div class="wrap">'));
const body = fs.readFileSync('body.html', 'utf8');
const safe = o => JSON.stringify(o).replace(/</g, '\\u003c');
const pages = {
  bulk: {
    out: 'out/bulk-test-map.html', data: 'out/bulk.json',
    cfg: {
      title: 'Meepzo Bulk Test Map', eyebrow: 'Mockgram · bulk tests',
      lead: 'Every bulk test: many users or many events at once against the test copy of meepzo-be. Tap a test to see what it does, how to run it, what should happen, and its last result.',
      rule: '<b>No test twice.</b> One-user checks live on the Single page. Each single thing is checked in bulk only once, and the See line links to its single test.',
      file: 'mockgram/BULK-TEST-CASES.md', lastStep: 'Run on the Tests page (<code>http://localhost:4010/tests</code>): every bulk case also does the 5 checks of group L.',
      bugsTitle: 'Known bugs from bulk tests', learnLead: 'New skills the fake got, so every bulk test can run.',
      seeLabel: 'Single', otherUrl: singleUrl, otherIdRe: '\\bTS-\\d+\\b|\\bS[A-G]\\b',
      switch: [{ label: `Bulk · ${nB}` }, { label: `Single · ${nS}`, url: singleUrl }],
      status: {
        done:  { label: 'Done', long: 'Already tested', short: 'done', tag: 'DONE' },
        ready: { label: 'Ready today', long: 'Fake can run it today', short: 'ready', tag: 'READY' },
        build: { label: 'Needs fake code', long: 'Fake needs new code first', short: 'to build', tag: 'BUILD' },
        check: { label: 'After-run check', long: 'Check after every run', short: 'checks', tag: 'CHECK' },
      },
    },
  },
  single: {
    out: 'out/single-test-map.html', data: 'out/single.json',
    cfg: {
      title: 'Meepzo Single Test Map', eyebrow: 'Mockgram · single tests',
      lead: 'Every single test: one user or one event, to prove one thing works. Tap a test to see what it does, how to run it, and its last result. The SF grid can be colored by last result.',
      rule: '<b>No test twice.</b> Anything a bulk test already covers is not here. If a single test also needs a load check, the See line links to its one bulk test.',
      file: 'mockgram/SINGLE-TEST-CASES.md', lastStep: 'Run on the Tests page (<code>http://localhost:4010/tests</code>), or the old ones: <code>node mockgram/run-tests.js</code>.',
      bugsTitle: 'Known bugs from single tests', learnLead: 'New skills the fake got, so every single test can run.',
      seeLabel: 'Bulk', otherUrl: bulkUrl, otherIdRe: '\\bTB-\\d+\\b',
      switch: [{ label: `Bulk · ${nB}`, url: bulkUrl }, { label: `Single · ${nS}` }],
      status: {
        rt:    { label: 'In run-tests.js', long: 'Already in run-tests.js', short: 'in run-tests', tag: 'RT' },
        done:  { label: 'Done (overnight)', long: 'Done once in overnight.js', short: 'done', tag: 'ON' },
        ready: { label: 'Ready today', long: 'Fake can run it today', short: 'ready', tag: 'READY' },
        build: { label: 'Needs fake code', long: 'Fake needs new code first', short: 'to build', tag: 'BUILD' },
      },
    },
  },
};
for (const p of Object.values(pages)) {
  p.cfg.proofBase = PROOF_BASE;
  if (V2) {
    p.cfg.title += ' v2';
    p.out = p.out.replace(/\.html$/, '-v2.html');
    p.cfg.lead += ' Each case links to its full proof on your Tests page (http://localhost:4010/tests; it opens on the Mac that runs the fake).';
    p.cfg.switch = p.cfg.switch.map((x) => (x.url === '' ? { label: x.label } : x));
  }
  const h = head.replace(/<title>.*?<\/title>/, `<title>${p.cfg.title}</title>`);
  const html = h + body.replace('__DATA__', () => safe(JSON.parse(fs.readFileSync(p.data, 'utf8')))).replace('__CFG__', () => safe(p.cfg));
  fs.writeFileSync(p.out, html);
  const js = html.split('<script>')[1].split('</script>')[0];
  new Function(js);
  const d = JSON.parse(fs.readFileSync(p.data, 'utf8'));
  console.log(p.out, html.length, 'js ok', 'results', JSON.stringify(d.results.counts));
}
