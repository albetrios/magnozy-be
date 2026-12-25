// Shared by the Play, Trips and Guide pages: the header, the account status, the pop-up message,
// the account buttons (connect code, check webhook, remove app, delete data, reset) and small helpers.
(function () {
  'use strict';
  var TI = (window.TI = {});
  var $ = (TI.$ = function (id) {
    return document.getElementById(id);
  });
  var esc = (TI.esc = function (s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  });

  TI.api = async function (method, path, body) {
    var r = await fetch(path, { method: method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    var j = await r.json().catch(function () {
      return {};
    });
    if (!r.ok) throw new Error(j.error || 'HTTP ' + r.status);
    return j;
  };

  /* pop-up message, with an optional link */
  var toastT;
  TI.say = function (text, err, link) {
    var el = $('toast');
    if (!el) return;
    clearTimeout(toastT);
    el.innerHTML = '';
    if (text) {
      var s = document.createElement('span');
      s.textContent = text;
      el.appendChild(s);
      if (link) {
        var a = document.createElement('a');
        a.href = link.href;
        a.textContent = link.text;
        if (link.newTab) {
          a.target = '_blank';
          a.rel = 'noopener';
        }
        el.appendChild(a);
      }
    }
    el.className = 'toast' + (text ? ' show' : '') + (err ? ' err' : '');
    if (text) toastT = setTimeout(function () {
      el.className = 'toast' + (err ? ' err' : '');
    }, err ? 6000 : 4500);
  };

  TI.refresh = async function () {};
  TI.run = async function (fn, okText, link) {
    try {
      var r = await fn();
      if (okText) TI.say(typeof okText === 'function' ? okText(r) : okText, false, typeof link === 'function' ? link(r) : link);
      await TI.refresh(true);
      return r;
    } catch (e) {
      TI.say(e.message, true);
      return undefined;
    }
  };

  /* avatars and colours from an id */
  TI.hue = function (id) {
    var h = 0;
    id = String(id);
    for (var i = 0; i < id.length; i++) h = (h * 31 + id.charCodeAt(i)) % 360;
    return h;
  };
  TI.avStyle = function (id) {
    var h = TI.hue(id);
    return 'background:hsl(' + h + ' 70% 90%);color:hsl(' + h + ' 40% 32%)';
  };
  TI.avatar = function (id, name) {
    var ch = String(name || '?').replace(/[^a-z0-9]/gi, '').charAt(0).toUpperCase() || '?';
    return '<span class="av" style="' + TI.avStyle(id) + '" aria-hidden="true">' + esc(ch) + '</span>';
  };
  TI.tile = function (h) {
    return 'background:linear-gradient(135deg,hsl(' + h + ' 70% 90%),hsl(' + ((h + 40) % 360) + ' 70% 86%));color:hsl(' + h + ' 35% 30%)';
  };

  /* redraw only when the data changed */
  var sigs = {};
  TI.changed = function (key, val) {
    var s = JSON.stringify(val);
    if (sigs[key] === s) return false;
    sigs[key] = s;
    return true;
  };
  TI.resetSigs = function () {
    sigs = {};
  };

  /* actions that are hard to undo need a second click */
  var armedBtns = new Map();
  TI.armed = function (b) {
    if (armedBtns.has(b)) {
      var st = armedBtns.get(b);
      clearTimeout(st.t);
      b.textContent = st.text;
      b.classList.remove('armed');
      armedBtns.delete(b);
      return true;
    }
    var text = b.textContent;
    armedBtns.set(b, {
      text: text,
      t: setTimeout(function () {
        b.textContent = text;
        b.classList.remove('armed');
        armedBtns.delete(b);
      }, 3000),
    });
    b.textContent = 'Click again to confirm';
    b.classList.add('armed');
    return false;
  };

  /* header */
  var LOGO = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="#27253A" stroke-width="2.2"><rect x="3" y="3" width="18" height="18" rx="5.5"/><circle cx="12" cy="12" r="4.2"/><circle cx="17.4" cy="6.6" r="1" fill="#27253A" stroke="none"/></svg>';
  TI.actionsHtml =
    '<button class="btn mint" type="button" data-act="connect" title="A one-time login code for meepzo-be\'s connect">Get connect code</button>' +
    '<button class="btn" type="button" data-act="verify" title="A1: the webhook setup check">Check webhook</button>' +
    '<span class="sep" aria-hidden="true"></span>' +
    '<button class="btn danger" type="button" data-act="remove" title="A3: the owner removes the app">Remove app</button>' +
    '<button class="btn danger" type="button" data-act="delete" title="A4: the owner asks to delete data">Delete data</button>' +
    '<button class="btn ghost danger" type="button" data-act="reset" title="Empties the fake\'s database and adds the seed again">Reset fake</button>';
  TI.header = function (page, withActions) {
    var nav = [
      ['/', 'Play', 'play'],
      ['/trips', 'Trips', 'trips'],
      ['/bulk', 'Bulk', 'bulk'],
      ['/tests', 'Tests', 'tests'],
      ['/guide', 'Guide', 'guide'],
    ]
      .map(function (n) {
        return '<a href="' + n[0] + '"' + (n[2] === page ? ' class="on" aria-current="page"' : '') + '>' + n[1] + '</a>';
      })
      .join('');
    $('top').innerHTML =
      '<div class="top-in"><a class="brand" href="/"><span class="logo" aria-hidden="true">' + LOGO + '</span><h1>Mockgram</h1></a>' +
      '<nav class="nav" aria-label="Pages">' + nav + '</nav>' +
      '<div class="acct-wrap"><button type="button" class="acct" id="acctBtn" aria-haspopup="true" aria-expanded="false" title="Mockgram account: click to switch"><span class="av" id="acctAv" aria-hidden="true"></span><b id="acct">…</b><i class="sdot" id="acctDot" aria-hidden="true"></i><svg class="chev" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button><div class="acct-menu" id="acctMenu" hidden></div></div>' +
      '<div class="pills" id="pills"></div><span class="pill w" id="testsBadge" title="run-tests.js is running. Switching and Reset wait until it ends." hidden>Tests running</span><a class="pill w" id="bulkBadge" href="/bulk" title="A bulk test is running. Switching and Reset wait until it ends." hidden>Bulk running</a><span class="grow"></span>' +
      (withActions ? '<div class="actions top-actions">' + TI.actionsHtml + '</div>' : '') +
      '</div>';
  };
  TI.renderAccount = function (state) {
    var a = state.account;
    if (!$('acct')) return;
    $('acct').textContent = '@' + a.username;
    var dot = $('acctDot');
    if (dot) {
      var good = a.connected && a.webhooks_on;
      dot.className = 'sdot ' + (good ? 'ok' : 'no');
      dot.title = good ? 'Connected, webhooks on' : a.app_removed ? 'App removed' : !a.connected ? 'Not connected' : 'Webhooks off';
    }
    var av = $('acctAv');
    av.setAttribute('style', TI.avStyle(a.id));
    av.textContent = a.username.charAt(0).toUpperCase();
    var tb = $('testsBadge');
    if (tb) tb.hidden = !state.tests_running;
    var bb = $('bulkBadge');
    if (bb) bb.hidden = !state.bulk_running || document.body.classList.contains('bulk-page');
    if (TI.changed('pills', [a.connected, a.webhooks_on, a.app_removed])) {
      $('pills').innerHTML =
        (a.connected ? '<span class="pill ok">Connected</span>' : '<span class="pill no">Not connected</span>') +
        (a.webhooks_on ? '<span class="pill ok">Webhooks on</span>' : '<span class="pill mut">Webhooks off</span>') +
        (a.app_removed ? '<span class="pill no">App removed</span>' : '');
    }
  };

  /* account menu: switch the Mockgram account */
  function menuHtml(r) {
    return '<div class="am-h"><b>Mockgram accounts</b><span>' + r.accounts.length + '</span></div>' +
      '<div class="am-list">' + r.accounts.map(function (a) {
        return '<button type="button" class="am-row' + (a.active ? ' on' : '') + '" data-acct="' + esc(a.username) + '"' + (a.active ? ' aria-current="true"' : '') + '>' + TI.avatar(a.id, a.username) +
          '<span class="t"><b>@' + esc(a.username) + '</b><small>' + esc(a.name) + ' · id ' + esc(a.id) + '</small></span>' +
          (a.active ? '<span class="am-now">active</span>' : '<span class="am-go">Switch</span>') + '</button>';
      }).join('') + '</div>' +
      '<form class="am-new" id="amNew"><input type="text" name="u" placeholder="new account, e.g. second.shop" aria-label="New account username" autocomplete="off"><button class="btn mint sm" type="submit">Create</button></form>' +
      '<p class="am-hint">The fake shows one account at a time. Switching disconnects the current one in meepzo-be (B5), connects the other through Meta\'s login (B1–B6, B13) and makes its test automations. Each account keeps its own posts, users and chats.</p>';
  }
  async function openMenu() {
    var m = $('acctMenu');
    m.innerHTML = '<p class="am-hint">Loading…</p>';
    m.hidden = false;
    $('acctBtn').setAttribute('aria-expanded', 'true');
    try {
      m.innerHTML = menuHtml(await TI.api('GET', '/test/accounts'));
      var inp = m.querySelector('#amNew input');
      if (inp && window.matchMedia('(hover:hover)').matches) inp.focus();
    } catch (e) {
      m.innerHTML = '<p class="am-hint">' + esc(e.message) + '</p>';
    }
  }
  function closeMenu() {
    var m = $('acctMenu');
    if (!m || m.hidden) return;
    m.hidden = true;
    $('acctBtn').setAttribute('aria-expanded', 'false');
  }
  function busy(text) {
    var el = $('tiBusy');
    if (!el) {
      el = document.createElement('div');
      el.id = 'tiBusy';
      el.className = 'busy';
      el.setAttribute('role', 'status');
      document.body.appendChild(el);
    }
    el.hidden = !text;
    if (text) el.innerHTML = '<div class="busy-card"><span class="spin" aria-hidden="true"></span><div><b>' + esc(text) + '</b><small>Disconnect, connect, automations. About 3 seconds.</small></div></div>';
  }
  TI.switchAccount = async function (username, create) {
    closeMenu();
    busy((create ? 'Creating and switching to @' : 'Switching to @') + username + '…');
    try {
      var r = await TI.api('POST', '/test/accounts/switch', { username: username, create: !!create });
      busy(null);
      if (TI.onReset) TI.onReset();
      TI.resetSigs();
      TI.say(r.same ? 'Already on @' + r.active + '.' : 'Now on @' + r.active + '. ' + r.steps.join(' · '), !r.ok && !r.same);
      await TI.refresh(true);
    } catch (e) {
      busy(null);
      TI.say(e.message, true);
      await TI.refresh(true);
    }
  };
  document.addEventListener('click', function (e) {
    var btn = e.target.closest('#acctBtn');
    if (btn) {
      if ($('acctMenu').hidden) openMenu();
      else closeMenu();
      return;
    }
    var row = e.target.closest('[data-acct]');
    if (row) {
      if (!row.classList.contains('on')) TI.switchAccount(row.dataset.acct, false);
      return;
    }
    if (!e.target.closest('#acctMenu')) closeMenu();
  });
  document.addEventListener('submit', function (e) {
    if (e.target.id !== 'amNew') return;
    e.preventDefault();
    var u = e.target.elements.u.value.trim().replace(/^@/, '');
    if (!u) return;
    TI.switchAccount(u, true);
  });
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape') closeMenu();
  });

  /* account buttons, wherever they are on the page */
  document.addEventListener('click', function (e) {
    var b = e.target.closest('[data-act]');
    if (!b) return;
    var k = b.dataset.act;
    if (k === 'connect') {
      TI.run(async function () {
        var r = await TI.api('POST', '/test/connect-code');
        if ($('connectCmd')) {
          $('connectCmd').textContent = r.command;
          $('connectBox').hidden = false;
        }
        return r;
      }, 'New one-time code made.');
    } else if (k === 'verify') {
      TI.run(function () {
        return TI.api('POST', '/test/owner', { type: 'verify' });
      }, function (r) {
        return r.ok ? 'Webhook setup check passed (A1).' : 'Webhook setup check failed: ' + r.status;
      });
    } else if (k === 'remove' || k === 'delete' || k === 'reset') {
      if (!TI.armed(b)) return;
      if (k === 'reset') {
        TI.run(async function () {
          var r = await TI.api('POST', '/test/reset');
          if (TI.onReset) TI.onReset();
          return r;
        }, 'The fake is reset. Connect again: node mockgram/setup.js');
      } else {
        TI.run(function () {
          return TI.api('POST', '/test/owner', { type: k });
        }, function (r) {
          return (k === 'remove' ? 'Remove app sent (A3): ' : 'Delete data sent (A4): ') + r.status + '. Connect again to keep testing.';
        });
      }
    }
  });
})();
