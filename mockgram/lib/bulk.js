// Bulk test engine. Many NEW test users each do a guide trip at the speed you set.
// You pick the steps magnozy-be does: public reply, opening message, follow check, email, phone
// (each on, off or half) and whether the users already follow. The final DM is always on.
// Each mix of steps is a "group": its own fake post and its own magnozy-be automation (the server
// makes them). Half = half the users comment on a post where that step is on, half where it is off.
// The engine runs inside the fake server and uses the same actions as the page buttons.
// The page (/bulk) and bulk-test.js both start and watch this one engine.
//
// "More options" (all off by default, so a run without them is the same as before):
//   reuse    (TB-4)  some users comment 2–5 times, on one or several group posts, also at the same moment
//   spam     (TB-8)  extra users who send many DMs a minute beside the normal run
//   mix      (TB-39)  real user behaviours by %: double tap, never tap, wrong email, no answer, stop, late answer, comes back
//   noise    (TB-22, TB-3) reactions, reads, edits, unsends and plain comments beside the real flow (never a failure)
//   speed    (TB-25)  fixed, ramp (from → to) or burst (from, then a burst rate)
//   long     (TB-26)  run for N hours at a steady rate; memory and timing samples in the report
//   triggers (TB-21)  users start by different triggers (comment, DM, story reply, story mention, shared post, …)
//   files    (TB-10)  users also send a photo, voice, video or file DM
//   extra          any other runAction type sent by a % of users after their flow
//   reply    (TB-5, TB-50) "Reply like a person" on: the comment groups use their OWN automations (code "RL …")
//                  with the switch on, so the normal groups are never changed
import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import * as A from './actions.js';
import { loopLagBetween, startLoopLagMonitor, stringifyAsync, writeAtomicAsync } from './shared.js';
import { ROOT } from './env.js';
import { notePause, PAUSE_SQL, pauseState, pauseText } from './bulk-wait.js';
import { onRetryEnd, wasRetryDelivered } from './delivery.js';
import { brief, call, dataOf, listAutomations, goLive, pauseAutomation, planRefusal, STEP_TEXTS, stepsFor, UNTESTED_TRIGGERS } from './magnozy.js';

const { addUser, runAction, ActionError } = A;

export const REPORTS_DIR = join(ROOT, 'reports');
export const MAX_USERS = 20000;
/** Long runs (durationHours) may start more users than MAX_USERS. */
export const LONG_MAX_USERS = 200000;
export const STEP_KEYS = ['reply', 'opening', 'follow', 'email', 'phone'];
export const STEP_NAMES = { reply: 'Public reply', opening: 'Opening message', follow: 'Follow check', email: 'Email', phone: 'Phone' };
export const STEPS = [
  ['comment', 'Comment sent (200)'],
  ['public_reply', 'Public reply'],
  ['first_dm', 'Opening message (button)'],
  ['follow_request', 'Follow request'],
  ['email_q', 'Email question'],
  ['phone_q', 'Phone question'],
  ['final', 'Final DM'],
];
const LABEL = Object.fromEntries(STEPS);
const ORDER = STEPS.map((s) => s[0]);
// Measured on one account (20 users, all steps): about 0.55 s of magnozy-be work per API call,
// and each step of a user waits about 0.28 × one user's work for every other user in the queue.
const SEC_PER_CALL = 0.55;
const QUEUE_SHARE = 0.28;

/* ---------- TB-26: memory of the TEST COPY of magnozy-be (API on 3100, worker on 9190) ---------- */
// Read-only: lsof finds the pid listening on the port, ps reads its RSS (KB). Never port 3000 (the real one).
const runQuiet = (cmd, args) => new Promise((res) => execFile(cmd, args, { timeout: 5000 }, (e, out) => res(e ? '' : String(out || ''))));
/** The pid listening on a TCP port, or null. */
async function pidOnPort(port) {
  const out = await runQuiet('lsof', [`-tiTCP:${port}`, '-sTCP:LISTEN']);
  return Number(out.split(/\s+/).filter(Boolean)[0]) || null;
}
/** RSS in MB of a pid, or null when it is gone. */
async function rssMbOf(pid) {
  if (!pid) return null;
  const kb = Number((await runQuiet('ps', ['-o', 'rss=', '-p', String(pid)])).trim());
  return kb > 0 ? Math.round(kb / 1024) : null;
}
/**
 * One memory reading of a test-copy process: the cached pid if it still lives, else a new lookup.
 * cache = { pid }. Returns { pid, rssMb, restarted: 'old→new' | null }.
 */
async function readBeProc(port, cache) {
  if (!port || Number(port) === 3000) return { pid: null, rssMb: null, restarted: null };
  let rss = await rssMbOf(cache.pid);
  let restarted = null;
  if (rss == null) {
    const pid = await pidOnPort(port);
    if (pid && cache.pid && pid !== cache.pid) restarted = `${cache.pid}→${pid}`;
    if (pid) cache.pid = pid;
    rss = await rssMbOf(pid);
    if (!pid) return { pid: null, rssMb: null, restarted: null };
  }
  return { pid: cache.pid, rssMb: rss, restarted };
}

/**
 * magnozy-be's "runs started" of an automation: a list row has it on top (runs_started), the full object in
 * counts.runs_started (magnozy-be automation.serializer.ts). null when neither is there (never 0 by guess).
 */
export function runsStartedOf(a) {
  const v = a?.runs_started ?? a?.counts?.runs_started;
  return v == null || !Number.isFinite(Number(v)) ? null : Number(v);
}

// magnozy-be's opening hour limit when the run does not know it (a new account: 150 an hour; magnozy-be
// instagram-sending.constants.ts NEW_ACCOUNT_HOUR_LIMIT). The server sets s.openingHourLimit from
// magnozy-be's effective_limits (lib/bulk-time.js readOpeningLimit).
const OPENING_LIMIT_FALLBACK = 150;

const pad = (n, len = 4) => String(n).padStart(len, '0');
const stamp = (ms) => {
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1, 2)}-${pad(d.getDate(), 2)}_${pad(d.getHours(), 2)}-${pad(d.getMinutes(), 2)}-${pad(d.getSeconds(), 2)}`;
};

/* ---------- groups: every mix of steps the settings need ---------- */
export const groupCode = (cfg) => STEP_KEYS.map((k) => `${k[0].toUpperCase()}${cfg[k] ? 1 : 0}`).join(' ');
export const groupLabel = (cfg) => [...STEP_KEYS.filter((k) => cfg[k]).map((k) => STEP_NAMES[k]), 'Final DM'].join(' + ');

/** A Half step doubles the groups: one with the step on, one with it off. */
export function groupsFor(steps) {
  const half = STEP_KEYS.filter((k) => steps[k] === 'half');
  const out = [];
  for (let m = 0; m < 2 ** half.length; m++) {
    const cfg = {};
    for (const k of STEP_KEYS) cfg[k] = steps[k] === 'on' || (steps[k] === 'half' && ((m >> half.indexOf(k)) & 1) === 1);
    out.push({ cfg, code: groupCode(cfg), label: groupLabel(cfg) });
  }
  return out;
}

/** What one user of this group should see, in order. */
function expectedFor(cfg, follows) {
  return { comment: true, public_reply: cfg.reply, first_dm: cfg.opening, follow_request: cfg.follow && !follows, email_q: cfg.email, phone_q: cfg.phone, final: true };
}

/** About how many calls and how long. Numbers are averages over the groups. */
export function estimate(s) {
  const groups = groupsFor(s.steps);
  const nf = s.follows === 'yes' ? 0 : s.follows === 'half' ? 0.5 : 1;
  let wh = 0;
  let api = 0;
  let dms = 0;
  for (const { cfg: c } of groups) {
    const fr = c.follow ? nf : 0;
    const d = (c.opening ? 1 : 0) + fr + (c.email ? 1 : 0) + (c.phone ? 1 : 0) + 1;
    const userHooks = 1 + (c.opening ? 1 : 0) + fr + (c.email ? 1 : 0) + (c.phone ? 1 : 0); // comment, taps, email, phone
    wh += userHooks + (c.reply ? 1 : 0) + d; // + the echo of every message magnozy-be sends
    api += (c.reply ? 1 : 0) + d + 1 + (c.follow ? 1 + fr : 0); // B12 + B11 + B10 profile reads
    dms += d;
  }
  const n = s.users;
  const g = groups.length;
  const perUserSec = (api / g) * SEC_PER_CALL;
  const sendSec = n / s.perSecond;
  const workSec = n * perUserSec;
  const queues = s.perSecond * perUserSec >= 1;
  const inFlight = queues ? n : Math.min(n, Math.max(1, Math.ceil(s.perSecond * perUserSec * 2)));
  // magnozy-be's slow lane: opening DMs to commenters (private replies) go one per box of 3600 ÷ the account's
  // opening hour limit seconds (24 s for a new account at 150 an hour; 1.5 s at least). magnozy-be sends the
  // newest comment first, so when the openings come faster than the box the oldest user may wait for the
  // whole queue; else the queue stays short (about 3 boxes).
  const openingLimit = Number(s.openingHourLimit) > 0 ? Number(s.openingHourLimit) : OPENING_LIMIT_FALLBACK;
  const boxSec = Math.max(1.5, 3600 / openingLimit);
  const openShare = groups.filter((x) => x.cfg.opening).length / g;
  const openings = s.start === 'dm' ? 0 : n * openShare;
  const slowSec = Math.round(openings * boxSec);
  const openWaitSec = slowSec > sendSec ? slowSec : openings > 0 ? Math.round(3 * boxSec) : 0;
  const stepWaitSec = Math.max(Math.round(inFlight * perUserSec * QUEUE_SHARE), openWaitSec);
  const suggestTimeout = Math.ceil((stepWaitSec * 1.5 + 20) / 10) * 10;
  return {
    groups: g,
    webhooks: Math.round((wh / g) * n),
    apiCalls: Math.round((api / g) * n),
    dms: Math.round((dms / g) * n),
    perUserSec: Math.round(perUserSec * 10) / 10,
    sendSec: Math.round(sendSec),
    workSec: Math.round(workSec),
    totalSec: Math.round(Math.max(sendSec, workSec, slowSec) + 10),
    openingHourLimit: openingLimit,
    openingHourLimitSource: s.openingHourLimitSource || (Number(s.openingHourLimit) > 0 ? null : 'not known: a new account assumed (150 an hour)'),
    openingBoxSec: Math.round(boxSec * 100) / 100,
    slowSec,
    queues,
    inFlight,
    stepWaitSec,
    suggestTimeout,
    timeoutTooShort: s.timeout != null && stepWaitSec * 1.5 + 20 > s.timeout,
    // magnozy-be has no limit on signed webhooks now, but its worker handles one account's events one at a time,
    // so a very fast start only makes a longer queue (the Waiting number).
    tooFast: s.perSecond > 20,
  };
}

/* ==================================================================================
 * More options: the list (one place for the page, the CLI and /test/bulk/options-catalog)
 * ================================================================================== */
export const BEHAVIOURS = ['double_tap', 'never_tap', 'wrong_email', 'no_answer', 'stop', 'late_answer', 'comes_back'];
export const TRIGGERS = ['comment', 'dm', 'story_reply', 'story_mention', 'share_post', 'starter_tap', 'ref_open', 'live_comment'];
export const NOISE_KEYS = ['reactions', 'reads', 'edits', 'unsends', 'unreacts', 'plainComments'];
export const FILE_KINDS = ['image', 'audio', 'video', 'file'];
/** magnozy-be's trigger type for each way a bulk user starts. */
export const TRIGGER_TYPES = { comment: 'comment', dm: 'dm_keyword', story_reply: 'story_reply', story_mention: 'story_mention', share_post: 'shared_post', starter_tap: 'starter_question', ref_open: 'ref_link', live_comment: 'live_comment' };
const TRIGGER_CODE = { dm: 'DM', story_reply: 'SR', story_mention: 'SM', share_post: 'SP', starter_tap: 'SQ', ref_open: 'RL', live_comment: 'LC' };
// Fixed words for the extra trigger groups, so they never clash with the comment keyword or the "TI …" automations.
const TRIGGER_WORDS = { dm: 'bulkdm', story_reply: 'bulkstory', live_comment: 'bulklive', ref_open: 'ti_bulk_ref', starter_tap: 'Send me the bulk guide' };

const num = (key, label, def, min, max, help, extra = {}) => ({ key, label, type: 'number', default: def, min, max, help, ...extra });
const pct = (key, label, help) => num(key, label, 0, 0, 100, help, { unit: '%' });
const bool = (key, label, def, help) => ({ key, label, type: 'bool', default: def, help });

/** Every more option: key (group.field), default, limits and one line of help. "flag" is the bulk-test.js flag. */
export const MORE_CATALOG = [
  pct('reuse.percent', 'Repeat users', 'TB-4: this % of users comment (or start) more than once.'),
  num('reuse.timesMin', 'Times, least', 2, 2, 5, 'TB-4: each repeat user starts at least this many times in all.'),
  num('reuse.timesMax', 'Times, most', 3, 2, 5, 'TB-4: each repeat user starts at most this many times in all.'),
  bool('reuse.multiPost', 'On several posts', false, 'TB-4: the extra comments go on the other group posts too (needs 2+ groups). Each post\'s automation may then run its own flow (one per post, never two for one post).'),
  bool('reuse.sameMoment', 'At the same moment', true, 'TB-4: the extra comments go out at the same moment as the first (else 2 s apart).'),
  num('spam.users', 'Spam users', 0, 0, 500, 'TB-8: extra users who send many DMs (no keyword) beside the normal run.'),
  num('spam.perMinute', 'DMs a minute each', 30, 1, 600, 'TB-8: how many DMs each spam user sends a minute (magnozy-be marks more than 20 a minute "flood").'),
  num('spam.durationSec', 'For seconds', 120, 10, 86400, 'TB-8: how long the spam users keep sending.'),
  pct('mix.double_tap', 'Double tap', 'TB-39: taps the opening button twice at once. Expect one flow only.'),
  pct('mix.never_tap', 'Never tap', 'TB-39: never taps the opening button. Expect no more DMs; the run waits at opening_message_button.'),
  pct('mix.wrong_email', 'Wrong email', 'TB-39: types a wrong email first. Expect the question again, then the flow ends.'),
  pct('mix.no_answer', 'No answer', 'TB-39: stops answering at the first question. Expect no more DMs; the run waits.'),
  pct('mix.stop', 'Says "stop"', 'TB-39: sends "stop" after the first DM. Expect no more automated DMs (one confirmation allowed).'),
  pct('mix.late_answer', 'Late answer', 'TB-39: answers the first button or question late (see Late by). Expect the flow still ends.'),
  pct('mix.comes_back', 'Comes back', 'TB-39: after the flow, starts again later (see Comes back after). Comment start: expect no new opening DM.'),
  num('mix.lateSec', 'Late by (s)', 90, 5, 86400, 'TB-39: seconds a late user waits before answering (real time; a 24 h gap needs the clock tests).'),
  num('mix.comeBackSec', 'Comes back after (s)', 60, 5, 86400, 'TB-39: seconds before a "comes back" user starts again.'),
  num('mix.quietSec', 'Watch for (s)', 20, 5, 3600, 'TB-39 and TB-4: seconds the fake watches for extra DMs before it says "no more DMs".'),
  pct('noise.reactions', 'Reactions', 'TB-22: users who react ❤️ to the final DM.'),
  pct('noise.reads', 'Read receipts', 'TB-22: users who send a read receipt for the first DM.'),
  pct('noise.edits', 'Edits', 'TB-22: users who send "thanks!" after the flow and edit it.'),
  pct('noise.unsends', 'Unsends', 'TB-22: users who send "thanks!" after the flow and unsend it.'),
  pct('noise.unreacts', 'Unreacts', 'TB-22: users who react and then take the reaction back.'),
  pct('noise.plainComments', 'Plain comments', 'TB-3: users who also write a normal comment ("nice 😍") with no keyword.'),
  { key: 'speed.mode', label: 'Speed shape', type: 'select', options: ['fixed', 'ramp', 'burst'], default: 'fixed', help: 'TB-25: fixed = the speed above; ramp = From → To over Ramp seconds; burst = From, then Burst rate after Burst at.' },
  num('speed.from', 'From (per second)', null, 0.0001, 50, 'TB-25: start speed in users per second (empty = the speed above).'),
  num('speed.to', 'To (per second)', null, 0.0001, 50, 'TB-25: ramp end speed in users per second.'),
  num('speed.rampSec', 'Ramp seconds', 300, 1, 86400, 'TB-25: seconds to go from From to To.'),
  num('speed.burstAtSec', 'Burst at (s)', 300, 0, 86400, 'TB-25: seconds after the start when the burst begins.'),
  num('speed.burstRate', 'Burst rate (per second)', 50, 0.0001, 50, 'TB-25: users per second during the burst.'),
  num('long.durationHours', 'Run for hours', 0, 0, 48, 'TB-26: 0 = off. Else keep starting users for this many hours (Users is then ignored).'),
  num('long.sampleEverySec', 'Sample every (s)', 60, 5, 3600, 'TB-26: how often the report saves memory and timing samples.'),
  pct('triggers.comment', 'Comment', 'TB-21: % of users who start with a comment (the groups above). All 0 = everyone uses the normal start.'),
  pct('triggers.dm', 'DM keyword', 'TB-21: % who DM the keyword "bulkdm" (dm_keyword automation).'),
  pct('triggers.story_reply', 'Story reply', 'TB-21: % who reply "bulkstory" to a test story.'),
  pct('triggers.story_mention', 'Story mention', 'TB-21: % who mention the shop in their story.'),
  pct('triggers.share_post', 'Shared post', 'TB-21: % who share a test post in a DM.'),
  pct('triggers.starter_tap', 'Starter question', 'TB-21: % who tap the starter question.'),
  pct('triggers.ref_open', 'ig.me link', 'TB-21: % who open the chat from the link ref=ti_bulk_ref.'),
  pct('triggers.live_comment', 'Live comment', 'TB-21: % who comment on a Live (magnozy-be refuses go-live for it: reported as not possible).'),
  pct('files.percent', 'Users who send a file', 'TB-10: % of users who also send a photo, voice, video or file DM after the flow.'),
  { key: 'files.kinds', label: 'File kinds', type: 'text', default: 'image,audio,video,file', help: 'TB-10: which kinds, comma separated (image, audio, video, file).' },
  { key: 'extra.events', label: 'Other events', type: 'text', default: '', help: 'Any other action type for a % of users after the flow, e.g. quick_reply=10,mention=5,comment_reply=5.' },
  bool('reply.likePerson', 'Reply like a person', false, 'TB-5, TB-50: the comment groups use their own "TI bulk … · RL …" automations with "Reply like a person" on (hour limit 60): public replies 20 s apart, about 1 in 5 skipped on purpose, the oldest cut over 500 waiting. Off = the normal groups. Case body short form: reply_like_person: true.'),
].map((o) => ({ ...o, group: o.key.split('.')[0], flag: `--${o.key.replace('.', '-').replace(/[A-Z]/g, (c) => `-${c.toLowerCase()}`).replace(/_/g, '-')}` }));

export const MORE_GROUPS = {
  reuse: 'Repeat users (TB-4)',
  spam: 'Spam users (TB-8)',
  mix: 'Real user behaviours by % (TB-39)',
  noise: 'Noise beside the flow (TB-22, TB-3)',
  speed: 'Speed shape (TB-25)',
  long: 'Long runs (TB-26)',
  triggers: 'Many triggers in one run, % of users (TB-21)',
  files: 'Files in DMs (TB-10)',
  extra: 'Other events',
  reply: 'Public reply pace (TB-5, TB-50)',
};

/** "Reply like a person" groups (TB-5, TB-50): the hour limit (magnozy-be's default) and 3 reply lines (magnozy-be needs 3+ with the switch on). */
export const RL_HOUR_LIMIT = 60;
const RL_REPLY_TEXTS = [STEP_TEXTS.publicReply, 'Check your DMs!', 'Just sent it to you!'];
const yes = (v) => v === true || v === 'true' || v === 'on' || v === 1 || v === '1' || v === 'yes';

/** One speed as users per second (body fields per_second | per_minute | per_hour), like the server's own check. */
export function baseSpeed(body = {}) {
  const n = (v) => (v != null && v !== '' ? Number(v) : null);
  const [ps, pm, ph] = [n(body.per_second), n(body.per_minute), n(body.per_hour)];
  return ps ?? (pm != null ? pm / 60 : ph != null ? ph / 3600 : 1);
}

/** "a=1,b=2" → { a: '1', b: '2' }. */
export function pairs(text) {
  const out = {};
  for (const part of String(text || '').split(',')) {
    const [k, v] = part.split('=').map((x) => (x || '').trim());
    if (k) out[k] = v ?? '';
  }
  return out;
}

/** Users started by `sec` seconds for a speed shape (the area under the rate line). */
export function startedBy(sec, perSecond, speed) {
  if (!speed) return sec * perSecond;
  if (speed.mode === 'ramp') {
    const R = speed.rampSec;
    if (sec <= R) return speed.from * sec + ((speed.to - speed.from) * sec * sec) / (2 * R);
    return speed.from * R + ((speed.to - speed.from) * R) / 2 + speed.to * (sec - R);
  }
  if (speed.mode === 'burst') {
    const B = speed.burstAtSec;
    return sec <= B ? speed.from * sec : speed.from * B + speed.burstRate * (sec - B);
  }
  return sec * perSecond;
}

/**
 * Reads the more options from body.more (or the same groups at the top of the body), checks them and
 * fills the defaults. Returns null when every option is off (a run like before). base = { perSecond, users }.
 */
export function parseMore(body = {}, base = {}) {
  const src = body.more && typeof body.more === 'object' ? body.more : body;
  const raw = {};
  for (const o of MORE_CATALOG) {
    const [g, f] = o.key.split('.');
    const box = src[g] && typeof src[g] === 'object' ? src[g] : {};
    let v = box[f];
    if (v === '' || v === undefined || v === null) v = o.default;
    if (o.type === 'number' && v != null) {
      v = Number(v);
      if (!Number.isFinite(v) || v < o.min || v > o.max) throw new ActionError(`${MORE_GROUPS[g]} · ${o.label}: ${o.min} to ${o.max}.`);
    }
    if (o.type === 'bool') v = v === true || v === 'true' || v === 'on' || v === 1 || v === '1' || v === 'yes';
    if (o.type === 'select' && !o.options.includes(String(v))) throw new ActionError(`${o.label}: ${o.options.join(', ')}.`);
    if (o.type === 'text') v = String(v ?? '').trim();
    (raw[g] ||= {})[f] = v;
  }
  const perSecond = base.perSecond || baseSpeed(body);
  const out = { reuse: null, spam: null, mix: null, noise: null, speed: null, long: null, triggers: null, files: null, extra: null, replyLikePerson: null };

  const r = raw.reuse;
  if (r.percent > 0) {
    if (r.timesMin > r.timesMax) throw new ActionError('Repeat users: Times, least is above Times, most.');
    out.reuse = { percent: r.percent, timesMin: Math.round(r.timesMin), timesMax: Math.round(r.timesMax), multiPost: r.multiPost, sameMoment: r.sameMoment };
  }
  if (raw.spam.users > 0) out.spam = { users: Math.round(raw.spam.users), perMinute: raw.spam.perMinute, durationSec: Math.round(raw.spam.durationSec) };

  const m = raw.mix;
  const mixSum = BEHAVIOURS.reduce((a, k) => a + m[k], 0);
  if (mixSum > 100) throw new ActionError(`Real user behaviours: the % add up to ${mixSum}; at most 100 (the rest are normal users).`);
  if (mixSum > 0) out.mix = { ...Object.fromEntries(BEHAVIOURS.map((k) => [k, m[k]])), normal: 100 - mixSum, lateSec: m.lateSec, comeBackSec: m.comeBackSec, quietSec: m.quietSec };

  if (NOISE_KEYS.some((k) => raw.noise[k] > 0)) out.noise = { ...raw.noise };

  const sp = raw.speed;
  if (sp.mode !== 'fixed') {
    const from = sp.from ?? perSecond;
    const to = sp.to ?? perSecond;
    if (!(from > 0 && from <= 50 && to > 0 && to <= 50)) throw new ActionError('Speed shape: From and To are more than 0, at most 50 per second.');
    out.speed = sp.mode === 'ramp' ? { mode: 'ramp', from, to, rampSec: sp.rampSec } : { mode: 'burst', from, burstAtSec: sp.burstAtSec, burstRate: sp.burstRate };
  }

  const lg = raw.long;
  if (lg.durationHours > 0) {
    const planned = Math.floor(startedBy(lg.durationHours * 3600, perSecond, out.speed)) + 1;
    if (planned > LONG_MAX_USERS) throw new ActionError(`Long run: ${planned} users is more than ${LONG_MAX_USERS}. Use a slower speed or fewer hours.`);
    if (planned > 500 && body.confirm !== true) throw new ActionError(`A ${lg.durationHours} h run starts about ${planned} users, more than 500. Confirm first (send confirm: true).`, 428);
    out.long = { durationHours: lg.durationHours, sampleEverySec: lg.sampleEverySec, plannedUsers: planned };
  } else if (lg.sampleEverySec !== 60) out.long = { durationHours: null, sampleEverySec: lg.sampleEverySec, plannedUsers: null };

  const tr = raw.triggers;
  const trSum = TRIGGERS.reduce((a, k) => a + tr[k], 0);
  if (trSum > 0) out.triggers = Object.fromEntries(TRIGGERS.map((k) => [k, Math.round((tr[k] / trSum) * 10000) / 100]));

  if (raw.files.percent > 0) {
    const kinds = raw.files.kinds.split(',').map((x) => x.trim()).filter(Boolean);
    const bad = kinds.filter((k) => !FILE_KINDS.includes(k));
    if (!kinds.length || bad.length) throw new ActionError(`File kinds: ${FILE_KINDS.join(', ')} (got ${bad.join(', ') || 'none'}).`);
    out.files = { percent: raw.files.percent, kinds };
  }
  if (raw.extra.events) {
    const list = Object.entries(pairs(raw.extra.events)).map(([type, p]) => ({ type, percent: Number(p) }));
    for (const e of list) {
      if (!/^[a-z_]{2,30}$/.test(e.type)) throw new ActionError(`Other events: "${e.type}" is not an action type.`);
      if (!(e.percent > 0 && e.percent <= 100)) throw new ActionError(`Other events: ${e.type} needs a % from 1 to 100 (like ${e.type}=10).`);
    }
    if (list.length) out.extra = list;
  }
  // TB-5, TB-50: "Reply like a person" (more.reply.likePerson, or the short form reply_like_person: true).
  // Only for a comment start: a DM start has no public reply.
  if ((raw.reply.likePerson || yes(body.reply_like_person)) && String(body.start ?? base.start ?? 'comment').toLowerCase() !== 'dm') out.replyLikePerson = true;
  const enabled = Object.keys(out).filter((k) => out[k]);
  if (!enabled.length) return null;
  out.enabled = enabled;
  out.quietSec = m.quietSec; // TB-39 and TB-4: how long the fake watches for extra DMs
  return out;
}

/** Short notes about the options (what they need, what cannot be checked), for the page and the CLI. */
export function moreNotes(more) {
  if (!more) return [];
  const n = [];
  if (more.triggers) {
    for (const t of TRIGGERS) {
      if (!(more.triggers[t] > 0) || t === 'comment') continue;
      if (UNTESTED_TRIGGERS.includes(TRIGGER_TYPES[t])) n.push(`${t}: magnozy-be refuses go-live for "${TRIGGER_TYPES[t]}" (untested Meta feature), so these users are "not possible": the event is still sent and must answer 200.`);
    }
    n.push('Each extra trigger gets its own "TI bulk …" automation, made through magnozy-be\'s normal automation routes.');
  }
  if (more.mix && more.mix.late_answer) n.push(`Late answers wait ${more.mix.lateSec} s of real time. A gap of 24 h or more needs the clock tests (single case TS-36), not bulk.`);
  if (more.spam) n.push(`Spam: ${more.spam.users} users × ${more.spam.perMinute} DMs a minute for ${more.spam.durationSec} s. magnozy-be should mark the extra ones "flood" (check-it-yourself SQL in the report).`);
  if (more.long && more.long.durationHours) n.push(`Long run: about ${more.long.plannedUsers} users over ${more.long.durationHours} h. The report keeps a sample every ${more.long.sampleEverySec} s.`);
  if (more.noise) n.push('Noise never makes a user fail; its answers are counted on their own.');
  if (more.replyLikePerson) n.push(`Reply like a person: the comment groups use their own "TI bulk … · RL …" automations (switch on, hour limit ${RL_HOUR_LIMIT}). magnozy-be sends their public replies at least 20 s apart (one per ${3600 / RL_HOUR_LIMIT} s box), skips about 1 in 5 on purpose and cuts the oldest when more than 500 wait (hour_limit). A user whose reply magnozy-be skipped is done without it (read-only check of app.automation_comment_logs).`);
  return n;
}

/* ---------- small pickers ---------- */
/** True for about pct% of the indexes, spread evenly (exact counts, no luck). */
const hit = (i, p) => p > 0 && Math.floor(((i + 1) * p) / 100) > Math.floor((i * p) / 100);
/** Picks keys by their % in turn: always the one most behind its share (the % add up to 100). */
function spreadPicker(pcts) {
  const keys = Object.keys(pcts).filter((k) => pcts[k] > 0);
  const got = Object.fromEntries(keys.map((k) => [k, 0]));
  let n = 0;
  return () => {
    n++;
    let best = keys[0];
    let gap = -Infinity;
    for (const k of keys) {
      const g = (pcts[k] * n) / 100 - got[k];
      if (g > gap + 1e-9) {
        gap = g;
        best = k;
      }
    }
    got[best]++;
    return best;
  };
}

/* ---------- what an app DM is ---------- */
function classify(m, u) {
  const qr = m.quick_replies ? JSON.parse(m.quick_replies) : null;
  const bs = m.buttons ? JSON.parse(m.buttons) : null;
  if (qr && qr.some((q) => q.content_type === 'user_email')) return 'email_q';
  if (qr && qr.some((q) => q.content_type === 'user_phone_number')) return 'phone_q';
  if (bs && bs.some((b) => b.type === 'postback') && bs.some((b) => b.type === 'web_url')) return 'follow_request';
  if (bs && bs.some((b) => b.type === 'postback')) {
    // F31: every bulk group's opening DM is STEP_TEXTS.hello (stepsFor). Another automation's opening DM (TB-13 got
    // "Want the details? (TI SF)" from a leftover single-test automation) is not this user's flow: she fails.
    if (!String(m.text || '').includes(STEP_TEXTS.hello.text)) return 'foreign';
    return 'first_dm';
  }
  // After a refused quick reply magnozy-be asks the same question as plain text.
  if (!bs && u.exp.email_q && u.reached.email_q == null && /e-?mail/i.test(m.text || '')) return 'email_q';
  if (!bs && u.exp.phone_q && u.reached.phone_q == null && /phone/i.test(m.text || '')) return 'phone_q';
  // A "wrong email" user: magnozy-be asks again in plain text.
  if (!bs && u.behaviour === 'wrong_email' && u.wrongSent && /e-?mail/i.test(m.text || '')) return 'email_q';
  return 'final';
}

function errorReason(row) {
  if (!row) return null;
  let code = '';
  try {
    const body = row.response ? JSON.parse(row.response.slice(row.response.indexOf('{'))) : null;
    const e = body && (body.error || body);
    if (e && (e.code || e.error_subcode)) code = ` (code ${e.code}${e.error_subcode ? ` / ${e.error_subcode}` : ''})`;
  } catch {}
  return `${row.code} answered ${row.status ?? 'nothing'}${code}`;
}

/* ---------- TB-43: a user past her step time limit while magnozy-be still sends her lane ---------- */
/**
 * magnozy-be sends new comments newest-first (instagram-outgoing-message.repository.ts:1444-1459 ORDER BY
 * trigger_occurred_at DESC; instagram-slow-lane.service.ts:249; plan §28.2), so under load the FIRST
 * commenters of a burst get their opening DM last, maybe past the step time limit. Before such a user fails,
 * the engine asks magnozy_ti (one read-only query per account, at most every everyMs) whether every lane she
 * waits for still has DMs waiting/sending AND sent one in the last quietSec. Yes: she waits on, re-checked
 * every everyMs; past capFactor × the step limit only while the account's backlog keeps shrinking (F28). A lane that went quiet (or empty) fails her as before.
 * askMaxMs: how long past the limit she may wait for the first answer; staleMs: an answer older is not used.
 */
export const STEP_EXTEND = { quietSec: 180, everyMs: 15_000, capFactor: 3, capFollowsBacklog: true, askMaxMs: 60_000, staleMs: 60_000 };

/**
 * magnozy-be's send lane of a step (instagram-outgoing-message.util.ts:87-107): public reply → reply; the
 * opening DM to a comment → slow (a private reply, the chat window is closed); every other DM → fast (the
 * window is open: a DM start, a story reply, a tap, a Live comment). The comment itself is the fake's: null.
 */
export function laneForStep(step, trigger = 'comment') {
  if (!step || step === 'comment') return null;
  if (step === 'public_reply') return 'reply';
  if (step === 'first_dm') return (trigger || 'comment') === 'comment' ? 'slow' : 'fast';
  return 'fast';
}

/**
 * The lanes one user waits for now: the public reply's (when missing) and the lane of her first missing DM
 * (F35: the slow lane for both while her first DM to a comment has not come).
 * None when the comment itself is missing (nothing of magnozy-be's to wait for). reached: { step: ms }.
 */
export function waitLanes(exp = {}, reached = {}, trigger = 'comment') {
  const missing = ORDER.filter((k) => exp[k] && reached[k] == null);
  if (!missing.length || missing[0] === 'comment') return [];
  const lanes = new Set();
  // F35: a run's FIRST DM to a comment goes as a private reply on the slow lane whatever its step (hello, follow
  // ask, question or message: instagram-outgoing-message.util.ts:99-103, :112), and the public reply is made only
  // after that DM went (automation-run.service.ts:508, :3336). So until her first DM came, she waits on the slow lane.
  const firstDmPending = (trigger || 'comment') === 'comment' && !ORDER.some((k) => k !== 'comment' && k !== 'public_reply' && reached[k] != null);
  if (missing.includes('public_reply')) lanes.add(firstDmPending ? 'slow' : 'reply');
  const dm = missing.find((k) => k !== 'public_reply');
  if (dm) lanes.add(firstDmPending ? 'slow' : laneForStep(dm, trigger));
  return [...lanes].filter(Boolean);
}

/**
 * Wait on past the step limit, or fail now? Pure (unit-checkable). now / stepStart / overAt (when the
 * engine first saw her past the limit) in ms; limitMs: the step time limit; lanes: waitLanes; snap: the last
 * queue answer { at, lanes: { slow: { queued, quietSec } } } or { at, error }.
 * Returns { action: 'extend' | 'ask' | 'fail', why, pause? }. 'ask' = wait for a fresh answer (at most askMaxMs).
 * F12 (TB-7): snap.pauseRow (bulk-wait.js PAUSE_SQL: sending_states + this account's lanes): a lane that went
 * quiet while magnozy-be pauses it on purpose (its all-accounts pause / test / release spread, or that lane's own
 * stop, or < PAUSE_GRACE_MS since) is "keep waiting", not "no progress" — still only with DMs waiting on it, and
 * still at most the hard cap. pause: the pauseState that kept her waiting.
 */
export function stepExtendDecision({ now, stepStart, limitMs, overAt, lanes, snap, rule = STEP_EXTEND, cap = null }) {
  if (!lanes || !lanes.length) return { action: 'fail', why: null };
  // F28: past the cap (capFactor × the step limit) she waits on ONLY while magnozy-be's backlog for her account (DMs
  // waiting/sending on her lanes + webhooks its intake still holds) keeps shrinking: magnozy-be works one account's
  // events in order (one intake per account, ~1 event/s; paced lanes), so in a big burst the last users' DMs come
  // only after the whole backlog ahead of them. If the backlog does not shrink for quietSec, she fails as before.
  // cap: the caller's memory { at, backlog } (null until she reaches the cap). Returned as d.cap.
  const pastCap = now - stepStart >= rule.capFactor * limitMs;
  if (pastCap && !rule.capFollowsBacklog) return { action: 'fail', why: `the hard cap (${rule.capFactor}× the step time limit) was reached` };
  const fresh = snap && !snap.error && snap.at >= overAt && now - snap.at <= rule.staleMs;
  if (!fresh) {
    if (now - overAt < rule.askMaxMs) return { action: 'ask', why: "reading magnozy-be's send queue" };
    return { action: 'fail', why: `magnozy-be's send queue could not be read (${(snap && snap.error) || 'no fresh answer'})` };
  }
  const parts = [];
  const pause = snap.pauseRow !== undefined ? pauseState(snap.pauseRow, now, { lanes }) : null;
  const paused = [];
  for (const lane of lanes) {
    const s = (snap.lanes || {})[lane];
    if (!s || !(s.queued > 0)) {
      // F18: no DM on the lane YET, but magnozy-be's intake still holds this account's webhooks (her comment / DM /
      // tap is not read yet: one intake for all accounts) and the intake is moving: wait on (hard cap kept).
      const ik = snap.intake;
      if (ik && ik.pending > 0 && ik.quietSec != null && ik.quietSec <= rule.quietSec) {
        parts.push(`${lane} lane: no DM yet — magnozy-be's intake still holds ${ik.pending} webhook(s) of this account (it finished one ${Math.round(ik.quietSec)} s ago)`);
        continue;
      }
      return { action: 'fail', why: `magnozy-be has no DM waiting on this account's ${lane} lane${ik && ik.pending > 0 ? ` (its intake holds ${ik.pending} webhook(s) of this account but finished none in the last ${ik.quietSec == null ? `${Math.round(rule.quietSec / 60)}+ min` : `${Math.round(ik.quietSec)} s`})` : ''}` };
    }
    if (s.quietSec == null || !(s.quietSec <= rule.quietSec)) {
      const items = pause?.active ? pause.items.filter((i) => i.lane == null || i.lane === lane) : [];
      if (!items.length) return { action: 'fail', why: `magnozy-be sent nothing on this account's ${lane} lane for ${s.quietSec == null ? `${Math.round(rule.quietSec / 60)}+ min` : `${Math.round(s.quietSec)} s`}` };
      paused.push(...items);
      parts.push(`${lane} lane: ${s.queued} waiting, quiet ${s.quietSec == null ? `${Math.round(rule.quietSec / 60)}+ min` : `${Math.round(s.quietSec)} s`} — magnozy-be pausing on purpose: ${items.map((i) => `${i.text} (rule ${i.rule})`).join('; ')}`);
      continue;
    }
    parts.push(`${lane} lane: ${s.queued} waiting/sending, last sent ${Math.round(s.quietSec)} s ago`);
  }
  if (pastCap) {
    const backlog = lanes.reduce((a, lane) => a + Number((snap.lanes || {})[lane]?.queued || 0), 0) + Number(snap.intake?.pending || 0);
    if (!cap || backlog < cap.backlog) cap = { at: now, backlog, since: cap?.since ?? now };
    else if (now - cap.at > rule.quietSec * 1000) return { action: 'fail', why: `past the cap (${rule.capFactor}× the step time limit) magnozy-be's backlog for this account did not shrink for ${Math.round((now - cap.at) / 1000)} s (${backlog} DMs/webhooks still ahead)`, cap };
    parts.push(`past the ${rule.capFactor}× cap: this account's backlog is shrinking (${backlog} DMs/webhooks left)`);
  }
  if (!paused.length) return { action: 'extend', why: parts.join('; '), ...(pastCap ? { cap } : {}) };
  const uniq = [...new Map(paused.map((i) => [`${i.kind}|${i.lane || ''}`, i])).values()];
  return { action: 'extend', why: parts.join('; '), ...(pastCap ? { cap } : {}), pause: { active: true, items: uniq, until: Math.max(...uniq.map((i) => i.until)), text: uniq.map((i) => i.text).join('; '), rule: [...new Set(uniq.map((i) => i.rule))].join('; ') } };
}

/** The queue question of stepExtendDecision: per lane of one account, DMs waiting/sending (made since $2) and seconds since the last sent one (null: none in $3). */
const STEP_EXTEND_SQL = `SELECT m.lane,
  count(*) FILTER (WHERE m.status IN ('waiting', 'sending') AND m.created_at >= $2::timestamptz)::int AS queued,
  extract(epoch FROM now() - max(m.sent_at) FILTER (WHERE m.sent_at >= now() - $3::interval))::float AS quiet_sec
FROM app.instagram_outgoing_messages m JOIN app.channel_accounts ca ON ca.id = m.channel_account_id
WHERE ca.provider_account_id = $1 AND m.lane = ANY($4)
  AND ((m.status IN ('waiting', 'sending') AND m.created_at >= $2::timestamptz) OR m.sent_at >= now() - $3::interval)
GROUP BY m.lane`;

/**
 * F18: this account's webhooks magnozy-be has not read yet ($1 account, $2 since) and seconds since magnozy-be last
 * finished one of ANY account (its one intake; null: none in the last $3). Uses the partial "pending" index for the
 * first part (like bulk-wait.js WAIT_SQL) and only the last few minutes of events for the second.
 */
const STEP_INTAKE_SQL = `SELECT
 (SELECT count(*)::int FROM app.instagram_webhook_events e WHERE e.status IN ('received', 'queued') AND e.instagram_user_id = $1 AND e.created_at >= $2::timestamptz) AS pending,
 (SELECT extract(epoch FROM now() - max(coalesce(e.processed_at, e.updated_at)))::float FROM app.instagram_webhook_events e
   WHERE e.created_at >= now() - interval '6 hours' AND e.status NOT IN ('received', 'queued') AND coalesce(e.processed_at, e.updated_at) >= now() - $3::interval) AS quiet_sec`;

// Normal comments the noise users write (TB-3). They have no keyword, so they start nothing.
const NOISE_TEXTS = ['nice 😍', 'love this', 'wow 🔥', 'so pretty'];
const NOISE_DM = 'thanks!';
// Spam DMs: no keyword of any test automation.
const SPAM_TEXTS = ['hi', 'hello', 'hey there', 'hii', 'ok', 'hmm', 'anyone?', 'pls reply'];
const NOISE_KINDS = new Set(['plain_comment', 'reaction', 'unreact', 'read', 'edit', 'unsend']);

/** Which kind of webhook or API call this is, for the counts. */
function kindOf(c) {
  if (c.direction !== 'to_app') return c.code;
  const s = c.summary || '';
  if (/^echo/.test(s)) return 'echo';
  if (/^comment/.test(s)) return NOISE_TEXTS.some((t) => s.includes(`“${t}”`)) ? 'plain_comment' : 'comment';
  if (/^tap/.test(s)) return 'tap';
  if (/shares email/.test(s)) return 'email';
  if (/shares phone/.test(s)) return 'phone';
  if (/unreact/.test(s)) return 'unreact';
  if (/^reaction/.test(s)) return 'reaction';
  if (/^read receipt/.test(s)) return 'read';
  if (/^edited DM/.test(s)) return 'edit';
  if (/^deleted DM/.test(s)) return 'unsend';
  if (/^DM /.test(s)) return 'dm';
  if (/^story reply/.test(s)) return 'story_reply';
  if (/^story mention/.test(s)) return 'story_mention';
  if (/^shared /.test(s)) return 'shared_post';
  if (/^starter question/.test(s)) return 'starter';
  if (/^chat opened/.test(s)) return 'ref_open';
  if (/^Live comment/.test(s)) return 'live_comment';
  if (/ in a DM$/.test(s)) return 'file';
  return 'other';
}
const emptyCalls = () => ({ webhooks: { total: 0, ok: 0, failed: 0, kinds: {} }, api: { total: 0, ok: 0, failed: 0, kinds: {} } });
const isMissing = (e) => /unknown (action )?type/i.test(String(e && e.message));

/** What each behaviour should end in: for the report, and the read-only magnozy-be check in bulk-test.js --check-db. */
function expectFor(u, more) {
  const b = u.behaviour || 'normal';
  const waitFor = { first_dm: 'opening_message_button', email_q: 'email', phone_q: 'phone' };
  switch (b) {
    case 'double_tap':
      return { text: 'one flow only: no second opening, question or final DM', magnozy: { status: ['completed'] } };
    case 'never_tap':
      return { text: 'the opening DM, then no more DMs (the run waits at opening_message_button)', magnozy: { status: ['waiting'], waiting_for: 'opening_message_button' } };
    case 'wrong_email':
      return { text: 'the email question again after the wrong answer, then the flow ends', magnozy: { status: ['completed'] } };
    case 'no_answer':
      return { text: `no more DMs after the unanswered ${LABEL[u.stopAt] || 'step'} (the run waits)`, magnozy: { status: ['waiting'], waiting_for: waitFor[u.stopAt] || null } };
    case 'stop':
      return { text: 'no more automated DMs after "stop" (one confirmation allowed)', magnozy: { status: ['cancelled', 'completed'] } };
    case 'late_answer':
      return { text: `the flow still ends after a ${more.mix.lateSec} s late answer`, magnozy: { status: ['completed'] } };
    case 'comes_back':
      return u.trigger === 'comment'
        ? { text: 'done once; coming back gives no new opening DM (one opening per person per 24 h)', magnozy: { status: ['completed'] } }
        : { text: 'done once; the second start is counted (magnozy-be may start a new run)', magnozy: null };
    default:
      if (u.repeat && u.posts > 1) return { text: `one flow per post: ${u.repeat} starts on ${u.posts} posts, each post's automation at most one flow (never two for one post)`, magnozy: { status: ['completed'] } };
      return { text: u.repeat ? `every step once, even with ${u.repeat} starts (no double DMs)` : 'every step of its group, then the final DM', magnozy: { status: ['completed'] } };
  }
}

export function createBulk(ctx) {
  let run = null;
  let timer = null;
  const reportCache = new Map();
  startLoopLagMonitor(); // F6: event-loop stalls are logged and go into each report (loopLag)

  // Every webhook and API call is logged through ctx.logCall; count the ones of this run's users.
  const origLog = ctx.logCall;
  ctx.logCall = (c) => {
    const id = origLog(c);
    const u = run && c.userId ? run.byId.get(c.userId) : null;
    if (u) {
      const ok = c.status === 200;
      const k = kindOf(c);
      const noise = NOISE_KINDS.has(k);
      for (const box of [run.calls, run.groups[u.g].calls]) {
        const side = c.direction === 'to_app' ? box.webhooks : box.api;
        side.total++;
        if (ok) side.ok++;
        else if (noise) side.noiseFailed = (side.noiseFailed || 0) + 1; // noise is never a failure
        else side.failed++;
        side.kinds[k] = (side.kinds[k] || 0) + 1;
      }
      if (c.direction === 'to_app' && c.ms != null) {
        run.win.n++;
        run.win.ms += c.ms;
        if (c.ms > run.win.max) run.win.max = c.ms;
      }
      const failedChecks = (c.checks || []).filter((x) => !x.ok);
      const bad = failedChecks.length;
      if (bad) {
        u.badChecks = (u.badChecks || 0) + bad;
        // F15c: a webhook whose ONLY failed check is "answered 200 (got 5xx / no answer)" may be one Meta re-delivers.
        const statusOnly = c.direction === 'to_app' && failedChecks.every((x) => /^magnozy-be answered 200 \(got (5\d\d|no answer)\)$/.test(x.text));
        if (statusOnly) (u.badCalls ||= []).push({ id, n: bad });
      }
      if (!ok && c.direction === 'from_app') u.lastErrorCall = id;
    } else if (run && run.spam && c.userId && run.spamById.has(c.userId)) {
      const side = c.direction === 'to_app' ? run.spam.calls.webhooks : run.spam.calls.api;
      side.total++;
      if (c.status === 200) side.ok++;
      else side.failed++;
    }
    return id;
  };

  const q = {
    maxMsg: () => ctx.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM messages').get().m,
    maxCmt: () => ctx.db.prepare('SELECT COALESCE(MAX(rowid), 0) AS m FROM comments').get().m,
    newMsgs: (after) => ctx.db.prepare("SELECT rowid AS rid, * FROM messages WHERE rowid > ? AND sender = 'app' ORDER BY rowid").all(after),
    newReplies: (after) => ctx.db.prepare('SELECT rowid AS rid, parent_comment_id, created_at FROM comments WHERE rowid > ? AND user_id IS NULL AND parent_comment_id IS NOT NULL ORDER BY rowid').all(after),
    call: (id) => ctx.db.prepare('SELECT code, status, response FROM calls WHERE id = ?').get(id),
    nextName: (counter = 'bulk_user', prefix = 'bulk') => {
      ctx.db.prepare('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1').run(counter);
      return `${prefix}_${pad(ctx.db.prepare('SELECT value FROM counters WHERE name = ?').get(counter).value)}`;
    },
    userCalls: (id) => ctx.db.prepare('SELECT id, direction, code, summary, status, ms, created_at, checks FROM calls WHERE user_id = ? ORDER BY id LIMIT 200').all(id),
    userChat: (id) => ctx.db.prepare('SELECT sender, kind, text, status, created_at, buttons, quick_replies FROM messages WHERE user_id = ? ORDER BY created_at, rowid LIMIT 200').all(id),
    userComments: (id) => ctx.db.prepare('SELECT id, post_id, text, created_at FROM comments WHERE user_id = ? ORDER BY created_at LIMIT 50').all(id),
    anyPost: () => ctx.db.prepare("SELECT id FROM posts WHERE caption NOT LIKE 'Bulk test:%' ORDER BY created_at DESC LIMIT 1").get(),
  };

  /* per-second samples for the speed chart */
  function sample(at = Date.now()) {
    const sec = Math.max(0, Math.floor((at - run.startedAt) / 1000));
    while (run.samples.length <= sec) run.samples.push({ started: 0, done: 0, failed: 0 });
    return run.samples[sec];
  }

  /* counts kept as things happen, so a big run never walks every user */
  function setStatus(u, status) {
    const g = run.groups[u.g].counts;
    if (u.status) {
      run.counts[u.status]--;
      g[u.status]--;
    }
    u.status = status;
    run.counts[status] = (run.counts[status] || 0) + 1;
    g[status] = (g[status] || 0) + 1;
    if (status === 'waiting') run.waiting.add(u);
    else run.waiting.delete(u);
  }
  function reach(u, step, at = Date.now()) {
    if (u.reached[step] != null || !u.exp[step]) return;
    const t = Math.max(0, at - u.startedAt);
    u.reached[step] = t;
    run.stepStats[step].reached++;
    run.stepStats[step].sum += t;
    closeExt(u, Date.now(), true);
    u.stepStart = Date.now();
  }
  function nextStep(u) {
    return ORDER.find((k) => u.exp && u.exp[k] && u.reached[k] == null) || 'final';
  }
  function finish(u, status, reason, at = Date.now()) {
    if (u.status !== 'waiting') return;
    closeExt(u, at, status === 'done');
    u.endedAt = at;
    u.ms = (u.flowEndAt || at) - u.startedAt;
    if (reason) u.reason = reason;
    if (status === 'failed') u.failedStep = u.watched ? 'Extra DMs check' : LABEL[nextStep(u)];
    if (u.got || run.more.mix) u.verdict = verdictOf(u, status);
    setStatus(u, status);
    if (status === 'done') sample(at).done++;
    if (status === 'failed') sample().failed++;
    if (status === 'done') afterDone(u);
  }
  /**
   * F15: magnozy-be did not answer 200, but Meta (the fake, retry on for this account) sends the same POST
   * again, like real Meta does for up to 36 h. Only for a 5xx or no answer (load shedding 503, API down);
   * a 4xx is a real refusal and fails the user at once, as before. Returns true when the user goes on
   * waiting for magnozy-be's next DM (the normal step time limit still applies); false = fail now as before.
   * When every Meta retry fails too (gave up) or is dropped (webhooks off / app removed), the user fails then,
   * if she has not moved on meanwhile. A retry cancelled (case end) leaves it to the step time limit.
   */
  function waitForMetaRetry(u, a, r) {
    const st = r.status;
    if (r.held || !(st == null || st === 0 || st >= 500)) return false;
    const entry = { type: a.type, status: st || null, callId: r.call_id ?? null, result: 'waiting' };
    const stepAt = nextStep(u);
    const myRun = run;
    const queued = onRetryEnd(ctx, r.call_id, (end) => {
      if (run !== myRun) return; // an older run's retry
      entry.result = end.state;
      entry.attempts = end.attempts;
      if (end.lastStatus != null) entry.lastStatus = end.lastStatus;
      const m = myRun && myRun.metaRetry;
      if (m) {
        if (end.state === 'delivered') m.delivered++;
        else if (end.state === 'gave_up') m.gaveUp++;
        else if (end.state === 'dropped') m.dropped++;
        else m.cancelled++;
      }
      if (end.state !== 'gave_up' && end.state !== 'dropped') return;
      if (u.status !== 'waiting' || nextStep(u) !== stepAt) return; // she moved on meanwhile (e.g. a second tap got through)
      const last = end.lastStatus || st || 'nothing';
      finish(u, 'failed', end.state === 'gave_up' ? `${a.type}: magnozy-be answered ${last} on every Meta retry` : `${a.type}: magnozy-be answered ${st || 'nothing'}; Meta's retry was dropped (${end.why || 'webhooks off'})`);
    });
    if (!queued) return false; // retry off for this account (or not kept): Meta will not send it again
    (u.retried ||= []).push(entry);
    if (run && run.metaRetry) run.metaRetry.actions++;
    return true;
  }
  function act(u, a, onOk) {
    u.busy = true;
    runAction(ctx, { ...a, user_id: u.id })
      .then((r) => {
        u.busy = false;
        if (u.status !== 'waiting') return; // stopped meanwhile
        if (!r.sent) return finish(u, 'failed', `${a.type}: not sent (${r.why || 'webhooks off'})`);
        if (r.status !== 200 && !waitForMetaRetry(u, a, r)) return finish(u, 'failed', `${a.type}: magnozy-be answered ${r.status || 'nothing'}`);
        closeExt(u, Date.now(), true);
        u.stepStart = Date.now();
        if (onOk) onOk(r);
      })
      .catch((e) => {
        u.busy = false;
        if (u.status !== 'waiting') return;
        // A new action type another helper has not added yet: say so, do not crash.
        if (isMissing(e)) return finish(u, 'not_possible', `fake feature missing: ${a.type}`);
        finish(u, 'failed', `${a.type}: ${e.message}`);
      });
  }

  /* ---------- side events: noise, repeats, files, other events (never block the user's own flow) ---------- */
  function sideStat(label) {
    return (run.side[label] ||= { sent: 0, ok: 0, notOk: 0, missing: 0, errors: 0, lastError: null });
  }
  /** Sends one side event for this user. counts: noise (never a failure) or a checked extra. Returns the result or null. */
  async function side(u, a, label) {
    const st = sideStat(label);
    st.sent++;
    run.sideInFlight++;
    try {
      const r = await runAction(ctx, { ...a, user_id: u.id });
      if (r.sent && r.status === 200) st.ok++;
      else {
        st.notOk++;
        st.lastError = `${a.type}: ${r.sent ? `answered ${r.status || 'nothing'}` : `not sent (${r.why || '?'})`}`;
      }
      if (u.extras) u.extras.push({ label, type: a.type, status: r.status ?? null });
      return r;
    } catch (e) {
      if (isMissing(e)) {
        st.missing++;
        st.lastError = `fake feature missing: ${a.type}`;
      } else {
        st.errors++;
        st.lastError = `${a.type}: ${e.message}`;
      }
      if (u.extras) u.extras.push({ label, type: a.type, status: null, error: st.lastError });
      return null;
    } finally {
      run.sideInFlight--;
    }
  }
  const isNoise = (label) => label.startsWith('noise:');

  /** Fields an "other event" needs, from what this user has. */
  function extraAction(type, u) {
    const grp = run.groups[u.g];
    const base = { type };
    if (type === 'quick_reply') return { ...base, payload: 'TI_BULK_QR', text: 'ok' };
    if (type === 'mention') return { ...base, where: 'caption', text: `Love this @${ctx.acct.username}` };
    if (type === 'comment_reply') return { ...base, parent_comment_id: u.commentId, text: 'thank you!' };
    if (type === 'comment_edit') return { ...base, comment_id: u.commentId, text: `${run.settings.keyword} please` };
    if (type === 'comment_delete') return { ...base, comment_id: u.commentId };
    if (type === 'share_post') return { ...base, post_id: grp.postId || (q.anyPost() || {}).id, kind: 'share' };
    if (type === 'owner_dm') return { ...base, text: 'Hello from the shop' };
    if (type === 'live_comment' || type === 'ad_comment' || type === 'ad_dm' || type === 'dm') return { ...base, text: 'hello' };
    if (type === 'attachment') return { ...base, kind: 'image' };
    if (type === 'starter_tap') return { ...base, question: TRIGGER_WORDS.starter_tap };
    if (type === 'ref_open') return { ...base, ref: TRIGGER_WORDS.ref_open };
    if (type === 'story_reply') return { ...base, story_id: grp.storyId, text: 'nice' };
    return base;
  }

  /** After a user is done: their noise, file and other events, one after another. */
  function afterDone(u) {
    const n = u.plan || {};
    if (!n.react && !n.unreact && !n.edit && !n.unsend && !n.file && !(n.extra && n.extra.length)) return;
    (async () => {
      if (n.react || n.unreact) await side(u, { type: 'react' }, 'noise:reactions');
      if (n.unreact) await side(u, { type: 'unreact' }, 'noise:unreacts');
      if (n.edit || n.unsend) {
        await side(u, { type: 'dm', text: NOISE_DM }, 'noise:thanks DM');
        if (n.edit) await side(u, { type: 'edit', text: `${NOISE_DM} :)` }, 'noise:edits');
        if (n.unsend) await side(u, { type: 'delete' }, 'noise:unsends');
      }
      if (n.file) await side(u, { type: 'attachment', kind: n.file }, `file:${n.file}`);
      for (const type of n.extra || []) await side(u, extraAction(type, u), `extra:${type}`);
    })().catch(() => {});
  }

  /** The first action of a user, by the group's trigger. */
  function startAction(grp) {
    const s = run.settings;
    switch (grp.trigger) {
      case 'dm':
        return { type: 'dm', text: grp.keyword || s.keyword };
      case 'story_reply':
        return { type: 'story_reply', story_id: grp.storyId, text: grp.keyword };
      case 'story_mention':
        return { type: 'story_mention', story_id: grp.storyId };
      case 'share_post':
        return { type: 'share_post', post_id: grp.postId, kind: 'share' };
      case 'starter_tap':
        return { type: 'starter_tap', question: grp.question };
      case 'ref_open':
        return { type: 'ref_open', ref: grp.ref };
      case 'live_comment':
        return { type: 'live_comment', text: grp.keyword || s.keyword, live_id: grp.liveId || undefined };
      default:
        return { type: 'comment', post_id: grp.postId, text: s.keyword };
    }
  }

  /** TB-4: the extra starts of a repeat user (more comments, on the same or other group posts). */
  function sendRepeats(u, first) {
    const r = run.more.reuse;
    const posts = first.type === 'comment' && r.multiPost ? run.commentPosts : [first.post_id];
    const at = Math.max(0, posts.indexOf(first.post_id));
    const targets = Array.from({ length: u.repeat - 1 }, (_, j) => posts[(at + 1 + j) % posts.length]);
    if (first.type === 'comment' && r.multiPost) allowFlows(u, [first.post_id, ...targets]);
    for (let j = 0; j < u.repeat - 1; j++) {
      const a = first.type === 'comment' ? { ...first, post_id: targets[j] } : { ...first };
      const go = () =>
        side(u, a, 'repeat').then((res) => {
          if (res && res.comment_id) run.byComment.set(res.comment_id, u);
          if (!res || res.status !== 200) u.repeatBad = (u.repeatBad || 0) + 1;
        });
      if (r.sameMoment) go();
      else setTimeout(go, 2000 * (j + 1));
    }
  }

  /**
   * TB-4 on several posts: magnozy-be gives one run per person per automation, so a comment on ANOTHER
   * group's post rightly starts that post's own flow too. u.allow = the most DMs of each kind the
   * user's posts may send (one flow per post). A user with a behaviour (TB-39) keeps the strict rule.
   */
  function allowFlows(u, postIds) {
    const distinct = [...new Set(postIds.filter(Boolean))];
    if (distinct.length < 2 || u.behaviour) return;
    const allow = {};
    for (const p of distinct) {
      const grp = run.groups.find((g) => g.base && g.postId === p);
      if (!grp || grp.blocked) continue;
      const e = expectedFor(grp.cfg, u.follows);
      for (const k of ['first_dm', 'follow_request', 'email_q', 'phone_q', 'final']) allow[k] = (allow[k] || 0) + (e[k] ? 1 : 0);
    }
    Object.assign(u, { posts: distinct.length, allow, opened: new Set() });
  }

  /**
   * TB-4 on several posts: is this DM part of another post's flow? A double is a DM over what the posts
   * allow, or a second first DM (private reply) for ONE post — that stays strict. Another post's DM is
   * answered like the user would (side events, never the user's own flow). True = handled here.
   */
  function moreFlows(u, m, k) {
    if (m.comment_id) {
      const c = ctx.comment(m.comment_id);
      const post = c ? c.post_id : null;
      if (post && u.opened.has(post)) {
        u.dupes.push(`${LABEL[k].toLowerCase()} (a second first DM for one post)`);
        return true;
      }
      if (post) u.opened.add(post);
    }
    // The user's own flow takes each kind first; after that, up to the allowed number is another post's flow.
    const ownHas = u.reached[k] != null || !u.exp[k];
    if (!ownHas || u.got[k] > (u.allow[k] || 0)) return false;
    u.otherFlowDms = (u.otherFlowDms || 0) + 1;
    const label = 'repeat: other post flow';
    if (k === 'follow_request') ctx.db.prepare('UPDATE users SET follows = 1 WHERE id = ?').run(u.id);
    if (k === 'first_dm' || k === 'follow_request') side(u, { type: 'tap', message_id: m.id }, label);
    else if (k === 'email_q') side(u, { type: 'email' }, label);
    else if (k === 'phone_q') side(u, { type: 'phone' }, label);
    return true;
  }

  function startUser(u) {
    const s = run.settings;
    const G = run.groups.length;
    // Half: every other user follows, and every group gets both kinds within 2 rounds of groups.
    const i = u.n - 1;
    const follows = s.follows === 'yes' || (s.follows === 'half' && (G % 2 === 1 ? i % 2 : (i + Math.floor(i / G)) % 2) === 1);
    const grp = run.groups[u.g];
    u.exp = grp.blocked ? { comment: true } : expectedFor(grp.cfg, follows);
    u.startedAt = Date.now();
    u.stepStart = Date.now();
    setStatus(u, 'waiting');
    let created;
    try {
      created = addUser(ctx, { username: q.nextName(), follows });
    } catch (e) {
      return finish(u, 'failed', `could not add the user: ${e.message}`);
    }
    Object.assign(u, { id: created.id, username: created.username, follows, followTaps: 0, inbox: [] });
    if (u.behaviour || u.repeat) Object.assign(u, { got: {}, dupes: [], extras: [] });
    for (const k of ORDER) if (u.exp[k]) run.stepStats[k].of++;
    run.byId.set(u.id, u);
    sample().started++;
    const a = startAction(grp);
    act(u, a, (r) => {
      reach(u, 'comment');
      if (a.type === 'comment' && r.comment_id) {
        u.commentId = r.comment_id;
        run.byComment.set(r.comment_id, u);
        const early = run.earlyReplies.get(r.comment_id); // the reply came before the comment's 200
        if (early != null) {
          run.earlyReplies.delete(r.comment_id);
          reach(u, 'public_reply', early);
        }
      }
      // magnozy-be cannot start this trigger (go-live refused): the event was sent and stored, nothing more to wait for.
      if (grp.blocked) finish(u, 'not_possible', grp.blocked);
    });
    if (u.repeat > 1) sendRepeats(u, a);
    if (u.plan && u.plan.plainComment) {
      const post = a.type === 'comment' ? a.post_id : (q.anyPost() || {}).id;
      if (post) side(u, { type: 'comment', post_id: post, text: NOISE_TEXTS[u.n % NOISE_TEXTS.length] }, 'noise:plainComments');
    }
  }

  /** A tap, after a random wait when the run has a tap delay (settings.tapDelay = { min, max } seconds). */
  function tapLater(u, a) {
    const d = run.settings.tapDelay;
    if (!d) return act(u, a);
    return actAfter(u, a, Math.round((d.min + Math.random() * (d.max - d.min)) * 1000));
  }
  function actAfter(u, a, ms, onOk) {
    u.busy = true;
    setTimeout(() => {
      u.busy = false;
      if (u.status === 'waiting') act(u, a, onOk);
    }, ms);
  }

  /** One app DM for this user: answer it like the user would. */
  function handle(u, m) {
    if (u.plan && u.plan.read && !u.readSent) {
      u.readSent = true;
      side(u, { type: 'read' }, 'noise:reads');
    }
    if (u.got) return handleMore(u, m);
    const k = classify(m, u);
    if (k === 'foreign') return foreignDm(u, m);
    if (k === 'first_dm') {
      reach(u, 'first_dm', m.created_at);
      return tapLater(u, { type: 'tap', message_id: m.id });
    }
    if (k === 'follow_request') return followRequest(u, m);
    if (k === 'email_q') {
      reach(u, 'email_q', m.created_at);
      return act(u, { type: 'email' });
    }
    if (k === 'phone_q') {
      reach(u, 'phone_q', m.created_at);
      return act(u, { type: 'phone' });
    }
    if (u.reached.final == null) {
      reach(u, 'final', m.created_at);
      u.finalAt = m.created_at;
    }
  }
  /** F31: an opening DM that is not the bulk group's (another automation answered her): a fail, never a step. */
  function foreignDm(u, m) {
    return finish(u, 'failed', `got an opening DM from another automation, not this group's: "${String(m.text || '').slice(0, 80)}"`);
  }
  function followRequest(u, m) {
    reach(u, 'follow_request', m.created_at);
    // magnozy-be checks the follow again after the tap; a second request means that check still says "not following"
    if (++u.followTaps > 2) return finish(u, 'failed', 'magnozy-be kept asking to follow after "I\'m following" was tapped');
    ctx.db.prepare('UPDATE users SET follows = 1 WHERE id = ?').run(u.id);
    return tapLater(u, { type: 'tap', message_id: m.id });
  }

  /** TB-39 and TB-4 users: the same flow, plus their behaviour, and every DM counted (a second one is a "double"). */
  function handleMore(u, m) {
    const k = classify(m, u);
    if (k === 'foreign') return foreignDm(u, m);
    u.got[k] = (u.got[k] || 0) + 1;
    if (u.allow && moreFlows(u, m, k)) return; // TB-4 on several posts: another post's flow (also while watching)
    if (u.watch) {
      u.watch.after++;
      u.watch.kinds.push(k);
      return;
    }
    if (u.comeBack) return u.dupes.push(`${k} (before coming back)`);
    const b = u.behaviour;
    const mix = run.more.mix;
    if (b === 'stop' && !u.stopSent) {
      reach(u, k, m.created_at);
      u.stopSent = true;
      return act(u, { type: 'dm', text: 'stop' }, () => watchQuiet(u, 'sent "stop"', 1));
    }
    if (k === 'first_dm') {
      if (u.reached.first_dm != null) return u.dupes.push('opening message');
      reach(u, 'first_dm', m.created_at);
      if (b === 'never_tap') return watchQuiet(u, 'never tapped the opening button', 0);
      if (b === 'no_answer' && u.stopAt === 'first_dm') return watchQuiet(u, 'did not tap the opening button', 0);
      const tap = { type: 'tap', message_id: m.id };
      if (b === 'double_tap') {
        side(u, tap, 'double tap'); // the second tap, at the same moment
        return act(u, tap);
      }
      if (b === 'late_answer' && !u.lateUsed) {
        u.lateUsed = true;
        return actAfter(u, tap, mix.lateSec * 1000);
      }
      return tapLater(u, tap);
    }
    if (k === 'follow_request') return followRequest(u, m);
    if (k === 'email_q' || k === 'phone_q') {
      const kind = k === 'email_q' ? 'email' : 'phone';
      if (u.reached[k] != null) {
        if (b === 'wrong_email' && k === 'email_q' && u.wrongSent && !u.reasked) {
          u.reasked = true;
          return act(u, { type: 'email' });
        }
        return u.dupes.push(LABEL[k].toLowerCase());
      }
      reach(u, k, m.created_at);
      if (b === 'no_answer' && u.stopAt === k) return watchQuiet(u, `did not answer the ${kind} question`, 0);
      if (b === 'wrong_email' && k === 'email_q') {
        u.wrongSent = true;
        return act(u, { type: 'dm', text: 'my mail is abc at gmail' });
      }
      if (b === 'late_answer' && !u.lateUsed) {
        u.lateUsed = true;
        return actAfter(u, { type: kind }, mix.lateSec * 1000);
      }
      return act(u, { type: kind });
    }
    if (u.reached.final != null) return u.dupes.push('final DM');
    reach(u, 'final', m.created_at);
    u.finalAt = m.created_at;
  }

  /** Watch the chat for `sec` seconds; more than `max` DMs is a fail (max null = only count them). */
  function watchQuiet(u, why, max, mode = 'quiet') {
    const sec = run.more.quietSec || 20;
    if (!u.flowEndAt) u.flowEndAt = Date.now();
    u.watch = { why, max, mode, after: 0, kinds: [], until: Date.now() + sec * 1000 };
  }
  function endWatch(u) {
    const w = u.watch;
    u.watch = null;
    u.watched = { why: w.why, after: w.after, kinds: w.kinds, max: w.max, mode: w.mode };
    const problems = [];
    if (u.dupes.length) problems.push(`double DMs: ${u.dupes.join(', ')}`);
    if (w.max != null && w.after > w.max) problems.push(`${w.why}, but ${w.after} more DM${w.after > 1 ? 's' : ''} came (${w.kinds.join(', ')})`);
    if (u.repeatBad) problems.push(`${u.repeatBad} repeat start${u.repeatBad > 1 ? 's were' : ' was'} not answered 200`);
    if (u.behaviour === 'wrong_email' && u.wrongSent && !u.reasked && u.exp.email_q) problems.push('magnozy-be did not ask for the email again after the wrong answer');
    finish(u, problems.length ? 'failed' : 'done', problems.join('; ') || null);
  }
  /** The whole flow came: done now, or first watch for doubles, or come back later. */
  function flowDone(u, at) {
    u.flowEndAt = at;
    if (u.behaviour === 'comes_back') {
      u.comeBack = { at: Date.now() + run.more.mix.comeBackSec * 1000 };
      return;
    }
    watchQuiet(u, 'after the final DM', 0, 'doubles');
  }

  function check(u, now) {
    while (u.inbox && u.inbox.length && !u.busy && u.status === 'waiting') handle(u, u.inbox.shift());
    if (u.busy || u.status !== 'waiting') return;
    if (u.watch) {
      if (now >= u.watch.until) endWatch(u);
      return;
    }
    if (u.comeBack) {
      if (now < u.comeBack.at) return;
      // Comes back: the same start again. Comment start: no new opening DM is the rule (one per person per 24 h).
      u.comeBack = null;
      const trig = run.groups[u.g].trigger || 'comment';
      return act(u, startAction(run.groups[u.g]), () => watchQuiet(u, 'came back and started again', trig === 'comment' ? 0 : null, 'came back'));
    }
    if (u.reached.final != null) {
      // Reply like a person: a public reply magnozy-be skipped on purpose (random, hour_limit, …) is not missing.
      // F30: magnozy-be's rule — a follow check that could not read the follow tries once more, then counts her as
      // following (instagram-sending.constants.ts:474, §30.9): no follow request then. Only when her LAST TWO follow
      // checks (B10) before the final DM both failed (no 200) — e.g. TB-42's random Meta errors.
      const followAssumed = () => {
        if (u.followAssumed !== undefined) return u.followAssumed;
        const b10 = q.userCalls(u.id).filter((c) => c.code === 'B10' && c.direction === 'from_app' && c.created_at <= u.finalAt);
        const last2 = b10.slice(-2);
        u.followAssumed = last2.length === 2 && last2.every((c) => c.status !== 200);
        return u.followAssumed;
      };
      const missing = ORDER.filter((k) => u.exp[k] && u.reached[k] == null && !(k === 'public_reply' && u.replySkipped) && !(k === 'follow_request' && u.reached.final != null && followAssumed()));
      const doneAt = Math.max(u.finalAt, u.startedAt + (u.reached.public_reply || 0));
      if (!missing.length) return u.got ? flowDone(u, doneAt) : finish(u, 'done', null, doneAt);
      // magnozy-be spaces out public replies on purpose (its own pace), so a late public reply waits
      // under the run's time limit (counted from the final DM), or until it comes when the limit is off.
      if (missing.length === 1 && missing[0] === 'public_reply') {
        if (u.replyProblem) return finish(u, 'failed', `the final DM came, but ${u.replyProblem}`);
        const t = run.settings.timeout;
        if (t != null && now - u.finalAt > t * 1000) return finish(u, 'failed', `the final DM came, but no public reply within ${t} s after it (magnozy-be spaces public replies out; try a bigger time limit, or off)`);
        if (run.groups[u.g].rl) run.replyAsk.add(u); // ask magnozy_ti whether it skipped this reply
        return;
      }
      // Another step this group has did not come (magnozy-be skipped it): wait 30 s for a late one, then fail.
      if (now - u.stepStart > 30_000) return finish(u, 'failed', `the final DM came, but no ${missing.map((k) => LABEL[k].toLowerCase()).join(', ')}`);
      return;
    }
    const t = run.settings.timeout;
    if (t != null && now - u.stepStart > t * 1000) {
      // TB-43: magnozy-be still sends the lane she waits for (newest comment first): wait on (stepExtendDecision).
      if (keepWaiting(u, now, t)) return;
      const err = u.lastErrorCall ? errorReason(q.call(u.lastErrorCall)) : null;
      finish(u, 'failed', `no ${LABEL[nextStep(u)].toLowerCase()} within ${t} s${extNote(u, now)}${err ? `; last error: ${err}` : ''}`);
    }
  }

  /* ---------- TB-43: past the step time limit while magnozy-be still sends her lane (STEP_EXTEND) ---------- */
  /** True = she waits on (asked magnozy_ti, or her lane is still sending). Sets u.ext; counts in run.stepExt. */
  function keepWaiting(u, now, t) {
    if (run.settings.stepExtend === false) return false;
    const step = nextStep(u);
    let e = u.ext;
    if (!e || e.step !== step || e.stepStart !== u.stepStart) {
      e = u.ext = { step, stepStart: u.stepStart, limitAt: u.stepStart + t * 1000, overAt: now, lanes: waitLanes(u.exp || {}, u.reached || {}, run.groups[u.g].trigger || 'comment'), extended: false, why: null, failWhy: null };
    }
    const ex = run.stepExt;
    const d = stepExtendDecision({ now, stepStart: u.stepStart, limitMs: t * 1000, overAt: e.overAt, lanes: e.lanes, snap: ex.snap, cap: e.cap || null });
    if (d.cap) e.cap = d.cap;
    if (d.action === 'fail') {
      e.failWhy = d.why;
      return false;
    }
    // 'ask' counts too: a user who gets her DM while the engine reads the queue waited past the limit.
    if (!e.extended) {
      e.extended = true;
      ex.users++;
    }
    if (d.action === 'extend') e.why = d.why;
    if (d.pause) {
      // F12: kept waiting through magnozy-be's pause (for the bulk report).
      if (!e.paused) {
        e.paused = true;
        ex.pauseUsers = (ex.pauseUsers || 0) + 1;
      }
      ex.pause = notePause(ex.pause, d.pause, now);
    }
    ex.want = true;
    return true;
  }
  /** Ends a wait past the limit (her step came: ok, or she ended): counts the extra wait. */
  function closeExt(u, at, ok) {
    const e = u.ext;
    if (!e) return;
    u.ext = null;
    if (!e.extended) return;
    const extra = Math.max(0, at - e.limitAt);
    const ex = run.stepExt;
    u.extraMs = (u.extraMs || 0) + extra;
    ex.maxExtraMs = Math.max(ex.maxExtraMs, extra);
    ex.sumExtraMs += extra;
    if (ok) ex.gotAfter++;
    else ex.failedAfter++;
  }
  /** The failure reason's tail: why she did (not) wait longer. */
  function extNote(u, now) {
    const e = u.ext;
    if (!e || !e.lanes.length || !e.failWhy) return '';
    if (!e.extended) return `; not waited longer: ${e.failWhy}`;
    return `; waited ${Math.round((now - e.limitAt) / 1000)} s more${e.why ? ` while magnozy-be still sent (${e.why})` : ''}, then ${e.failWhy}`;
  }
  /** One shared read-only query for this account's lanes (only while a user waits past her limit), at most every STEP_EXTEND.everyMs. */
  function extTick(now) {
    const ex = run.stepExt;
    if (!ex.want || ex.busy || now < ex.next) return;
    const r = run;
    ex.want = false;
    ex.busy = true;
    ex.next = now + STEP_EXTEND.everyMs;
    ex.queries++;
    const at = now;
    const params = [String(r.accountUserId), new Date(r.startedAt - 60_000).toISOString(), `${STEP_EXTEND.quietSec} seconds`, ['slow', 'fast', 'reply']];
    (async () => {
      readOnlySqlFn ||= (await import('./shared.js')).readOnlySql;
      // F12: the pause read (sending_states + this account's lanes) beside the queue read; its failure only leaves it out.
      const [res, pz, ik] = await Promise.all([
        readOnlySqlFn(STEP_EXTEND_SQL, params),
        readOnlySqlFn(PAUSE_SQL, [String(r.accountUserId)]).catch((e) => ({ error: e.message })),
        readOnlySqlFn(STEP_INTAKE_SQL, params.slice(0, 3)).catch((e) => ({ error: e.message })), // F18
      ]);
      if (res.error) throw new Error(res.error);
      const lanes = {};
      for (const row of res.rows || []) lanes[row.lane] = { queued: Number(row.queued) || 0, quietSec: row.quiet_sec == null ? null : Number(row.quiet_sec) };
      const ir = ik && !ik.error ? ik.rows?.[0] : null;
      const intake = ir ? { pending: Number(ir.pending) || 0, quietSec: ir.quiet_sec == null ? null : Number(ir.quiet_sec) } : null;
      ex.snap = pz && !pz.error ? { at, lanes, intake, pauseRow: pz.rows?.[0] || null } : { at, lanes, intake, pauseError: String(pz?.error || 'no answer').slice(0, 200) };
    })()
      .catch((e) => {
        ex.errors++;
        ex.lastError = String(e.message || e).slice(0, 200);
        ex.snap = { at, error: ex.lastError };
      })
      .finally(() => (ex.busy = false));
  }

  /* ---------- TB-5, TB-50: "Reply like a person" replies magnozy-be skipped on purpose ---------- */
  /**
   * With the switch on, magnozy-be skips about 1 in 5 public replies on purpose (random) and cuts the
   * oldest when more than 500 wait (hour_limit); the fake never sees those. Every 15 s, one read-only
   * query on magnozy_ti (readOnlySql: SELECT only, inside BEGIN READ ONLY … ROLLBACK) asks the comment
   * log of the users that wait only for their public reply.
   */
  let readOnlySqlFn = null;
  function replyTick(now) {
    if (!run.replyAsk.size || run.replyAskBusy || now < run.replyAskNext) return;
    const users = [...run.replyAsk].filter((u) => u.status === 'waiting' && u.reached.public_reply == null && !u.replySkipped && u.commentId);
    run.replyAsk.clear();
    if (!users.length) return;
    const r = run;
    r.replyAskBusy = true;
    r.replyAskNext = now + 15_000;
    const sql = `SELECT l.instagram_comment_id AS comment_id, l.public_reply_status AS status, coalesce(l.public_reply_skip_reason, '') AS reason
FROM app.automation_comment_logs l
WHERE l.instagram_comment_id = ANY($1) AND l.created_at >= $2::timestamptz`;
    const params = [users.map((u) => String(u.commentId)), new Date(r.startedAt - 60_000).toISOString()];
    (async () => {
      // Loaded on first use only (shared.js has the one read-only SQL helper).
      readOnlySqlFn ||= (await import('./shared.js')).readOnlySql;
      const res = await readOnlySqlFn(sql, params);
      if (res.error) {
        r.replyAskError = res.error;
        return;
      }
      for (const row of res.rows || []) {
        const u = r.byComment.get(String(row.comment_id));
        if (!u || u.status !== 'waiting' || u.reached.public_reply != null || u.replySkipped) continue;
        if (row.status === 'skipped' || row.status === 'off') {
          u.replySkipped = row.reason || row.status;
          r.replySkips[u.replySkipped] = (r.replySkips[u.replySkipped] || 0) + 1;
        } else if (row.status === 'failed' || row.status === 'expired') u.replyProblem = `magnozy-be's public reply ${row.status} (comment log)`;
      }
    })()
      .catch((e) => (r.replyAskError = e.message))
      .finally(() => (r.replyAskBusy = false));
  }

  /* ---------- TB-8: spam users ---------- */
  function startSpam() {
    const sp = run.more.spam;
    run.spam = { ...sp, users: [], appDms: 0, over: false, calls: emptyCalls() };
    for (let k = 0; k < sp.users; k++) {
      try {
        const c = addUser(ctx, { username: q.nextName('bulk_spam', 'bulk_spam'), follows: false });
        const su = { id: c.id, username: c.username, sent: 0, ok: 0, notOk: 0, inFlight: 0, missing: 0 };
        run.spam.users.push(su);
        run.spamById.set(c.id, su);
      } catch (e) {
        run.spam.error = `could not add a spam user: ${e.message}`;
        break;
      }
    }
  }
  function spamTick(now) {
    const sp = run.spam;
    if (!sp || sp.over) return;
    const el = (now - run.startedAt) / 1000;
    const total = Math.floor((sp.durationSec * sp.perMinute) / 60);
    const due = Math.min(total, Math.floor((Math.min(el, sp.durationSec) * sp.perMinute) / 60) + 1);
    for (const su of sp.users) {
      while (su.sent < due && su.inFlight < 10) {
        su.sent++;
        su.inFlight++;
        runAction(ctx, { type: 'dm', user_id: su.id, text: SPAM_TEXTS[su.sent % SPAM_TEXTS.length] })
          .then((r) => (r.sent && r.status === 200 ? su.ok++ : su.notOk++))
          .catch(() => su.missing++)
          .finally(() => su.inFlight--);
      }
    }
    if (el >= sp.durationSec && sp.users.every((su) => su.inFlight === 0)) sp.over = true;
  }

  /* ---------- TB-26: memory and timing samples ---------- */
  function healthTick(now, force = false) {
    if (now < run.nextHealth && !force) return;
    const every = (run.more.long && run.more.long.sampleEverySec) || 60;
    run.nextHealth = now + every * 1000;
    const mem = process.memoryUsage();
    const w = run.win;
    run.health.push({
      t: Math.round((now - run.startedAt) / 1000),
      rssMb: Math.round(mem.rss / 1048576),
      heapMb: Math.round(mem.heapUsed / 1048576),
      lagMs: run.lagMax,
      started: run.started,
      waiting: run.waiting.size,
      done: run.counts.done || 0,
      failed: run.counts.failed || 0,
      webhooks: w.n,
      webhookAvgMs: w.n ? Math.round(w.ms / w.n) : null,
      webhookMaxMs: w.n ? w.max : null,
      // The test copy's memory (filled in a moment later, below): API = port 3100, worker = port 9190.
      beApiPid: null,
      beApiRssMb: null,
      beWorkerPid: null,
      beWorkerRssMb: null,
    });
    sampleBe(run, run.health[run.health.length - 1]);
    run.win = { n: 0, ms: 0, max: 0 };
    run.lagMax = 0;
    // A 48 h run at 5 s would be 34,560 points: keep every other old point past 5,000.
    if (run.health.length > 5000) run.health = run.health.filter((_, i) => i % 2 === 0 || i > run.health.length - 500);
  }

  // Fills one sample with the RSS of magnozy-be's test copy (async: lsof/ps never block the fake).
  // A restart (new pid) is written in the sample as beRestart, so the checks judge each stretch on its own.
  function sampleBe(r, sample) {
    if (r.beBusy) return;
    r.beBusy = true;
    const env = ctx.env || {};
    const apiPort = Number(env.TEST_MAGNOZY_PORT) || 3100;
    const workerPort = Number(env.TEST_WORKER_HEALTH_PORT) || 9190;
    r.bePids = r.bePids || { api: {}, worker: {} };
    Promise.all([readBeProc(apiPort, r.bePids.api), readBeProc(workerPort, r.bePids.worker)])
      .then(([api, worker]) => {
        sample.beApiPid = api.pid;
        sample.beApiRssMb = api.rssMb;
        sample.beWorkerPid = worker.pid;
        sample.beWorkerRssMb = worker.rssMb;
        const restarts = [api.restarted && `api ${api.restarted}`, worker.restarted && `worker ${worker.restarted}`].filter(Boolean);
        if (restarts.length) sample.beRestart = restarts.join(', ');
      })
      .catch(() => {})
      .finally(() => (r.beBusy = false));
  }

  function tick() {
    if (!run || (run.state !== 'running' && run.state !== 'stopping')) return;
    const now = Date.now();
    run.lagMax = Math.max(run.lagMax, now - run.lastTick - 250);
    run.lastTick = now;
    if (run.state === 'running') {
      const el = (now - run.startedAt) / 1000;
      const due = Math.min(run.users.length, Math.floor(startedBy(el, run.settings.perSecond, run.more.speed)) + 1);
      while (run.started < due) startUser(run.users[run.started++]);
      spamTick(now);
    }
    // One query for all new DMs and one for all new public replies, then hand them to their users.
    for (const m of q.newMsgs(run.msgRid)) {
      run.msgRid = m.rid;
      const u = run.byId.get(m.user_id);
      if (u && u.status === 'waiting') u.inbox.push(m);
      else if (run.spam && run.spamById.has(m.user_id)) run.spam.appDms++;
    }
    for (const c of q.newReplies(run.cmtRid)) {
      run.cmtRid = c.rid;
      const u = run.byComment.get(c.parent_comment_id);
      if (u) reach(u, 'public_reply', c.created_at);
      else run.earlyReplies.set(c.parent_comment_id, c.created_at);
    }
    for (const u of [...run.waiting]) check(u, now);
    replyTick(now);
    extTick(now);
    healthTick(now);
    const allStarted = run.started >= run.users.length || run.state === 'stopping';
    const spamOver = !run.spam || run.spam.over || run.state === 'stopping';
    // Side events (noise, files, repeats) still on their way: wait for them, at most 30 s after the last user.
    if (allStarted && run.waiting.size === 0 && !run.lastUserAt) run.lastUserAt = now;
    const sideOver = run.sideInFlight <= 0 || run.state === 'stopping' || (run.lastUserAt && now - run.lastUserAt > 30_000);
    if (allStarted && run.waiting.size === 0 && spamOver && sideOver) end();
  }

  // Ends the run: asks magnozy-be for its own counts (onEnd), then saves the report. 'finishing' until saved:
  // reportFile (and the final state) are set only once the file is on disk, so a reader that waits for
  // "done/stopped + reportFile" always finds the whole file.
  // F6 (5 Dec): the report is built, turned into text and written without blocking the event loop (the
  // fake answers magnozy-be's calls on that loop): proof users one by one with a break between them,
  // stringifyAsync, fs.promises to a tmp file + rename (same path as before).
  function end() {
    clearInterval(timer);
    timer = null;
    const r = run;
    for (const u of r.users) if (u.status === 'pending') setStatus(u, 'not started');
    r.endedAt = Date.now();
    if (r.spam) r.spam.over = true;
    healthTick(r.endedAt, true); // one last sample
    const final = r.state === 'stopping' ? 'stopped' : 'done';
    r.state = 'finishing';
    r.summary = summarize(r);
    Promise.resolve(r.onEnd ? r.onEnd(r) : null)
      .catch((e) => ({ error: e.message }))
      .then(async (magnozy) => {
        r.magnozy = magnozy || null;
        // The account is in the name: several accounts may run at the same second.
        const file = `bulk-${stamp(r.startedAt)}-${String(ctx.acct.username).replace(/[^a-z0-9]+/gi, '-')}.json`;
        try {
          await mkdir(REPORTS_DIR, { recursive: true });
          r.loopLag = loopLagBetween(r.startedAt, Date.now());
          const proofPart = r.settings.more ? await proofAsync(r) : null;
          const body = publicRun(r, { full: true, proof: proofPart });
          // What the file says once saved (the run object keeps 'finishing' until then).
          body.state = final;
          body.reportFile = file;
          await writeAtomicAsync(join(REPORTS_DIR, file), await stringifyAsync(body));
          r.reportFile = file;
        } catch (e) {
          r.reportError = e.message;
        }
        r.state = final;
      });
  }

  function summarize(r) {
    const times = [];
    const failures = [];
    const notPossible = [];
    let badChecks = 0;
    let retryAccepted = 0; // F15
    for (const u of r.users) {
      if (u.status === 'done') times.push(u.ms);
      if (u.status === 'failed') failures.push({ n: u.n, username: u.username, id: u.id, step: u.failedStep, reason: u.reason, behaviour: u.behaviour || undefined, trigger: r.groups[u.g].trigger || undefined });
      if (u.status === 'not_possible') notPossible.push({ n: u.n, username: u.username, id: u.id, reason: u.reason, trigger: r.groups[u.g].trigger || undefined });
      badChecks += u.badChecks || 0;
      // F15: a webhook magnozy-be answered 5xx (its designed load shedding: "503 … Meta delivers again",
      // magnozy-be instagram-webhook.overview.md:164-166, 246, 278; overload-guard.middleware.ts:72) whose Meta
      // retry then got a 200 is how magnozy-be's rule works, not a failed check: leave out exactly that one
      // "answered 200" check of the first try. A retry that gave up / was dropped / is still waiting still counts.
      // F15c: counted per call, not per user action: every call of a chain Meta finally delivered (first try,
      // failed resends, and webhooks the fake sends by itself such as echoes) whose only failure is that status.
      let accepted = 0;
      for (const b of u.badCalls || []) if (wasRetryDelivered(ctx, b.id)) accepted += b.n;
      if (accepted) {
        badChecks -= Math.min(accepted, u.badChecks || 0);
        retryAccepted += accepted;
      }
    }
    times.sort((a, b) => a - b);
    const out = {
      totalMs: (r.endedAt || Date.now()) - r.startedAt,
      done: times.length,
      failed: failures.length,
      avgMs: times.length ? Math.round(times.reduce((a, b) => a + b, 0) / times.length) : null,
      fastestMs: times.length ? times[0] : null,
      slowestMs: times.length ? times[times.length - 1] : null,
      badChecks,
      retryAccepted, // F15: first tries answered 5xx that Meta's retry then delivered (200)
      failures: failures.slice(0, 500),
    };
    if (notPossible.length) {
      out.notPossible = notPossible.length;
      out.notPossibleList = notPossible.slice(0, 200);
    }
    return out;
  }

  /** Expected vs got for one TB-39 / TB-4 user. */
  function verdictOf(u, status) {
    const e = expectFor(u, run.more);
    const got = [`${status}${u.reason ? `: ${u.reason}` : ''}`];
    const steps = ORDER.filter((k) => u.reached[k] != null).map((k) => LABEL[k].toLowerCase());
    if (steps.length) got.push(`steps: ${steps.join(', ')}`);
    if (u.dupes && u.dupes.length) got.push(`doubles: ${u.dupes.join(', ')}`);
    if (u.otherFlowDms) got.push(`${u.otherFlowDms} DM${u.otherFlowDms === 1 ? '' : 's'} of the other posts' flows`);
    if (u.watch || u.watched) {
      const w = u.watch || u.watched;
      got.push(`${w.after} DM${w.after === 1 ? '' : 's'} while watching (${w.why})`);
    }
    if (u.reasked) got.push('asked for the email again');
    return { behaviour: u.behaviour || 'normal', expected: e.text, got: got.join(' · '), match: status === 'not_possible' ? null : status === 'done', magnozy: e.magnozy };
  }

  /** Totals by behaviour, trigger, noise and side events, for the report and the page. */
  function totals(r) {
    const by = (key) => {
      const out = {};
      for (const u of r.users) {
        const k = key(u);
        if (!k) continue;
        const b = (out[k] ||= { users: 0, done: 0, failed: 0, waiting: 0, not_possible: 0, other: 0 });
        b.users++;
        if (b[u.status] != null) b[u.status]++;
        else b.other++;
      }
      return out;
    };
    const more = r.more;
    const t = { users: r.users.length, started: r.started, counts: { ...r.counts } };
    if (more.mix) t.byBehaviour = by((u) => u.behaviour || 'normal');
    if (more.triggers || r.groups.some((g) => g.trigger && g.trigger !== 'comment')) t.byTrigger = by((u) => r.groups[u.g].trigger || 'comment');
    if (more.reuse) t.reuse = { repeatUsers: r.users.filter((u) => u.repeat > 1).length, ...by((u) => (u.repeat > 1 ? `repeats ${u.repeat}×` : null)) };
    if (Object.keys(r.side).length) t.sideEvents = r.side;
    if (r.spam) {
      const s = r.spam;
      t.spam = { users: s.users.length, perMinute: s.perMinute, durationSec: s.durationSec, sent: s.users.reduce((a, x) => a + x.sent, 0), ok: s.users.reduce((a, x) => a + x.ok, 0), notOk: s.users.reduce((a, x) => a + x.notOk, 0), missing: s.users.reduce((a, x) => a + x.missing, 0), appDms: s.appDms, calls: s.calls, error: s.error || undefined };
    }
    const blocked = r.groups.filter((g) => g.blocked);
    if (blocked.length) t.notPossibleGroups = blocked.map((g) => ({ code: g.code, trigger: g.trigger, reason: g.blocked }));
    // TB-5, TB-50: public replies magnozy-be skipped on purpose, by reason (read from its comment log).
    if (more.replyLikePerson) t.publicReplySkips = { ...r.replySkips, checkError: r.replyAskError || undefined };
    // F15: user actions magnozy-be did not answer 200 (5xx / no answer) that waited for Meta's retry.
    if (r.metaRetry) t.metaRetried = r.metaRetry.actions;
    return t;
  }

  /** Proof for one user: calls, chat, behaviour, expected vs got. */
  function proofOf(r, u) {
    const out = { n: u.n, username: u.username, id: u.id, group: r.groups[u.g].code, trigger: r.groups[u.g].trigger || 'comment', behaviour: u.behaviour || 'normal', repeat: u.repeat || 1, status: u.status, reason: u.reason || null, ms: u.ms ?? null };
    out.expected = u.verdict ? u.verdict.expected : ORDER.filter((k) => u.exp && u.exp[k]).map((k) => LABEL[k]);
    out.got = u.verdict ? u.verdict.got : ORDER.filter((k) => u.reached[k] != null).map((k) => LABEL[k]);
    out.match = u.status === 'not_possible' ? null : u.status === 'done';
    if (u.verdict && u.verdict.magnozy) out.expectMagnozy = u.verdict.magnozy;
    if (u.posts > 1) out.posts = u.posts;
    if (u.replySkipped) out.replySkipped = u.replySkipped;
    if (u.extras && u.extras.length) out.sideEvents = u.extras;
    if (u.retried && u.retried.length) out.retried = u.retried; // F15: actions that waited for Meta's retry
    if (!u.id) return out;
    try {
      out.calls = q.userCalls(u.id).map((c) => {
        const checks = JSON.parse(c.checks || '[]');
        return { id: c.id, direction: c.direction, code: c.code, summary: c.summary, status: c.status, ms: c.ms, at: c.created_at, badChecks: checks.filter((x) => !x.ok).map((x) => x.text) };
      });
      out.chat = q.userChat(u.id).map((m) => ({ from: m.sender, kind: m.kind, text: m.text, status: m.status, at: m.created_at, buttons: m.buttons ? JSON.parse(m.buttons).map((b) => b.title) : undefined, quickReplies: m.quick_replies ? JSON.parse(m.quick_replies).map((x) => x.content_type || x.title) : undefined }));
      out.comments = q.userComments(u.id);
    } catch (e) {
      out.proofError = e.message;
    }
    return out;
  }
  /** 5 sample users (different behaviours and triggers first) + every failed user (at most 500). */
  function proof(r) {
    const started = r.users.filter((u) => u.id);
    const picked = [];
    const seen = new Set();
    for (const u of started) {
      const key = `${u.behaviour || 'normal'}/${r.groups[u.g].trigger || 'comment'}/${u.status}`;
      if (picked.length < 5 && !seen.has(key)) {
        seen.add(key);
        picked.push(u);
      }
    }
    for (const u of started) if (picked.length < 5 && !picked.includes(u)) picked.push(u);
    const failed = started.filter((u) => u.status === 'failed');
    return { samples: picked.map((u) => proofOf(r, u)), failed: failed.slice(0, 500).map((u) => proofOf(r, u)), failedTotal: failed.length, failedCut: failed.length > 500 ? failed.length - 500 : 0 };
  }

  /** proof(r) without blocking: a break (setImmediate) after every few users (each reads the fake's database). */
  async function proofAsync(r) {
    const started = r.users.filter((u) => u.id);
    const picked = [];
    const seen = new Set();
    for (const u of started) {
      const key = `${u.behaviour || 'normal'}/${r.groups[u.g].trigger || 'comment'}/${u.status}`;
      if (picked.length < 5 && !seen.has(key)) {
        seen.add(key);
        picked.push(u);
      }
    }
    for (const u of started) if (picked.length < 5 && !picked.includes(u)) picked.push(u);
    const failed = started.filter((u) => u.status === 'failed');
    const each = async (list) => {
      const out = [];
      let last = Date.now();
      for (const u of list) {
        out.push(proofOf(r, u));
        if (Date.now() - last >= 10) {
          await new Promise((res) => setImmediate(res));
          last = Date.now();
        }
      }
      return out;
    };
    return { samples: await each(picked), failed: await each(failed.slice(0, 500)), failedTotal: failed.length, failedCut: failed.length > 500 ? failed.length - 500 : 0 };
  }

  /** Read-only SQL a person can run on magnozy_ti to check magnozy-be's side. */
  function checkSql(r) {
    const ids = (list) => list.slice(0, 2000).map((x) => `'${x}'`).join(',') || "''";
    const sql = {};
    const users = r.users.filter((u) => u.id && /^\d+$/.test(u.id)).map((u) => u.id);
    sql.runs = `SELECT c.instagram_user_id, c.username, r.status, r.waiting_for FROM app.automation_runs r JOIN app.contacts c ON c.id = r.contact_id WHERE c.instagram_user_id IN (${ids(users)}) ORDER BY 1;`;
    if (r.spam) sql.spamFlood = `SELECT contact_instagram_user_id, count(*) AS events, count(*) FILTER (WHERE skip_reason = 'flood') AS flood FROM app.instagram_webhook_events WHERE contact_instagram_user_id IN (${ids(r.spam.users.map((s) => s.id))}) GROUP BY 1;`;
    return sql;
  }

  function userOut(u, now, full) {
    const o = { n: u.n, username: u.username || null, id: u.id || null, g: u.g, follows: !!u.follows, status: u.status, ms: u.status === 'waiting' && u.startedAt ? now - u.startedAt : u.ms ?? null };
    if (u.badChecks) o.badChecks = u.badChecks;
    if (u.extraMs) o.extraWaitMs = u.extraMs;
    if (u.followAssumed === true) o.followAssumed = 'her follow check failed twice → magnozy-be counts her as following (instagram-sending.constants.ts:474, §30.9): no follow request, by design'; // TB-43: waited this long past the step limit (magnozy-be still sent her lane)
    if (u.status === 'waiting') {
      o.step = u.watch ? `watching: ${u.watch.why}` : u.comeBack ? 'waiting to come back' : LABEL[nextStep(u)];
      o.stepMs = now - u.stepStart;
    }
    if (u.status === 'failed') o.step = u.failedStep;
    if (u.status === 'failed' || u.status === 'stopped' || u.status === 'not_possible') o.reason = u.reason;
    if (u.exp) {
      o.reached = u.reached;
      o.exp = ORDER.filter((k) => u.exp[k]);
    }
    if (u.behaviour) o.behaviour = u.behaviour;
    if (u.repeat > 1) o.repeat = u.repeat;
    if (u.posts > 1) o.posts = u.posts; // TB-4: commented on this many posts (one flow per post allowed)
    if (u.otherFlowDms) o.otherFlowDms = u.otherFlowDms;
    if (u.replySkipped) o.replySkipped = u.replySkipped; // TB-5, TB-50: magnozy-be skipped the public reply (reason)
    if (u.verdict) o.verdict = u.verdict;
    if (u.dupes && u.dupes.length) o.dupes = u.dupes;
    if (u.retried && u.retried.length) o.retried = u.retried; // F15: [{ type, status, callId, result, attempts }]
    if (full) {
      o.startedAt = u.startedAt || null;
      o.endedAt = u.endedAt || null;
    }
    return o;
  }

  /** TB-43: the report's line on users who waited past the step limit (null when none did and no query ran). */
  function stepExtendOut(r, now) {
    const ex = r.stepExt;
    if (!ex || (!ex.users && !ex.queries)) return null;
    let waitingNow = 0;
    let maxMs = ex.maxExtraMs;
    for (const u of r.waiting) {
      if (!u.ext || !u.ext.extended) continue;
      waitingNow++;
      maxMs = Math.max(maxMs, now - u.ext.limitAt);
    }
    const t = r.settings.timeout;
    const R = STEP_EXTEND;
    return {
      users: ex.users,
      gotStepAfter: ex.gotAfter,
      failedAfter: ex.failedAfter,
      waitingNow,
      maxExtraSec: Math.round(maxMs / 1000),
      avgExtraSec: ex.gotAfter + ex.failedAfter ? Math.round(ex.sumExtraMs / (ex.gotAfter + ex.failedAfter) / 1000) : null,
      queries: ex.queries,
      errors: ex.errors,
      lastError: ex.lastError,
      rule: { ...R },
      ...(ex.pause ? { pause: { users: ex.pauseUsers || 0, until: new Date(ex.pause.until).toISOString(), items: Object.values(ex.pause.items).map(({ kind, lane, text, rule }) => ({ kind, lane, text, rule })), text: pauseText(ex.pause) } } : {}),
      note: `${ex.users} user${ex.users === 1 ? '' : 's'} went past the step time limit (${t} s) and waited longer because magnozy-be still sent the lane they wait for (it sends new comments newest-first, so the first commenters of a burst come last): ${ex.gotAfter} then got their step, ${ex.failedAfter} still failed, ${waitingNow} wait now; longest extra wait ${Math.round(maxMs / 1000)} s. Rule: wait on only while that lane of this account has DMs waiting/sending AND sent one in the last ${R.quietSec} s (read-only magnozy_ti query, every ${R.everyMs / 1000} s), past ${R.capFactor}× the step limit only while this account's backlog (its DMs waiting on that lane + webhooks its intake still holds) keeps shrinking (F28).${ex.pause ? ` ${ex.pauseUsers || 0} of them ${pauseText(ex.pause)}.` : ''}${ex.errors ? ` ${ex.errors} queue reads failed (last: ${ex.lastError}).` : ''}`,
    };
  }

  /** opts: { full } for the report, or { filter, q, limit, offset } for one page of users. */
  function publicRun(r, opts = {}) {
    const now = r.endedAt || Date.now();
    const elapsed = Math.max(1, (now - r.startedAt) / 1000);
    const sec = Math.floor((now - r.startedAt) / 1000);
    const pad0 = Array.from({ length: Math.max(0, sec + 1 - r.samples.length) }, () => ({ started: 0, done: 0, failed: 0 }));
    const samples = r.samples.concat(pad0);
    const sumLast = (k, n) => samples.slice(-n).reduce((a, s) => a + s[k], 0);
    // At most 300 points for the chart: each point is `sampleSec` seconds.
    const sampleSec = Math.max(1, Math.ceil(samples.length / 300));
    const chart = [];
    for (let i = 0; i < samples.length; i += sampleSec) {
      const b = { started: 0, done: 0, failed: 0 };
      for (const s of samples.slice(i, i + sampleSec)) {
        b.started += s.started;
        b.done += s.done;
        b.failed += s.failed;
      }
      chart.push(b);
    }
    const out = {
      id: r.id,
      state: r.state,
      account: r.account,
      accountUserId: r.accountUserId,
      settings: r.settings,
      estimate: r.estimate,
      startedAt: r.startedAt,
      endedAt: r.endedAt || null,
      now,
      counts: { total: r.users.length, started: r.started, ...r.counts },
      speed: {
        startPerSecond: r.state !== 'running' ? 0 : Math.round((sumLast('started', 5) / Math.min(5, elapsed)) * 10) / 10,
        startLastMinute: sumLast('started', 60),
        doneLastMinute: sumLast('done', 60),
        doneLastHour: sumLast('done', 3600),
        avgPerSecond: Math.round((r.started / elapsed) * 100) / 100,
      },
      steps: STEPS.map(([key, label]) => {
        const st = r.stepStats[key];
        return { key, label, reached: st.reached, of: st.of, avgMs: st.reached ? Math.round(st.sum / st.reached) : null };
      }),
      groups: r.groups.map((g) => {
        const o = { code: g.code, label: g.label, cfg: g.cfg, postId: g.postId, automationId: g.automationId, automationName: g.automationName, counts: { ...g.counts }, calls: g.calls };
        if (r.settings.more && g.trigger) Object.assign(o, { trigger: g.trigger, keyword: g.keyword || null, storyId: g.storyId || null, blocked: g.blocked || null });
        if (g.rl) o.replyLikePerson = true;
        return o;
      }),
      calls: r.calls,
      samples: chart,
      sampleSec,
      summary: r.summary || summarize(r),
      magnozy: r.magnozy || null,
      reportFile: r.reportFile || null,
      reportError: r.reportError || null,
    };
    const se = stepExtendOut(r, now);
    if (se) out.stepExtend = se;
    // F15: how many user actions needed Meta's retry (magnozy-be answered 5xx / nothing first), and how they ended.
    if (r.metaRetry) out.metaRetry = { ...r.metaRetry, waiting: Math.max(0, r.metaRetry.actions - r.metaRetry.delivered - r.metaRetry.gaveUp - r.metaRetry.dropped - r.metaRetry.cancelled) };
    // F6: event-loop lag of the fake during the run (a stall ≥ 1 s is listed with its time).
    const lag = r.loopLag || loopLagBetween(r.startedAt, now);
    if (lag) out.loopLag = lag;
    // More options: only when the run used them (an old-style run has the same fields as before).
    if (r.settings.more) {
      out.options = r.settings.more;
      out.totals = totals(r);
      out.health = opts.full ? r.health : r.health.slice(-300);
    } else if (r.health.length) out.health = opts.full ? r.health : r.health.slice(-300);
    if (opts.full && r.settings.more) {
      out.proof = opts.proof || proof(r);
      out.checkSql = checkSql(r);
      if (r.spam) out.spamUsers = r.spam.users.map(({ inFlight, ...s }) => s);
    }
    if (opts.full) {
      // A long run can have more users than a report should hold: keep the failed and the first 20,000.
      const list = r.users.length > MAX_USERS ? r.users.filter((u, i) => i < MAX_USERS || u.status === 'failed') : r.users;
      if (list.length < r.users.length) out.usersCut = r.users.length - list.length;
      out.users = list.map((u) => userOut(u, now, true));
    } else {
      const f = opts.filter || 'all';
      const term = String(opts.q || '').trim().toLowerCase().replace(/^@/, '');
      const list = r.users.filter((u) => {
        if (f === 'done' && u.status !== 'done') return false;
        if (f === 'waiting' && u.status !== 'waiting') return false;
        if (f === 'failed' && u.status !== 'failed' && u.status !== 'stopped' && u.status !== 'not_possible') return false;
        if (term && !((u.username || '').toLowerCase().includes(term) || (u.id || '').includes(term) || String(u.n) === term || (u.behaviour || '').includes(term))) return false;
        return true;
      });
      const limit = Math.max(0, Math.min(1000, Number(opts.limit ?? 400)));
      const offset = Math.max(0, Number(opts.offset || 0));
      out.usersTotal = list.length;
      out.users = list.slice(offset, offset + limit).map((u) => userOut(u, now, false));
    }
    return out;
  }

  /** The users list, each with its group, behaviour, repeat count and side events planned. */
  function planUsers(settings, groups) {
    const more = settings.more || {};
    const base = groups.map((g, i) => (!g.trigger || g.base ? i : -1)).filter((i) => i >= 0);
    const byTrigger = {};
    groups.forEach((g, i) => {
      if (g.trigger && !g.base) byTrigger[g.trigger] = i;
    });
    const total = more.long && more.long.durationHours ? more.long.plannedUsers : settings.users;
    const pickTrigger = more.triggers ? spreadPicker(more.triggers) : () => 'comment';
    const pickMix = more.mix ? spreadPicker(Object.fromEntries([...BEHAVIOURS, 'normal'].map((k) => [k, more.mix[k]]))) : () => 'normal';
    const pickBehaviour = () => {
      const b = pickMix();
      return b === 'normal' ? null : b;
    };
    const noise = more.noise || {};
    const files = more.files;
    const users = [];
    let nBase = 0;
    let nFile = 0;
    for (let i = 0; i < total; i++) {
      const trig = pickTrigger();
      const g = trig !== 'comment' && byTrigger[trig] != null ? byTrigger[trig] : base[nBase++ % base.length];
      const u = { n: i + 1, status: null, reached: {}, g };
      const grp = groups[g];
      const b = pickBehaviour();
      if (b) fitBehaviour(u, b, grp);
      if (more.reuse && hit(i, more.reuse.percent)) u.repeat = more.reuse.timesMin + Math.floor(Math.random() * (more.reuse.timesMax - more.reuse.timesMin + 1));
      const plan = {};
      if (hit(i, noise.reads)) plan.read = true;
      if (hit(i, noise.reactions)) plan.react = true;
      if (hit(i, noise.unreacts)) plan.unreact = true;
      if (hit(i, noise.edits)) plan.edit = true;
      if (hit(i, noise.unsends)) plan.unsend = true;
      if (hit(i, noise.plainComments)) plan.plainComment = true;
      if (files && hit(i, files.percent)) plan.file = files.kinds[nFile++ % files.kinds.length];
      if (more.extra) plan.extra = more.extra.filter((e) => hit(i, e.percent)).map((e) => e.type);
      if (Object.keys(plan).length) u.plan = plan;
      users.push(u);
    }
    return users;
  }
  /** A behaviour the group cannot show (no opening button to skip, no question to leave) becomes normal, with a note. */
  function fitBehaviour(u, b, grp) {
    const c = grp.cfg || {};
    if (grp.blocked) return;
    const need = { double_tap: c.opening, never_tap: c.opening, wrong_email: c.email };
    if (need[b] === false) {
      u.behaviourNote = `${b} needs the ${b === 'wrong_email' ? 'email question' : 'opening message'}; this group has none, so the user acts normal`;
      return;
    }
    if (b === 'no_answer') {
      u.stopAt = c.email ? 'email_q' : c.phone ? 'phone_q' : c.opening ? 'first_dm' : null;
      if (!u.stopAt) {
        u.behaviourNote = 'no_answer needs a button or a question; this group has none, so the user acts normal';
        return;
      }
    }
    u.behaviour = b;
  }

  return {
    isRunning: () => !!run && ['running', 'stopping', 'finishing'].includes(run.state),

    /**
     * settings: { users, keyword, perSecond, steps, follows, timeout (null = no time limit), tapDelay ({ min, max } seconds or null),
     *             more (null, or the more options from parseMore) }.
     * groups: from the server, each { code, label, cfg, postId, automationId, automationName, startedBefore }
     *         and, for an extra trigger, { trigger, keyword, storyId, question, ref, liveId, blocked }.
     * onEnd(run): magnozy-be's own counts at the end.
     */
    start(settings, { groups, onEnd } = {}) {
      if (this.isRunning()) throw new Error('A bulk run is already running. Stop it first.');
      if (!groups || !groups.length) throw new Error('No test groups.');
      const more = settings.more || {};
      // TB-5, TB-50 "Reply like a person": its own comment groups (g.rl, made by ensureTriggerGroups) take the
      // place of the normal ones the server made, so the normal automations are never changed.
      const use = groups.some((g) => g.rl) ? groups.filter((g) => g.rl || g.trigger) : groups;
      // The normal start: comment groups, or DM groups when start is "dm" (today's runs).
      const gs = use.map((g) => ({ ...g, trigger: g.trigger || (settings.start === 'dm' ? 'dm' : 'comment'), base: !g.trigger || !!g.rl, counts: { pending: 0, waiting: 0, done: 0, failed: 0, stopped: 0, 'not started': 0 }, calls: emptyCalls() }));
      if (!gs.some((g) => g.base)) throw new Error('No base test groups.');
      run = {
        id: Date.now().toString(36),
        state: 'running',
        account: ctx.acct.username,
        accountUserId: ctx.account().user_id,
        settings,
        more,
        estimate: estimate(settings),
        startedAt: Date.now(),
        started: 0,
        users: [],
        groups: gs,
        counts: { pending: 0, waiting: 0, done: 0, failed: 0, stopped: 0, 'not started': 0 },
        stepStats: Object.fromEntries(ORDER.map((k) => [k, { reached: 0, of: 0, sum: 0 }])),
        calls: emptyCalls(),
        samples: [],
        byId: new Map(),
        byComment: new Map(),
        earlyReplies: new Map(),
        waiting: new Set(),
        msgRid: q.maxMsg(),
        cmtRid: q.maxCmt(),
        onEnd: onEnd || null,
        side: {},
        sideInFlight: 0,
        lastUserAt: 0,
        spam: null,
        spamById: new Map(),
        health: [],
        nextHealth: Date.now(),
        win: { n: 0, ms: 0, max: 0 },
        lagMax: 0,
        lastTick: Date.now(),
        commentPosts: gs.filter((g) => g.base && g.postId).map((g) => g.postId),
        // TB-5, TB-50: users waiting only for a "Reply like a person" public reply, and the replies magnozy-be skipped.
        replyAsk: new Set(),
        replyAskNext: 0,
        replyAskBusy: false,
        replyAskError: null,
        replySkips: {},
        // F15: user actions that waited for Meta's retry (5xx / no answer from magnozy-be, retry on) and how they ended.
        metaRetry: { actions: 0, delivered: 0, gaveUp: 0, dropped: 0, cancelled: 0 },
        // TB-43: users past their step time limit while magnozy-be still sends their lane (STEP_EXTEND).
        stepExt: { users: 0, gotAfter: 0, failedAfter: 0, maxExtraMs: 0, sumExtraMs: 0, queries: 0, errors: 0, lastError: null, snap: null, want: false, busy: false, next: 0 },
      };
      if (settings.more) {
        run.counts.not_possible = 0;
        for (const g of gs) g.counts.not_possible = 0;
      }
      run.users = planUsers(settings, gs);
      for (const u of run.users) setStatus(u, 'pending');
      if (more.spam) startSpam();
      timer = setInterval(tick, 250);
      tick();
      return publicRun(run, { limit: 0 });
    },

    stop() {
      if (!run || (run.state !== 'running' && run.state !== 'stopping')) return run ? publicRun(run, { limit: 0 }) : null;
      run.state = 'stopping';
      if (run.spam) run.spam.over = true;
      for (const u of [...run.waiting]) {
        u.reason = u.watch ? `stopped while watching (${u.watch.why})` : `stopped while waiting for the ${LABEL[nextStep(u)].toLowerCase()}`;
        u.endedAt = Date.now();
        u.ms = u.endedAt - u.startedAt;
        setStatus(u, 'stopped');
      }
      tick();
      return publicRun(run, { limit: 0 });
    },

    status(opts) {
      return run ? publicRun(run, opts) : null;
    },

    listReports() {
      if (!existsSync(REPORTS_DIR)) return [];
      return readdirSync(REPORTS_DIR)
        .filter((f) => /^bulk-.*\.json$/.test(f))
        .sort()
        .reverse()
        .map((file) => {
          const p = join(REPORTS_DIR, file);
          const mtime = statSync(p).mtimeMs;
          const hit = reportCache.get(file);
          if (hit && hit.mtime === mtime) return hit.row;
          let row;
          try {
            const r = JSON.parse(readFileSync(p, 'utf8'));
            const c = r.counts || {};
            row = { file, startedAt: r.startedAt, account: r.account, state: r.state, users: c.total, done: c.done, failed: c.failed, totalMs: r.summary && r.summary.totalMs, keyword: r.settings && r.settings.keyword, groups: (r.groups || []).length || 1 };
            if (r.options && r.options.enabled) row.options = r.options.enabled;
          } catch {
            row = { file, broken: true };
          }
          reportCache.set(file, { mtime, row });
          return row;
        });
    },

    readReport(file) {
      if (!/^bulk-[\w-]+\.json$/.test(String(file || ''))) throw new Error('Unknown report.');
      const p = join(REPORTS_DIR, file);
      if (!existsSync(p)) throw new Error('Unknown report.');
      return JSON.parse(readFileSync(p, 'utf8'));
    },
  };
}

/* ==================================================================================
 * TB-21: the extra trigger groups (made by the server's startBulk, through magnozy-be's normal routes)
 * ================================================================================== */

/** The steps of a trigger group: every step that is on or half in the run's settings, no public reply. */
function triggerCfg(steps) {
  const cfg = {};
  for (const k of STEP_KEYS) cfg[k] = steps[k] === 'on' || steps[k] === 'half';
  cfg.reply = false;
  return cfg;
}

/** The fake's side of one trigger: the story, post or Live it needs, and the automation body. */
function triggerSetup(ctx, trig, kw, row) {
  const keepStory = () => {
    const old = row && row.post_id ? ctx.story(row.post_id) : null;
    // magnozy-be treats a story as live for 24 h after its time: make a new one after 23 h.
    if (old && Date.now() - old.created_at < 23 * 3600_000) return old;
    return A.createStory(ctx, { keyword: TRIGGER_WORDS.story_reply, name: 'Bulk test story' });
  };
  switch (trig) {
    case 'dm':
      return { group: { keyword: TRIGGER_WORDS.dm }, body: { target_scope: 'any', keywords: [TRIGGER_WORDS.dm] } };
    case 'story_reply': {
      const story = keepStory();
      return { ref: story.id, group: { keyword: TRIGGER_WORDS.story_reply, storyId: story.id }, body: { target_scope: 'specific', target_instagram_story_id: story.id, keywords: [TRIGGER_WORDS.story_reply] } };
    }
    case 'story_mention':
      return { group: {}, body: { target_scope: 'any' } };
    case 'share_post': {
      const post = (row && row.post_id && ctx.post(row.post_id)) || A.createBulkPost(ctx, { keyword: kw, label: 'shared in a DM' });
      return { ref: post.id, group: { postId: post.id }, body: { target_scope: 'specific', target_instagram_media_id: post.id } };
    }
    case 'starter_tap':
      return { group: { question: TRIGGER_WORDS.starter_tap }, body: { target_scope: 'any', starter_questions: [TRIGGER_WORDS.starter_tap] } };
    case 'ref_open':
      return { group: { ref: TRIGGER_WORDS.ref_open }, body: { target_scope: 'any', ref_code: TRIGGER_WORDS.ref_open } };
    case 'live_comment': {
      // A Live must be on air in the fake (EVENTS' setLive). Without it the users get "fake feature missing".
      const live = typeof A.setLive === 'function' ? A.setLive(ctx, { on: true, title: 'Bulk test Live' }).live : null;
      return { group: { keyword: TRIGGER_WORDS.live_comment, liveId: live ? live.id : null }, body: { target_scope: 'any', keywords: [TRIGGER_WORDS.live_comment] } };
    }
    default:
      return null;
  }
}

/** Does magnozy-be's automation already match what this trigger group wants? */
function triggerMatches(auto, want) {
  const st = auto.steps || {};
  const same = (a, b) => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);
  for (const k of ['target_scope', 'target_instagram_media_id', 'target_instagram_story_id', 'ref_code']) if (want[k] !== undefined && !same(auto[k], want[k])) return false;
  for (const k of ['keywords', 'starter_questions']) if (want[k] && !same(auto[k], want[k])) return false;
  const ws = want.steps;
  return !!st.hello?.on === ws.hello.on && !!st.follow?.on === ws.follow.on && !!st.email?.on === ws.email.on && !!st.phone?.on === ws.phone.on;
}

/**
 * F31: could magnozy-be start `other` for an event meant for `want`? Same trigger type, and nothing that tells
 * them apart: different keywords, ref codes, starter questions or two different specific targets. magnozy-be
 * starts only the OLDEST live match (automation-run-matching.util.ts:143, 210, 384), so a live rival made
 * earlier takes every bulk user (TB-13: "TI SF SM", a single-test story_mention automation on the same account).
 */
function rivalOf(other, want) {
  if (other.trigger_type !== want.trigger_type) return false;
  const low = (xs) => (Array.isArray(xs) ? xs.map((x) => String(x).toLowerCase()) : []);
  const apart = (a, b) => a.length > 0 && b.length > 0 && !a.some((x) => b.includes(x));
  if (apart(low(other.keywords), low(want.keywords))) return false;
  if (apart(low(other.starter_questions), low(want.starter_questions))) return false;
  if (other.ref_code && want.ref_code && other.ref_code !== want.ref_code) return false;
  if (other.target_scope === 'specific' && want.target_scope === 'specific') {
    for (const k of ['target_instagram_media_id', 'target_instagram_story_id']) if (other[k] && want[k] && other[k] !== want[k]) return false;
  }
  return true;
}

/**
 * F31: pauses (magnozy-be's normal pause route, mode keep) every other live TEST automation ("TI …") of this
 * account that rivals the bulk group, so the bulk group gets its own users. A rival that is not a test
 * automation is left alone and named: the strict opening-DM check then fails its users (never hidden).
 */
async function pauseRivals(env, token, channelAccountId, auto, want, all) {
  const paused = [];
  const left = [];
  for (const item of all) {
    if (item.id === auto.id || item.status !== 'live' || item.trigger_type !== want.trigger_type) continue;
    // The list has no keywords / ref code / targets: read the automation itself (normal GET route).
    const d = await call(env, 'GET', `/api/v1/app/automations/${item.id}`, { token });
    if (d.status !== 200) throw new Error(`could not read the automation "${item.name}": ${brief(d)}`);
    const o = { ...item, ...(dataOf(d) || {}) };
    if (!rivalOf(o, want)) continue;
    if (!/^TI /.test(o.name || '')) {
      left.push(o.name || o.id);
      continue;
    }
    const r = await pauseAutomation(env, token, o.id, { mode: 'keep' });
    if (r.status !== 200) throw new Error(`could not pause the rival automation "${o.name}": ${brief(r)}`);
    paused.push(o.name);
  }
  return { paused, left };
}

/**
 * Makes (once) and puts live one magnozy-be automation per extra trigger, through magnozy-be's NORMAL
 * automation routes (create → patch → go live), never SQL. A trigger magnozy-be will not put live
 * (untested Meta feature, plan, …) comes back with `blocked` = the reason; its users still send the event.
 * Returns groups for the engine: { code, label, cfg, trigger, keyword, storyId, postId, question, ref, liveId, automationId, automationName, startedBefore, made, blocked }.
 */
export async function ensureTriggerGroups({ env, ctx, token, channelAccountId, s }) {
  const more = s.more;
  if (!more || (!more.triggers && !more.replyLikePerson)) return [];
  const existing = await listAutomations(env, token, { channelAccountId, q: 'TI bulk' });
  let all = null; // F31: every automation of the account, read once when the first trigger group is ready
  const out = [];
  // TB-5, TB-50: the "Reply like a person" comment groups come first (the engine uses them in place of the normal ones).
  if (more.replyLikePerson && s.start !== 'dm') out.push(...(await ensureReplyLikePersonGroups({ env, ctx, token, channelAccountId, s, existing })));
  if (!more.triggers) return out;
  const cfg = triggerCfg(s.steps);
  const steps = stepsFor({ hello: cfg.opening, follow: cfg.follow, email: cfg.email, phone: cfg.phone });
  for (const trig of TRIGGERS) {
    if (trig === 'comment' || !(more.triggers[trig] > 0)) continue;
    const code = `${TRIGGER_CODE[trig]} ${groupCode(cfg)}`;
    const name = `TI bulk ${trig} · ${groupCode(cfg)}`;
    const key = `trigger:${trig}`;
    const row = ctx.db.prepare('SELECT * FROM bulk_groups WHERE keyword = ? AND code = ?').get(key, code);
    const setup = triggerSetup(ctx, trig, s.keyword, row);
    const g = { code, label: `${trig.replace(/_/g, ' ')}: ${groupLabel(cfg)}`, cfg, trigger: trig, ...setup.group, automationId: null, automationName: name, startedBefore: 0, made: false, blocked: null };
    const want = { name, trigger_type: TRIGGER_TYPES[trig], channel_account_id: channelAccountId, is_reply_like_person_enabled: false, steps, ...setup.body };
    try {
      let auto = existing.find((x) => row && x.id === row.automation_id) || existing.find((x) => x.name === name);
      if (!auto) {
        const r = await call(env, 'POST', '/api/v1/app/automations', { token, body: want, idempotent: true });
        if (r.status !== 200 && r.status !== 201) throw new Error(refusalText('make', name, r));
        auto = dataOf(r);
        g.made = true;
      } else if (!triggerMatches(auto, want)) {
        const { name: _n, trigger_type: _t, channel_account_id: _c, ...patch } = want;
        const r = await call(env, 'PATCH', `/api/v1/app/automations/${auto.id}`, { token, body: patch, idempotent: true });
        if (r.status !== 200) throw new Error(refusalText('update', name, r));
        auto = dataOf(r) || auto;
      }
      g.automationId = auto.id;
      g.automationName = auto.name || name;
      g.startedBefore = runsStartedOf(auto);
      ctx.db
        .prepare('INSERT INTO bulk_groups (keyword, code, post_id, automation_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(keyword, code) DO UPDATE SET post_id = excluded.post_id, automation_id = excluded.automation_id')
        .run(key, code, setup.ref || null, auto.id, Date.now());
      if (auto.status !== 'live') {
        const r = await goLive(env, token, auto.id);
        if (r.status !== 200) throw new Error(refusalText('put live', name, r, TRIGGER_TYPES[trig]));
      }
      if (!all) all = await listAutomations(env, token, { channelAccountId });
      const rv = await pauseRivals(env, token, channelAccountId, auto, want, all);
      g.rivalsPaused = rv.paused;
      g.rivalsLeft = rv.left;
    } catch (e) {
      g.blocked = `not possible: ${e.message}`;
    }
    out.push(g);
  }
  return out;
}

/* ==================================================================================
 * TB-5, TB-50: "Reply like a person" comment groups (their own posts and automations)
 * ================================================================================== */

/** Does magnozy-be's automation already match what this "Reply like a person" group wants? */
function rlMatches(auto, want) {
  const st = auto.steps || {};
  const ws = want.steps;
  return (
    auto.target_scope === 'specific' &&
    auto.target_instagram_media_id === want.target_instagram_media_id &&
    (auto.keywords || []).includes(want.keywords[0]) &&
    !!auto.is_public_reply_enabled === want.is_public_reply_enabled &&
    auto.is_reply_like_person_enabled === true &&
    (auto.public_reply_hour_limit ?? RL_HOUR_LIMIT) === RL_HOUR_LIMIT &&
    (!want.is_public_reply_enabled || (auto.public_reply_texts || []).length >= RL_REPLY_TEXTS.length) &&
    !!st.hello?.on === ws.hello.on &&
    !!st.follow?.on === ws.follow.on &&
    !!st.email?.on === ws.email.on &&
    !!st.phone?.on === ws.phone.on
  );
}

/**
 * One fake post and one magnozy-be automation per group, like the server's normal groups, but with
 * "Reply like a person" ON (hour limit 60, 3 reply lines). A SEPARATE automation: the group code gets
 * "RL" ("TI bulk guide · RL R1 O0 F0 E0 P0"), so the normal groups other tests use are never changed.
 * magnozy-be's normal routes only (create → patch → go live). A refusal (plan, …) → `blocked`.
 */
async function ensureReplyLikePersonGroups({ env, ctx, token, channelAccountId, s, existing }) {
  const kw = s.keyword;
  const out = [];
  for (const g of groupsFor(s.steps)) {
    const code = `RL ${g.code}`;
    const name = `TI bulk ${kw.slice(0, 30)} · ${code}`;
    const key = `rl:${kw}`;
    const label = `${g.label} (reply like a person)`;
    const row = ctx.db.prepare('SELECT * FROM bulk_groups WHERE keyword = ? AND code = ?').get(key, code);
    const post = (row && row.post_id && ctx.post(row.post_id)) || A.createBulkPost(ctx, { keyword: kw, label });
    const want = {
      name,
      trigger_type: 'comment',
      channel_account_id: channelAccountId,
      target_scope: 'specific',
      target_instagram_media_id: post.id,
      keywords: [kw],
      is_public_reply_enabled: g.cfg.reply,
      is_reply_like_person_enabled: true,
      public_reply_hour_limit: RL_HOUR_LIMIT,
      public_reply_texts: g.cfg.reply ? RL_REPLY_TEXTS : [],
      steps: stepsFor({ hello: g.cfg.opening, follow: g.cfg.follow, email: g.cfg.email, phone: g.cfg.phone }),
    };
    const grp = { ...g, code, label, trigger: 'comment', rl: true, keyword: kw, postId: post.id, automationId: null, automationName: name, startedBefore: 0, made: false, blocked: null };
    try {
      let auto = existing.find((x) => row && x.id === row.automation_id) || existing.find((x) => x.name === name);
      if (!auto) {
        const r = await call(env, 'POST', '/api/v1/app/automations', { token, body: want, idempotent: true });
        if (r.status !== 200 && r.status !== 201) throw new Error(refusalText('make', name, r));
        auto = dataOf(r);
        grp.made = true;
      } else if (!rlMatches(auto, want)) {
        const { name: _n, trigger_type: _t, channel_account_id: _c, ...patch } = want;
        const r = await call(env, 'PATCH', `/api/v1/app/automations/${auto.id}`, { token, body: patch, idempotent: true });
        if (r.status !== 200) throw new Error(refusalText('update', name, r));
        auto = dataOf(r) || auto;
      }
      grp.automationId = auto.id;
      grp.automationName = auto.name || name;
      grp.startedBefore = runsStartedOf(auto);
      ctx.db
        .prepare('INSERT INTO bulk_groups (keyword, code, post_id, automation_id, created_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(keyword, code) DO UPDATE SET post_id = excluded.post_id, automation_id = excluded.automation_id')
        .run(key, code, post.id, auto.id, Date.now());
      if (auto.status !== 'live') {
        const r = await goLive(env, token, auto.id);
        if (r.status !== 200) throw new Error(refusalText('put live', name, r));
      }
    } catch (e) {
      grp.blocked = `not possible: ${e.message}`;
    }
    out.push(grp);
  }
  return out;
}

function refusalText(what, name, r, triggerType) {
  const refused = planRefusal(r);
  if (refused) return `magnozy-be's plan for this team has no ${refused.feature} (“${name}”). Changing the plan is a database change: Needs your yes: database change.`;
  const why = triggerType && UNTESTED_TRIGGERS.includes(triggerType) ? ` magnozy-be refuses go-live for "${triggerType}" (an untested Meta feature, instagram-sending.constants.ts:80).` : '';
  return `magnozy-be did not ${what} “${name}”: ${brief(r)}.${why}`;
}
