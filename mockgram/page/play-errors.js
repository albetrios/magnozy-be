// Play page plug-in: more error switches (percent, mixed), usage headers and the fake's clock. Fills #playErrorsMore.
// Uses lib/routes/errors.js: /test/errors/catalog, /test/switches, /test/usage, /test/clock, /test/age.
(function () {
  'use strict';
  var TI = window.TI;
  var box = TI && TI.$('playErrorsMore');
  if (!box) return;
  var $ = TI.$;
  var esc = TI.esc;
  var catalog = [];
  var mixable = [];
  var TARGETS = ['any', 'B11', 'B12', 'B10', 'B9', 'B19', 'B20', 'B7', 'B13', 'B1', 'B3', 'B4', 'B6'];

  box.innerHTML =
    // 1. more switch options
    '<form class="card-b pe-block" id="peSw">' +
    '<h3 class="pe-h">More switch options</h3>' +
    '<label class="field"><span>Error</span><select id="peErr"></select></label>' +
    '<div class="two-f">' +
    '<label class="field"><span>Hits</span><select id="peTarget">' + TARGETS.map(function (t) { return '<option value="' + t + '">' + (t === 'any' ? 'any API call' : t) + '</option>'; }).join('') + '</select></label>' +
    '<label class="field"><span id="peNumL">Times</span><input type="number" id="peNum" min="1" max="20" value="1"></label>' +
    '</div>' +
    '<div class="seg" role="radiogroup" aria-label="How long">' +
    '<label><input type="radio" name="peMode" value="times" checked>Times</label>' +
    '<label><input type="radio" name="peMode" value="percent">Percent (stays on)</label>' +
    '</div>' +
    '<div id="peMix" class="pe-mix" hidden></div>' +
    '<p class="hint" id="peWhat"></p>' +
    '<button class="btn danger" type="submit">Turn on</button>' +
    '<div id="pePct" class="sws"></div>' +
    '</form>' +
    // 2. usage headers
    '<form class="card-b pe-block" id="peUse">' +
    '<h3 class="pe-h">Usage headers <span class="pill mut" id="peUseNow">…</span></h3>' +
    '<div class="two-f">' +
    '<label class="field"><span>Mode</span><select id="peUseMode"><option value="off">Off (low, like today)</option><option value="fixed">Fixed percent</option><option value="load">Rises with calls</option><option value="steps">Steps over time</option></select></label>' +
    '<label class="field"><span>Percent</span><input type="number" id="peUsePct" min="0" max="100" value="50"></label>' +
    '</div>' +
    '<div class="two-f">' +
    '<label class="field"><span>Steps (%)</span><input type="text" id="peUseSteps" value="50, 80, 95"></label>' +
    '<label class="field"><span>Minutes per step</span><input type="number" id="peUseStepMin" min="0.1" step="0.1" value="5"></label>' +
    '</div>' +
    '<div class="two-f">' +
    '<label class="field"><span>Calls/min for 50·80·95 %</span><input type="text" id="peUsePts" value="10, 20, 30"></label>' +
    '<label class="field"><span>Regain (min)</span><input type="number" id="peUseRegain" min="0" value="0"></label>' +
    '</div>' +
    '<p class="hint">magnozy-be slows down at 80 % and waits at 95 % or when regain is more than 0.</p>' +
    '<div class="row"><button class="btn lav" type="submit">Save</button><button class="btn" type="button" id="peUseRise">Start rising</button><button class="btn ghost" type="button" id="peUseOff">Off</button></div>' +
    '</form>' +
    // 3. clock
    '<div class="card-b pe-block">' +
    '<h3 class="pe-h">Fake clock <span class="pill mut" id="peClkOff">real time</span></h3>' +
    '<p class="hint">Fake time: <b id="peClkNow">…</b></p>' +
    '<div class="row" id="peClkBtns">' +
    '<button class="btn sm" type="button" data-clk="1h">+1 h</button>' +
    '<button class="btn sm" type="button" data-clk="24h">+24 h</button>' +
    '<button class="btn sm" type="button" data-clk="7d">+7 d</button>' +
    '<button class="btn sm" type="button" data-clk="8d">+8 d</button>' +
    '<button class="btn sm ghost" type="button" data-clk="reset">Reset</button>' +
    '</div>' +
    '<p class="hint">Only the fake moves. magnozy-be keeps its real clock, so to test old things, make them old here:</p>' +
    '<form class="pe-age" id="peAge">' +
    '<select id="peAgeKind" aria-label="What to make old"><option value="story_id">Story</option><option value="post_id">Post</option><option value="comment_id">Comment</option><option value="user_id">Person’s last message</option></select>' +
    '<input type="text" id="peAgeId" placeholder="id" aria-label="Id">' +
    '<input type="number" id="peAgeH" min="0" step="0.5" value="25" aria-label="Hours old">' +
    '<span class="hint">h old</span>' +
    '<button class="btn sm" type="submit">Make old</button>' +
    '</form>' +
    '<div class="row"><button class="btn sm" type="button" data-age="story_id:25">Story 25 h</button><button class="btn sm" type="button" data-age="post_id:192">Post 8 d</button><button class="btn sm" type="button" data-age="comment_id:168">Comment 7 d</button></div>' +
    '</div>';

  function api(method, path, body) {
    return TI.api(method, path, body);
  }
  function mode() {
    var c = document.querySelector('input[name="peMode"]:checked');
    return c ? c.value : 'times';
  }
  function current() {
    var k = $('peErr').value;
    for (var i = 0; i < catalog.length; i++) if (catalog[i].key === k) return catalog[i];
    return null;
  }

  /* --- switch form --- */
  var lastMode = 'times';
  function showForm() {
    var pct = mode() === 'percent';
    // Back from Percent to Times: 1 time again (not the 30 % that was in the box).
    if (!pct && lastMode === 'percent') $('peNum').value = 1;
    lastMode = mode();
    $('peNumL').textContent = pct ? 'Percent of calls' : 'Times';
    // Times: 1 to 1,000,000 (POST /test/switches, lib/routes/errors.js). Percent: 1 to 100.
    $('peNum').max = pct ? 100 : 1000000;
    if (pct && +$('peNum').value < 2) $('peNum').value = 30;
    if (pct && +$('peNum').value > 100) $('peNum').value = 30;
    var d = current();
    $('peMix').hidden = !(d && d.mix);
    $('peTarget').disabled = !!(d && d.codes.length);
    $('peWhat').textContent = d ? (d.codes.length ? 'Hits only ' + d.codes.join(', ') + '. ' : '') + (d.group ? 'magnozy-be reads it as “' + d.group + '”.' : '') : '';
  }
  function fillSelect() {
    // "custom" needs its own fields (status, code, …): send it with POST /test/switches, not this form.
    $('peErr').innerHTML = catalog
      .filter(function (x) { return x.key !== 'custom'; })
      .map(function (x) {
        return '<option value="' + esc(x.key) + '">' + esc(x.label) + '</option>';
      })
      .join('');
    $('peMix').innerHTML =
      '<span class="hint">Pick from:</span>' +
      mixable
        .map(function (k) {
          var on = ['down', 'bad_gateway', 'slow', 'bad_json'].indexOf(k) >= 0;
          var lab = (catalog.filter(function (x) { return x.key === k; })[0] || {}).label || k;
          return '<label class="pe-chk"><input type="checkbox" value="' + esc(k) + '"' + (on ? ' checked' : '') + '>' + esc(lab) + '</label>';
        })
        .join('');
    showForm();
  }
  document.querySelectorAll('input[name="peMode"]').forEach(function (r) {
    r.onchange = showForm;
  });
  $('peErr').onchange = showForm;
  $('peSw').onsubmit = function (e) {
    e.preventDefault();
    var d = current();
    if (!d) return;
    var b = { error: d.key, target: $('peTarget').value };
    if (mode() === 'percent') b.percent = +$('peNum').value;
    else b.times = +$('peNum').value;
    if (d.mix) {
      b.mix = Array.prototype.map.call($('peMix').querySelectorAll('input:checked'), function (c) { return c.value; });
      if (!b.mix.length) return TI.say('Pick at least one kind to mix.', true);
    }
    TI.run(function () {
      return api('POST', '/test/switches', b);
    }, b.percent ? 'Switch on: ' + b.percent + ' % of matching calls fail until you turn it off.' : 'Switch on. The next matching call gets this error.').then(loadSwitches);
  };
  function loadSwitches() {
    return api('GET', '/test/switches').then(function (r) {
      var list = r.switches.filter(function (s) { return s.mode === 'percent' || s.mode === 'until_stopped' || s.mix; });
      $('pePct').innerHTML = list
        .map(function (s) {
          return '<div class="swrow"><span><b>' + esc(s.label) + '</b> · ' + esc(s.target) + ' · ' + (s.mode === 'percent' ? s.percent + ' % (stays on)' : s.mode === 'until_stopped' ? 'until stopped' : s.times_left + '×') + (s.mix ? ' · ' + esc(s.mix.join(', ')) : '') + (s.user_id ? ' · user ' + esc(s.user_id) : '') + '</span><button class="btn sm" type="button" data-pesw="' + s.id + '">Turn off</button></div>';
        })
        .join('');
    }).catch(function () {});
  }
  $('pePct').onclick = function (e) {
    var b = e.target.closest('[data-pesw]');
    if (b) TI.run(function () { return api('DELETE', '/test/switches?id=' + b.dataset.pesw); }, 'Switch off.').then(loadSwitches);
  };

  /* --- usage headers --- */
  function nums(s) {
    return String(s).split(/[\s,]+/).filter(Boolean).map(Number);
  }
  function usageBody(m) {
    var pts = nums($('peUsePts').value);
    var pcts = [50, 80, 95];
    return {
      mode: m,
      percent: +$('peUsePct').value,
      steps: nums($('peUseSteps').value),
      step_min: +$('peUseStepMin').value,
      points: pts.slice(0, 3).map(function (n, i) { return { per_min: n, percent: pcts[i] }; }),
      regain_min: +$('peUseRegain').value,
      restart: true,
    };
  }
  function showUsage(r) {
    var u = r.usage;
    $('peUseNow').textContent = u.mode === 'off' ? 'off' : r.percent_now + ' % now';
    $('peUseNow').className = 'pill ' + (r.percent_now >= 95 ? 'no' : r.percent_now >= 80 ? 'w' : 'mut');
    if (document.activeElement && box.contains(document.activeElement)) return;
    $('peUseMode').value = u.mode;
  }
  function loadUsage() {
    return api('GET', '/test/usage').then(showUsage).catch(function () {});
  }
  $('peUse').onsubmit = function (e) {
    e.preventDefault();
    TI.run(function () { return api('POST', '/test/usage', usageBody($('peUseMode').value)); }, function (r) { return 'Usage headers: ' + r.usage.mode + ' (' + r.percent_now + ' % now).'; }).then(function (r) { if (r) showUsage(r); });
  };
  $('peUseRise').onclick = function () {
    $('peUseMode').value = 'steps';
    TI.run(function () { return api('POST', '/test/usage', usageBody('steps')); }, 'Usage starts at the first step and rises every ' + $('peUseStepMin').value + ' min.').then(function (r) { if (r) showUsage(r); });
  };
  $('peUseOff').onclick = function () {
    $('peUseMode').value = 'off';
    TI.run(function () { return api('POST', '/test/usage', { mode: 'off', regain_min: 0 }); }, 'Usage headers back to low.').then(function (r) { if (r) showUsage(r); });
  };

  /* --- clock and aging --- */
  function showClock(r) {
    $('peClkNow').textContent = new Date(r.fake_now).toLocaleString();
    $('peClkOff').textContent = r.offset_text;
    $('peClkOff').className = 'pill ' + (r.offset_ms ? 'w' : 'mut');
  }
  function loadClock() {
    return api('GET', '/test/clock').then(showClock).catch(function () {});
  }
  $('peClkBtns').onclick = function (e) {
    var b = e.target.closest('[data-clk]');
    if (!b) return;
    var body = b.dataset.clk === 'reset' ? { reset: true } : { preset: b.dataset.clk };
    TI.run(function () { return api('POST', '/test/clock', body); }, function (r) { return 'Fake clock: ' + r.offset_text + '.'; }).then(function (r) { if (r) showClock(r); });
  };
  function ageIt(kind, id, hours) {
    if (!id) return TI.say('Type the id first.', true);
    var b = { hours: hours };
    b[kind] = id;
    TI.run(function () { return api('POST', '/test/age', b); }, function (r) { return 'Now ' + r.aged.age_hours + ' h old (' + r.aged.table + ' ' + r.aged.id + ').'; });
  }
  $('peAge').onsubmit = function (e) {
    e.preventDefault();
    ageIt($('peAgeKind').value, $('peAgeId').value.trim(), +$('peAgeH').value);
  };
  box.addEventListener('click', function (e) {
    var b = e.target.closest('[data-age]');
    if (!b) return;
    var parts = b.dataset.age.split(':');
    $('peAgeKind').value = parts[0];
    $('peAgeH').value = parts[1];
    ageIt(parts[0], $('peAgeId').value.trim(), +parts[1]);
  });

  /* --- start, then refresh every 5 s --- */
  api('GET', '/test/errors/catalog')
    .then(function (r) {
      catalog = r.errors;
      mixable = r.mixable;
      fillSelect();
    })
    .catch(function (e) {
      TI.say(e.message, true);
    });
  function tick() {
    if (document.hidden) return;
    loadSwitches();
    loadUsage();
    loadClock();
  }
  tick();
  setInterval(tick, 5000);
})();
