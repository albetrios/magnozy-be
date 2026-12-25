// The person-path engine of the flow list (SINGLE-TEST-CASES.md groups PCMT, PSTORY, PTAG): the same 8 paths for each
// way to start. Not a case file (it starts with "_"). Owner: the PCMT/PSTORY/PTAG agent (only it edits this file;
// the PDM agent may read it and keeps its own _paths-dm.js).
//
//   WAYS   8 ways to start: comment, live_comment, ad_comment, story_reply, story_mention, story_repost, tag_added,
//          tag_removed. Each way knows how to make its automation, how the person starts it, how she starts it
//          "again" (same target) and "on a new target", and what meepzo-be names a held start.
//   PATHS  '01' … '08': does every step · follows when asked · taps twice fast · never taps (needs move_time) ·
//          wrong email then good · never answers the email (needs move_time) · types STOP · finishes, starts again.
//   pathCase({ id, group, way, path, relatedTo }) → one case definition (title = "<Way>: <path title>").
//
// Every automation has the same steps (the list's Setup): hello with a "next" button (+ the 60-min nudge for the ways
// where she wrote first: story reply / mention / repost; go-live refuses it for the others), follow, email (two
// wordings, so an ask again uses the other one), 2 list messages (the 2nd one 1 minute after the 1st), tags.
// Comment and ad comment also have the public reply and the hide on.
//
// meepzo-be (READ ONLY) that this follows: automation-run.service.ts (tapOurButton 1887-1941, keepEarlyHelloTap 1949,
// takeHelloAnswer 2293, takeQuestionAnswer 2343-2385, commentGate 1680-1712, startFromMatch 2463-2511, startRun
// 2520-2620, proceed 2748, afterHelloSent 3538-3586, completeRun 3094-3117, expireWaitingRuns 1063, startTagRun 650),
// automation-run-step.util.ts (once keys 171-289), instagram-webhook-intake.processor.ts (stop words 449-469, the
// log line app.instagram_webhook.event_taken_in with `handling` 2295), automation.validator.ts:661-666 (nudge).
import {
  DAY,
  HOUR,
  MIN,
  dmDelivery,
  eventsByKeys,
  expectLog,
  expectOk,
  logMark,
  makeAutomation,
  newAd,
  pollSql,
  signedPost,
  startLive,
  uniqWord,
  useSettings,
  waitSql,
} from './_flow.js';
import { dmsOf, fromApp, isPrivateReply, noFailedChecks, toRecipientId, waitUser } from './_helpers.js';

const APP = '/api/v1/app';

/* ================================================================== */
/* Texts of the path automations (every DM is known by its text)        */
/* ================================================================== */

export const P = {
  hello: 'TI path hello: want the free guide?',
  helloButton: 'Send me the link',
  follow: 'TI path follow: please follow us first, then tap the button.',
  profile: 'Visit profile',
  following: "I'm following",
  emailA: 'TI path email A: please share your email to continue!',
  emailB: 'TI path email B: what is your email address?',
  m1: 'TI path message 1: here is your link!',
  m1Button: 'Open the link',
  m1Url: 'https://example.com/flow',
  m2: 'TI path message 2: all done, thank you!',
  publicReply: 'Sent you a DM!',
  goodEmail: 'test@example.com',
};

/** What one DM call is, by its text: hello (also the nudge: same text), follow, email, m1, m2 or other. */
export function kindOf(c) {
  const r = (c && c.request) || '';
  if (r.includes(P.m2)) return 'm2';
  if (r.includes(P.m1)) return 'm1';
  if (r.includes('TI path email')) return 'email';
  if (r.includes(P.follow)) return 'follow';
  if (r.includes(P.hello)) return 'hello';
  return 'other';
}
/** Which email wording a question DM used: 'A', 'B' or null. */
const wordingOf = (c) => (String(c?.request || '').includes(P.emailA) ? 'A' : String(c?.request || '').includes(P.emailB) ? 'B' : null);
const short = (c, n = 170) => (c ? `#${c.id} ${c.status} ${String(c.request || '').replace(/\s+/g, ' ').slice(0, n)}` : 'none');
const seq = (cs) => cs.map(kindOf).join(' → ') || 'none';

/** Every DM (B11 200) to this user after a call id. */
export const dmsAfter = (t, u, after) => dmsOf(t.calls({ user: u, after })).filter((c) => c.status === 200);
/** The DMs of THIS case's automation (known by their texts) after a call id; others are noted, not counted. */
export function myDmsAfter(t, u, after) {
  const all = dmsAfter(t, u, after);
  noteForeign(t, all.filter((c) => kindOf(c) === 'other'));
  return all.filter((c) => kindOf(c) !== 'other');
}
/** A DM that is not from this case's automation (another case's automation still live on this account): a note. */
function noteForeign(t, cs) {
  t._foreignSeen ||= new Set();
  const fresh = cs.filter((c) => !t._foreignSeen.has(c.id));
  if (!fresh.length) return;
  for (const c of fresh) t._foreignSeen.add(c.id);
  const what = fresh.map((c) => `#${c.id} "${(/"text":\s*"([^"]{0,80})/.exec(c.request || '') || [])[1] || '?'}"`).join(', ');
  t.log(`A DM from ANOTHER automation came to her (not this case's; not counted): ${what}`);
  if (!/another automation/.test(t.note || '')) t.note = [t.note, `A DM from another automation (another case's, still live on this account) reached her: ${what}. Not counted in this case's checks.`].filter(Boolean).join(' ');
}

/** The first DM (B11 200) to this user after a call id whose kind is one of kinds (null = any), or null at the timeout. */
export async function waitDm(t, u, after, kinds = null, timeout = 180_000) {
  const ok = (c) => c.status === 200 && (!kinds || kinds.includes(kindOf(c)));
  const cs = await waitUser(t, u, after, (x) => dmsOf(x).some(ok), timeout);
  return dmsOf(cs).find(ok) || null;
}

/* ================================================================== */
/* Read-only database proof (magnozy_ti)                                  */
/* ================================================================== */

const RUNS_SQL = `SELECT r.public_id, r.status, r.current_step, r.waiting_for, r.cancel_reason, r.trigger_type, r.once_key,
  r.started_at, r.waiting_since_at, r.direct_message_sent_at, r.completed_at, r.cancelled_at
FROM app.automation_runs r
JOIN app.automations a ON a.organization_id = r.organization_id AND a.id = r.automation_id
JOIN app.contacts c ON c.organization_id = r.organization_id AND c.id = r.contact_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE a.public_id = $1 AND c.instagram_user_id = $2 AND ca.provider_account_id = $3
ORDER BY r.started_at, r.id`;

const OUT_SQL = `SELECT o.message_type, o.status, o.reason, o.asks, o.wording_number, o.lane, o.channel, o.not_before, o.sent_at, o.created_at
FROM app.instagram_outgoing_messages o
JOIN app.automations a ON a.organization_id = o.organization_id AND a.id = o.automation_id
JOIN app.contacts c ON c.organization_id = o.organization_id AND c.id = o.contact_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE a.public_id = $1 AND c.instagram_user_id = $2 AND ca.provider_account_id = $3
ORDER BY o.id`;

const RUN_EVENTS_SQL = `SELECT e.event_type, e.status, e.created_at
FROM app.automation_run_events e
JOIN app.automation_runs r ON r.organization_id = e.organization_id AND r.id = e.automation_run_id AND r.started_at = e.automation_run_started_at
JOIN app.automations a ON a.organization_id = r.organization_id AND a.id = r.automation_id
JOIN app.contacts c ON c.organization_id = r.organization_id AND c.id = r.contact_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE a.public_id = $1 AND c.instagram_user_id = $2 AND ca.provider_account_id = $3
ORDER BY e.created_at`;

const COUNTS_SQL = `SELECT COALESCE(sum(k.runs_started), 0)::int AS runs_started, COALESCE(sum(k.taps), 0)::int AS taps,
  COALESCE(sum(k.typed_answers), 0)::int AS typed_answers, COALESCE(sum(k.followers_gained), 0)::int AS followers_gained
FROM app.automation_counts k
JOIN app.automations a ON a.organization_id = k.organization_id AND a.id = k.automation_id
WHERE a.public_id = $1`;

const OUTCOMES_SQL = `SELECT o.outcome, o.reason, sum(o.count)::int AS n
FROM app.automation_outcome_day_counts o
JOIN app.automations a ON a.organization_id = o.organization_id AND a.id = o.automation_id
WHERE a.public_id = $1
GROUP BY o.outcome, o.reason ORDER BY o.outcome, o.reason`;

const CONTACT_SQL = `SELECT c.public_id, c.username, c.email, c.tags, c.is_following_account, c.opted_out_at, c.came_in_via
FROM app.contacts c JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2 AND c.deleted_at IS NULL`;

const TAG_EVENTS_SQL = `SELECT e.tag, e.kind, e.source, e.chain_number, e.created_at, e.done_at
FROM app.contact_tag_events e
JOIN app.contacts c ON c.organization_id = e.organization_id AND c.id = e.contact_id
JOIN app.channel_accounts ca ON ca.id = c.channel_account_id
WHERE ca.provider_account_id = $1 AND c.instagram_user_id = $2
ORDER BY e.id`;

const pr = (t, s, u) => [String(s.auto.id), String(u.id), String(t.accountUserId)];
const runLine = (rows) => (rows || []).map((r) => `${r.status}${r.waiting_for ? `/${r.waiting_for}` : ''}${r.cancel_reason ? `/${r.cancel_reason}` : ''}${r.once_key ? ` [${r.once_key}]` : ''}`).join(', ') || 'no run';
const outLine = (rows) => (rows || []).map((m) => `${m.message_type}:${m.status}${m.reason ? `/${m.reason}` : ''}`).join(', ') || 'none';

/** The runs of this person in this case's automation; waits (quietly) for until(rows) first. */
export const runRows = (t, s, u, until, label = 'Runs of this person in the case automation', timeout = 90_000) =>
  waitSql(t, label, RUNS_SQL, pr(t, s, u), until, { timeout, every: 2000 });
export const outRows = (t, s, u, label = 'Messages meepzo-be planned for this person (case automation)', until, timeout = 30_000) =>
  waitSql(t, label, OUT_SQL, pr(t, s, u), until, { timeout, every: 2000 });
export const runEventRows = (t, s, u, label = 'Run events of this person (app.automation_run_events)') => t.sql(label, RUN_EVENTS_SQL, pr(t, s, u));
export async function countsOf(t, s, label = 'The automation counts (app.automation_counts, all slots)', until, timeout = 30_000) {
  const rows = await waitSql(t, label, COUNTS_SQL, [String(s.auto.id)], until, { timeout, every: 2000 });
  return rows && rows[0] ? rows[0] : null;
}
export const outcomeRows = (t, s, label = 'Outcome counts of the case automation (app.automation_outcome_day_counts)', until, timeout = 30_000) =>
  waitSql(t, label, OUTCOMES_SQL, [String(s.auto.id)], until, { timeout, every: 2000 });
export async function contactRow(t, u, label = 'Her contact', until, timeout = 30_000) {
  const rows = await waitSql(t, label, CONTACT_SQL, [String(t.accountUserId), String(u.id)], until, { timeout, every: 2000 });
  return rows && rows[0] ? rows[0] : null;
}
const tagsOf = (c) => (Array.isArray(c?.tags) ? c.tags : typeof c?.tags === 'string' ? c.tags.replace(/[{}"]/g, '').split(',').filter(Boolean) : []);

/** The event row of one webhook key, after intake finished it (processed / skipped / failed). */
async function eventOf(t, key, label) {
  const rows = await eventsByKeys(t, [key], { label, until: (r) => r.length > 0 && r.every((e) => !['received', 'queued'].includes(e.status)), timeout: 90_000 });
  return rows && rows[0] ? rows[0] : null;
}
const evLine = (e) => (e ? `${e.event_key} → ${e.event_kind} ${e.status}${e.skip_reason ? ` skip ${e.skip_reason}` : ''} · ignored_reason ${e.ignored_reason ?? 'null'}` : 'no event row');

/* ================================================================== */
/* meepzo-be API helpers (normal routes)                                 */
/* ================================================================== */

async function chaOf(t) {
  return t.channelAccountId || (await t.meepzo.channelAccount())?.id;
}

/** meepzo-be's contact of a fake user (API: GET /app/contacts), waiting until it exists. */
async function apiContact(t, u, timeout = 90_000) {
  const cha = await chaOf(t);
  const end = Date.now() + timeout;
  for (;;) {
    const c = await t.meepzo.lib.findContact(t.env, await t.meepzo.token(), { channelAccountId: cha, username: u.username }).catch(() => null);
    if (c || Date.now() > end) return c;
    await t.sleep(2000);
  }
}

/** A team member changes her tags (PATCH /api/v1/app/contacts/:contact_id). Returns the API answer. */
async function changeTags(t, s, { add, remove }) {
  const body = add ? { add_tags: [add] } : { remove_tags: [remove] };
  const r = await t.meepzo.call('PATCH', `${APP}/contacts/${s.contact.id}`, { body, idempotent: true });
  t.log(`PATCH contact ${s.contact.id} ${JSON.stringify(body)} → ${r.status}`);
  return r;
}

/* ================================================================== */
/* The 8 ways to start                                                   */
/* ================================================================== */

/**
 * Each way: label (the list's prefix), trigger, comment (first DM is a private reply), replyHide (public reply + hide
 * on), sheFirst (the hello may have the nudge), tag (a tag start: no webhook event), once (meepzo-be's held reason),
 * setup(t, s) → automation spec, prepare(t, s, u) (before the start), start(t, s, u) → { status, key },
 * again(t, s, u) (the same start, same target) and fresh(t, s, u) (the same start on a new target; null = none),
 * afterStop: 'restart' (a keyword comment clears the opt-out) | 'opted_out' (she stays opted out).
 * afterDone: 'held' (the same target is held by the once key) | 'new' (a new tag event starts a new run).
 * freshAfterStop / freshAfterDone: also start on a new target (new post, new Live, another story) and expect a new run.
 */
export const WAYS = {
  comment: {
    label: 'Comment',
    trigger: 'comment',
    comment: true,
    replyHide: true,
    once: 'once_per_post',
    afterStop: 'restart',
    afterDone: 'held',
    freshAfterStop: true,
    freshAfterDone: true,
    startText: 'comments the keyword on a post (any-post automation)',
    async setup(t, s) {
      s.kw = uniqWord(t, 'kw');
      s.post = t.post({ keyword: s.kw });
      return { trigger: 'comment', keywords: [s.kw], scope: 'any', publicReply: true, hide: true };
    },
    start: async (t, s, u, post = s.post) => {
      const r = await t.act('comment', { user: u, post_id: post.id, text: s.kw });
      return { ...r, key: `comment:${r.comment_id}` };
    },
    again: (t, s, u) => WAYS.comment.start(t, s, u),
    fresh: (t, s, u) => WAYS.comment.start(t, s, u, t.post({ keyword: s.kw })),
    freshText: 'the same keyword comment on a NEW post',
  },
  live_comment: {
    label: 'Live comment',
    trigger: 'live_comment',
    comment: true,
    replyHide: false,
    once: 'once_per_post',
    afterStop: 'restart',
    afterDone: 'held',
    freshAfterStop: true,
    freshAfterDone: false,
    startText: 'comments the keyword on the Live (any_live automation)',
    async setup(t, s) {
      s.kw = uniqWord(t, 'kw');
      s.live = await startLive(t, `TI ${t.def.id} Live`);
      t.must('The fake has a Live going', s.live?.id || JSON.stringify(s.live), !!s.live?.id);
      return { trigger: 'live_comment', keywords: [s.kw], scope: 'any_live' };
    },
    start: async (t, s, u, live = s.live) => {
      const r = await t.act('live_comment', { user: u, text: s.kw, live_id: live.id });
      return { ...r, key: `live_comment:${r.comment_id}` };
    },
    again: (t, s, u) => WAYS.live_comment.start(t, s, u),
    async fresh(t, s, u) {
      await t.fakeApi('POST', '/test/live', { on: false });
      const live = await startLive(t, `TI ${t.def.id} Live 2`);
      t.log(`second Live ${live?.id} (the first ${s.live.id} ended)`);
      return WAYS.live_comment.start(t, s, u, live);
    },
    freshText: 'the same keyword comment on a NEW Live (the first one ended)',
  },
  ad_comment: {
    label: 'Ad comment',
    trigger: 'ad_comment',
    comment: true,
    replyHide: true,
    once: 'once_per_post',
    afterStop: 'restart',
    afterDone: 'held',
    startText: 'comments the keyword on the ad',
    async setup(t, s) {
      s.kw = uniqWord(t, 'kw');
      s.post = t.post({ keyword: s.kw });
      s.ad = await newAd(t, s.post);
      t.must('The fake made the ad', s.ad?.id || JSON.stringify(s.ad), !!s.ad?.id);
      return { trigger: 'ad_comment', keywords: [s.kw], adId: String(s.ad.id), publicReply: true, hide: true };
    },
    start: async (t, s, u) => {
      const r = await t.act('ad_comment', { user: u, text: s.kw, ad_id: s.ad.id });
      return { ...r, key: `comment:${r.comment_id}` };
    },
    again: (t, s, u) => WAYS.ad_comment.start(t, s, u),
    fresh: null,
  },
  story_reply: {
    label: 'Story reply',
    trigger: 'story_reply',
    sheFirst: true,
    once: 'once_per_story',
    afterStop: 'opted_out',
    afterDone: 'held',
    freshAfterDone: true,
    startText: 'replies the keyword to a story (any-story automation)',
    async setup(t, s) {
      s.kw = uniqWord(t, 'kw');
      s.story = t.story({ keyword: s.kw, name: `TI ${t.def.id} story` });
      return { trigger: 'story_reply', keywords: [s.kw], scope: 'any' };
    },
    start: async (t, s, u, story = s.story) => {
      const r = await t.act('story_reply', { user: u, story_id: story.id, text: s.kw });
      return { ...r, key: `message:${r.message_id}` };
    },
    again: (t, s, u) => WAYS.story_reply.start(t, s, u),
    fresh: (t, s, u) => WAYS.story_reply.start(t, s, u, t.story({ keyword: s.kw, name: `TI ${t.def.id} story 2` })),
    freshText: 'a reply with the keyword to ANOTHER story',
  },
  story_mention: {
    label: 'Story mention',
    trigger: 'story_mention',
    sheFirst: true,
    once: 'once_per_story',
    afterStop: 'opted_out',
    afterDone: 'held',
    exclusiveTrigger: true,
    startText: 'mentions the account in her story',
    async setup() {
      return { trigger: 'story_mention' };
    },
    start: async (t, s, u) => {
      const r = await t.act('story_mention', { user: u });
      return { ...r, key: `message:${r.message_id}` };
    },
    again: (t, s, u) => WAYS.story_mention.start(t, s, u),
    fresh: null,
  },
  story_repost: {
    label: 'Story repost',
    trigger: 'story_repost',
    sheFirst: true,
    once: 'once_per_story',
    afterStop: 'opted_out',
    afterDone: 'held',
    exclusiveTrigger: true,
    startText: "shares the account's story in a DM (attachment ig_story)",
    async setup(t, s) {
      s.story = t.story({ name: `TI ${t.def.id} story` });
      return { trigger: 'story_repost' };
    },
    start: async (t, s, u) => {
      const r = await t.act('story_share', { user: u, story_id: s.story.id, attachment_type: 'ig_story' });
      return { ...r, key: `message:${r.message_id}` };
    },
    again: (t, s, u) => WAYS.story_repost.start(t, s, u),
    fresh: null,
  },
  tag_added: {
    label: 'Tag added',
    trigger: 'tag_added',
    tag: true,
    once: 'once_per_tag_event',
    afterStop: 'opted_out',
    afterDone: 'new',
    startText: 'a team member adds the trigger tag to her (she DMed "hi" first)',
    async setup(t, s) {
      s.tag = `ti-${uniqWord(t, 'tag')}`.slice(0, 40);
      return { trigger: 'tag_added', tag: s.tag };
    },
    async prepare(t, s, u) {
      await openChat(t, s, u);
    },
    start: async (t, s) => {
      const r = await changeTags(t, s, { add: s.tag });
      return { status: r.status, api: r };
    },
    async again(t, s) {
      const off = await changeTags(t, s, { remove: s.tag });
      t.expect('meepzo-be took the tag off first (PATCH 200)', `${off.status} ${t.meepzo.lib.brief(off).slice(0, 120)}`, off.status === 200);
      const r = await changeTags(t, s, { add: s.tag });
      return { status: r.status, api: r };
    },
    fresh: null,
    againText: 'a team member removes the tag and adds it again',
  },
  tag_removed: {
    label: 'Tag removed',
    trigger: 'tag_removed',
    tag: true,
    once: 'once_per_tag_event',
    afterStop: 'opted_out',
    afterDone: 'new',
    startText: 'a team member removes the trigger tag from her (she DMed "hi" first and had the tag)',
    async setup(t, s) {
      s.tag = `ti-${uniqWord(t, 'tag')}`.slice(0, 40);
      return { trigger: 'tag_removed', tag: s.tag };
    },
    async prepare(t, s, u) {
      await openChat(t, s, u);
      const on = await changeTags(t, s, { add: s.tag });
      t.expect('She has the trigger tag first (PATCH add_tags 200)', `${on.status} ${t.meepzo.lib.brief(on).slice(0, 120)}`, on.status === 200);
    },
    start: async (t, s) => {
      const r = await changeTags(t, s, { remove: s.tag });
      return { status: r.status, api: r };
    },
    async again(t, s) {
      const on = await changeTags(t, s, { add: s.tag });
      t.expect('meepzo-be put the tag back first (PATCH 200)', `${on.status} ${t.meepzo.lib.brief(on).slice(0, 120)}`, on.status === 200);
      const r = await changeTags(t, s, { remove: s.tag });
      return { status: r.status, api: r };
    },
    fresh: null,
    againText: 'a team member adds the tag and removes it again',
  },
};

/** Tag ways: she DMs "hi" (her chat opens, meepzo-be makes her contact), then the contact id is read from the API. */
async function openChat(t, s, u) {
  t.step(`@${u.username} DMs "hi" (her chat is open)`);
  const r = await t.act('dm', { user: u, text: 'hi' });
  t.expect('meepzo-be answered her "hi" DM with 200', r.status, r.status === 200);
  s.contact = await apiContact(t, u);
  t.must('meepzo-be has her contact (GET /app/contacts)', s.contact ? s.contact.id : 'none in 90 s', !!s.contact);
}

/* ================================================================== */
/* Making the automation                                                 */
/* ================================================================== */

/** The steps of every path automation (the list's Setup). nudge only for the ways where she wrote first. */
function pathSteps(w, s, { nudge }) {
  return {
    hello: { on: true, ...(nudge ? { nudge: true } : {}), versions: [{ text: P.hello, buttons: [{ title: P.helloButton, action: 'next' }] }] },
    follow: { on: true, versions: [{ text: P.follow, profile_button_title: P.profile, following_button_title: P.following }] },
    email: { on: true, wordings: [P.emailA, P.emailB] },
    messages: [
      { kind: 'text', wait_minutes: 0, text: P.m1, buttons: [{ title: P.m1Button, url: P.m1Url }] },
      { kind: 'text', wait_minutes: 1, text: P.m2 },
    ],
    tags: { on: true, list: [s.doneTag] },
  };
}

/** Makes the case's automation live (deleted when the case ends). Returns the state s. */
async function setupWay(t, w) {
  const s = {};
  s.doneTag = `ti-done-${uniqWord(t, 'done')}`.slice(0, 40);
  t.step(`make the ${w.label.toLowerCase()} automation live (hello + follow + email + 2 messages + tags${w.sheFirst ? ', nudge on' : ''}${w.replyHide ? ', public reply + hide on' : ''})`);
  const spec = await w.setup(t, s);
  s.auto = await makeAutomation(t, { ...spec, label: w.trigger, steps: pathSteps(w, s, { nudge: !!w.sheFirst }) });
  s.cha = await chaOf(t);
  useSettings(t, s.auto, [w.sheFirst ? 'hello nudge on (60 min)' : 'no nudge (go-live refuses it for this way)', 'email: 2 wordings', 'message 2 waits 1 min', `tags step adds ${s.doneTag}`, s.kw ? `keyword ${s.kw}` : null, s.tag ? `trigger tag ${s.tag}` : null].filter(Boolean).join(' · '));
  if (w.exclusiveTrigger) {
    // No keyword: the oldest live automation of this way takes the event. Another one on this account would win.
    // Another case's automation can stay live a short while after its case ended: wait up to 90 s for it to go.
    let others = [];
    for (const end = Date.now() + 90_000; ; ) {
      const list = await t.meepzo.lib.listAutomations(t.env, await t.meepzo.token(), { channelAccountId: s.cha }).catch(() => []);
      others = list.filter((a) => a.trigger_type === w.trigger && a.status === 'live' && a.id !== s.auto.id);
      if (!others.length || Date.now() > end) break;
      await t.sleep(5000);
    }
    t.must(`No other live ${w.trigger} automation on this account (it would take the event first)`, others.map((a) => `${a.name} (${a.id})`).join(', ') || 'none', others.length === 0);
  }
  return s;
}

/* ================================================================== */
/* Shared steps of the paths                                             */
/* ================================================================== */

/** The person starts it; the hello DM must come (private reply for a comment way, else a direct DM). */
async function startAndHello(t, w, s, u) {
  if (w.prepare) await w.prepare(t, s, u);
  t.step(`@${u.username} starts it: ${w.startText}`);
  const since = t.lastCallId();
  const r = await w.start(t, s, u);
  t.expect(`meepzo-be answered the start with 200 (${w.tag ? 'PATCH contact' : 'webhook'})`, r.status, r.status === 200);
  s.firstKey = r.key || null;
  const hello = await waitDm(t, u, since, ['hello'], 180_000);
  t.must(`The hello DM came (B11 200, "${P.helloButton}" button)`, hello ? short(hello) : 'none in 3 min', !!hello);
  if (w.comment) t.expect('The first DM is a private reply to the comment (recipient.comment_id)', short(hello, 120), isPrivateReply(hello));
  else t.expect('The first DM is a direct DM (recipient.id), not a private reply', short(hello, 120), toRecipientId(hello) && !isPrivateReply(hello));
  const req = String(hello.request || '');
  t.expect(`The hello carries the "next" postback button "${P.helloButton}"`, req.includes('"postback"') ? 'postback button' : 'no postback button', req.includes('"postback"') && req.includes(P.helloButton));
  return { r, hello, since };
}

/** The public reply and the hide (comment / ad comment: on; Live comment: never; other ways: none). */
async function expectReplyAndHide(t, w, u, since, hello) {
  if (w.replyHide) {
    const cs = await waitUser(t, u, since, (x) => fromApp(x, 'B12').some((c) => c.status === 200) && fromApp(x, 'B20').some((c) => c.status === 200), 120_000);
    const b12 = fromApp(cs, 'B12');
    const b20 = fromApp(cs, 'B20');
    t.expect('The public reply went (B12 POST /{comment_id}/replies, 200)', b12.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none', b12.some((c) => c.status === 200));
    t.expect('The hide went (B20 POST /{comment_id}?hide=true, 200)', b20.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none', b20.some((c) => c.status === 200));
    const first = [...b12, ...b20].sort((a, b) => a.id - b.id)[0];
    t.expect('The private reply went first, then the public reply and the hide', `hello #${hello.id}, first reply/hide #${first ? first.id : '-'}`, !first || first.id > hello.id);
  } else {
    await t.sleep(5000);
    const cs = t.calls({ user: u, after: since });
    const extra = [...fromApp(cs, 'B12'), ...fromApp(cs, 'B20')];
    t.expect(`No public reply and no hide (${w.label})`, extra.map((c) => `${c.code} #${c.id}`).join(', ') || 'none', extra.length === 0);
  }
}

/**
 * The fake's own row of an app message to her with this text (its id = Meta's mid): the newest, or the oldest.
 * Taps name the message, so a DM of ANOTHER automation in her chat (another case's automation that is still live
 * on this account for a moment after its case ended) is never tapped by mistake.
 */
function appMessageId(t, u, text, { oldest = false } = {}) {
  const dir = oldest ? 'ASC' : 'DESC';
  const row = t.ctx.db.prepare(`SELECT id FROM messages WHERE user_id = ? AND sender = 'app' AND text LIKE ? ORDER BY created_at ${dir}, rowid ${dir} LIMIT 1`).get(String(u.id), `%${text}%`);
  return row ? row.id : null;
}
const helloMessageId = (t, u) => appMessageId(t, u, P.hello, { oldest: true });

/** She taps the hello's "next" button (on the newest hello of this case, or on a given fake message id). */
function tapHello(t, u, messageId) {
  const id = messageId || appMessageId(t, u, P.hello);
  t.must('The fake has the hello of this case in her chat (to tap it)', id || 'none', !!id);
  return t.act('tap', { user: u, message_id: id, title: P.helloButton });
}
/** She taps "I'm following" on this case's follow ask. */
function tapFollowing(t, u) {
  const id = appMessageId(t, u, P.follow);
  t.must('The fake has the follow ask of this case in her chat (to tap it)', id || 'none', !!id);
  return t.act('tap', { user: u, message_id: id, title: P.following });
}

/** The email question as meepzo-be sends it: one of the wordings, plain text (no quick_replies). */
function expectEmailQuestion(t, q, label = 'The email question') {
  const req = String(q?.request || '');
  t.expect(`${label} uses one of the step's wordings`, wordingOf(q) ? `wording ${wordingOf(q)}` : short(q, 120), !!wordingOf(q));
  t.expect(`${label} is plain text (no quick_replies, no buttons)`, req.includes('quick_replies') ? 'has quick_replies' : req.includes('"buttons"') ? 'has buttons' : 'plain text', !req.includes('quick_replies') && !req.includes('"buttons"'));
}

/** Tap → (follow check) → the email question. Returns the email question DM. She must already follow. */
async function tapToEmail(t, w, s, u) {
  t.step(`tap "${P.helloButton}"`);
  const after = t.lastCallId();
  const tap = await tapHello(t, u);
  t.expect('meepzo-be answered the tap with 200', tap.status, tap.status === 200);
  const q = await waitDm(t, u, after, ['email', 'follow', 'm1', 'm2'], 180_000);
  t.must('After the tap the email question came (she follows: no follow ask)', q ? `${kindOf(q)}: ${short(q, 120)}` : 'nothing in 3 min', !!q && kindOf(q) === 'email');
  const b10 = fromApp(t.calls({ user: u, after }), 'B10').filter((c) => c.id < q.id);
  t.expect('meepzo-be read her follow before the question (B10, 200)', b10.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none', b10.some((c) => c.status === 200));
  return { q, tap, after };
}

/** She answers the email with a plain DM; message 1, then message 2 (1 minute later) must come; the run completes. */
async function emailToDone(t, w, s, u, { text = P.goodEmail } = {}) {
  t.step(`answer the email question with a DM: ${text}`);
  const after = t.lastCallId();
  const r = await t.act('dm', { user: u, text });
  t.expect('meepzo-be answered the email DM with 200', r.status, r.status === 200);
  const m1 = await waitDm(t, u, after, ['m1', 'm2', 'email'], 180_000);
  t.must('Message 1 came after the email answer', m1 ? `${kindOf(m1)}: ${short(m1, 120)}` : 'nothing in 3 min', !!m1 && kindOf(m1) === 'm1');
  t.step('wait for message 2 (its wait is 1 minute)');
  const m2 = await waitDm(t, u, m1.id, ['m2'], 240_000);
  t.must('Message 2 came', m2 ? short(m2, 120) : 'nothing in 4 min', !!m2);
  const gap = Math.round((m2.created_at - m1.created_at) / 1000);
  t.expect('Message 2 went after its 1-minute wait (≥ 55 s after message 1)', `${gap} s after message 1`, gap >= 55);
  const rows = await runRows(t, s, u, (x) => x.some((y) => y.status === 'completed'), 'Runs of this person (expect: completed)');
  const run = rows && rows[rows.length - 1];
  t.expect('meepzo-be: the run is completed', runLine(rows), !!run && run.status === 'completed');
  const c = await contactRow(t, u, 'Her contact (expect: the email and the done tag)', (x) => x[0] && tagsOf(x[0]).includes(s.doneTag), 30_000);
  t.expect(`Her email is saved (${P.goodEmail})`, c ? String(c.email) : 'no contact', !!c && c.email === P.goodEmail);
  t.expect(`The tags step added "${s.doneTag}"`, c ? JSON.stringify(tagsOf(c)) : 'no contact', !!c && tagsOf(c).includes(s.doneTag));
  return { m1, m2, run };
}

/**
 * No DM to her after a call id (waits ms first). By default only this case's DMs count (a DM of another case's
 * automation is noted); all: true counts every DM (after STOP nothing at all may be sent to her).
 */
async function expectNoDm(t, u, after, ms, label, { all = false } = {}) {
  if (ms) await t.sleep(ms);
  const extra = all ? dmsAfter(t, u, after) : myDmsAfter(t, u, after);
  return t.expect(label, extra.length ? `${extra.length} DM(s): ${seq(extra)} (${short(extra[0], 100)})` : 'none', extra.length === 0);
}

/** Moves her stored times in magnozy_ti back (as if that time passed for her). Logs what moved. */
async function moveTime(t, u, body, label) {
  t.step(`move her stored times back: ${label}`);
  const r = await t.fakeApi('POST', '/test/meepzo/move-time', { user: String(u.id), ...body });
  t.log(`move-time ${JSON.stringify(body)} → ${JSON.stringify(r.person || r).slice(0, 600)}`);
  if (r.jobs !== undefined || r.jobs_error) t.log(`move-time BullMQ tickets: ${JSON.stringify(r.jobs ?? []).slice(0, 600)}${r.jobs_error ? ` · ERROR ${r.jobs_error}` : ''}`);
  t.expect(`Her stored times were moved back (${label})`, r.ok ? 'moved' : JSON.stringify(r).slice(0, 200), r.ok === true);
  return r;
}

/**
 * The 7-day end: her times move back 7 days + 1 hour, then the hourly wait-expiry job (cron "0 * * * *",
 * SCALED_SWEEPS_ENABLED off) must end the run cancelled · wait_expired. Waits until the next full hour + 5 min.
 */
async function sevenDayEnd(t, s, u) {
  const after = t.lastCallId();
  await moveTime(t, u, { hours: 7 * 24 + 1 }, '7 days + 1 hour');
  const nextHour = Math.ceil(Date.now() / HOUR) * HOUR;
  const until = nextHour + 5 * MIN;
  t.step(`wait for meepzo-be's hourly wait-expiry job (at ${new Date(nextHour).toISOString().slice(11, 16)} UTC, at most ${Math.round((until - Date.now()) / MIN)} min)`);
  const rows = await waitSql(t, 'Runs of this person after the 7-day move (expect: cancelled · wait_expired)', RUNS_SQL, pr(t, s, u), (x) => x.some((y) => y.status === 'cancelled' || y.status === 'completed' || y.status === 'failed'), { timeout: Math.max(60_000, until - Date.now()), every: 15_000 });
  const run = rows && rows[rows.length - 1];
  t.expect('After 7 days the run ends cancelled · wait_expired', runLine(rows), !!run && run.status === 'cancelled' && run.cancel_reason === 'wait_expired');
  await expectNoDm(t, u, after, 0, 'Nothing more was sent to her after the 7-day move');
  await outRows(t, s, u, 'Messages of this person after the 7-day end');
}

/** For a way without the nudge: go-live refuses hello.nudge (automation.validator.ts:661-666). */
async function expectNudgeRefused(t, w, s) {
  const spec = await w.setup(t, { ...s });
  const probe = await makeAutomation(t, { ...spec, label: `${w.trigger} nudge probe`, steps: { ...pathSteps(w, s, { nudge: true }) }, allowFail: true });
  const r = probe.goLive || probe.created;
  const text = r ? `${r.status} ${t.meepzo.lib.brief(r).slice(0, 220)}` : 'no answer';
  t.expect(`meepzo-be refuses hello.nudge for a ${w.trigger} automation (steps.hello.nudge not_allowed)`, text, !probe.live && /nudge/.test(r?.text || '') && /not_allowed/.test(r?.text || ''));
}

/* ================================================================== */
/* The 8 paths                                                           */
/* ================================================================== */

export const PATH_TITLES = {
  '01': 'Already follows, does every step',
  '02': 'Not following, follows when asked',
  '03': 'Taps the button twice fast',
  '04': 'Never taps the button',
  '05': 'Wrong email, then a good one',
  '06': 'Never answers the email question',
  '07': 'Types STOP in the middle',
  '08': 'Finishes, then starts again',
};
export const MOVE_TIME_PATHS = ['04', '06'];

export const PATHS = {
  /* 01 · Already follows, does every step */
  async '01'(t, w) {
    const s = await setupWay(t, w);
    const u = t.newUser({ follows: true });
    const { hello, since } = await startAndHello(t, w, s, u);
    await expectReplyAndHide(t, w, u, since, hello);
    const { q } = await tapToEmail(t, w, s, u);
    expectEmailQuestion(t, q);
    await emailToDone(t, w, s, u);
    const all = myDmsAfter(t, u, since);
    t.expect('Her DMs in order: hello → email question → message 1 → message 2 (no follow ask)', seq(all), seq(all) === 'hello → email → m1 → m2');
    const out = await outRows(t, s, u);
    const fc = (out || []).filter((m) => m.message_type === 'follow_check');
    t.expect('The follow check found her following (follow_check reason following)', outLine(fc), fc.some((m) => m.reason === 'following'));
    noFailedChecks(t, t.calls({ user: u }));
  },

  /* 02 · Not following, follows when asked */
  async '02'(t, w) {
    const s = await setupWay(t, w);
    const u = t.newUser({ follows: false });
    await startAndHello(t, w, s, u);
    t.step(`tap "${P.helloButton}"`);
    let after = t.lastCallId();
    await tapHello(t, u);
    const ask = await waitDm(t, u, after, ['follow', 'email', 'm1'], 180_000);
    t.must('The follow ask came (she does not follow)', ask ? `${kindOf(ask)}: ${short(ask, 120)}` : 'nothing in 3 min', !!ask && kindOf(ask) === 'follow');
    const req = String(ask.request || '');
    t.expect(`The follow ask is a button template: profile link "${P.profile}" (web_url) + "${P.following}" postback`, req.replace(/\s+/g, ' ').slice(0, 300), req.includes('"web_url"') && req.includes(P.profile) && req.includes('"postback"') && req.includes(P.following));
    let rows = await runRows(t, s, u, (x) => x.some((y) => y.status === 'waiting' && y.waiting_for === 'follow'), 'Runs (expect: waiting for follow)');
    t.expect('The run waits for follow', runLine(rows), !!rows && rows.some((y) => y.status === 'waiting' && y.waiting_for === 'follow'));
    t.step('she DMs "ok" (typed text does not answer the follow wait)');
    after = t.lastCallId();
    const ok = await t.act('dm', { user: u, text: 'ok' });
    const ev = await eventOf(t, `message:${ok.message_id}`, 'The "ok" DM event');
    t.log(`"ok" event: ${evLine(ev)}`);
    await expectNoDm(t, u, after, 10_000, 'Nothing was sent after her "ok"');
    rows = await runRows(t, s, u, null, 'Runs after "ok" (expect: still waiting for follow)');
    t.expect('After "ok" the run still waits for follow', runLine(rows), !!rows && rows.length === 1 && rows[0].status === 'waiting' && rows[0].waiting_for === 'follow');
    t.step(`she follows now; tap "${P.following}"`);
    t.setUser(u, { follows: true });
    after = t.lastCallId();
    const tap = await tapFollowing(t, u);
    t.expect('meepzo-be answered the "I\'m following" tap with 200', tap.status, tap.status === 200);
    const q = await waitDm(t, u, after, ['email', 'follow', 'm1'], 180_000);
    const b10 = fromApp(t.calls({ user: u, after }), 'B10');
    t.expect('A new profile read after her tap (B10, 200)', b10.map((c) => `#${c.id} ${c.status}`).join(', ') || 'none', b10.some((c) => c.status === 200));
    t.expect('The email question goes next', q ? `${kindOf(q)}: ${short(q, 120)}` : 'nothing in 3 min', !!q && kindOf(q) === 'email');
    const k = await countsOf(t, s, 'The automation counts (expect followers_gained 1)', (x) => x[0] && x[0].followers_gained >= 1, 30_000);
    t.expect('followers_gained +1 (app.automation_counts)', k ? `followers_gained ${k.followers_gained}` : 'no row', !!k && k.followers_gained === 1);
    const c = await contactRow(t, u);
    t.log(`contact is_following_account: ${c ? c.is_following_account : 'no contact'}`);
    noFailedChecks(t, t.calls({ user: u }));
  },

  /* 03 · Taps the button twice fast */
  async '03'(t, w) {
    const s = await setupWay(t, w);
    const u = t.newUser({ follows: true });
    await startAndHello(t, w, s, u);
    t.step(`tap "${P.helloButton}" two times within a second`);
    const after = t.lastCallId();
    const [a, b] = await Promise.all([tapHello(t, u), tapHello(t, u)]);
    t.expect('meepzo-be answered both taps with 200', `${a.status}, ${b.status}`, a.status === 200 && b.status === 200);
    t.expect('The two taps have different mids', `${a.message_id} / ${b.message_id}`, !!a.message_id && a.message_id !== b.message_id);
    const q = await waitDm(t, u, after, ['email', 'follow', 'm1'], 180_000);
    t.must('The next step came after the taps (the email question)', q ? `${kindOf(q)}: ${short(q, 120)}` : 'nothing in 3 min', !!q && kindOf(q) === 'email');
    await t.sleep(15_000);
    const evs = await eventsByKeys(t, [`postback:${a.message_id}`, `postback:${b.message_id}`], { label: 'The two tap events', until: (r) => r.length === 2 && r.every((e) => !['received', 'queued'].includes(e.status)), timeout: 60_000 });
    const reasons = (evs || []).map((e) => e.ignored_reason ?? null);
    const moved = reasons.filter((x) => x === null).length;
    const second = reasons.filter((x) => x !== null);
    t.expect('Both tap events processed', (evs || []).map(evLine).join(' | ') || 'none', !!evs && evs.length === 2 && evs.every((e) => e.status === 'processed'));
    t.expect('One tap moved the run, the second was ignored run_not_waiting (or tap_already_kept)', reasons.map((x) => x ?? 'moved the run').join(', ') || 'none', moved === 1 && second.length === 1 && ['run_not_waiting', 'tap_already_kept'].includes(second[0]));
    const re = await runEventRows(t, s, u);
    const taps = (re || []).filter((e) => e.event_type === 'hello_tapped');
    t.expect('One hello_tapped run event', `${taps.length} hello_tapped`, taps.length === 1);
    const k = await countsOf(t, s);
    t.expect('The tap counted once (app.automation_counts taps)', k ? `taps ${k.taps}` : 'no row', !!k && k.taps === 1);
    const out = await outRows(t, s, u);
    const fc = (out || []).filter((m) => m.message_type === 'follow_check');
    const eq = (out || []).filter((m) => m.message_type === 'email_question');
    t.expect('The next step was saved once (1 follow_check, 1 email_question)', outLine(out), fc.length === 1 && eq.length === 1);
    const emails = myDmsAfter(t, u, after).filter((c) => kindOf(c) === 'email');
    t.expect('The email question DM went once', `${emails.length} email question DM(s)`, emails.length === 1);
    const rows = await runRows(t, s, u, null, 'Runs of this person (expect one)');
    t.expect('One run only, waiting for the email', runLine(rows), !!rows && rows.length === 1 && rows[0].waiting_for === 'email');
    noFailedChecks(t, t.calls({ user: u }));
  },

  /* 04 · Never taps the button (move_time) */
  async '04'(t, w) {
    const s = await setupWay(t, w);
    const u = t.newUser({ follows: true });
    const { hello } = await startAndHello(t, w, s, u);
    t.step('send nothing back; wait 20 s');
    await expectNoDm(t, u, hello.id, 20_000, 'Nothing more without a tap');
    const rows = await runRows(t, s, u, (x) => x.some((y) => y.status === 'waiting'), 'Runs (expect: waiting for opening_message_button)');
    t.expect('The run waits for opening_message_button', runLine(rows), !!rows && rows.length === 1 && rows[0].status === 'waiting' && rows[0].waiting_for === 'opening_message_button');
    const out = (await outRows(t, s, u)) || [];
    const nudges = out.filter((m) => m.message_type === 'nudge');
    if (w.sheFirst) {
      const base = rows?.[0]?.waiting_since_at ? new Date(rows[0].waiting_since_at).getTime() : hello.created_at;
      const mins = nudges[0]?.not_before ? Math.round((new Date(nudges[0].not_before).getTime() - base) / MIN) : null;
      t.expect('One reminder (nudge) waits, planned 60 min after the hello', nudges.map((m) => `${m.status} not_before ${m.not_before} (${mins} min)`).join(', ') || 'no nudge row', nudges.length === 1 && nudges[0].status === 'waiting' && mins >= 58 && mins <= 62);
    } else {
      t.expect('No reminder is planned (no nudge row)', outLine(nudges), nudges.length === 0);
      await expectNudgeRefused(t, w, s);
    }
    // After 60 min (moved): the nudge goes (she wrote first) or nothing goes.
    const after60 = t.lastCallId();
    await moveTime(t, u, { minutes: 61 }, '61 minutes');
    if (w.sheFirst) {
      const rem = await waitDm(t, u, after60, ['hello', 'follow', 'email', 'm1', 'm2'], 5 * MIN);
      let why = 'nothing in 5 min';
      if (!rem) {
        // The nudge is a fast-lane DM with a BullMQ delayed ticket for the REAL +60 min. move-time moves not_before in
        // the database only; the repair (instagram-sending-repair.service.ts listLateFastMessages → addMissing…) sees
        // the delayed ticket as present (queues/instagram-send-fast.queue.ts:25-28, 141-148) and adds none.
        const n = ((await outRows(t, s, u, 'The nudge row 5 min after the 60-min move')) || []).find((m) => m.message_type === 'nudge');
        why = n ? `nothing in 5 min; nudge row ${n.status}, lane ${n.lane}, not_before ${new Date(n.not_before).toISOString()} (moved, past) — its BullMQ delayed ticket still holds the real time (move-time does not move tickets): fake limitation` : 'nothing in 5 min; no nudge row';
      }
      t.expect('After 60 min the reminder came (B11 200, the hello again)', rem ? short(rem, 120) : why, !!rem && kindOf(rem) === 'hello');
      await t.sleep(30_000);
      const sent = myDmsAfter(t, u, after60);
      t.expect('Exactly one reminder', `${sent.length} DM(s): ${seq(sent)}`, sent.length === 1);
      const o2 = (await outRows(t, s, u, 'Messages after the 60-min move (expect: nudge sent)', (x) => x.some((m) => m.message_type === 'nudge' && m.status !== 'waiting'))) || [];
      t.expect('The nudge row is sent', outLine(o2.filter((m) => m.message_type === 'nudge')), o2.some((m) => m.message_type === 'nudge' && m.status === 'sent'));
    } else {
      await expectNoDm(t, u, after60, 3 * MIN, 'After 60 min no reminder came (3 min watched after the move)');
    }
    await sevenDayEnd(t, s, u);
    noFailedChecks(t, t.calls({ user: u }));
  },

  /* 05 · Wrong email, then a good one */
  async '05'(t, w) {
    const s = await setupWay(t, w);
    const u = t.newUser({ follows: true });
    await startAndHello(t, w, s, u);
    const { q } = await tapToEmail(t, w, s, u);
    expectEmailQuestion(t, q, 'The first email question');
    const w1 = wordingOf(q);
    t.step('she DMs "abc" (not an email)');
    const mark = logMark();
    let after = t.lastCallId();
    const bad = await t.act('dm', { user: u, text: 'abc' });
    t.expect('meepzo-be answered the "abc" DM with 200', bad.status, bad.status === 200);
    const q2 = await waitDm(t, u, after, ['email', 'm1', 'm2'], 180_000);
    t.must('The email question was asked again', q2 ? `${kindOf(q2)}: ${short(q2, 120)}` : 'nothing in 3 min', !!q2 && kindOf(q2) === 'email');
    t.expect('The ask again uses the other wording', `first ${w1}, again ${wordingOf(q2)}`, !!w1 && !!wordingOf(q2) && wordingOf(q2) !== w1);
    expectEmailQuestion(t, q2, 'The ask again');
    const ev = await eventOf(t, `message:${bad.message_id}`, 'The "abc" DM event');
    t.expect('The "abc" event is processed and moved her run (no ignored_reason)', evLine(ev), !!ev && ev.status === 'processed' && ev.ignored_reason == null);
    await expectLog(t, 'meepzo-be log: the "abc" DM was handled answer_invalid', mark, { msg: 'app.instagram_webhook.event_taken_in', where: (o) => o.eventKey === `message:${bad.message_id}` }, { test: (o) => o.handling === 'answer_invalid', timeout: 15_000 });
    t.step('she DMs "Test@Example.com " (capitals and a space at the end, sent as the exact bytes)');
    after = t.lastCallId();
    const d = dmDelivery(t, { from: u, text: 'Test@Example.com ' });
    const sent = await signedPost(t, d.body, { user: u, label: 'DM "Test@Example.com " (signed by the case: exact text with the trailing space)' });
    expectOk(t, sent, 'The good email DM');
    const m1 = await waitDm(t, u, after, ['m1', 'email', 'm2'], 180_000);
    t.expect('Message 1 goes next', m1 ? `${kindOf(m1)}: ${short(m1, 120)}` : 'nothing in 3 min', !!m1 && kindOf(m1) === 'm1');
    const c = await contactRow(t, u, 'Her contact (expect email test@example.com)', (x) => x[0] && x[0].email, 30_000);
    t.expect('Her email is saved as test@example.com (trimmed, lower case)', c ? String(c.email) : 'no contact', !!c && c.email === 'test@example.com');
    const emails = myDmsAfter(t, u, q.id - 1).filter((x) => kindOf(x) === 'email');
    t.expect('The email question went twice in all (first + one ask again)', `${emails.length}`, emails.length === 2);
    await outRows(t, s, u);
    noFailedChecks(t, t.calls({ user: u }));
  },

  /* 06 · Never answers the email question (move_time) */
  async '06'(t, w) {
    const s = await setupWay(t, w);
    const u = t.newUser({ follows: true });
    await startAndHello(t, w, s, u);
    const { q } = await tapToEmail(t, w, s, u);
    t.step('send nothing back; wait 15 s');
    await expectNoDm(t, u, q.id, 15_000, 'Nothing more without an answer');
    const rows = await runRows(t, s, u, (x) => x.some((y) => y.status === 'waiting' && y.waiting_for === 'email'), 'Runs (expect: waiting for email)');
    t.expect('The run waits for email', runLine(rows), !!rows && rows.length === 1 && rows[0].status === 'waiting' && rows[0].waiting_for === 'email');
    const after60 = t.lastCallId();
    await moveTime(t, u, { minutes: 61 }, '61 minutes');
    await expectNoDm(t, u, after60, 3 * MIN, 'After 60 min no reminder came (3 min watched after the move)');
    t.step(`she taps the OLD "${P.helloButton}" button`);
    const mid = helloMessageId(t, u);
    t.must('The fake has the hello message (for the old button)', mid || 'none', !!mid);
    const afterTap = t.lastCallId();
    const tap = await tapHello(t, u, mid);
    t.expect('meepzo-be answered the old tap with 200', tap.status, tap.status === 200);
    const ev = await eventOf(t, `postback:${tap.message_id}`, 'The old tap event');
    t.expect('The old tap is ignored tap_not_awaited', evLine(ev), !!ev && ev.status === 'processed' && ev.ignored_reason === 'tap_not_awaited');
    await expectNoDm(t, u, afterTap, 10_000, 'Nothing was sent after the old tap');
    await sevenDayEnd(t, s, u);
    noFailedChecks(t, t.calls({ user: u }));
  },

  /* 07 · Types STOP in the middle */
  async '07'(t, w) {
    const s = await setupWay(t, w);
    const u = t.newUser({ follows: true });
    await startAndHello(t, w, s, u);
    let rows = await runRows(t, s, u, (x) => x.some((y) => y.status === 'waiting'), 'Runs (expect: waiting for the tap)');
    t.must('The run waits (opening_message_button)', runLine(rows), !!rows && rows.some((y) => y.status === 'waiting' && y.waiting_for === 'opening_message_button'));
    t.step('she DMs "STOP!"');
    const mark = logMark();
    const after = t.lastCallId();
    const stop = await t.act('dm', { user: u, text: 'STOP!' });
    t.expect('meepzo-be answered the "STOP!" DM with 200', stop.status, stop.status === 200);
    await expectLog(t, 'meepzo-be log: "STOP!" was handled opted_out', mark, { msg: 'app.instagram_webhook.event_taken_in', where: (o) => o.eventKey === `message:${stop.message_id}` }, { test: (o) => o.handling === 'opted_out', timeout: 30_000 });
    const c = await contactRow(t, u, 'Her contact after STOP (expect opted_out_at)', (x) => x[0] && x[0].opted_out_at, 60_000);
    t.expect('Her contact is opted out (opted_out_at set)', c ? String(c.opted_out_at) : 'no contact', !!c && !!c.opted_out_at);
    rows = await runRows(t, s, u, (x) => x.some((y) => y.status === 'cancelled'), 'Runs after STOP (expect: cancelled · opted_out)');
    t.expect('The open run is cancelled · opted_out', runLine(rows), !!rows && rows.length === 1 && rows[0].status === 'cancelled' && rows[0].cancel_reason === 'opted_out');
    const out = (await outRows(t, s, u, 'Messages after STOP (expect: none left waiting)')) || [];
    t.expect('No message of hers is left waiting', outLine(out), !out.some((m) => m.status === 'waiting' || m.status === 'sending'));
    if (w.sheFirst) {
      const n = out.filter((m) => m.message_type === 'nudge');
      t.expect('The waiting reminder (nudge) was skipped opted_out', outLine(n), n.length === 1 && n[0].status === 'skipped' && n[0].reason === 'opted_out');
    }
    await expectNoDm(t, u, after, 20_000, 'No more DMs after "STOP!" (20 s watched, from any automation)', { all: true });
    // The same start again (the list's step 4).
    const isTag = !!w.tag;
    t.step(`then: ${isTag ? w.againText : 'the same start happens again (same target)'}`);
    const after2 = t.lastCallId();
    const r2 = await w.again(t, s, u);
    t.expect('meepzo-be answered the second start with 200', r2.status, r2.status === 200);
    if (w.afterStop === 'restart') {
      // A keyword comment clears the opt-out (commentGate, automation-run.service.ts:1695-1703). On the same post the
      // once rule still holds the start (the hello went there), so no new DM there; a new target starts a new run.
      const ev = await eventOf(t, r2.key, 'The second keyword comment event (same target)');
      const c2 = await contactRow(t, u, 'Her contact after the new keyword comment (expect opt-out cleared)', (x) => x[0] && !x[0].opted_out_at, 60_000);
      t.expect('A new keyword comment restarts her: opt-out cleared', c2 ? `opted_out_at ${c2.opted_out_at ?? 'null'}` : 'no contact', !!c2 && !c2.opted_out_at);
      t.expect('The keyword comment is not held by the opt-out (ignored_reason is not opted_out)', evLine(ev), !!ev && ev.status === 'processed' && ev.ignored_reason !== 'opted_out');
      t.log(`same-target restart: ${evLine(ev)} (meepzo-be holds the same post once_per_post when a DM went there)`);
      if (w.freshAfterStop) {
        t.step(`then: ${w.freshText}`);
        const after3 = t.lastCallId();
        const r3 = await w.fresh(t, s, u);
        t.expect('meepzo-be answered the start on the new target with 200', r3.status, r3.status === 200);
        const rows2 = await runRows(t, s, u, (x) => x.length >= 2, 'Runs after the new target (expect a new run)');
        t.expect('She is restarted: a new run started on the new target', runLine(rows2), !!rows2 && rows2.length === 2);
        const hello2 = await waitDm(t, u, after3, ['hello'], 180_000);
        t.expect('The new run sent the hello', hello2 ? short(hello2, 120) : 'nothing in 3 min', !!hello2);
      } else {
        t.log('An ad automation targets one ad (one post): there is no new target to start on.');
      }
    } else if (isTag) {
      const oc = await outcomeRows(t, s, 'Outcome counts (expect ignored · opted_out)', (x) => x.some((o) => o.outcome === 'ignored' && o.reason === 'opted_out'), 60_000);
      t.expect('The tag change is ignored opted_out (automation_outcome_day_counts)', (oc || []).map((o) => `${o.outcome}/${o.reason || '-'} ×${o.n}`).join(', ') || 'none', !!oc && oc.some((o) => o.outcome === 'ignored' && o.reason === 'opted_out' && o.n >= 1));
      await t.sql('Her tag events (app.contact_tag_events)', TAG_EVENTS_SQL, [String(t.accountUserId), String(u.id)]);
    } else {
      const ev = await eventOf(t, r2.key, 'The second start event');
      t.expect('The same start again is ignored opted_out', evLine(ev), !!ev && ev.status === 'processed' && ev.ignored_reason === 'opted_out');
    }
    if (w.afterStop === 'opted_out') {
      await expectNoDm(t, u, after2, 15_000, 'Nothing was sent after the second start (15 s watched, from any automation)', { all: true });
      const c3 = await contactRow(t, u, 'Her contact at the end (expect still opted out)');
      t.expect('She stays opted out', c3 ? `opted_out_at ${c3.opted_out_at ?? 'null'}` : 'no contact', !!c3 && !!c3.opted_out_at);
      const rows3 = await runRows(t, s, u, null, 'Runs at the end (expect: still one)');
      t.expect('No new run', runLine(rows3), !!rows3 && rows3.length === 1);
    }
    noFailedChecks(t, t.calls({ user: u }));
  },

  /* 08 · Finishes, then starts again */
  async '08'(t, w) {
    const s = await setupWay(t, w);
    const u = t.newUser({ follows: true });
    await startAndHello(t, w, s, u);
    await tapToEmail(t, w, s, u);
    await emailToDone(t, w, s, u);
    const text = w.tag ? w.againText : 'the same start again (same target)';
    t.step(`then: ${text}`);
    let after = t.lastCallId();
    const r2 = await w.again(t, s, u);
    t.expect('meepzo-be answered the second start with 200', r2.status, r2.status === 200);
    if (w.afterDone === 'held') {
      const ev = await eventOf(t, r2.key, 'The second start event (same target)');
      t.expect(`The same target again is ignored ${w.once}`, evLine(ev), !!ev && ev.status === 'processed' && ev.ignored_reason === w.once);
      await expectNoDm(t, u, after, 15_000, 'No new hello for the same target (15 s watched)');
      let rows = await runRows(t, s, u, null, 'Runs after the second start (expect: still one, completed)');
      t.expect('Still one run (completed)', runLine(rows), !!rows && rows.length === 1 && rows[0].status === 'completed');
      if (w.trigger === 'story_mention' || w.trigger === 'story_repost') {
        const key = w.trigger === 'story_mention' ? 'mention:any' : 'repost:any';
        t.expect(`The once key has no story id (${key})`, rows?.[0]?.once_key || 'none', rows?.[0]?.once_key === key);
      }
      if (w.freshAfterDone) {
        t.step(`then: ${w.freshText}`);
        after = t.lastCallId();
        const r3 = await w.fresh(t, s, u);
        t.expect('meepzo-be answered the start on the new target with 200', r3.status, r3.status === 200);
        rows = await runRows(t, s, u, (x) => x.length >= 2, 'Runs after the new target (expect: a new run)');
        t.expect('A new target starts a new run', runLine(rows), !!rows && rows.length === 2);
        const hello3 = await waitDm(t, u, after, ['hello'], 180_000);
        t.expect('The new run sent the hello', hello3 ? short(hello3, 120) : 'nothing in 3 min', !!hello3);
      }
    } else {
      const rows = await runRows(t, s, u, (x) => x.length >= 2, 'Runs after the new tag event (expect: a new run)');
      t.expect('The new tag event starts a new run', runLine(rows), !!rows && rows.length === 2);
      const hello2 = await waitDm(t, u, after, ['hello'], 180_000);
      t.expect('The new run sent the hello', hello2 ? short(hello2, 120) : 'nothing in 3 min', !!hello2);
      await t.sql('Her tag events (app.contact_tag_events)', TAG_EVENTS_SQL, [String(t.accountUserId), String(u.id)]);
    }
    noFailedChecks(t, t.calls({ user: u }));
  },
};

/* ================================================================== */
/* One case definition                                                   */
/* ================================================================== */

/** One case of the path grid: id, group, way key (WAYS), path ('01'…'08'), relatedTo (the TRIG test of the way). */
export function pathCase({ id, group, way, path, relatedTo = [] }) {
  const w = WAYS[way];
  if (!w) throw new Error(`_paths.js: unknown way ${way}`);
  if (!PATHS[path]) throw new Error(`_paths.js: unknown path ${path}`);
  const moves = MOVE_TIME_PATHS.includes(path);
  return {
    id,
    list: 'single',
    group,
    title: `${w.label}: ${PATH_TITLES[path]}`,
    lane: 'any',
    ...(moves ? { needs: ['move_time'] } : {}),
    relatedTo,
    timeoutMs: moves ? 100 * MIN : 20 * MIN,
    async run(t) {
      return PATHS[path](t, w);
    },
  };
}

/** The cases of a group from a table of [id, way, path] rows. */
export const pathCases = (group, rows, related) => rows.map(([id, way, path]) => pathCase({ id, group, way, path, relatedTo: related[way] ? [related[way]] : [] }));

export const RELATED_TRIG = {
  comment: 'S-TRIG-01',
  live_comment: 'S-TRIG-02',
  story_reply: 'S-TRIG-03',
  story_mention: 'S-TRIG-04',
  story_repost: 'S-TRIG-05',
  ad_comment: 'S-TRIG-13',
  tag_added: 'S-TRIG-15',
  tag_removed: 'S-TRIG-16',
};
export { DAY };
