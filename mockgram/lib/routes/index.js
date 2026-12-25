// All route plug-ins. Each one owns its own file, so many people can add routes without touching server.js.
import meta from './meta.js';
import events from './events.js';
import errors from './errors.js';
import bulkx from './bulkx.js';
import cases from './cases.js';
import raw from './raw.js';
import people from './people.js';

export const ROUTES = [meta, events, errors, bulkx, cases, raw, people];

/** Runs the plug-ins in order. Returns true when one of them answered. */
export async function runRoutes(api) {
  for (const r of ROUTES) {
    const out = await r(api);
    if (out === undefined) continue;
    if (out && out.__handled) return true;
    api.send(api.res, 200, out);
    return true;
  }
  return false;
}
