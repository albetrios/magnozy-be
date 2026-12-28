'use strict';
// Preloaded into magnozy-be's API and worker:
//   NODE_OPTIONS='--require "<path>/mockgram/redirect.cjs"'
// start-app.js does this for you.
//
// magnozy-be has Meta's hosts fixed in its code and calls them with Node's fetch.
// This file wraps fetch: calls to graph.facebook.com (Meta's Graph API, used by magnozy-be now)
// go to the fake (http://localhost:4010) with the same path, query, headers and body.
// graph.instagram.com and api.instagram.com (the old Instagram Login hosts) are caught too, so a
// call to them can never reach the real internet either. Every other host goes out unchanged.
// magnozy-be's own code is not changed.
//
// Meta's file hosts (names ending .fbcdn.net, .fbsbx.com, .cdninstagram.com: DM photos, voice notes,
// videos, files) go to the fake's file CDN: https://<host>/<path>?<query> -> <fake>/cdn/<path>?<query>.

const TARGET = process.env.MOCKGRAM_URL || 'http://localhost:4010';
const HOSTS = new Set(['graph.facebook.com', 'graph.instagram.com', 'api.instagram.com']);
const CDN_SUFFIXES = ['.fbcdn.net', '.fbsbx.com', '.cdninstagram.com'];
const realFetch = globalThis.fetch;

/** The fake address for a call, or null when the host goes out unchanged. */
function targetFor(url) {
  if (HOSTS.has(url.hostname)) return new URL(url.pathname + url.search, TARGET);
  const host = url.hostname.toLowerCase();
  if (CDN_SUFFIXES.some((s) => host.endsWith(s))) return new URL(`/cdn${url.pathname}${url.search}`, TARGET);
  return null;
}

function readUrl(input) {
  try {
    if (typeof input === 'string' || input instanceof URL) return new URL(String(input));
    if (input && typeof input.url === 'string') return new URL(input.url);
  } catch {
    return null;
  }
  return null;
}

if (typeof realFetch === 'function' && !realFetch.__mockgram) {
  const patched = function fetch(input, init) {
    const url = readUrl(input);
    const target = url && targetFor(url);
    if (!target) return realFetch.call(this, input, init);
    if (typeof input === 'string' || input instanceof URL) {
      const headers = new Headers(init && init.headers);
      headers.set('x-original-host', url.hostname);
      return realFetch.call(this, target, { ...init, headers });
    }
    // A Request object: copy it onto the new address.
    const headers = new Headers(input.headers);
    headers.set('x-original-host', url.hostname);
    const copy = new Request(target, {
      method: input.method,
      headers,
      body: input.body,
      signal: input.signal,
      redirect: input.redirect,
      duplex: 'half',
    });
    return realFetch.call(this, copy, init);
  };
  patched.__mockgram = true;
  globalThis.fetch = patched;
  if (!process.env.MOCKGRAM_QUIET) {
    process.stderr.write(`[mockgram] redirect on: ${[...HOSTS].join(', ')}, *${CDN_SUFFIXES.join(', *')} -> ${TARGET} (pid ${process.pid})\n`);
  }
}
