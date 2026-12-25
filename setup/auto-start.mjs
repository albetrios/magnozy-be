#!/usr/bin/env node
// Starts the Mockgram test kit by itself when Claude opens this folder: on a Mac and in a cloud
// session, the same way. Claude Code runs it from .claude/settings.json (SessionStart hook).
//
// It returns at once. The start itself (bash setup/start.sh) goes on in the background and writes
// its log to .run/logs/start.log. The first start takes about 5–10 minutes (it downloads both apps).
// When the kit already runs, or a start already runs, it starts nothing.
//
// What it prints goes to Claude, so Claude knows the kit is starting and where to look.
// Off switch: KIT_AUTOSTART=0 (then nothing starts; start it yourself with: bash setup/start.sh).
import { spawn } from 'node:child_process';
import { mkdirSync, openSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const KIT = dirname(dirname(fileURLToPath(import.meta.url)));
const RUN = join(KIT, '.run');
const say = (s) => process.stdout.write(`${s}\n`);

// Claude Code also sends a small JSON on stdin. It is not needed here, so it is not read
// (reading would wait for the end of the input).
const place = process.platform === 'darwin' ? 'Mac' : process.platform === 'linux' ? 'cloud session' : '';
if (!place) process.exit(0); // the kit runs on a Mac or in a cloud session (Linux) only

if (process.env.KIT_AUTOSTART === '0') {
  say('Mockgram test kit: auto-start is off (KIT_AUTOSTART=0). Start it with: bash setup/start.sh');
  process.exit(0);
}

const pidIn = (file) => {
  try {
    return Number(readFileSync(file, 'utf8').trim()) || 0;
  } catch {
    return 0;
  }
};
const alive = (pid) => {
  if (!pid) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === 'EPERM';
  }
};

const startPid = pidIn(join(RUN, 'start.lock', 'pid'));
if (alive(startPid)) {
  say(`Mockgram test kit: a start already runs (pid ${startPid}). Log: .run/logs/start.log. Check: bash setup/start.sh status`);
  process.exit(0);
}
const parts = ['files', 'fake', 'testcopy', 'website'];
if (parts.every((name) => alive(pidIn(join(RUN, `${name}.pid`))))) {
  say('Mockgram test kit already runs on this machine. Check: bash setup/start.sh status');
  process.exit(0);
}

mkdirSync(join(RUN, 'logs'), { recursive: true });
const log = openSync(join(RUN, 'logs', 'start.log'), 'a');
const child = spawn('bash', [join(KIT, 'setup', 'start.sh'), 'start'], {
  cwd: KIT,
  detached: true, // its own process group: it keeps running after this hook ends
  stdio: ['ignore', log, log],
  env: { ...process.env, KIT_STARTED_BY: 'auto-start' },
});
child.unref();

say(
  [
    `Mockgram test kit is starting by itself in the background on this ${place} (pid ${child.pid}).`,
    'It downloads the newest main of magnozy-be and magnozy-fe, starts Docker (Postgres + Redis), Mockgram,',
    'the fake file store, the magnozy-be test copy (server + worker) and the website, then connects the',
    'Mockgram account and makes the base automations. The first start takes about 5–10 minutes.',
    'Log: .run/logs/start.log (it ends with "READY" when all is done). Check: bash setup/start.sh status',
  ].join('\n'),
);
