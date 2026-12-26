// The Mockgram test run page: top = "This run" box, left = tests by category (drop-downs, one open at a time),
// center = what this test is + before you start + result (or the planned steps), right = flow.
// GROUPS, RUN and CASES are written above this by build.mjs from the test list and the run folder.
// GROUPS: [no, name, size, fails, done]. A card with result null has not run in this run yet.
const esc = (s) => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// The test list's own marks: `code` and **bold**. Everything else stays plain text.
const md = (s) => esc(s).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
const RESULT_TEXT = { pass: 'PASS', fail: 'FAIL', not_run: 'NOT RUN', not_possible: 'NOT POSSIBLE' };
const RHEAD = { pass: '', fail: 'bad', not_run: 'nr', not_possible: 'np' };
const NOTE_NAME = { note: 'Note', check: 'Check', realCheck: 'Real Instagram check needed' };
const took = (s) => (s < 120 ? `${s} s` : s < 7200 ? `${Math.floor(s / 60)} min ${s % 60} s` : `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`);
const when = (ms, seconds = false) => (ms ? new Date(ms).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', ...(seconds ? { second: '2-digit' } : {}), timeZone: 'Asia/Kolkata' }) : '—');

// No test in the address: the first failed test, else the newest finished one, else the first test.
function firstCase() {
  return CASES.find((c) => c.result === 'fail') || CASES.filter((c) => c.result).sort((a, b) => b.ranAt - a.ranAt)[0] || CASES[0];
}
function current() {
  const id = (location.hash.slice(1) || '').toUpperCase();
  return CASES.find((c) => c.id === id) || firstCase();
}

function pill(r) {
  if (r.notSent) return '<span class="pill none">not sent</span>';
  if (r.status == null) return '<span class="pill noans">no answer</span>';
  const ok = r.status < 400;
  return `<span class="pill ${ok ? 'ok' : 'refused'}">${ok ? '✓ ' : ''}${esc(r.status)}</span>`;
}

// The mark of a test in the left list: passed / failed (checks passed of all), not run, not possible, not run yet.
function mark(x) {
  const passed = x.checks.filter((k) => k.ok).length;
  if (x.result === 'pass') return `<span class="mk pass">✓ ${passed}/${x.checks.length}</span>`;
  if (x.result === 'fail') return `<span class="mk fail">✗ ${x.checks.length ? `${passed}/${x.checks.length}` : 'failed'}</span>`;
  if (x.result === 'not_run') return '<span class="mk nr">– not run</span>';
  if (x.result === 'not_possible') return '<span class="mk np">⊘ not possible</span>';
  if (x.running) return '<span class="mk run">● running</span>';
  return '<span class="mk wait">not run yet</span>';
}

/* ---------------- the "This run" box ---------------- */

function renderRun() {
  const r = RUN;
  const zero = (n) => (n ? '' : ' zero');
  const now = r.runningNow || [];
  const running = now.length
    ? now.slice(0, 8).map((id) => `<a href="#${id.toLowerCase()}" title="${esc((CASES.find((x) => x.id === id) || { title: '' }).title)}">${id}</a>`).join('') + (now.length > 8 ? ` +${now.length - 8}` : '')
    : 'nothing';
  document.getElementById('runstats').innerHTML = `
    <span class="rs"><b>Started</b>${when(r.startedAt)}</span>
    <span class="rs"><b>Done</b>${r.done} of ${r.total}</span>
    <span class="rs pass${zero(r.pass)}">✓ ${r.pass} passed</span>
    <span class="rs fail${zero(r.fail)}">✗ ${r.fail} failed</span>
    <span class="rs nr${zero(r.not_run)}">– ${r.not_run} not run</span>
    <span class="rs np${zero(r.not_possible)}">⊘ ${r.not_possible} not possible</span>
    <span class="rs nr">${r.waiting} not run yet</span>
    <span class="rs"><b>Running now</b>${running}</span>
    ${r.endedAt ? `<span class="rs"><b>Ended</b>${when(r.endedAt)}</span>` : ''}
    <span class="rs"><b>Updated</b>${when(r.updatedAt || r.builtAt, true)}</span>`;
  const seg = (cls, n) => (n ? `<span class="${cls}" style="width:${(n / r.total) * 100}%" title="${n}"></span>` : '');
  document.getElementById('runbar').innerHTML = seg('fail', r.fail) + seg('pass', r.pass) + seg('np', r.not_possible) + seg('nr', r.not_run);
}

/* ---------------- layout ---------------- */

// Tablet: put the flow under the details in one scrolling column.
function arrange() {
  const app = document.getElementById('app');
  const center = app.querySelector('.center');
  const right = app.querySelector('.right');
  const tablet = window.matchMedia('(max-width: 1100px) and (min-width: 721px)').matches;
  let col = app.querySelector('.main-col');
  if (tablet && !col) {
    col = document.createElement('div');
    col.className = 'main-col';
    app.appendChild(col);
    col.append(center, right);
  } else if (!tablet && col) {
    app.append(center, right);
    col.remove();
  }
}

// Left list: each category opens and closes like a drop-down; one is open at a time. Failed tests come first (build.mjs).
let openGroup = null;
function renderList() {
  const c = current();
  document.getElementById('count').textContent = `· ${CASES.length}`;
  document.getElementById('list').innerHTML = GROUPS.map(([no, name, size, fails, done]) => {
    const mine = CASES.filter((x) => x.group === no);
    const isOpen = openGroup === no && mine.length;
    const items = isOpen ? mine.map((x) => `<li><a href="#${x.id.toLowerCase()}" class="${x === c ? 'on' : ''} ${x.result === 'fail' ? 'is-fail' : ''}">
        <span class="row1"><span class="id">${x.id}</span>${mark(x)}</span>
        <span class="t" title="${esc(x.title.replace(/`/g, ''))}">${md(x.title)}</span></a></li>`).join('') : '';
    return `<li class="group ${mine.length ? '' : 'empty'} ${isOpen ? 'open' : ''}">
      <button class="gname" data-group="${no}" ${mine.length ? '' : 'disabled'} aria-expanded="${isOpen ? 'true' : 'false'}">
        <span class="chev">${isOpen ? '▾' : '▸'}</span><span class="gtext">${esc(name)}</span>${fails ? `<span class="gfail">✗ ${fails}</span>` : ''}<span class="gsize" title="done in this run / tests">${done}/${size}</span>
      </button>
      ${mine.length ? `<ul>${items}</ul>` : ''}</li>`;
  }).join('');
}

/* ---------------- center ---------------- */

function aboutHtml(c) {
  const lines = c.inShort.map((l) => `<b>${esc(l.key)}</b><span>${md(l.text)}</span>`).join('');
  return `<div class="about"><div class="gwt">${lines}</div>${c.passWhen ? `<div class="expect"><b>Expect:</b> ${md(c.passWhen)}</div>` : ''}</div>`;
}

function stepsHtml(c) {
  return `<div class="steps"><span class="rh">#</span><span class="rh">Do</span><span class="rh">Check</span>
    ${c.steps.map((s) => `<span class="sn">${esc(s.n)}</span><span>${md(s.do)}</span><span>${md(s.check)}</span>`).join('')}</div>`;
}
function notesHtml(c) {
  return c.notes.length ? `<div class="notes">${c.notes.map((n) => `<div class="nbox ${esc(n.kind)}"><b>${n.kind === 'note' ? '' : '⚠ '}${NOTE_NAME[n.kind] || 'Note'}:</b>${md(n.text)}</div>`).join('')}</div>` : '';
}

function resultHtml(c) {
  if (!c.result) {
    return `<div class="result"><div class="rhead wait"><span class="big">NOT RUN YET</span><span>${c.running ? 'Running now. The result shows after it ends.' : 'This test has not run in this run yet.'}</span></div></div>`;
  }
  const passed = c.checks.filter((k) => k.ok).length;
  const counts = c.checks.length ? `<span>${passed} of ${c.checks.length} checks passed</span>` : '';
  const note = c.note ? `<div class="reason">${esc(c.note)}</div>` : '';
  const grid = c.checks.length ? `<div class="rgrid">
        <span class="rh"></span><span class="rh">What we check</span><span class="rh">What happened</span>
        ${c.checks.map((k) => `<span class="rok ${k.ok ? '' : 'no'}">${k.ok ? '✓' : '✗'}</span><span>${esc(k.check)}</span><span class="rg ${k.ok ? '' : 'no'}">${esc(k.happened)}</span>`).join('')}
      </div>` : '';
  return `<div class="result">
      <div class="rhead ${RHEAD[c.result] ?? 'nr'}"><span class="big">${RESULT_TEXT[c.result] || esc(c.result).toUpperCase()}</span>${counts}</div>
      ${note}${grid}
    </div>`;
}

function renderDetails(c) {
  const level = (c.priority || '').toLowerCase() === 'high' ? 'high' : '';
  const mg = /^ready/i.test(c.mockgram) ? 'ready' : /^needs change/i.test(c.mockgram) ? 'change' : '';
  const foot = c.result
    ? `Ran: ${when(c.ranAt)} IST${c.took != null ? ` · took ${took(c.took)}` : ''}${c.account ? ` · @${esc(c.account)}` : ''}`
    : '';
  const warn = c.missingCalls ? `<p class="warnline">⚠ ${c.missingCalls} calls of Mockgram's log could not be read, so the flow may miss them.</p>` : '';
  const more = `<p><b>Why it matters:</b> ${md(c.why)}</p>${c.failWhen ? `<p><b>Fail when:</b> ${md(c.failWhen)}</p>` : ''}${c.code ? `<p><b>Code:</b> ${md(c.code)}</p>` : ''}`;
  const plan = c.result
    ? `<details class="more-info"><summary>The planned steps (${c.steps.length}) and notes</summary>${stepsHtml(c)}${notesHtml(c)}${more}</details>`
    : `<h2>Steps</h2>${stepsHtml(c)}${notesHtml(c)}<details class="more-info"><summary>Why it matters and code</summary>${more}</details>`;
  document.getElementById('details').innerHTML = `
    <p class="goal">${c.id} · ${md(c.title)}</p>
    <div class="chips"><span class="chip ${level}">Priority: ${esc(c.priority || '—')}</span><span class="chip ${mg}">Mockgram: ${md(c.mockgram || '—')}</span></div>
    <h2>What this test is</h2>
    ${aboutHtml(c)}
    <h2>Before you start</h2>
    <div class="before">${md(c.before || '—')}</div>
    <h2>Result</h2>
    ${resultHtml(c)}
    ${foot ? `<p class="foot">${foot}</p>` : ''}${warn}
    ${plan}`;
}

/* ---------------- right: flow ---------------- */

function msgHtml(m) {
  if (!m || (!m.text && !(m.buttons || []).length)) return '';
  return `<div class="msg"><span class="tag">${esc(m.tag)}</span>${esc(m.text)}${(m.buttons || []).map((b) => `<span class="btn">${esc(b)}</span>`).join('')}</div>`;
}

function renderFlow(c) {
  let n = 0;
  const rows = c.flow.map((r) => {
    if (r.side === 'step') return `<div class="owner"><div><span class="stime">${esc(r.time)}</span>Test step: ${esc(r.what)}</div></div>`;
    if (r.side === 'gap') return `<div class="owner gap"><div><span class="stime">${esc(r.time)}</span>… ${esc(r.what)} …</div></div>`;
    const bad = r.bad.length ? `<div class="mcheck">${r.bad.map((b) => `✗ Mockgram check: ${esc(b)}`).join('<br>')}${r.badMore ? ` (+${r.badMore} more)` : ''}</div>` : '';
    const extra = r.extra.length ? `<div class="extra">${r.extra.map(esc).join(' · ')}</div>` : '';
    const card = `<div class="card ${bad ? 'has-bad' : ''}">${r.code ? `<span class="ccode">${esc(r.code)}</span>` : ''}<span class="num">${++n}</span><span class="what">${esc(r.what)}</span>${msgHtml(r.msg)}${extra}${bad}</div>`;
    const dir = r.notSent ? 'none' : r.side === 'user' ? 'right' : 'left';
    const arrow = `<div><div class="arr ${dir}"><span class="lbl">${pill(r)}<span class="time">${esc(r.time)}</span></span><span class="line"></span></div></div>`;
    return r.side === 'user'
      ? `<div class="lane-u">${card}</div>${arrow}<div class="lane-a"></div>`
      : `<div class="lane-u"></div>${arrow}<div class="lane-a">${card}</div>`;
  }).join('');
  const anyCall = c.flow.some((r) => r.side === 'user' || r.side === 'app' || r.side === 'gap');
  document.getElementById('flow').innerHTML = !c.result
    ? `<div class="end">${c.running ? 'Running now.' : 'Not run yet in this run.'} The flow shows here after the test runs: every call between Instagram (Mockgram) and the Magnozy app, and what came back.</div>`
    : `
    <div class="legend"><span>→ Instagram to Magnozy</span><span>← Magnozy to Instagram</span><span>✓ 200 = OK</span><span>orange = refused or error</span><span>Time = from the test start</span></div>
    <div class="seq">
      <div class="head lane-u">👤 User · Instagram</div><div></div><div class="head lane-a">⚙️ Magnozy app</div>
      ${rows || '<div class="lane-u"></div><div></div><div class="lane-a"></div>'}
      <div class="lane-u foot-u"></div><div></div><div class="lane-a foot-a"></div>
    </div>
    ${anyCall ? `<div class="end">${c.calls} call${c.calls === 1 ? '' : 's'} in Mockgram's log for this test.</div>` : '<div class="end">No call went between Instagram and Magnozy in this test. The checks show what was tested.</div>'}`;
}

function render() {
  const c = current();
  if (openGroup !== c.group) { openGroup = c.group; renderList(); showOpenGroup(); } else renderList();
  renderDetails(c);
  renderFlow(c);
  document.querySelectorAll('.center, .right').forEach((p) => { p.scrollTop = 0; });
  fit();
  moreHint();
}

// Desktop only: if the details are a bit taller than the screen, shrink them a little. Then they scroll.
function fit() {
  const desktop = window.matchMedia('(min-width: 1101px)').matches;
  document.querySelectorAll('.center').forEach((panel) => {
    const body = panel.querySelector('.pbody');
    body.style.zoom = '';
    if (!desktop) return;
    const room = panel.clientHeight - panel.querySelector('.ptitle').offsetHeight;
    const need = body.scrollHeight;
    if (need > room) body.style.zoom = String(Math.max(0.85, room / need));
  });
}

// The scrollbars are hidden; this hint shows when the flow has more steps below.
function moreHint() {
  const panel = document.getElementById('right');
  const more = document.getElementById('more');
  const left = panel.scrollHeight - panel.clientHeight - panel.scrollTop;
  more.classList.toggle('show', left > 8 && getComputedStyle(panel).overflowY !== 'visible');
}

// Bring the open category to the top of the list, so its tests show without scrolling.
function showOpenGroup() {
  const btn = document.querySelector('.gname[aria-expanded="true"]');
  const panel = document.querySelector('.left');
  if (!btn || getComputedStyle(panel).overflowY === 'visible') return;
  const title = panel.querySelector('.ptitle');
  const top = btn.getBoundingClientRect().top - panel.getBoundingClientRect().top + panel.scrollTop - (title ? title.offsetHeight : 0) - 4;
  panel.scrollTo({ top, behavior: 'smooth' });
}

window.addEventListener('hashchange', render);
document.getElementById('list').addEventListener('click', (e) => {
  const btn = e.target.closest('.gname');
  if (!btn || btn.disabled) return;
  const no = Number(btn.dataset.group);
  openGroup = openGroup === no ? null : no;
  renderList();
  showOpenGroup();
});
window.addEventListener('resize', () => { arrange(); fit(); moreHint(); showOpenGroup(); });
document.getElementById('right').addEventListener('scroll', moreHint);
document.title = RUN.title;
renderRun();
arrange();
render();
