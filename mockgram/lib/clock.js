// Clock control for the FAKE only (case TB-39 and the time cases).
//
// IMPORTANT: magnozy-be uses its own real clock. Nothing here can move it. So a test for "the story is
// 25 hours old" or "the comment is 8 days old" does not move time forward; it makes the fake's things
// OLD instead:
//  - ageStory / agePost / ageComment move created_at back in the fake's own SQLite db, so every
//    Graph answer (timestamp fields) shows the old time to magnozy-be;
//  - ageUserWindow moves a person's last_message_at back (the fake's 24-hour window);
//  - webhooks get an old event time with the action option at_ms (see BRIEF "at_ms").
// Ages are counted back from the REAL time (Date.now()), because that is the time magnozy-be compares with.
//
// setOffset / advance move ctx.now() (the fake's clock) for NEW things the fake makes from then on
// (for example webhook times "in the future"). reset puts it back to real time. The offset lives in
// memory only: a restart of the fake resets it. Presets: 1h, 60m, 24h, 7d, 8d, 30d, and midnight (to one
// minute after the next local midnight of this computer).
//
// To make magnozy-be's OWN stored times of a person old (her 24-hour window, the one-opening-DM-a-day rule,
// run waits, the 7-day comment clock), use POST /test/magnozy/move-time (lib/magnozy-db.js, test database only).

const HOUR = 3_600_000;
const DAY = 86_400_000;

/** Ms from `now` to one minute after the next local midnight (this computer's time zone). */
export function msToAfterMidnight(now) {
  const d = new Date(now);
  const next = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1, 0, 1, 0, 0);
  return next.getTime() - d.getTime();
}

/**
 * Named steps for advance(): a number of ms, or a function (ctx) → ms.
 * 'midnight' moves the fake's clock to one minute after the next local midnight.
 */
export const CLOCK_PRESETS = {
  '1h': HOUR,
  '60m': HOUR,
  '24h': DAY,
  '7d': 7 * DAY,
  '8d': 8 * DAY,
  '30d': 30 * DAY,
  midnight: (ctx) => msToAfterMidnight(ctx.now()),
};

/** What the page and the routes show. */
export function clockState(ctx) {
  const now = ctx.now();
  return {
    offset_ms: ctx.clockOffset,
    offset_text: offsetText(ctx.clockOffset),
    fake_now: new Date(now).toISOString(),
    real_now: new Date().toISOString(),
    presets: Object.keys(CLOCK_PRESETS),
    note: 'Only the fake moves. magnozy-be keeps its real clock: use old event times (at_ms) and old media times (POST /test/age).',
  };
}

/** Sets the fake's clock to real time + ms. */
export function setOffset(ctx, ms) {
  const n = Number(ms);
  if (!Number.isFinite(n)) throw new Error('offset must be a number of ms');
  ctx.clockOffset = Math.round(n);
  return clockState(ctx);
}

/**
 * Moves the fake's clock forward (or back, with a minus) by ms or by a preset name
 * ('1h', '60m', '24h', '7d', '8d', '30d', 'midnight').
 */
export function advance(ctx, by) {
  const preset = typeof by === 'string' && Object.hasOwn(CLOCK_PRESETS, by) ? CLOCK_PRESETS[by] : undefined;
  const ms = typeof preset === 'function' ? preset(ctx) : preset !== undefined ? preset : Number(by);
  if (!Number.isFinite(ms)) throw new Error(`Unknown clock step "${by}". Use ms or one of ${Object.keys(CLOCK_PRESETS).join(', ')}.`);
  return setOffset(ctx, ctx.clockOffset + ms);
}

/** Back to real time. */
export function reset(ctx) {
  return setOffset(ctx, 0);
}

/** Moves one row's time column back so it is `ageMs` old (from real time). Returns the row, or throws. */
function ageRow(ctx, table, column, id, ageMs) {
  if (id == null || id === '') throw new Error(`Give the ${table} id.`);
  const n = Number(ageMs);
  if (!Number.isFinite(n) || n < 0) throw new Error('The age must be a number, 0 or more.');
  const at = Date.now() - Math.round(n);
  const r = ctx.db.prepare(`UPDATE ${table} SET ${column} = ? WHERE id = ?`).run(at, String(id));
  if (!r.changes) throw new Error(`No ${table.replace(/s$/, '')} ${id} in the fake.`);
  return { table, id: String(id), [column]: at, at_iso: new Date(at).toISOString(), age_hours: +(n / HOUR).toFixed(3) };
}

/** Makes a story `hours` old (a story is live for 24 hours). */
export const ageStory = (ctx, storyId, hours) => ageRow(ctx, 'stories', 'created_at', storyId, Number(hours) * HOUR);
/** Makes a post `days` old. */
export const agePost = (ctx, postId, days) => ageRow(ctx, 'posts', 'created_at', postId, Number(days) * DAY);
/** Makes a comment `hours` old (private reply allowed until 7 days − 30 min). */
export const ageComment = (ctx, commentId, hours) => ageRow(ctx, 'comments', 'created_at', commentId, Number(hours) * HOUR);
/** Makes a person's last message `hours` old (the fake's 24-hour window). */
export const ageUserWindow = (ctx, userId, hours) => ageRow(ctx, 'users', 'last_message_at', userId, Number(hours) * HOUR);

function offsetText(ms) {
  if (!ms) return 'real time';
  const sign = ms < 0 ? '−' : '+';
  let left = Math.abs(ms);
  const d = Math.floor(left / DAY);
  left -= d * DAY;
  const h = Math.floor(left / HOUR);
  left -= h * HOUR;
  const m = Math.round(left / 60_000);
  if (!d && !h && !m) return `${sign}<1 min`;
  return `${sign}${d ? `${d} d ` : ''}${h ? `${h} h ` : ''}${m ? `${m} min` : ''}`.trim();
}
