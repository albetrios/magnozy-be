// TB-61: Redis "down" for 1–2 minutes, for the TEST copy of meepzo-be only.
//
// Why not `docker pause` or `CLIENT PAUSE`: the real meepzo-be (port 3000) uses the SAME Redis.
// Pausing Redis itself would stop the real one too. So this script puts a small TCP relay in front
// of Redis, and only the test copy talks to Redis through it. Pausing the relay pauses Redis for the
// test copy alone.
//
// Steps (each one needs the user's yes; this script never starts or stops meepzo-be):
//   1. node mockgram/tools/system/tb61-redis-pause.mjs relay --yes-i-asked-the-user
//        starts the relay on 127.0.0.1:16379 → the Redis in meepzo-be's .env.local (read only), and prints
//        the REDIS_URL to use. Leave it running.
//   2. The user restarts the test copy through the relay (start-meepzo.js passes shell values on, and
//      meepzo-be lets shell values win over .env.local):
//        REDIS_URL=<printed> REDIS_BULLMQ_URL=<printed> node mockgram/start-meepzo.js
//   3. During a bulk run:
//        node mockgram/tools/system/tb61-redis-pause.mjs pause --sec 90 --yes-i-asked-the-user [--mode down|freeze]
//      down   = every relay connection is closed and new ones are refused (Redis "gone"),
//      freeze = connections stay open but no bytes move (Redis "hangs").
//      It first checks that every process connected to the relay is the test copy (its Redis key prefix);
//      if anything else is connected (like the real meepzo-be), it refuses.
//   4. node mockgram/tools/system/tb61-redis-pause.mjs state      (read only: is it paused, who is connected)
// Options: --port 16379 (relay port; the control port is the next one), --target host:port (default: from .env.local).
import http from 'node:http';
import net from 'node:net';
import { join } from 'node:path';
import { MEEPZO_DIR, YES, die, envOf, planOrStop, readEnvFile, sh, testPlaces } from './common.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'help';
const opt = (name, def) => {
  const i = argv.indexOf(`--${name}`);
  return i >= 0 && argv[i + 1] != null ? argv[i + 1] : def;
};
const PORT = Number(opt('port', 16379));
const CONTROL = PORT + 1;
if (!(PORT > 1024 && PORT < 65000) || PORT === 6379) die('--port: a free port above 1024, not 6379.');

/** The real Redis address from meepzo-be's .env.local (read only), or --target. */
function target() {
  const t = opt('target', null);
  if (t) {
    const [host, port] = t.split(':');
    return { host, port: Number(port || 6379), url: null };
  }
  const url = readEnvFile(join(MEEPZO_DIR, '.env.local')).REDIS_URL || 'redis://localhost:6379';
  const u = new URL(url);
  return { host: u.hostname || 'localhost', port: Number(u.port || 6379), url };
}
/** The test copy's REDIS_URL through the relay: the same URL (same login), host and port changed. Password masked for the screen. */
function relayUrl(t, mask = true) {
  if (!t.url) return `redis://127.0.0.1:${PORT}`;
  const u = new URL(t.url);
  u.hostname = '127.0.0.1';
  u.port = String(PORT);
  if (mask && u.password) u.password = '***';
  return u.toString();
}

async function control(method, path) {
  try {
    const r = await fetch(`http://127.0.0.1:${CONTROL}${path}`, { method, signal: AbortSignal.timeout(3000) });
    return await r.json();
  } catch (e) {
    return { error: `the relay is not running on ${PORT} (start it with: relay ${YES})` };
  }
}

/** Pids connected to the relay port (not the relay itself), from lsof (read only). */
function relayClients(relayPid) {
  const r = sh('lsof', ['-nP', `-iTCP:${PORT}`, '-sTCP:ESTABLISHED', '-Fp']);
  const pids = new Set(
    r.out
      .split('\n')
      .filter((l) => l.startsWith('p'))
      .map((l) => Number(l.slice(1)))
      .filter((p) => p && p !== relayPid),
  );
  return [...pids];
}

if (cmd === 'relay') {
  const t = target();
  const places = testPlaces();
  planOrStop('TB-61 · Redis relay for the test copy', [
    `Listen on 127.0.0.1:${PORT}, pass every byte to the real Redis at ${t.host}:${t.port}. Control on 127.0.0.1:${CONTROL} (pause, state).`,
    'This changes nothing by itself: only a process told to use the relay goes through it.',
    `Then the user restarts the test copy with REDIS_URL and REDIS_BULLMQ_URL = ${relayUrl(t)} (same login as .env.local; host and port changed).`,
    `Never point the real meepzo-be (port 3000) at the relay. "pause" refuses when a process without the test prefix "${places.prefix}" is connected.`,
    'Risk: while paused, the test copy cannot use Redis (queues, locks, rate limits); the real meepzo-be is not affected because it talks to Redis directly.',
  ], argv);
  const conns = new Set();
  let pausedUntil = 0;
  let mode = null;
  let resumeTimer = null;
  const isPaused = () => Date.now() < pausedUntil;
  const relay = net.createServer((client) => {
    if (isPaused() && mode === 'down') return client.destroy();
    const up = net.connect(t.port, t.host);
    const pair = { client, up };
    conns.add(pair);
    client.pipe(up);
    up.pipe(client);
    if (isPaused() && mode === 'freeze') {
      client.pause();
      up.pause();
    }
    const close = () => {
      conns.delete(pair);
      client.destroy();
      up.destroy();
    };
    client.on('error', close).on('close', close);
    up.on('error', close).on('close', close);
  });
  const resume = () => {
    pausedUntil = 0;
    console.log(`${new Date().toISOString()} resumed (${mode})`);
    if (mode === 'freeze')
      for (const p of conns) {
        p.client.resume();
        p.up.resume();
      }
    mode = null;
  };
  const ctl = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const out = (b) => {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(b));
    };
    if (req.method === 'POST' && url.pathname === '/pause') {
      const sec = Math.max(1, Math.min(600, Number(url.searchParams.get('sec')) || 90));
      mode = url.searchParams.get('mode') === 'freeze' ? 'freeze' : 'down';
      pausedUntil = Date.now() + sec * 1000;
      for (const p of [...conns]) {
        if (mode === 'down') {
          p.client.destroy();
          p.up.destroy();
          conns.delete(p);
        } else {
          p.client.pause();
          p.up.pause();
        }
      }
      clearTimeout(resumeTimer);
      resumeTimer = setTimeout(resume, sec * 1000);
      console.log(`${new Date().toISOString()} paused for ${sec} s (${mode})`);
      return out({ paused: true, sec, mode, until: pausedUntil });
    }
    if (req.method === 'POST' && url.pathname === '/resume') {
      clearTimeout(resumeTimer);
      resume();
      return out({ paused: false });
    }
    return out({ pid: process.pid, paused: isPaused(), mode, until: pausedUntil || null, connections: conns.size, target: `${t.host}:${t.port}` });
  });
  relay.listen(PORT, '127.0.0.1', () => console.log(`Relay on 127.0.0.1:${PORT} → ${t.host}:${t.port}. Control on 127.0.0.1:${CONTROL}. Ctrl+C stops it.`));
  ctl.listen(CONTROL, '127.0.0.1');
  console.log(`Test copy REDIS_URL / REDIS_BULLMQ_URL: ${relayUrl(t)}  (use the password from meepzo-be's .env.local where *** is)`);
} else if (cmd === 'pause') {
  const sec = Math.max(1, Math.min(600, Number(opt('sec', 90))));
  const mode = opt('mode', 'down') === 'freeze' ? 'freeze' : 'down';
  const places = testPlaces();
  planOrStop(`TB-61 · pause Redis for the test copy for ${sec} s (${mode})`, [
    `Asks the relay on 127.0.0.1:${PORT} to ${mode === 'down' ? 'close every connection and refuse new ones' : 'stop moving bytes'} for ${sec} s, then go back to normal.`,
    `First checks every process connected to the relay has the test Redis prefix "${places.prefix}"; refuses otherwise.`,
    'Expect (TB-61): meepzo-be still saves webhooks (or answers 503 so Meta sends again); the every-minute job picks the events up later.',
  ], argv);
  const st = await control('GET', '/state');
  if (st.error) die(st.error);
  const clients = relayClients(st.pid);
  if (!clients.length) die('No process is connected to the relay. Is the test copy started with REDIS_URL pointing at it? Nothing was paused.');
  const bad = clients.filter((pid) => envOf(pid).REDIS_KEY_PREFIX !== places.prefix);
  if (bad.length) die(`These processes use the relay but are not the test copy: ${bad.join(', ')}. Refusing.`);
  const r = await control('POST', `/pause?sec=${sec}&mode=${mode}`);
  console.log(r.error ? r.error : `Paused for ${sec} s (${mode}). Clients: ${clients.join(', ')}. It resumes by itself.`);
} else if (cmd === 'resume') {
  planOrStop('TB-61 · resume the relay now', ['Ends a pause early.'], argv);
  console.log(JSON.stringify(await control('POST', '/resume')));
} else if (cmd === 'state') {
  const st = await control('GET', '/state');
  console.log(JSON.stringify(st.error ? st : { ...st, clients: relayClients(st.pid) }, null, 2));
} else {
  console.log('Use: tb61-redis-pause.mjs relay | pause --sec 90 [--mode down|freeze] | resume | state   (add --yes-i-asked-the-user to act)');
  console.log('Read the top of this file and tools/system/README.md first.');
}
