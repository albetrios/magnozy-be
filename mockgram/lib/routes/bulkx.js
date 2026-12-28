// Route plug-in "bulkx": the bulk test's more options. Return undefined when the request is not for this plug-in.
// api = { req, res, url, m, p, body, raw, w, ctx, bulk, db, env, send, worlds }
//   GET  /test/bulk/options-catalog   every more option with its default, limits, CLI flag and one line of help
//   POST /test/bulk/more-check        checks the more options of a bulk body (same check as the start) and gives notes
import { BEHAVIOURS, FILE_KINDS, MORE_CATALOG, MORE_GROUPS, NOISE_KEYS, TRIGGER_TYPES, TRIGGERS, baseSpeed, moreNotes, parseMore } from '../bulk.js';
import { UNTESTED_TRIGGERS } from '../magnozy.js';

export default async function routes(api) {
  const { m, p, body } = api;
  if (m === 'GET' && p === '/test/bulk/options-catalog') {
    return {
      groups: Object.entries(MORE_GROUPS).map(([key, label]) => ({ key, label, options: MORE_CATALOG.filter((o) => o.group === key) })),
      options: MORE_CATALOG,
      behaviours: BEHAVIOURS,
      triggers: TRIGGERS.map((t) => ({ key: t, magnozyTrigger: TRIGGER_TYPES[t], canGoLive: !UNTESTED_TRIGGERS.includes(TRIGGER_TYPES[t]) })),
      noise: NOISE_KEYS,
      fileKinds: FILE_KINDS,
      how: 'Send them in the bulk start body as more: { reuse: { percent: 10 }, mix: { never_tap: 5 }, … }. Every option left out keeps its default; all off = the same run as before.',
    };
  }
  if (m === 'POST' && p === '/test/bulk/more-check') {
    const more = parseMore(body, { perSecond: baseSpeed(body) });
    return { more, notes: moreNotes(more) };
  }
  return undefined;
}
