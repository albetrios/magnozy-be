// Flow list, group FILE: files the automations send (SINGLE-TEST-CASES.md "### FILE", S-FILE-01 … 12).
// Each case makes its own message-media uploads (normal routes; the file goes to the local S3 stand-in on :4011) and a
// DM-keyword automation whose messages are those files (no hello). Go-live uploads every file to Meta ahead (the
// attachment-upload task, S-FILE-11). The list's "delete its app.instagram_attachments row after go-live" is a database
// write; instead the fake refuses that ahead-upload once (B21 400 code 100: the task ends, nothing is stored), so the
// first send has no stored id, exactly as the list wants.
import { statSync } from 'node:fs';
import { MIN, useSettings, pollSql, onEnd, requestBodyOf, responseOf, redisRead } from './_flow.js';
import { reconnectAndProve, waitUser } from './_helpers.js';

const H = await import(`./_offrunfile.js?v=${statSync(new URL('./_offrunfile.js', import.meta.url)).mtimeMs}`);
const {
  SEC, APP, chaOf, sendsOf, sendText, fmt, mk, patchR, outOf, outQuiet, OUT_COLS, waitDm, uploadFile, deleteUpload, fileSteps,
  attRows, attQuiet, attemptsOf, otherWorld, fakeOn, callsOn, lastCallOn, autoOn, expectLanesFreeAfterReconnect, lanesOf,
  logMark, waitLogLines, logText, logLines, monthCount, isFinal, resetUsage, usageLow,
} = H;

const base = { list: 'single', group: 'FILE' };
const mineOf = (rows, users) => (rows || []).filter((r) => users.some((u) => r.user_id === String(u.id)));
const b21Of = (t, after) => t.calls({ after }).filter((c) => c.code === 'B21');
const b11Of = (t, user, after) => t.calls({ user, after }).filter((c) => c.code === 'B11' && !/"sender_action"/.test(c.request || ''));
/** The attachment_id a B11 names, or null. */
const attIdOf = (c) => requestBodyOf(c)?.message?.attachment?.payload?.attachment_id ?? null;
/** The attachment_id in a B21 answer, or null. */
const answerIdOf = (c) => {
  try {
    return JSON.parse(responseOf(c).body || 'null')?.attachment_id ?? null;
  } catch {
    return null;
  }
};
const callText = (cs) => cs.map((c) => `#${c.id} ${c.code} ${c.status}`).join(', ') || 'none';

/**
 * Uploads + a live DM-keyword automation sending them. refuse: the fake refuses the go-live ahead-uploads (B21),
 * so no attachment row is stored; else waits until go-live stored one row per file.
 */
async function fileSetup(t, { types = ['image/png'], refuse = true, label = 'file', ups: given } = {}) {
  const ups = given || [];
  if (!given) for (const ct of types) ups.push(await uploadFile(t, ct));
  if (refuse) t.setSwitch('bad_param', { times: ups.length, target: 'B21' });
  const since = t.lastCallId();
  const auto = await mk(t, { trigger: 'dm_keyword', label, steps: fileSteps(ups) });
  useSettings(t, auto, `DM keyword → ${ups.map((u) => `${u.contentType} (${u.id})`).join(', ')}${refuse ? '; the go-live ahead-upload refused once (no stored id)' : ''}`);
  if (refuse) {
    await t.waitFor(() => (b21Of(t, since).filter((c) => c.status === 400).length >= ups.length ? true : null), { timeout: 90 * SEC });
    await t.sleep(2 * SEC);
    const refused = b21Of(t, since);
    t.must(`Setup: the go-live ahead-upload was refused (B21 400 × ${ups.length})`, callText(refused), refused.filter((c) => c.status === 400).length >= ups.length);
    const rows = await attRows(t, ups.map((u) => u.id), 'Setup: stored attachment ids before the first send');
    t.must('Setup: no app.instagram_attachments row for the file(s)', fmt(rows, ['cha', 'upload_public_id', 'attachment_id']), (rows || []).length === 0);
  } else {
    await pollSql(t, 'SELECT 1 FROM app.instagram_attachments WHERE upload_public_id = ANY($1)', [ups.map((u) => u.id)], (r) => r.length >= ups.length, { timeout: 90 * SEC });
  }
  return { ups, auto, since };
}

/** She DMs the keyword. */
async function trigger(t, auto, user) {
  const r = await t.act('dm', { user, text: auto.keywords[0] });
  t.must(`@${user.username} DMs "${auto.keywords[0]}": meepzo-be answered 200`, r.status, r.status === 200);
  return r;
}

/** Waits until her message row of the automation is no longer waiting (or the time ends). Returns her rows (logged). */
async function waitSettled(t, autoId, user, timeout = 3 * MIN, label = 'Her message rows') {
  const end = Date.now() + timeout;
  for (;;) {
    const rows = (await outQuiet(t, autoId)).filter((x) => x.user_id === String(user.id));
    if ((rows.length && rows.every(isFinal)) || Date.now() > end) break;
    await t.sleep(1500);
  }
  return mineOf(await outOf(t, autoId, { label }), [user]);
}

/** Alone usage cases: start from a low stored usage reading, and never leave a high one behind (clean-up). */
async function usageStart(t) {
  onEnd(t, () => resetUsage(t, null, { timeout: 3 * MIN }));
  const r = await resetUsage(t);
  t.must('Setup: meepzo-be\'s stored usage reading of this account is low (app.channel_connection_usages)', fmt([r].filter(Boolean), ['usage_percent', 'wait_until']) || 'no reading', usageLow(r));
}

export default [
  {
    ...base,
    id: 'S-FILE-01',
    title: 'First send of a file uploads it',
    lane: 'any',
    relatedTo: ['S-FILE-02', 'S-FILE-11'],
    timeoutMs: 5 * MIN,
    async run(t) {
      const { ups, auto } = await fileSetup(t, { label: 'first upload' });
      const up = ups[0];
      const cha = await chaOf(t);
      const U = t.newUser({ tag: 'u' });
      const since = t.lastCallId();
      t.step('A test user triggers the automation');
      await trigger(t, auto, U);
      const dm = await waitDm(t, U, since, 2 * MIN);
      const b21 = b21Of(t, since);
      const up1 = b21[0];
      const body = requestBodyOf(up1);
      const att = body?.message?.attachment;
      t.expect('POST /{ig-user-id}/message_attachments with {platform: instagram, message: {attachment: {type: image, payload: {url, is_reusable: true}}}}', up1 ? JSON.stringify(body).slice(0, 300) : 'no B21 call', !!up1 && body?.platform === 'instagram' && att?.type === 'image' && /^https?:\/\//.test(att?.payload?.url || '') && att?.payload?.is_reusable === true && String(up1.path || '').includes(String(t.accountUserId)));
      const id = answerIdOf(up1);
      t.expect('The fake answers {"attachment_id": "…"}', `${up1?.status} ${responseOf(up1).body.slice(0, 120)}`, up1?.status === 200 && !!id);
      const rows = await attRows(t, [up.id]);
      t.expect('app.instagram_attachments: one row (account, upload_public_id, attachment_id)', fmt(rows, ['cha', 'upload_public_id', 'attachment_id']), (rows || []).length === 1 && rows[0].cha === cha && String(rows[0].attachment_id) === String(id));
      t.expect('Then POST /{ig-user-id}/messages names that attachment_id', dm ? `#${dm.id} attachment_id ${attIdOf(dm)}` : 'no B11 200', !!dm && String(attIdOf(dm)) === String(id) && dm.id > (up1?.id ?? Infinity));
      const out = mineOf(await outOf(t, auto.id, { label: 'Her message row' }), [U]);
      t.expect('Her message row is sent', fmt(out, OUT_COLS), out.length === 1 && out[0].status === 'sent');
    },
  },
  {
    ...base,
    id: 'S-FILE-02',
    title: 'Stored attachment id is reused',
    lane: 'any',
    relatedTo: ['S-FILE-01', 'S-FILE-12'],
    timeoutMs: 5 * MIN,
    async run(t) {
      const { ups, auto } = await fileSetup(t, { label: 'reuse' });
      const [U1, U2] = [t.newUser({ tag: 'one' }), t.newUser({ tag: 'two' })];
      const s1 = t.lastCallId();
      t.step('First send (stores the id)');
      await trigger(t, auto, U1);
      const dm1 = await waitDm(t, U1, s1, 2 * MIN);
      const rows = await attRows(t, [ups[0].id], 'The stored row after the first send');
      t.must('Setup: the first send stored one row', fmt(rows, ['cha', 'attachment_id']), !!dm1 && (rows || []).length === 1);
      const s2 = t.lastCallId();
      t.step('A second test user triggers the same automation');
      await trigger(t, auto, U2);
      const dm2 = await waitDm(t, U2, s2, 2 * MIN);
      const b21 = b21Of(t, s2);
      t.expect('No message_attachments call for the second send', callText(b21), b21.length === 0);
      t.expect('Her messages call names the stored attachment_id', dm2 ? `#${dm2.id} attachment_id ${attIdOf(dm2)} · stored ${rows[0].attachment_id}` : 'no B11 200', !!dm2 && String(attIdOf(dm2)) === String(rows[0].attachment_id));
    },
  },
  {
    ...base,
    id: 'S-FILE-03',
    title: 'Another account uploads again',
    lane: 'alone',
    needs: ['more_accounts:2'],
    timeoutMs: 8 * MIN,
    async run(t) {
      // Two accounts of the same team: this lane's and another connected one (alone: its world is idle).
      const other = await otherWorld(t);
      t.must('A second connected account', other ? `@${other.name} ${other.cha}` : 'none', !!other);
      const { ups, auto } = await fileSetup(t, { label: 'account one', refuse: false });
      const up = ups[0];
      const U1 = t.newUser({ tag: 'one' });
      const s1 = t.lastCallId();
      t.step('Account 1 sends the file');
      await trigger(t, auto, U1);
      const dm1 = await waitDm(t, U1, s1, 2 * MIN);
      t.must('Setup: account 1 sent the file (B11 200)', dm1 ? `#${dm1.id}` : 'none', !!dm1);
      t.step(`The same upload in a live automation on @${other.name} (its go-live ahead-upload refused once)`);
      onEnd(t, () => fakeOn(t, other.name, 'DELETE', '/test/switches').catch(() => {}));
      await fakeOn(t, other.name, 'POST', '/test/switches', { error: 'bad_param', target: 'B21', times: 1 });
      const o0 = lastCallOn(other.world);
      const a2 = await autoOn(t, other.cha, { trigger: 'dm_keyword', label: 'account two', steps: fileSteps([up]) });
      const end = Date.now() + 60 * SEC;
      while (Date.now() < end && !callsOn(other.world, o0, (c) => c.code === 'B21').length) await t.sleep(1000);
      await t.sleep(2 * SEC);
      const o1 = lastCallOn(other.world);
      const uname = `sfile03_${Date.now().toString(36)}`.slice(0, 30);
      const nu = await fakeOn(t, other.name, 'POST', '/test/users', { username: uname });
      t.step('A user triggers account 2\'s automation');
      const r = await fakeOn(t, other.name, 'POST', '/test/act', { type: 'dm', user_id: nu.user.id, text: a2.keywords[0] });
      t.must('Her DM on account 2: meepzo-be answered 200', r.status, r.status === 200);
      const until = Date.now() + 2 * MIN;
      while (Date.now() < until && !callsOn(other.world, o1, (c) => c.code === 'B11' && c.status === 200).length) await t.sleep(1000);
      const oc = callsOn(other.world, o1, (c) => ['B21', 'B11'].includes(c.code));
      const up2 = oc.find((c) => c.code === 'B21');
      t.expect(`A new POST /{${other.userId}}/message_attachments for account 2`, callText(oc), !!up2 && up2.status === 200 && String(up2.path || '').includes(String(other.userId)));
      const rows = await attRows(t, [up.id]);
      t.expect('app.instagram_attachments: a second row with account 2\'s channel account', fmt(rows, ['cha', 'upload_public_id', 'attachment_id']), (rows || []).length === 2 && rows.some((x) => x.cha === other.cha));
      const dm2 = oc.find((c) => c.code === 'B11' && c.status === 200);
      t.expect('Account 2\'s DM names its own new id', dm2 ? `#${dm2.id} ${attIdOf(dm2)}` : 'none', !!dm2 && String(attIdOf(dm2)) === String(answerIdOf(up2)));
    },
  },
  {
    ...base,
    id: 'S-FILE-04',
    title: 'Two sends at once, one id',
    lane: 'any',
    timeoutMs: 5 * MIN,
    async run(t) {
      const { ups, auto } = await fileSetup(t, { label: 'two at once' });
      const [U1, U2] = [t.newUser({ tag: 'one' }), t.newUser({ tag: 'two' })];
      const since = t.lastCallId();
      t.step('Both users trigger the automation in one webhook (POST /test/batch)');
      const b = await t.fakeApi('POST', '/test/batch', { mode: 'one_entry', actions: [{ type: 'dm', user_id: U1.id, text: auto.keywords[0] }, { type: 'dm', user_id: U2.id, text: auto.keywords[0] }] });
      t.log(`batch: ${JSON.stringify(b).slice(0, 300)}`);
      const d1 = await waitDm(t, U1, since, 2 * MIN);
      const d2 = await waitDm(t, U2, since, 2 * MIN);
      const b21 = b21Of(t, since);
      t.expect('One worker process: one message_attachments call', callText(b21), b21.length === 1);
      const rows = await attRows(t, [ups[0].id]);
      t.expect('One app.instagram_attachments row', fmt(rows, ['cha', 'attachment_id']), (rows || []).length === 1);
      t.expect('Both messages calls name that row\'s attachment_id', `${d1 ? attIdOf(d1) : 'no B11'} · ${d2 ? attIdOf(d2) : 'no B11'} · row ${rows?.[0]?.attachment_id}`, !!d1 && !!d2 && [d1, d2].every((d) => String(attIdOf(d)) === String(rows?.[0]?.attachment_id)));
      t.log('The two-worker-process part is not run: the test copy runs one worker process.');
    },
  },
  {
    ...base,
    id: 'S-FILE-05',
    title: 'Attachment type by content type',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const types = ['image/png', 'image/jpeg', 'audio/aac', 'audio/mp4', 'audio/x-m4a', 'audio/wav', 'video/mp4', 'application/pdf'];
      const want = { 'image/png': 'image', 'image/jpeg': 'image', 'audio/aac': 'audio', 'audio/mp4': 'audio', 'audio/x-m4a': 'audio', 'audio/wav': 'audio', 'video/mp4': 'audio', 'application/pdf': 'file' };
      const { ups, auto } = await fileSetup(t, { types, label: 'types' });
      const U = t.newUser({ tag: 'u' });
      const since = t.lastCallId();
      t.step('One user triggers: each of the 8 files is uploaded at its send');
      await trigger(t, auto, U);
      await waitDm(t, U, since, 4 * MIN, 8);
      await waitSettled(t, auto.id, U, 2 * MIN);
      const b21 = b21Of(t, since);
      const got = ups.map((u) => {
        const uuid = String(u.key || '').split('/').pop();
        const c = b21.find((x) => (requestBodyOf(x)?.message?.attachment?.payload?.url || '').includes(uuid));
        return { ct: u.contentType, type: c ? requestBodyOf(c)?.message?.attachment?.type : null };
      });
      for (const g of got) t.expect(`${g.ct} → message.attachment.type ${want[g.ct]}`, g.type ?? 'no B21 call for this file', g.type === want[g.ct]);
      const out = mineOf(await outOf(t, auto.id, { label: 'Her 8 message rows' }), [U]);
      t.log(`Her rows: ${fmt(out, OUT_COLS)}`);
    },
  },
  {
    ...base,
    id: 'S-FILE-06',
    title: 'Missing or deleted upload',
    lane: 'any',
    timeoutMs: 6 * MIN,
    async run(t) {
      const { ups, auto } = await fileSetup(t, { label: 'deleted upload' });
      t.step('Delete the upload (DELETE /api/v1/uploads/:id)');
      const del = await deleteUpload(t, ups[0].id);
      t.must('DELETE /api/v1/uploads/:id answers 2xx', `${del.status} ${t.meepzo.lib.brief(del).slice(0, 160)}`, del.status >= 200 && del.status < 300);
      const U = t.newUser({ tag: 'u' });
      const cha = await chaOf(t);
      const n0 = await monthCount(t, cha);
      const since = t.lastCallId();
      await trigger(t, auto, U);
      const rows = await waitSettled(t, auto.id, U, 3 * MIN, 'Her message row');
      await t.sleep(5 * SEC);
      const n1 = await monthCount(t, cha);
      const calls = [...b21Of(t, since), ...b11Of(t, U, since)];
      t.expect('No message_attachments and no messages call for this message', callText(calls), calls.length === 0);
      t.expect('Her row: failed · attachment_failed', fmt(rows, OUT_COLS), rows.length === 1 && rows[0].status === 'failed' && rows[0].reason === 'attachment_failed');
      t.expect('Not counted: this account\'s month count (app.message_month_counts) does not move', `${n0} → ${n1}`, n0 !== null && n1 === n0);
      t.step('Part 2: a stored id is used first, even when the upload is deleted later');
      const up2 = await uploadFile(t, 'image/png', { label: 'second upload' });
      const s2 = await fileSetup(t, { ups: [up2], refuse: false, label: 'stored then deleted' });
      const del2 = await deleteUpload(t, up2.id);
      t.must('DELETE the second upload answers 2xx', `${del2.status}`, del2.status >= 200 && del2.status < 300);
      const stored = await attRows(t, [up2.id], 'The stored row of the second file');
      const U2 = t.newUser({ tag: 'two' });
      const sb = t.lastCallId();
      await trigger(t, s2.auto, U2);
      const dm = await waitDm(t, U2, sb, 2 * MIN);
      t.expect('With a stored id: the DM goes with it (no upload)', `${dm ? `#${dm.id} ${attIdOf(dm)}` : 'no B11 200'} · stored ${stored?.[0]?.attachment_id} · B21 ${callText(b21Of(t, sb))}`, !!dm && String(attIdOf(dm)) === String(stored?.[0]?.attachment_id) && b21Of(t, sb).length === 0);
    },
  },
  {
    ...base,
    id: 'S-FILE-07',
    title: 'Upload refused by Graph',
    lane: 'any',
    timeoutMs: 6 * MIN,
    async run(t) {
      const { ups, auto } = await fileSetup(t, { label: 'refused upload' });
      t.step('Fake: message_attachments answers 400 code 100 for the next 3 calls');
      t.setSwitch('bad_param', { times: 3, target: 'B21' });
      const U = t.newUser({ tag: 'u' });
      const cha = await chaOf(t);
      const n0 = await monthCount(t, cha);
      const since = t.lastCallId();
      await trigger(t, auto, U);
      const seen = [];
      const end = Date.now() + 3 * MIN;
      while (Date.now() < end) {
        const r = (await outQuiet(t, auto.id)).find((x) => x.user_id === String(U.id));
        if (r) {
          const k = `${r.status}/${r.tries}`;
          if (seen[seen.length - 1] !== k) seen.push(k);
          if (isFinal(r)) break;
        }
        await t.sleep(400);
      }
      const rows = mineOf(await outOf(t, auto.id, { label: 'Her row after the refusals' }), [U]);
      const att = await attemptsOf(t, auto.id);
      t.expect('Each refusal is an attempt with result_group attachment (3 attempts)', fmt(att, ['result_group', 'http_status', 'error_code']), (att || []).length === 3 && att.every((x) => x.result_group === 'attachment'));
      // The put-back is immediate (no delay), so the short "waiting with tries 1 / 2" moments are often missed by a
      // 0.4 s look; the tries counter itself shows each refusal used a try: it is 1 at the 2nd claim and 2 at the end.
      const triesSeen = [...new Set(seen.map((x) => Number(x.split('/')[1])))];
      t.expect('Each refusal used a try: the row was given back with tries 1, then 2 (states seen: status/tries)', seen.join(' → ') || 'none', triesSeen.includes(1) && triesSeen.includes(2) && rows[0]?.status === 'failed' && Number(rows[0]?.tries) === 2);
      await t.sleep(3 * SEC);
      const n1 = await monthCount(t, cha);
      t.expect('After the 3rd: failed · attachment_failed', fmt(rows, OUT_COLS), rows[0]?.status === 'failed' && rows[0]?.reason === 'attachment_failed');
      t.expect('Not counted: this account\'s month count (app.message_month_counts) does not move', `${n0} → ${n1}`, n0 !== null && n1 === n0);
      const b21 = b21Of(t, since);
      t.log(`B21 calls: ${callText(b21)} · stored rows: ${fmt(await attRows(t, [ups[0].id]), ['attachment_id'])}`);
    },
  },
  {
    ...base,
    id: 'S-FILE-08',
    title: 'Upload error that stops sending',
    lane: 'own-account',
    timeoutMs: 8 * MIN,
    async run(t) {
      const { auto } = await fileSetup(t, { label: 'stop upload' });
      let reconnected = false;
      onEnd(t, async () => {
        if (!reconnected) await reconnectAndProve(t, 'Clean-up: connect the account again');
      });
      t.step('Fake: message_attachments answers 190 (token refused)');
      t.setSwitch('token_expired', { times: 1, target: 'B21' });
      const U = t.newUser({ tag: 'u' });
      const since = t.lastCallId();
      await trigger(t, auto, U);
      await t.waitFor(() => (b21Of(t, since).some((c) => c.status === 400) ? true : null), { timeout: 90 * SEC });
      await pollSql(t, 'SELECT 1 FROM app.instagram_send_attempts s JOIN app.automations a ON a.id = s.automation_id WHERE a.public_id = $1', [auto.id], (r) => r.length > 0, { timeout: 30 * SEC });
      await t.sleep(3 * SEC);
      const att = await attemptsOf(t, auto.id);
      t.expect('app.instagram_send_attempts.result_group = login_expired (not attachment)', fmt(att, ['result_group', 'http_status', 'error_code']), (att || []).length >= 1 && att[0].result_group === 'login_expired');
      const rows = mineOf(await outOf(t, auto.id, { label: 'Her row after the 190' }), [U]);
      t.expect('The message is back to waiting with tries unchanged (0)', fmt(rows, OUT_COLS), rows[0]?.status === 'waiting' && Number(rows[0]?.tries) === 0);
      const lanes = await lanesOf(t, 'The send lanes after the 190');
      const acc = await H.accountState(t, 'The account after the 190');
      t.expect('The account\'s login stop starts (lanes held for login_expired / connection not ok)', `${fmt(acc ? [acc] : [], ['connection_status'])} · ${fmt(lanes, ['lane', 'state', 'stop_reason'])}`, (lanes || []).some((x) => x.stop_reason === 'login_expired') || (acc && acc.connection_status !== 'connected'));
      t.step('Connect the account again and check its send lanes');
      reconnected = true;
      await reconnectAndProve(t, 'Connect again');
      await expectLanesFreeAfterReconnect(t);
    },
  },
  {
    ...base,
    id: 'S-FILE-09',
    title: 'Upload answer without an id',
    lane: 'any',
    timeoutMs: 8 * MIN,
    async run(t) {
      const { ups, auto } = await fileSetup(t, { label: 'no id' });
      const runOne = async (label, body, tag) => {
        t.step(`${label}: message_attachments answers 200 ${body.length > 60 ? `${body.slice(0, 40)}… (${body.length} chars)` : body} three times`);
        t.setSwitch('custom', { times: 3, target: 'B21', custom: { status: 200, body } });
        const U = t.newUser({ tag });
        const since = t.lastCallId();
        const att0 = (await attemptsOf(t, auto.id, `${label}: attempts before`)) || [];
        await trigger(t, auto, U);
        const rows = await waitSettled(t, auto.id, U, 5 * MIN, `${label}: her row`);
        t.clearSwitches();
        const att = ((await attemptsOf(t, auto.id, `${label}: attempts after`)) || []).slice(att0.length);
        t.expect(`${label}: each answer is an attachment error (tries + 1 each, result_group attachment)`, fmt(att, ['result_group', 'http_status']), att.length === 3 && att.every((x) => x.result_group === 'attachment'));
        t.expect(`${label}: after 3 such answers failed · attachment_failed`, fmt(rows, OUT_COLS), rows[0]?.status === 'failed' && rows[0]?.reason === 'attachment_failed');
        const stored = await attRows(t, [ups[0].id], `${label}: stored rows`);
        t.expect(`${label}: no row in app.instagram_attachments`, fmt(stored, ['attachment_id']), (stored || []).length === 0);
        t.log(`${label}: B21 ${callText(b21Of(t, since))}`);
      };
      await runOne('200 {}', '{}', 'empty');
      await runOne('id of 1,025 characters', JSON.stringify({ attachment_id: '1'.repeat(1025) }), 'long');
    },
  },
  {
    ...base,
    id: 'S-FILE-10',
    title: 'Upload while the account cannot send or usage says wait',
    lane: 'alone',
    timeoutMs: 14 * MIN,
    async run(t) {
      // Case A: usage 96 % (x-app-usage is app-wide in meepzo-be, so alone), with Meta's wait time 1 minute so the
      // account waits 1 minute, not 15. meepzo-be learns it from the go-live ahead-upload's answer.
      await usageStart(t);
      t.step('Case A: usage 96 % (Meta wait time 1 minute)');
      await t.fakeApi('POST', '/test/usage', { mode: 'fixed', percent: 96, regain_min: 1 });
      const { auto, since: s0 } = await fileSetup(t, { label: 'usage wait' });
      // meepzo-be read 96 % (Meta wait 1 minute) from the refused ahead-upload's answer: the account waits until then.
      const learned = b21Of(t, s0).filter((c) => c.status === 400).pop();
      const waitEnd = (learned?.created_at ?? 0) + MIN;
      const U = t.newUser({ tag: 'a' });
      const since = t.lastCallId();
      const markA = logMark();
      await trigger(t, auto, U);
      await t.sleep(15 * SEC);
      const b21 = b21Of(t, since);
      t.expect('Case A: no message_attachments call', callText(b21), b21.length === 0);
      const rows = mineOf(await outOf(t, auto.id, { label: 'Case A: her row' }), [U]);
      const nb = new Date(rows[0]?.not_before).getTime();
      // Where the wait shows (14 Dec, ENV-FILE-CHECKS-WRONG-PLACE): meepzo-be holds the fast-lane ticket of her
      // message (fast-<igm>-<tries>) until the usage wait ends (send-core holdFastTicketForPace → log
      // app.instagram_send.ticket_returned with delayMilliseconds); not_before is not written. Either place counts.
      const igm = rows[0]?.public_id;
      const held = igm ? logLines(markA, 'app.instagram_send.ticket_returned', [`fast-${igm}-`]) : [];
      const dues = held.map((l) => Number(l.time) + Number(l.delayMilliseconds || 0)).filter((d) => d > 0);
      const heldOk = dues.some((d) => Math.abs(d - waitEnd) < 15 * SEC);
      const nbOk = nb > new Date(rows[0]?.created_at).getTime() && Math.abs(nb - waitEnd) < 15 * SEC;
      t.expect('Case A: the message is waiting with tries unchanged (0)', fmt(rows, [...OUT_COLS, 'created_at']), rows[0]?.status === 'waiting' && Number(rows[0]?.tries) === 0);
      t.expect(
        'Case A: its next try waits for Meta\'s usage time (the 96 % answer + 1 minute): her fast ticket held until then (log app.instagram_send.ticket_returned) or not_before set to it',
        `usage answer #${learned?.id} at ${learned ? new Date(learned.created_at).toISOString() : '?'} → wait end ${new Date(waitEnd).toISOString()} · held ticket due ${dues.map((d) => new Date(d).toISOString()).join(', ') || 'none'} · not_before ${rows[0]?.not_before ?? 'NULL'}`,
        heldOk || nbOk,
      );
      await t.fakeApi('POST', '/test/usage', { mode: 'off', regain_min: 0 });
      const dm = await waitDm(t, U, since, 4 * MIN);
      const first = [...b21Of(t, since), ...b11Of(t, U, since)].sort((x, y) => x.id - y.id)[0];
      t.log(`Case A after usage off: ${dm ? `the file went (#${dm.id})` : 'still not sent after 4 minutes'} · her first upload/send ${first ? `#${first.id} ${first.code} at ${new Date(first.created_at).toISOString()} (${Math.round((first.created_at - waitEnd) / 1000)} s after the wait end)` : 'none'}`);
      await resetUsage(t);

      t.step('Case B: a second file automation (its ahead-upload refused, so no stored id), then the account goes to error');
      const { auto: auto2 } = await fileSetup(t, { label: 'error account' });
      t.step('The account reads error (the fake answered 190 on an earlier call)');
      const P = t.newUser({ tag: 'p' });
      const sp = t.lastCallId();
      t.setSwitch('token_expired', { times: 1, target: 'B11', user: P });
      await t.act('dm', { user: P, text: 'price' });
      await t.waitFor(() => (t.calls({ user: P, after: sp }).some((c) => c.code === 'B11' && c.status === 400) ? true : null), { timeout: 90 * SEC });
      let reconnected = false;
      onEnd(t, async () => {
        if (!reconnected) await reconnectAndProve(t, 'Clean-up: connect the account again');
      });
      await pollSql(t, `SELECT 1 FROM app.instagram_send_lanes l JOIN app.channel_accounts ca ON ca.id = l.channel_account_id WHERE ca.provider_account_id = $1 AND ca.connection_status <> 'revoked' AND l.stop_reason = 'login_expired'`, [String(t.accountUserId)], (r) => r.length > 0, { timeout: 60 * SEC });
      const V = t.newUser({ tag: 'b' });
      const sv = t.lastCallId();
      await trigger(t, auto2, V);
      await t.sleep(20 * SEC);
      const b21b = b21Of(t, sv);
      t.expect('Case B: no message_attachments call', callText(b21b), b21b.length === 0);
      const rows2 = mineOf(await outOf(t, auto2.id, { label: 'Case B: her row' }), [V]);
      t.expect('Case B: the message is waiting with tries unchanged (0)', fmt(rows2, OUT_COLS), rows2[0]?.status === 'waiting' && Number(rows2[0]?.tries) === 0);
      t.step('Connect the account again and check its send lanes');
      reconnected = true;
      await reconnectAndProve(t, 'Connect again');
      await expectLanesFreeAfterReconnect(t);
      // Let the held messages of this case go now, so none spills into the next case on this account.
      const pDm = await waitUser(t, P, sp, (x) => x.some((c) => c.code === 'B11' && c.status === 200), 2 * MIN);
      const vDm = await waitDm(t, V, sv, 2 * MIN);
      t.log(`After the reconnect: P's held price DM ${sendText(sendsOf(pDm))} · V's file DM ${vDm ? `#${vDm.id}` : 'not sent'}`);
    },
  },
  {
    ...base,
    id: 'S-FILE-11',
    title: 'Files uploaded at go-live',
    lane: 'alone',
    timeoutMs: 24 * MIN,
    async run(t) {
      await usageStart(t);
      const cha = await chaOf(t);
      const auto = await mk(t, { trigger: 'dm_keyword', label: 'go-live upload', hello: false, message: 'TI text first' });
      useSettings(t, auto, 'a live automation; a PATCH adds a file message');
      const up = await uploadFile(t, 'image/png', { label: 'new file' });
      const since = t.lastCallId();
      const mark0 = logMark();
      t.step('PATCH the live automation: add a DM step with the new upload');
      const p = await patchR(t, auto.id, { steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'TI text first' }, { kind: 'image', wait_minutes: 0, upload_id: up.id }] } });
      t.must('PATCH /automations/:id answers 200', `${p.status} ${t.meepzo.lib.brief(p).slice(0, 160)}`, p.status === 200);
      const jobKey = `${t.env.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:'}bull:instagram-tasks:attachment-upload-${cha}-${up.id}`;
      // The job may finish (and BullMQ may remove it) within a second: look at once, then also read its done line.
      let seen = null;
      for (let i = 0; i < 20 && !seen; i++) {
        const j = await redisRead(t, ['EXISTS', jobKey]);
        if (/\b1\b/.test(j.text || '')) seen = 'the Redis job key exists';
        else await t.sleep(300);
      }
      await pollSql(t, 'SELECT 1 FROM app.instagram_attachments WHERE upload_public_id = $1', [up.id], (r) => r.length > 0, { timeout: 60 * SEC });
      const done0 = await waitLogLines(t, mark0, 'app.instagram_attachment.upload_task_done', [up.id], 20 * SEC);
      t.expect(`instagram-tasks has the job attachment-upload-${cha}-${up.id} (seen in Redis, or its worker line app.instagram_attachment.upload_task_done)`, `${seen || `${jobKey}: not seen in Redis`} · ${logText(done0) || 'no done line'}`, !!seen || done0.length > 0);
      const b21 = b21Of(t, since);
      // Only this case's sends count (a held message of an earlier case may still go out on this account).
      const isMine = (c) => String(t.user(c.user_id)?.username || '').startsWith('sfile11_');
      const sends = sendsOf(t.calls({ after: since })).filter(isMine);
      const others = sendsOf(t.calls({ after: since })).filter((c) => !isMine(c));
      t.expect('The fake logs message_attachments before any send of this automation (nobody triggered it yet)', `B21 ${callText(b21)} · this case's sends ${sendText(sends)}${others.length ? ` · other sends on the account (not this case): ${sendText(others)}` : ''}`, b21.some((c) => c.status === 200) && sends.length === 0);
      const rows = await attRows(t, [up.id]);
      t.expect('app.instagram_attachments has the row', fmt(rows, ['cha', 'attachment_id']), (rows || []).length === 1 && rows[0].cha === cha);

      t.step('Step 4: usage 96 % with no wait time from Meta; meepzo-be reads it from a Graph answer');
      await t.fakeApi('POST', '/test/usage', { mode: 'fixed', percent: 96, regain_min: 0 });
      const P = t.newUser({ tag: 'usage' });
      const sp = t.lastCallId();
      await t.act('dm', { user: P, text: 'price' });
      await waitDm(t, P, sp, 2 * MIN);
      const up2 = await uploadFile(t, 'image/png', { label: 'file at usage wait' });
      const mark = logMark();
      const s4 = t.lastCallId();
      const p2 = await patchR(t, auto.id, { steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'TI text first' }, { kind: 'image', wait_minutes: 0, upload_id: up.id }, { kind: 'image', wait_minutes: 0, upload_id: up2.id }] } });
      t.must('PATCH with a second new file answers 200', `${p2.status}`, p2.status === 200);
      const patchAt = Date.now();
      // On a usage wait the task gives its ticket back (BullMQ moveToDelayed + DelayedError), so its
      // upload_task_done line is never written; the evidence is the job in the delayed set and its due time.
      const jobId = `attachment-upload-${cha}-${up2.id}`;
      const prefix = t.env.TEST_REDIS_KEY_PREFIX || 'magnozy:mockgram:';
      let score = null;
      for (let i = 0; i < 30 && score === null; i++) {
        const z = await redisRead(t, ['ZSCORE', `${prefix}bull:instagram-tasks:delayed`, jobId]);
        const n = Number(String(z.text || '').replace(/"/g, ''));
        if (n > 0) score = n;
        else await t.sleep(1000);
      }
      const due = score ? Math.floor(score / 4096) : null;
      const tries = await redisRead(t, ['HGET', `${prefix}bull:instagram-tasks:${jobId}`, 'attemptsMade']);
      const lines = logLines(mark, 'app.instagram_attachment.upload_task_done', [up2.id]);
      t.expect('The job goes back about 15 minutes with no try used (no Meta wait time): delayed set, due ≈ now + 15 min, attemptsMade 0', `due ${due ? `${new Date(due).toISOString()} (+${Math.round((due - patchAt) / 1000)} s)` : 'not in the delayed set'} · attemptsMade ${tries.text ?? tries.error} · done lines ${lines.length}`, !!due && due - patchAt >= 13 * MIN && due - patchAt <= 16 * MIN && !/[1-9]/.test(String(tries.text || '')) && lines.length === 0);
      const b21b = b21Of(t, s4);
      t.expect('No upload during the usage wait', callText(b21b), b21b.length === 0);
      t.step('Usage back off; the job uploads when its wait ends');
      await t.fakeApi('POST', '/test/usage', { mode: 'off', regain_min: 0 });
      const until = (due || Date.now()) + 2 * MIN;
      let up2call = null;
      while (Date.now() < until && !up2call) {
        up2call = b21Of(t, s4).find((c) => c.status === 200) || null;
        if (!up2call) await t.sleep(10 * SEC);
      }
      t.expect('Then it uploads at its due time', up2call ? `#${up2call.id} at ${new Date(up2call.created_at).toISOString()} (${Math.round((up2call.created_at - (due || 0)) / 1000)} s after due)` : 'no upload', !!up2call && !!due && up2call.created_at >= due - 5 * SEC && up2call.created_at <= due + 90 * SEC);
      const rows2 = await attRows(t, [up2.id], 'The second file\'s row');
      t.expect('Then app.instagram_attachments has the second row', fmt(rows2, ['attachment_id']), (rows2 || []).length === 1);
    },
  },
  {
    ...base,
    id: 'S-FILE-12',
    title: 'Stored attachment id no longer accepted',
    lane: 'any',
    relatedTo: ['S-FILE-02'],
    timeoutMs: 6 * MIN,
    async run(t) {
      const { ups, auto } = await fileSetup(t, { label: 'forgotten id', refuse: false });
      const stored = await attRows(t, [ups[0].id], 'The stored id (from the go-live ahead-upload)');
      t.must('Setup: a stored attachment_id', fmt(stored, ['attachment_id']), (stored || []).length === 1);
      const U = t.newUser({ tag: 'u' });
      t.step('Fake: refuse POST /{ig-user-id}/messages for her (HTTP 400 code 100, Meta forgot the file)');
      t.setSwitch('custom', { times: 1, target: 'B11', user: U, custom: { status: 400, code: 100, type: 'OAuthException', message: '(#100) The attachment_id is not valid' } });
      const since = t.lastCallId();
      await trigger(t, auto, U);
      await t.waitFor(() => (b11Of(t, U, since).some((c) => c.status === 400) ? true : null), { timeout: 2 * MIN });
      const refused = b11Of(t, U, since).find((c) => c.status === 400) || null;
      await pollSql(t, 'SELECT 1 FROM app.instagram_send_attempts s JOIN app.automations a ON a.id = s.automation_id WHERE a.public_id = $1', [auto.id], (r) => r.length > 0, { timeout: 30 * SEC });
      await t.sleep(3 * SEC);
      const att = await attemptsOf(t, auto.id);
      t.log(`Attempt result_group: ${fmt(att, ['result_group', 'http_status', 'error_code'])}`);
      // Lookup change (14 Dec, for the user to judge): meepzo-be forgets the refused id, sets the message back to
      // waiting and the retry goes at once and uploads the file again, so a NEW row for the same file can be there
      // already. "The row was deleted" = no row holds the OLD attachment_id any more (not "no row for the file").
      const oldId = String(stored[0].attachment_id);
      const after = await t.sql('The stored rows of the file after the refusal (app.instagram_attachments)', 'SELECT a.id, a.upload_public_id, a.attachment_id, a.created_at FROM app.instagram_attachments a WHERE a.upload_public_id = $1 ORDER BY a.id', [ups[0].id]);
      const oldLeft = (after || []).filter((r) => String(r.attachment_id) === oldId);
      t.expect('The saved id is dropped (its app.instagram_attachments row deleted)', `old attachment_id ${oldId}: ${oldLeft.length ? 'still stored' : 'gone'} · rows of the file now: ${fmt(after, ['attachment_id'])} · attempt ${att?.[0]?.result_group}`, oldLeft.length === 0);
      t.step('Trigger again: a new upload before the messages call');
      const V = t.newUser({ tag: 'v' });
      const s2 = t.lastCallId();
      await trigger(t, auto, V);
      const dm = await waitDm(t, V, s2, 2 * MIN);
      // Lookup change (see above): the new upload is the B21 after the refused B11 and before the next B11 that
      // carries the file (her own message's retry, or V's send).
      const nextFile = refused ? t.calls({ code: 'B11', after: refused.id }).find((c) => !!attIdOf(c)) || null : null;
      const b21 = refused ? b21Of(t, refused.id).filter((c) => !nextFile || c.id < nextFile.id) : [];
      t.expect('The file is uploaded again (message_attachments) before the messages call', `B21 after the refused B11 ${refused ? `#${refused.id}` : '(none)'}: ${callText(b21)} · next B11 with the file: ${nextFile ? `#${nextFile.id} ${nextFile.status} ${attIdOf(nextFile)}${String(nextFile.user_id) === String(U.id) ? ' (her retry)' : String(nextFile.user_id) === String(V.id) ? " (V's send)" : ''}` : 'none'} · V's B11 ${dm ? `#${dm.id} ${attIdOf(dm)}` : 'none'}`, !!refused && !!nextFile && b21.some((c) => c.status === 200) && !!dm);
      t.note = 'Lookup change (14 Dec, for the user to judge): step 3 looks for the OLD attachment_id row being gone (meepzo-be retries the refused send at once and stores a new row for the same file); step 4 looks for a message_attachments call (B21) after the refused B11 and before the next B11 that carries the file (her retry or V\'s send).';
    },
  },
];
