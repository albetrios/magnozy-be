// The Mockgram accounts. Each one has its own world (posts, stories, test users, chats) in its
// own database file. One is active: the one the page shows and magnozy-be is connected to.
// The list lives in accounts.json next to this folder's .env.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomInt } from 'node:crypto';
import { join } from 'node:path';
import { ROOT } from './env.js';

const REG_PATH = join(ROOT, 'accounts.json');

/** The first account keeps the ids and the database file it always had. */
export const FIRST_ACCOUNT = {
  no: 0,
  username: 'fake.test.shop',
  name: 'Fake Test Shop',
  id: '8724123456789012',
  user_id: '17841400000000001',
  db: 'mockgram.db',
};

function digits(n) {
  let s = String(randomInt(1, 10));
  while (s.length < n) s += String(randomInt(0, 10));
  return s;
}

function titleCase(username) {
  return username
    .split(/[._]+/)
    .filter(Boolean)
    .map((w) => w.charAt(0).toUpperCase() + w.slice(1))
    .join(' ');
}

export function loadRegistry() {
  if (!existsSync(REG_PATH)) {
    const reg = { active: FIRST_ACCOUNT.username, accounts: [FIRST_ACCOUNT] };
    saveRegistry(reg);
    return reg;
  }
  const reg = JSON.parse(readFileSync(REG_PATH, 'utf8'));
  if (!reg.accounts.some((a) => a.username === reg.active)) reg.active = reg.accounts[0].username;
  return reg;
}

export function saveRegistry(reg) {
  writeFileSync(REG_PATH, `${JSON.stringify(reg, null, 2)}\n`);
}

export function activeAccount(reg) {
  return reg.accounts.find((a) => a.username === reg.active) || reg.accounts[0];
}

/** Checks a new username like Instagram does: 1–30 letters, digits, dots or underscores. */
export function cleanUsername(raw) {
  const u = String(raw || '').trim().replace(/^@/, '').toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/.test(u)) return null;
  return u;
}

/** Adds a new fake account with new ids and its own database file. */
export function addAccount(reg, username, name) {
  const no = Math.max(...reg.accounts.map((a) => a.no)) + 1;
  const acct = {
    no,
    username,
    name: String(name || '').trim() || titleCase(username),
    id: `8724${digits(12)}`, // app_user_id: /me "id", in call paths
    user_id: `178414${digits(11)}`, // instagram_user_id: /me "user_id", the webhook entry id
    db: `mockgram-${username.replace(/[^a-z0-9]+/g, '-')}.db`,
  };
  reg.accounts.push(acct);
  saveRegistry(reg);
  return acct;
}
