// Play page plug-in: new event buttons ("More events"). Fills #playEventsMore.
// Acts as the user picked on the Play page (read from the "Other events" card: "as @name").
(function () {
  'use strict';
  var TI = window.TI;
  var box = document.getElementById('playEventsMore');
  if (!TI || !box) return;
  var esc = TI.esc;

  /* [type, button text, hint, inputs it uses] */
  var EVENTS = [
    ['story_mention', 'Story mention', 'Mentions the account in their story', []],
    ['share_post', 'Share post', 'Shares the newest post in a DM (kind: share or ig_reel)', ['share']],
    ['starter_tap', 'Starter question', 'Taps a starter question (empty: the first one magnozy-be set)', ['question']],
    ['ref_open', 'Open from link', 'Opens the chat from an ig.me link with this ref', ['ref']],
    ['quick_reply', 'Quick reply', 'Taps a quick reply (empty payload: the last one the app sent)', ['payload', 'text']],
    ['attachment', 'Send a file', 'Sends a photo, voice note, video or file', ['kind']],
    ['live_comment', 'Live comment', 'Comments on the Live on air (start one first)', ['text']],
    ['mention', '@mention', 'Mentions the account in a caption or comment', ['where', 'text']],
    ['ad_comment', 'Ad comment', 'Comments on the newest ad (make one first)', ['text']],
    ['ad_dm', 'DM from ad', 'DMs from the newest ad', ['text']],
    ['unreact', 'Unreact', 'Takes back a reaction to the last DM', []],
    ['comment_reply', 'Reply to comment', 'Replies under our reply (or their last comment)', ['text']],
    ['comment_edit', 'Edit comment', 'Edits their last comment (best guess shape)', ['text']],
    ['comment_delete', 'Delete comment', 'Deletes their last comment (best guess shape)', []],
    ['owner_dm', 'Owner types DM', 'The owner writes to this user by hand (echo)', ['text']],
    ['story_insights', 'Story numbers', 'Story insights of the newest story', []],
    ['story_repost', 'Story repost', 'Reposts the newest story (magnozy-be skips it)', []],
    ['broadcast_tap', 'Broadcast tap', 'Taps the button of the last broadcast message', []],
    ['pass_thread', 'Pass thread', 'Handover: another app passes this chat to our app', []],
    ['take_thread', 'Take thread', 'Handover: another app takes this chat from our app', []],
    ['request_thread', 'Request thread', 'Handover: another app asks for this chat', []],
    ['standby', 'Standby DM', 'A DM on the standby channel (entry.standby: another app owns the chat)', ['text']],
    ['unsupported', 'Unsupported msg', 'A message type the API does not support (is_unsupported)', []],
    ['unknown_item', 'Unknown item', 'A messaging item Meta may add later (new_thing)', []],
    ['unknown_field', 'Unknown field', 'A change with a field Meta may add later (some_new_field)', []],
    ['story_share', 'Story share', 'Shares the newest story in a DM (best guess shape)', []],
  ];

  box.innerHTML =
    '<section class="card ev-more" aria-label="More events">' +
    '<div class="card-h"><span class="dot lav"></span><h2>More events</h2><span class="note" id="evMoreWho"></span></div>' +
    '<div class="card-b">' +
    '<div class="two-f">' +
    '<label class="field"><span>Text</span><input type="text" id="evText" placeholder="hello" aria-label="Text"></label>' +
    '<label class="field"><span>Question</span><input type="text" id="evQuestion" placeholder="empty: first one" aria-label="Starter question"></label>' +
    '<label class="field"><span>Ref</span><input type="text" id="evRef" placeholder="ti_link" aria-label="Link ref"></label>' +
    '<label class="field"><span>Payload</span><input type="text" id="evPayload" placeholder="empty: last one" aria-label="Quick reply payload"></label>' +
    '<label class="field"><span>File kind</span><select id="evKind"><option>image</option><option>audio</option><option>video</option><option>file</option></select></label>' +
    '<label class="field"><span>Mention in / share as</span><select id="evWhere"><option value="caption">caption · share</option><option value="comment">comment · ig_reel</option></select></label>' +
    '</div>' +
    '<div class="ev-btns">' +
    EVENTS.map(function (e) {
      return '<button type="button" class="btn sm" data-ev="' + e[0] + '" title="' + esc(e[2]) + '">' + esc(e[1]) + '</button>';
    }).join('') +
    '</div>' +
    '<div class="row ev-tools">' +
    '<button type="button" class="btn sm mint" data-live="1">Live on</button>' +
    '<button type="button" class="btn sm" data-live="0">Live off</button>' +
    '<button type="button" class="btn sm lav" data-mkad="1">Make ad</button>' +
    '<span class="hint" id="evInfo"></span>' +
    '</div>' +
    '<p class="hint">Each button sends what real Instagram sends. Hover a button to see what it does.</p>' +
    '</div></section>';

  var $ = TI.$;
  /** The user picked on the Play page ("as @name" in the Other events card). */
  function who() {
    var t = ($('evtsWho') && $('evtsWho').textContent) || '';
    var m = /@([A-Za-z0-9._]+)/.exec(t);
    return m ? m[1] : '';
  }
  function val(id) {
    var el = $(id);
    return el ? el.value.trim() : '';
  }

  function bodyFor(type) {
    var b = { type: type, username: who() };
    var where = val('evWhere');
    if (type === 'share_post') b.kind = where === 'comment' ? 'ig_reel' : 'share';
    if (type === 'starter_tap' && val('evQuestion')) b.question = val('evQuestion');
    if (type === 'ref_open') b.ref = val('evRef') || 'ti_link';
    if (type === 'quick_reply') {
      if (val('evPayload')) b.payload = val('evPayload');
      if (val('evText')) b.text = val('evText');
    }
    if (type === 'attachment') b.kind = val('evKind') || 'image';
    if (type === 'mention') b.where = where === 'comment' ? 'comment' : 'caption';
    if (['live_comment', 'ad_comment', 'ad_dm', 'comment_reply', 'owner_dm', 'mention'].indexOf(type) >= 0) b.text = val('evText') || 'hello from the fake';
    if (type === 'comment_edit' && val('evText')) b.text = val('evText');
    if (type === 'standby' && val('evText')) b.text = val('evText');
    return b;
  }

  function showInfo() {
    Promise.all([TI.api('GET', '/test/live'), TI.api('GET', '/test/ads')])
      .then(function (r) {
        var live = r[0].lives.filter(function (l) { return l.status === 'live'; })[0];
        $('evInfo').textContent = (live ? 'Live on air (' + live.id.slice(-6) + ')' : 'No Live') + ' · ' + r[1].ads.length + ' ad' + (r[1].ads.length === 1 ? '' : 's');
      })
      .catch(function () {});
  }

  box.addEventListener('click', function (e) {
    var b = e.target.closest('button');
    if (!b) return;
    if (b.dataset.ev) {
      var body = bodyFor(b.dataset.ev);
      if (!body.username && body.type !== 'story_insights' && body.type !== 'unknown_field') return TI.say('Pick a user first.', true);
      TI.run(
        function () { return TI.api('POST', '/test/act', body); },
        function (r) { return r.sent ? 'Sent. magnozy-be answered ' + r.status + '.' : 'Not sent: ' + (r.why || 'see the trip'); },
        function (r) { return r && r.trip_id ? { href: '/trips#t-' + r.trip_id, text: 'See trip ↗', newTab: true } : null; },
      );
      return;
    }
    if (b.dataset.live) {
      var on = b.dataset.live === '1';
      TI.run(function () { return TI.api('POST', '/test/live', { on: on }); }, on ? 'Live is on air. magnozy-be sees it in /live_media.' : 'Live ended.').then(showInfo);
      return;
    }
    if (b.dataset.mkad) {
      TI.run(function () { return TI.api('POST', '/test/ads', {}); }, function (r) { return 'Made ad ' + r.ad.id + ' on post ' + r.ad.post_id + '.'; }).then(showInfo);
    }
  });

  // Keep the "as @name" note in step with the Play page.
  setInterval(function () {
    var n = who();
    var el = $('evMoreWho');
    if (el && el.textContent !== (n ? 'as @' + n : '')) el.textContent = n ? 'as @' + n : '';
  }, 1000);
  showInfo();
})();
