// Makes COVERAGE.md: one row per test case (70 bulk + 156 single = 226): the fake feature it uses, that it
// exists now, how to do it by hand (Tests page), the automatic runner file, lane, needs, what blocks it,
// and its latest result. A summary on top lists the cases that need your yes and the ones meepzo-be blocks.
// Run it again any time (it only reads, and writes COVERAGE.md):
//   node mockgram/tools/coverage.mjs
// It reads BULK-TEST-CASES.md, SINGLE-TEST-CASES.md, run-tests.js, lib/cases/*.js and reports/cases/.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ROOT } from '../lib/env.js';
import { readCaseLists, SIGN_TEXT } from '../lib/case-lists.js';
import { allLatest, RUN_TESTS_CASES } from '../lib/case-report.js';
import { loadCases } from '../lib/cases/index.js';

/* What each case needs from the fake, and which helper builds the part that was missing.
   by: DELIVERY (lib/delivery.js), EVENTS (actions/graph), ERRORS (switches, usage, clock), BULK (bulk engine,
   second team, system scripts), REPORT (case engine and reports), CASES (wave 2 case files). */
const F = {
  // ---- single ----
  'TS-1': ['A1 setup check (owner action verify)'], 'TS-2': ['post picker answer B7'], 'TS-3': ['story picker answer B8'],
  'TS-4': ["B3, B6, B13 answers (meepzo-be's timer check)"], 'TS-5': ['Meta login L1 and B1–B6, B13'], 'TS-6': ['one-time login code'],
  'TS-7': ['switch scopes_missing'], 'TS-8': ['B5 webhooks off, connect again'], 'TS-9': ['a second fake account + plan limit'],
  'TS-10': ['second meepzo team login (loginSecondTeam)', 'BULK'],
  'TS-11': ['switch token_expired'], 'TS-12': ['owner action remove (A3)'], 'TS-13': ['owner action delete (A4)'], 'TS-14': ['switch permission_missing'], 'TS-15': ['switch token_dead'],
  'TS-16': ['comment action, B10, B11 private reply'], 'TS-17': ['B12 public reply'], 'TS-18': ['comment action'], 'TS-19': ['comment text variants'],
  'TS-20': ['a second post'], 'TS-21': ['reel and carousel posts'], 'TS-22': ['two automations (meepzo-be routes)'], 'TS-23': ['same user comments twice'],
  'TS-24': ['three posts'], 'TS-25': ['comment_reply action (parent_id)', 'EVENTS'], 'TS-26': ['comment_edit / comment_delete actions', 'EVENTS'],
  'TS-27': ['old comment time (t.age comment, at_ms)', 'ERRORS + EVENTS'],
  'TS-28': ['dm action'], 'TS-29': ['story_reply action'], 'TS-30': ['a second story'], 'TS-31': ['react, read, edit, delete actions'], 'TS-32': ['resend_last action'],
  'TS-33': ['switch wrong_signature'], 'TS-34': ['raw webhook over 5 MB / not JSON'], 'TS-35': ['25 DMs from one user'], 'TS-36': ["a user's 24-hour window moved back"],
  'TS-37': ['two automations for one user'], 'TS-38': ['owner_dm action (echo not sent by meepzo-be)', 'EVENTS'], 'TS-39': ['meepzo-be inbox take-over route (normal API)', 'CASES'],
  'TS-40': ['unreact action', 'EVENTS'], 'TS-41': ['attachment action + /cdn files + redirect.cjs (restart test copy)', 'EVENTS'], 'TS-42': ['quick_reply action', 'EVENTS'],
  'TS-43': ['live_comment action + live_media', 'EVENTS'], 'TS-44': ['mention action + mentioned_media reads', 'EVENTS'], 'TS-45': ['ad_comment / ad_dm actions + ads', 'EVENTS'],
  'TS-46': ['story_insights action', 'EVENTS'], 'TS-47': ['old story (t.age story)', 'ERRORS'], 'TS-48': ['story_repost action', 'EVENTS'],
  'TS-49': ['old webhook time (at_ms)', 'EVENTS + DELIVERY'], 'TS-50': ['resend with a new time', 'DELIVERY'],
  'TS-51': ['switch quick_reply_refused'], 'TS-52': ['switch outside_window'], 'TS-53': ['switch down'], 'TS-54': ['switch too_many'], 'TS-55': ['switch slow'], 'TS-56': ['switch bad_gateway'],
  'TS-57': ['switch no_user'], 'TS-58': ['switch bad_json'], 'TS-59': ['switch too_many, again'], 'TS-60': ['switch down × 3'],
  'TS-61': ['switches rate_4, rate_17, rate_32, rate_613, rate_80002', 'ERRORS'], 'TS-62': ['switches user_blocked_551, user_unavailable_1545041, user_gone_2534014', 'ERRORS'],
  'TS-63': ['switch app_limit on two accounts', 'ERRORS'],
  'TS-152': ['second comment within 24 hours'], 'TS-153': ['61 messages in one hour'], 'TS-154': ['plan refusal (Free)'], 'TS-155': ['private reply once per comment (B11 check)'], 'TS-156': ['PRO plan (email, phone)'],
  // ---- bulk ----
  'TB-1': ['bulk engine'], 'TB-2': ['bulk with steps "half" (many groups)'], 'TB-3': ['normal comments beside a bulk run'], 'TB-4': ['reuse users in bulk', 'BULK'], 'TB-5': ['bulk, public reply on, fast'],
  'TB-6': ['bulk start = dm'], 'TB-7': ['DMs with no keyword (scripted)'], 'TB-8': ['spam users option', 'BULK'], 'TB-9': ['"stop" DMs during bulk'], 'TB-10': ['attachments in bulk', 'BULK + EVENTS'], 'TB-11': ['bulk start = dm, fast'],
  'TB-12': ['story replies (scripted)'], 'TB-13': ['story_mention in bulk', 'BULK + EVENTS'], 'TB-14': ['mention in bulk', 'BULK + EVENTS'], 'TB-15': ['ref_open in bulk', 'BULK + EVENTS'],
  'TB-16': ['live_comment burst', 'BULK + EVENTS'], 'TB-17': ['ad_comment / ad_dm in bulk', 'BULK + EVENTS'], 'TB-18': ["meepzo-be's bulk tag action (normal API)"], 'TB-19': ['share_post in bulk', 'BULK + EVENTS'], 'TB-20': ['starter_tap in bulk', 'BULK + EVENTS'],
  'TB-21': ['comments, DMs and story replies at once'], 'TB-22': ['noise option (react, read, edit, unsend)', 'BULK'], 'TB-23': ['two bulk runs on one account'], 'TB-24': ['broadcast_tap action', 'EVENTS + BULK'],
  'TB-25': ['ramp / burst speed', 'BULK'], 'TB-26': ['long runs (8+ hours)', 'BULK'], 'TB-27': ['slow bulk across midnight'],
  'TB-28': ['many events in one webhook (batch)', 'DELIVERY'], 'TB-29': ['many messaging items in one entry', 'DELIVERY'], 'TB-30': ['one webhook for many accounts', 'DELIVERY'],
  'TB-31': ['wrong order (shuffle, reorder)', 'DELIVERY'], 'TB-32': ['repeat each webhook 2–5 times', 'DELIVERY'], 'TB-33': ['resend after a failed answer, like Meta', 'DELIVERY'],
  'TB-34': ['echo before the send answer', 'DELIVERY'], 'TB-35': ['echo late or missing', 'DELIVERY'], 'TB-36': ['wrong signature flood'],
  'TB-37': ['bulk, all steps'], 'TB-38': ['bulk, users already follow: half'], 'TB-39': ['% of each user behaviour', 'BULK'],
  'TB-40': ['switches during bulk'], 'TB-41': ['usage headers rising with load', 'ERRORS'], 'TB-42': ['percent error switches', 'ERRORS'], 'TB-43': ['account problem during bulk'],
  'TB-44': ['bulk to the Free month limit'], 'TB-45': ['Creator / Studio plan (database change)'], 'TB-46': ['bulk, opening DMs per hour'], 'TB-47': ['bulk, gap between opening DMs'],
  'TB-48': ['bulk, fast lane limits'], 'TB-49': ['bulk, private replies per hour'], 'TB-50': ['500+ public replies waiting'], 'TB-51': ['500+ comments waiting'],
  'TB-52': ['3 connected accounts'], 'TB-53': ['many teams', 'BULK'], 'TB-54': ['disconnect one account mid-run'], 'TB-55': ['reconnect during bulk'],
  'TB-56': ['owner_dm during bulk', 'EVENTS + BULK'], 'TB-57': ['automation edit / pause routes mid-run'], 'TB-58': ['"retry failed messages" route'], 'TB-59': ['delete contacts route'], 'TB-60': ['app pages during bulk'],
  'TB-61': ['Redis stop script (tools/system/)', 'BULK'], 'TB-62': ['worker restart script (tools/system/)', 'BULK'], 'TB-63': ['API restart script + Meta resends', 'BULK + DELIVERY'],
  'TB-64': ['database lock script (tools/system/)', 'BULK'], 'TB-65': ["restart the test copy with meepzo-be's flags on"],
  'TB-66': ['read-only SQL after a bulk run', 'REPORT'], 'TB-67': ['read-only SQL after a bulk run', 'REPORT'], 'TB-68': ['read-only SQL + the fake’s own DM count', 'REPORT'],
  'TB-69': ['read-only SQL + meepzo-be’s API count', 'REPORT'], 'TB-70': ['read-only SQL after a bulk run', 'REPORT'],
};
// Group SF (the grid): by its row code.
const SF = {
  C: ['comment action'], SR: ['story_reply action'], DK: ['dm action'], FM: ['dm action + a "first message" automation'], DR: ['dm action + a "default reply" automation'],
  TA: ['a tag added in meepzo-be (normal API)'], TR: ['a tag removed in meepzo-be (normal API)'], SM: ['story_mention action', 'EVENTS'], SP: ['share_post action', 'EVENTS'],
  SQ: ['starter_tap action + ice breakers', 'EVENTS'], RL: ['ref_open action (ig.me link)', 'EVENTS'],
};
const PATH_NOTE = { '04': ' + waits (old user window: t.age)', '06': ' + waits (old user window: t.age)', '08': ' + same user again' };

const esc = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\n/g, ' ');
// Group K (bulk): TB-61–TB-64 stop or slow part of the test copy (your yes each run); TB-64 also locks a table.
const K_CONFIRM = new Set(['TB-61', 'TB-62', 'TB-63', 'TB-64']);
const K_LOCK = 'TB-64';

function featureOf(c) {
  if (c.group === 'SF') {
    const [need, by] = SF[c.fields.code] || ['?'];
    return [need + (PATH_NOTE[c.fields.path] || ''), by];
  }
  return F[c.id] || [c.fields.how ? c.fields.how.replace(/`/g, '') : '?'];
}

/** "Exists now?": every part the cases use is in the fake now. For a part that is new, who built it. */
function existsNow(c, by, d) {
  if (!d && !['rt', 'done'].includes(c.sign)) return 'no case file yet';
  if (c.group === 'L') return 'yes (new: REPORT)';
  if (by) return `yes (new: ${by})`;
  return 'yes';
}

/** The needs of a case in plain words (the Tests page asks first, or the result says "Needs your yes"). */
const NEED_TEXT = {
  pro_plan: 'PRO plan (your yes: database change)',
  creator_plan: 'Creator plan (your yes: database change)',
  studio_plan: 'Studio plan (your yes: database change)',
  restart_test_copy: 'restart the test copy (your yes)',
  meepzo_flags: "meepzo-be's test flags on (your yes: settings)",
  system_confirm: 'your yes for each run',
  manual: 'by hand only',
};
function needsOf(c, d) {
  const out = [];
  for (const n of d?.needs || []) {
    const [k, v] = n.split(':');
    if (k === 'more_accounts') out.push(`${v || 2} connected accounts (your yes: database change)`);
    else out.push(NEED_TEXT[k] || n);
  }
  if (K_CONFIRM.has(c.id) && !(d?.needs || []).includes('system_confirm')) out.push(NEED_TEXT.system_confirm);
  if (c.id === K_LOCK) out.push('a table lock (your yes: database change)');
  if (c.group === 'SF' && ['05', '06'].includes(c.fields.path) && !out.some((x) => /PRO/.test(x))) out.push(NEED_TEXT.pro_plan);
  return out;
}

/** A Note line of the .md, split into sentences (bold marks taken out). */
const sentences = (s) => String(s || '').replace(/\*\*/g, '').split(/(?<=\.)\s+/).filter(Boolean);

/** Why a case may end not_possible: the definition's "blocked", a meepzo-be blocker from the .md Note, or a yes it needs. */
function blockOf(c, d, needs) {
  const note = c.group === 'SF' ? '' : c.fields.note || '';
  const all = sentences(note);
  const meepzo = all.filter((x) => /meepzo-be blocks|no classifier path/.test(x)).join(' ');
  const yes = all.filter((x) => /Needs your yes/.test(x) && !/meepzo-be blocks/.test(x));
  const info = all.filter((x) => /not_possible|meepzo-be has no|meepzo-be answers 503/.test(x) && !/meepzo-be blocks|no classifier path/.test(x) && !yes.includes(x)).join(' ');
  const parts = [];
  if (d?.blocked) parts.push(`blocked: ${d.blocked}`);
  if (meepzo) parts.push(meepzo);
  for (const y of yes) if (!parts.some((p) => p.includes(y))) parts.push(y);
  if (info && !parts.some((p) => p.includes(info))) parts.push(info);
  if (!parts.length && needs.some((n) => /your yes/.test(n))) parts.push(`not_possible until: ${needs.filter((n) => /your yes/.test(n)).join(', ')}`);
  return { text: parts.join(' '), meepzo: !!meepzo, yesNotes: yes };
}

/** One short heading for a "your yes" reason, so the summary groups them. */
function yesKind(text) {
  const t = String(text);
  if (/each run/.test(t)) return 'Your yes for each run (the Tests page asks every time)';
  if (/flags|settings/.test(t)) return "meepzo-be settings: restart the test copy with its 4 test flags on";
  if (/restart the test copy/.test(t)) return 'Restart the test copy once (new redirect.cjs file hosts for file downloads; TB-61: through the Redis relay)';
  if (/lock/.test(t)) return `Database change: a short table lock in magnozy_ti (${K_LOCK})`;
  if (/PRO/.test(t)) return 'Database change: a PRO plan (email and phone steps, broadcasts)';
  if (/accounts/.test(t)) return 'Database change: a plan with more connected accounts';
  if (/Creator|Studio/.test(t)) return 'Database change: the Creator or Studio plan';
  return 'Database change: a plan or team change (only if meepzo-be refuses)';
}

const when = (ms) => (ms ? new Date(ms).toISOString().slice(0, 16).replace('T', ' ') : '');

async function main() {
  const lists = readCaseLists();
  const { cases, errors } = await loadCases();
  const defs = new Map(cases.map((d) => [d.id, d]));
  const latest = allLatest();
  // run-tests.js groups by test name.
  const src = readFileSync(join(ROOT, 'run-tests.js'), 'utf8');
  const groupOf = new Map([...src.matchAll(/^T\('(\w+)', '((?:[^'\\]|\\.)*)'/gm)].map((m) => [m[2].replace(/\\'/g, "'"), m[1]]));
  const rtOf = new Map();
  for (const [name, ids] of Object.entries(RUN_TESTS_CASES)) for (const id of ids) rtOf.set(id, [...new Set([...(rtOf.get(id) || []), groupOf.get(name)])]);

  const rows = [];
  const tally = { auto: 0, manual: 0, rt: 0, none: 0, results: {} };
  const yesList = new Map(); // reason → case ids
  const meepzoList = [];
  const addYes = (why, id) => yesList.set(why, [...new Set([...(yesList.get(why) || []), id])]);
  for (const c of lists) {
    const [need, by] = featureOf(c);
    const d = defs.get(c.id);
    const auto = !!d && typeof d.run === 'function' && !d.blocked && !(d.needs || []).includes('manual');
    if (auto) tally.auto++;
    if (d?.manual?.steps?.length) tally.manual++;
    if (rtOf.has(c.id)) tally.rt++;
    if (!d && !rtOf.has(c.id)) tally.none++;
    const runners = [];
    if (d) runners.push(auto ? `lib/cases/${d.file} (Tests page → Run)` : `lib/cases/${d.file} (by hand only)`);
    if (rtOf.has(c.id)) runners.push(`run-tests.js (group ${rtOf.get(c.id).join(', ')})`);
    if (!runners.length) runners.push('—');
    const manual = `Tests page → ${c.id} → Do it by hand (${d?.manual ? `${d.manual.steps.length} steps` : 'steps from the .md'})`;
    const needs = needsOf(c, d);
    const block = blockOf(c, d, needs);
    if (block.meepzo) meepzoList.push(c.id);
    for (const n of needs) if (/your yes/.test(n)) addYes(yesKind(n), c.id);
    if (d?.blocked && /Needs your yes/.test(d.blocked)) addYes(yesKind(d.blocked), c.id);
    for (const y of block.yesNotes) addYes(yesKind(y), c.id);
    const l = latest[c.id];
    const status = l ? `${l.result} (${[l.mode, when(l.startedAt)].filter(Boolean).join(', ')})` : 'never run';
    tally.results[l ? l.result : 'never run'] = (tally.results[l ? l.result : 'never run'] || 0) + 1;
    rows.push(`| ${c.id} | ${esc(c.title)} | ${esc(need)} | ${esc(existsNow(c, by, d))} ${SIGN_TEXT[c.sign]} | ${esc(manual)} | ${esc(runners.join(' · '))} | ${esc(d?.lane || 'any')} | ${esc(needs.join(', ') || '—')} | ${esc(block.text || '—')} | ${esc(status)} |`);
  }
  const bulk = lists.filter((c) => c.list === 'bulk').length;
  const single = lists.length - bulk;
  const signs = {};
  for (const c of lists) signs[c.sign] = (signs[c.sign] || 0) + 1;
  const out = [
    '# Test case coverage',
    '',
    `**Made by:** \`node mockgram/tools/coverage.mjs\` (run it again after changes). **Cases:** ${lists.length} (${bulk} bulk + ${single} single, SF = 88 grid cells).`,
    '',
    '## Summary',
    '',
    `- **Automatic runners:** ${tally.auto} of ${lists.length} cases run with **Run** on the Tests page (\`POST /test/cases/run\`). ${tally.rt} of them are also in \`run-tests.js\`.${tally.none ? ` ${tally.none} have no runner yet.` : ''}`,
    `- **By hand:** ${tally.manual} cases have steps for **Do it by hand** on the Tests page (\`/tests\`).`,
    `- **Status in the .md lists:** ${Object.entries(signs).map(([k, v]) => `${SIGN_TEXT[k]} ${v}`).join(' · ')}.`,
    `- **Latest results:** ${Object.entries(tally.results).map(([k, v]) => `${k} ${v}`).join(', ')}. Reports: \`reports/cases/<ID>/latest.json\`.`,
    `- **meepzo-be blocks** (result not_possible; the event is still sent and its storage proved): ${meepzoList.join(', ') || 'none'}.`,
    '- **Needs your yes** (the case does nothing until then, and says "Needs your yes"):',
    ...[...yesList.entries()].map(([why, ids]) => `  - ${why}: ${ids.join(', ')}`),
    errors.length ? `\n**Case files with problems:** ${errors.map((e) => `${e.file}${e.id ? ` ${e.id}` : ''}: ${e.error}`).join('; ')}\n` : '',
    '## Columns',
    '',
    '- **Fake feature it needs**: the part of the fake the case uses.',
    '- **Exists now?**: every part is in the fake now. "new: X" = the helper who built it: DELIVERY (act like Meta), EVENTS (new events), ERRORS (errors, limits, clock), BULK (bulk options, second team, system scripts), REPORT (case engine). After it: the status sign in the .md list.',
    '- **Manual UI way**: on the Tests page (`/tests`), open the case → **Do it by hand**, follow the steps, then save the result.',
    '- **Automatic runner**: the case file that **Run** uses (`POST /test/cases/run`, see CASE-API.md), and the run-tests.js group if any.',
    '- **Lane**: `any` (next free account), `own-account` (changes the account itself), `alone` (at the end, nothing else runs).',
    '- **Needs**: what must be true first. "your yes" = ask the user first.',
    '- **Blocked / not possible reason**: why the result may be not_possible.',
    '- **Latest result**: the newest report in `reports/cases/<ID>/latest.json`.',
    '',
    '## All cases',
    '',
    '| Case ID | Title | Fake feature it needs | Exists now? | Manual UI way | Automatic runner | Lane | Needs | Blocked / not possible reason | Latest result |',
    '|---|---|---|---|---|---|---|---|---|---|',
    ...rows,
    '',
  ];
  writeFileSync(join(ROOT, 'COVERAGE.md'), out.join('\n'));
  console.log(`COVERAGE.md: ${rows.length} rows (${bulk} bulk + ${single} single). Automatic: ${tally.auto}. By hand: ${tally.manual}. meepzo-be blocks: ${meepzoList.length}. Problems: ${errors.length}.`);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
