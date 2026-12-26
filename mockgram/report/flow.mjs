// Mockgram's call log → the two-lane flow of the report (left: User · Instagram, right: Magnozy app).
// - trimCall(): what the recorder keeps of one call (no full request or answer bodies).
// - flowOf():   calls (+ test steps) → rows a person can read, plain words for every code.
// - shortFlow(): a very long flow keeps its start and end; one row counts everything in between.
// Every row stands for real calls of the log. Nothing is written by hand.

/* ---------------------------------------------------------------- */
/* Plain words for the codes of Mockgram's call log                  */
/* ---------------------------------------------------------------- */

// from_app: Magnozy calls Instagram (Graph API). The pill on the arrow is Instagram's answer.
export const CALL = {
  B1: 'Swaps the login code for a token', B2: 'Reads the business (/me)', B3: 'Lists the Instagram accounts',
  B4: 'Turns webhooks on', B5: 'Turns webhooks off', B6: 'Reads the permissions', B7: 'Lists the posts',
  B8: 'Lists the stories', B9: 'Reads one post', B10: 'Reads the person’s profile (follow check)',
  B11: 'Sends a DM', B12: 'Posts a public reply', B13: 'Reads the account profile', B14: 'Reads the webhook settings',
  B15: 'Sets the starter questions', B16: 'Reads the conversations', B17: 'Lists the Live videos', B18: 'Lists the comments',
  B19: 'Reads one comment', B20: 'Hides or shows a comment', B21: 'Uploads a file for a DM', B22: 'Lists the ad accounts',
  B23: 'Lists the ads', B24: 'Reads one ad', B25: 'Reads a mention', B26: 'Lists the replies of a comment',
  B27: 'Reads the business name', L1: 'Opens Meta’s login page', CDN: 'Downloads a file from Instagram',
};
// to_app: Instagram calls Magnozy (webhooks and Meta's callbacks). The pill is Magnozy's answer.
export const HOOK = {
  A1: 'Instagram checks the webhook address (setup check)',
  A3: 'Owner removes the app (Instagram tells Magnozy)',
  A4: 'Owner asks to delete their data (Instagram tells Magnozy)',
};

const MSG_MAX = 400;
const clip = (s, max = MSG_MAX) => { const t = String(s ?? ''); return t.length > max ? `${t.slice(0, max - 1)}…` : t; };
const cap = (s) => String(s).charAt(0).toUpperCase() + String(s).slice(1);

/* ---------------------------------------------------------------- */
/* What the recorder keeps of one call                               */
/* ---------------------------------------------------------------- */

/** The body of a logged request ("POST url\nheaders\n\nbody") as JSON or form fields; null when neither. */
function bodyOf(request) {
  const s = String(request || '');
  const i = s.indexOf('\n\n');
  if (i < 0) return null;
  const raw = s.slice(i + 2).trim();
  try { return JSON.parse(raw); } catch { /* not JSON */ }
  try { return Object.fromEntries(new URLSearchParams(raw)); } catch { return null; }
}

/** The DM or reply text and button titles our app sent (B11, B12), so the flow can show the full message. */
function sentMessage(code, request) {
  const b = bodyOf(request);
  if (!b || typeof b !== 'object') return {};
  if (code === 'B12') return typeof b.message === 'string' ? { text: clip(b.message) } : {};
  let m = b.message;
  if (typeof m === 'string') { try { m = JSON.parse(m); } catch { return { text: clip(m) }; } }
  if (!m || typeof m !== 'object') return {};
  const p = m.attachment?.payload || {};
  const buttons = [
    ...(m.quick_replies || []).map((q) => q.title),
    ...(p.buttons || []).map((x) => x.title),
    ...(p.elements || []).flatMap((e) => (e.buttons || []).map((x) => x.title)),
  ].filter(Boolean).slice(0, 12).map((t) => clip(t, 60));
  const text = m.text ?? p.text ?? (p.elements || []).map((e) => e.title).filter(Boolean).join(' · ');
  const out = {};
  if (text) out.text = clip(text);
  else if (m.attachment?.type) out.text = `(${m.attachment.type})`;
  if (buttons.length) out.buttons = buttons;
  return out;
}

/** One call of GET /test/calls, trimmed: no full request or answer, the checks kept. */
export function trimCall(c) {
  const out = {
    id: c.id,
    trip: c.trip_id ?? null,
    dir: c.direction,
    code: c.code,
    method: c.method,
    path: c.path,
    summary: c.summary ?? '',
    status: c.status ?? null,
    at: c.created_at,
    ms: c.ms ?? null,
    user: c.user_id ?? null,
    checks: (Array.isArray(c.checks) ? c.checks : []).map((k) => ({ ok: !!k.ok, text: String(k.text ?? '') })),
  };
  if (c.code === 'B11' || c.code === 'B12') Object.assign(out, sentMessage(c.code, c.request));
  return out;
}

/* ---------------------------------------------------------------- */
/* People: each fake user of a test becomes "User A", "User B", …    */
/* ---------------------------------------------------------------- */

function peopleOf(calls) {
  const ids = [];
  const handles = {};
  for (const c of calls) {
    if (c.user && !ids.includes(String(c.user))) ids.push(String(c.user));
    const h = (String(c.summary).match(/@([\w.]+)/) || [])[1];
    if (h && c.user && !handles[h]) handles[h] = String(c.user);
  }
  const name = (i) => (i < 26 ? String.fromCharCode(65 + i) : String(i + 1));
  const many = ids.length > 1;
  const who = (id) => (!id ? 'Someone' : many ? `User ${name(ids.indexOf(String(id)))}` : 'The user');
  const swap = (text) => String(text).replace(/@([\w.]+)/g, (all, h) => (handles[h] ? (many ? who(handles[h]) : 'the user') : all));
  return { who, swap, many };
}

/* ---------------------------------------------------------------- */
/* One row per call                                                  */
/* ---------------------------------------------------------------- */

// Extra words Mockgram adds to a summary (repeats, retries, not sent): shown small under the card.
const EXTRA = /\s*\(((?:not sent|copy \d+ of \d+|held back|bad time|echo dropped|no answer)[^()]*(?:\([^()]*\)[^()]*)*)\)\s*$/;

function splitExtra(summary) {
  let s = String(summary || '').trim();
  const extra = [];
  const retry = s.match(/^Meta retry #(\d+):\s*/);
  if (retry) s = s.slice(retry[0].length);
  let m;
  while ((m = s.match(EXTRA))) { extra.unshift(cap(m[1])); s = s.slice(0, m.index); }
  if (retry) extra.unshift(`Instagram tries again (#${retry[1]})`);
  return { s, extra };
}

function userRow(c, people) {
  const { s, extra } = splitExtra(c.summary);
  const p = people.who(c.user);
  const by = (verb) => `${p} ${verb}`;
  const q = (s.match(/“([^”]*)”/) || [])[1];
  let what;
  let msg = null;
  let m;
  if (HOOK[c.code]) what = HOOK[c.code];
  else if (/^webhook setup check/.test(s)) what = HOOK.A1;
  else if (/^comment “/.test(s)) { what = by('comments on a post'); msg = { tag: 'Comment', text: q }; }
  else if (/^DM “/.test(s)) { what = by('sends a DM'); msg = { tag: 'DM', text: q }; }
  else if (/^story reply “/.test(s)) { what = by('replies to the story'); msg = { tag: 'Story reply', text: q }; }
  else if (/^tap “/.test(s)) what = by(`taps “${q}”`);
  else if ((m = s.match(/^shares (\w+)/))) what = by(`shares the ${m[1]} (quick reply)`);
  else if (s === 'reaction ❤️') what = by('reacts ❤️');
  else if (s === 'read receipt') what = by('reads the DM');
  else if (s === 'edited DM') what = by('edits the DM');
  else if (s === 'deleted DM') what = by('deletes the DM');
  else if (/^story mention/.test(s)) what = by('mentions the shop in their story');
  else if ((m = s.match(/^shared (\w+)/))) what = by(`shares a ${m[1]} in the DM`);
  else if (/^starter question “/.test(s)) what = by(`taps the starter question “${q}”`);
  else if (/^chat opened from ad/.test(s)) what = by('opens the chat from an ad');
  else if (/^chat opened from link/.test(s)) what = by('opens the chat from an ig.me link');
  else if (/^quick reply “/.test(s)) what = by(`taps the quick reply “${q}”`);
  else if ((m = s.match(/^(image|audio|video|file|sticker|reel|share) in a DM/))) what = by(`sends ${/^[aeiou]/.test(m[1]) ? 'an' : 'a'} ${m[1]} in a DM`);
  else if (/^Live comment “/.test(s)) { what = by('comments on a Live'); msg = { tag: 'Live comment', text: q }; }
  else if ((m = s.match(/^@mention in a (.+)$/))) what = by(`mentions the shop in a ${m[1]}`);
  else if (/^ad comment “/.test(s)) { what = by('comments on an ad'); msg = { tag: 'Comment', text: q }; }
  else if (/^ad DM “/.test(s)) { what = by('sends a DM from an ad'); msg = { tag: 'DM', text: q }; }
  else if (/^reaction taken back/.test(s)) what = by('takes the reaction back');
  else if (/^reply “/.test(s)) { what = by('replies under a comment'); msg = { tag: 'Reply', text: q }; }
  else if (/^edited comment/.test(s)) what = by('edits the comment');
  else if (/^deleted comment/.test(s)) what = by('deletes the comment');
  else if (/^owner's own DM/.test(s)) { what = 'The owner types a DM by hand in Instagram'; msg = { tag: 'Owner DM', text: q }; }
  else if (/^story insights/.test(s)) what = 'Instagram sends story insights';
  else if (/^story repost/.test(s)) what = by('reposts the story');
  else if (/^broadcast button “/.test(s)) what = by(`taps the broadcast button “${q}”`);
  else if (/^echo of our DM/.test(s)) what = `Instagram confirms: DM delivered${people.many ? ` to ${p}` : ''}`;
  else if (/^echo of our public reply/.test(s)) what = 'Instagram confirms: public reply delivered';
  else if (/^the same delivery again/.test(s)) what = 'Instagram sends the same event again (same bytes)';
  else if ((m = s.match(/^(\d+) events (?:for \d+ accounts )?in one POST/))) what = `Instagram sends ${m[1]} events in one delivery`;
  else what = cap(people.swap(s) || `${c.method} ${c.path}`);
  return { what, msg, extra };
}

function appRow(c, people) {
  const { s, extra } = splitExtra(c.summary);
  const to = c.user ? ` to ${people.who(c.user).replace(/^The/, 'the')}` : '';
  const failed = c.status == null || c.status >= 300;
  let what;
  let msg = null;
  let m;
  if (c.code === 'B11') {
    const reply = /\(private reply\)/.test(s);
    const shown = c.text ?? (s.match(/^DM to @\S+(?: \(private reply\))?: ?(.*)$/) || [])[1];
    what = `${failed ? 'Tries to send' : 'Sends'} a DM${to}${reply ? ' (reply to the comment)' : ''}`;
    if (shown || c.buttons) msg = { tag: reply ? 'DM · reply to the comment' : 'DM', text: shown || '', buttons: c.buttons || [] };
  } else if (c.code === 'B12') {
    const shown = c.text ?? (s.match(/^public reply to @\S+: ?(.*)$/) || [])[1];
    what = `${failed ? 'Tries to post' : 'Posts'} a public reply${to}`;
    if (shown) msg = { tag: 'Public reply', text: people.swap(shown) };
  } else if (c.code === 'B10') what = `Reads the profile${to.replace(' to ', ' of ')} (follow check)`;
  else if (c.code === 'B15' && (m = s.match(/^set (\d+) starter question/))) what = `Sets ${m[1]} starter question${m[1] === '1' ? '' : 's'}`;
  else if (c.code === 'B15' && /^remove/.test(s)) what = 'Removes the starter questions';
  else if (c.code === 'B20' && (m = s.match(/^(hide|show) the comment/))) what = `${m[1] === 'hide' ? 'Hides' : 'Shows'} the comment${to.replace(' to ', ' of ')}`;
  else if (c.code === 'B21' && (m = s.match(/^upload an? (\w+)/))) what = `Uploads a ${m[1]} for a DM`;
  else what = CALL[c.code] || cap(people.swap(s) || `${c.method} ${c.path}`);
  return { what, msg, extra };
}

/* ---------------------------------------------------------------- */
/* The flow of one test                                              */
/* ---------------------------------------------------------------- */

export const statusKey = (side, status) => `${side}|${status ?? 'null'}`;

/**
 * calls: trimmed calls (trimCall) in id order. steps: [{ at, text }] test steps the tester wrote down.
 * t0: the test start (ms); times are seconds from it. Returns rows:
 * { side: 'user'|'app'|'step', what, msg, extra, code, status, notSent, bad: [failed Mockgram checks], time, count }
 */
export function flowOf(calls, { t0, steps = [] } = {}) {
  const people = peopleOf(calls);
  const items = [
    ...calls.map((c) => {
      const side = c.dir === 'to_app' ? 'user' : 'app';
      const r = side === 'user' ? userRow(c, people) : appRow(c, people);
      const notSent = side === 'user' && c.status == null && /\(not sent:|echo dropped/.test(c.summary);
      const bad = c.checks.filter((k) => !k.ok).map((k) => clip(people.swap(k.text), 200));
      return { side, ...r, code: c.code, status: c.status, notSent, bad, at: c.at, order: c.id };
    }),
    ...steps.map((s, i) => ({ side: 'step', what: cap(String(s.text)), at: s.at, order: -1e9 + i })),
  ].sort((a, b) => a.at - b.at || a.order - b.order);
  const start = t0 ?? (items.length ? items[0].at : 0);
  // Time from the test start: seconds, then minutes, then hours (long tests stay short on the arrow).
  const sec = (ms) => {
    const s = Math.max(0, (ms - start) / 1000);
    return s < 100 ? `${s.toFixed(1)} s` : s < 3600 ? `${(s / 60).toFixed(1)} min` : `${(s / 3600).toFixed(1)} h`;
  };

  // The same row many times in a row (only numbers differ) → one row "×N".
  const merged = [];
  for (const r of items) {
    const key = r.side === 'step' ? null : [r.side, r.what.replace(/\d+/g, '#'), r.code, r.status, r.notSent, (r.msg?.text || '').replace(/\d+/g, '#'), r.bad.join('|').replace(/\d+/g, '#'), r.extra.join('|').replace(/\d+/g, '#')].join('~');
    const last = merged[merged.length - 1];
    if (key && last && last.key === key) { last.count += 1; last.lastAt = r.at; continue; }
    merged.push({ ...r, key, count: 1, lastAt: r.at });
  }
  return merged.map((r) => ({
    side: r.side,
    what: clip(r.count > 1 ? `${r.what} ×${r.count}` : r.what, 240),
    msg: r.msg || null,
    extra: r.extra || [],
    code: r.code || '',
    status: r.status ?? null,
    notSent: !!r.notSent,
    bad: (r.bad || []).slice(0, 3),
    badMore: Math.max(0, (r.bad || []).length - 3),
    time: r.side !== 'step' && r.count > 1 && sec(r.at) !== sec(r.lastAt) ? `${sec(r.at)}–${sec(r.lastAt)}` : sec(r.at),
    count: r.side === 'step' ? 0 : r.count,
  }));
}

/* ---------------------------------------------------------------- */
/* Very long flows: keep the start and the end                       */
/* ---------------------------------------------------------------- */

// A flow longer than FLOW_MAX rows keeps its first FLOW_HEAD and last FLOW_TAIL rows. The rows in between become
// ONE "gap" row that still counts every call it stands for (count, and statuses { 'user|200': n, 'app|400': n }),
// so verify.mjs can check that every call of the test is on the page.
export const FLOW_MAX = 120;
export const FLOW_HEAD = 80;
export const FLOW_TAIL = 30;
export function shortFlow(flow, { max = FLOW_MAX, head = FLOW_HEAD, tail = FLOW_TAIL } = {}) {
  if (flow.length <= max) return flow;
  const mid = flow.slice(head, flow.length - tail);
  const statuses = {};
  let count = 0;
  let fromUser = 0;
  let fromApp = 0;
  let steps = 0;
  let refused = 0;
  for (const r of mid) {
    if (r.side === 'step') { steps += 1; continue; }
    count += r.count;
    if (r.side === 'user') fromUser += r.count; else fromApp += r.count;
    statuses[statusKey(r.side, r.status)] = (statuses[statusKey(r.side, r.status)] || 0) + r.count;
    if (r.status == null || r.status >= 400) refused += r.count;
  }
  const t1 = String(mid[0].time).split('–')[0];
  const t2 = String(mid[mid.length - 1].time).split('–').pop();
  const parts = [`${fromUser} from Instagram`, `${fromApp} from Magnozy`];
  if (steps) parts.push(`${steps} test step${steps > 1 ? 's' : ''}`);
  const what = `${mid.length} rows in the middle are not shown (to keep the page small): ${parts.join(', ')} · ${refused ? `${refused} refused or no answer` : 'all answered OK'}`;
  return [...flow.slice(0, head), { side: 'gap', what, msg: null, extra: [], code: '', status: null, notSent: false, bad: [], badMore: 0, time: `${t1}–${t2}`, count, statuses }, ...flow.slice(flow.length - tail)];
}
