// Builds the overnight report from results.json: one visual HTML page, in simple English.
//   report.html           opens on its own in a browser (this Mac)
//   report-artifact.html  the same page without the document skeleton, for the private claude.ai link
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const esc = (s) => String(s ?? '').replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
const n0 = (n) => (n == null || Number.isNaN(n) ? '–' : Number(n).toLocaleString('en-IN'));
const sec = (ms) => (ms == null ? '–' : ms < 1000 ? `${Math.round(ms)} ms` : ms < 120_000 ? `${(ms / 1000).toFixed(1)} s` : ms < 7_200_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);
const clock = (t) => (t ? new Date(t).toLocaleString('en-GB', { timeZone: 'Asia/Kolkata', hour: '2-digit', minute: '2-digit', day: 'numeric', month: 'short' }) : '–');
const MARK = { pass: '✓', fail: '✗', skip: '–', info: 'i' };
const WORD = { pass: 'passed', fail: 'failed', skip: 'skipped', info: 'info' };
const pill = (st) => `<span class="pill ${esc(st)}">${MARK[st] || ''} ${WORD[st] || esc(st)}</span>`;

const AREAS = ['Webhooks', 'Connect', 'Comments', 'DMs', 'Stories', 'Buttons & follow', 'Email & phone', 'Errors', 'Limits', 'Many accounts', 'Bulk', 'Pace', 'Safety'];
const AREA_TEXT = {
  Webhooks: 'Signed events reach meepzo-be and get 200',
  Connect: 'Meta login, token, accounts, disconnect',
  Comments: 'Comment automations on posts, reels, carousels',
  DMs: 'DM keyword automations',
  Stories: 'Story reply automations',
  'Buttons & follow': 'Button taps and the follow check',
  'Email & phone': 'Email and phone questions (PRO)',
  Errors: 'What meepzo-be does when Meta fails',
  Limits: 'Plan and Meta limits, under and over',
  'Many accounts': '3 accounts at the same time',
  Bulk: 'Many users at once',
  Pace: 'How fast meepzo-be sends',
  Safety: 'meepzo-be files and the real copy untouched',
};

/* ---------- small SVG charts (drawn to scale, colors from the tokens) ---------- */
function barChart(rows, { unit = 'ms', width = 640, fmt = sec } = {}) {
  const items = rows.filter((r) => r.value != null);
  if (!items.length) return '<p class="muted">No numbers.</p>';
  const max = Math.max(...items.map((r) => r.value)) || 1;
  const rowH = 30;
  const labelW = 230;
  const h = items.length * rowH + 8;
  const bw = width - labelW - 90;
  const bars = items
    .map((r, i) => {
      const w = Math.max(2, (r.value / max) * bw);
      const y = i * rowH + 6;
      return `<text x="0" y="${y + 15}" class="ch-l">${esc(r.label)}</text><rect x="${labelW}" y="${y + 3}" width="${w.toFixed(1)}" height="16" rx="3" class="ch-bar ${esc(r.tone || '')}"/><text x="${labelW + w + 8}" y="${y + 15}" class="ch-v">${esc(fmt(r.value))}</text>`;
    })
    .join('');
  void unit;
  return `<div class="chart"><svg viewBox="0 0 ${width} ${h}" role="img" aria-label="bar chart">${bars}</svg></div>`;
}

function areaChart(samples, sampleSec, { width = 640, height = 150 } = {}) {
  if (!samples || samples.length < 2) return '';
  const cum = { started: [], done: [], failed: [] };
  let s = 0;
  let d = 0;
  let f = 0;
  for (const p of samples) {
    s += p.started;
    d += p.done;
    f += p.failed;
    cum.started.push(s);
    cum.done.push(d);
    cum.failed.push(f);
  }
  const max = Math.max(1, s);
  const pl = 44;
  const pb = 22;
  const W = width - pl - 8;
  const H = height - pb - 8;
  const x = (i) => pl + (i / (samples.length - 1)) * W;
  const y = (v) => 8 + H - (v / max) * H;
  const line = (arr) => arr.map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  const area = (arr) => `${line(arr)}L${x(arr.length - 1).toFixed(1)},${y(0)}L${x(0).toFixed(1)},${y(0)}Z`;
  const totalSec = samples.length * (sampleSec || 1);
  const ticks = [0, 0.5, 1].map((t) => `<text x="${(pl + t * W).toFixed(1)}" y="${height - 4}" class="ch-ax" text-anchor="${t === 0 ? 'start' : t === 1 ? 'end' : 'middle'}">${esc(sec(t * totalSec * 1000))}</text>`).join('');
  const grid = [0, 0.5, 1].map((t) => `<line x1="${pl}" x2="${pl + W}" y1="${y(t * max).toFixed(1)}" y2="${y(t * max).toFixed(1)}" class="ch-grid"/><text x="${pl - 6}" y="${(y(t * max) + 4).toFixed(1)}" class="ch-ax" text-anchor="end">${n0(Math.round(t * max))}</text>`).join('');
  return `<div class="chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="users started and done over time">${grid}<path d="${area(cum.started)}" class="ch-started"/><path d="${area(cum.done)}" class="ch-done"/>${f ? `<path d="${line(cum.failed)}" class="ch-failed"/>` : ''}${ticks}</svg><div class="legend"><span><i class="lg started"></i>started</span><span><i class="lg done"></i>done</span>${f ? '<span><i class="lg failed"></i>failed</span>' : ''}</div></div>`;
}

function stackBar(c) {
  const total = c.pass + c.fail + c.skip + c.info || 1;
  const seg = (k) => (c[k] ? `<span class="seg ${k}" style="flex:${c[k]}" title="${c[k]} ${WORD[k]}"></span>` : '');
  return `<div class="stack" aria-hidden="true">${seg('pass')}${seg('info')}${seg('skip')}${seg('fail')}</div><span class="sr">${total} tests</span>`;
}

function timeline(phases) {
  const ps = phases.filter((p) => p.startedAt);
  if (!ps.length) return '';
  const t0 = Math.min(...ps.map((p) => p.startedAt));
  const t1 = Math.max(...ps.map((p) => p.endedAt || Date.now()));
  const span = Math.max(1, t1 - t0);
  const W = 640;
  const rowH = 26;
  const labelW = 210;
  const bw = W - labelW - 70;
  const rows = ps
    .map((p, i) => {
      const x = labelW + ((p.startedAt - t0) / span) * bw;
      const w = Math.max(3, (((p.endedAt || Date.now()) - p.startedAt) / span) * bw);
      const fails = p.tests.filter((t) => t.status === 'fail').length;
      const y = i * rowH + 4;
      return `<text x="0" y="${y + 14}" class="ch-l">${esc(p.id)} · ${esc(p.title.slice(0, 26))}</text><rect x="${x.toFixed(1)}" y="${y + 2}" width="${w.toFixed(1)}" height="16" rx="3" class="ch-bar ${fails ? 'bad' : 'good'}"/><text x="${(x + w + 6).toFixed(1)}" y="${y + 14}" class="ch-v">${esc(sec((p.endedAt || Date.now()) - p.startedAt))}</text>`;
    })
    .join('');
  return `<div class="chart"><svg viewBox="0 0 ${W} ${ps.length * rowH + 8}" role="img" aria-label="phase timeline">${rows}</svg><p class="muted small">From ${esc(clock(t0))} to ${esc(clock(t1))} (India time).</p></div>`;
}

/* ---------- the page ---------- */
function page(R) {
  const tests = R.phases.flatMap((p) => p.tests.map((t) => ({ ...t, phase: p.id })));
  const count = (list) => ({ pass: list.filter((t) => t.status === 'pass').length, fail: list.filter((t) => t.status === 'fail').length, skip: list.filter((t) => t.status === 'skip').length, info: list.filter((t) => t.status === 'info').length });
  const all = count(tests);
  const fails = tests.filter((t) => t.status === 'fail');
  const running = !R.finishedAt;
  const verdict = running
    ? { tone: 'run', title: 'The night run is still going', text: 'This page fills in as each phase finishes. Look again later.' }
    : !fails.length
      ? { tone: 'good', title: 'Yes: meepzo-be worked in every test', text: 'Every webhook, call and limit test that ran gave the right result.' }
      : fails.length <= 3
        ? { tone: 'warn', title: `Mostly yes: ${fails.length} test${fails.length > 1 ? 's' : ''} failed`, text: 'Most things work. The failed tests are listed below with what happened.' }
        : { tone: 'bad', title: `Not yet: ${fails.length} tests failed`, text: 'Several things did not work as expected. The failed tests are listed below with what happened.' };
  const byArea = AREAS.map((a) => ({ a, c: count(tests.filter((t) => t.area === a)) })).filter((x) => x.c.pass + x.c.fail + x.c.skip + x.c.info);
  const areaTile = ({ a, c }) => {
    const st = c.fail ? 'fail' : c.pass ? 'pass' : c.info ? 'info' : 'skip';
    return `<div class="tile ${st}"><div class="tile-h"><b>${esc(a)}</b>${pill(st)}</div><p class="muted small">${esc(AREA_TEXT[a] || '')}</p><p class="tile-n"><span class="ok">${c.pass} ✓</span>${c.fail ? ` <span class="no">${c.fail} ✗</span>` : ''}${c.info ? ` <span class="nf">${c.info} i</span>` : ''}${c.skip ? ` <span class="sk">${c.skip} –</span>` : ''}</p></div>`;
  };

  const notes = (R.notes || []).map((n) => `<li><b>${esc(n.title)}</b> <span class="tag ${esc(n.side || 'info')}">${esc({ meepzo: 'meepzo-be', fake: 'fake', info: 'good to know' }[n.side] || n.side)}</span><p>${esc(n.text)}</p></li>`).join('');
  const failList = fails.map((t) => `<li><span class="tag">${esc(t.phase)} · ${esc(t.area)}</span> <b>${esc(t.name)}</b><p class="mono small">${esc(String(t.detail).slice(0, 700))}</p></li>`).join('');

  const limits = (R.limits || [])
    .map((l) => `<tr><td><b>${esc(l.name)}</b></td><td>${esc(l.meepzo)}</td><td>${esc(l.under)}</td><td>${esc(l.over)}</td><td>${pill(l.result === 'pass' ? 'pass' : l.result === 'fail' ? 'fail' : 'info')}</td></tr>`)
    .join('');

  const T = R.timing || {};
  const acc = T.accounts || {};
  const flowBars = [
    T.reel && { label: 'Comment → opening DM', value: T.reel.commentToHelloMs },
    T.reel && { label: 'Tap → final DM', value: T.reel.tapToFinalMs },
    T.reel && { label: 'Comment → public reply', value: T.reel.commentToPublicReplyMs, tone: 'warn' },
    T.dmAnswer && { label: 'DM → first answer', value: T.dmAnswer.dmToFirstMs },
    T.dmAnswer && { label: 'DM tap → final DM', value: T.dmAnswer.tapToFinalMs },
  ].filter(Boolean);
  const hookBars = Object.entries(acc).flatMap(([a, x]) => [
    { label: `@${a} webhook answer p50`, value: x.webhookMsP50 },
    { label: `@${a} webhook answer p95`, value: x.webhookMsP95, tone: 'warn' },
  ]);
  const gapBars = Object.entries(acc).flatMap(([a, x]) => [
    { label: `@${a} opening DM gap p50`, value: x.openingGapP50 },
    { label: `@${a} public reply gap p50`, value: x.replyGapP50, tone: 'warn' },
  ]);
  const accRows = Object.entries(acc)
    .map(([a, x]) => `<tr><td>@${esc(a)}</td><td class="n">${n0(x.webhooks)}</td><td class="n">${sec(x.webhookMsP50)} / ${sec(x.webhookMsP95)}</td><td class="n">${n0(x.openingDms)}</td><td class="n">${n0(x.publicReplies)}</td><td>${esc((x.apiByCode || []).slice(0, 8).map((c) => `${c.code} ${c.n}`).join(' · '))}</td><td>${esc((x.apiErrors || []).slice(0, 6).map((c) => `${c.code} ${c.status}×${c.n}`).join(' · ') || 'none')}</td><td class="n ${x.redChecks ? 'no' : 'ok'}">${n0(x.redChecks)}</td></tr>`)
    .join('');
  const multi = (T.multi || []).map((m) => `<tr><td>@${esc(m.a)}</td><td>${m.ok ? pill('pass') : pill('fail')}</td><td class="n">${m.comment ?? '–'} s</td><td class="n">${m.dm ?? '–'} s</td></tr>`).join('');

  const bulk = (R.bulk || [])
    .map((b) => {
      const c = b.counts || {};
      const st = b.error ? 'fail' : c.failed ? 'fail' : c.done === c.total ? 'pass' : 'info';
      const s = b.settings || {};
      const steps = (b.steps || []).filter((x) => x.of).map((x) => `<tr><td>${esc(x.label)}</td><td class="n">${n0(x.reached)} / ${n0(x.of)}</td><td class="n">${sec(x.avgMs)}</td></tr>`).join('');
      const kinds = (side) => Object.entries(side?.kinds || {}).sort((a, z) => z[1] - a[1]).map(([k, v]) => `${k} ${n0(v)}`).join(' · ');
      const mz = b.meepzo && (b.meepzo.startedDuringRun ?? b.meepzo.completedDuringRun);
      return `<article class="card bulk">
        <div class="card-h"><h3>${esc(b.label)}</h3>${pill(st)}</div>
        <p class="muted small">@${esc(b.account)} · ${esc(s.start === 'dm' ? 'starts with a DM' : 'starts with a comment')} · ${n0(s.users)} users · ${esc(s.per_second ? `${s.per_second}/s` : s.per_minute ? `${s.per_minute}/min` : '')} · steps ${esc(Object.entries(s.steps || {}).map(([k, v]) => `${k} ${v}`).join(', '))} · users already follow: ${esc(s.follows)} · time limit ${esc(s.timeout)}</p>
        ${b.error ? `<p class="no">Could not start: ${esc(b.error)}</p>` : ''}
        <div class="kpis"><div><b>${n0(c.done)}</b><span>done</span></div><div><b class="${c.failed ? 'no' : ''}">${n0(c.failed)}</b><span>failed</span></div><div><b>${n0(c.waiting)}</b><span>still waiting</span></div><div><b>${n0(c.total)}</b><span>users</span></div><div><b>${sec((b.endedAt || 0) - (b.startedAt || 0))}</b><span>run time</span></div><div><b>${mz ?? '–'}</b><span>meepzo-be counted</span></div></div>
        ${areaChart(b.samples, b.sampleSec)}
        ${steps ? `<div class="tbl"><table><thead><tr><th>Step</th><th class="n">Reached</th><th class="n">Average time</th></tr></thead><tbody>${steps}</tbody></table></div>` : ''}
        <p class="small"><b>Webhooks</b> ${n0(b.calls?.webhooks?.total)} (${esc(kinds(b.calls?.webhooks))}) · <b>API calls</b> ${n0(b.calls?.api?.total)} (${esc(kinds(b.calls?.api))})</p>
        ${(b.reasons || []).length ? `<p class="small no">Why users failed: ${esc(b.reasons.map(([r, n]) => `${r} (${n})`).join('; '))}</p>` : ''}
        ${b.stoppedByTime ? '<p class="small">Stopped by the run’s own time cap; the rest were still waiting for meepzo-be.</p>' : ''}
      </article>`;
    })
    .join('');

  const phases = R.phases
    .map((p) => {
      const rows = p.tests.map((t) => `<tr><td>${pill(t.status)}</td><td>${esc(t.area)}</td><td>${esc(t.name)}</td><td class="det">${esc(String(t.detail || '').slice(0, 600))}</td><td class="n">${sec(t.ms)}</td></tr>`).join('');
      const c = count(p.tests);
      return `<details class="phase"${c.fail ? ' open' : ''}><summary><b>${esc(p.id)} · ${esc(p.title)}</b> <span class="muted small">${c.pass} ✓ ${c.fail ? `· ${c.fail} ✗ ` : ''}${c.info ? `· ${c.info} i ` : ''}${c.skip ? `· ${c.skip} – ` : ''}· ${sec((p.endedAt || Date.now()) - p.startedAt)}</span></summary><p class="muted">${esc(p.what || '')}</p><div class="tbl"><table><thead><tr><th>Result</th><th>Area</th><th>Test</th><th>What happened</th><th class="n">Time</th></tr></thead><tbody>${rows}</tbody></table></div></details>`;
    })
    .join('');

  const m = R.meta || {};
  const fixes = (R.fixes || []).map((f) => `<li>${esc(f)}</li>`).join('');
  const notTested = [
    'Story mentions, Lives, ads and shared posts: the fake has no action for them yet.',
    'Real Meta: everything here is the fake. Real Meta may answer some calls a little differently.',
    'Several days in a row: the new-account limit (7 days), monthly resets and token expiry over weeks.',
    ...(R.notTested || []),
  ]
    .map((x) => `<li>${esc(x)}</li>`)
    .join('');

  return `<title>Meepzo Night Test</title>
<meta name="claude:viewport-fit-sides" content="cover">
<link rel="preconnect" href="https://fonts.googleapis.com"><link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;700&family=Inter:wght@400;600&family=JetBrains+Mono:wght@400&display=swap">
<style>
/* Layout: a test-bench log. Verdict band first, then areas, limits, timing, bulk, every test. */
:root{
  --bg:#F5F7F9; --panel:#FFFFFF; --ink:#18212B; --muted:#5B6773; --line:#DCE2E8; --accent:#0E6E78;
  --good:#1E8E5A; --good-bg:#E3F4EA; --bad:#C2413A; --bad-bg:#FBE6E4; --warn:#B7791F; --warn-bg:#FCF1DC; --info:#3364B8; --info-bg:#E5EDFA;
  --bar:#0E6E78; --bar2:#7FB6BC;
  --f-head:"Space Grotesk",system-ui,sans-serif; --f-body:"Inter",system-ui,-apple-system,sans-serif; --f-mono:"JetBrains Mono",ui-monospace,Menlo,monospace;
}
@media (prefers-color-scheme: dark){:root:not([data-theme="light"]){
  --bg:#10161C; --panel:#18212A; --ink:#E6ECF1; --muted:#97A4B0; --line:#2A3641; --accent:#5CC2CC;
  --good:#5BCB8F; --good-bg:#183326; --bad:#F08A82; --bad-bg:#3A1D1B; --warn:#E5B65A; --warn-bg:#3A2E16; --info:#8EB1F0; --info-bg:#1C2A44;
  --bar:#5CC2CC; --bar2:#2F6E74; color-scheme:dark}}
:root[data-theme="dark"]{
  --bg:#10161C; --panel:#18212A; --ink:#E6ECF1; --muted:#97A4B0; --line:#2A3641; --accent:#5CC2CC;
  --good:#5BCB8F; --good-bg:#183326; --bad:#F08A82; --bad-bg:#3A1D1B; --warn:#E5B65A; --warn-bg:#3A2E16; --info:#8EB1F0; --info-bg:#1C2A44;
  --bar:#5CC2CC; --bar2:#2F6E74; color-scheme:dark}
body{background:var(--bg);color:var(--ink);font:15px/1.55 var(--f-body)}
.wrap{max-width:1040px;margin:0 auto;padding-block:28px 60px;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px));display:flex;flex-direction:column;gap:28px}
h1,h2,h3{font-family:var(--f-head);text-wrap:balance;margin:0}
h1{font-size:2rem;letter-spacing:-.01em}h2{font-size:1.3rem}h3{font-size:1.02rem}
p{margin:0}.muted{color:var(--muted)}.small{font-size:.86rem}.mono{font-family:var(--f-mono)}
.eyebrow{font:600 .74rem/1 var(--f-body);letter-spacing:.08em;text-transform:uppercase;color:var(--accent)}
header{display:flex;flex-direction:column;gap:8px}
.meta{display:flex;flex-wrap:wrap;gap:6px 18px;color:var(--muted);font-size:.86rem}
.verdict{border-radius:14px;padding:22px;display:grid;grid-template-columns:auto 1fr;gap:6px 18px;align-items:center;border:1px solid var(--line);background:var(--panel)}
.verdict .big{font:700 2.4rem/1 var(--f-head);width:64px;height:64px;border-radius:50%;display:grid;place-items:center;grid-row:span 2}
.verdict.good .big{background:var(--good-bg);color:var(--good)}.verdict.warn .big{background:var(--warn-bg);color:var(--warn)}.verdict.bad .big{background:var(--bad-bg);color:var(--bad)}.verdict.run .big{background:var(--info-bg);color:var(--info)}
.verdict h2{font-size:1.5rem}
.counts{grid-column:1/-1;display:flex;flex-wrap:wrap;gap:8px 18px;align-items:center;margin-top:8px}
.stack{display:flex;height:12px;border-radius:6px;overflow:hidden;flex:1 1 260px;min-width:0;background:var(--line)}
.seg.pass{background:var(--good)}.seg.fail{background:var(--bad)}.seg.skip{background:var(--warn)}.seg.info{background:var(--info)}
.sr{position:absolute;left:-9999px}
.tiles{display:grid;grid-template-columns:repeat(auto-fill,minmax(220px,1fr));gap:12px}
.tile{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:14px;display:flex;flex-direction:column;gap:6px;border-top:4px solid var(--line)}
.tile.pass{border-top-color:var(--good)}.tile.fail{border-top-color:var(--bad)}.tile.info{border-top-color:var(--info)}.tile.skip{border-top-color:var(--warn)}
.tile-h{display:flex;justify-content:space-between;gap:8px;align-items:center}.tile-n{font-family:var(--f-mono);font-size:.9rem}
.ok{color:var(--good)}.no{color:var(--bad)}.nf{color:var(--info)}.sk{color:var(--warn)}
.pill{display:inline-flex;align-items:center;gap:4px;padding:2px 8px;border-radius:999px;font-size:.76rem;font-weight:600;white-space:nowrap}
.pill.pass{background:var(--good-bg);color:var(--good)}.pill.fail{background:var(--bad-bg);color:var(--bad)}.pill.skip{background:var(--warn-bg);color:var(--warn)}.pill.info{background:var(--info-bg);color:var(--info)}
section{display:flex;flex-direction:column;gap:12px}
.card{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:16px;display:flex;flex-direction:column;gap:10px;min-width:0}
.card-h{display:flex;justify-content:space-between;gap:10px;align-items:center;flex-wrap:wrap}
.tbl{overflow-x:auto;border:1px solid var(--line);border-radius:10px;background:var(--panel)}
table{border-collapse:collapse;width:100%;font-size:.88rem}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-weight:600;color:var(--muted);font-size:.78rem;text-transform:uppercase;letter-spacing:.04em;background:var(--bg)}
td.n,th.n{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap}
td.det{font-family:var(--f-mono);font-size:.78rem;color:var(--muted);max-width:420px;overflow-wrap:anywhere}
tr:last-child td{border-bottom:0}
ul.list{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:10px}
ul.list li{background:var(--panel);border:1px solid var(--line);border-radius:10px;padding:12px;display:flex;flex-direction:column;gap:4px;min-width:0}
ul.list li p{overflow-wrap:anywhere}
.tag{font-size:.72rem;font-weight:600;color:var(--muted);text-transform:uppercase;letter-spacing:.05em}
.tag.meepzo{color:var(--bad)}.tag.fake{color:var(--warn)}.tag.info{color:var(--info)}
.chart svg{width:100%;height:auto;display:block}
.ch-l{font:12px var(--f-body);fill:var(--ink)}.ch-v,.ch-ax{font:11px var(--f-mono);fill:var(--muted)}
.ch-bar{fill:var(--bar)}.ch-bar.warn{fill:var(--warn)}.ch-bar.good{fill:var(--good)}.ch-bar.bad{fill:var(--bad)}
.ch-grid{stroke:var(--line);stroke-width:1}
.ch-started{fill:var(--bar2);opacity:.55}.ch-done{fill:var(--bar);opacity:.85}.ch-failed{fill:none;stroke:var(--bad);stroke-width:2}
.legend{display:flex;gap:14px;font-size:.78rem;color:var(--muted)}.lg{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:5px;vertical-align:-1px}
.lg.started{background:var(--bar2)}.lg.done{background:var(--bar)}.lg.failed{background:var(--bad)}
.kpis{display:grid;grid-template-columns:repeat(auto-fit,minmax(110px,1fr));gap:8px}
.kpis div{background:var(--bg);border-radius:8px;padding:8px 10px;display:flex;flex-direction:column}
.kpis b{font:700 1.2rem/1.2 var(--f-head);font-variant-numeric:tabular-nums}.kpis span{font-size:.76rem;color:var(--muted)}
.grid2{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:12px}
.bulks{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,480px),1fr));gap:12px}
details.phase{background:var(--panel);border:1px solid var(--line);border-radius:12px;padding:12px 14px}
details.phase summary{cursor:pointer;display:flex;gap:10px;flex-wrap:wrap;align-items:baseline}
details.phase[open] summary{margin-bottom:10px}details.phase > p{margin-bottom:10px}
summary:focus-visible,a:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.keys{display:grid;grid-template-columns:repeat(auto-fit,minmax(200px,1fr));gap:6px 18px;font-size:.86rem}
.keys code{font-family:var(--f-mono);color:var(--accent)}
@media (prefers-reduced-motion: reduce){*{scroll-behavior:auto}}
</style>
<div class="wrap">
<header>
  <span class="eyebrow">Mockgram × meepzo-be · night test</span>
  <h1>Is meepzo-be working?</h1>
  <div class="meta"><span>Started ${esc(clock(R.startedAt))}</span><span>${R.finishedAt ? `Finished ${esc(clock(R.finishedAt))}` : 'Still running'}</span><span>meepzo-be ${esc((m.start?.head || '').slice(0, 8))} “${esc(m.start?.subject || '')}”</span><span>Test copy: port 3100, database magnozy_ti</span></div>
</header>

<div class="verdict ${verdict.tone}"><div class="big">${verdict.tone === 'good' ? '✓' : verdict.tone === 'run' ? '…' : verdict.tone === 'warn' ? '!' : '✗'}</div><h2>${esc(verdict.title)}</h2><p class="muted">${esc(verdict.text)}</p>
  <div class="counts">${stackBar(all)}<span class="ok"><b>${all.pass}</b> passed</span><span class="no"><b>${all.fail}</b> failed</span><span class="nf"><b>${all.info}</b> info</span><span class="sk"><b>${all.skip}</b> skipped</span></div>
</div>

<section><h2>Every area at a glance</h2><div class="tiles">${byArea.map(areaTile).join('')}</div></section>

${notes ? `<section><h2>What this means</h2><ul class="list">${notes}</ul></section>` : ''}

<section><h2>Problems found</h2>${failList ? `<p class="muted">Each failed test, with what the fake saw. “meepzo-be answered …” is meepzo-be's own answer.</p><ul class="list">${failList}</ul>` : '<p class="ok">No test failed.</p>'}</section>

<section><h2>Limits: just under and just over</h2><p class="muted">meepzo-be's rules (read from its code and plan list), and what it really did when the fake went under and over each one.</p>
<div class="tbl"><table><thead><tr><th>Limit</th><th>meepzo-be's rule</th><th>Under the limit</th><th>Over the limit</th><th>Result</th></tr></thead><tbody>${limits || '<tr><td colspan="5" class="muted">Not run yet.</td></tr>'}</tbody></table></div></section>

<section><h2>Timing</h2>
<div class="grid2">
  <div class="card"><h3>One user's steps</h3>${barChart(flowBars)}</div>
  <div class="card"><h3>Webhook answer time</h3><p class="muted small">How long meepzo-be took to answer each webhook (it stores it and answers 200 first).</p>${barChart(hookBars)}</div>
  <div class="card"><h3>Gaps between sends</h3><p class="muted small">meepzo-be spaces out opening DMs and public replies on purpose.</p>${barChart(gapBars)}</div>
  ${multi ? `<div class="card"><h3>3 accounts at the same time</h3><div class="tbl"><table><thead><tr><th>Account</th><th>Right account</th><th class="n">Comment → DM</th><th class="n">DM → answer</th></tr></thead><tbody>${multi}</tbody></table></div></div>` : ''}
</div>
${accRows ? `<div class="tbl"><table><thead><tr><th>Account</th><th class="n">Webhooks</th><th class="n">Answer p50 / p95</th><th class="n">Opening DMs</th><th class="n">Public replies</th><th>meepzo-be calls by kind</th><th>Error answers (on purpose too)</th><th class="n">Red checks</th></tr></thead><tbody>${accRows}</tbody></table></div><p class="muted small">Red checks: calls where the fake saw something unlike Meta. Error answers include the ones the tests caused on purpose.</p>` : ''}
</section>

<section><h2>Timeline of the night</h2><div class="card">${timeline(R.phases)}</div></section>

<section><h2>Bulk runs</h2>${bulk ? `<div class="bulks">${bulk}</div>` : '<p class="muted">Not run yet.</p>'}</section>

<section><h2>Every test</h2>${phases}</section>

<section><h2>Safety</h2><div class="card">
  <p>meepzo-be files at the start: <span class="mono">${esc((m.start?.head || '').slice(0, 12))}</span>, ${m.start?.status ? `${esc(m.start.status.split('\n').length)} files with local changes (yours)` : 'no local changes'}, <span class="mono">.env.local ${esc(m.start?.envLocal || '')}</span>.</p>
  <p>At the end: ${m.end ? `<span class="mono">${esc(m.end.head.slice(0, 12))}</span>, git status ${m.end.status === m.start?.status ? 'the same' : 'different'}, <span class="mono">.env.local ${esc(m.end.envLocal)}</span> ${m.end.envLocal === m.start?.envLocal ? '(same)' : '(different!)'}` : 'not checked yet'}.</p>
  <p>Your real meepzo-be (port 3000, database meepzo, tunnel) was never stopped or called by the run. All test data went to the test database magnozy_ti.</p>
  ${m.proOverrides ? `<p class="small muted">PRO for the test team (magnozy_ti only), through meepzo-be's admin route: ${esc(m.proOverrides.join(' · '))}</p>` : ''}
  ${fixes ? `<h3>Fixes made to the fake during the night</h3><ul>${fixes}</ul>` : ''}
</div></section>

<section><h2>Not tested</h2><ul>${notTested}</ul></section>

<section><h2>How to read the codes</h2><div class="card keys">
  <span><code>A1</code> webhook setup check</span><span><code>A2</code> an event (webhook) to meepzo-be</span><span><code>A3 / A4</code> remove app / delete data</span><span><code>L1</code> Meta login page</span>
  <span><code>B1</code> login code → token</span><span><code>B2 B3 B6</code> business, accounts, permissions</span><span><code>B4 B5</code> webhooks on / off</span><span><code>B7 B8 B9</code> posts, stories, one post</span>
  <span><code>B10</code> profile and follow check</span><span><code>B11</code> send a DM</span><span><code>B12</code> public reply</span><span><code>B13–B24</code> account, checks, comments, files, ads</span>
</div></section>
</div>`;
}

/** Notes and fixes written during the night next to results.json (the runner rewrites results.json). */
function withExtra(R, outDir) {
  try {
    const x = JSON.parse(readFileSync(join(outDir, 'extra.json'), 'utf8'));
    const notes = [...(R.notes || [])];
    for (const n of x.notes || []) if (!notes.some((m) => m.id && m.id === n.id)) notes.push(n);
    // Tests re-checked during the night: a new status, with the reason added to the detail.
    // A key "P4|name" is for that phase only (the same test runs in several phases); a plain name is for all.
    const reclass = x.reclass || {};
    const phases = (R.phases || []).map((p) => ({
      ...p,
      tests: p.tests.map((t) => {
        const r = reclass[`${p.id}|${t.name}`] || reclass[t.name];
        return r ? { ...t, status: r.status, detail: `${r.why} (First result: ${t.status}${t.detail ? `, ${t.detail}` : ''})` } : t;
      }),
    }));
    if ((x.tests || []).length) {
      phases.push({ id: 'PX', title: 'Extra checks during the night', what: 'Checks made by hand during the night to explain a result.', startedAt: Math.min(...x.tests.map((t) => t.at || R.startedAt)), endedAt: Math.max(...x.tests.map((t) => (t.at || R.startedAt) + (t.ms || 0))), tests: x.tests });
    }
    return { ...R, phases, notes, fixes: [...(R.fixes || []), ...(x.fixes || []).filter((f) => !(R.fixes || []).includes(f))], notTested: [...(R.notTested || []), ...(x.notTested || [])] };
  } catch {
    return R;
  }
}

export function buildReport(R0, outDir) {
  const R = withExtra(R0, outDir);
  const body = page(R);
  writeFileSync(join(outDir, 'report-artifact.html'), body);
  writeFileSync(join(outDir, 'report.html'), `<!doctype html>\n<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><style>:root{padding-top:env(safe-area-inset-top,0px);padding-bottom:env(safe-area-inset-bottom,0px)}body{margin:0}img{max-width:100%}[hidden]{display:none!important}</style></head><body>\n${body}\n</body></html>\n`);
}
