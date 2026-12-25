// The Tests page (/tests): every case of both lists, their last results, runs with live progress,
// one report per case (#report=ID) and "do it by hand" (#manual=ID). API: lib/routes/cases.js (CASE-API.md).
(function () {
  'use strict';
  var TI = window.TI, $ = TI.$, esc = TI.esc, api = TI.api;
  TI.header('tests', false);

  /* ---------------- small helpers ---------------- */
  var SF_ROWS = ['C', 'SR', 'DK', 'FM', 'DR', 'TA', 'TR', 'SM', 'SP', 'SQ', 'RL'];
  var SF_COLS = ['01', '02', '03', '04', '05', '06', '07', '08'];
  // Group K (bulk): TB-61–TB-64 stop or slow part of the TEST copy (your yes each run); TB-65 changes meepzo-be settings.
  var K_CONFIRM = ['TB-61', 'TB-62', 'TB-63', 'TB-64'];
  var TB65_ID = 'TB-65';
  var K_TEXT = 'This restarts / pauses part of the TEST copy. The real meepzo-be is not touched. Did you say yes?';
  var TB65_TEXT = 'Needs your yes: changes meepzo-be settings';
  var DB_NEEDS = /^(pro_plan|more_accounts(:\d+)?|creator_plan|studio_plan)$/;
  var RES_TEXT = { pass: 'Passed', fail: 'Failed', not_possible: 'Not possible', not_run: 'Not run' };
  var RES_SIGN = { pass: '✅', fail: '❌', not_possible: '⛔', not_run: '⏸' };

  var S = {
    cases: [], byId: {}, errors: [], tab: 'single', sign: 'all', res: 'all', q: '',
    running: false, live: null, batchId: null, lastSeq: 0, timeline: [], follow: true,
    es: null, pollT: null, lanes: null, users: [], posts: [], stories: [], account: null,
    dr: null, man: null, cats: { events: null, errors: null, bulk: null },
  };

  /* text from the .md lists: drop ** and ` marks */
  function plain(s) { return String(s == null ? '' : s).replace(/\*\*|`/g, ''); }
  function resText(r) { return r ? RES_TEXT[r] || r : 'Never run'; }
  function resCls(r) { return r ? 'r-' + r : 'r-none'; }
  function pad(n) { return String(n).padStart(2, '0'); }
  function fmtTime(ms) {
    if (!ms) return '—';
    var d = new Date(ms), now = new Date();
    var t = pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
    return d.toDateString() === now.toDateString() ? t : d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + t;
  }
  function ago(ms) {
    if (!ms) return 'never';
    var s = Math.max(0, Math.round((Date.now() - ms) / 1000));
    if (s < 60) return s + ' s ago';
    if (s < 3600) return Math.round(s / 60) + ' min ago';
    if (s < 86400) return Math.round(s / 3600) + ' h ago';
    return Math.round(s / 86400) + ' days ago';
  }
  function dur(a, b) {
    if (a == null || b == null || isNaN(b - a)) return '—';
    var s = Math.round((b - a) / 1000);
    return s < 60 ? s + ' s' : Math.floor(s / 60) + ' min ' + (s % 60) + ' s';
  }
  function whenOf(latest) { return latest ? latest.endedAt || latest.startedAt : null; }
  function stCls(st) { return st == null ? 'mut' : st >= 200 && st < 300 ? 'ok' : 'bad'; }
  function short(v, n) {
    var s = typeof v === 'string' ? v : JSON.stringify(v);
    s = s == null ? '' : s;
    return s.length > n ? s.slice(0, n - 1) + '…' : s;
  }
  function needTag(n) {
    if (DB_NEEDS.test(n)) return { cls: 'w', text: 'Needs your yes: database change' };
    if (n === 'restart_test_copy') return { cls: 'w', text: 'Needs a restart of the test copy' };
    if (n === 'meepzo_flags') return { cls: 'w', text: 'Needs meepzo-be test flags (restart)' };
    if (n === 'system_confirm') return { cls: 'w', text: 'Needs your yes each run' };
    if (n === 'manual') return { cls: 'n', text: 'By hand only' };
    return { cls: 'n', text: n };
  }
  function copyText(text) {
    if (navigator.clipboard && window.isSecureContext) return navigator.clipboard.writeText(text);
    var ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    try { document.execCommand('copy'); } finally { ta.remove(); }
    return Promise.resolve();
  }
  /* the deep link of a case: #report=TS-12 (with &run=<file>) or #manual=TB-3; the id is URL-encoded */
  function hashTo(mode, id, run) { return '#' + mode + '=' + encodeURIComponent(id) + (run ? '&run=' + encodeURIComponent(run) : ''); }
  /* GET that gives null on 404 (a route another helper may not have finished) */
  async function tryGet(path) {
    try { return await api('GET', path); } catch (e) { return null; }
  }

  /* ---------------- loading the cases ---------------- */
  async function loadCases() {
    try {
      var r = await api('GET', '/test/cases');
      S.cases = r.cases || [];
      S.errors = r.errors || [];
      S.byId = {};
      S.cases.forEach(function (c) { S.byId[c.id] = c; });
      if (r.running && !S.running) watchRun();
      renderAll();
    } catch (e) {
      $('tsNote').textContent = 'The fake is not answering: ' + e.message;
      TI.say('Could not load the cases: ' + e.message, true);
    }
  }
  async function loadLanes() {
    var r = await tryGet('/test/cases/lanes');
    if (!r) return;
    S.lanes = r;
    $('tsLanes').textContent = r.lanes.length
      ? r.lanes.length + ' lane' + (r.lanes.length > 1 ? 's' : '') + ' now: ' + r.lanes.map(function (l) { return '@' + l.account; }).join(', ') + (r.lanes.length === 1 ? ' (cases run one by one)' : '')
      : r.note || 'No lane: no fake account is connected in meepzo-be now.';
  }
  async function loadCatalogs() {
    var all = await Promise.all([tryGet('/test/events/catalog'), tryGet('/test/errors/catalog'), tryGet('/test/bulk/options-catalog')]);
    S.cats.events = all[0];
    S.cats.errors = all[1];
    S.cats.bulk = all[2];
  }
  /* account header, users, posts and stories of the shown account */
  async function loadFake() {
    try {
      var st = await api('GET', '/test/state');
      TI.renderAccount(st);
      S.account = st.account;
      S.users = st.users || [];
      S.posts = st.posts || [];
      S.stories = st.stories || [];
      if (S.man) renderManUsers();
    } catch (e) { /* the header just keeps its old state */ }
  }

  /* ---------------- summary and coverage ---------------- */
  function renderSummary() {
    var all = S.cases, n = all.length;
    var cnt = { pass: 0, fail: 0, not_possible: 0, not_run: 0, never: 0 }, last = 0;
    all.forEach(function (c) {
      if (!c.latest) cnt.never++;
      else cnt[c.latest.result] = (cnt[c.latest.result] || 0) + 1;
      var w = whenOf(c.latest);
      if (w > last) last = w;
    });
    var tile = function (k, label, v, extra) { return '<div class="ts-stat ' + k + '"><b>' + v + '</b><span>' + label + '</span>' + (extra ? '<small>' + extra + '</small>' : '') + '</div>'; };
    $('tsStats').innerHTML =
      tile('', 'Total', n, all.filter(function (c) { return c.list === 'bulk'; }).length + ' bulk · ' + all.filter(function (c) { return c.list === 'single'; }).length + ' single') +
      tile('r-pass', 'Passed', cnt.pass) +
      tile('r-fail', 'Failed', cnt.fail) +
      tile('r-not_possible', 'Not possible', cnt.not_possible) +
      tile('r-not_run', 'Not run', cnt.not_run + cnt.never, cnt.never + ' never run') +
      tile('', 'Last run', last ? fmtTime(last) : '—', last ? ago(last) : '');
    $('tsNote').textContent = n + ' cases · ' + (S.running ? 'a run is going' : 'nothing running');
    renderCoverage();
    var errs = S.errors || [];
    $('tsErrs').hidden = !errs.length;
    if (errs.length) $('tsErrs').innerHTML = '<b>' + errs.length + ' case file problem' + (errs.length > 1 ? 's' : '') + ' (left out):</b><ul>' + errs.map(function (e) { return '<li>' + esc(typeof e === 'string' ? e : (e.file ? e.file + ': ' : '') + (e.id ? e.id + ': ' : '') + (e.error || e.message || JSON.stringify(e))) + '</li>'; }).join('') + '</ul>';
  }

  function renderCoverage() {
    var auto = [], manDef = [], manMd = [], noDef = [], ex = { k: [], tb65: [], db: [], restart: [], blocked: [], hand: [] };
    S.cases.forEach(function (c) {
      var d = c.def;
      if (!d) noDef.push(c.id);
      if (d && d.auto) auto.push(c.id);
      if (d && d.manual && d.manual.steps && d.manual.steps.length) manDef.push(c.id);
      else manMd.push(c.id);
      if (K_CONFIRM.indexOf(c.id) >= 0) ex.k.push(c.id);
      if (c.id === TB65_ID) ex.tb65.push(c.id);
      var needs = (d && d.needs) || [];
      if (needs.some(function (x) { return DB_NEEDS.test(x); })) ex.db.push(c.id);
      if (needs.indexOf('restart_test_copy') >= 0 || needs.indexOf('meepzo_flags') >= 0) ex.restart.push(c.id);
      if (d && d.blocked) ex.blocked.push(c.id);
      if (needs.indexOf('manual') >= 0) ex.hand.push(c.id);
    });
    var n = S.cases.length;
    $('tsCovSum').textContent = '· ' + auto.length + ' of ' + n + ' run by themselves · every case can be done by hand';
    var ids = function (list) { return list.length ? list.map(function (id) { return '<a href="' + esc(hashTo('report', id)) + '" class="ts-idchip ' + resCls(S.byId[id] && S.byId[id].latest && S.byId[id].latest.result) + '">' + esc(id) + '</a>'; }).join('') : '<span class="hint">none</span>'; };
    var line = function (title, why, list) { return '<div class="ts-ex"><div><b>' + title + '</b><small>' + why + '</small></div><div class="ts-chips">' + ids(list) + '</div></div>'; };
    $('tsCovBody').innerHTML =
      '<div class="ts-covn">' +
      '<div><b>' + auto.length + '</b><span>automatic runners</span><small>a case file with run(t)</small></div>' +
      '<div><b>' + n + '</b><span>manual mode</span><small>' + manDef.length + ' with steps from the case file, ' + manMd.length + ' from the .md list</small></div>' +
      '<div><b>' + noDef.length + '</b><span>no case file yet</span><small>by hand only for now</small></div>' +
      '</div>' +
      '<p class="lab">Exceptions (they wait for you)</p>' +
      line('Group K: ' + K_CONFIRM[0] + '–' + K_CONFIRM[K_CONFIRM.length - 1], 'Need your yes each run: ' + K_TEXT.replace(' Did you say yes?', ''), ex.k) +
      line('Group K: ' + TB65_ID, TB65_TEXT + '.', ex.tb65) +
      line('Database change', 'Needs your yes: database change (a plan or more accounts). The page never changes the database.', ex.db) +
      line('Restart needed', 'The test copy must be restarted by you first; then tick "I restarted it" when you run.', ex.restart) +
      line('Blocked by meepzo-be', 'Never run: the result is "not possible" with the reason.', ex.blocked) +
      line('By hand only', 'No automatic runner on purpose.', ex.hand);
  }

  /* ---------------- filters ---------------- */
  function signOk(c) {
    var s = S.sign;
    if (s === 'all') return true;
    if (s === 'tested') return c.sign === 'rt' || c.sign === 'done';
    return c.sign === s;
  }
  function resOk(c) {
    var r = S.res, l = c.latest;
    if (r === 'all') return true;
    if (r === 'not_run') return !l || l.result === 'not_run';
    return !!l && l.result === r;
  }
  function qOk(c) {
    if (!S.q) return true;
    var f = c.fields || {};
    var hay = (c.id + ' ' + (c.group || '') + ' ' + (f.code && f.path ? f.code + ' ' + f.path + ' ' : '') + c.title + ' ' + (c.groupName || '') + ' ' + (c.statusText || '')).toLowerCase();
    return S.q.split(/\s+/).every(function (w) { return hay.indexOf(w) >= 0; });
  }
  function shown(c) { return signOk(c) && resOk(c) && qOk(c); }

  $('fSign').onclick = function (e) {
    var b = e.target.closest('[data-sign]');
    if (!b) return;
    S.sign = b.dataset.sign;
    this.querySelectorAll('[data-sign]').forEach(function (x) { x.classList.toggle('on', x === b); });
    renderLists();
  };
  $('fRes').onclick = function (e) {
    var b = e.target.closest('[data-res]');
    if (!b) return;
    S.res = b.dataset.res;
    this.querySelectorAll('[data-res]').forEach(function (x) { x.classList.toggle('on', x === b); });
    renderLists();
  };
  var qT;
  $('fQ').oninput = function () {
    clearTimeout(qT);
    var v = this.value;
    qT = setTimeout(function () { S.q = v.trim().toLowerCase(); renderLists(); }, 150);
  };

  /* ---------------- tabs ---------------- */
  function setTab(t) {
    S.tab = t;
    try { localStorage.setItem('ti.tests.tab', t); } catch (e) {}
    $('tabBulk').classList.toggle('on', t === 'bulk');
    $('tabSingle').classList.toggle('on', t === 'single');
    $('tabBulk').setAttribute('aria-selected', t === 'bulk');
    $('tabSingle').setAttribute('aria-selected', t === 'single');
    $('paneBulk').hidden = t !== 'bulk';
    $('paneSingle').hidden = t !== 'single';
    renderLists();
  }
  document.querySelector('.ts-tabs').onclick = function (e) {
    var b = e.target.closest('[data-tab]');
    if (b) setTab(b.dataset.tab);
  };

  /* ---------------- lists ---------------- */
  function rowHtml(c) {
    var d = c.def, l = c.latest, r = l && l.result;
    var tags = '';
    if (!d) tags += '<span class="tag n">no case file yet</span>';
    else {
      if (d.auto) tags += '<span class="tag f">auto</span>';
      if (d.blocked) tags += '<span class="tag w" title="' + esc(d.blocked) + '">blocked by meepzo-be</span>';
      (d.needs || []).forEach(function (n) { var t = needTag(n); tags += '<span class="tag ' + t.cls + '">' + esc(t.text) + '</span>'; });
      if (d.lane && d.lane !== 'any') tags += '<span class="tag n">lane: ' + esc(d.lane) + '</span>';
    }
    if (K_CONFIRM.indexOf(c.id) >= 0) tags += '<span class="tag w">needs your yes each run</span>';
    if (c.id === TB65_ID) tags += '<span class="tag w">' + esc(TB65_TEXT) + '</span>';
    if (l && l.mode === 'manual') tags += '<span class="tag w">by hand</span>';
    var canRun = !!d && !S.running;
    var live = S.live && S.live.running && (S.live.current || []).indexOf(c.id) >= 0;
    return '<div class="ts-row' + (live ? ' is-live' : '') + '" data-id="' + esc(c.id) + '">' +
      '<a class="ts-id" href="' + esc(hashTo('report', c.id)) + '">' + esc(c.id) + '</a>' +
      '<div class="ts-ttl"><b>' + esc(plain(c.title)) + '</b><small>' + tags + (l && l.reason ? '<span class="ts-reason">' + esc(short(l.reason, 160)) + '</span>' : '') + '</small></div>' +
      '<span class="ts-sign" title="' + esc(c.statusText || '') + '">' + esc(c.signText || '—') + '</span>' +
      '<a class="ts-res ' + resCls(r) + '" href="' + esc(hashTo('report', c.id)) + '">' + (live ? '<span class="spin sm"></span>Running' : (r ? RES_SIGN[r] + ' ' : '') + resText(r)) + '</a>' +
      '<span class="ts-when" title="' + esc(fmtTime(whenOf(l))) + '">' + (l ? ago(whenOf(l)) : '—') + '</span>' +
      '<div class="ts-rbtns"><button class="btn sm mint" type="button" data-run="' + esc(c.id) + '"' + (canRun ? '' : ' disabled') + ' title="' + (d ? 'Run this case now' : 'No case file yet: do it by hand') + '">Run</button>' +
      '<a class="btn sm" href="' + esc(hashTo('manual', c.id)) + '">Do it by hand</a></div>' +
      '</div>';
  }
  function groupsOf(list) {
    var out = [], by = {};
    S.cases.forEach(function (c) {
      if (c.list !== list) return;
      if (!by[c.group]) { by[c.group] = { id: c.group, name: c.groupName || '', cases: [] }; out.push(by[c.group]); }
      by[c.group].cases.push(c);
    });
    return out;
  }
  function groupCounts(cases) {
    var p = 0, f = 0, o = 0;
    cases.forEach(function (c) { var r = c.latest && c.latest.result; if (r === 'pass') p++; else if (r === 'fail') f++; else o++; });
    return '<span class="g-c r-pass">' + p + ' passed</span><span class="g-c r-fail">' + f + ' failed</span><span class="g-c">' + o + ' other</span>';
  }
  var openGroups = {};
  function listHtml(list) {
    var groups = groupsOf(list), shownN = 0;
    var html = groups.map(function (g) {
      var rows = g.cases.filter(shown);
      shownN += rows.length;
      if (!rows.length) return '';
      var isOpen = openGroups[list + g.id] !== undefined ? openGroups[list + g.id] : g.id !== 'SF';
      var anyDef = g.cases.some(function (c) { return c.def; });
      return '<details class="ts-group" data-g="' + esc(list + g.id) + '"' + (isOpen || S.q ? ' open' : '') + '>' +
        '<summary class="ts-gh"><b class="gid">' + esc(g.id) + '</b><span class="gname">' + esc(g.name) + '</span>' +
        '<span class="gcount">' + rows.length + (rows.length !== g.cases.length ? ' of ' + g.cases.length : '') + ' cases</span>' + groupCounts(g.cases) +
        '<span class="grow"></span><button class="btn sm lav" type="button" data-run-group="' + esc(g.id) + '"' + (S.running || !anyDef ? ' disabled' : '') + '>Run group</button></summary>' +
        '<div class="ts-rows"><div class="ts-row ts-rhead" aria-hidden="true"><span>ID</span><span>Title</span><span>Status</span><span>Last result</span><span class="ts-when">When</span><span></span></div>' + rows.map(rowHtml).join('') + '</div></details>';
    }).join('');
    return { html: html || '<p class="empty"><b>No case matches</b>Change the filters or the search.</p>', n: shownN };
  }
  function renderLists() {
    var b = listHtml('bulk'), s = listHtml('single');
    $('tabBulk').querySelector('span').textContent = S.cases.filter(function (c) { return c.list === 'bulk'; }).length;
    $('tabSingle').querySelector('span').textContent = S.cases.filter(function (c) { return c.list === 'single'; }).length;
    if (S.tab === 'bulk') $('listBulk').innerHTML = b.html;
    else $('listSingle').innerHTML = s.html;
    $('tsShown').textContent = (S.tab === 'bulk' ? b.n : s.n) + ' shown';
    if (S.tab === 'single') renderGrid();
  }
  document.addEventListener('toggle', function (e) {
    var d = e.target;
    if (d.classList && d.classList.contains('ts-group')) openGroups[d.dataset.g] = d.open;
  }, true);

  /* the SF grid: 11 ways × 8 paths */
  function renderGrid() {
    var sf = S.cases.filter(function (c) { return c.group === 'SF'; });
    if (!sf.length) { $('sfGrid').innerHTML = ''; return; }
    var paths = {}, ways = {}, cells = {};
    sf.forEach(function (c) { var f = c.fields || {}; if (f.path) paths[f.path] = f.what; if (f.code) ways[f.code] = f.way; if (f.code && f.path) cells[f.code + '|' + f.path] = c; });
    var cnt = { pass: 0, fail: 0, other: 0 };
    sf.forEach(function (c) { var r = c.latest && c.latest.result; if (r === 'pass') cnt.pass++; else if (r === 'fail') cnt.fail++; else cnt.other++; });
    var h = '<div class="ts-gridh"><b>SF · User paths</b><span class="hint">11 ways × 8 paths. Colour = last result. Click a cell for its report or to do it by hand.</span><span class="grow"></span>' +
      '<span class="g-c r-pass">' + cnt.pass + ' passed</span><span class="g-c r-fail">' + cnt.fail + ' failed</span><span class="g-c">' + cnt.other + ' other</span>' +
      '<button class="btn sm lav" type="button" data-run-group="SF"' + (S.running ? ' disabled' : '') + '>Run SF</button></div>';
    h += '<div class="ts-sfgrid" role="grid" aria-label="SF grid"><div class="sf-corner"></div>' + SF_COLS.map(function (p) { return '<div class="sf-col" title="' + esc(paths[p] || '') + '"><b>' + p + '</b><small>' + esc(short(paths[p] || '', 34)) + '</small></div>'; }).join('');
    SF_ROWS.forEach(function (code) {
      h += '<div class="sf-row" title="' + esc(ways[code] || '') + '"><b>' + code + '</b><small>' + esc(short(ways[code] || '', 22)) + '</small></div>';
      SF_COLS.forEach(function (p) {
        var c = cells[code + '|' + p];
        if (!c) { h += '<div class="sf-cell empty"></div>'; return; }
        var r = c.latest && c.latest.result, live = S.live && S.live.running && (S.live.current || []).indexOf(c.id) >= 0;
        h += '<a class="sf-cell ' + resCls(r) + (shown(c) ? '' : ' dim') + (live ? ' is-live' : '') + '" href="' + esc(hashTo(c.latest ? 'report' : 'manual', c.id)) + '" title="' + esc(c.id + ' (' + code + ' · path ' + p + ') · ' + c.title + ' · ' + resText(r) + (c.statusText ? ' · ' + c.statusText : '')) + '">' +
          '<span data-p="' + p + '">' + esc(c.id) + '</span><i>' + esc(c.signText || '') + '</i></a>';
      });
    });
    h += '</div><div class="legend ts-leg"><span><i class="sw r-pass"></i>passed</span><span><i class="sw r-fail"></i>failed</span><span><i class="sw r-not_possible"></i>not possible</span><span><i class="sw r-not_run"></i>not run</span><span><i class="sw r-none"></i>never run</span></div>';
    $('sfGrid').innerHTML = h;
  }

  function renderAll() {
    renderSummary();
    renderLists();
    $('bRunAll').disabled = S.running;
    $('bRunShown').disabled = S.running;
  }

  /* ---------------- running ---------------- */
  function confirmFor(ids) {
    // What needs a yes in this run: group K (TB-61–TB-64, TB-65) and cases that need a restart first.
    var k = ids.filter(function (id) { return K_CONFIRM.indexOf(id) >= 0; });
    var tb65 = ids.indexOf(TB65_ID) >= 0;
    var restart = [], flags = [];
    ids.forEach(function (id) {
      var d = S.byId[id] && S.byId[id].def;
      var n = (d && d.needs) || [];
      if (n.indexOf('restart_test_copy') >= 0) restart.push(id);
      if (n.indexOf('meepzo_flags') >= 0) flags.push(id);
    });
    return { k: k, tb65: tb65, restart: restart, flags: flags, any: k.length || tb65 || restart.length || flags.length };
  }
  /* Asks for the yes. Returns { confirm, yes } or null (cancelled). */
  function askYes(ids) {
    var need = confirmFor(ids);
    if (!need.any) return Promise.resolve({ confirm: false, yes: [] });
    return new Promise(function (resolve) {
      var single = ids.length === 1;
      var parts = [];
      if (need.k.length) {
        parts.push(single
          ? '<p class="ts-cf-big">' + esc(K_TEXT) + '</p><p class="hint">Case ' + esc(ids[0]) + '. Press "Yes, run it" only if you said yes.</p>'
          : '<label class="ts-cf-row"><input type="checkbox" id="cfK"><span><b>' + esc(need.k.join(', ')) + '</b>' + esc(K_TEXT) + '<small>Not ticked: these cases end as "not run, waiting for your yes".</small></span></label>');
      }
      if (need.tb65) parts.push(single && !need.k.length ? '<p class="ts-cf-big">' + esc(TB65_TEXT) + ' (of the TEST copy only).</p><p class="hint">Press "Yes, run it" only if you said yes.</p>' : '<label class="ts-cf-row"><input type="checkbox" id="cfTB65"><span><b>' + esc(TB65_ID) + '</b>' + esc(TB65_TEXT) + ' (of the TEST copy only).</span></label>');
      if (need.restart.length) parts.push('<label class="ts-cf-row"><input type="checkbox" id="cfRestart"><span><b>' + esc(need.restart.join(', ')) + '</b>I restarted the test copy myself and I say yes. This page never restarts anything.<small>Not ticked: these cases end as "not possible, needs your yes".</small></span></label>');
      if (need.flags.length) parts.push('<label class="ts-cf-row"><input type="checkbox" id="cfFlags"><span><b>' + esc(need.flags.join(', ')) + '</b>The test copy runs with meepzo-be\'s test flags on (I restarted it that way).</span></label>');
      $('cfBody').innerHTML = parts.join('');
      var onlyBig = single && (need.k.length || need.tb65) && !need.restart.length && !need.flags.length;
      $('cfYes').textContent = onlyBig ? 'Yes, run it' : 'Run';
      $('confirmBox').hidden = false;
      $('cfNo').focus();
      var done = function (v) {
        $('confirmBox').hidden = true;
        $('cfYes').onclick = $('cfNo').onclick = null;
        resolve(v);
      };
      $('cfNo').onclick = function () { done(null); };
      $('cfYes').onclick = function () {
        var chk = function (id) { var el = $(id); return !!(el && el.checked); };
        var confirm = onlyBig ? true : chk('cfK') || chk('cfTB65');
        // The server has one "confirm" for the whole run: when only one of the two boxes is ticked,
        // the cases of the other box are left out of this run (so they cannot run without your yes).
        var skip = [];
        if (!onlyBig && confirm) {
          if (need.k.length && !chk('cfK')) skip = skip.concat(need.k);
          if (need.tb65 && !chk('cfTB65')) skip.push(TB65_ID);
        }
        var yes = [];
        if (chk('cfRestart')) yes.push('restart_test_copy');
        if (chk('cfFlags')) yes.push('meepzo_flags');
        done({ confirm: confirm, yes: yes, skip: skip });
      };
    });
  }
  async function startRun(body, ids, label) {
    if (S.running) return TI.say('A run is going. Wait for it or press Stop.', true);
    var ok = await askYes(ids);
    if (!ok) return TI.say('Not run: you said no.');
    if (ok.skip && ok.skip.length) {
      // run the other cases by id, without the ones you did not say yes to
      body = { ids: ids.filter(function (id) { return ok.skip.indexOf(id) < 0 && S.byId[id] && S.byId[id].def; }) };
      if (!body.ids.length) return TI.say('Nothing left to run.');
      label += ' (without ' + ok.skip.join(', ') + ')';
    }
    body.confirm = ok.confirm;
    body.yes = ok.yes;
    try {
      var st = await api('POST', '/test/cases/run', body);
      TI.say('Started: ' + label + '.');
      S.timeline = [];
      S.lastSeq = 0;
      onState(st);
      watchRun();
    } catch (e) {
      TI.say(e.message, true);
    }
  }
  function idsOfGroup(g) { return S.cases.filter(function (c) { return c.group === g; }).map(function (c) { return c.id; }); }
  $('bRunAll').onclick = function () {
    var ids = S.cases.filter(function (c) { return c.def; }).map(function (c) { return c.id; });
    startRun({ all: true }, ids, 'all ' + ids.length + ' cases with a case file');
  };
  $('bRunShown').onclick = function () {
    var ids = S.cases.filter(function (c) { return c.list === S.tab && c.def && shown(c); }).map(function (c) { return c.id; });
    if (!ids.length) return TI.say('No shown case has a case file.', true);
    startRun({ ids: ids }, ids, ids.length + ' shown cases');
  };
  $('bReload').onclick = function () { loadCases(); loadLanes(); };
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-run]');
    if (b) {
      e.preventDefault();
      startRun({ ids: [b.dataset.run] }, [b.dataset.run], b.dataset.run);
      return;
    }
    var g = e.target.closest('[data-run-group]');
    if (g) {
      e.preventDefault();
      e.stopPropagation();
      startRun({ group: g.dataset.runGroup }, idsOfGroup(g.dataset.runGroup), 'group ' + g.dataset.runGroup);
    }
  });
  $('bStop').onclick = async function () {
    if (!TI.armed(this)) return;
    try {
      onState(await api('POST', '/test/cases/stop'));
      TI.say('Stopping: running cases end as "not run".');
    } catch (e) { TI.say(e.message, true); }
  };
  $('bHideLive').onclick = function () { S.liveHidden = true; $('tsLive').hidden = true; };

  /* live progress: server-sent events, else polling with since */
  function watchRun() {
    S.running = true;
    if (S.es || S.pollT) return;
    if (window.EventSource && !S.sseBroken) {
      var es = new EventSource('/test/cases/stream');
      S.es = es;
      var got = false;
      es.addEventListener('state', function (e) { got = true; onState(JSON.parse(e.data)); });
      es.addEventListener('call', function (e) { addCalls([JSON.parse(e.data)]); });
      es.addEventListener('case', function (e) { onCase(JSON.parse(e.data)); });
      es.addEventListener('end', function (e) { onState(JSON.parse(e.data)); stopWatch(); onEnd(); });
      es.onerror = function () {
        // The stream broke (or the route is missing): poll instead.
        stopWatch();
        if (!got) S.sseBroken = true;
        if (S.running) startPoll();
      };
    } else startPoll();
  }
  function startPoll() {
    if (S.pollT) return;
    var tick = async function () {
      try {
        var st = await api('GET', '/test/cases/state?since=' + S.lastSeq);
        onState(st);
        if (!st.running) { stopWatch(); onEnd(); return; }
      } catch (e) { /* try again */ }
      S.pollT = setTimeout(tick, 1500);
    };
    S.pollT = setTimeout(tick, 10);
  }
  function stopWatch() {
    if (S.es) { S.es.close(); S.es = null; }
    if (S.pollT) { clearTimeout(S.pollT); S.pollT = null; }
  }
  function onEnd() {
    S.running = false;
    loadCases();
    var c = S.live && S.live.counts;
    if (c) TI.say('Run ended: ' + (c.passed || 0) + ' passed, ' + (c.failed || 0) + ' failed, ' + ((c.notPossible || 0) + (c.notRun || 0)) + ' other.', !!c.failed);
  }
  function onState(st) {
    if (!st) return;
    if (st.batchId && st.batchId !== S.batchId) {
      S.batchId = st.batchId;
      S.timeline = [];
    }
    if (Array.isArray(st.timeline)) addCalls(st.timeline, true);
    var wasRunning = S.running;
    S.live = st;
    S.running = !!st.running;
    renderLive();
    if (wasRunning !== S.running) renderAll();
    else markLiveRows();
  }
  function onCase(r) {
    var c = S.byId[r.id];
    if (c) c.latest = Object.assign({}, c.latest || {}, { result: r.result, reason: r.reason, file: r.file, lane: r.lane, endedAt: Date.now(), mode: 'auto' });
    if (S.live) {
      S.live.results = (S.live.results || []).filter(function (x) { return x.id !== r.id; }).concat([r]);
      renderLive();
    }
    renderAll();
  }
  function addCalls(items, batch) {
    var seen = {};
    S.timeline.forEach(function (t) { seen[t.seq] = 1; });
    items.forEach(function (t) {
      if (seen[t.seq]) return;
      S.timeline.push(t);
      if (t.seq > S.lastSeq) S.lastSeq = t.seq;
    });
    if (S.timeline.length > 400) S.timeline = S.timeline.slice(-400);
    if (!batch) renderTimeline();
  }
  function markLiveRows() {
    var cur = (S.live && S.live.running && S.live.current) || [];
    document.querySelectorAll('.ts-row[data-id]').forEach(function (r) { r.classList.toggle('is-live', cur.indexOf(r.dataset.id) >= 0); });
  }
  function bar(p) { return '<div class="ts-bar"><i style="width:' + Math.round(Math.max(0, Math.min(1, p || 0)) * 100) + '%"></i></div>'; }
  function renderLive() {
    var st = S.live;
    if (!st || (!st.running && !st.batchId)) { $('tsLive').hidden = true; return; }
    if (st.running) S.liveHidden = false;
    $('tsLive').hidden = !!S.liveHidden;
    var c = st.counts || {};
    $('liveTitle').textContent = st.running ? (st.stopping ? 'Stopping…' : 'Running ' + c.total + ' case' + (c.total === 1 ? '' : 's')) : 'Last run ended ' + fmtTime(st.endedAt);
    $('liveDot').className = 'dot ' + (st.running ? 'mint' : c.failed ? 'blush' : 'lav');
    $('liveNote').textContent = st.startedAt ? 'started ' + fmtTime(st.startedAt) + (st.endedAt ? ' · took ' + dur(st.startedAt, st.endedAt) : '') : '';
    $('bStop').hidden = !st.running;
    $('bHideLive').hidden = !!st.running;
    $('liveBar').style.width = (c.total ? Math.round((c.done / c.total) * 100) : 0) + '%';
    $('liveCounts').innerHTML = '<span><b>' + (c.done || 0) + '</b> done</span><span><b>' + (c.left || 0) + '</b> left</span><span class="r-pass"><b>' + (c.passed || 0) + '</b> passed</span><span class="r-fail"><b>' + (c.failed || 0) + '</b> failed</span><span><b>' + ((c.notPossible || 0) + (c.notRun || 0)) + '</b> not possible / not run</span>';
    $('liveLaneNote').hidden = !st.note;
    $('liveLaneNote').textContent = st.note || '';
    var lanes = st.lanes || [];
    $('liveLanes').innerHTML = lanes.length ? lanes.map(function (l) {
      var cs = l.caseId && S.byId[l.caseId];
      return '<div class="ts-lane' + (l.caseId ? ' on-case' : '') + '"><div class="ln-h"><b>Lane ' + esc(l.lane) + '</b><span class="mono">@' + esc(l.account) + '</span>' + (l.reserved ? '<span class="tag w">kept for own-account cases</span>' : '') + '</div>' +
        (l.caseId ? '<a class="ln-case" href="' + esc(hashTo('report', l.caseId)) + '"><b>' + esc(l.caseId) + '</b> ' + esc(l.title || (cs && cs.title) || '') + '</a>' + bar(l.progress) + '<small class="ln-step">' + esc(l.step || 'starting…') + '</small>' : '<small class="ln-step">' + (st.running ? 'free (waiting for the next case)' : 'done') + '</small>') + '</div>';
    }).join('') : '<p class="hint">No lane is busy.</p>';
    var res = st.results || [];
    $('liveResH').hidden = !res.length;
    $('liveRes').innerHTML = res.slice().reverse().map(function (r) {
      return '<a class="ts-idchip ' + resCls(r.result) + '" href="' + esc(hashTo('report', r.id, r.file)) + '" title="' + esc(resText(r.result) + ': ' + (r.reason || '')) + '">' + RES_SIGN[r.result] + ' ' + esc(r.id) + '</a>';
    }).join('');
    renderTimeline();
  }
  function tlRow(t) {
    var to = t.dir === 'webhook';
    return '<div class="tl-row"><span class="tl-t">' + fmtTime(t.at) + '</span><span class="tl-l">L' + esc(t.lane) + '</span>' +
      '<span class="chip ' + (to ? 'to' : 'from') + '">' + esc(t.code || '?') + '</span>' +
      '<span class="st ' + stCls(t.status) + '">' + (t.status == null ? 'not sent' : esc(t.status)) + '</span>' +
      '<span class="tl-s" title="' + esc((t.method ? t.method + ' ' + t.path + ' · ' : '') + (t.summary || '')) + '">' + (t.caseId ? '<a href="' + esc(hashTo('report', t.caseId)) + '">' + esc(t.caseId) + '</a> ' : '') + esc(t.summary || t.path || '') + '</span></div>';
  }
  function renderTimeline() {
    var box = $('liveTl');
    var list = S.timeline.slice(-200);
    box.innerHTML = list.length ? list.map(tlRow).join('') : '<p class="hint ts-pad">No calls yet.</p>';
    if (S.follow) box.scrollTop = box.scrollHeight;
  }
  $('bLiveFollow').onclick = function () {
    S.follow = !S.follow;
    this.textContent = S.follow ? 'Following newest' : 'Follow newest';
    this.setAttribute('aria-pressed', S.follow);
    if (S.follow) renderTimeline();
  };
  $('liveTl').addEventListener('scroll', function () {
    var atEnd = this.scrollHeight - this.scrollTop - this.clientHeight < 30;
    if (!atEnd && S.follow) { S.follow = false; $('bLiveFollow').textContent = 'Follow newest'; $('bLiveFollow').setAttribute('aria-pressed', 'false'); }
  });

  /* ---------------- drawer (report / by hand), deep links ---------------- */
  function parseHash() {
    var h = location.hash.replace(/^#/, '');
    if (!h) return null;
    var o = {};
    h.split('&').forEach(function (kv) { var i = kv.indexOf('='); if (i > 0) o[kv.slice(0, i)] = decodeURIComponent(kv.slice(i + 1)); });
    if (o.report) return { id: o.report, mode: 'report', run: o.run || null };
    if (o.manual) return { id: o.manual, mode: 'manual' };
    return null;
  }
  function onHash() {
    var h = parseHash();
    if (!h) { closeDrawer(true); return; }
    openDrawer(h);
  }
  window.addEventListener('hashchange', onHash);
  function closeDrawer(fromHash) {
    $('drawer').hidden = true;
    document.body.classList.remove('ts-noscroll');
    S.dr = null;
    stopManPoll();
    if (!fromHash && location.hash) history.replaceState(null, '', location.pathname + location.search);
  }
  $('drawer').addEventListener('click', function (e) {
    if (e.target.closest('[data-close]')) closeDrawer(false);
  });
  $('drSeg').onclick = function (e) {
    var b = e.target.closest('[data-mode]');
    if (!b || !S.dr) return;
    location.hash = (b.dataset.mode === 'manual' ? 'manual=' : 'report=') + encodeURIComponent(S.dr.id);
  };
  document.addEventListener('keydown', function (e) {
    if (e.key !== 'Escape') return;
    if (!$('confirmBox').hidden) { $('cfNo').click(); return; }
    if (!$('drawer').hidden) closeDrawer(false);
  });
  function openDrawer(h) {
    S.dr = h;
    var c = S.byId[h.id];
    $('drawer').hidden = false;
    document.body.classList.add('ts-noscroll');
    $('drKind').textContent = (c ? (c.list === 'bulk' ? 'Bulk' : 'Single') + ' · group ' + c.group + ' · ' : '') + (h.mode === 'manual' ? 'Do it by hand' : 'Report');
    $('drTitle').textContent = h.id + (c ? ' · ' + c.title : '');
    $('drSeg').querySelectorAll('[data-mode]').forEach(function (b) { b.classList.toggle('on', b.dataset.mode === h.mode); });
    if (h.mode === 'manual') showManual(h.id);
    else { stopManPoll(); showReport(h.id, h.run); }
  }

  /* ---------------- report view ---------------- */
  function kv(label, value) { return value == null || value === '' ? '' : '<div><span>' + esc(label) + '</span><b>' + value + '</b></div>'; }
  function sec(title, inner, open, extra) { return '<details class="ts-sec"' + (open === false ? '' : ' open') + '><summary>' + esc(title) + (extra ? ' <span class="hint">' + extra + '</span>' : '') + '</summary><div class="ts-sec-b">' + inner + '</div></details>'; }

  async function showReport(id, run) {
    var body = $('drBody');
    body.innerHTML = '<p class="empty"><span class="spin"></span> Loading the report…</p>';
    var res = await Promise.all([
      api('GET', '/test/cases/report?id=' + encodeURIComponent(id) + (run ? '&run=' + encodeURIComponent(run) : '')).catch(function (e) { return { error: e.message }; }),
      tryGet('/test/cases/history?id=' + encodeURIComponent(id) + '&n=40'),
    ]);
    if (!S.dr || S.dr.id !== id || S.dr.mode !== 'report') return;
    var hist = (res[1] && res[1].history) || [];
    var c = S.byId[id];
    if (!res[0].report) {
      body.innerHTML = '<div class="ts-card"><p class="empty"><b>No report yet</b>' + esc(res[0].error || 'This case has not run.') + '</p>' +
        '<div class="row ts-center"><button class="btn mint" type="button" data-run="' + esc(id) + '"' + (c && c.def && !S.running ? '' : ' disabled') + '>Run it now</button><a class="btn" href="' + esc(hashTo('manual', id)) + '">Do it by hand</a></div></div>' +
        caseInfoHtml(c) + historyHtml(id, hist, null);
      return;
    }
    body.innerHTML = reportHtml(res[0].report, c) + historyHtml(id, hist, res[0].report.file);
  }

  function caseInfoHtml(c) {
    if (!c) return '';
    var f = c.fields || {};
    var rows = ['what', 'how', 'expect', 'why', 'note', 'see'].filter(function (k) { return f[k]; }).map(function (k) { return '<div><span>' + k + '</span><p>' + esc(plain(f[k])) + '</p></div>'; }).join('');
    var d = c.def;
    var defLine = d ? '<p class="hint">Case file: <code>' + esc(d.file || '?') + '</code> · lane ' + esc(d.lane) + (d.needs.length ? ' · needs ' + esc(d.needs.join(', ')) : '') + (d.blocked ? ' · blocked: ' + esc(d.blocked) : '') + '</p>' : '<p class="hint">No case file yet. Do it by hand with the steps from the .md list.</p>';
    return sec('About this case (from the .md list)', '<div class="ts-fields">' + rows + '</div>' + defLine + (c.statusText ? '<p class="hint">Status line: ' + esc(c.statusText) + '</p>' : ''), false);
  }

  function reportHtml(r, c) {
    var card = r.card || {};
    var checks = r.checks || [];
    var passN = checks.filter(function (x) { return x.pass; }).length;
    var h = '';
    // result + run card
    h += '<div class="ts-result ' + resCls(r.result) + '"><div class="rs-big">' + (RES_SIGN[r.result] || '') + ' ' + esc(resText(r.result)) + '</div><p>' + esc(r.reason || '') + '</p>' + (r.note ? '<p class="hint">Note: ' + esc(r.note) + '</p>' : '') + '</div>';
    h += '<div class="ts-runcard">' +
      kv('Case', esc(card.caseId || '')) + kv('Mode', esc(card.mode === 'manual' ? 'by hand' : 'automatic')) + kv('Runner', esc(card.runner || '')) +
      kv('Lane', card.lane != null ? esc(card.lane) : '') + kv('Account', card.account ? '@' + esc(card.account) : '') +
      kv('Started', esc(fmtTime(card.startedAt))) + kv('Ended', esc(fmtTime(card.endedAt))) + kv('Took', esc(dur(card.startedAt, card.endedAt))) +
      kv('Lanes at once', card.parallelLanes != null ? esc(card.parallelLanes) : '') + kv('Lane rule', esc(card.laneRule || '')) +
      kv('Batch', esc(card.batchId || '')) + kv('Run id', esc(card.runId || '')) + kv('File', esc(r.file || '')) +
      '</div>';
    if (card.command) h += '<p class="hint">Command: <code>' + esc(card.command) + '</code></p>';
    if (card.steps && card.steps.length) h += sec('Steps', '<ol class="ts-steps-ol">' + card.steps.map(function (s) { return '<li>' + esc(s) + '</li>'; }).join('') + '</ol>', false);
    // expect vs got
    h += sec('Expect vs got', checks.length ? '<div class="ts-checks">' + checks.map(function (x) {
      return '<div class="ck-row ' + (x.pass ? 'ok' : 'bad') + '"><span class="ck-i">' + (x.pass ? '✅' : '❌') + '</span><div><b>' + esc(x.expect) + '</b><small>got: ' + esc(short(x.got, 400)) + '</small></div></div>';
    }).join('') + '</div>' : '<p class="hint">No checks.</p>', true, checks.length ? passN + ' of ' + checks.length + ' passed' : '');
    // call timeline
    var calls = mergeCalls(r.webhooks, r.metaCalls);
    h += sec('Call timeline', callsHtml(calls), true, calls.length + ' calls');
    // chat
    h += sec('Chat (like the phone)', chatHtml(r.chat || []), true, (r.chat || []).length + ' messages');
    // database rows
    var qs = (r.db && r.db.queries) || [];
    h += sec('Database rows (magnozy_ti, read only)', qs.length ? qs.map(queryHtml).join('') : '<p class="hint">No database proof in this report.</p>', true, qs.length + ' queries');
    // check it yourself
    h += checkYourselfHtml(r.checkYourself);
    // bulk extras
    if (r.bulk) h += bulkHtml(r.bulk);
    // log
    if (r.log && r.log.length) h += sec('Log', '<div class="ts-log">' + r.log.map(function (l) { return '<div><span>' + esc(fmtTime(l.at)) + '</span>' + esc(l.text) + '</div>'; }).join('') + '</div>', false, r.log.length + ' lines');
    h += caseInfoHtml(c);
    h += '<div class="row ts-center ts-pad"><button class="btn mint" type="button" data-run="' + esc(card.caseId || '') + '"' + (c && c.def && !S.running ? '' : ' disabled') + '>Run again</button><a class="btn" href="' + esc(hashTo('manual', card.caseId || '')) + '">Do it by hand</a></div>';
    return h;
  }

  function mergeCalls(webhooks, metaCalls) {
    var out = [];
    (webhooks || []).forEach(function (w) { out.push({ id: w.id, at: w.at, dir: 'webhook', code: w.code || 'A', kind: w.kind, text: w.summary, status: w.status, user: w.user, failed: w.failedChecks || [] }); });
    (metaCalls || []).forEach(function (m) { out.push({ id: m.id, at: m.at, dir: 'meta', code: m.code, kind: (m.method || '') + ' ' + (m.path || ''), text: m.text, status: m.status, user: m.user, failed: m.failedChecks || [] }); });
    out.sort(function (a, b) { return (a.id || 0) - (b.id || 0) || (a.at || 0) - (b.at || 0); });
    return out;
  }
  function callsHtml(calls) {
    if (!calls.length) return '<p class="hint">No calls.</p>';
    return '<div class="ts-calls">' + calls.map(function (c) {
      var to = c.dir === 'webhook';
      return '<div class="cl-row' + (c.failed.length ? ' bad' : '') + '"><span class="tl-t">' + esc(fmtTime(c.at)) + '</span>' +
        '<span class="chip ' + (to ? 'to' : 'from') + '" title="' + (to ? 'fake → meepzo-be (webhook)' : 'meepzo-be → fake (Meta API)') + '">' + esc(c.code || '?') + '</span>' +
        '<span class="st ' + stCls(c.status) + '">' + (c.status == null ? 'not sent' : esc(c.status)) + '</span>' +
        '<span class="cl-s"><b>' + esc(to ? c.kind || 'webhook' : c.kind) + '</b> ' + esc(c.text || '') + (c.user ? ' <small>user ' + esc(c.user) + '</small>' : '') +
        (c.failed.length ? '<em>✗ ' + c.failed.map(esc).join(' · ') + '</em>' : '') + '</span></div>';
    }).join('') + '</div>';
  }
  /* chat lines { at, from, user, kind, text, buttons?, quickReplies?, status, id? } → phone screens, one per user */
  function chatHtml(lines, opts) {
    opts = opts || {};
    lines = lines.filter(function (m) { return m.kind !== 'read'; });
    if (!lines.length) return '<p class="hint">' + (opts.empty || 'No chat.') + '</p>';
    var byUser = {}, order = [];
    lines.forEach(function (m) { var u = m.user || '?'; if (!byUser[u]) { byUser[u] = []; order.push(u); } byUser[u].push(m); });
    return '<div class="ts-phones">' + order.map(function (u) {
      var msgs = byUser[u];
      var rows = msgs.map(function (m, k) {
        var app = m.from === 'app', prev = msgs[k - 1], gap = !!prev && (prev.from === 'app') !== app;
        return '<div class="mrow ' + (app ? 'them' : 'me') + (gap ? ' gap' : '') + '">' + bubbleHtml(m, opts.live) + '</div>';
      }).join('');
      var name = (S.users.filter(function (x) { return x.id === u; })[0] || {}).username;
      return '<div class="ts-phone"><div class="ph-head"><div class="t"><b>' + esc(name ? '@' + name : 'user ' + u) + '</b><small>' + msgs.length + ' messages' + (name ? ' · id ' + esc(u) : '') + '</small></div></div><div class="ts-thr"><div class="thr">' + rows + '</div></div></div>';
    }).join('') + '</div>';
  }
  function bubbleHtml(m, live) {
    var app = m.from === 'app';
    var label = { tap: 'tapped a button', email: 'shared email', phone: 'shared phone', reaction: 'reacted', story_reply: 'replied to your story', comment: 'comment' }[m.kind];
    var t = '<small>' + esc(fmtTime(m.at)) + (m.status && m.status !== 'sent' ? ' · ' + esc(m.status) : '') + '</small>';
    var btns = (m.buttons || []).map(function (b) {
      var title = typeof b === 'string' ? b : b.title || b.payload || '?';
      if (live && typeof b === 'object' && b.type === 'postback') return '<button type="button" class="bt" data-mtap="' + esc(m.id) + '" data-title="' + esc(title) + '">' + esc(title) + '</button>';
      if (typeof b === 'object' && b.url) return '<a class="bt link" href="' + esc(b.url) + '" target="_blank" rel="noopener">' + esc(title) + ' ↗</a>';
      return '<span class="bt">' + esc(title) + '</span>';
    }).join('');
    var qrs = (m.quickReplies || []).length ? '<div class="qrs">' + m.quickReplies.map(function (q) {
      var title = typeof q === 'string' ? q : q.title || q.content_type || '?';
      if (live && typeof q === 'object' && (q.content_type === 'user_email' || q.content_type === 'user_phone_number')) return '<button type="button" class="qr" data-mqr="' + (q.content_type === 'user_email' ? 'email' : 'phone') + '">' + (q.content_type === 'user_email' ? 'Share email' : 'Share phone') + '</button>';
      return '<span class="qr">' + esc(title === 'user_email' ? 'Share email' : title === 'user_phone_number' ? 'Share phone' : title) + '</span>';
    }).join('') + '</div>' : '';
    if (app && (btns || qrs)) return '<div class="tp"><div class="tt">' + esc(m.text || '') + '</div>' + btns + qrs + t + '</div>';
    return '<div class="bub ' + (app ? 'from-app' : 'from-user') + (m.status === 'deleted' ? ' deleted' : '') + '">' + (label ? '<span class="lbl">' + label + '</span>' : '') + esc(m.text || '') + t + '</div>';
  }
  function tableHtml(rows) {
    if (!rows || !rows.length) return '<p class="hint">No rows.</p>';
    var cols = [];
    rows.forEach(function (r) { Object.keys(r).forEach(function (k) { if (cols.indexOf(k) < 0) cols.push(k); }); });
    var cell = function (v) { return v == null ? '<span class="nul">—</span>' : esc(typeof v === 'object' ? JSON.stringify(v) : String(v)); };
    return '<div class="ts-tw"><table class="ts-t"><thead><tr>' + cols.map(function (k) { return '<th>' + esc(k) + '</th>'; }).join('') + '</tr></thead><tbody>' +
      rows.slice(0, 300).map(function (r) { return '<tr>' + cols.map(function (k) { return '<td data-k="' + esc(k) + '">' + cell(r[k]) + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody></table></div>' + (rows.length > 300 ? '<p class="hint">Showing 300 of ' + rows.length + ' rows.</p>' : '');
  }
  function queryHtml(q) {
    return '<div class="ts-q"><p class="ts-q-h"><b>' + esc(q.label) + '</b>' + (q.error ? '<span class="tag w">error</span>' : '<span class="hint">' + (q.rows || []).length + ' rows</span>') + '</p>' +
      (q.error ? '<p class="ts-err">' + esc(q.error) + '</p>' : tableHtml(q.rows)) +
      '<details class="ts-sql"><summary>SQL</summary><pre>' + esc(q.sql || '') + '</pre></details></div>';
  }
  function checkYourselfHtml(cy) {
    if (!cy || !cy.sql) return '';
    var ids = cy.ids || {};
    var idRows = Object.keys(ids).map(function (k) { var v = ids[k]; return '<div><span>' + esc(k) + '</span><code>' + esc(Array.isArray(v) ? v.join(', ') : typeof v === 'object' ? JSON.stringify(v) : v) + '</code></div>'; }).join('');
    return sec('Check it yourself (DBeaver on magnozy_ti)', '<p class="hint">Paste this in DBeaver on the <b>magnozy_ti</b> database. It only reads.</p>' +
      '<div class="ts-copy"><button class="btn sm lav" type="button" data-copy>Copy SQL</button><pre class="ts-cysql">' + esc(cy.sql) + '</pre></div>' +
      (idRows ? '<div class="ts-ids">' + idRows + '</div>' : ''), true);
  }
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-copy]');
    if (!b) return;
    var pre = b.parentElement.querySelector('pre');
    copyText(pre ? pre.textContent : '').then(function () { TI.say('SQL copied.'); }, function () { TI.say('Could not copy. Select the text by hand.', true); });
  });

  function userProofHtml(u) {
    var head = '#' + esc(u.n) + ' @' + esc(u.username) + ' · ' + esc(u.status || '') + (u.step ? ' · step ' + esc(u.step) : '') + (u.group ? ' · group ' + esc(u.group) : '') + (u.ms != null ? ' · ' + Math.round(u.ms / 1000) + ' s' : '');
    var db = u.db || {};
    var dbRows = ['events', 'runs', 'contacts'].filter(function (k) { return db[k]; }).map(function (k) { return '<p class="lab">' + k + '</p>' + (db[k].error ? '<p class="ts-err">' + esc(db[k].error) + '</p>' : tableHtml(Array.isArray(db[k]) ? db[k] : db[k].rows || [])); }).join('');
    return '<details class="ts-user"><summary>' + head + (u.reason ? ' <em>' + esc(short(u.reason, 120)) + '</em>' : '') + '</summary><div class="ts-sec-b">' +
      callsHtml(mergeCalls(u.webhooks, u.metaCalls)) + chatHtml(u.chat || []) + dbRows + '</div></details>';
  }
  function bulkHtml(b) {
    var t = b.totals || {};
    var tiles = [['Users', t.users], ['Started', t.started], ['Done', t.done], ['Failed', t.failed], ['Stopped', t.stopped], ['Waiting', t.waiting], ['Not started', t.notStarted], ['Webhooks', t.webhooks], ['API calls', t.apiCalls], ['Time', t.totalMs != null ? dur(0, t.totalMs) : null], ['State', t.state]]
      .filter(function (x) { return x[1] != null; }).map(function (x) { return '<div class="ts-stat sm"><b>' + esc(x[1]) + '</b><span>' + x[0] + '</span></div>'; }).join('');
    var groups = (t.groups || []).length ? tableHtml(t.groups) : '';
    var gl = (b.groupL || []).map(function (x) {
      return '<div class="ck-row ' + (x.pass ? 'ok' : 'bad') + '"><span class="ck-i">' + (x.pass ? '✅' : '❌') + '</span><div><b>' + esc(x.id) + ' · ' + esc(x.title || '') + '</b><small>expect: ' + esc(x.expect || '') + '</small><small>got: ' + esc(short(x.got, 300)) + '</small>' +
        (x.sql ? '<details class="ts-sql"><summary>SQL</summary><pre>' + esc(x.sql) + '</pre></details>' : '') + '</div></div>';
    }).join('');
    var settings = b.settings ? '<details class="ts-sql"><summary>Bulk settings</summary><pre>' + esc(JSON.stringify(b.settings, null, 2)) + '</pre></details>' : '';
    return sec('Bulk run', '<div class="ts-stats">' + tiles + '</div>' + groups + settings + (b.reportFile ? '<p class="hint">Bulk report: <a href="/bulk">' + esc(b.reportFile) + '</a></p>' : ''), true) +
      sec('Group L checks (TB-66–TB-70)', gl ? '<div class="ts-checks">' + gl + '</div>' : '<p class="hint">No group L checks.</p>', true) +
      sec('Sample users', (b.samples || []).length ? b.samples.map(userProofHtml).join('') : '<p class="hint">None.</p>', false, (b.samples || []).length + ' users') +
      sec('Failed users', (b.failedUsers || []).length ? b.failedUsers.map(userProofHtml).join('') : '<p class="hint">No failed user.</p>', !!(b.failedUsers || []).length, (b.failedUsersTotal || 0) + ' in all' + ((b.failedUsersTotal || 0) > (b.failedUsers || []).length ? ' (first ' + (b.failedUsers || []).length + ' shown)' : ''));
  }
  function historyHtml(id, hist, currentFile) {
    if (!hist.length) return sec('Run history', '<p class="hint">No runs yet.</p>', true);
    return sec('Run history', '<div class="ts-dots">' + hist.slice().reverse().map(function (x) {
      return '<a class="hdot ' + resCls(x.result) + (x.file === currentFile ? ' on' : '') + '" href="' + esc(hashTo('report', id, x.file || x.runId)) + '" title="' + esc(fmtTime(x.endedAt || x.startedAt) + ' · ' + resText(x.result) + ' · ' + (x.reason || '')) + '"></a>';
    }).join('') + '</div><div class="ts-hist">' + hist.map(function (x) {
      return '<a class="hs-row' + (x.file === currentFile ? ' on' : '') + '" href="' + esc(hashTo('report', id, x.file || x.runId)) + '"><i class="hdot ' + resCls(x.result) + '"></i><span>' + esc(fmtTime(x.endedAt || x.startedAt)) + '</span><b class="' + resCls(x.result) + '">' + esc(resText(x.result)) + '</b><small>' + esc(x.mode === 'manual' ? 'by hand' : x.runner || 'auto') + (x.checks ? ' · ' + (x.checks - (x.failedChecks || 0)) + '/' + x.checks + ' checks' : '') + ' · ' + esc(short(x.reason || '', 90)) + '</small></a>';
    }).join('') + '</div>', true, hist.length + ' runs (newest first)');
  }

  /* ---------------- do it by hand ---------------- */
  var KIND_TEXT = { act: 'Do it', owner: 'Owner action', switch: 'Turn on the switch', user: 'Make a new user', post: 'Make posts', story: 'Make a story', fake: 'Run on the fake', open: 'Open', meepzo: 'In the meepzo app', bulk: 'Start bulk' };
  function actionLabel(a) {
    if (!a) return '';
    var b = a.body || {};
    if (a.label) return a.label;
    if (a.kind === 'act') return 'Send: ' + (b.type || '?') + (b.text ? ' "' + short(b.text, 24) + '"' : '');
    if (a.kind === 'owner') return 'Owner: ' + (a.type || b.type || '?');
    if (a.kind === 'switch') {
      var err = (S.cats.errors && S.cats.errors.errors || []).filter(function (x) { return x.key === b.error; })[0];
      return 'Switch on: ' + (err ? err.label : b.error || '?') + (b.times ? ' ×' + b.times : '') + (b.percent ? ' ' + b.percent + '%' : '');
    }
    if (a.kind === 'fake') return (a.method || 'POST') + ' ' + (a.path || '?');
    if (a.kind === 'open') return 'Open ' + (a.url || '');
    return KIND_TEXT[a.kind] || a.kind;
  }
  function actionHelp(a) {
    if (!a || a.kind !== 'act' || !S.cats.events) return '';
    var t = (S.cats.events.types || []).filter(function (x) { return x.type === (a.body || {}).type; })[0];
    return t ? t.about : '';
  }
  /* The bulk options of a bulk case, if the case file gives them. */
  function bulkOptsOf(c, guide) {
    var m = (c && c.def && c.def.manual) || {};
    if (guide && guide.bulk) return guide.bulk;
    if (m.bulk) return m.bulk;
    var steps = (guide && guide.steps) || m.steps || [];
    for (var i = 0; i < steps.length; i++) {
      var a = steps[i].action;
      if (!a) continue;
      if (a.kind === 'bulk' && a.body) return a.body;
      if (a.kind === 'open' && /^\/bulk/.test(a.url || '') && (a.body || a.options)) return a.body || a.options;
    }
    return null;
  }
  function flatOpts(o, pre, out) {
    out = out || [];
    Object.keys(o || {}).forEach(function (k) {
      var v = o[k], key = pre ? pre + '.' + k : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) flatOpts(v, key, out);
      else out.push([key, v]);
    });
    return out;
  }
  function optLabel(key) {
    var cat = S.cats.bulk && S.cats.bulk.options;
    var k = key.replace(/^more\./, '');
    var o = cat && cat.filter(function (x) { return x.key === k; })[0];
    return o ? o.label + ' (' + k + ')' : key;
  }

  async function showManual(id) {
    var body = $('drBody');
    if (!S.man || S.man.id !== id) {
      body.innerHTML = '<p class="empty"><span class="spin"></span> Loading the steps…</p>';
      var g;
      try { g = await api('GET', '/test/cases/manual-guide?id=' + encodeURIComponent(id)); } catch (e) { body.innerHTML = '<p class="empty"><b>No steps</b>' + esc(e.message) + '</p>'; return; }
      await loadFake();
      S.man = { id: id, guide: g, startedAt: Date.now(), startCall: null, userId: null, userIds: {}, done: {}, out: {}, onlyUser: true, result: 'pass', note: '' };
      try { var st = await api('GET', '/test/state'); S.man.startCall = st.last_call_id || 0; } catch (e) { S.man.startCall = 0; }
    }
    if (!S.dr || S.dr.id !== id || S.dr.mode !== 'manual') return;
    renderManual();
    startManPoll();
  }
  function renderManual() {
    var m = S.man, g = m.guide, c = S.byId[m.id];
    var steps = g.steps || [];
    var h = '';
    h += '<div class="ts-man-top"><p class="hint">Do each step yourself with the buttons. Everything goes to the fake account <b>@' + esc(g.account || (S.account && S.account.username) || '?') + '</b> and the TEST copy of meepzo-be only. ' +
      (g.fromDefinition ? 'Steps from the case file.' : 'Steps from the .md list (no case file yet).') + '</p>' +
      '<div class="row"><span class="tag n">started ' + esc(fmtTime(m.startedAt)) + '</span><button class="btn sm ghost" type="button" id="manRestart" title="Start again: new start time, steps not done">Start again</button></div></div>';
    if (g.expect) h += '<div class="ts-expect"><b>What to expect in the end</b><p>' + esc(plain(g.expect)) + '</p></div>';
    // user picker
    h += '<div class="ts-man-user"><label class="field"><span>Test user for the steps</span><select id="manUser"></select></label><button class="btn sm mint" type="button" id="manNewUser">New user</button><button class="btn sm" type="button" id="manNewUserF" title="A new user who follows the account">New user (follows)</button></div>';
    // bulk options
    var bo = c && c.list === 'bulk' ? bulkOptsOf(c, g) : null;
    if (c && c.list === 'bulk') h += bulkManualHtml(bo);
    // steps
    h += '<ol class="ts-msteps">' + steps.map(function (s, i) {
      var a = s.action, out = m.out[i];
      var btn = '';
      if (a) {
        if (a.kind === 'open') btn = '<a class="btn sm lav" href="' + esc(safeUrl(a.url)) + '" target="_blank" rel="noopener">' + esc(actionLabel(a)) + ' ↗</a>';
        else if (a.kind === 'magnozy') btn = '<span class="tag w">In the meepzo app (test copy)</span>';
        else btn = '<button class="btn sm lav" type="button" data-mact="' + i + '">' + esc(actionLabel(a)) + '</button>';
      }
      var help = actionHelp(a);
      return '<li class="ts-mstep' + (m.done[i] ? ' done' : '') + '"><div class="ms-h"><b>Step ' + (i + 1) + '</b><label class="check"><input type="checkbox" data-mdone="' + i + '"' + (m.done[i] ? ' checked' : '') + '> done</label></div>' +
        '<p>' + esc(plain(s.text)) + '</p>' + (help ? '<p class="hint">' + esc(help) + '</p>' : '') +
        (btn ? '<div class="row">' + btn + '</div>' : '') +
        (out ? '<div class="ms-out ' + (out.ok ? 'ok' : 'bad') + '">' + esc(out.text) + '</div>' : '') +
        (s.expect ? '<div class="ms-exp"><span>What to expect</span>' + esc(plain(s.expect)) + '</div>' : '') + '</li>';
    }).join('') + '</ol>';
    // fake state + live
    h += '<div class="ts-fstate" id="manFake"></div>';
    h += '<div class="ts-man-live"><div class="ts-sub"><b>Live calls since you started</b><label class="check"><input type="checkbox" id="manOnly"' + (m.onlyUser ? ' checked' : '') + '> only the chosen user</label></div><div class="ts-calls ts-mtl" id="manTl"></div>' +
      '<div class="ts-sub"><b>Chat of the chosen user</b><span class="hint">Buttons work, like on the Play page.</span></div><div id="manChat"></div></div>';
    // end
    h += '<div class="ts-man-end"><b>Your result</b><div class="seg-b" id="manRes">' + ['pass', 'fail', 'not_possible', 'not_run'].map(function (r) { return '<button type="button" data-mres="' + r + '"' + (m.result === r ? ' class="on"' : '') + '>' + RES_SIGN[r] + ' ' + RES_TEXT[r] + '</button>'; }).join('') + '</div>' +
      '<textarea id="manNote" rows="3" placeholder="Note: what you saw (optional)">' + esc(m.note) + '</textarea>' +
      '<div class="row"><span class="hint">Saved as a manual report with the calls, chat and database rows of this time.</span><span class="grow"></span><button class="btn mint" type="button" id="manSave">Save result</button></div></div>';
    $('drBody').innerHTML = h;
    renderManUsers();
    renderManLive(true);
    loadManFake();
  }
  function safeUrl(u) {
    u = String(u || '');
    return /^(\/[^/]|https?:\/\/)/.test(u) || u === '/' ? u : '#';
  }
  function bulkManualHtml(bo) {
    if (!bo) return '<div class="ts-bulkman"><b>Bulk form</b><p class="hint">The case file gives no bulk settings. Use the steps below and the Bulk page.</p><a class="btn sm" href="/bulk" target="_blank" rel="noopener">Open Bulk page ↗</a></div>';
    var rows = flatOpts(bo).map(function (kv2) { return '<div><span>' + esc(optLabel(kv2[0])) + '</span><code>' + esc(Array.isArray(kv2[1]) ? kv2[1].join(', ') : String(kv2[1])) + '</code></div>'; }).join('');
    var link = '/bulk#preset=' + encodeURIComponent(JSON.stringify(bo)) + '&case=' + encodeURIComponent(S.man.id);
    return '<div class="ts-bulkman"><b>Bulk form values for this case</b>' + (S.cats.bulk ? '' : '<p class="hint">The more-options list (/test/bulk/options-catalog) is not ready yet: names are shown as keys.</p>') +
      '<div class="ts-ids">' + rows + '</div>' +
      '<div class="row"><a class="btn sm" href="' + esc(link) + '" target="_blank" rel="noopener">Open Bulk page with these ↗</a><button class="btn sm lav" type="button" id="manBulkStart">Start bulk now</button><span class="hint">Runs on @' + esc((S.account && S.account.username) || '?') + '. Watch it on the Bulk page.</span></div>' +
      '<div class="ms-out" id="manBulkOut" hidden></div></div>';
  }
  function renderManUsers() {
    var sel = $('manUser');
    if (!sel || !S.man) return;
    var m = S.man;
    if (!TI.changed('manUsers', [S.users.map(function (u) { return u.id; }), m.userId]) && sel.options.length) return;
    var list = S.users.slice(0, 200);
    sel.innerHTML = '<option value="">— pick a user (or make a new one) —</option>' + list.map(function (u) {
      return '<option value="' + esc(u.id) + '"' + (u.id === m.userId ? ' selected' : '') + '>@' + esc(u.username) + (u.follows ? ' · follows' : '') + (m.userIds[u.id] ? ' · used in this test' : '') + '</option>';
    }).join('');
  }
  function pickUser(id) {
    S.man.userId = id || null;
    if (id) S.man.userIds[id] = true;
    TI.resetSigs();
    renderManUsers();
    renderManLive(true);
  }
  function startManPoll() {
    stopManPoll();
    S.manT = setInterval(function () { renderManLive(false); }, 1500);
  }
  function stopManPoll() {
    if (S.manT) { clearInterval(S.manT); S.manT = null; }
  }
  async function renderManLive(force) {
    var m = S.man;
    if (!m || !S.dr || S.dr.mode !== 'manual' || !$('manTl')) return;
    try {
      var r = await api('GET', '/test/calls?since=' + (m.startCall || 0) + '&limit=500');
      var calls = r.calls || [];
      var list = m.onlyUser && m.userId ? calls.filter(function (c) { return c.user_id === m.userId; }) : calls;
      if (force || TI.changed('manTl', [m.onlyUser, m.userId, list.map(function (c) { return c.id + '/' + c.status; })])) {
        var box = $('manTl');
        if (!box) return;
        var atEnd = box.scrollHeight - box.scrollTop - box.clientHeight < 30;
        box.innerHTML = list.length ? list.map(function (c) {
          var bad = (c.checks || []).filter(function (x) { return !x.ok; });
          var to = c.direction === 'to_app';
          return '<div class="cl-row' + (bad.length ? ' bad' : '') + '"><span class="tl-t">' + esc(fmtTime(c.created_at)) + '</span><span class="chip ' + (to ? 'to' : 'from') + '">' + esc(c.code || '?') + '</span><span class="st ' + stCls(c.status) + '">' + (c.status == null ? 'not sent' : esc(c.status)) + '</span><span class="cl-s">' + esc(c.summary || (c.method + ' ' + c.path)) + (bad.length ? '<em>✗ ' + bad.map(function (x) { return esc(x.text); }).join(' · ') + '</em>' : '') + '</span></div>';
        }).join('') : '<p class="hint ts-pad">No calls yet' + (m.onlyUser && m.userId ? ' for this user' : '') + '.</p>';
        if (atEnd || force) box.scrollTop = box.scrollHeight;
      }
      if (!m.userId) {
        if (force || TI.changed('manChat', 'none')) $('manChat').innerHTML = '<p class="hint">Pick a user to see the chat.</p>';
        return;
      }
      var ch = await api('GET', '/test/chat?user=' + encodeURIComponent(m.userId));
      var lines = (ch.messages || []).map(function (x) { return { id: x.id, at: x.created_at, from: x.sender === 'app' ? 'app' : 'user', user: x.user_id, kind: x.kind, text: x.text, status: x.status, buttons: x.buttons || null, quickReplies: x.quick_replies || null }; });
      (ch.comments || []).forEach(function (cm) { lines.push({ at: cm.created_at, from: 'user', user: m.userId, kind: 'comment', text: cm.text }); });
      (ch.replies || []).forEach(function (cm) { if (!cm.user_id) lines.push({ at: cm.created_at, from: 'app', user: m.userId, kind: 'comment', text: 'public reply: ' + (cm.text || '') }); });
      lines.sort(function (a, b) { return (a.at || 0) - (b.at || 0); });
      if (force || TI.changed('manChat', [m.userId, lines.map(function (l) { return l.at + l.from + l.text + l.status; })])) {
        $('manChat').innerHTML = chatHtml(lines, { live: true, empty: 'No messages yet for this user.' });
        var th = $('manChat').querySelector('.ts-thr');
        if (th) th.scrollTop = th.scrollHeight;
      }
    } catch (e) { /* keep the old view */ }
  }
  async function loadManFake() {
    var all = await Promise.all([tryGet('/test/switches'), tryGet('/test/clock'), tryGet('/test/delivery')]);
    var el = $('manFake');
    if (!el) return;
    var sw = (all[0] && all[0].switches) || [];
    var clock = all[1], del = all[2] && all[2].delivery;
    el.innerHTML = '<b>The fake now</b>' +
      '<span class="tag ' + (sw.length ? 'w' : 'f') + '">' + (sw.length ? sw.length + ' error switch' + (sw.length > 1 ? 'es' : '') + ' on: ' + esc(sw.map(function (s) { return s.error; }).join(', ')) : 'no error switch') + '</span>' +
      (clock ? '<span class="tag ' + (clock.offset_ms ? 'w' : 'f') + '">clock: ' + esc(clock.offset_ms ? clock.offset_text : 'real time') + '</span>' : '') +
      (del ? '<span class="tag ' + (del.echo && del.echo !== 'normal' ? 'w' : 'f') + '">echo: ' + esc(del.echo || 'normal') + (del.repeat > 1 ? ' · repeat ×' + del.repeat : '') + (del.shuffle ? ' · shuffle' : '') + (del.batch && del.batch.size ? ' · batch ' + del.batch.size : '') + '</span>' : '') +
      '<button class="btn sm ghost" type="button" id="manCleanup" title="Switches off, clock back to real time, normal delivery: like the runner does after every case">Put the fake back</button>';
  }

  function needUser() {
    if (S.man.userId) return S.man.userId;
    throw new Error('Pick a user first (or press "New user").');
  }
  /* fills the user and, when missing, the GUIDE post / newest live story */
  function actBody(b) {
    var out = Object.assign({}, b);
    out.user_id = out.user_id || needUser();
    if ((out.type === 'comment') && !out.post_id) {
      var gp = S.posts.filter(function (p) { return p.keyword === 'guide'; }).sort(function (a, c) { return a.created_at - c.created_at; })[0] || S.posts[0];
      if (gp) out.post_id = gp.id;
    }
    if ((out.type === 'story_reply') && !out.story_id) {
      var live = S.stories.filter(function (s) { return s.live; });
      var kw = live.filter(function (s) { return out.keyword && s.keyword === out.keyword; })[0];
      var st = kw || live.filter(function (s) { return out.text && s.keyword && String(out.text).toLowerCase().indexOf(s.keyword) >= 0; })[0] || live[0];
      if (st) out.story_id = st.id;
    }
    return out;
  }
  async function doAction(a) {
    var b = a.body || {};
    switch (a.kind) {
      case 'act': return api('POST', '/test/act', actBody(b));
      case 'owner': return api('POST', '/test/owner', { type: a.type || b.type, repeat: !!(a.repeat || b.repeat) });
      case 'switch': return api('POST', '/test/switches', b);
      case 'user': {
        var r = await api('POST', '/test/users', b);
        await loadFake();
        if (r.user) pickUser(r.user.id);
        return r;
      }
      case 'post': return api('POST', '/test/posts', b);
      case 'story': return api('POST', '/test/stories', b);
      case 'fake': {
        var path = String(a.path || '');
        if (!/^\/test\//.test(path)) throw new Error('Only /test/ routes of the fake.');
        var method = String(a.method || 'POST').toUpperCase();
        var body = method === 'GET' || method === 'DELETE' ? undefined : Object.assign({}, b);
        if (body && a.withUser && S.man.userId) body.user_id = S.man.userId;
        return api(method, path, body);
      }
      case 'bulk': return api('POST', '/test/bulk/start', b);
      default: throw new Error('Unknown action kind: ' + a.kind);
    }
  }
  function outText(r) {
    if (!r) return 'Done.';
    if (r.user) return 'New user @' + r.user.username + ' (id ' + r.user.id + ').';
    if (r.posts) return r.posts.length + ' post(s) made.';
    if (r.story) return 'Story made: ' + (r.story.name || r.story.id) + '.';
    var bits = [];
    if (r.status !== undefined) bits.push('meepzo-be answered ' + r.status);
    if (r.sent === false) bits.push('not sent');
    if (r.why) bits.push(r.why);
    if (r.trip_id) bits.push('trip #' + r.trip_id);
    if (r.switches) bits.push(r.switches.length + ' switch(es) on');
    if (r.ok !== undefined) bits.push(r.ok ? 'ok' : 'not ok');
    return bits.length ? bits.join(' · ') : short(r, 200);
  }
  $('drBody').addEventListener('click', async function (e) {
    var m = S.man;
    if (!m) return;
    var t;
    if ((t = e.target.closest('[data-mact]'))) {
      var i = +t.dataset.mact, a = m.guide.steps[i].action;
      t.disabled = true;
      try {
        var r = await doAction(a);
        m.out[i] = { ok: true, text: outText(r) };
        m.done[i] = true;
        if (r && r.user_id) m.userIds[r.user_id] = true;
      } catch (err) {
        m.out[i] = { ok: false, text: err.message };
      }
      await loadFake();
      renderManual();
      return;
    }
    if ((t = e.target.closest('#manNewUser')) || (t = e.target.closest('#manNewUserF'))) {
      try {
        var nu = await api('POST', '/test/users', t.id === 'manNewUserF' ? { follows: true } : {});
        await loadFake();
        pickUser(nu.user.id);
        TI.say('New user @' + nu.user.username + '.');
      } catch (err) { TI.say(err.message, true); }
      return;
    }
    if ((t = e.target.closest('[data-mtap]'))) {
      try { await api('POST', '/test/act', { type: 'tap', user_id: needUser(), message_id: t.dataset.mtap, title: t.dataset.title }); renderManLive(true); } catch (err) { TI.say(err.message, true); }
      return;
    }
    if ((t = e.target.closest('[data-mqr]'))) {
      try { await api('POST', '/test/act', { type: t.dataset.mqr, user_id: needUser() }); renderManLive(true); } catch (err) { TI.say(err.message, true); }
      return;
    }
    if ((t = e.target.closest('[data-mres]'))) {
      m.result = t.dataset.mres;
      $('manRes').querySelectorAll('[data-mres]').forEach(function (x) { x.classList.toggle('on', x === t); });
      return;
    }
    if (e.target.closest('#manRestart')) {
      if (!TI.armed(e.target.closest('#manRestart'))) return;
      S.man = null;
      showManual(S.dr.id);
      return;
    }
    if (e.target.closest('#manCleanup')) {
      await Promise.all([
        api('DELETE', '/test/switches').catch(function () {}),
        api('POST', '/test/clock', { reset: true }).catch(function () {}),
        api('POST', '/test/delivery', { reset: true }).catch(function () {}),
      ]);
      TI.say('The fake is back: switches off, real time, normal delivery.');
      loadManFake();
      return;
    }
    if ((t = e.target.closest('#manBulkStart'))) {
      if (!TI.armed(t)) return;
      var c = S.byId[m.id];
      var opts = bulkOptsOf(c, m.guide);
      var out = $('manBulkOut');
      out.hidden = false;
      out.className = 'ms-out';
      out.textContent = 'Starting…';
      try {
        var br = await api('POST', '/test/bulk/start', opts);
        out.className = 'ms-out ok';
        out.innerHTML = 'Started on @' + esc((br.run && br.run.account) || '?') + '. <a href="/bulk" target="_blank" rel="noopener">Watch it on the Bulk page ↗</a>';
      } catch (err) {
        out.className = 'ms-out bad';
        out.textContent = err.message;
      }
      return;
    }
    if (e.target.closest('#manSave')) {
      var btn = e.target.closest('#manSave');
      btn.disabled = true;
      var steps = m.guide.steps.map(function (s, k) { return 'Step ' + (k + 1) + (m.done[k] ? ' ✓ ' : ' ✗ ') + (s.text || '') + (m.out[k] ? ' → ' + m.out[k].text : ''); });
      var ids = Object.keys(m.userIds);
      if (m.userId && ids.indexOf(m.userId) < 0) ids.push(m.userId);
      try {
        var saved = await api('POST', '/test/cases/manual', { id: m.id, result: m.result, note: ($('manNote').value || '').trim(), steps: steps, startedAt: m.startedAt, endedAt: Date.now(), userIds: ids });
        TI.say('Saved as a manual result: ' + resText(m.result) + '.');
        var id = m.id;
        S.man = null;
        loadCases();
        location.hash = 'report=' + encodeURIComponent(id) + (saved.report && saved.report.file ? '&run=' + encodeURIComponent(saved.report.file) : '');
      } catch (err) {
        btn.disabled = false;
        TI.say(err.message, true);
      }
    }
  });
  $('drBody').addEventListener('change', function (e) {
    var m = S.man;
    if (!m) return;
    var t = e.target;
    if (t.id === 'manUser') pickUser(t.value);
    else if (t.id === 'manOnly') { m.onlyUser = t.checked; renderManLive(true); }
    else if (t.dataset && t.dataset.mdone !== undefined) { m.done[+t.dataset.mdone] = t.checked; t.closest('.ts-mstep').classList.toggle('done', t.checked); }
  });
  $('drBody').addEventListener('input', function (e) {
    if (e.target.id === 'manNote' && S.man) S.man.note = e.target.value;
  });

  /* ---------------- start ---------------- */
  var tab0 = 'single';
  try { tab0 = localStorage.getItem('ti.tests.tab') || 'single'; } catch (e) {}
  setTab(tab0 === 'bulk' ? 'bulk' : 'single');
  TI.refresh = async function () { await loadFake(); };
  (async function init() {
    await Promise.all([loadCases(), loadFake(), loadCatalogs()]);
    loadLanes();
    var st = await tryGet('/test/cases/state');
    if (st) {
      onState(st);
      if (st.running) watchRun();
    }
    onHash();
  })();
  // the account header, and a run started somewhere else (another tab, the CLI)
  setInterval(loadFake, 6000);
  setInterval(async function () {
    if (S.es || S.pollT) return;
    var st = await tryGet('/test/cases/state?since=' + S.lastSeq);
    if (st && st.running) { onState(st); watchRun(); }
  }, 8000);
})();
