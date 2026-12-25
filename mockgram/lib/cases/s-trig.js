// Group TRIG of the single-test list (SINGLE-TEST-CASES.md, S-TRIG-01 … 67): which automation an event starts.
// Every case makes its own automations with keywords unique to the run (consonant words, never guide / price / sale)
// and deletes them when it ends (makeAutomation's clean-up). Helpers: _flow.js (shared) and _trig.js (this group).
import { createPosts } from '../actions.js';
import { MIN, HOUR, DAY, pollSql, digitsId, deliveryOf, entryOf, changeItem, signedPost, expectLog, logMark, newAd, startLive, goLive, stopAutomation, notPossibleIfPassed, onEnd, expectFields } from './_flow.js';
import { dmsOf, statuses } from './_helpers.js';
import {
  APP, word, mark, auto, settings, pause, settle, evShort, runs, waitRuns, runsText, runsOfUser, expectRunOf, expectNoRun, commentLogs, logsText,
  contactOf, orgDay, dm, comment, act, rawMessaging, rawDm, fakeCdn, expectDm, expectNoDm, patchContact, tagEvents, waitTagEvents,
  accountSwitch, setAccountSwitch, keywordTest, expectNotReady, readAutomation, automationRow, broadcastTo, waitContact, goLiveRetry,
} from './_trig.js?v=5';

const TITLES = {
  1: 'Comment start', 2: 'Live comment start', 3: 'Story reply start', 4: 'Story mention start', 5: 'Story repost start',
  6: 'Mention refused', 7: 'DM keyword start', 8: 'First message start', 9: 'Shared post start', 10: 'Starter question start',
  11: 'ig.me link start', 12: 'Default reply start', 13: 'Ad comment start', 14: 'Ad message start', 15: 'Tag added start',
  16: 'Tag removed start', 17: 'Keyword case', 18: 'Keyword inside a sentence', 19: 'Keyword inside a word',
  20: 'Comment without the keyword', 21: 'Exact mode', 22: 'Typo under `similar`', 23: 'No typo under the default mode',
  24: 'Several keywords', 25: 'Multi-word keyword', 26: 'No keywords means any', 27: 'dm_keyword in `any` mode', 28: 'Emoji keyword',
  29: 'Other scripts', 30: 'DM without words', 31: 'Wrong post', 32: 'Any post', 33: 'Next post window', 34: 'Next post already targeted',
  35: 'Posts between', 36: 'From a post on', 37: 'Reel, carousel, image', 38: 'Next Live', 39: 'Boosted post ad comment',
  40: 'One ad before any ad', 41: 'Specific story vs other story', 42: 'Stories between', 43: 'Expired story',
  44: 'Story or share with no match', 45: 'Reply under a comment', 46: 'Own comment', 47: 'Post automation beats any post',
  48: 'Keyword first, then newest go-live', 49: 'Also start from', 50: 'Story ranking', 51: 'Default only when nothing matches',
  52: 'Owner chatting', 53: 'First DM has a keyword', 54: 'First chat event is not a DM', 55: 'Ref param exact',
  56: 'Starter question text', 57: 'Ad id from referral', 58: 'Tag start needs an open chat', 59: 'Tag chain', 60: 'Tag name case',
  61: 'Opted out, broadcast start button', 62: 'Another run waits for her email', 63: 'Comment on another post while a run is open',
  64: 'Once-per-post switch off', 65: 'Once key needs a sent DM', 66: 'Open run blocks non-comment starts',
  67: 'Opted out, keyword DM held by once-per-day',
};

/** One case of this group. */
function C(n, run, extra = {}) {
  return { id: `S-TRIG-${String(n).padStart(2, '0')}`, list: 'single', group: 'TRIG', title: TITLES[n], lane: 'any', timeoutMs: 10 * MIN, ...extra, run };
}

/* ---------------- small helpers of this file ---------------- */

/** A post with no keyword in the fake (an IMAGE post). */
const newPost = (t) => t.post({ keyword: '' });
/** n posts in the fake: IMAGE, VIDEO/REELS, CAROUSEL_ALBUM, … in that order. */
const newPosts = (t, n) => createPosts(t.ctx, { count: 0, no_keyword: n });
/** w with one letter changed (to a consonant not in w): one wrong letter, same length. */
function oneLetterOff(w, i = w.length - 1) {
  const free = 'bcdfghjklmnpqrstvwxz'.split('').filter((ch) => !w.includes(ch));
  return w.slice(0, i) + free[0] + w.slice(i + 1);
}
/** A text with none of this run's keywords and none of guide / price / sale. */
const plain = (lead = 'hey') => `${lead} ${word(4)}`;
/** She DMs once now and the event is finished: an "older" person (first message already had). */
async function older(t, user) {
  const since = mark();
  await dm(t, user, plain());
  await settle(t, user, { since, label: `@${user.username} DMed once before (an older person)` });
}
/** The live comment-type automations (comment, live_comment, ad_comment) on this lane's account (read-only). */
const LIVE_COMMENT_AUTOS = `SELECT a.public_id, a.name, a.trigger_type, a.status FROM app.automations a
  JOIN app.channel_accounts ca ON ca.id = a.channel_account_id AND ca.organization_id = a.organization_id
 WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected' AND a.deleted_at IS NULL AND a.status = 'live'
   AND a.trigger_type IN ('comment', 'live_comment', 'ad_comment') ORDER BY a.id`;
const autosText = (rows) => (rows || []).map((x) => `"${x.name}" ${x.trigger_type} ${x.status}`).join(' | ') || 'none';
/** Pauses an automation for a case's set-up (waits out meepzo-be's 10 s cooldown and "resource busy"); a setup check. */
async function pauseForSetup(t, id, name) {
  let r = await stopAutomation(t, id, 'pause');
  for (let i = 0; i < 6 && r && r.status === 409; i++) {
    const after = Number(/"retry_after_seconds"\s*:\s*(\d+)/.exec(r.text || '')?.[1] || 3);
    t.log(`pause of "${name}": 409 (try ${i + 1}); trying again in ${after + 1} s`);
    await t.sleep((after + 1) * 1000);
    r = await stopAutomation(t, id, 'pause');
  }
  t.must(`Setup: "${name}" is paused`, r ? `${r.status} ${r.status === 200 ? '' : t.meepzo.lib.brief(r).slice(0, 200)}`.trim() : 'no answer', !!r && r.status === 200);
  return r;
}
/** The comment-log rows of one automation in rows. */
const logsOf = (rows, a) => (rows || []).filter((l) => l.aut === a.id);
/** A started run's comment log: started (or already moved on with the run: waiting / completed). */
const STARTED = ['started', 'waiting', 'completed'];
function expectStartedLog(t, logs, a, label) {
  const mine = logsOf(logs, a);
  return t.expect(label || `Comment log of "${a.name}": started (a started run's row)`, logsText(logs), mine.length === 1 && STARTED.includes(mine[0].overall_status));
}
function expectNothingMatched(t, logs, commentId, label) {
  const mine = (logs || []).filter((l) => String(l.comment_id) === String(commentId));
  return t.expect(label || `Comment log of comment ${commentId}: one row nothing_matched, automation_id null`, logsText(mine), mine.length === 1 && mine[0].overall_status === 'nothing_matched' && mine[0].automation_id == null);
}
/** The event rows of one person in settle() rows. */
const evOf = (rows, user) => (rows || []).filter((e) => e.user_id === String(user.id));
/** Wait until a run row of this user has a DM sent (direct_message_sent_at). */
const dmSent = (user, a) => (rows) => rows.some((r) => r.user_id === String(user.id) && (!a || r.aut === a.id) && r.direct_message_sent_at);
/** A run's version_numbers.tag_chain (or null). */
const chainOf = (r) => {
  const v = typeof r?.version_numbers === 'string' ? JSON.parse(r.version_numbers) : r?.version_numbers;
  return v && v.tag_chain != null ? Number(v.tag_chain) : null;
};
/** The outgoing messages of one run (by its public id). */
const outgoingOfRun = (t, runPublicId, label = 'Outgoing messages of the run') =>
  t.sql(label, `SELECT o.message_type, o.message_number, o.channel, o.status, o.reason, o.sent_at FROM app.instagram_outgoing_messages o JOIN app.automation_runs r ON r.id = o.automation_run_id WHERE r.public_id = $1 ORDER BY o.id`, [runPublicId]);
/** The stored media row (app.instagram_media) of one media id on this account, or null. */
async function mediaRow(t, mediaId, label) {
  const rows = await t.sql(
    label || `Stored media row of ${mediaId}`,
    `SELECT m.instagram_media_id, m.media_product_type, m.published_at FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id WHERE ca.provider_account_id = $1 AND m.instagram_media_id = $2`,
    [String(t.accountUserId), String(mediaId)],
  );
  return rows && rows[0] ? rows[0] : null;
}
/** PATCH an automation (save content), waiting out the 10 s state lock once. */
async function patchAutomation(t, a, body) {
  let r = await t.meepzo.call('PATCH', `${APP}/automations/${a.id}`, { body });
  for (let i = 0; i < 5 && r.status === 409 && /recently_changed|resource is busy/i.test(r.text || ''); i++) {
    await t.sleep(/recently_changed/.test(r.text || '') ? 11_000 : 2000);
    r = await t.meepzo.call('PATCH', `${APP}/automations/${a.id}`, { body });
  }
  t.expect(`PATCH "${a.name}" ${JSON.stringify(body)} → 200`, `${r.status}${r.status !== 200 ? ` ${t.meepzo.lib.brief(r)}` : ''}`, r.status === 200);
  return r;
}
/** The B11 calls to her after a call id. */
const dmCalls = (t, user, after) => dmsOf(t.calls({ user, after }));

export default [
  /* ======================= 1. each way to start ======================= */

  C(1, async (t) => {
    const kw = word();
    const a = await auto(t, { label: 'comment any', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `keyword ${kw} stands for "guide"`);
    const post = newPost(t);
    const u = t.newUser();
    const since = mark();
    const call0 = t.lastCallId();
    const c = await comment(t, u, post, kw);
    await settle(t, u, { since });
    const rs = await runs(t, u);
    expectRunOf(t, rs, u, a, { trigger_type: 'comment', comment_id: c.comment_id });
    expectStartedLog(t, await commentLogs(t, [c.comment_id]), a);
    await expectDm(t, u, call0, 'Her first DM came (B11 200)');
    const first = dmCalls(t, u, call0)[0];
    t.expect('The first B11 has recipient.comment_id = her comment id', first ? String(first.request || '').match(/"recipient":\s*\{[^}]*\}/)?.[0] || 'no recipient' : 'no B11', !!first && new RegExp(`"comment_id":\\s*"${c.comment_id}"`).test(first.request || ''));
    const run = runsOfUser(rs, u)[0];
    if (run) {
      const out = await outgoingOfRun(t, run.run);
      t.expect('Her first outgoing message row has channel private_reply', (out || []).map((o) => `${o.message_type}/${o.channel}/${o.status}`).join(', ') || 'none', !!out?.[0] && out[0].channel === 'private_reply');
    }
  }),

  C(2, async (t) => {
    const kw = word();
    const live = await auto(t, { trigger: 'live_comment', label: 'live any_live', keywords: [kw], match: 'contains', scope: 'any_live' });
    const post = await auto(t, { label: 'comment any', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `keyword ${kw} on both`);
    const L = await startLive(t);
    const p = newPost(t);
    const A = t.newUser();
    const B = t.newUser();
    const since = mark();
    const ca = await act(t, 'live_comment', { user: A, text: kw, live_id: L.id }, `Live comment "${kw}"`);
    const cb = await comment(t, B, p, kw);
    await settle(t, [A, B], { since });
    const rs = await runs(t, [A, B]);
    expectRunOf(t, rs, A, live, { trigger_type: 'live_comment' });
    expectRunOf(t, rs, B, post, { trigger_type: 'comment' });
    const logs = await commentLogs(t, [ca.comment_id, cb.comment_id]);
    t.expect(`No comment-log row of the post automation for A's Live comment`, logsText(logs), !logs?.some((l) => l.comment_id === String(ca.comment_id) && l.aut === post.id));
    t.expect(`No comment-log row of the Live automation for B's post comment`, logsText(logs), !logs?.some((l) => l.comment_id === String(cb.comment_id) && l.aut === live.id));
  }),

  C(3, async (t) => {
    const kw = word();
    const a = await auto(t, { trigger: 'story_reply', label: 'story any', keywords: [kw], match: 'contains', scope: 'any', fields: { is_public_reply_enabled: false } });
    settings(t, `keyword ${kw} stands for "sale"`);
    const story = t.story();
    const u = t.newUser();
    const since = mark();
    const call0 = t.lastCallId();
    await act(t, 'story_reply', { user: u, story_id: story.id, text: kw }, `story reply "${kw}"`);
    await settle(t, u, { since });
    const rs = await runs(t, u);
    expectRunOf(t, rs, u, a, { trigger_type: 'story_reply', story_id: story.id });
    await expectDm(t, u, call0);
    await t.sleep(3000);
    const cs = t.calls({ user: u, after: call0 });
    t.expect('Fake: one B11 DM to her', statuses(dmsOf(cs)), dmsOf(cs).length === 1);
    const b12 = t.calls({ code: 'B12', after: call0 });
    t.expect('Fake: no B12 (public reply) call', statuses(b12), b12.length === 0);
    const draft = await auto(t, { trigger: 'story_reply', label: 'story draft public reply', keywords: [word()], scope: 'any', live: false, fields: { is_public_reply_enabled: true, public_reply_texts: ['Thanks!'] } });
    const r = await goLiveRetry(t, draft.id);
    expectNotReady(t, r, 'is_public_reply_enabled', 'not_allowed');
  }),

  C(4, async (t) => {
    const kw = word();
    const a = await auto(t, { trigger: 'story_mention', label: 'story mention', keywords: [kw], scope: 'any' });
    settings(t, `keywords [${kw}] saved, not read`);
    const u = t.newUser();
    const since = mark();
    await act(t, 'story_mention', { user: u }, 'story mention (no text)');
    const ev = await settle(t, u, { since });
    const sm = evOf(ev, u).filter((e) => e.event_kind === 'story_mention');
    t.expect('The event row: story_mention, processed', evShort(evOf(ev, u)), sm.length === 1 && sm[0].status === 'processed');
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'story_mention' });
  }),

  C(5, async (t) => {
    const kw = word();
    const rep = await auto(t, { trigger: 'story_repost', label: 'story repost any', scope: 'any' });
    const key = await auto(t, { trigger: 'dm_keyword', label: 'dm keyword', keywords: [kw], match: 'contains' });
    settings(t, `dm keyword ${kw} stands for "price"`);
    const story = t.story();
    const A = t.newUser();
    const B = t.newUser();
    const since = mark();
    await rawDm(t, A, { text: kw, attachments: [{ type: 'story', payload: { url: fakeCdn(t, 'story', story.id) } }] }, `@${A.username}: story share (attachment story) with text "${kw}"`);
    await rawDm(t, B, { text: kw, attachments: [{ type: 'ig_story', payload: { url: fakeCdn(t, 'story', story.id) } }] }, `@${B.username}: story share (attachment ig_story) with text "${kw}"`);
    const ev = await settle(t, [A, B], { since });
    t.expect('Both events are kind message', evShort(ev), ev.length === 2 && ev.every((e) => e.event_kind === 'message'));
    const rs = await runs(t, [A, B]);
    for (const u of [A, B]) {
      expectRunOf(t, rs, u, rep, { trigger_type: 'story_repost' });
      expectNoRun(t, rs, u, key, `@${u.username}: no dm_keyword run`);
    }
  }),

  C(6, async (t) => {
    const a = await auto(t, { trigger: 'mention', label: 'mention draft', mentionSources: ['comment'], live: false });
    settings(t, 'mention draft (go-live must refuse)');
    const r = await goLiveRetry(t, a.id);
    expectNotReady(t, r, 'trigger_type', 'feature_not_offered');
    const now = await readAutomation(t, a);
    t.expect('GET: status stays draft', now?.status || 'no answer', now?.status === 'draft');
    newPost(t);
    const u = t.newUser();
    const call0 = t.lastCallId();
    const m = await act(t, 'mention', { user: u, where: 'comment' }, '@mention in a comment');
    const sql = `SELECT mn.source, mn.instagram_media_id, mn.instagram_comment_id, mn.mentioned_by_instagram_user_id, mn.is_text_read FROM app.instagram_mentions mn JOIN app.channel_accounts ca ON ca.id = mn.channel_account_id WHERE ca.provider_account_id = $1 AND mn.instagram_media_id = $2`;
    const params = [String(t.accountUserId), String(m.media_id)];
    await pollSql(t, sql, params, (r) => r.length > 0, { timeout: 60_000 });
    const rows = (await t.sql('Mention row (app.instagram_mentions)', sql, params)) || [];
    t.expect('app.instagram_mentions has the row', JSON.stringify(rows[0] || null), rows.length === 1);
    await t.sleep(3000);
    expectNoRun(t, await runs(t, u), u);
    await expectNoDm(t, u, call0);
  }),

  C(7, async (t) => {
    const kw = word();
    const a = await auto(t, { trigger: 'dm_keyword', label: 'dm keyword', keywords: [kw], match: 'contains' });
    settings(t, `keyword ${kw} stands for "price"`);
    const u = t.newUser();
    const since = mark();
    const call0 = t.lastCallId();
    await dm(t, u, `${kw}?`);
    await settle(t, u, { since });
    const d = await orgDay(t);
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'dm_keyword', once_key: `dm:${d}` });
    await expectDm(t, u, call0);
    const first = dmCalls(t, u, call0)[0];
    t.expect('The B11 has recipient.id = her id', first ? String(first.request || '').match(/"recipient":\s*\{[^}]*\}/)?.[0] || 'no recipient' : 'no B11', !!first && new RegExp(`"recipient":\\s*\\{\\s*"id":\\s*"${u.id}"`).test(first.request || ''));
  }),

  C(8, async (t) => {
    const a = await auto(t, { trigger: 'first_message', label: 'first message' });
    settings(t);
    const u = t.newUser();
    const since = mark();
    await dm(t, u, 'hi');
    await settle(t, u, { since });
    const c = await contactOf(t, u);
    t.expect('Her first_message_at is set', c?.first_message_at || 'null', !!c?.first_message_at);
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'first_message', once_key: 'first' });
  }),

  C(9, async (t) => {
    const a = await auto(t, { trigger: 'shared_post', label: 'shared post any', keywords: [], scope: 'any' });
    settings(t);
    const [post, reel] = newPosts(t, 2);
    const A = t.newUser();
    const B = t.newUser();
    const since = mark();
    await act(t, 'share_post', { user: A, post_id: post.id }, 'share of the post');
    await act(t, 'share_post', { user: B, post_id: reel.id, kind: 'ig_reel' }, 'share of the reel (ig_reel)');
    const ev = await settle(t, [A, B], { since });
    t.expect('Both events are kind shared_post', evShort(ev), ev.length === 2 && ev.every((e) => e.event_kind === 'shared_post'));
    const rs = await runs(t, [A, B]);
    expectRunOf(t, rs, A, a, { trigger_type: 'shared_post', media_id: post.id });
    expectRunOf(t, rs, B, a, { trigger_type: 'shared_post', media_id: reel.id });
  }),

  C(10, async (t) => {
    const q = `What is the ${word(5)}?`;
    const call0 = t.lastCallId();
    const a = await auto(t, { trigger: 'starter_question', label: 'starter', starters: [q] });
    settings(t, `question "${q}" stands for "What is the price?"`);
    const b15 = await t.waitFor(() => t.calls({ code: 'B15', after: call0 }).find((c) => String(c.request || '').includes(q)) || null, { timeout: 60_000 });
    t.expect('Fake: a B15 call holds the question', b15 ? `#${b15.id} ${b15.status}` : 'none', !!b15);
    const A = t.newUser();
    const B = t.newUser();
    let since = mark();
    await act(t, 'starter_tap', { user: A, question: q }, `tap "${q}"`);
    const evA = await settle(t, A, { since });
    t.expect('A: the event is kind ice_breaker', evShort(evA), evA.length === 1 && evA[0].event_kind === 'ice_breaker');
    const d = await orgDay(t);
    expectRunOf(t, await runs(t, A), A, a, { trigger_type: 'starter_question', once_key: `starter:${d}` });
    since = mark();
    await rawMessaging(t, B, { postback: { mid: `ti-pb-${word(8)}`, title: '', payload: `starter:${q}` } }, `@${B.username}: postback with empty title, payload starter:<question>`);
    const evB = await settle(t, B, { since });
    t.expect('B: the event is kind ice_breaker', evShort(evB), evB.length === 1 && evB[0].event_kind === 'ice_breaker');
    expectRunOf(t, await runs(t, B), B, a, { trigger_type: 'starter_question' });
  }),

  C(11, async (t) => {
    const ref = `ti_${word(6)}`;
    const a = await auto(t, { trigger: 'ref_link', label: 'ref link', ref });
    settings(t, `ref ${ref} stands for "spring"`);
    const u = t.newUser();
    const since = mark();
    await act(t, 'ref_open', { user: u, ref }, `open ig.me link ref=${ref}`);
    const ev = await settle(t, u, { since });
    t.expect('The event is kind referral', evShort(ev), ev.length === 1 && ev[0].event_kind === 'referral');
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'ref_link' });
    const c = await contactOf(t, u);
    expectFields(t, 'Her contact: came_in_via ref_link, came_in_ref = the ref', c, { came_in_via: 'ref_link', came_in_ref: ref });
  }),

  C(12, async (t) => {
    const u = t.newUser();
    await older(t, u);
    const a = await auto(t, { trigger: 'default_reply', label: 'default once a day', defaultMode: 'once_a_day' });
    settings(t, 'once_a_day');
    let since = mark();
    await dm(t, u, 'hello there');
    await settle(t, u, { since });
    const d = await orgDay(t);
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'default_reply', once_key: `default:${d}` });
    const rs = await waitRuns(t, u, dmSent(u, a), { timeout: 120_000, label: 'Her run after its DM went' });
    t.must('Her default_reply DM was sent (direct_message_sent_at)', runsText(rs), rs.some((r) => r.direct_message_sent_at));
    since = mark();
    await dm(t, u, 'ok');
    const ev = await settle(t, u, { since });
    const rs2 = await runs(t, u, 'Her runs after "ok"');
    t.expect('No new run after "ok"', runsText(rs2), runsOfUser(rs2, u).length === 1);
    t.expect('The "ok" event: ignored_reason once_per_day', evShort(ev), ev.length === 1 && ev[0].ignored_reason === 'once_per_day');
  }),

  C(13, async (t) => {
    const [px, py] = newPosts(t, 2);
    const adX = await newAd(t, px);
    const adY = await newAd(t, py);
    const one = await auto(t, { trigger: 'ad_comment', label: 'ad X', adId: adX.id, keywords: [] });
    settings(t, `ad X ${adX.id}, then any ad`);
    const A = t.newUser();
    let since = mark();
    await act(t, 'ad_comment', { user: A, ad_id: adX.id, text: 'info' }, 'comment "info" on ad X');
    await settle(t, A, { since });
    expectRunOf(t, await runs(t, A), A, one, { trigger_type: 'ad_comment' });
    await pause(t, one);
    const any = await auto(t, { trigger: 'ad_comment', label: 'any ad', adId: null, keywords: [] });
    settings(t, `ad X ${adX.id}, then any ad`);
    const B = t.newUser();
    since = mark();
    await act(t, 'ad_comment', { user: B, ad_id: adY.id, text: 'info' }, 'comment "info" on ad Y');
    await settle(t, B, { since });
    expectRunOf(t, await runs(t, B), B, any, { trigger_type: 'ad_comment' });
  }),

  C(14, async (t) => {
    const p = newPost(t);
    const adX = await newAd(t, p);
    const a = await auto(t, { trigger: 'ad_message', label: 'ad message X', adId: adX.id });
    settings(t, `ad ${adX.id}`);
    const u = t.newUser();
    const since = mark();
    await act(t, 'ref_open', { user: u, ad_id: adX.id, ref: '' }, `open the chat from ad ${adX.id}`);
    const ev = await settle(t, u, { since });
    t.expect('The event is kind referral', evShort(ev), ev.length === 1 && ev[0].event_kind === 'referral');
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'ad_message', once_key: `ad:${adX.id}` });
    const c = await contactOf(t, u);
    expectFields(t, 'Her contact: came_in_ref = the ad id', c, { came_in_ref: adX.id });
  }),

  C(15, async (t) => {
    const tag = `vip-${word(5)}`;
    const a = await auto(t, { trigger: 'tag_added', label: 'tag added', tag });
    settings(t, `tag ${tag} stands for "vip"`);
    const u = t.newUser();
    await older(t, u);
    const c0 = await contactOf(t, u, 'Her contact before the tag');
    t.must('She DMed less than 24 h ago (last_direct_message_received_at set)', c0?.last_direct_message_received_at || 'null', !!c0?.last_direct_message_received_at);
    const call0 = t.lastCallId();
    await patchContact(t, u, { add_tags: [tag] });
    await waitTagEvents(t, u, 1);
    const evs = await tagEvents(t, u);
    const ev = (evs || [])[0];
    t.expect('One tag event: added, the tag, chain_number 0, done_at set', JSON.stringify(evs || []), (evs || []).length === 1 && ev.kind === 'added' && ev.tag === tag && Number(ev.chain_number) === 0 && !!ev.done_at);
    const rs = await waitRuns(t, u, (r) => r.length >= 1);
    expectRunOf(t, rs, u, a, { trigger_type: 'tag_added', once_key: `tag:${tag}:${ev?.id}` });
    await expectDm(t, u, call0, 'One B11 DM came to her');
    await t.sleep(2000);
    const b11 = dmCalls(t, u, call0);
    t.expect('Exactly one B11 DM to her', statuses(b11), b11.length === 1);
    const firstDm = b11[0]?.id ?? Infinity;
    const hooks = t.calls({ user: u, after: call0, dir: 'webhook' }).filter((c) => c.id < firstDm);
    t.expect('No webhook was sent for the tag start (before her DM)', hooks.map((c) => `#${c.id} ${c.summary}`).join(', ') || 'none', hooks.length === 0);
  }),

  C(16, async (t) => {
    const tag = `vip-${word(5)}`;
    const a = await auto(t, { trigger: 'tag_removed', label: 'tag removed', tag });
    settings(t, `tag ${tag} stands for "vip"`);
    const u = t.newUser();
    await older(t, u);
    await patchContact(t, u, { add_tags: [tag] }, `Give her the tag ${tag} first`);
    await waitTagEvents(t, u, 1);
    await patchContact(t, u, { remove_tags: [tag] });
    await waitTagEvents(t, u, 2);
    const evs = await tagEvents(t, u);
    const rem = (evs || []).find((e) => e.kind === 'removed');
    t.expect('A tag event: removed, the tag, done_at set', JSON.stringify(evs || []), !!rem && rem.tag === tag && !!rem.done_at);
    const rs = await waitRuns(t, u, (r) => r.length >= 1);
    expectRunOf(t, rs, u, a, { trigger_type: 'tag_removed', once_key: `untag:${tag}:${rem?.id}` });
  }),

  /* ======================= 2. keywords ======================= */

  C(17, async (t) => {
    const w = word();
    const saved = w[0].toUpperCase() + w.slice(1);
    const a = await auto(t, { label: 'comment any', keywords: [saved], match: 'contains', scope: 'any' });
    settings(t, `keyword saved as "${saved}"`);
    const got = await readAutomation(t, a);
    t.expect(`GET: keywords is ["${w}"]`, JSON.stringify(got?.keywords), JSON.stringify(got?.keywords) === JSON.stringify([w]));
    const p = newPost(t);
    const u = t.newUser();
    const since = mark();
    const c = await comment(t, u, p, w.toUpperCase());
    await settle(t, u, { since });
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'comment' });
    expectStartedLog(t, await commentLogs(t, [c.comment_id]), a);
  }),

  C(18, async (t) => {
    const kw = word();
    const a = await auto(t, { label: 'comment any', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `keyword ${kw} stands for "guide"`);
    const p = newPost(t);
    const u = t.newUser();
    const since = mark();
    const c = await comment(t, u, p, `send me the ${kw} please`);
    await settle(t, u, { since });
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'comment' });
    expectStartedLog(t, await commentLogs(t, [c.comment_id]), a);
  }),

  C(19, async (t) => {
    const kw = word(3);
    const a = await auto(t, { label: 'comment any short', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `keyword ${kw} stands for "art"`);
    const p = newPost(t);
    const u = t.newUser();
    const since = mark();
    const c = await comment(t, u, p, `pa${kw}y`);
    await settle(t, u, { since });
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'comment' });
    expectStartedLog(t, await commentLogs(t, [c.comment_id]), a);
  }),

  C(20, async (t) => {
    const a = await auto(t, { label: 'comment any', keywords: [word()], match: 'contains', scope: 'any' });
    await auto(t, { trigger: 'dm_keyword', label: 'dm keyword', keywords: [word()], match: 'contains' });
    settings(t);
    const p = newPost(t);
    const A = t.newUser();
    let since = mark();
    const ca = await comment(t, A, p, 'nice post');
    await settle(t, A, { since });
    expectNoRun(t, await runs(t, A), A);
    const logs = await commentLogs(t, [ca.comment_id]);
    const mine = logs || [];
    t.expect('One comment-log row: nothing_matched, automation_id null, comment_text null', logsText(mine), mine.length === 1 && mine[0].overall_status === 'nothing_matched' && mine[0].automation_id == null && mine[0].comment_text == null);
    await pause(t, a);
    // Part 2 set-up: the account must have NO live comment automation. The lane's own base comment automation(s)
    // ("TI comment …") are paused through the normal pause route for B's comment only, then put live again right
    // after (also in the clean-up if the case stops early). No database write.
    const acct = [String(t.accountUserId)];
    const others = (await t.sql('Other live comment automations on the account (paused for part 2, put live again after)', LIVE_COMMENT_AUTOS, acct)) || [];
    const pausedOthers = [];
    const relive = async () => {
      for (const o of pausedOthers.splice(0)) {
        const r = await goLiveRetry(t, o.public_id, o.name);
        t.log(`Put live again: "${o.name}" (${o.public_id}) → ${r?.status}${r?.status === 200 ? '' : ` ${t.meepzo.lib.brief(r).slice(0, 160)} (NOT live again: tell the orchestrator)`}`);
        if (r?.status !== 200) t.note = [t.note, `The base automation "${o.name}" (${o.public_id}) could not be put live again.`].filter(Boolean).join(' ');
      }
    };
    onEnd(t, relive);
    try {
      for (const o of others) {
        pausedOthers.push(o);
        await pauseForSetup(t, o.public_id, o.name);
      }
      const left = (await t.sql('Live comment automations on the account now (none expected)', LIVE_COMMENT_AUTOS, acct)) || [];
      t.must('Setup: the account has no live comment automation', autosText(left), left.length === 0);
      const B = t.newUser();
      since = mark();
      const cb = await comment(t, B, p, 'nice post');
      await settle(t, B, { since });
      expectNoRun(t, await runs(t, B), B);
      const logsB = (await commentLogs(t, [cb.comment_id], "B's comment-log rows (none expected)")) || [];
      t.expect('No comment-log row (the account has no live comment automation)', logsText(logsB), logsB.length === 0);
    } finally {
      await relive();
    }
  }),

  C(21, async (t) => {
    const kw = word();
    const a = await auto(t, { trigger: 'dm_keyword', label: 'dm exact', keywords: [kw], match: 'exact' });
    settings(t, `exact ${kw} stands for "price"`);
    const A = t.newUser();
    const B = t.newUser();
    const since = mark();
    await dm(t, A, ` ${kw[0].toUpperCase()}${kw.slice(1)}!! `);
    await dm(t, B, `${kw} please`);
    const ev = await settle(t, [A, B], { since });
    const rs = await runs(t, [A, B]);
    expectRunOf(t, rs, A, a, { trigger_type: 'dm_keyword' });
    expectNoRun(t, rs, B);
    const eb = evOf(ev, B);
    t.expect("B's event: processed, empty ignored_reason", evShort(eb), eb.length === 1 && eb[0].status === 'processed' && !eb[0].ignored_reason);
  }),

  C(22, async (t) => {
    const k1 = word(5);
    const k2 = word(5);
    const k3 = word(4);
    const a = await auto(t, { trigger: 'dm_keyword', label: 'dm similar', keywords: [k1, k2, k3], match: 'similar' });
    settings(t, `similar [${k1}, ${k2}, ${k3}] stand for guide, price, sale`);
    const tA = oneLetterOff(k1);
    const tB = k2.slice(0, 2) + k2.slice(3);
    const tC = k1[0] + k1[2] + k1[1] + k1.slice(3);
    const tD = oneLetterOff(k3, 1);
    const [A, B, Cc, D] = [t.newUser(), t.newUser(), t.newUser(), t.newUser()];
    const since = mark();
    await dm(t, A, tA);
    await dm(t, B, tB);
    await dm(t, Cc, tC);
    await dm(t, D, tD);
    await settle(t, [A, B, Cc, D], { since });
    const rs = await runs(t, [A, B, Cc, D]);
    expectRunOf(t, rs, A, a, { trigger_type: 'dm_keyword' }, { label: `A "${tA}" (one letter changed, 5 letters): a dm_keyword run` });
    expectRunOf(t, rs, B, a, { trigger_type: 'dm_keyword' }, { label: `B "${tB}" (one letter missing): a dm_keyword run` });
    expectNoRun(t, rs, Cc, null, `C "${tC}" (two letters swapped): no run`);
    expectNoRun(t, rs, D, null, `D "${tD}" (one letter changed, 4-letter keyword): no run`);
    const kt = await keywordTest(t, a, tA);
    t.expect(`Keyword test "${tA}": match_kind close`, JSON.stringify({ is_match: kt.is_match, matched_keyword: kt.matched_keyword, match_kind: kt.match_kind }), kt.match_kind === 'close');
  }),

  C(23, async (t) => {
    const kw = word(5);
    const a = await auto(t, { label: 'comment any, mode not sent', keywords: [kw], scope: 'any' });
    settings(t, `keyword ${kw} stands for "guide"; no keyword_match in the body`);
    const got = await readAutomation(t, a);
    t.expect('GET: keyword_match is contains', got?.keyword_match || 'none', got?.keyword_match === 'contains');
    const p = newPost(t);
    const u = t.newUser();
    const since = mark();
    const typo = oneLetterOff(kw);
    const c = await comment(t, u, p, typo);
    await settle(t, u, { since });
    expectNoRun(t, await runs(t, u), u, null, `"${typo}" (one letter off): no run`);
    expectNothingMatched(t, await commentLogs(t, [c.comment_id]), c.comment_id);
  }),

  C(24, async (t) => {
    const k1 = word();
    const k2 = word(4);
    const a = await auto(t, { trigger: 'dm_keyword', label: 'dm two keywords', keywords: [k1, k2], match: 'contains' });
    settings(t, `[${k1}, ${k2}] stand for [price, cost]`);
    const u = t.newUser();
    const since = mark();
    await dm(t, u, `what's the ${k2}`);
    await settle(t, u, { since });
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'dm_keyword' });
    const r1 = await keywordTest(t, a, `what's the ${k2}`);
    t.expect(`Keyword test "what's the ${k2}": matched_keyword ${k2}`, String(r1.matched_keyword), r1.matched_keyword === k2);
    const r2 = await keywordTest(t, a, `${k2} or ${k1}`);
    t.expect(`Keyword test "${k2} or ${k1}": matched_keyword ${k1} (list order)`, String(r2.matched_keyword), r2.matched_keyword === k1);
  }),

  C(25, async (t) => {
    const w1 = word(4);
    const w2 = word(5);
    const a = await auto(t, { trigger: 'dm_keyword', label: 'dm two words', keywords: [`${w1} ${w2}`], match: 'similar' });
    settings(t, `similar "${w1} ${w2}" stands for "free guide"`);
    const A = t.newUser();
    const B = t.newUser();
    const since = mark();
    await dm(t, A, `get the ${w1} ${oneLetterOff(w2)}`);
    await dm(t, B, `${w2} ${w1}`);
    await settle(t, [A, B], { since });
    const rs = await runs(t, [A, B]);
    expectRunOf(t, rs, A, a, { trigger_type: 'dm_keyword' }, { label: 'A (words in order, one letter off): a dm_keyword run' });
    expectNoRun(t, rs, B, null, 'B (words out of order): no run');
  }),

  C(26, async (t) => {
    const [post, adPost] = newPosts(t, 2);
    const story = t.story();
    const L = await startLive(t);
    const ad = await newAd(t, adPost);
    const ac = await auto(t, { label: 'comment any, no keywords', keywords: [], scope: 'any' });
    const as = await auto(t, { trigger: 'story_reply', label: 'story any, no keywords', keywords: [], scope: 'any' });
    const ap = await auto(t, { trigger: 'shared_post', label: 'shared any, no keywords', keywords: [], scope: 'any' });
    const al = await auto(t, { trigger: 'live_comment', label: 'live any, no keywords', keywords: [], scope: 'any_live' });
    const aa = await auto(t, { trigger: 'ad_comment', label: 'any ad, no keywords', keywords: [], adId: null });
    settings(t, 'five automations with keywords []');
    for (const x of [ac, as, ap, al, aa]) t.expect(`"${x.name}": the save shows keyword_match any`, x.automation?.keyword_match || 'none', x.automation?.keyword_match === 'any');
    const [U1, U2, U3, U4, U5, U6] = [t.newUser(), t.newUser(), t.newUser(), t.newUser(), t.newUser(), t.newUser()];
    const since = mark();
    await comment(t, U1, post, 'hello');
    await act(t, 'story_reply', { user: U2, story_id: story.id, text: 'hi' }, 'story reply "hi"');
    await act(t, 'share_post', { user: U3, post_id: post.id }, 'post share');
    await act(t, 'live_comment', { user: U4, text: 'wow', live_id: L.id }, 'Live comment "wow"');
    await act(t, 'ad_comment', { user: U5, ad_id: ad.id, text: 'ok' }, 'ad comment "ok"');
    const value = { id: digitsId('18'), from: { id: String(U6.id), username: U6.username }, media: { id: String(post.id), media_product_type: post.product_type || 'FEED' }, timestamp: Math.floor(Date.now() / 1000) };
    const r = await signedPost(t, deliveryOf([entryOf(t, { changes: [changeItem('comments', value)] })]), { label: `@${U6.username}: comments change with no text (built by hand)`, user: U6 });
    t.expect('The no-text comment: meepzo-be answered 200', r.status, r.status === 200);
    await settle(t, [U1, U2, U3, U4, U5, U6], { since });
    const rs = await runs(t, [U1, U2, U3, U4, U5, U6]);
    expectRunOf(t, rs, U1, ac, { trigger_type: 'comment' });
    expectRunOf(t, rs, U2, as, { trigger_type: 'story_reply' });
    expectRunOf(t, rs, U3, ap, { trigger_type: 'shared_post' });
    expectRunOf(t, rs, U4, al, { trigger_type: 'live_comment' });
    expectRunOf(t, rs, U5, aa, { trigger_type: 'ad_comment' });
    expectRunOf(t, rs, U6, ac, { trigger_type: 'comment' }, { label: 'The comment with no text has a comment run' });
  }),

  C(27, async (t) => {
    const B = t.newUser();
    const D = t.newUser();
    await older(t, B);
    await older(t, D);
    const k = await auto(t, { trigger: 'dm_keyword', label: 'dm any', keywords: [], match: 'any' });
    const f = await auto(t, { trigger: 'first_message', label: 'first message' });
    const d = await auto(t, { trigger: 'default_reply', label: 'default once a day', defaultMode: 'once_a_day' });
    settings(t, 'dm_keyword any + first_message + default_reply');
    const A = t.newUser();
    const Cc = t.newUser();
    const since = mark();
    await dm(t, A, 'hi');
    await dm(t, B, 'anything');
    await act(t, 'attachment', { user: Cc, kind: 'image' }, 'photo');
    await act(t, 'attachment', { user: D, kind: 'image' }, 'photo');
    await settle(t, [A, B, Cc, D], { since });
    const rs = await runs(t, [A, B, Cc, D]);
    expectRunOf(t, rs, A, k, { trigger_type: 'dm_keyword' }, { label: 'New A "hi": a dm_keyword run (not first_message)' });
    expectRunOf(t, rs, B, k, { trigger_type: 'dm_keyword' }, { label: 'Older B "anything": a dm_keyword run' });
    expectRunOf(t, rs, Cc, f, { trigger_type: 'first_message' }, { label: 'New C photo: a first_message run' });
    expectRunOf(t, rs, D, d, { trigger_type: 'default_reply' }, { label: 'Older D photo: a default_reply run' });
  }),

  C(28, async (t) => {
    const a = await auto(t, { trigger: 'dm_keyword', label: 'dm emoji', keywords: ['🔥'], match: 'contains' });
    settings(t, 'keyword 🔥, contains then exact');
    const A = t.newUser();
    let since = mark();
    await dm(t, A, '🔥🔥');
    await settle(t, A, { since });
    expectRunOf(t, await runs(t, A), A, a, { trigger_type: 'dm_keyword' }, { label: 'contains: A "🔥🔥" has a dm_keyword run' });
    await patchAutomation(t, a, { keyword_match: 'exact' });
    const B = t.newUser();
    const Cc = t.newUser();
    since = mark();
    await dm(t, B, '🔥🔥');
    await dm(t, Cc, '🔥');
    await settle(t, [B, Cc], { since });
    const rs = await runs(t, [B, Cc]);
    expectNoRun(t, rs, B, null, 'exact: B "🔥🔥" has no run');
    expectNoRun(t, rs, Cc, null, 'exact: C "🔥" has no run');
  }),

  C(29, async (t) => {
    const a = await auto(t, { trigger: 'dm_keyword', label: 'dm scripts', keywords: ['precio', 'नमस्ते'], match: 'contains' });
    settings(t, 'keywords precio, नमस्ते; contains then similar');
    const A = t.newUser();
    const B = t.newUser();
    let since = mark();
    await dm(t, A, '¿cuál es el precio?');
    await dm(t, B, 'नमस्ते दोस्त');
    await settle(t, [A, B], { since });
    let rs = await runs(t, [A, B]);
    expectRunOf(t, rs, A, a, { trigger_type: 'dm_keyword' }, { label: 'contains: A (Spanish) has a run' });
    expectRunOf(t, rs, B, a, { trigger_type: 'dm_keyword' }, { label: 'contains: B (Hindi) has a run' });
    await patchAutomation(t, a, { keyword_match: 'similar' });
    const Cc = t.newUser();
    const D = t.newUser();
    since = mark();
    await dm(t, Cc, 'precia');
    await dm(t, D, 'hola,precia!');
    await settle(t, [Cc, D], { since });
    rs = await runs(t, [Cc, D]);
    expectRunOf(t, rs, Cc, a, { trigger_type: 'dm_keyword' }, { label: 'similar: C "precia" has a run' });
    expectRunOf(t, rs, D, a, { trigger_type: 'dm_keyword' }, { label: 'similar: D "hola,precia!" has a run' });
  }),

  C(30, async (t) => {
    const B = t.newUser();
    await older(t, B);
    const k = await auto(t, { trigger: 'dm_keyword', label: 'dm any', keywords: [], match: 'any' });
    const f = await auto(t, { trigger: 'first_message', label: 'first message' });
    const d = await auto(t, { trigger: 'default_reply', label: 'default once a day', defaultMode: 'once_a_day' });
    settings(t, 'dm_keyword any + first_message + default_reply');
    const A = t.newUser();
    const since = mark();
    await act(t, 'attachment', { user: A, kind: 'image' }, 'photo, no text');
    await act(t, 'attachment', { user: B, kind: 'image' }, 'photo, no text');
    await settle(t, [A, B], { since });
    const rs = await runs(t, [A, B]);
    expectRunOf(t, rs, A, f, { trigger_type: 'first_message' }, { label: 'New A photo: a first_message run' });
    expectRunOf(t, rs, B, d, { trigger_type: 'default_reply' }, { label: 'Older B photo: a default_reply run' });
    expectNoRun(t, rs, A, k, 'A: no dm_keyword run');
    expectNoRun(t, rs, B, k, 'B: no dm_keyword run');
  }),

  /* ======================= 3. which post / Live / ad / story ======================= */

  C(31, async (t) => {
    const kw = word();
    const [pA, pB] = newPosts(t, 2);
    const a = await auto(t, { label: 'comment on post A', keywords: [kw], match: 'contains', post: pA });
    settings(t, `post A ${pA.id}, keyword ${kw}`);
    const U1 = t.newUser();
    const U2 = t.newUser();
    let since = mark();
    const c1 = await comment(t, U1, pB, kw);
    await settle(t, U1, { since });
    expectNoRun(t, await runs(t, U1), U1, null, 'Keyword on post B: no run');
    expectNothingMatched(t, await commentLogs(t, [c1.comment_id]), c1.comment_id);
    since = mark();
    await comment(t, U2, pA, kw);
    await settle(t, U2, { since });
    expectRunOf(t, await runs(t, U2), U2, a, { trigger_type: 'comment', media_id: pA.id }, { label: 'Keyword on post A: a comment run' });
  }),

  C(32, async (t) => {
    const kw = word();
    const a = await auto(t, { label: 'comment any', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `keyword ${kw}`);
    const [pA, pB] = newPosts(t, 2);
    const U1 = t.newUser();
    const U2 = t.newUser();
    const since = mark();
    await comment(t, U1, pA, kw);
    await comment(t, U2, pB, kw);
    await settle(t, [U1, U2], { since });
    const rs = await runs(t, [U1, U2]);
    expectRunOf(t, rs, U1, a, { trigger_type: 'comment', media_id: pA.id });
    expectRunOf(t, rs, U2, a, { trigger_type: 'comment', media_id: pB.id });
  }),

  C(33, async (t) => {
    const kw = word();
    const OLD = newPost(t);
    await t.sleep(1500);
    const a = await auto(t, { label: 'comment next post', keywords: [kw], match: 'contains', scope: 'next' });
    settings(t, `next post, keyword ${kw}`);
    let row = await automationRow(t, a, 'The automation after go-live');
    t.expect('next_post_status waiting, target_starts_at set at go-live', `${row?.next_post_status} · starts ${row?.target_starts_at} · live ${row?.published_at}`, row?.next_post_status === 'waiting' && !!row?.target_starts_at && Math.abs(new Date(row.target_starts_at) - new Date(row.published_at || row.target_starts_at)) < 5000);
    const [U1, U2, U3] = [t.newUser(), t.newUser(), t.newUser()];
    let since = mark();
    await comment(t, U1, OLD, kw);
    await settle(t, U1, { since });
    expectNoRun(t, await runs(t, U1), U1, null, 'Comment on OLD (before go-live): no run');
    row = await automationRow(t, a, 'The automation after the OLD comment');
    t.expect('Still waiting', row?.next_post_status || 'none', row?.next_post_status === 'waiting');
    await t.sleep(1500);
    const NEW = newPost(t);
    since = mark();
    await comment(t, U2, NEW, kw);
    await settle(t, U2, { since });
    row = await automationRow(t, a, 'The automation after the NEW comment');
    expectFields(t, 'Linked to NEW', row, { next_post_status: 'linked', target_instagram_media_id: NEW.id });
    expectRunOf(t, await runs(t, U2), U2, a, { trigger_type: 'comment', media_id: NEW.id });
    await t.sleep(1500);
    const NEW2 = newPost(t);
    since = mark();
    await comment(t, U3, NEW2, kw);
    await settle(t, U3, { since });
    expectNoRun(t, await runs(t, U3), U3, null, 'Comment on NEW2: no run');
    row = await automationRow(t, a, 'The automation after the NEW2 comment');
    expectFields(t, 'The link stays on NEW', row, { next_post_status: 'linked', target_instagram_media_id: NEW.id });
  }),

  C(34, async (t) => {
    const kw = word();
    const a = await auto(t, { label: 'comment next post', keywords: [kw], match: 'contains', scope: 'next' });
    await t.sleep(1500);
    const N = newPost(t);
    await auto(t, { label: 'draft on post N', keywords: [word()], post: N, live: false });
    settings(t, `next post (waiting) + a draft targeting post N ${N.id}`);
    const u = t.newUser();
    const since = mark();
    await comment(t, u, N, kw);
    await settle(t, u, { since });
    const row = await automationRow(t, a, 'The next-post automation after the comment');
    expectFields(t, 'Not linked: still waiting, no target', row, { next_post_status: 'waiting', target_instagram_media_id: null });
    expectNoRun(t, await runs(t, u), u);
  }),

  C(35, async (t) => {
    const kw = word();
    onEnd(t, () => t.clock(0));
    const [P_start, P_in, P_old] = newPosts(t, 3);
    await t.age('post', P_start.id, 3);
    await t.age('post', P_in.id, 2);
    await t.age('post', P_old.id, 10);
    const startMs = Math.floor(t.ctx.post(P_start.id).created_at / 1000) * 1000;
    const T = Math.ceil((Date.now() + 65 * MIN) / 1000) * 1000;
    const a = await auto(t, { label: 'comment between', keywords: [kw], match: 'contains', scope: 'between', startsAt: startMs, endsAt: T });
    settings(t, `between ${new Date(startMs).toISOString()} and ${new Date(T).toISOString()}`);
    const [U1, U2, U3, U4, U5, U6] = [t.newUser(), t.newUser(), t.newUser(), t.newUser(), t.newUser(), t.newUser()];
    let since = mark();
    await comment(t, U1, P_start, kw);
    await comment(t, U2, P_in, kw);
    const c3 = await comment(t, U3, P_old, kw);
    await settle(t, [U1, U2, U3], { since });
    let rs = await runs(t, [U1, U2, U3]);
    expectRunOf(t, rs, U1, a, { trigger_type: 'comment', media_id: P_start.id }, { label: 'P_start (the start second): a run' });
    expectRunOf(t, rs, U2, a, { trigger_type: 'comment', media_id: P_in.id }, { label: 'P_in (2 days old): a run' });
    expectNoRun(t, rs, U3, null, 'P_old (10 days old): no run');
    expectNothingMatched(t, await commentLogs(t, [c3.comment_id]), c3.comment_id);
    await t.clock(T - Date.now());
    const [P_T] = newPosts(t, 1);
    await t.clock(T + 1000 - Date.now());
    const [P_past] = newPosts(t, 1);
    await t.clock(0);
    const tT = Math.floor(t.ctx.post(P_T.id).created_at / 1000) * 1000;
    const tP = Math.floor(t.ctx.post(P_past.id).created_at / 1000) * 1000;
    t.must('The fake made one post at T and one 1 s past T (Graph time, whole seconds)', `${new Date(tT).toISOString()} · ${new Date(tP).toISOString()}`, tT === T && tP === T + 1000);
    since = mark();
    await comment(t, U4, P_T, kw);
    await comment(t, U5, P_past, kw);
    await settle(t, [U4, U5], { since });
    rs = await runs(t, [U4, U5]);
    expectRunOf(t, rs, U4, a, { trigger_type: 'comment', media_id: P_T.id }, { label: 'The post at T (the end second): a run' });
    expectNoRun(t, rs, U5, null, 'The post 1 s past T: no run');
    const call0 = t.lastCallId();
    t.setSwitch('down', { target: 'B9', times: 5 });
    const P_new = newPost(t);
    since = mark();
    await comment(t, U6, P_new, kw);
    await settle(t, U6, { since });
    t.clearSwitches();
    const b9 = t.calls({ code: 'B9', after: call0 });
    t.expect('Fake: meepzo-be read the new post (B9) and got the 500', statuses(b9), b9.some((c) => c.status === 500));
    expectNoRun(t, await runs(t, U6), U6, null, 'Post time unknown (B9 down): no run');
  }),

  C(36, async (t) => {
    const kw = word();
    const P = newPost(t);
    await t.age('post', P.id, 2);
    const O = newPost(t);
    await t.age('post', O.id, 5);
    const U0 = t.newUser();
    let since = mark();
    await comment(t, U0, P, plain('nice'));
    await settle(t, U0, { since, label: 'A first comment on P (meepzo-be stores P)' });
    await pollSql(t, `SELECT 1 FROM app.instagram_media m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id WHERE ca.provider_account_id = $1 AND m.instagram_media_id = $2`, [String(t.accountUserId), String(P.id)], (r) => r.length > 0, { timeout: 30_000 });
    const stored = await mediaRow(t, P.id, 'P is stored (app.instagram_media)');
    t.must('P is stored in app.instagram_media', JSON.stringify(stored), !!stored);
    const a = await auto(t, { label: 'comment from post P on', keywords: [kw], match: 'contains', scope: 'from_post', post: P });
    settings(t, `from post P ${P.id} on`);
    const row = await automationRow(t, a, 'The automation (target_starts_at filled from P)');
    t.expect("target_starts_at = P's published_at", `${row?.target_starts_at} · P ${stored?.published_at}`, !!row?.target_starts_at && new Date(row.target_starts_at).getTime() === new Date(stored?.published_at).getTime());
    const N = newPost(t);
    const [U1, U2, U3] = [t.newUser(), t.newUser(), t.newUser()];
    since = mark();
    await comment(t, U1, P, kw);
    await comment(t, U2, N, kw);
    const c3 = await comment(t, U3, O, kw);
    await settle(t, [U1, U2, U3], { since });
    const rs = await runs(t, [U1, U2, U3]);
    expectRunOf(t, rs, U1, a, { trigger_type: 'comment', media_id: P.id }, { label: 'P: a comment run' });
    expectRunOf(t, rs, U2, a, { trigger_type: 'comment', media_id: N.id }, { label: 'N (newer): a comment run' });
    expectNoRun(t, rs, U3, null, 'O (older): no run');
    expectNothingMatched(t, await commentLogs(t, [c3.comment_id]), c3.comment_id);
  }),

  C(37, async (t) => {
    const kw = word();
    const posts = newPosts(t, 3);
    t.log(`posts: ${posts.map((p) => `${p.id} ${p.media_type}/${p.product_type}`).join(', ')}`);
    const spec = [];
    for (const p of posts) spec.push(await auto(t, { label: `comment on ${p.media_type}`, keywords: [kw], match: 'contains', post: p }));
    settings(t, `three specific automations (IMAGE, VIDEO/REELS, CAROUSEL_ALBUM), then one any; keyword ${kw}`);
    const first = posts.map(() => t.newUser());
    let since = mark();
    for (let i = 0; i < 3; i++) await comment(t, first[i], posts[i], kw);
    await settle(t, first, { since });
    let rs = await runs(t, first);
    for (let i = 0; i < 3; i++) expectRunOf(t, rs, first[i], spec[i], { trigger_type: 'comment', media_id: posts[i].id }, { label: `${posts[i].media_type}: a run of its post's automation` });
    for (const a of spec) await pause(t, a);
    const any = await auto(t, { label: 'comment any', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `three specific automations (IMAGE, VIDEO/REELS, CAROUSEL_ALBUM), then one any; keyword ${kw}`);
    const second = posts.map(() => t.newUser());
    since = mark();
    for (let i = 0; i < 3; i++) await comment(t, second[i], posts[i], kw);
    await settle(t, second, { since });
    rs = await runs(t, second);
    for (let i = 0; i < 3; i++) expectRunOf(t, rs, second[i], any, { trigger_type: 'comment', media_id: posts[i].id }, { label: `${posts[i].media_type}: a run of the any-post automation` });
  }, { timeoutMs: 12 * MIN }),

  C(38, async (t) => {
    const kw = word();
    const a = await auto(t, { trigger: 'live_comment', label: 'next Live', keywords: [kw], match: 'contains', scope: 'next_live' });
    settings(t, `next Live, keyword ${kw}`);
    let row = await automationRow(t, a, 'The automation after go-live');
    t.expect('After go-live: waiting', row?.next_post_status || 'none', row?.next_post_status === 'waiting');
    await t.sleep(1500);
    const L1 = await startLive(t, 'Live 1');
    const A = t.newUser();
    let since = mark();
    await act(t, 'live_comment', { user: A, text: kw, live_id: L1.id }, `Live 1 comment "${kw}"`);
    await settle(t, A, { since });
    row = await automationRow(t, a, 'The automation after the Live 1 comment');
    expectFields(t, 'Linked to Live 1', row, { next_post_status: 'linked', target_instagram_media_id: L1.id });
    expectRunOf(t, await runs(t, A), A, a, { trigger_type: 'live_comment' });
    await t.fakeApi('POST', '/test/live', { on: false });
    const L2 = await startLive(t, 'Live 2');
    t.must('Live 2 is a new Live', `${L1.id} → ${L2.id}`, L2.id !== L1.id);
    const B = t.newUser();
    since = mark();
    await act(t, 'live_comment', { user: B, text: kw, live_id: L2.id }, `Live 2 comment "${kw}"`);
    await settle(t, B, { since });
    expectNoRun(t, await runs(t, B), B, null, 'Live 2 comment: no run');
  }),

  C(39, async (t) => {
    const kw = word();
    const P = newPost(t);
    const ad = await newAd(t, P);
    const a = await auto(t, { label: 'comment on post P', keywords: [kw], match: 'contains', post: P });
    settings(t, `post P ${P.id} (boosted as ad ${ad.id}), keyword ${kw}`);
    const u = t.newUser();
    const since = mark();
    await act(t, 'ad_comment', { user: u, ad_id: ad.id, text: kw }, `ad comment "${kw}" (original_media_id P)`);
    await settle(t, u, { since });
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'comment' }, { label: "Her run comes from the post's automation, trigger_type comment" });
  }),

  C(40, async (t) => {
    const P = newPost(t);
    const ad = await newAd(t, P);
    const cX = await auto(t, { trigger: 'ad_comment', label: 'ad comment X', adId: ad.id, keywords: [] });
    const cAny = await auto(t, { trigger: 'ad_comment', label: 'ad comment any', adId: null, keywords: [] });
    const mX = await auto(t, { trigger: 'ad_message', label: 'ad message X', adId: ad.id });
    await auto(t, { trigger: 'ad_message', label: 'ad message any', adId: null });
    settings(t, `ad X ${ad.id} vs any ad (made live later)`);
    const A = t.newUser();
    const B = t.newUser();
    let since = mark();
    const ca = await act(t, 'ad_comment', { user: A, ad_id: ad.id, text: 'hello' }, 'comment on ad X');
    await settle(t, A, { since });
    expectRunOf(t, await runs(t, A), A, cX, { trigger_type: 'ad_comment' }, { label: 'A: the run comes from the ad X automation' });
    const logs = await commentLogs(t, [ca.comment_id]);
    const other = logsOf(logs, cAny);
    t.expect('The any-ad automation: comment log ignored, comment_already_answered', logsText(logs), other.length === 1 && other[0].overall_status === 'ignored' && other[0].ignored_reason === 'comment_already_answered');
    since = mark();
    await act(t, 'ref_open', { user: B, ad_id: ad.id, ref: '' }, 'open the chat from ad X');
    await settle(t, B, { since });
    expectRunOf(t, await runs(t, B), B, mX, { trigger_type: 'ad_message' }, { label: 'B: the ad_message run comes from the ad X automation' });
  }),

  C(41, async (t) => {
    const S = t.story({ name: 'Story S' });
    const T = t.story({ name: 'Story T' });
    const a = await auto(t, { trigger: 'story_reply', label: 'story S', keywords: [], story: S });
    settings(t, `story S ${S.id}, then any story`);
    const [A, B, Cc] = [t.newUser(), t.newUser(), t.newUser()];
    let since = mark();
    await act(t, 'story_reply', { user: A, story_id: S.id, text: 'hi' }, 'reply "hi" to S');
    await settle(t, A, { since });
    expectRunOf(t, await runs(t, A), A, a, { trigger_type: 'story_reply' }, { label: 'Reply to S: a story_reply run' });
    since = mark();
    await act(t, 'story_reply', { user: B, story_id: T.id, text: 'hi' }, 'reply "hi" to T');
    await settle(t, B, { since });
    expectNoRun(t, await runs(t, B), B, null, 'Reply to T: no run');
    const any = await auto(t, { trigger: 'story_reply', label: 'story any', keywords: [], scope: 'any' });
    settings(t, `story S ${S.id}, then any story`);
    since = mark();
    await act(t, 'story_reply', { user: Cc, story_id: T.id, text: 'hi' }, 'reply "hi" to T');
    await settle(t, Cc, { since });
    expectRunOf(t, await runs(t, Cc), Cc, any, { trigger_type: 'story_reply' }, { label: 'Reply to T with an any automation live: its run' });
  }),

  C(42, async (t) => {
    const startsAt = Date.now() - 2 * DAY;
    const endsAt = Date.now() + 2 * HOUR;
    const a = await auto(t, { trigger: 'story_reply', label: 'story between', keywords: [], scope: 'between', startsAt, endsAt });
    settings(t, 'stories between 2 days ago and 2 h from now; S1 stored by the story picker (GET …/stories reads it from Meta and stores it), S2 posted after');
    const S1 = t.story({ name: 'Story S1' });
    // Setup: meepzo-be stores each story its story picker (route 14, GET …/stories with the owner token) reads from
    // Meta, with Meta's time. The picker answer is cached 60 s by (account, limit, after): a limit no earlier call
    // used reads Meta now (and again after 61 s if S1 is still not in the answer).
    const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
    const picker = async (limit) => {
      const r = await t.meepzo.call('GET', `${APP}/social/instagram/accounts/${cha}/stories?limit=${limit}`);
      const ids = (r.json?.data || []).map((x) => String(x.instagram_story_id ?? x.id ?? ''));
      t.log(`Setup: GET …/stories?limit=${limit} → ${r.status}, ${ids.length} stor${ids.length === 1 ? 'y' : 'ies'}${ids.includes(String(S1.id)) ? ' (S1 in it)' : ' (S1 not in it)'}`);
      return { r, hasS1: ids.includes(String(S1.id)) };
    };
    // S1 is the newest story (the fake lists newest first), so it is on the first page. 26–49: not the default 25.
    const lim1 = 26 + (Date.now() % 23);
    let pk = await picker(lim1);
    if (pk.r.status === 200 && !pk.hasS1) {
      t.log('Setup: S1 not in the picker answer (an earlier cached answer?) — waiting 61 s for the 60 s cache, then asking again');
      await t.sleep(61_000);
      pk = await picker(lim1);
    }
    t.must('Setup: the story picker answers (GET …/stories → 200)', `${pk.r.status} ${pk.r.status === 200 ? '' : (pk.r.text || '').slice(0, 200)}`, pk.r.status === 200);
    let s1row = null;
    for (let i = 0; i < 10 && !s1row; i++) {
      s1row = await mediaRow(t, S1.id, i === 9 ? 'S1 in app.instagram_media (after the story picker)' : undefined);
      if (!s1row) await t.sleep(1000);
    }
    if (!s1row) s1row = await mediaRow(t, S1.id, 'S1 in app.instagram_media (after the story picker)');
    t.must('Setup: S1 has a row in app.instagram_media (published_at inside the dates)', JSON.stringify(s1row), !!s1row && Date.parse(s1row.published_at) >= startsAt && Date.parse(s1row.published_at) <= endsAt);
    const S2 = t.story({ name: 'Story S2' });
    const s2pre = await mediaRow(t, S2.id, 'S2 in app.instagram_media before the replies (expected none)');
    t.must('Setup: S2 has no row in app.instagram_media', JSON.stringify(s2pre), !s2pre);
    const A = t.newUser();
    const B = t.newUser();
    const since = mark();
    await act(t, 'story_reply', { user: A, story_id: S1.id, text: 'hi' }, 'reply "hi" to S1 (stored, inside the dates)');
    await act(t, 'story_reply', { user: B, story_id: S2.id, text: 'hi' }, 'reply "hi" to S2 (not stored)');
    await settle(t, [A, B], { since });
    await t.sleep(5000);
    expectRunOf(t, await runs(t, A), A, a, { trigger_type: 'story_reply' }, { label: 'Reply to a stored story inside the dates: a story_reply run' });
    const s2row = await mediaRow(t, S2.id, 'S2 in app.instagram_media (expected none)');
    t.expect('S2 has no row in app.instagram_media', JSON.stringify(s2row), !s2row);
    expectNoRun(t, await runs(t, B), B, a, 'Reply to a story not stored: no run');
  }),

  C(43, async (t) => {
    const a = await auto(t, { trigger: 'story_reply', label: 'story any', keywords: [], scope: 'any' });
    settings(t);
    const S = t.story();
    await t.age('story', S.id, 30);
    const u = t.newUser();
    const since = mark();
    await act(t, 'story_reply', { user: u, story_id: S.id, text: 'hi' }, 'reply "hi" to a 30 h old story');
    await settle(t, u, { since });
    expectRunOf(t, await runs(t, u), u, a, { trigger_type: 'story_reply' });
  }),

  C(44, async (t) => {
    await auto(t, { trigger: 'first_message', label: 'first message' });
    await auto(t, { trigger: 'default_reply', label: 'default once a day', defaultMode: 'once_a_day' });
    settings(t, 'only first_message + default_reply live');
    const story = t.story();
    const post = newPost(t);
    const [A, B, Cc, D] = [t.newUser(), t.newUser(), t.newUser(), t.newUser()];
    let since = mark();
    await act(t, 'story_reply', { user: A, story_id: story.id, text: 'hi' }, 'story reply "hi"');
    await act(t, 'story_mention', { user: B }, 'story mention');
    await act(t, 'share_post', { user: Cc, post_id: post.id }, 'post share');
    const ev = await settle(t, [A, B, Cc], { since });
    const rs = await runs(t, [A, B, Cc]);
    for (const u of [A, B, Cc]) expectNoRun(t, rs, u);
    t.expect('The three events: processed, empty ignored_reason', evShort(ev), ev.length === 3 && ev.every((e) => e.status === 'processed' && !e.ignored_reason));
    since = mark();
    await dm(t, D, 'hi');
    await settle(t, D, { since });
    const rd = await runs(t, D);
    t.expect('New D "hi": a first_message run', runsText(rd), runsOfUser(rd, D).length === 1 && rd[0].trigger_type === 'first_message');
  }),

  /* ======================= 4. which comment is taken ======================= */

  C(45, async (t) => {
    const kw = word();
    const a = await auto(t, { label: 'comment any', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `keyword ${kw}`);
    const P = newPost(t);
    const X = t.newUser();
    let since = mark();
    const top = await comment(t, X, P, 'nice');
    await settle(t, X, { since });
    const { cha } = await accountSwitch(t, { is_comment_reply_trigger_enabled: false });
    const A = t.newUser();
    const call0 = t.lastCallId();
    since = mark();
    const ra = await act(t, 'comment_reply', { user: A, parent_comment_id: top.comment_id, text: kw }, `reply "${kw}" under X's comment`);
    const ev = await settle(t, A, { since });
    expectNoRun(t, await runs(t, A), A, null, 'Switch off: no run');
    const logs = await commentLogs(t, [ra.comment_id]);
    t.expect('Comment log: ignored, thread_reply_off', logsText(logs), (logs || []).length >= 1 && logs.every((l) => l.overall_status === 'ignored' && l.ignored_reason === 'thread_reply_off'));
    t.expect('The event: ignored_reason thread_reply_off', evShort(ev), ev.length === 1 && ev[0].ignored_reason === 'thread_reply_off');
    await expectNoDm(t, A, call0, 'No B11 for A');
    await setAccountSwitch(t, cha, { is_comment_reply_trigger_enabled: true });
    const B = t.newUser();
    since = mark();
    await act(t, 'comment_reply', { user: B, parent_comment_id: top.comment_id, text: kw }, `reply "${kw}" under X's comment`);
    await settle(t, B, { since });
    expectRunOf(t, await runs(t, B), B, a, { trigger_type: 'comment' }, { label: 'Switch on: a comment run' });
  }),

  C(46, async (t) => {
    const kw = word();
    const a = await auto(t, { label: 'comment any + public reply', keywords: [kw], match: 'contains', scope: 'any', publicReply: [`Sent you the ${kw}!`], likePerson: false });
    settings(t, `keyword ${kw}; the public reply holds the keyword`);
    const P = newPost(t);
    const u = t.newUser();
    const call0 = t.lastCallId();
    const since = mark();
    const c = await comment(t, u, P, kw);
    await settle(t, u, { since });
    await expectDm(t, u, call0, 'Her DM went (B11 200)');
    const b12 = await t.waitFor(() => t.calls({ code: 'B12', after: call0 }).find((x) => x.status === 200) || null, { timeout: 120_000 });
    t.must('The public reply went (B12 200)', b12 ? `#${b12.id} ${b12.status}` : 'none', !!b12);
    const reply = t.ctx.db.prepare('SELECT id FROM comments WHERE parent_comment_id = ? AND user_id IS NULL ORDER BY created_at DESC LIMIT 1').get(String(c.comment_id));
    t.must('The fake has the public reply comment', reply?.id || 'none', !!reply);
    const echo = await t.waitFor(() => t.calls({ after: call0, dir: 'webhook' }).find((x) => /echo of our public reply/.test(x.summary || '')) || null, { timeout: 30_000 });
    t.must('The fake sent the reply back as a comments change from the account (its echo)', echo ? `#${echo.id} ${echo.status}` : 'none', !!echo);
    const sql = `SELECT e.event_kind, e.event_key, e.status, e.skip_reason, e.ignored_reason FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.event_key LIKE $2 ORDER BY e.id`;
    const params = [String(t.accountUserId), `%${reply.id}`];
    await pollSql(t, sql, params, (r) => r.length > 0 && r.every((e) => ['processed', 'skipped', 'failed'].includes(e.status)), { timeout: 30_000 });
    const rows = (await t.sql("The echo's event row", sql, params)) || [];
    t.expect('Echo event: skipped, own_comment', evShort(rows), rows.length === 1 && rows[0].status === 'skipped' && rows[0].skip_reason === 'own_comment');
    const rs = await runs(t, u);
    t.expect('No second run', runsText(rs), runsOfUser(rs, u).length === 1);
    const logs = await commentLogs(t, [reply.id], "Comment-log rows of the reply's comment id");
    t.expect("No comment-log row for the reply's comment id", logsText(logs), (logs || []).length === 0);
  }),

  C(47, async (t) => {
    const kw = word();
    const P = newPost(t);
    const S = await auto(t, { label: 'S: comment on post P', keywords: [kw], match: 'contains', post: P });
    const A = await auto(t, { label: 'A: comment any (newer)', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `specific P ${P.id} vs any, keyword ${kw}`);
    const u = t.newUser();
    const since = mark();
    const c = await comment(t, u, P, kw);
    await settle(t, u, { since });
    expectRunOf(t, await runs(t, u), u, S, { trigger_type: 'comment' }, { label: 'Her run comes from S' });
    const logs = await commentLogs(t, [c.comment_id]);
    expectStartedLog(t, logs, S, "S's comment log: started");
    const la = logsOf(logs, A);
    t.expect("A's comment log: ignored, comment_already_answered", logsText(logs), la.length === 1 && la[0].overall_status === 'ignored' && la[0].ignored_reason === 'comment_already_answered');
  }),

  C(48, async (t) => {
    const kw = word();
    const P = newPost(t);
    const K = await auto(t, { label: 'K: any, keyword', keywords: [kw], match: 'contains', scope: 'any' });
    const N = await auto(t, { label: 'N: any, no keyword (newer)', keywords: [], scope: 'any' });
    settings(t, `K [${kw}] vs N [] vs K2 [${kw}]`);
    const [U1, U2, U3] = [t.newUser(), t.newUser(), t.newUser()];
    let since = mark();
    const c1 = await comment(t, U1, P, kw);
    await settle(t, U1, { since });
    expectRunOf(t, await runs(t, U1), U1, K, { trigger_type: 'comment' }, { label: 'User 1: the run comes from K (keyword first)' });
    const l1 = logsOf(await commentLogs(t, [c1.comment_id]), N);
    t.expect('N logs comment_already_answered', logsText(l1), l1.length === 1 && l1[0].ignored_reason === 'comment_already_answered');
    await pause(t, N);
    const K2 = await auto(t, { label: 'K2: any, keyword (newer)', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `K [${kw}] vs N [] vs K2 [${kw}]`);
    since = mark();
    await comment(t, U2, P, kw);
    await settle(t, U2, { since });
    expectRunOf(t, await runs(t, U2), U2, K2, { trigger_type: 'comment' }, { label: 'User 2: the run comes from K2 (newest go-live)' });
    const before = await automationRow(t, K, 'K before the re-go-live');
    await pause(t, K);
    await t.sleep(11_000);
    const r = await goLiveRetry(t, K.id);
    t.expect('K goes live again (200)', `${r.status}${r.status !== 200 ? ` ${t.meepzo.lib.brief(r)}` : ''}`, r.status === 200);
    const after = await automationRow(t, K, 'K after the re-go-live');
    t.expect("K's published_at moved to now", `${before?.published_at} → ${after?.published_at}`, !!after?.published_at && new Date(after.published_at) > new Date(before?.published_at || 0) && Date.now() - new Date(after.published_at) < 2 * MIN);
    since = mark();
    await comment(t, U3, P, kw);
    await settle(t, U3, { since });
    expectRunOf(t, await runs(t, U3), U3, K, { trigger_type: 'comment' }, { label: 'User 3: the run comes from K again' });
  }),

  C(49, async (t) => {
    const kw = word(5);
    const story = t.story();
    const Ca = await auto(t, { label: 'C: comment any + also dm, story', keywords: [kw], match: 'any', scope: 'any', alsoStartFrom: ['dm', 'story_reply'] });
    settings(t, `keyword ${kw} stands for "guide"`);
    const [A, B, D, E] = [t.newUser(), t.newUser(), t.newUser(), t.newUser()];
    let since = mark();
    await dm(t, A, kw);
    await act(t, 'story_reply', { user: B, story_id: story.id, text: kw }, `reply "${kw}" to the story`);
    await dm(t, D, oneLetterOff(kw));
    await settle(t, [A, B, D], { since });
    const rs = await runs(t, [A, B, D]);
    expectRunOf(t, rs, A, Ca, { trigger_type: 'dm_keyword' }, { label: 'A DM: a run of C, trigger_type dm_keyword' });
    expectRunOf(t, rs, B, Ca, { trigger_type: 'story_reply' }, { label: 'B story reply: a run of C, trigger_type story_reply' });
    expectNoRun(t, rs, D, Ca, 'D DM one letter off: no run of C (matched as written, even under any)');
    const D2 = await auto(t, { trigger: 'dm_keyword', label: 'D2: dm keyword', keywords: [kw], match: 'contains' });
    settings(t, `keyword ${kw} stands for "guide"`);
    since = mark();
    await dm(t, E, kw);
    await settle(t, E, { since });
    expectRunOf(t, await runs(t, E), E, D2, { trigger_type: 'dm_keyword' }, { label: 'E DM: the run comes from D2 (its own way first)' });
    const copy = await auto(t, { label: 'C copy without keywords', keywords: [], match: 'any', scope: 'any', alsoStartFrom: ['dm', 'story_reply'], live: false });
    const r = await goLiveRetry(t, copy.id);
    expectNotReady(t, r, 'keywords', 'missing');
  }),

  C(50, async (t) => {
    const kw = word();
    const S = t.story();
    const SP = await auto(t, { trigger: 'story_reply', label: 'SP: story S', keywords: [], story: S });
    await auto(t, { trigger: 'story_reply', label: 'story any', keywords: [], scope: 'any' });
    await auto(t, { label: 'comment + also story_reply (newest)', keywords: [kw], match: 'contains', scope: 'any', alsoStartFrom: ['story_reply'] });
    settings(t, `story S ${S.id}; keyword ${kw}`);
    const u = t.newUser();
    const since = mark();
    await act(t, 'story_reply', { user: u, story_id: S.id, text: kw }, `reply "${kw}" to S`);
    await settle(t, u, { since });
    expectRunOf(t, await runs(t, u), u, SP, { trigger_type: 'story_reply' }, { label: 'Her run comes from SP (specific)' });
  }),

  /* ======================= 5. DMs: keyword, first, default ======================= */

  C(51, async (t) => {
    const kw = word();
    const u = t.newUser();
    await older(t, u);
    const d = await auto(t, { trigger: 'default_reply', label: 'default once a day', defaultMode: 'once_a_day' });
    const k = await auto(t, { trigger: 'dm_keyword', label: 'dm keyword', keywords: [kw], match: 'contains' });
    settings(t, `default_reply + dm_keyword ${kw} (stands for "price")`);
    const since = mark();
    await dm(t, u, kw);
    await settle(t, u, { since });
    const rs = await runs(t, u);
    expectRunOf(t, rs, u, k, { trigger_type: 'dm_keyword' });
    expectNoRun(t, rs, u, d, 'No default_reply run');
  }),

  C(52, async (t) => {
    const A = t.newUser();
    await older(t, A);
    const d = await auto(t, { trigger: 'default_reply', label: 'default once a day', defaultMode: 'once_a_day' });
    const f = await auto(t, { trigger: 'first_message', label: 'first message' });
    settings(t, 'default_reply + first_message');
    let since = mark();
    await act(t, 'owner_dm', { user: A, text: 'hey' }, 'the owner types "hey" to A by hand');
    await settle(t, A, { since, kinds: ['echo'], label: "The owner's echo to A (settled)" });
    since = mark();
    await dm(t, A, 'hello');
    await settle(t, A, { since });
    expectNoRun(t, await runs(t, A), A, null, 'A "hello" while the owner chats: no run');
    const B = t.newUser();
    since = mark();
    await act(t, 'owner_dm', { user: B, text: 'hey' }, 'the owner types "hey" to B by hand');
    await settle(t, B, { since, kinds: ['echo'], label: "The owner's echo to B (settled)" });
    since = mark();
    await dm(t, B, 'hi');
    await settle(t, B, { since });
    expectRunOf(t, await runs(t, B), B, f, { trigger_type: 'first_message' }, { label: 'B "hi" (her first message): a first_message run' });
    t.log(`default_reply automation: ${d.id}`);
  }),

  C(53, async (t) => {
    const kw = word();
    const k = await auto(t, { trigger: 'dm_keyword', label: 'dm keyword', keywords: [kw], match: 'contains' });
    const f = await auto(t, { trigger: 'first_message', label: 'first message' });
    const d = await auto(t, { trigger: 'default_reply', label: 'default once a day', defaultMode: 'once_a_day' });
    settings(t, `dm_keyword ${kw} (stands for "price") + first_message + default_reply`);
    const u = t.newUser();
    let since = mark();
    await dm(t, u, kw);
    await settle(t, u, { since });
    expectRunOf(t, await runs(t, u), u, k, { trigger_type: 'dm_keyword' }, { label: 'Her first DM (the keyword): a dm_keyword run' });
    const c = await contactOf(t, u);
    t.expect('first_message_at is set', c?.first_message_at || 'null', !!c?.first_message_at);
    await waitRuns(t, u, dmSent(u, k), { timeout: 120_000, label: 'Her dm_keyword run after its DM went' });
    since = mark();
    await dm(t, u, 'hi');
    await settle(t, u, { since });
    const rs = await runs(t, u, 'Her runs after "hi"');
    expectNoRun(t, rs, u, f, 'No first_message run later');
    expectRunOf(t, rs, u, d, { trigger_type: 'default_reply' }, { label: 'The default_reply run starts instead', one: false });
  }),

  C(54, async (t) => {
    const f = await auto(t, { trigger: 'first_message', label: 'first message' });
    settings(t, 'only first_message live');
    const story = t.story();
    const post = newPost(t);
    const [A, B, Cc] = [t.newUser(), t.newUser(), t.newUser()];
    let since = mark();
    await act(t, 'story_reply', { user: A, story_id: story.id, text: 'hey' }, 'first event: a story reply');
    await act(t, 'share_post', { user: B, post_id: post.id }, 'first event: a post share');
    await act(t, 'starter_tap', { user: Cc, question: `Any offers ${word(4)}?` }, 'first event: a starter tap no automation holds');
    await settle(t, [A, B, Cc], { since });
    for (const u of [A, B, Cc]) {
      const c = await contactOf(t, u);
      t.expect(`@${u.username}: first_message_at is set`, c?.first_message_at || 'null', !!c?.first_message_at);
    }
    since = mark();
    for (const u of [A, B, Cc]) await dm(t, u, 'hi');
    await settle(t, [A, B, Cc], { since });
    const rs = await runs(t, [A, B, Cc]);
    for (const u of [A, B, Cc]) expectNoRun(t, rs, u, f, `@${u.username}: no first_message run`);
  }),

  C(55, async (t) => {
    const kw = word();
    const ref = `spring${word(4)}`;
    const Ref = ref[0].toUpperCase() + ref.slice(1);
    const r = await auto(t, { trigger: 'ref_link', label: 'ref link', ref });
    const k = await auto(t, { trigger: 'dm_keyword', label: 'dm keyword', keywords: [kw], match: 'contains' });
    settings(t, `ref ${ref} stands for "spring"; dm keyword ${kw} for "price"`);
    const [A, B, Cc] = [t.newUser(), t.newUser(), t.newUser()];
    let since = mark();
    await rawDm(t, A, { text: kw, referral: { ref: Ref, source: 'SHORTLINK', type: 'OPEN_THREAD' } }, `@${A.username}: DM "${kw}" with referral ref=${Ref}`);
    await rawDm(t, B, { text: kw, referral: { ref: `other${word(3)}`, source: 'SHORTLINK', type: 'OPEN_THREAD' } }, `@${B.username}: DM "${kw}" with referral ref=other…`);
    await settle(t, [A, B], { since });
    const rs = await runs(t, [A, B]);
    for (const u of [A, B]) {
      expectRunOf(t, rs, u, k, { trigger_type: 'dm_keyword' }, { label: `@${u.username}: a dm_keyword run (her message goes on)` });
      expectNoRun(t, rs, u, r, `@${u.username}: no ref_link run`);
    }
    since = mark();
    await act(t, 'ref_open', { user: Cc, ref: Ref }, `open the link ref=${Ref} (no message)`);
    await settle(t, Cc, { since });
    expectNoRun(t, await runs(t, Cc), Cc, null, 'C (ref=Spring, no message): no run');
  }),

  C(56, async (t) => {
    const k1 = word();
    const k2 = word(4);
    const q = `What is the ${k1}?`;
    const S1 = await auto(t, { trigger: 'starter_question', label: 'starter', starters: [q] });
    const D = await auto(t, { trigger: 'dm_keyword', label: 'dm keyword', keywords: [k1, k2], match: 'contains' });
    settings(t, `question "${q}"; dm keyword [${k1}, ${k2}] (stand for price, cost)`);
    const A = t.newUser();
    const B = t.newUser();
    let since = mark();
    await act(t, 'starter_tap', { user: A, question: `What is the ${k2}?` }, `tap "What is the ${k2}?" (never set)`);
    await settle(t, A, { since });
    let rs = await runs(t, A);
    expectNoRun(t, rs, A, S1, 'A: no starter_question run');
    expectRunOf(t, rs, A, D, { trigger_type: 'dm_keyword' }, { label: 'A: a dm_keyword run' });
    await pause(t, S1);
    since = mark();
    await act(t, 'starter_tap', { user: B, question: q }, `tap "${q}" (automation paused)`);
    await settle(t, B, { since });
    rs = await runs(t, B);
    expectNoRun(t, rs, B, S1, 'B: no starter_question run');
    expectRunOf(t, rs, B, D, { trigger_type: 'dm_keyword' }, { label: 'B: a dm_keyword run' });
  }),

  C(57, async (t) => {
    const kw = word();
    const k = await auto(t, { trigger: 'dm_keyword', label: 'dm keyword', keywords: [kw], match: 'contains' });
    settings(t, `dm keyword ${kw} (stands for "price"), then ad_message for ad X`);
    const P = newPost(t);
    const ad = await newAd(t, P);
    const A = t.newUser();
    const B = t.newUser();
    let since = mark();
    await act(t, 'ad_dm', { user: A, ad_id: ad.id, text: kw }, `DM "${kw}" from ad X`);
    const ev = await settle(t, A, { since });
    t.expect('The event is kind referral', evShort(ev), ev.length === 1 && ev[0].event_kind === 'referral');
    expectRunOf(t, await runs(t, A), A, k, { trigger_type: 'dm_keyword' }, { label: 'No ad automation: A gets a dm_keyword run' });
    const m = await auto(t, { trigger: 'ad_message', label: 'ad message X', adId: ad.id });
    settings(t, `dm keyword ${kw} (stands for "price"), then ad_message for ad X`);
    since = mark();
    await act(t, 'ad_dm', { user: B, ad_id: ad.id, text: kw }, `DM "${kw}" from ad X`);
    await settle(t, B, { since });
    const rs = await runs(t, B);
    expectRunOf(t, rs, B, m, { trigger_type: 'ad_message' }, { label: 'With ad_message for X: B gets an ad_message run' });
    expectNoRun(t, rs, B, k, 'B: no dm_keyword run');
  }),

  /* ======================= 6. tags ======================= */

  C(58, async (t) => {
    const tag = `vip-${word(5)}`;
    const a = await auto(t, { trigger: 'tag_added', label: 'tag added', tag });
    settings(t, `tag ${tag} stands for "vip"`);
    const P = newPost(t);
    const u = t.newUser();
    let since = mark();
    await comment(t, u, P, plain('nice'));
    await settle(t, u, { since });
    const c0 = await contactOf(t, u, 'Her contact (only commented)');
    t.must('She never DMed (last_direct_message_received_at null)', c0?.last_direct_message_received_at || 'null', !!c0 && !c0.last_direct_message_received_at);
    const lm = logMark();
    await patchContact(t, u, { add_tags: [tag] });
    await waitTagEvents(t, u, 1);
    const evs = await tagEvents(t, u);
    t.expect('The tag event is done (done_at set)', JSON.stringify(evs || []), (evs || []).length === 1 && !!evs[0].done_at);
    expectNoRun(t, await runs(t, u), u, a);
    await expectLog(t, 'Log: app.automation_run.tag_start_skipped, reason window_closed', lm, { msg: 'app.automation_run.tag_start_skipped' }, { test: (o) => o.reason === 'window_closed', timeout: 15_000 });
  }),

  C(59, async (t) => {
    const kw = word();
    const base = word(4);
    const [vip, t2, t3, t4] = [`vip-${base}`, `t2-${base}`, `t3-${base}`, `t4-${base}`];
    const A = await auto(t, { trigger: 'dm_keyword', label: 'A: dm keyword, tag vip', keywords: [kw], match: 'contains', tags: [vip] });
    const B = await auto(t, { trigger: 'tag_added', label: 'B: tag vip, tags t2', tag: vip, tags: [t2] });
    const Cc = await auto(t, { trigger: 'tag_added', label: 'C: tag t2, tags t3', tag: t2, tags: [t3] });
    const D = await auto(t, { trigger: 'tag_added', label: 'D: tag t3, tags t4', tag: t3, tags: [t4] });
    const E = await auto(t, { trigger: 'tag_added', label: 'E: tag t4', tag: t4 });
    settings(t, `chain ${vip} → ${t2} → ${t3} → ${t4}; dm keyword ${kw} (stands for "price")`);
    const u = t.newUser();
    const lm = logMark();
    await dm(t, u, kw);
    await waitTagEvents(t, u, 4, 240_000);
    const cid = await waitContact(t, u);
    await expectLog(t, 'Log: tag_event_taken_in for her 4th chain event (chainNumber 3): outcome ignored (tag_chain_limit)', lm, { msg: 'app.instagram_webhook.tag_event_taken_in' }, { test: (o) => o.contactPublicId === cid && Number(o.chainNumber) === 3 && o.outcome === 'ignored', timeout: 60_000 });
    const evs = (await tagEvents(t, u)) || [];
    const byTag = Object.fromEntries(evs.map((e) => [e.tag, e]));
    const want = [[vip, 0, A], [t2, 1, B], [t3, 2, Cc], [t4, 3, D]];
    for (const [tg, n, src] of want) {
      const e = byTag[tg];
      t.expect(`Tag event ${tg}: chain_number ${n}, source "${src.name}"`, e ? `chain ${e.chain_number}, source ${e.source_aut}, done ${!!e.done_at}` : 'none', !!e && Number(e.chain_number) === n && e.source_aut === src.id);
    }
    const rs = await runs(t, u);
    t.expect('A has one run only', runsText(rs), runsOfUser(rs, u).filter((r) => r.aut === A.id).length === 1);
    for (const [aut, n] of [[B, 0], [Cc, 1], [D, 2]]) {
      const r = runsOfUser(rs, u).filter((x) => x.aut === aut.id);
      t.expect(`"${aut.name}" started once, version_numbers.tag_chain ${n}`, r.map((x) => `${x.trigger_type} tag_chain ${chainOf(x)}`).join(', ') || 'no run', r.length === 1 && chainOf(r[0]) === n);
    }
    expectNoRun(t, rs, u, E, 'E (the 4th tag start of the chain) has no run');
  }, { timeoutMs: 12 * MIN }),

  C(60, async (t) => {
    const base = word(5);
    const up = `VIP-${base}`;
    const low = `vip-${base}`;
    const aUp = await auto(t, { trigger: 'tag_added', label: 'tag VIP', tag: up });
    const aLow = await auto(t, { trigger: 'tag_added', label: 'tag vip', tag: low });
    settings(t, `trigger tags ${up} and ${low}`);
    const u = t.newUser();
    await older(t, u);
    const tags = (await t.sql('Account tags spelled like the tag (app.contact_tags)', `SELECT ct.name FROM app.contact_tags ct JOIN app.channel_accounts ca ON ca.id = ct.channel_account_id WHERE ca.provider_account_id = $1 AND lower(ct.name) = lower($2)`, [String(t.accountUserId), low])) || [];
    const upExists = tags.some((x) => x.name === up);
    t.log(`account tags like ${low}: ${tags.map((x) => x.name).join(', ') || 'none'}`);
    await patchContact(t, u, { add_tags: [low] });
    await waitTagEvents(t, u, 1);
    const evs = (await tagEvents(t, u)) || [];
    const rs = await waitRuns(t, u, (r) => r.length >= 1);
    if (!upExists) {
      t.expect(`No "${up}" on the account: the tag event's tag is ${low}`, evs.map((e) => e.tag).join(', ') || 'none', evs.length === 1 && evs[0].tag === low);
      expectRunOf(t, rs, u, aLow, { trigger_type: 'tag_added' }, { label: `Her run comes from the "${low}" automation` });
      expectNoRun(t, rs, u, aUp, `The "${up}" automation has no run`);
    } else {
      t.expect(`"${up}" is on the account: the added tag is respelled to ${up}`, evs.map((e) => e.tag).join(', ') || 'none', evs.length === 1 && evs[0].tag === up);
      expectRunOf(t, rs, u, aUp, { trigger_type: 'tag_added' }, { label: `Her run comes from the "${up}" automation` });
      expectNoRun(t, rs, u, aLow, `The "${low}" automation has no run`);
    }
  }),

  /* ======================= 7. opt-out, open runs, once keys ======================= */

  C(61, async (t) => {
    const kw = word();
    const K = await auto(t, { trigger: 'dm_keyword', label: 'K: dm keyword', keywords: [kw], match: 'contains' });
    settings(t, `dm keyword ${kw} (stands for "price"); broadcast with a start button for K`);
    const u = t.newUser();
    await older(t, u);
    const b = await broadcastTo(t, u, K);
    t.must('The broadcast DM with its button reached her', b ? b.id : 'no', !!b);
    let since = mark();
    await dm(t, u, 'stop');
    await settle(t, u, { since });
    const c1 = await contactOf(t, u, 'Her contact after "stop"');
    t.must('After "stop": opted_out_at is set', c1?.opted_out_at || 'null', !!c1?.opted_out_at);
    since = mark();
    await act(t, 'broadcast_tap', { user: u }, 'tap the broadcast button (brc_…::igm_…)');
    await settle(t, u, { since });
    const c2 = await contactOf(t, u, 'Her contact after the tap');
    t.expect('After the tap: opted_out_at is null', c2?.opted_out_at || 'null', !!c2 && !c2.opted_out_at);
    expectRunOf(t, await runs(t, u), u, K, { trigger_type: 'dm_keyword' }, { label: 'She has a run of K, trigger_type dm_keyword' });
  }, { timeoutMs: 12 * MIN }),

  C(62, async (t) => {
    const kw = word();
    const kw2 = word();
    const [P, Q] = newPosts(t, 2);
    const A = await auto(t, { label: 'A: comment any + email', keywords: [kw], match: 'contains', scope: 'any', email: true });
    const B = await auto(t, { label: 'B: comment on post Q', keywords: [kw2], match: 'contains', post: Q });
    settings(t, `A [${kw}] asks for email; B [${kw2}] on post Q`);
    const u = t.newUser();
    let since = mark();
    await comment(t, u, P, kw);
    await settle(t, u, { since });
    let rs = await waitRuns(t, u, (r) => r.some((x) => x.aut === A.id && x.waiting_for === 'email'), { timeout: 150_000, label: 'Her A run waits for the email' });
    const ra = runsOfUser(rs, u).find((x) => x.aut === A.id);
    t.must('Her A run: status waiting, waiting_for email', ra ? `${ra.status} / ${ra.waiting_for}` : 'no run', !!ra && ra.status === 'waiting' && ra.waiting_for === 'email');
    since = mark();
    const cq = await comment(t, u, Q, kw2);
    await settle(t, u, { since });
    rs = await runs(t, u, 'Her runs after the comment on Q');
    expectNoRun(t, rs, u, B, 'No B run');
    const lq = logsOf(await commentLogs(t, [cq.comment_id]), B);
    t.expect("B's comment log: ignored, waiting_for_other_email", logsText(lq), lq.length === 1 && lq[0].overall_status === 'ignored' && lq[0].ignored_reason === 'waiting_for_other_email');
    const email = `ti.${word(6)}@example.com`;
    since = mark();
    await dm(t, u, email);
    await settle(t, u, { since });
    await pollSql(t, `SELECT 1 FROM app.automation_run_events ev JOIN app.automation_runs r ON r.id = ev.automation_run_id WHERE r.public_id = $1 AND ev.event_type = 'email_received'`, [ra.run], (r) => r.length > 0, { timeout: 30_000 });
    const evs = (await t.sql("A run's events", `SELECT ev.event_type, ev.status, ev.created_at FROM app.automation_run_events ev JOIN app.automation_runs r ON r.id = ev.automation_run_id WHERE r.public_id = $1 ORDER BY ev.id`, [ra.run])) || [];
    t.expect("A's run got email_received", evs.map((e) => e.event_type).join(', ') || 'none', evs.some((e) => e.event_type === 'email_received'));
    const c = await contactOf(t, u);
    t.expect('Her contact email is set', c?.email || 'null', c?.email === email);
    const rs2 = await runs(t, u, 'Her runs after the email');
    t.expect('No new run', runsText(rs2), runsOfUser(rs2, u).length === 1);
  }, { timeoutMs: 12 * MIN }),

  C(63, async (t) => {
    const kw = word();
    const [PA, PB] = newPosts(t, 2);
    const a = await auto(t, { label: 'comment any + hello', keywords: [kw], match: 'contains', scope: 'any', hello: { text: `TI hello ${word(4)}`, button: 'Send it', wait: 'now' } });
    settings(t, `keyword ${kw}; hello with a button (she does not tap)`);
    const u = t.newUser();
    let since = mark();
    await comment(t, u, PA, kw);
    await settle(t, u, { since });
    let rs = await waitRuns(t, u, (r) => r.some((x) => x.waiting_for === 'opening_message_button'), { timeout: 150_000, label: 'Run 1 waits for the hello button' });
    const r1 = runsOfUser(rs, u)[0];
    t.must('Run 1: waiting, waiting_for opening_message_button', r1 ? `${r1.status} / ${r1.waiting_for}` : 'no run', !!r1 && r1.status === 'waiting' && r1.waiting_for === 'opening_message_button');
    since = mark();
    const c2 = await comment(t, u, PB, kw);
    await settle(t, u, { since });
    rs = await runs(t, u, 'Her runs after the comment on B');
    const one = runsOfUser(rs, u).find((x) => x.run === r1.run);
    expectFields(t, 'Run 1: cancelled, replaced', one, { status: 'cancelled', cancel_reason: 'replaced' });
    const out = (await outgoingOfRun(t, r1.run, 'Outgoing messages of run 1')) || [];
    t.expect('Run 1: no waiting message left; skipped ones have reason replaced', out.map((o) => `${o.message_type} ${o.status}${o.reason ? `/${o.reason}` : ''}`).join(', ') || 'none', !out.some((o) => o.status === 'waiting') && out.filter((o) => o.status === 'skipped').every((o) => o.reason === 'replaced'));
    const two = runsOfUser(rs, u).find((x) => x.run !== r1.run);
    expectFields(t, 'Run 2: on post B', two, { aut: a.id, media_id: PB.id });
    expectStartedLog(t, await commentLogs(t, [c2.comment_id]), a, "Run 2's comment log: started");
  }),

  C(64, async (t) => {
    await accountSwitch(t, { is_once_per_person_per_post_enabled: false });
    const kw = word();
    const a = await auto(t, { label: 'comment any + hello', keywords: [kw], match: 'contains', scope: 'any', hello: { text: `TI hello ${word(4)}`, button: 'Send it', wait: 'now' } });
    settings(t, `once-per-post switch off; keyword ${kw}; hello with a button (no tap)`);
    const P = newPost(t);
    const u = t.newUser();
    let since = mark();
    const c1 = await comment(t, u, P, kw);
    await settle(t, u, { since });
    let rs = await runs(t, u);
    const r1 = runsOfUser(rs, u)[0];
    expectFields(t, `Run 1: once_key ${P.id}:${c1.comment_id}`, r1, { aut: a.id, once_key: `${P.id}:${c1.comment_id}` });
    since = mark();
    const c2 = await comment(t, u, P, kw);
    await settle(t, u, { since });
    rs = await runs(t, u, 'Her runs after the 2nd comment');
    expectFields(t, 'Run 1: cancelled, replaced', runsOfUser(rs, u).find((x) => x.run === r1?.run), { status: 'cancelled', cancel_reason: 'replaced' });
    const r2 = runsOfUser(rs, u).find((x) => x.once_key === `${P.id}:${c2.comment_id}`);
    t.expect('Run 2 starts (once_key with the 2nd comment id)', runsText(rs), !!r2);
    // Run 2's hello is her 2nd opening private reply within 24 h: meepzo-be's slow lane holds it until her last
    // opening + 24 h (the 24-hour person rule, D8: instagram-sending/instagram-slow-lane.service.ts:369-380,
    // instagram-sending.constants.ts personGapHours 24). Step 3 needs it sent, so 24 h pass for her (move-time
    // "opening": last_opening_message_at and the waiting not_before move back 24 h; the lane's repair wakes it).
    const held = await pollSql(t, `SELECT o.public_id, o.status, o.channel, o.not_before, o.sent_at FROM app.instagram_outgoing_messages o
JOIN app.automation_runs r ON r.id = o.automation_run_id AND r.started_at = o.automation_run_started_at
WHERE r.public_id = $1 ORDER BY o.id`, [r2?.run || ''], (rows) => rows.length > 0, { timeout: 30_000, label: "Run 2's opening DM row (held by the 24-hour person rule?)" });
    t.log(`run 2's opening DM before the move: ${JSON.stringify(held || []).slice(0, 300)}`);
    const mv = await t.fakeApi('POST', '/test/meepzo/move-time', { user: String(u.id), hours: 24, what: 'opening' });
    t.log(`move-time {hours:24, what:'opening'} → ${JSON.stringify(mv.person || mv).slice(0, 500)}`);
    t.must('Her opening times were moved back 24 h (move-time)', mv.ok ? 'moved' : JSON.stringify(mv).slice(0, 200), mv.ok === true);
    rs = await waitRuns(t, u, (x) => x.some((r) => r.run === r2?.run && r.direct_message_sent_at), { timeout: 5 * MIN, label: "Run 2 after its DM went" });
    t.must("Run 2's DM was sent", runsText(rs), runsOfUser(rs, u).some((r) => r.run === r2?.run && r.direct_message_sent_at));
    since = mark();
    const c3 = await comment(t, u, P, kw);
    await settle(t, u, { since });
    rs = await runs(t, u, 'Her runs after the 3rd comment');
    t.expect('Run 3 starts (once_key with the 3rd comment id)', runsText(rs), runsOfUser(rs, u).some((r) => r.once_key === `${P.id}:${c3.comment_id}`));
  }, { timeoutMs: 14 * MIN, needs: ['move_time'] }),

  C(65, async (t) => {
    const kw = word();
    const a = await auto(t, { label: 'comment any', keywords: [kw], match: 'contains', scope: 'any' });
    settings(t, `keyword ${kw}`);
    const P = newPost(t);
    const u = t.newUser();
    t.setSwitch('comment_gone', { target: 'B11', user: u });
    const call0 = t.lastCallId();
    let since = mark();
    await comment(t, u, P, kw);
    await settle(t, u, { since });
    let rs = await waitRuns(t, u, (x) => x.length >= 1 && !['running', 'waiting'].includes(x[0].status), { timeout: 150_000, label: 'Run 1 after its DM failed' });
    const r1 = runsOfUser(rs, u)[0];
    const b11 = dmCalls(t, u, call0);
    t.expect('Fake: her first B11 got the comment_gone error', statuses(b11), b11.length >= 1 && b11[0].status !== 200);
    t.must('Run 1 ended with no DM (direct_message_sent_at null)', r1 ? `${r1.status} · dm ${r1.direct_message_sent_at || 'null'}` : 'no run', !!r1 && !['running', 'waiting'].includes(r1.status) && !r1.direct_message_sent_at);
    t.clearSwitches();
    since = mark();
    await comment(t, u, P, kw);
    await settle(t, u, { since });
    rs = await waitRuns(t, u, (x) => x.some((r) => r.run !== r1.run && r.direct_message_sent_at), { timeout: 150_000, label: 'Run 2 after its DM went' });
    const r2 = runsOfUser(rs, u).find((r) => r.run !== r1.run);
    t.expect('Run 2 starts', runsText(rs), !!r2 && r2.aut === a.id);
    t.expect("Run 2's DM is sent", r2 ? `dm ${r2.direct_message_sent_at || 'null'}` : 'no run 2', !!r2?.direct_message_sent_at);
  }),

  C(66, async (t) => {
    const kw = word();
    const tag = `vip-${word(5)}`;
    const Ca = await auto(t, { label: 'C: comment any + also dm, story; 60 min wait', keywords: [kw], match: 'contains', scope: 'any', alsoStartFrom: ['dm', 'story_reply'], messages: [{ kind: 'text', text: `TI ${t.def.id} late reply`, wait_minutes: 60 }] });
    const T = await auto(t, { trigger: 'tag_added', label: 'T: tag added; 60 min wait', tag, messages: [{ kind: 'text', text: `TI ${t.def.id} tag reply`, wait_minutes: 60 }] });
    settings(t, `keyword ${kw}; tag ${tag}; both first messages wait 60 min`);
    const story = t.story();
    const P = newPost(t);
    const u = t.newUser();
    let since = mark();
    await comment(t, u, P, kw);
    await settle(t, u, { since });
    let rs = await runs(t, u);
    const rc = runsOfUser(rs, u).find((r) => r.aut === Ca.id);
    t.must('Her run of C: running', rc ? rc.status : 'no run', !!rc && rc.status === 'running');
    const out = (await outgoingOfRun(t, rc.run, 'Outgoing messages of her C run')) || [];
    t.expect('Her C run has a waiting DM', out.map((o) => `${o.message_type} ${o.status}`).join(', ') || 'none', out.some((o) => o.status === 'waiting'));
    since = mark();
    await dm(t, u, kw);
    await act(t, 'story_reply', { user: u, story_id: story.id, text: kw }, `reply "${kw}" to a story`);
    const ev = await settle(t, u, { since, n: 2 });
    rs = await runs(t, u, 'Her runs after the DM and the story reply');
    t.expect('No new run', runsText(rs), runsOfUser(rs, u).length === 1);
    t.expect('Both events: ignored_reason run_in_progress', evShort(ev), ev.length === 2 && ev.every((e) => e.ignored_reason === 'run_in_progress'));
    const b = await broadcastTo(t, u, Ca, { skipInAutomation: false });
    if (b) {
      since = mark();
      await act(t, 'broadcast_tap', { user: u }, 'tap the broadcast button naming C');
      const evt = await settle(t, u, { since });
      t.expect('The tap: ignored_reason run_in_progress', evShort(evt), evt.length === 1 && evt[0].ignored_reason === 'run_in_progress');
    }
    const n0 = (await waitTagEvents(t, u, 0)).length;
    await patchContact(t, u, { add_tags: [tag] }, `Add ${tag} (T starts)`);
    await waitTagEvents(t, u, n0 + 1);
    rs = await waitRuns(t, u, (x) => x.some((r) => r.aut === T.id), { label: 'Her runs after the tag' });
    t.expect('T has one run', runsText(rs), runsOfUser(rs, u).filter((r) => r.aut === T.id).length === 1);
    const lm = logMark();
    await patchContact(t, u, { remove_tags: [tag] }, `Remove ${tag}`);
    await waitTagEvents(t, u, n0 + 2);
    await patchContact(t, u, { add_tags: [tag] }, `Add ${tag} again`);
    await waitTagEvents(t, u, n0 + 3);
    const cid = await waitContact(t, u);
    await expectLog(t, 'Log: tag_event_taken_in for her re-add: outcome ignored', lm, { msg: 'app.instagram_webhook.tag_event_taken_in' }, { test: (o) => o.contactPublicId === cid && o.outcome === 'ignored', timeout: 30_000 });
    rs = await runs(t, u, 'Her runs at the end');
    t.expect('No second run of T', runsText(rs), runsOfUser(rs, u).filter((r) => r.aut === T.id).length === 1);
    const endC = runsOfUser(rs, u).find((r) => r.run === rc.run);
    t.expect('Her first run of C stays running', endC ? endC.status : 'gone', endC?.status === 'running');
  }, { timeoutMs: 14 * MIN }),

  C(67, async (t) => {
    const kw = word();
    const a = await auto(t, { trigger: 'dm_keyword', label: 'dm keyword', keywords: [kw], match: 'contains' });
    settings(t, `keyword ${kw} stands for "price"`);
    const u = t.newUser();
    let since = mark();
    await dm(t, u, kw);
    await settle(t, u, { since });
    const rs0 = await waitRuns(t, u, dmSent(u, a), { timeout: 120_000, label: 'Her run after its DM went' });
    t.must("Today's run sent its DM (direct_message_sent_at)", runsText(rs0), rs0.some((r) => r.direct_message_sent_at));
    since = mark();
    await dm(t, u, 'stop');
    await settle(t, u, { since });
    const c1 = await contactOf(t, u, 'Her contact after "stop"');
    t.must('After "stop": opted_out_at is set', c1?.opted_out_at || 'null', !!c1?.opted_out_at);
    since = mark();
    await dm(t, u, kw);
    const ev = await settle(t, u, { since });
    const rs = await runs(t, u, 'Her runs after the keyword again');
    t.expect('No new run', runsText(rs), runsOfUser(rs, u).length === 1);
    t.expect("The event's ignored_reason is once_per_day", evShort(ev), ev.length === 1 && ev[0].ignored_reason === 'once_per_day');
    const c2 = await contactOf(t, u, 'Her contact after the keyword again');
    t.expect('opted_out_at is null (cleared before the once check)', c2?.opted_out_at || 'null', !!c2 && !c2.opted_out_at);
  }),
];
