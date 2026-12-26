// Loaded (node --require) into every process of Mockgram's test copy: the server, the worker, the database step
// and the demo seed. It makes the repo's own `.env.local` invisible to them, so none of its values (your database,
// email, Sentry, Stripe, Meta keys …) can ever reach the test copy. The test copy gets all its settings from
// Mockgram's own mockgram/.run/app.env instead (lib/env.js → withAppEnv).
//
// Why not just override the values: magnozy-be's src/shared/config/load-env-files.ts loads `.env.local` without
// override and then deletes empty keys. A second load in the same process (the database step does that) would then
// bring back the real value of every key the test copy leaves empty. Hiding the file closes that gap.
//
// Only the repo's `.env.local` (the folder above mockgram/) is hidden; nothing else changes. The file itself is
// never read, changed or deleted.
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { syncBuiltinESMExports } = require('node:module');

const HIDDEN = path.resolve(__dirname, '..', '.env.local');
const isHidden = (p) => {
  try {
    if (typeof p === 'number') return false;
    const s = p instanceof URL ? p.pathname : String(p);
    return path.resolve(decodeURIComponent(s)) === HIDDEN;
  } catch {
    return false;
  }
};
const notFound = (p, syscall) => Object.assign(new Error(`ENOENT: no such file or directory, ${syscall} '${p}'`), { code: 'ENOENT', errno: -2, syscall, path: String(p) });

if (!globalThis.__mockgramEnvLocalHidden) {
  globalThis.__mockgramEnvLocalHidden = true;
  const { existsSync, readFileSync, statSync, accessSync } = fs;
  fs.existsSync = (p, ...rest) => (isHidden(p) ? false : existsSync(p, ...rest));
  fs.readFileSync = (p, ...rest) => {
    if (isHidden(p)) throw notFound(p, 'open');
    return readFileSync(p, ...rest);
  };
  fs.statSync = (p, ...rest) => {
    if (isHidden(p)) {
      if (rest[0] && rest[0].throwIfNoEntry === false) return undefined;
      throw notFound(p, 'stat');
    }
    return statSync(p, ...rest);
  };
  fs.accessSync = (p, ...rest) => {
    if (isHidden(p)) throw notFound(p, 'access');
    return accessSync(p, ...rest);
  };
  // `import { existsSync } from 'node:fs'` in ESM code (magnozy-be's) sees the same functions.
  syncBuiltinESMExports();
}
