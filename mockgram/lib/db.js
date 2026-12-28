// The fake's own data: one SQLite file per fake account (mockgram.db for the first one),
// separate from magnozy-be. Uses Node's built-in node:sqlite, so nothing needs to be installed.
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { FIRST_ACCOUNT } from './accounts.js';
import { ROOT } from './env.js';

export const dbPathFor = (acct) => join(ROOT, acct.db);

const SCHEMA = `
CREATE TABLE IF NOT EXISTS account (
  id TEXT PRIMARY KEY,                 -- the old Instagram Login app_user_id (not used in calls any more)
  user_id TEXT NOT NULL,               -- the Instagram account id: in every call path and the webhook entry id
  username TEXT NOT NULL,
  name TEXT NOT NULL,
  account_type TEXT NOT NULL DEFAULT 'BUSINESS',
  biography TEXT,
  website TEXT,
  followers_count INTEGER NOT NULL DEFAULT 0,
  follows_count INTEGER NOT NULL DEFAULT 0,
  login_code TEXT,                     -- one-time code for B1 (the code exchange)
  login_code_used INTEGER NOT NULL DEFAULT 0,
  short_token TEXT,                    -- not used any more (Instagram Login)
  long_token TEXT,                     -- from B1; every /v27.0 call must carry it
  old_tokens TEXT NOT NULL DEFAULT '[]',
  token_ends_at INTEGER,
  webhooks_on INTEGER NOT NULL DEFAULT 0,  -- B4 sets 1, B5 sets 0
  app_removed INTEGER NOT NULL DEFAULT 0,  -- A3 / A4
  token_expires_in INTEGER NOT NULL DEFAULT 0,  -- 0: the token never ends (Meta's business login)
  subscribed_fields TEXT NOT NULL DEFAULT '[]', -- the webhook fields B4 turned on
  ice_breakers TEXT                    -- B15: the starter questions magnozy-be set (JSON)
);
CREATE TABLE IF NOT EXISTS posts (
  id TEXT PRIMARY KEY,
  caption TEXT NOT NULL,
  keyword TEXT,                        -- empty for a post with no keyword
  media_type TEXT NOT NULL,            -- IMAGE, VIDEO, CAROUSEL_ALBUM
  product_type TEXT NOT NULL,          -- FEED, REELS
  like_count INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS stories (
  id TEXT PRIMARY KEY,
  name TEXT,
  keyword TEXT,
  media_type TEXT NOT NULL,
  created_at INTEGER NOT NULL          -- a story ends 24 hours later
);
CREATE TABLE IF NOT EXISTS users (
  id TEXT PRIMARY KEY,                 -- IGSID, digits (scoped to this account, like Instagram)
  username TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  follows INTEGER NOT NULL DEFAULT 0,  -- the answer to B10's is_user_follow_business
  follower_count INTEGER NOT NULL DEFAULT 0,
  last_message_at INTEGER,             -- opens the 24-hour window for recipient.id
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS comments (
  id TEXT PRIMARY KEY,
  post_id TEXT NOT NULL,
  user_id TEXT,                        -- empty: our own reply
  parent_comment_id TEXT,
  text TEXT NOT NULL,
  private_reply_sent INTEGER NOT NULL DEFAULT 0,
  hidden INTEGER NOT NULL DEFAULT 0,   -- B20 hides a comment
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS messages (
  id TEXT PRIMARY KEY,                 -- mid
  user_id TEXT NOT NULL,               -- whose chat
  sender TEXT NOT NULL,                -- user or app
  kind TEXT NOT NULL,                  -- dm, story_reply, tap, email, phone, text, button, question, reaction, read, edit, delete
  text TEXT,
  buttons TEXT,                        -- JSON, from B11
  quick_replies TEXT,                  -- JSON, from B11
  comment_id TEXT,                     -- a private reply
  story_id TEXT,
  button_payload TEXT,
  status TEXT NOT NULL,                -- sent, failed
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS trips (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  label TEXT NOT NULL,
  user_id TEXT,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS calls (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  trip_id INTEGER,
  direction TEXT NOT NULL,             -- to_app (webhook) or from_app (API call)
  code TEXT NOT NULL,                  -- A1-A4, B1-B24
  method TEXT NOT NULL,
  path TEXT NOT NULL,
  summary TEXT,
  request TEXT,
  status INTEGER,
  response TEXT,
  checks TEXT NOT NULL DEFAULT '[]',   -- [{ok, text}]
  ms INTEGER,
  created_at INTEGER NOT NULL,
  user_id TEXT                         -- which test user the call was for (bulk timelines)
);
CREATE TABLE IF NOT EXISTS switches (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  error TEXT NOT NULL,
  target TEXT NOT NULL,                -- any, webhook, B1 ... B24
  times_left INTEGER NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS counters (name TEXT PRIMARY KEY, value INTEGER NOT NULL);
-- B21: files magnozy-be uploaded for a DM (image, audio, file), by attachment_id.
CREATE TABLE IF NOT EXISTS attachments (id TEXT PRIMARY KEY, type TEXT NOT NULL, url TEXT, created_at INTEGER NOT NULL);
-- Bulk test groups: one fake post and one magnozy-be automation per keyword and mix of steps.
-- Kept on Reset (like the counters), so the same automation is used again with a new post.
CREATE TABLE IF NOT EXISTS bulk_groups (keyword TEXT NOT NULL, code TEXT NOT NULL, post_id TEXT, automation_id TEXT, created_at INTEGER NOT NULL, PRIMARY KEY (keyword, code));
-- Lives on air (POST /test/live). Live comments use the live id as their post_id.
CREATE TABLE IF NOT EXISTS lives (id TEXT PRIMARY KEY, title TEXT, status TEXT NOT NULL, started_at INTEGER NOT NULL, ended_at INTEGER);
-- Fake ads on a post (POST /test/ads), for ad comments and ad DMs.
CREATE TABLE IF NOT EXISTS ads (id TEXT PRIMARY KEY, post_id TEXT NOT NULL, name TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'ACTIVE', created_at INTEGER NOT NULL);
-- @mentions of the account in a user's caption or comment, read back by magnozy-be (mentioned_media / mentioned_comment).
CREATE TABLE IF NOT EXISTS mentions (media_id TEXT NOT NULL, comment_id TEXT, user_id TEXT, kind TEXT NOT NULL, text TEXT, media_type TEXT NOT NULL DEFAULT 'IMAGE', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS idx_calls_trip ON calls (trip_id, id);
CREATE INDEX IF NOT EXISTS idx_comments_post ON comments (post_id, created_at);
CREATE INDEX IF NOT EXISTS idx_messages_user ON messages (user_id, created_at);
CREATE INDEX IF NOT EXISTS idx_users_username ON users (username);
`;

const SEED_POSTS = [
  { caption: 'Free styling guide. Comment GUIDE and we will send it', keyword: 'guide', media_type: 'IMAGE', product_type: 'FEED', like_count: 340 },
  { caption: 'New catalog is out. Comment CATALOG', keyword: 'catalog', media_type: 'VIDEO', product_type: 'REELS', like_count: 98 },
  { caption: 'Winter lookbook. Comment LOOKBOOK', keyword: 'lookbook', media_type: 'CAROUSEL_ALBUM', product_type: 'FEED', like_count: 512 },
];
const SEED_STORIES = [
  { name: 'Diwali sale', keyword: 'sale', media_type: 'IMAGE' },
  { name: 'New mugs', keyword: 'mugs', media_type: 'VIDEO' },
];
const SEED_USERS = [
  'riya.paints', 'mehul.oxx', 'tara.bakes', 'anvi__q', 'zr.kavya_09', 'the_bluedoor22', 'k3shav.t', 'ishan_47',
  'noorie.k', 'devv_xo', 'juhi.writes', 'om.prakriti', 'lavanya_m88', 'arnav.clicks', 'sia.loves.tea', 'roh4n.g',
  'meera_handmade', 'yash.on.wheels', 'pihu__07', 'kabir.sketch', 'aanya.home', 'vivaan_22x', 'diya.reads', 'samar.k_photo',
];
const FOLLOWERS = new Set(['mehul.oxx', 'juhi.writes', 'kabir.sketch', 'diya.reads']);

/* Id prefixes. The first account (no 0) keeps the ids it always had; every other account gets its own
   range, because Instagram never shares a media id or a user id (IGSID) between two business accounts. */
const p2 = (n) => String(n).padStart(2, '0');
const PREFIX = {
  post: (n) => (n ? `18030${p2(n)}000` : '1803000000'),
  story: (n) => (n ? `17900${p2(n)}000` : '1790000000'),
  comment: (n) => (n ? `178658${p2(n)}00` : '1786580000'),
  reply: (n) => (n ? `178734${p2(n)}00` : '1787344000'),
  live: (n) => (n ? `18060${p2(n)}000` : '1806000000'),
  mention: (n) => (n ? `18050${p2(n)}000` : '1805000000'),
  ad: (n) => (n ? `120210${p2(n)}0000` : '12021000000000'),
};
const pad = (prefix, n, len = 17) => prefix + String(n).padStart(len - prefix.length, '0');
const userId = (n, i) => String(7311000000000000n + BigInt(n) * 1000000000n + BigInt(i));

function titleCase(username) {
  const base = username.replace(/[._\d]+/g, ' ').trim().split(' ')[0] || username;
  return base.charAt(0).toUpperCase() + base.slice(1);
}

export function openDb(acct = FIRST_ACCOUNT) {
  const db = new DatabaseSync(dbPathFor(acct));
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 3000;');
  db.exec(SCHEMA);
  // Older files miss some columns: add them.
  const addColumn = (table, column, type) => {
    if (!db.prepare(`PRAGMA table_info(${table})`).all().some((c) => c.name === column)) db.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  };
  addColumn('calls', 'user_id', 'TEXT');
  addColumn('account', 'subscribed_fields', "TEXT NOT NULL DEFAULT '[]'");
  addColumn('account', 'ice_breakers', 'TEXT');
  addColumn('comments', 'hidden', 'INTEGER NOT NULL DEFAULT 0');
  addColumn('comments', 'deleted', 'INTEGER NOT NULL DEFAULT 0'); // comment_delete: gone from Graph answers
  addColumn('comments', 'edited_at', 'INTEGER'); // comment_edit
  addColumn('comments', 'ad_id', 'TEXT'); // ad_comment
  addColumn('messages', 'media_url', 'TEXT'); // a file, story mention or shared post link
  addColumn('switches', 'user_id', 'TEXT'); // an error switch for one fake user only (null = every call)
  addColumn('messages', 'extra', 'TEXT'); // JSON: referral, quick reply, etc.
  // Meta's business login gives a token that never ends; the old Instagram Login default was 60 days.
  if (!db.prepare("SELECT 1 FROM counters WHERE name = 'meta_login_v1'").get()) {
    db.exec('UPDATE account SET token_expires_in = 0, token_ends_at = NULL');
    db.prepare("INSERT INTO counters (name, value) VALUES ('meta_login_v1', 1)").run();
  }
  db.exec('CREATE INDEX IF NOT EXISTS idx_calls_user ON calls (user_id, id)');
  // Overnight bulk run 5 Dec: TB-48's team check reads every account's B11 calls in a time window; without this index
  // it scanned ~1.7 GB on the server's loop and froze the fake ~16 s (lost requests, magnozy-be send timeouts).
  db.exec('CREATE INDEX IF NOT EXISTS idx_calls_code_time ON calls (code, created_at)');
  // F16 (5 Dec): t.calls({ code }) in a case (case-runner.js) reads only that code's calls since the case start, not
  // every call (SELECT * + JSON.parse of thousands of rows on the loop, every 1.5 s in waitDms).
  db.exec('CREATE INDEX IF NOT EXISTS idx_calls_code_id ON calls (code, id)');
  // F16: t.messages() without a user (every t.waitFor look) read the whole messages table (no index on the time).
  db.exec('CREATE INDEX IF NOT EXISTS idx_messages_time ON messages (created_at)');
  // F16: GET /test/state reads the users newest first in pages (server.js stateUsersJson): one index range per page.
  db.exec('CREATE INDEX IF NOT EXISTS idx_users_created ON users (created_at DESC, id)');
  seedIfEmpty(db, acct);
  raiseIdFloors(db);
  return db;
}

/**
 * One time only: moves the id counters past every id an older version of the fake gave out,
 * because that version restarted them on each reset.
 */
function raiseIdFloors(db) {
  if (db.prepare("SELECT 1 FROM counters WHERE name = 'floors_v1'").get()) return;
  const floors = { comment: 100000, reply: 100000, mid: 100000, user: 100000, post: 1000, story: 1000 };
  const up = db.prepare('INSERT INTO counters (name, value) VALUES (?, ?) ON CONFLICT(name) DO UPDATE SET value = MAX(value, excluded.value)');
  for (const [name, value] of Object.entries(floors)) up.run(name, value);
  db.prepare("INSERT INTO counters (name, value) VALUES ('floors_v1', 1)").run();
}

function tx(db, fn) {
  db.exec('BEGIN');
  try {
    fn();
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}

/** Adds the seed only when the account table is empty, in one transaction. */
export function seedIfEmpty(db, acct = FIRST_ACCOUNT) {
  const has = db.prepare('SELECT COUNT(*) AS n FROM account').get().n;
  if (has > 0) return false;
  const now = Date.now();
  const n = acct.no || 0;
  tx(db, () => {
    db.prepare(
      `INSERT INTO account (id, user_id, username, name, account_type, biography, website, followers_count, follows_count)
       VALUES (?, ?, ?, ?, 'BUSINESS', 'Handmade things, shipped weekly.', 'https://example.com/shop', 1204, 87)`,
    ).run(acct.id, acct.user_id, acct.username, acct.name);
    const post = db.prepare('INSERT INTO posts (id, caption, keyword, media_type, product_type, like_count, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)');
    SEED_POSTS.forEach((p, i) => post.run(pad(PREFIX.post(n), i + 1), p.caption, p.keyword, p.media_type, p.product_type, p.like_count, now - (3 - i) * 86_400_000));
    const story = db.prepare('INSERT INTO stories (id, name, keyword, media_type, created_at) VALUES (?, ?, ?, ?, ?)');
    SEED_STORIES.forEach((s, i) => story.run(pad(PREFIX.story(n), i + 1), s.name, s.keyword, s.media_type, now - i * 60_000));
    const user = db.prepare('INSERT INTO users (id, username, name, follows, follower_count, created_at) VALUES (?, ?, ?, ?, ?, ?)');
    SEED_USERS.forEach((u, i) => user.run(userId(n, i + 1), u, titleCase(u), FOLLOWERS.has(u) ? 1 : 0, 120 + i * 37, now));
    const counter = db.prepare('INSERT OR IGNORE INTO counters (name, value) VALUES (?, ?)');
    counter.run('acct_no', n);
    counter.run('post', SEED_POSTS.length);
    counter.run('story', SEED_STORIES.length);
    counter.run('user', SEED_USERS.length);
    counter.run('comment', 0);
    counter.run('reply', 0);
    counter.run('mid', 0);
  });
  return true;
}

/**
 * Empties every table and adds the seed again.
 * Keeps the webhook subscription, like real Instagram: magnozy-be does not turn webhooks on again (B4)
 * when it thinks they are already on, so dropping it here would stop every event after a reset.
 */
export function resetDb(db, acct = FIRST_ACCOUNT) {
  const before = db.prepare('SELECT webhooks_on, app_removed, subscribed_fields FROM account LIMIT 1').get();
  tx(db, () => {
    // The id counters stay: real Instagram never gives an id twice, and magnozy-be skips an event
    // whose id it has seen before (it would look like a repeat delivery).
    for (const t of ['account', 'posts', 'stories', 'users', 'comments', 'messages', 'trips', 'calls', 'switches', 'attachments', 'lives', 'ads', 'mentions']) {
      db.exec(`DELETE FROM ${t}`);
    }
    db.exec("DELETE FROM sqlite_sequence WHERE name IN ('trips','calls','switches')");
  });
  seedIfEmpty(db, acct);
  if (before && before.webhooks_on && !before.app_removed) db.prepare('UPDATE account SET webhooks_on = 1, subscribed_fields = ?').run(before.subscribed_fields || '[]');
}

function next(db, name) {
  db.prepare('INSERT INTO counters (name, value) VALUES (?, 1) ON CONFLICT(name) DO UPDATE SET value = value + 1').run(name);
  return db.prepare('SELECT value FROM counters WHERE name = ?').get(name).value;
}
const acctNo = (db) => (db.prepare("SELECT value FROM counters WHERE name = 'acct_no'").get() || {}).value || 0;

/** New ids in Instagram's style: digits for objects, a long text for message ids. */
export const ids = {
  post: (db) => pad(PREFIX.post(acctNo(db)), next(db, 'post')),
  story: (db) => pad(PREFIX.story(acctNo(db)), next(db, 'story')),
  user: (db) => userId(acctNo(db), next(db, 'user')),
  comment: (db) => pad(PREFIX.comment(acctNo(db)), next(db, 'comment')),
  reply: (db) => pad(PREFIX.reply(acctNo(db)), next(db, 'reply')),
  live: (db) => pad(PREFIX.live(acctNo(db)), next(db, 'live')),
  /** A post of another person (a mention in their caption or comment). */
  mention: (db) => pad(PREFIX.mention(acctNo(db)), next(db, 'mention')),
  ad: (db) => pad(PREFIX.ad(acctNo(db)), next(db, 'ad'), 18),
  attachment: (db) => String(1580000000000000 + acctNo(db) * 1000000000 + next(db, 'attachment')),
  mid: (db) => {
    const n = acctNo(db);
    return `aWdfZAG1faXRlbToxOklHTWVzc2FnZA${n ? `N${n}` : ''}${next(db, 'mid').toString(36).toUpperCase().padStart(6, '0')}`;
  },
};
