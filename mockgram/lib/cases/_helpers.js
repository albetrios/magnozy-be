// Shared steps for case definitions (lib/cases/*.js). Not a case file (it starts with "_").
// Every helper takes the test helper t (see CASE-API.md) and adds its checks with t.expect.
export { CheckFailed, FeatureMissing, NotPossible } from '../case-runner.js';
import { progressOn, waitProgress } from '../bulk-wait.js';

export const STEP_TEXT = {
  publicReply: 'Sent you a DM!',
  following: "I'm following",
  final: 'Get the guide',
  price: 'Price list',
  sale: 'See the sale',
};

/* ---------------- small filters ---------------- */
export const fromApp = (cs, code) => cs.filter((c) => c.direction === 'from_app' && (!code || c.code === code));
export const dmsOf = (cs) => fromApp(cs, 'B11');
export const isEcho = (c) => c.code === 'A2' && /^echo of our DM/.test(c.summary || '');
export const statuses = (cs) => cs.map((c) => c.status).join(', ') || 'none';
export const failedChecks = (cs) => cs.flatMap((c) => (c.checks || []).filter((x) => !x.ok).map((x) => `#${c.id} ${c.code}: ${x.text}`));
export const isPrivateReply = (c) => /"comment_id":\s*"\d+"/.test(c.request || '');
export const toRecipientId = (c) => /"recipient":\s*\{\s*"id"/.test(c.request || '');

/** Adds the check "no fake check failed" for these calls. allow(text) may let some through. */
export function noFailedChecks(t, cs, allow = () => false, label = 'Every call passed the fake\'s own checks') {
  const f = failedChecks(cs).filter((x) => !allow(x));
  return t.expect(label, f.length ? f.slice(0, 5).join(' | ') : 'all passed', !f.length);
}

/** The calls about one user after a call id. */
export const userCalls = (t, user, after = t.since) => t.calls({ user, after });

/**
 * Waits until one user's calls (after a call id) match pred(calls); returns those calls.
 * A bulk case with the big size: after `timeout`, on while meepzo-be still makes progress (lib/bulk-wait.js).
 */
export async function waitUser(t, user, after, pred, timeout = 90_000) {
  if (progressOn(t)) {
    const name = user && typeof user === 'object' ? `@${user.username || user.id}` : String(user);
    const r = await waitProgress(t, {
      label: `wait for ${name}`,
      group: "one user's DM waits",
      quietLog: true,
      baseMs: timeout,
      every: 500,
      check: () => {
        const cs = userCalls(t, user, after);
        return pred(cs) ? { done: true, cs } : { done: false, text: `nothing yet for ${name}` };
      },
    });
    return r.done && r.cs ? r.cs : userCalls(t, user, after);
  }
  const r = await t.waitFor(() => {
    const cs = userCalls(t, user, after);
    return pred(cs) ? cs : null;
  }, { timeout });
  return r || userCalls(t, user, after);
}

/* ---------------- meepzo-be facts ---------------- */

/** The "TI comment guide" automation of this lane's account (with its steps), or null. */
export async function guideAutomation(t) {
  if (t._guideAuto !== undefined) return t._guideAuto;
  const cha = await t.meepzo.channelAccount();
  if (!cha) return (t._guideAuto = null);
  const list = await t.meepzo.lib.listAutomations(t.env, await t.meepzo.token(), { channelAccountId: cha.id, q: 'TI comment guide' });
  const listed = list.find((a) => a.name === 'TI comment guide');
  if (!listed) return (t._guideAuto = null);
  const one = await t.meepzo.call('GET', `/api/v1/app/automations/${listed.id}`);
  t._guideAuto = one.status === 200 ? one.json.data : listed;
  return t._guideAuto;
}

/** The non-empty wordings of an email / phone step (meepzo-be sends one of them as the question). */
const wordingsOf = (step) => (Array.isArray(step?.wordings) ? step.wordings : []).map((w) => String(w ?? '')).filter((w) => w.trim().length > 0);

/**
 * Which steps the guide automation has on: { hello, follow, email, phone }, plus the question texts
 * emailWordings / phoneWordings (meepzo-be sends one of them as plain text, see QUESTION_RULE).
 */
export async function guideSteps(t) {
  const a = await guideAutomation(t);
  const s = (a && a.steps) || {};
  return {
    found: !!a,
    hello: s.hello?.on !== false,
    follow: s.follow?.on !== false,
    email: !!s.email?.on,
    phone: !!s.phone?.on,
    emailWordings: wordingsOf(s.email),
    phoneWordings: wordingsOf(s.phone),
  };
}

/* ---------------- the email / phone question (plain text) ---------------- */

/**
 * meepzo-be's rule: the email and phone questions go as PLAIN TEXT, with no quick reply
 * (meepzo-be src/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.ts:164-171:
 * "Meta disabled the user_email / user_phone_number quick replies … the question goes without a button";
 * the text is one of the step's wordings, else the default text: compose.util.ts:258-277).
 */
export const QUESTION_RULE = 'plain text, no quick_replies (meepzo-be instagram-outgoing-message-compose.util.ts:164-171)';

/** Does this DM call carry one of the wordings? (No wordings → the question word itself, meepzo-be's default text.) */
export function hasWording(c, wordings, part = 'email') {
  const r = (c && c.request) || '';
  if (wordings && wordings.length) return wordings.some((w) => r.includes(w));
  return part === 'email' ? /e-?mail/i.test(r) : /phone/i.test(r);
}

/** Is this DM call the email (or phone) question as meepzo-be sends it: 200, one of the wordings, no quick_replies? */
export function isQuestionDm(c, wordings, part = 'email') {
  return !!c && c.status === 200 && hasWording(c, wordings, part) && !String(c.request || '').includes('quick_replies');
}

/** Adds the 3 checks of one question DM (sent 200 · its wording · no quick_replies). Returns true when all pass. */
export function expectQuestionDm(t, dm, wordings, part = 'email', label = part === 'email' ? 'Email question' : 'Phone question') {
  const got = dm ? `${dm.status} ${String(dm.request || '').slice(0, 160)}` : 'none';
  const a = t.expect(`${label} was sent (B11 200)`, dm ? dm.status : 'none', !!dm && dm.status === 200);
  const b = t.expect(`${label} has the step's wording (${(wordings && wordings.length ? wordings : [`the ${part} word`]).join(' | ')})`, got, !!dm && hasWording(dm, wordings, part));
  const c = t.expect(`${label} is ${QUESTION_RULE}`, dm && String(dm.request || '').includes('quick_replies') ? 'has quick_replies' : got, !!dm && !String(dm.request || '').includes('quick_replies'));
  return a && b && c;
}

/* ---------------- the guide path ---------------- */

/**
 * Plays the whole comment path for one user on the GUIDE post, like run-tests.js:
 * comment "guide" → opening DM (private reply, button) → tap → [follow request → follow → tap "I'm following"]
 * → [email question → email] → [phone question → phone] → final DM with the link.
 * Steps that meepzo-be's automation has off are skipped. Adds a check per stage.
 * opts: { post, text, timeout (per stage), stopAfter: 'opening'|'follow'|'email'|'phone' }.
 * Returns { ok, stage (the last stage reached), calls }.
 */
export async function guideTrip(t, user, { post = t.guidePost(), text = 'guide', timeout = 150_000, stopAfter = null } = {}) {
  const st = await guideSteps(t);
  if (!post) t.must('The GUIDE post exists in the fake', 'no post', false);
  const at = (after, pred, ms = timeout) => waitUser(t, user, after, (cs) => pred(dmsOf(cs)) && cs.some(isEcho), ms);
  const last = (cs) => dmsOf(cs).slice(-1)[0];

  t.step(`@${user.username} comments “${text}”`);
  let since = t.lastCallId();
  const r = await t.act('comment', { user, post_id: post.id, text });
  t.expect('meepzo-be answered the comment webhook with 200', r.status, r.status === 200);
  let cs = await at(since, (d) => d.length);
  let dm = last(cs);
  if (!t.expect('Opening DM came (B11, 200)', dm ? dm.status : 'none', dm && dm.status === 200)) return { ok: false, stage: 'comment', calls: cs };
  t.expect('The opening DM is a private reply (recipient.comment_id)', dm.request?.slice(0, 120), isPrivateReply(dm));
  t.expect('The opening DM has a postback button', dm.request?.includes('"postback"') ? 'postback' : 'no postback', dm.request?.includes('"postback"'));
  t.expect('meepzo-be read the new person’s profile (B10)', statuses(fromApp(cs, 'B10')), fromApp(cs, 'B10').length >= 1);
  noFailedChecks(t, cs);
  if (stopAfter === 'opening') return { ok: true, stage: 'opening', calls: cs };

  t.step('tap the button');
  since = t.lastCallId();
  await t.act('tap', { user });
  cs = await at(since, (d) => d.length);
  dm = last(cs);
  if (st.follow && !user.follows) {
    if (!t.expect('Follow request came (“I’m following” + profile link)', dm ? dm.request?.slice(0, 160) : 'none', dm && dm.request.includes(STEP_TEXT.following) && dm.request.includes('web_url'))) return { ok: false, stage: 'tap', calls: cs };
    t.expect('The follow request goes to recipient.id (the tap opened the window)', '', toRecipientId(dm));
    if (stopAfter === 'follow') return { ok: true, stage: 'follow', calls: cs };
    t.step('follow, then tap “I’m following”');
    t.setUser(user, { follows: true });
    since = t.lastCallId();
    await t.act('tap', { user, title: STEP_TEXT.following });
    cs = await at(since, (d) => d.length);
    dm = last(cs);
    t.expect('The follow check ran again after the tap (B10)', statuses(fromApp(cs, 'B10')), fromApp(cs, 'B10').length >= 1);
  }
  if (st.email) {
    if (!expectQuestionDm(t, dm, st.emailWordings, 'email', 'Email question')) return { ok: false, stage: 'email_q', calls: cs };
    if (stopAfter === 'email') return { ok: true, stage: 'email', calls: cs };
    t.step('share the email');
    since = t.lastCallId();
    await t.act('email', { user });
    cs = await at(since, (d) => d.length);
    dm = last(cs);
  }
  if (st.phone) {
    if (!expectQuestionDm(t, dm, st.phoneWordings, 'phone', 'Phone question')) return { ok: false, stage: 'phone_q', calls: cs };
    if (stopAfter === 'phone') return { ok: true, stage: 'phone', calls: cs };
    t.step('share the phone');
    since = t.lastCallId();
    await t.act('phone', { user });
    cs = await at(since, (d) => d.length);
    dm = last(cs);
  }
  const ok = t.expect('Final DM with the “Get the guide” link', dm ? dm.request?.slice(0, 160) : 'none', dm && dm.request.includes(STEP_TEXT.final) && dm.request.includes('web_url'));
  noFailedChecks(t, cs);
  return { ok, stage: 'final', calls: cs };
}

/** Sends a DM "price" from a new user and checks the price DM comes (proves sending works). */
export async function dmWorks(t, label = 'A DM works') {
  const u = t.newUser({ tag: 'back' });
  const since = t.lastCallId();
  await t.act('dm', { user: u, text: 'price' });
  const cs = await waitUser(t, u, since, (x) => dmsOf(x).some((c) => c.status === 200), 120_000);
  return t.expect(`${label}: the price DM came (B11 200)`, statuses(dmsOf(cs)), dmsOf(cs).some((c) => c.status === 200));
}

/** Connects this lane's account again through meepzo-be's normal routes, makes the test automations, proves a DM works. */
export async function reconnectAndProve(t, label) {
  const lib = t.meepzo.lib;
  const token = await t.meepzo.token(true);
  const c = await lib.connectAccount(t.env, token, { igUserId: t.accountUserId, account: t.account });
  if (!t.expect(`${label}: connect again works`, c.ok ? 'connected' : `stopped at "${c.step}": ${lib.brief(c.res)}`, c.ok)) return false;
  const cha = c.channelAccountId || (await t.meepzo.channelAccount(true))?.id;
  const autos = await lib.ensureAutomations(t.env, token, { guideMediaId: t.guidePost()?.id, channelAccountId: cha });
  t.expect(`${label}: the test automations are live`, autos.map((a) => `${a.name} ${a.status}`).join(', '), !autos.some((a) => a.status === 'failed'));
  // meepzo-be turns the webhooks on after the pick, in its instagram-account-setup task (meepzo-be src/FLOWS.md:478, :504;
  // queues/instagram-account-tasks.queue.ts:13; is_webhook_subscribed false until then). A DM sent before that B4 is never
  // delivered, so wait for the webhooks (B4 sets the fake's webhooks_on) before proving a DM works.
  const until = Date.now() + 60_000;
  while (!t.ctx.account()?.webhooks_on && Date.now() < until) await new Promise((r) => setTimeout(r, 500));
  if (!t.expect(`${label}: meepzo-be turned the webhooks on again (B4, its setup task)`, t.ctx.account()?.webhooks_on ? 'on' : 'still off after 60 s', !!t.ctx.account()?.webhooks_on)) return false;
  return dmWorks(t, label);
}
