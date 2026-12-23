import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

/**
 * What a migration raises with `RAISE NOTICE` — a data fix's row counts before and after — reaches
 * the migration log: `pg` drops a notice nobody listens for. A dry run of one file in a folder of
 * its own, against this worker's test database; nothing is recorded or kept.
 */
// Skipped under `pnpm test:rls-role`: the runner writes the migrator's ledger, which the application
// role may not.
const runAsApplicationBehaviour = !process.env.TEST_DATABASE_ROLE;

describe.runIf(runAsApplicationBehaviour)('Integration: migration notices', () => {
  let folder: string;

  beforeEach(() => {
    folder = mkdtempSync(join(tmpdir(), 'migration-notices-'));
    mkdirSync(join(folder, 'migrations'));
  });

  afterEach(() => {
    rmSync(folder, { recursive: true, force: true });
  });

  it("logs a file's RAISE NOTICE", () => {
    writeFileSync(
      join(folder, 'migrations', '20990101000000_notice_probe.sql'),
      `DO $$ BEGIN RAISE NOTICE 'rows before: %', 14; END $$;`,
    );

    const output = execFileSync(
      resolve(process.cwd(), 'node_modules/.bin/tsx'),
      [resolve(process.cwd(), 'src/infrastructure/database/migration/migrate.ts'), '--dry-run'],
      {
        cwd: folder,
        encoding: 'utf8',
        env: {
          ...process.env,
          // `local` keeps the worker's own URL: a machine's settings only fill what is missing.
          NODE_ENV: 'local',
          LOG_LEVEL: 'info',
          // The assertion reads the structured line; CI's own setting prints a readable one.
          LOG_PRETTY: 'false',
          DATABASE_MIGRATION_URL: process.env.DATABASE_URL,
          TSX_TSCONFIG_PATH: resolve(process.cwd(), 'tsconfig.json'),
        },
      },
    );

    expect(output).toContain('"notice":"rows before: 14","msg":"Migration notice"');
  });
});
