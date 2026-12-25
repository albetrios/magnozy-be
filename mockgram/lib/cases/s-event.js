// Flow list, group EVENT: webhook event kinds (SINGLE-TEST-CASES.md "### EVENT", S-EVENT-01 … 32).
// What each item becomes in app.instagram_webhook_events (kind, key, contact, intake group, skip reason).
// meepzo-be: src/domains/app/sub-domains/instagram-webhook/instagram-webhook-event-classifier.util.ts (the rules),
//   instagram-webhook.service.ts (store, own echoes dropped, seen mark, hand-off notice).
import {
  HOUR,
  MIN,
  accountRow,
  actCall,
  appDmTo,
  baseSettings,
  changeItem,
  deliveryOf,
  digitsId,
  dmItem,
  entryOf,
  eventsByKeys,
  expectActOk,
  expectFields,
  expectLog,
  expectOk,
  logMark,
  logText,
  makeAutomation,
  messagingItem,
  metaSha,
  ms,
  newAd,
  newMid,
  openOwnerSession,
  outgoingOf,
  pollSql,
  readLog,
  requestBodyOf,
  responseOf,
  sha256,
  signedPost,
  startLive,
  uniq,
  useSettings,
  utcDay,
  waitLog,
  withOwnerDb,
} from './_flow.js';

const base = { list: 'single', group: 'EVENT', dependsOn: ['S-HOOK-09'] };

/* ---------------- small helpers of this group ---------------- */

/** The event rows of these keys (waits up to 8 s for at least `n`; n = 0 reads at once). */
const rowsOf = (t, keys, { n = 1, label, withPayload, timeout = 8000, until } = {}) =>
  eventsByKeys(t, Array.isArray(keys) ? keys : [keys], { label, withPayload, until: until || (n > 0 ? (r) => r.length >= n : undefined), timeout });

/** One check on the row of this key: it exists and has these values (event_key is always checked). */
async function expectRow(t, label, key, want = {}, opts = {}) {
  const rows = await rowsOf(t, key, { label: `${label}: event row`, ...opts });
  const row = rows?.find((r) => r.event_key === key) || null;
  expectFields(t, `${label}: ${Object.entries({ event_key: key, ...want }).map(([k, v]) => `${k} = ${typeof v === 'function' ? '(test)' : v === null ? 'NULL' : v}`).join(', ')}`, row, { event_key: key, ...want });
  return row;
}

/** One signed delivery of one entry for the lane's account. items: messaging items; changes: change items. */
async function signedEntry(t, { messaging, changes, entry = {}, label } = {}) {
  return signedPost(t, deliveryOf([entryOf(t, { ...(messaging ? { messaging } : {}), ...(changes ? { changes } : {}), ...entry })]), { label });
}

/** The first messaging item / change the fake sent in a t.act call. */
const sentItem = (t, r) => requestBodyOf(actCall(t, r).call)?.entry?.[0]?.messaging?.[0] || r.payload?.entry?.[0]?.messaging?.[0] || null;
const sentChange = (t, r) => requestBodyOf(actCall(t, r).call)?.entry?.[0]?.changes?.[0] || r.payload?.entry?.[0]?.changes?.[0] || null;

/** The account's seen mark etc. (read-only, not in the report). */
const stampSql = `SELECT ia.messages_webhook_seen_at, ia.messages_webhook_missing_at, ia.last_event_received_at FROM app.instagram_accounts ia
JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected'`;
const iso = (v) => (v == null ? 'NULL' : new Date(v).toISOString());

/** The account's app.instagram_accounts row and its two marks (exact text), through an owner session. */
async function seenRow(db, params) {
  const r = await db.query(
    `SELECT ia.id, ia.messages_webhook_seen_at::text AS seen, ia.messages_webhook_missing_at::text AS missing FROM app.instagram_accounts ia
       JOIN app.channel_accounts ca ON ca.id = ia.channel_account_id WHERE ca.provider_account_id = $1 AND ca.connection_status = 'connected'`,
    params,
  );
  return r.rows.length === 1 ? r.rows[0] : null;
}

/**
 * Puts the two marks back at the end, only where they still hold the value the case set (a value meepzo-be wrote
 * since is its real state and stays). ours(): { missing, seen } the case set (null = not set).
 */
function putBackMarks(t, row, ours) {
  t.onEnd(() =>
    withOwnerDb(
      t,
      async (c) => {
        const o = ours();
        const done = [];
        if (o.missing) done.push(`missing_at ${(await c.query('UPDATE app.instagram_accounts SET messages_webhook_missing_at = $2::timestamptz WHERE id = $1 AND messages_webhook_missing_at = $3::timestamptz', [row.id, row.missing, o.missing])).rowCount ? `→ ${row.missing ?? 'NULL'}` : 'kept (meepzo-be cleared it)'}`);
        if (o.seen) done.push(`seen_at ${(await c.query('UPDATE app.instagram_accounts SET messages_webhook_seen_at = $2::timestamptz WHERE id = $1 AND messages_webhook_seen_at = $3::timestamptz', [row.id, row.seen, o.seen])).rowCount ? `→ ${row.seen ?? 'NULL'}` : 'kept (meepzo-be wrote it since)'}`);
        t.log(`DB put back: ${done.join('; ') || 'nothing to put back'}`);
      },
      { label: 'put back' },
    ),
  );
}

export default [
  {
    ...base,
    id: 'S-EVENT-01',
    title: 'Kind comment',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      t.step('The fake sends a comment "hi"');
      const a = await t.act('comment', { user: u, post_id: post.id, text: 'hi' });
      expectActOk(t, a, 'The comment');
      const ch = sentChange(t, a);
      t.expect('The fake sent changes[0].field comments with value {id, text, from, media, timestamp}', ch ? `${ch.field}: ${Object.keys(ch.value || {}).join(', ')}` : 'none', ch?.field === 'comments' && ['id', 'text', 'from', 'media', 'timestamp'].every((k) => k in (ch.value || {})));
      await expectRow(t, 'The comment', `comment:${a.comment_id}`, { event_kind: 'comment', contact_instagram_user_id: u.id, intake_group: 'comments', skip_reason: null });
      t.step('Signed comment with value.comment_id instead of value.id');
      const cid = digitsId('8');
      const v = { text: 'hi', from: { id: u.id, username: u.username }, media: { id: post.id, media_product_type: post.product_type || 'FEED' } };
      const r2 = await signedEntry(t, { changes: [changeItem('comments', { comment_id: cid, ...v })], label: 'signed comment with comment_id (no id)' });
      expectOk(t, r2, 'comment_id only');
      await expectRow(t, 'comment_id only', `comment:${cid}`, { event_kind: 'comment', contact_instagram_user_id: u.id });
      t.step('Signed comment with both id and comment_id');
      const id3 = digitsId('8');
      const cid3 = digitsId('6');
      const r3 = await signedEntry(t, { changes: [changeItem('comments', { id: id3, comment_id: cid3, ...v })], label: 'signed comment with id and comment_id' });
      expectOk(t, r3, 'id and comment_id');
      await expectRow(t, 'id and comment_id (the key uses id)', `comment:${id3}`, { event_kind: 'comment' });
      const other = await rowsOf(t, `comment:${cid3}`, { n: 0, label: 'No row keyed by the comment_id' });
      t.expect('No row keyed by comment_id when id is there', `${other?.length ?? 'query failed'} row(s)`, other?.length === 0);
    },
  },
  {
    ...base,
    id: 'S-EVENT-02',
    title: 'Own comment skipped',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const post = t.post({ keyword: '' });
      const id = digitsId('8');
      t.step('Signed comment from the account itself');
      const r = await signedEntry(t, { changes: [changeItem('comments', { id, text: 'thanks', from: { id: String(t.accountUserId) }, media: { id: post.id } })], label: 'signed own comment (from = the account)' });
      expectOk(t, r, 'Own comment');
      await expectRow(t, 'Own comment', `comment:${id}`, { event_kind: 'comment', status: 'skipped', skip_reason: 'own_comment', contact_instagram_user_id: null, payload: null }, { withPayload: true });
      await t.sleep(5000);
      const runs = await t.sql('Automation runs started by this comment', 'SELECT count(*)::int AS n FROM app.automation_runs WHERE trigger_instagram_comment_id = $1', [id]);
      t.expect('No automation run starts for it', `${runs?.[0]?.n ?? 'query failed'}`, runs?.[0]?.n === 0);
    },
  },
  {
    ...base,
    id: 'S-EVENT-03',
    title: 'Kind live_comment',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      await startLive(t);
      const mark = logMark();
      t.step('The fake sends a Live comment "hi"');
      const a = await t.act('live_comment', { user: u, text: 'hi' });
      expectActOk(t, a, 'The Live comment');
      const ch = sentChange(t, a);
      t.expect('The fake sent field live_comments with media_product_type LIVE', ch ? `${ch.field}, ${ch.value?.media?.media_product_type}` : 'none', ch?.field === 'live_comments' && ch.value?.media?.media_product_type === 'LIVE');
      const row = await expectRow(t, 'The Live comment', `live_comment:${a.comment_id}`, { event_kind: 'live_comment', contact_instagram_user_id: u.id, intake_group: 'live' });
      if (row?.request_id) await expectLog(t, 'API log: the stored entry queues the live intake (receivedIntakeGroups = [live], not comments)', mark, { msg: 'instagram.webhook.entry_stored', requestId: row.request_id }, { test: (o) => JSON.stringify(o.receivedIntakeGroups) === '["live"]' });
      t.log('Bull Board: with the worker running the intake-live job is taken at once; the log line above is what meepzo-be queued (S-HOOK-31 reads the waiting jobs in API-alone mode).');
    },
  },
  {
    ...base,
    id: 'S-EVENT-04',
    title: 'Kind mention',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('Mention in a caption');
      const a = await t.act('mention', { user: u, where: 'caption' });
      expectActOk(t, a, 'Caption mention');
      await expectRow(t, 'Caption mention', `mention:${a.media_id}`, { event_kind: 'mention', contact_instagram_user_id: null, skip_reason: null });
      t.step('Mention in a comment');
      const b = await t.act('mention', { user: u, where: 'comment' });
      expectActOk(t, b, 'Comment mention');
      await expectRow(t, 'Comment mention', `mention:${b.media_id}:${b.comment_id}`, { event_kind: 'mention', contact_instagram_user_id: null, skip_reason: null });
    },
  },
  {
    ...base,
    id: 'S-EVENT-05',
    title: 'Mention without media id',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const v1 = { comment_id: digitsId('5') };
      t.step('mentions value with no media_id');
      const r1 = await signedEntry(t, { changes: [changeItem('mentions', v1)], label: 'signed mention with no media_id' });
      expectOk(t, r1, 'No media_id');
      await expectRow(t, 'No media_id', `change:mentions:${metaSha(v1)}`, { event_kind: 'unknown', status: 'skipped', skip_reason: 'unsupported' });
      const v2 = { media_id: 'abc', comment_id: digitsId('5') };
      t.step('mentions value with media_id "abc"');
      const r2 = await signedEntry(t, { changes: [changeItem('mentions', v2)], label: 'signed mention with media_id abc' });
      expectOk(t, r2, 'media_id abc');
      await expectRow(t, 'media_id abc', `change:mentions:${metaSha(v2)}`, { event_kind: 'unknown', status: 'skipped', skip_reason: 'unsupported' });
      t.log('The comment_id is unique per run (the list uses "123"): a fixed value would be a repeat of an earlier run (keys are kept ±2 days).');
    },
  },
  {
    ...base,
    id: 'S-EVENT-06',
    title: 'Kind story_insight',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const story = t.story({ name: `ins ${uniq(t)}` });
      t.step('The fake sends the story numbers');
      const a = await t.act('story_insights', { story_id: story.id });
      expectActOk(t, a, 'Story insights');
      const ch = sentChange(t, a);
      t.expect('The fake sent field story_insights with {media_id, impressions, reach, taps_forward, taps_back, exits, replies}', ch ? `${ch.field}: ${Object.keys(ch.value || {}).join(', ')}` : 'none', ch?.field === 'story_insights' && ['media_id', 'impressions', 'reach', 'taps_forward', 'taps_back', 'exits', 'replies'].every((k) => k in (ch.value || {})));
      await expectRow(t, 'Story insights', `story_insight:${story.id}`, { event_kind: 'story_insight', contact_instagram_user_id: null, skip_reason: null, intake_group: 'messages' });
    },
  },
  {
    ...base,
    id: 'S-EVENT-07',
    title: 'Kind message',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('The fake sends a DM "hi"');
      const a = await t.act('dm', { user: u, text: 'hi' });
      expectActOk(t, a, 'The DM');
      const it = sentItem(t, a);
      t.expect('The fake sent messaging[0] = {sender, recipient, timestamp (ms), message {mid, text}}', it ? JSON.stringify(it).slice(0, 200) : 'none', it?.sender?.id === u.id && it?.recipient?.id === String(t.accountUserId) && it?.timestamp > 1e11 && it?.message?.mid === a.message_id);
      await expectRow(t, 'The DM', `message:${a.message_id}`, { event_kind: 'message', contact_instagram_user_id: u.id, intake_group: 'messages', skip_reason: null });
    },
  },
  {
    ...base,
    id: 'S-EVENT-08',
    title: 'Message sent as a `messages` change',
    lane: 'any',
    restartMode: 'api-alone',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('The fake sends a DM as changes[0] field messages');
      const a = await t.act('dm_change', { user: u, text: 'hi' });
      expectActOk(t, a, 'The messages change');
      const key = `message:${a.message_id}`;
      await expectRow(t, 'The messages change', key, { event_kind: 'message', contact_instagram_user_id: u.id });
      const p = await t.sql('The saved payload', `SELECT e.payload->>'field' AS field, e.payload->'value'->'message'->>'mid' AS mid, e.status FROM app.instagram_webhook_events e WHERE e.instagram_user_id = $1 AND e.event_key = $2`, [String(t.accountUserId), key]);
      t.expect("payload->>'field' = messages and payload->'value'->'message'->>'mid' = the mid (the whole change is kept)", p?.[0] ? `field ${p[0].field}, mid ${p[0].mid}, ${p[0].status}` : 'no row', p?.[0]?.field === 'messages' && p[0].mid === a.message_id);
      t.step('The same mid as a messaging[] item');
      const r = await signedEntry(t, { messaging: [dmItem(t, { from: u, mid: a.message_id, text: 'hi' })], label: 'signed messaging item with the same mid' });
      expectOk(t, r, 'Same mid as a messaging item');
      await t.sleep(1000);
      const rows = await rowsOf(t, key, { label: 'Rows after the messaging item' });
      t.expect('No second row (same key)', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 1);
    },
  },
  {
    ...base,
    id: 'S-EVENT-09',
    title: 'Kind story_reply',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const story = t.story({ name: `sr ${uniq(t)}` });
      t.step('The fake sends a story reply "hi"');
      const a = await t.act('story_reply', { user: u, story_id: story.id, text: 'hi' });
      expectActOk(t, a, 'The story reply');
      await expectRow(t, 'The story reply', `message:${a.message_id}`, { event_kind: 'story_reply' });
      t.step('Control: a DM with reply_to but no story.id');
      const mid = newMid(t, 'rt');
      const r = await signedEntry(t, { messaging: [dmItem(t, { from: u, mid, text: 'hi', message: { reply_to: { story: { url: 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=none' } } } })], label: 'signed DM with reply_to.story but no id' });
      expectOk(t, r, 'reply_to without story.id');
      await expectRow(t, 'reply_to without story.id', `message:${mid}`, { event_kind: 'message' });
    },
  },
  {
    ...base,
    id: 'S-EVENT-10',
    title: 'Kind story_mention',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('The fake sends a story mention');
      const a = await t.act('story_mention', { user: u });
      expectActOk(t, a, 'The story mention');
      await expectRow(t, 'The story mention', `message:${a.message_id}`, { event_kind: 'story_mention' });
      t.step('A message with both reply_to.story.id and a story_mention attachment');
      const story = t.story({ name: `sm ${uniq(t)}` });
      const mid = newMid(t, 'both');
      const r = await signedEntry(t, {
        messaging: [dmItem(t, { from: u, mid, text: null, message: { reply_to: { story: { id: story.id, url: 'https://lookaside.fbsbx.com/x' } }, attachments: [{ type: 'story_mention', payload: { url: 'https://lookaside.fbsbx.com/y' } }] } })],
        label: 'signed message with reply_to.story.id and a story_mention attachment',
      });
      expectOk(t, r, 'Both');
      await expectRow(t, 'Both (the story reply rule comes first)', `message:${mid}`, { event_kind: 'story_reply' });
    },
  },
  {
    ...base,
    id: 'S-EVENT-11',
    title: 'Kind shared_post',
    lane: 'any',
    timeoutMs: 3 * MIN,
    async run(t) {
      const u = t.newUser();
      const post = t.post({ keyword: '' });
      t.step('The fake shares a post (attachment share)');
      const a = await t.act('share_post', { user: u, post_id: post.id });
      expectActOk(t, a, 'Share');
      t.expect('The fake sent attachment type share', sentItem(t, a)?.message?.attachments?.[0]?.type || 'none', sentItem(t, a)?.message?.attachments?.[0]?.type === 'share');
      await expectRow(t, 'Share', `message:${a.message_id}`, { event_kind: 'shared_post' });
      t.step('The fake shares a reel (attachment ig_reel)');
      const b = await t.act('share_post', { user: u, post_id: post.id, kind: 'ig_reel' });
      expectActOk(t, b, 'ig_reel');
      t.expect('The fake sent attachment type ig_reel', sentItem(t, b)?.message?.attachments?.[0]?.type || 'none', sentItem(t, b)?.message?.attachments?.[0]?.type === 'ig_reel');
      await expectRow(t, 'ig_reel', `message:${b.message_id}`, { event_kind: 'shared_post' });
      for (const type of ['ig_post', 'reel']) {
        t.step(`Signed attachment type ${type}`);
        const mid = newMid(t, type);
        const r = await signedEntry(t, { messaging: [dmItem(t, { from: u, mid, text: null, message: { attachments: [{ type, payload: { url: 'https://lookaside.fbsbx.com/z', ig_post_media_id: post.id } }] } })], label: `signed DM with attachment ${type}` });
        expectOk(t, r, type);
        await expectRow(t, type, `message:${mid}`, { event_kind: 'shared_post' });
      }
      t.step('Control: a photo (attachment image)');
      const c = await t.act('attachment', { user: u, kind: 'image' });
      expectActOk(t, c, 'Image');
      await expectRow(t, 'Image (control)', `message:${c.message_id}`, { event_kind: 'message' });
    },
  },
  {
    ...base,
    id: 'S-EVENT-12',
    title: 'Kind postback',
    lane: 'any',
    timeoutMs: 4 * MIN,
    async run(t) {
      const u = t.newUser();
      const auto = await makeAutomation(t, { trigger: 'dm_keyword', label: 'button', hello: { text: 'Tap the button', button: 'Send it' }, message: 'Here it is' });
      useSettings(t, auto, 'a DM keyword automation whose opening DM has a button (to get a real tap)');
      t.step(`She DMs "${auto.keywords[0]}" and gets the opening DM with a button`);
      await t.act('dm', { user: u, text: auto.keywords[0] });
      const hello = await t.waitChat(u, 'Send it', { timeout: 120_000 });
      t.must('The app sent a DM with a button', hello ? hello.text : 'no DM with the button', !!hello);
      t.step('She taps the button');
      const a = await t.act('tap', { user: u });
      expectActOk(t, a, 'The tap');
      const it = sentItem(t, a);
      t.expect('The fake sent messaging[0].postback = {mid, title, payload}', it?.postback ? JSON.stringify(it.postback).slice(0, 160) : 'none', !!(it?.postback?.mid && it.postback.title && it.postback.payload));
      await expectRow(t, 'The tap', `postback:${a.message_id}`, { event_kind: 'postback', contact_instagram_user_id: u.id });
      t.step('Signed postback with no mid');
      const T = Date.now();
      const item = messagingItem(t, { from: u, timestamp: T, postback: { title: 'Buy', payload: 'BUY' } });
      const r = await signedEntry(t, { messaging: [item], label: 'signed postback with no mid (payload BUY)' });
      expectOk(t, r, 'Postback with no mid');
      const key = `postback:${u.id}:${T}:${sha256('BUY')}`;
      await expectRow(t, 'Postback with no mid', key, { event_kind: 'postback' });
      t.step('The same bytes again');
      const r2 = await signedPost(t, r.raw, { label: 'the same postback bytes again' });
      expectOk(t, r2, 'Same bytes again');
      await t.sleep(1000);
      const rows = await rowsOf(t, key, { label: 'Rows after the resend' });
      t.expect('No second row', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 1);
    },
  },
  {
    ...base,
    id: 'S-EVENT-13',
    title: 'Kind ice_breaker',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const q = `TI starter ${uniq(t)}`;
      t.step('She taps a starter question (typed in the action)');
      const a = await t.act('starter_tap', { user: u, question: q });
      expectActOk(t, a, 'The starter tap');
      const it = sentItem(t, a);
      t.expect('The fake sent postback.payload starter:<question>', it?.postback?.payload || 'none', String(it?.postback?.payload || '').startsWith('starter:'));
      await expectRow(t, 'The starter tap', `postback:${a.message_id}`, { event_kind: 'ice_breaker' });
      t.step('Control: a postback with payload start:x');
      const mid = newMid(t, 'pb');
      const r = await signedEntry(t, { messaging: [messagingItem(t, { from: u, postback: { mid, title: 'x', payload: 'start:x' } })], label: 'signed postback with payload start:x' });
      expectOk(t, r, 'start:x');
      await expectRow(t, 'Payload start:x (control)', `postback:${mid}`, { event_kind: 'postback' });
    },
  },
  {
    ...base,
    id: 'S-EVENT-14',
    title: 'Postback with no mid and no sender',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const item = messagingItem(t, { from: null, timestamp: Date.now(), postback: { title: 'x', payload: 'y' } });
      t.step('Signed postback with no mid and no sender');
      const r = await signedEntry(t, { messaging: [item], label: 'signed postback with no mid and no sender' });
      expectOk(t, r, 'No mid, no sender');
      await expectRow(t, 'No mid, no sender', `messaging:${metaSha(item)}`, { event_kind: 'unknown', status: 'skipped', skip_reason: 'unsupported', contact_instagram_user_id: null });
    },
  },
  {
    ...base,
    id: 'S-EVENT-15',
    title: 'Kind referral',
    lane: 'any',
    timeoutMs: 3 * MIN,
    async run(t) {
      const u = t.newUser();
      const ref = `ti_${uniq(t).replace(/-/g, '_')}`;
      t.step(`She opens the chat from an ig.me link (ref ${ref})`);
      const a = await t.act('ref_open', { user: u, ref });
      expectActOk(t, a, 'Link opening');
      const it = sentItem(t, a);
      t.expect('The fake sent a top-level referral {ref, source SHORTLINK, type OPEN_THREAD}', it?.referral ? JSON.stringify(it.referral) : 'none', it?.referral?.ref === ref && it.referral.source === 'SHORTLINK');
      if (it) await expectRow(t, 'Link opening', `referral:${u.id}:${it.timestamp}:${metaSha({ ref, source: 'SHORTLINK' })}`, { event_kind: 'referral', contact_instagram_user_id: u.id });
      t.step('She DMs from an ad (message with referral)');
      const ad = await newAd(t, t.post({ keyword: '' }));
      const b = await t.act('ad_dm', { user: u, ad_id: ad.id, text: 'hi from the ad' });
      expectActOk(t, b, 'Ad DM');
      const ib = sentItem(t, b);
      const refB = ib?.message?.referral || {};
      if (ib) await expectRow(t, 'Ad DM (referral, not message)', `referral:${u.id}:${ib.timestamp}:${metaSha({ ref: refB.ref ?? null, source: refB.source ?? null })}`, { event_kind: 'referral' });
      const asMsg = await rowsOf(t, `message:${b.message_id}`, { n: 0, label: 'No message row for the ad DM' });
      t.expect('The ad DM is not saved as kind message', `${asMsg?.length ?? 'query failed'} row(s)`, asMsg?.length === 0);
      t.step('Signed referral item with no sender');
      const item = messagingItem(t, { from: null, timestamp: Date.now(), referral: { ref, source: 'SHORTLINK', type: 'OPEN_THREAD' } });
      const r = await signedEntry(t, { messaging: [item], label: 'signed referral with no sender' });
      expectOk(t, r, 'Referral with no sender');
      await expectRow(t, 'Referral with no sender', `messaging:${metaSha(item)}`, { event_kind: 'unknown', skip_reason: 'unsupported' });
    },
  },
  {
    ...base,
    id: 'S-EVENT-16',
    title: 'Kind reaction',
    lane: 'any',
    timeoutMs: 3 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'used only so the app sends her a DM to react to');
      const u = t.newUser();
      t.step('The app sends her a DM (she DMs "price")');
      const { message } = await appDmTo(t, u);
      t.must('The app DM is in the fake chat', message?.id || 'none', !!message?.id);
      t.step('She reacts ❤️');
      const a = await t.act('react', { user: u });
      expectActOk(t, a, 'The reaction');
      const it = sentItem(t, a);
      t.expect('The fake sent reaction {mid: the app DM, action react, reaction love, emoji}', it?.reaction ? JSON.stringify(it.reaction) : 'none', it?.reaction?.mid === message.id && it.reaction.action === 'react');
      if (it) await expectRow(t, 'The reaction', `reaction:${message.id}:react:${it.timestamp}`, { event_kind: 'reaction', skip_reason: null, contact_instagram_user_id: u.id });
      t.step('Control: she takes the reaction back');
      const b = await t.act('unreact', { user: u });
      expectActOk(t, b, 'Unreact');
      const ib = sentItem(t, b);
      if (ib) await expectRow(t, 'Unreact (control)', `reaction:${message.id}:unreact:${ib.timestamp}`, { event_kind: 'reaction', status: 'skipped', skip_reason: 'unsupported' });
    },
  },
  {
    ...base,
    id: 'S-EVENT-17',
    title: 'Kind echo',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('The owner types a DM by hand (echo)');
      const a = await t.act('owner_dm', { user: u, text: 'hi' });
      expectActOk(t, a, 'Owner DM echo');
      await expectRow(t, 'Owner DM echo', `echo:${a.message_id}`, { event_kind: 'echo', contact_instagram_user_id: u.id });
      const acct = String(t.accountUserId);
      t.step('Same shape with is_self and no is_echo');
      const m2 = newMid(t, 'self');
      const r2 = await signedEntry(t, { messaging: [dmItem(t, { from: acct, to: u, mid: m2, text: 'hi', message: { is_self: true } })], label: 'signed DM from the account with is_self (no is_echo)' });
      expectOk(t, r2, 'is_self');
      await expectRow(t, 'is_self', `echo:${m2}`, { event_kind: 'echo', contact_instagram_user_id: u.id });
      t.step('Neither flag, sender = the account');
      const m3 = newMid(t, 'acct');
      const r3 = await signedEntry(t, { messaging: [dmItem(t, { from: acct, to: u, mid: m3, text: 'hi' })], label: 'signed DM from the account, no echo flag' });
      expectOk(t, r3, 'sender = account');
      await expectRow(t, 'sender = account', `echo:${m3}`, { event_kind: 'echo', contact_instagram_user_id: u.id });
    },
  },
  {
    ...base,
    id: 'S-EVENT-18',
    title: 'Echo of our own sent message is not saved',
    lane: 'any',
    timeoutMs: 4 * MIN,
    async run(t) {
      await baseSettings(t, 'guide', 'echo late (delivery echo: late, 5 s), so meepzo-be saves Meta\'s id before the echo');
      await t.delivery({ echo: 'late' });
      const u = t.newUser();
      const since = t.lastCallId();
      const mark = logMark();
      t.step('She comments "guide" on the GUIDE post; meepzo-be sends the DM');
      await t.act('comment', { user: u, post_id: t.guidePost().id, text: 'guide' });
      const send = await t.waitFor(({ calls }) => calls.find((c) => c.id > since && c.code === 'B11' && c.user_id === String(u.id) && c.status === 200) || null, { timeout: 120_000 });
      t.must('meepzo-be sent the DM (B11 200)', send ? `call ${send.id}` : 'no B11', !!send);
      let M = null;
      try {
        M = JSON.parse(responseOf(send).body).message_id;
      } catch {}
      t.must('The fake answered a message_id M', M || 'none', !!M);
      const out = await pollSql(t, `SELECT o.instagram_message_id FROM app.instagram_outgoing_messages o JOIN app.contacts c ON c.id = o.contact_id JOIN app.channel_accounts ca ON ca.id = c.channel_account_id WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2`, [String(t.accountUserId), String(u.id)], (x) => x.some((o) => o.instagram_message_id === M), { timeout: 20_000 });
      await outgoingOf(t, [u]);
      t.expect('app.instagram_outgoing_messages.instagram_message_id = M', (out || []).map((o) => o.instagram_message_id).join(', ') || 'none', (out || []).some((o) => o.instagram_message_id === M));
      t.step('The fake sends the echo of M (late)');
      const echo = await t.waitFor(({ calls }) => calls.find((c) => c.id > since && c.code === 'A2' && requestBodyOf(c)?.entry?.[0]?.messaging?.[0]?.message?.mid === M) || null, { timeout: 30_000 });
      const eItem = requestBodyOf(echo)?.entry?.[0]?.messaging?.[0];
      t.expect('The echo is {sender: the account, recipient: her, message {mid: M, is_echo: true}}', eItem ? JSON.stringify(eItem).slice(0, 200) : 'no echo call', eItem?.sender?.id === String(t.accountUserId) && eItem?.recipient?.id === String(u.id) && eItem?.message?.is_echo === true);
      const er = responseOf(echo);
      t.expect('The echo answers 200 OK', `${er.status} ${er.body.trim().slice(0, 40)}`, er.status === 200 && er.body.trim() === 'OK');
      await t.sleep(1000);
      const rows = await rowsOf(t, `echo:${M}`, { n: 0, label: 'Rows of echo:M (none expected)' });
      t.expect('No row with event_key echo:<M>', `${rows?.length ?? 'query failed'} row(s)`, rows?.length === 0);
      await expectLog(t, 'API log: entry_stored with droppedEventCount 1 (our own echo dropped)', mark, { msg: 'instagram.webhook.entry_stored', where: (o) => String(o.instagramUserId) === String(t.accountUserId) }, { test: (o) => o.droppedEventCount === 1 && o.eventCount === 0 });
      t.step('Control: the owner types a DM to her by hand');
      const c = await t.act('owner_dm', { user: u, text: 'hand typed' });
      await expectRow(t, 'Owner DM (control)', `echo:${c.message_id}`, { event_kind: 'echo' });
    },
  },
  {
    ...base,
    id: 'S-EVENT-19',
    title: 'Echo to the account itself',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const acct = String(t.accountUserId);
      const mid = newMid(t, 'self-echo');
      t.step('Signed echo whose sender and recipient are the account');
      const r = await signedEntry(t, { messaging: [dmItem(t, { from: acct, to: acct, mid, text: 'x', message: { is_echo: true } })], label: 'signed echo to the account itself' });
      expectOk(t, r, 'Echo to itself');
      await expectRow(t, 'Echo to itself', `echo:${mid}`, { event_kind: 'echo', contact_instagram_user_id: null });
      t.step('Wait for intake');
      await expectRow(t, 'After intake', `echo:${mid}`, { status: 'failed', error_message: 'event_payload_invalid:contact_missing', next_attempt_at: null }, { until: (x) => x.some((e) => e.status !== 'received'), timeout: 60_000 });
    },
  },
  {
    ...base,
    id: 'S-EVENT-20',
    title: 'Kind edit',
    lane: 'any',
    restartMode: 'api-alone',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('She DMs "hi", then edits it');
      const d = await t.act('dm', { user: u, text: 'hi' });
      expectActOk(t, d, 'The DM');
      const a = await t.act('edit', { user: u, text: 'hi (edited)' });
      expectActOk(t, a, 'The edit');
      const it = sentItem(t, a);
      t.expect('The fake sent message_edit {mid: her DM, text, num_edit 1}', it?.message_edit ? JSON.stringify(it.message_edit) : 'none', it?.message_edit?.mid === d.message_id && it.message_edit.num_edit === 1);
      await expectRow(t, 'The edit', `edit:${d.message_id}:1`, { event_kind: 'edit', status: 'received', skip_reason: null });
      t.step('The same edit with num_edit 2');
      const r = await signedEntry(t, { messaging: [messagingItem(t, { from: u, message_edit: { mid: d.message_id, text: 'hi (edited twice)', num_edit: 2 } })], label: 'signed edit with num_edit 2' });
      expectOk(t, r, 'num_edit 2');
      await expectRow(t, 'num_edit 2', `edit:${d.message_id}:2`, { event_kind: 'edit' });
    },
  },
  {
    ...base,
    id: 'S-EVENT-21',
    title: 'Kind unsend',
    lane: 'any',
    restartMode: 'scaled-sweeps',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('She DMs "hi", then deletes it (SCALED_SWEEPS_ENABLED on)');
      const d = await t.act('dm', { user: u, text: 'hi' });
      expectActOk(t, d, 'The DM');
      const a = await t.act('delete', { user: u });
      expectActOk(t, a, 'The delete');
      const it = sentItem(t, a);
      t.expect('The fake sent message {mid: her DM, is_deleted: true}', it?.message ? JSON.stringify(it.message) : 'none', it?.message?.mid === d.message_id && it.message.is_deleted === true);
      await expectRow(t, 'The delete', `unsend:${d.message_id}`, { event_kind: 'unsend', skip_reason: null });
    },
  },
  {
    ...base,
    id: 'S-EVENT-22',
    title: 'Kind unsent',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('She DMs "hi", then deletes it (SCALED_SWEEPS_ENABLED off)');
      const d = await t.act('dm', { user: u, text: 'hi' });
      expectActOk(t, d, 'The DM');
      const a = await t.act('delete', { user: u });
      expectActOk(t, a, 'The delete');
      const it = sentItem(t, a);
      t.expect('The fake sent message {mid: her DM, is_deleted: true}', it?.message ? JSON.stringify(it.message) : 'none', it?.message?.mid === d.message_id && it.message.is_deleted === true);
      await expectRow(t, 'The delete', `deleted:${d.message_id}`, { event_kind: 'unsent', skip_reason: null });
    },
  },
  {
    ...base,
    id: 'S-EVENT-23',
    title: 'Kind seen',
    lane: 'any',
    timeoutMs: 3 * MIN,
    async run(t) {
      await baseSettings(t, 'price', 'used only so the app sends her a DM she can read');
      const u = t.newUser();
      t.step('The app sends her a DM (she DMs "price")');
      const { message } = await appDmTo(t, u);
      t.must('The app DM is in the fake chat', message?.id || 'none', !!message?.id);
      t.step('She reads it');
      const a = await t.act('read', { user: u });
      expectActOk(t, a, 'The read receipt');
      t.expect('The fake sent read {mid: the app DM}', JSON.stringify(sentItem(t, a)?.read || null), sentItem(t, a)?.read?.mid === message.id);
      await expectRow(t, 'The read receipt', `seen:${message.id}`, { event_kind: 'seen' });
      t.step('Signed read with no mid');
      const before = await t.sql('Event rows of the account before the empty read', 'SELECT count(*)::int AS n FROM app.instagram_webhook_events WHERE instagram_user_id = $1', [String(t.accountUserId)]);
      const mark = logMark();
      const r = await signedEntry(t, { messaging: [messagingItem(t, { from: u, read: {} })], label: 'signed read with no mid' });
      expectOk(t, r, 'Read with no mid');
      await t.sleep(1000);
      const after = await t.sql('Event rows of the account after the empty read', 'SELECT count(*)::int AS n FROM app.instagram_webhook_events WHERE instagram_user_id = $1', [String(t.accountUserId)]);
      t.expect('No new row for the read with no mid', `${before?.[0]?.n} → ${after?.[0]?.n}`, before?.[0]?.n != null && after?.[0]?.n === before[0].n);
      await expectLog(t, 'API log: entry_stored with droppedEventCount 1', mark, { msg: 'instagram.webhook.entry_stored', requestId: r.requestId }, { test: (o) => o.droppedEventCount === 1 });
    },
  },
  {
    ...base,
    id: 'S-EVENT-24',
    title: 'Kind unknown (messaging)',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      t.step('Signed opt-in item');
      const item = messagingItem(t, { from: u, timestamp: Date.now(), optin: { ref: 'x' } });
      const r = await signedEntry(t, { messaging: [item], label: 'signed opt-in item' });
      expectOk(t, r, 'Opt-in');
      await expectRow(t, 'Opt-in', `messaging:${metaSha(item)}`, { event_kind: 'unknown', status: 'skipped', skip_reason: 'unsupported', contact_instagram_user_id: u.id });
      t.step('The fake sends a story repost item');
      t.story({ name: `rp ${uniq(t)}` });
      const a = await t.act('story_repost', { user: u });
      expectActOk(t, a, 'Story repost');
      const it = sentItem(t, a);
      if (it) await expectRow(t, 'Story repost', `messaging:${metaSha(it)}`, { event_kind: 'unknown', status: 'skipped', skip_reason: 'unsupported', contact_instagram_user_id: u.id });
    },
  },
  {
    ...base,
    id: 'S-EVENT-25',
    title: 'Kind unknown (change)',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const value = { a: 1, run: uniq(t) };
      t.step('Signed change field foo');
      const r = await signedEntry(t, { changes: [changeItem('foo', value)], label: 'signed change with field foo' });
      expectOk(t, r, 'Field foo');
      await expectRow(t, 'Field foo', `change:foo:${metaSha(value)}`, { event_kind: 'unknown', status: 'skipped', skip_reason: 'unsupported', contact_instagram_user_id: null });
      t.log('The value carries a run id next to "a":1 (the list uses {"a":1}): a fixed value would be a repeat of an earlier run.');
    },
  },
  {
    ...base,
    id: 'S-EVENT-26',
    title: 'Unsupported message',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const mid = newMid(t, 'unsup');
      t.step('Signed message with is_unsupported');
      const r = await signedEntry(t, { messaging: [dmItem(t, { from: t.newUser(), mid, text: null, message: { is_unsupported: true } })], label: 'signed message with is_unsupported' });
      expectOk(t, r, 'Unsupported');
      await expectRow(t, 'Unsupported', `unsupported:${mid}`, { event_kind: 'unknown', status: 'skipped', skip_reason: 'unsupported', payload: null }, { withPayload: true });
    },
  },
  {
    ...base,
    id: 'S-EVENT-27',
    title: 'Handoff item',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      await accountRow(t, { label: 'The account before (routing_owned_elsewhere_at, last_handoff_reason)' });
      const T1 = Date.now() - 1500;
      const mid = newMid(t, 'ho');
      t.step('Signed hand-off notice (handoff_reason human_requested)');
      const r = await signedEntry(t, { messaging: [dmItem(t, { from: u, mid, text: 'x', timestamp: T1, message: { admin_text: 'Handed over', handoff_reason: 'human_requested' } })], label: 'signed hand-off notice (human_requested)' });
      expectOk(t, r, 'Hand-off notice');
      await expectRow(t, 'Hand-off notice', `handoff:${mid}`, { event_kind: 'unknown', status: 'skipped', skip_reason: 'unsupported' });
      const a1 = await accountRow(t, { label: 'The account after the notice' });
      expectFields(t, `app.instagram_accounts: routing_owned_elsewhere_at = the item's time (${new Date(T1).toISOString()}), last_handoff_reason = human_requested`, a1, { routing_owned_elsewhere_at: (v) => ms(v) === T1, last_handoff_reason: 'human_requested' });
      t.step('Again with handoff_reason "foo" and a later time');
      const T2 = Date.now() - 300;
      const mid2 = newMid(t, 'ho2');
      const r2 = await signedEntry(t, { messaging: [dmItem(t, { from: u, mid: mid2, text: 'x', timestamp: T2, message: { admin_text: 'Handed over', handoff_reason: 'foo' } })], label: 'signed hand-off notice (foo, later)' });
      expectOk(t, r2, 'Second notice');
      const a2 = await accountRow(t, { label: 'The account after the second notice' });
      expectFields(t, 'app.instagram_accounts: last_handoff_reason = other (an unknown reason), the time moved to the later notice', a2, { last_handoff_reason: 'other', routing_owned_elsewhere_at: (v) => ms(v) === T2 });
    },
  },
  {
    ...base,
    id: 'S-EVENT-28',
    title: 'Time in seconds or milliseconds',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const T = Math.floor((Date.now() - HOUR) / 1000);
      const [a, b, c] = [newMid(t, 'ts-s'), newMid(t, 'ts-ms'), newMid(t, 'ts-text')];
      t.step(`Three DMs with timestamp ${T}, ${T * 1000} and "${T * 1000}"`);
      const r = await signedEntry(t, { messaging: [dmItem(t, { from: u, mid: a, timestamp: T }), dmItem(t, { from: u, mid: b, timestamp: T * 1000 }), dmItem(t, { from: u, mid: c, timestamp: String(T * 1000) })], label: 'signed DMs with the time in s, ms and ms text' });
      expectOk(t, r, 'Three time forms');
      const rows = await rowsOf(t, [`message:${a}`, `message:${b}`, `message:${c}`], { n: 3, label: 'Rows of the three DMs' });
      t.expect(`The three rows have the same occurred_at = ${new Date(T * 1000).toISOString()}`, (rows || []).map((x) => `${x.event_key.split('-').slice(-2).join('-')}: ${iso(x.occurred_at)}`).join(' · ') || 'none', rows?.length === 3 && rows.every((x) => ms(x.occurred_at) === T * 1000));
      t.step('The same mid again is a repeat');
      const r2 = await signedEntry(t, { messaging: [dmItem(t, { from: u, mid: a, timestamp: T })], label: 'signed DM ts-s again (same mid)' });
      expectOk(t, r2, 'Same mid again');
      await t.sleep(1000);
      const again = await rowsOf(t, `message:${a}`, { label: 'Rows of ts-s after the repeat' });
      t.expect('The same mid is not saved again', `${again?.length ?? 'query failed'} row(s)`, again?.length === 1);
    },
  },
  {
    ...base,
    id: 'S-EVENT-29',
    title: 'Bad timestamp falls back',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const u = t.newUser();
      const E = Math.floor(Date.now() / 1000) - 300;
      const mids = [newMid(t, 'zero'), newMid(t, 'neg'), newMid(t, 'abc')];
      t.step(`Entry time ${E} with DMs timestamp 0, -5 and "abc"`);
      const r = await signedEntry(t, { entry: { time: E }, messaging: [dmItem(t, { from: u, mid: mids[0], timestamp: 0 }), dmItem(t, { from: u, mid: mids[1], timestamp: -5 }), dmItem(t, { from: u, mid: mids[2], timestamp: 'abc' })], label: 'signed DMs with bad timestamps (entry time set)' });
      expectOk(t, r, 'Bad timestamps');
      const rows = await rowsOf(t, mids.map((m) => `message:${m}`), { n: 3, label: 'Rows of the three DMs' });
      t.expect(`All three rows have occurred_at = the entry time ${new Date(E * 1000).toISOString()}`, (rows || []).map((x) => iso(x.occurred_at)).join(' · ') || 'none', rows?.length === 3 && rows.every((x) => ms(x.occurred_at) === E * 1000));
      t.step('Entry with no time and a DM with timestamp 0');
      const m4 = newMid(t, 'notime');
      const day0 = utcDay(Date.now());
      const r2 = await signedEntry(t, { entry: { time: null }, messaging: [dmItem(t, { from: u, mid: m4, timestamp: 0 })], label: 'signed DM with timestamp 0 and no entry time' });
      expectOk(t, r2, 'No time at all');
      const day1 = utcDay(Date.now());
      await expectRow(t, 'No time at all', `message:${m4}`, { occurred_at: null });
      const kr = await t.sql('Key row of the DM with no time', `SELECT k.event_day::text AS event_day FROM app.instagram_webhook_event_keys k JOIN app.channel_accounts ca ON ca.id = k.channel_account_id WHERE ca.provider_account_id = $1 AND k.event_key = $2`, [String(t.accountUserId), `message:${m4}`]);
      t.expect(`Its key's event_day is the day it was received (${day0})`, (kr || []).map((k) => k.event_day).join(', ') || 'none', kr?.length === 1 && (kr[0].event_day === day0 || kr[0].event_day === day1));
    },
  },
  {
    ...base,
    id: 'S-EVENT-30',
    title: 'Non-digit sender id',
    lane: 'any',
    timeoutMs: 2 * MIN,
    async run(t) {
      const mid = newMid(t, 'bad-sender');
      t.step('Signed DM with sender.id "abc"');
      const r = await signedEntry(t, { messaging: [dmItem(t, { from: 'abc', mid, text: 'hi' })], label: 'signed DM with sender id abc' });
      expectOk(t, r, 'Sender abc');
      await expectRow(t, 'Sender abc', `message:${mid}`, { event_kind: 'message', contact_instagram_user_id: null });
      t.step('Wait for intake');
      await expectRow(t, 'After intake', `message:${mid}`, { status: 'failed', error_message: 'event_payload_invalid:contact_missing', next_attempt_at: null, attempt_count: 1 }, { until: (x) => x.some((e) => e.status !== 'received'), timeout: 60_000 });
    },
  },
  {
    ...base,
    id: 'S-EVENT-31',
    title: 'Messages webhook seen mark',
    lane: 'any',
    needs: ['db_row_change'],
    timeoutMs: 4 * MIN,
    async run(t) {
      const params = [String(t.accountUserId)];
      const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
      const db = await openOwnerSession(t, { label: 'messages webhook marks' });
      const row = await seenRow(db, params);
      t.must("Setup: the account's app.instagram_accounts row (connected)", row ? `seen ${row.seen ?? 'NULL'}, missing ${row.missing ?? 'NULL'}` : 'no row', !!row);
      const ours = (await db.query('UPDATE app.instagram_accounts SET messages_webhook_missing_at = now() WHERE id = $1 RETURNING messages_webhook_missing_at::text AS missing', [row.id])).rows[0];
      t.log(`DB change: messages_webhook_missing_at ${row.missing ?? 'NULL'} → ${ours.missing} (the account flagged as missing messages)`);
      let seenSet = null;
      putBackMarks(t, row, () => ({ missing: ours.missing, seen: seenSet }));
      await accountRow(t, { label: 'The account before (after the DB change)' });
      t.step('A DM from the fake');
      let mark = logMark();
      const t1 = Date.now();
      const a = await t.act('dm', { user: t.newUser(), text: 'hi' });
      expectActOk(t, a, 'DM 1');
      await rowsOf(t, `message:${a.message_id}`);
      const s1 = (await pollSql(t, stampSql, params, (x) => x[0]?.messages_webhook_missing_at == null && ms(x[0]?.messages_webhook_seen_at) >= t1 - 2000, { timeout: 8000 }))?.[0];
      const seen1 = ms(s1?.messages_webhook_seen_at);
      t.expect('messages_webhook_missing_at is NULL', iso(s1?.messages_webhook_missing_at), s1?.messages_webhook_missing_at == null);
      t.expect('messages_webhook_seen_at is about now', `${row.seen ?? 'NULL'} → ${iso(seen1)}`, seen1 != null && seen1 >= t1 - 2000 && seen1 <= Date.now() + 2000);
      await expectLog(t, 'API log app.instagram_account.messages_webhook_restored', mark, { msg: 'app.instagram_account.messages_webhook_restored', where: (o) => o.channelAccountPublicId === cha });
      t.step('Within the hour, another DM');
      const b = await t.act('dm', { user: t.newUser(), text: 'hi again' });
      expectActOk(t, b, 'DM 2');
      await rowsOf(t, `message:${b.message_id}`);
      await t.sleep(1000);
      const s2 = (await pollSql(t, stampSql, params, null))?.[0];
      await accountRow(t, { label: 'The account after DM 2' });
      t.expect('messages_webhook_seen_at does not move within the hour', `${iso(seen1)} → ${iso(s2?.messages_webhook_seen_at)}`, ms(s2?.messages_webhook_seen_at) === seen1);
      t.step('DB change: messages_webhook_seen_at = 2 hours ago, then a DM');
      seenSet = (await db.query("UPDATE app.instagram_accounts SET messages_webhook_seen_at = now() - interval '2 hours' WHERE id = $1 RETURNING messages_webhook_seen_at::text AS seen", [row.id])).rows[0].seen;
      t.log(`DB change: messages_webhook_seen_at ${iso(s2?.messages_webhook_seen_at)} → ${seenSet} (2 h ago)`);
      await db.close();
      mark = logMark();
      const t3 = Date.now();
      const c = await t.act('dm', { user: t.newUser(), text: 'hi later' });
      expectActOk(t, c, 'DM 3');
      await rowsOf(t, `message:${c.message_id}`);
      const s3 = (await pollSql(t, stampSql, params, (x) => ms(x[0]?.messages_webhook_seen_at) >= t3 - 2000, { timeout: 8000 }))?.[0];
      await accountRow(t, { label: 'The account after DM 3' });
      const seen3 = ms(s3?.messages_webhook_seen_at);
      t.expect('messages_webhook_seen_at (2 hours old) moves to now', `${seenSet} → ${iso(seen3)}`, seen3 != null && seen3 >= t3 - 2000 && seen3 <= Date.now() + 2000);
      await expectLog(t, 'No messages_webhook_restored log line for DM 3', mark, { msg: 'app.instagram_account.messages_webhook_restored', where: (o) => o.channelAccountPublicId === cha }, { none: true });
    },
  },
  {
    ...base,
    id: 'S-EVENT-32',
    title: 'Comments do not count as messages webhook',
    lane: 'any',
    needs: ['db_row_change'],
    timeoutMs: 4 * MIN,
    async run(t) {
      const params = [String(t.accountUserId)];
      const cha = t.channelAccountId || (await t.meepzo.channelAccount())?.id;
      const u = t.newUser();
      await startLive(t);
      const story = t.story({ name: `ci ${uniq(t)}` });
      const post = t.post({ keyword: '' });
      const db = await openOwnerSession(t, { label: 'messages webhook missing' });
      const row = await seenRow(db, params);
      t.must("Setup: the account's app.instagram_accounts row (connected)", row ? `seen ${row.seen ?? 'NULL'}, missing ${row.missing ?? 'NULL'}` : 'no row', !!row);
      const ours = (await db.query('UPDATE app.instagram_accounts SET messages_webhook_missing_at = now() WHERE id = $1 RETURNING messages_webhook_missing_at::text AS missing', [row.id])).rows[0];
      await db.close();
      t.log(`DB change: messages_webhook_missing_at ${row.missing ?? 'NULL'} → ${ours.missing} (the account flagged as missing messages)`);
      putBackMarks(t, row, () => ({ missing: ours.missing, seen: null }));
      const s0 = (await pollSql(t, stampSql, params, null))?.[0];
      await accountRow(t, { label: 'The account before (after the DB change)' });
      const seen0 = ms(s0?.messages_webhook_seen_at);
      const mark = logMark();
      t.step('A comment, a Live comment, a mention and story numbers');
      const c = await t.act('comment', { user: u, post_id: post.id, text: 'hi' });
      const l = await t.act('live_comment', { user: u, text: 'hi' });
      const m = await t.act('mention', { user: u, where: 'caption' });
      const s = await t.act('story_insights', { story_id: story.id });
      for (const [label, r] of [['comment', c], ['Live comment', l], ['mention', m], ['story numbers', s]]) expectActOk(t, r, label);
      const rows = await rowsOf(t, [`comment:${c.comment_id}`, `live_comment:${l.comment_id}`, `mention:${m.media_id}`, `story_insight:${story.id}`], { n: 4, label: 'The four rows' });
      t.expect('The four events are saved (comment, live_comment, mention, story_insight)', (rows || []).map((x) => x.event_kind).join(', ') || 'none', rows?.length === 4);
      await t.sleep(1500);
      const s1 = (await pollSql(t, stampSql, params, null))?.[0];
      await accountRow(t, { label: 'The account after the four events' });
      t.expect('messages_webhook_missing_at is still set', `${ours.missing} → ${iso(s1?.messages_webhook_missing_at)}`, s1?.messages_webhook_missing_at != null && ms(s1.messages_webhook_missing_at) === ms(ours.missing));
      t.expect('messages_webhook_seen_at does not move for them', `${iso(seen0)} → ${iso(s1?.messages_webhook_seen_at)}`, ms(s1?.messages_webhook_seen_at) === seen0);
      const restored = readLog(mark, { msg: 'app.instagram_account.messages_webhook_restored', where: (o) => o.channelAccountPublicId === cha });
      t.expect('No messages_webhook_restored log line', restored.length ? logText(restored) : 'none', restored.length === 0);
      t.step('Control: a DM');
      const t2 = Date.now();
      const d = await t.act('dm', { user: t.newUser(), text: 'hi' });
      expectActOk(t, d, 'The control DM');
      await rowsOf(t, `message:${d.message_id}`);
      const s2 = (await pollSql(t, stampSql, params, (x) => x[0]?.messages_webhook_missing_at == null, { timeout: 8000 }))?.[0];
      await accountRow(t, { label: 'The account after the control DM' });
      t.expect('Control: the flag is cleared (messages_webhook_missing_at NULL)', `${ours.missing} → ${iso(s2?.messages_webhook_missing_at)}`, s2?.messages_webhook_missing_at == null);
      t.log(`Control DM: messages_webhook_seen_at ${iso(seen0)} → ${iso(s2?.messages_webhook_seen_at)} (sent ${iso(t2)}); restored line ${readLog(mark, { msg: 'app.instagram_account.messages_webhook_restored', where: (o) => o.channelAccountPublicId === cha }).length ? 'written' : 'not written'}`);
    },
  },
];
