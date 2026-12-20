import { promises as fs } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

/**
 * Regression guard for the one time authority (fix-worker-clock-drift).
 *
 * Postgres is the only source of truth, so it is the only clock too. A hosted machine's clock
 * drifts (Railway: about 1.3 s a day from each deploy) and can jump; when the worker's clock passed
 * 2 s from Postgres's, every DM stopped for 13 hours (Dec 2026). Every time the app domain and the
 * queue runtime compare with — or write next to — a stored time is therefore read from the clock
 * anchored to Postgres's: `serverNow()` / `serverDate()` from
 * `src/shared/utils/infrastructure/server-clock.util.ts`, never `Date.now()` / `new Date()`.
 *
 * The scan is source text (like no-nodeenv-branching), so a new raw read fails the global suite and
 * pre-commit, not production. `new Date(value)` (parsing or building a date from a value) is fine;
 * only the no-argument forms read the machine clock. Durations measured inside one call may use
 * `performance.now()`.
 */
describe('Global: time is read from the Postgres-anchored clock (fix-worker-clock-drift)', () => {
  const ROOTS = ['src/domains/app', 'src/infrastructure/queue'] as const;

  // The two files that MUST read the machine clocks: the anchor itself (its fallback before the first
  // reading) and the watch that measures the machine clock against Postgres's.
  const ALLOWLIST = new Set<string>([
    'src/shared/utils/infrastructure/server-clock.util.ts',
    'src/infrastructure/queue/worker-runtime/worker-clock-watch.ts',
  ]);

  const RAW_CLOCK_READ = /\bDate\.now\(\)|\bnew Date\(\)/;

  function isCommentLine(line: string): boolean {
    const trimmed = line.trim();
    return trimmed.startsWith('//') || trimmed.startsWith('*') || trimmed.startsWith('/*');
  }

  function isTestOrSeedFile(path: string): boolean {
    return (
      path.includes('/__tests__/') ||
      path.endsWith('.test.ts') ||
      path.includes('/seed/') ||
      path.endsWith('.faker.ts')
    );
  }

  async function* walkTypeScriptFiles(directory: string): AsyncGenerator<string> {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const entryPath = join(directory, entry.name);
      if (entry.isDirectory()) {
        yield* walkTypeScriptFiles(entryPath);
      } else if (entry.name.endsWith('.ts') && !entry.name.endsWith('.d.ts')) {
        yield entryPath;
      }
    }
  }

  it('no Date.now() / new Date() in the app domain or the queue runtime outside the clock itself', async () => {
    const violations: string[] = [];
    for (const root of ROOTS) {
      for await (const path of walkTypeScriptFiles(root)) {
        if (ALLOWLIST.has(path) || isTestOrSeedFile(path)) continue;
        const lines = (await fs.readFile(path, 'utf8')).split('\n');
        lines.forEach((line, index) => {
          if (!isCommentLine(line) && RAW_CLOCK_READ.test(line)) {
            violations.push(`${path}:${index + 1}: ${line.trim()}`);
          }
        });
      }
    }
    expect(
      violations,
      'Read time with serverNow() / serverDate() (src/shared/utils/infrastructure/server-clock.util.ts) — the clock anchored to Postgres. See docs/reference/runtime/queue-and-worker-rules.md › Time.',
    ).toEqual([]);
  });

  it('the anchored clock and its watch exist where the allowlist names them', async () => {
    for (const path of ALLOWLIST) {
      await expect(fs.access(path)).resolves.toBeUndefined();
    }
  });
});
