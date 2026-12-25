// Route plug-in "cases": the test cases API for the Tests page (/tests). Full docs: CASE-API.md.
//   GET  /test/cases                    every case of both lists + its definition (if any) + latest result
//   GET  /test/cases/state?since=SEQ    live progress (lanes, counts, results, call timeline after SEQ)
//   GET  /test/cases/stream             the same live progress as server-sent events (state, call, case, end)
//   GET  /test/cases/lanes              the lanes possible now (connected fake accounts)
//   POST /test/cases/run                { ids: [...] } | { group } | { all: true }, plus confirm, yes: [...]
//   POST /test/cases/stop
//   GET  /test/cases/report?id=&run=    one report (run = run id or file; none = latest)
//   GET  /test/cases/history?id=&n=     the last n runs of a case
//   POST /test/cases/manual             { id, result, note, steps, startedAt, endedAt?, userIds?, checks? }
//   GET  /test/cases/manual-guide?id=   the manual steps of a case
import { ActionError } from '../actions.js';
import { allLatest, history, isCaseId, readReport, RESULTS, saveManualResult } from '../case-report.js';
import { readCaseLists, SIGN_TEXT } from '../case-lists.js';
import { createCaseRunner } from '../case-runner.js';
import { loadCases } from '../cases/index.js';

let runner = null;
function getRunner(api) {
  if (!runner) runner = createCaseRunner({ env: api.env, worlds: api.worlds });
  return runner;
}

/** A case definition without its code, for the page. */
const defView = (d) => ({ id: d.id, list: d.list, group: d.group, title: d.title, lane: d.lane || 'any', needs: d.needs || [], blocked: d.blocked || null, file: d.file, timeoutMs: d.timeoutMs || null, manual: d.manual || null, auto: typeof d.run === 'function' && !d.blocked && !(d.needs || []).includes('manual') });

const needId = (url) => {
  const id = url.searchParams.get('id');
  if (!isCaseId(id)) throw new ActionError('Give a case id: ?id=TS-1', 400);
  return id;
};

export default async function routes(api) {
  const { m, p, url, body, req, res, send } = api;
  if (!p.startsWith('/test/cases')) return undefined;

  if (m === 'GET' && p === '/test/cases') {
    const { cases, errors } = await loadCases();
    const byId = new Map(cases.map((d) => [d.id, d]));
    const latest = allLatest();
    const listed = readCaseLists();
    const rows = listed.map((c) => ({
      id: c.id,
      list: c.list,
      group: c.group,
      groupName: c.groupName,
      title: c.title,
      sign: c.sign,
      signText: SIGN_TEXT[c.sign],
      statusText: c.statusText,
      fields: c.fields,
      def: byId.has(c.id) ? defView(byId.get(c.id)) : null,
      latest: latest[c.id] || null,
    }));
    // Definitions for ids that are not in the lists (should not happen; shown so nobody misses them).
    for (const d of cases) if (!listed.some((c) => c.id === d.id)) rows.push({ id: d.id, list: d.list, group: d.group, title: d.title, sign: 'check', signText: SIGN_TEXT.check, statusText: 'not in the .md lists', fields: {}, def: defView(d), latest: latest[d.id] || null });
    return { cases: rows, errors, total: rows.length, running: getRunner(api).isRunning() };
  }

  if (m === 'GET' && p === '/test/cases/state') return getRunner(api).state(Number(url.searchParams.get('since') || 0));

  if (m === 'GET' && p === '/test/cases/stream') {
    const r = getRunner(api);
    res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    const out = (event, data) => {
      if (!res.writableEnded) res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    out('state', r.state());
    let pending = null;
    const onState = () => {
      if (pending) return;
      pending = setTimeout(() => {
        pending = null;
        const s = r.state();
        out('state', { ...s, timeline: undefined });
      }, 500);
    };
    const onCall = (c) => out('call', c);
    const onCase = (c) => out('case', c);
    const onEnd = (s) => out('end', { ...s, timeline: undefined });
    r.on('state', onState);
    r.on('call', onCall);
    r.on('case', onCase);
    r.on('end', onEnd);
    const ping = setInterval(() => !res.writableEnded && res.write(': ping\n\n'), 20_000);
    req.on('close', () => {
      clearInterval(ping);
      clearTimeout(pending);
      r.off('state', onState);
      r.off('call', onCall);
      r.off('case', onCase);
      r.off('end', onEnd);
    });
    return { __handled: true };
  }

  if (m === 'GET' && p === '/test/cases/lanes') {
    const found = await getRunner(api).lanesNow();
    return { note: found.note, lanes: found.lanes.map((l) => ({ lane: l.lane, account: l.account, userId: l.userId, channelAccountId: l.channelAccountId })) };
  }

  if (m === 'POST' && p === '/test/cases/run') {
    try {
      return await getRunner(api).run({ ids: body.ids, group: body.group, all: body.all === true, confirm: body.confirm === true, yes: Array.isArray(body.yes) ? body.yes : [], big: body.big === true, maxLanes: body.max_lanes || body.maxLanes, maxBulkLanes: body.max_bulk_lanes || body.maxBulkLanes });
    } catch (error) {
      throw new ActionError(error.message, error.status || 400);
    }
  }

  if (m === 'POST' && p === '/test/cases/stop') return getRunner(api).stop();

  if (m === 'GET' && p === '/test/cases/report') {
    const r = readReport(needId(url), url.searchParams.get('run'));
    if (!r) throw new ActionError('No report for that case (or run) yet.', 404);
    return { report: r };
  }

  if (m === 'GET' && p === '/test/cases/history') {
    const n = Math.max(1, Math.min(500, Number(url.searchParams.get('n') || 20)));
    return { history: history(needId(url), n) };
  }

  if (m === 'GET' && p === '/test/cases/manual-guide') {
    const id = needId(url);
    const { cases } = await loadCases();
    const d = cases.find((c) => c.id === id);
    const listed = readCaseLists().find((c) => c.id === id);
    if (!d && !listed) throw new ActionError(`No case ${id}.`, 404);
    const steps = d?.manual?.steps || [
      ...(listed?.fields?.how ? [{ text: listed.fields.how.replace(/`/g, ''), expect: listed.fields.expect || '' }] : []),
      ...(!listed?.fields?.how && listed?.fields?.what ? [{ text: listed.fields.what, expect: listed.fields.expect || '' }] : []),
    ];
    // Bulk cases: the bulk form values for doing it by hand (manual.bulk, else the small run options).
    const bulk = d?.manual?.bulk || d?.options?.small || null;
    return { id, title: d?.title || listed?.title, steps, bulk, bigOptions: d?.options?.big || null, bigNote: d?.options?.bigNote || null, expect: listed?.fields?.expect || null, fromDefinition: !!d?.manual, account: api.w.acct.username };
  }

  if (m === 'POST' && p === '/test/cases/manual') {
    if (!isCaseId(body.id)) throw new ActionError('id: a case id (TS-1, TB-1, …).');
    if (!RESULTS.includes(body.result)) throw new ActionError(`result: ${RESULTS.join(', ')}.`);
    const listed = readCaseLists().find((c) => c.id === body.id);
    const w = api.w;
    try {
      const report = await saveManualResult(
        {
          id: body.id,
          result: body.result,
          note: body.note,
          steps: Array.isArray(body.steps) ? body.steps.map(String) : [],
          checks: Array.isArray(body.checks) ? body.checks : [],
          startedAt: body.startedAt,
          endedAt: body.endedAt,
          userIds: Array.isArray(body.userIds) ? body.userIds : [],
          account: w.acct.username,
          accountUserId: w.acct.user_id,
          title: listed?.title,
          list: listed?.list,
          group: listed?.group,
        },
        { db: w.ctx.db, env: api.env, withDb: body.db !== false },
      );
      return { report };
    } catch (error) {
      throw new ActionError(error.message, 400);
    }
  }

  return undefined;
}
