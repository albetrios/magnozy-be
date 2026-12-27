import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const projects = readFileSync('tooling/vitest/projects.ts', 'utf8');
const integrationWorkflow = readFileSync(
  '.github/workflows/reusable-vitest-postgres-redis.yml',
  'utf8',
);
const prCi = readFileSync('.github/workflows/pr-ci.yml', 'utf8');
const rlsParity = readFileSync('.github/workflows/scheduled-rls-parity.yml', 'utf8');

/** The domains `VITEST_DOMAIN_FILTER` knows, read from tooling/vitest/projects.ts, plus `rest`. */
const domainTokens = [
  ...[
    ...(projects.match(/const ALL_DOMAIN_NAMES = \[([\s\S]*?)\] as const;/)?.[1] ?? '').matchAll(
      /'(\w+)'/g,
    ),
  ].map((match) => match[1] as string),
  'rest',
];

/** The `app` slice tokens (`APP_SLICES` keys plus `app-rest`), read from tooling/vitest/projects.ts. */
const appSliceTokens = [
  ...[
    ...(projects.match(/const APP_SLICES = \{([\s\S]*?)\} as const;/)?.[1] ?? '').matchAll(
      /^ {2}'([\w-]+)':/gm,
    ),
  ].map((match) => match[1] as string),
  projects.match(/const APP_REST_SLICE = '([\w-]+)';/)?.[1] ?? '',
];

/**
 * A grouping covers the suite exactly once when its tokens are every domain plus `rest`, with
 * `app` either whole or as all of its slices — never both, never a slice twice.
 */
function expectCoversEveryDomainOnce(covered: string[]): void {
  const whole = covered.includes('app');
  const expected = whole
    ? domainTokens
    : [...domainTokens.filter((token) => token !== 'app'), ...appSliceTokens];
  expect([...covered].sort()).toEqual([...expected].sort());
}

interface DatabaseShard {
  id: string;
  projects: string;
  domain_filter: string;
  security_slice: string;
}

const databaseShards = JSON.parse(
  integrationWorkflow.match(/shards_compact='(\[.*\])'/)?.[1] ?? '[]',
) as DatabaseShard[];

const tokens = (filter: string) => filter.split(',').filter((token) => token.length > 0);

/**
 * Locks in the duration-balanced DB shards: whatever the grouping, every test file still runs
 * exactly once — the test count and coverage cannot drop by a regrouping.
 */
describe('DB test shards', () => {
  it('the domain list was read', () => {
    expect(domainTokens).toEqual(expect.arrayContaining(['auth', 'tenancy', 'billing', 'rest']));
  });

  it('the app slice list was read, ending with app-rest', () => {
    expect(appSliceTokens.length).toBeGreaterThan(1);
    expect(appSliceTokens.at(-1)).toBe('app-rest');
    expect(appSliceTokens.every((token) => token.startsWith('app-'))).toBe(true);
  });

  it('the e2e + integration shards cover every domain (or app slice) and rest exactly once', () => {
    const covered = databaseShards
      .filter((shard) => shard.projects.includes('--project e2e'))
      .flatMap((shard) => tokens(shard.domain_filter));
    expectCoversEveryDomainOnce(covered);
  });

  it('the security project runs once as the matrix slice and once as the rest', () => {
    const slices = databaseShards
      .filter((shard) => shard.projects.includes('--project security'))
      .map((shard) => shard.security_slice)
      .sort();
    expect(slices).toEqual(['matrix', 'rest']);
  });

  it('the unit-db shards cover every domain (or app slice) and rest exactly once', () => {
    const unitDbShards = databaseShards.filter((shard) =>
      shard.projects.includes('--project unit-db'),
    );
    expect(unitDbShards.length).toBeGreaterThan(0);
    // A unit-db shard runs unit-db alone, and always under a filter: an empty one would run the
    // whole tier again.
    expect(unitDbShards.every((shard) => shard.projects.trim() === '--project unit-db')).toBe(true);
    expect(unitDbShards.every((shard) => tokens(shard.domain_filter).length > 0)).toBe(true);
    // The route-coverage completeness guard exempts exactly the `db-unit-db-*` ids (no routes).
    expect(unitDbShards.every((shard) => shard.id.startsWith('db-unit-db-'))).toBe(true);
    expect(
      databaseShards
        .filter((shard) => !shard.projects.includes('--project unit-db'))
        .every((shard) => !shard.id.startsWith('db-unit-db-')),
    ).toBe(true);
    expect(integrationWorkflow).toContain('db-unit-db-*) continue');
    expectCoversEveryDomainOnce(unitDbShards.flatMap((shard) => tokens(shard.domain_filter)));
  });

  it('performance runs in exactly one shard, and no shard splits by file count', () => {
    expect(
      databaseShards.filter((shard) => shard.projects.includes('--project performance')),
    ).toHaveLength(1);
    expect(databaseShards.every((shard) => !shard.projects.includes('--shard'))).toBe(true);
    expect(databaseShards.every((shard) => shard.id.startsWith('db-'))).toBe(true);
    expect(new Set(databaseShards.map((shard) => shard.id)).size).toBe(databaseShards.length);
  });

  it('the application-role lane covers every domain and rest exactly once', () => {
    const job = prCi.slice(
      prCi.indexOf('\n  rls-application-role:'),
      prCi.indexOf('\n  build-verify:'),
    );
    const covered = [...job.matchAll(/^ {12}domains: ([\w,-]+)$/gm)].flatMap((match) =>
      tokens(match[1] as string),
    );
    expectCoversEveryDomainOnce(covered);
    expect(job).toContain(`VITEST_DOMAIN_FILTER: \${{ matrix.domains }}`);
    expect(job).not.toContain('--shard=');
  });

  it('the nightly RLS parity canary runs every suite once, in parallel jobs', () => {
    const groups = [...rlsParity.matchAll(/^ {10}- group: ([\w-]+)\n((?: {12}.+\n)+)/gm)].map(
      (match) => match[2] as string,
    );
    const field = (group: string, key: string) =>
      // nosemgrep: javascript.lang.security.audit.detect-non-literal-regexp.detect-non-literal-regexp — test helper: key is a literal field name of the workflow
      group.match(new RegExp(`^ {12}${key}: (.+)$`, 'm'))?.[1] ?? '';
    const covered = groups
      .filter((group) => field(group, 'suite') === 'e2e-integration')
      .flatMap((group) => tokens(field(group, 'domains')));
    expectCoversEveryDomainOnce(covered);
    const slices = groups
      .filter((group) => field(group, 'suite') === 'security')
      .map((group) => field(group, 'security_slice'))
      .sort();
    expect(slices).toEqual(['matrix', 'rest']);
    // unit-db is split by domain like PR CI's db-unit-db-* shards: as one job it ran past the
    // job's timeout and the canary was cancelled every night.
    const unitDb = groups.filter((group) => field(group, 'suite') === 'unit-db');
    expect(unitDb.length).toBeGreaterThan(1);
    expectCoversEveryDomainOnce(unitDb.flatMap((group) => tokens(field(group, 'domains'))));
    // One Vitest run for both projects: a group whose slices have no e2e file (app-audience,
    // app-connections) fails a run of e2e alone with "No test files found" and skips integration.
    expect(rlsParity).toContain('run: pnpm vitest run --project e2e --project integration');
    expect(rlsParity).not.toMatch(/run: pnpm test:(?:e2e|integration)\b/);
    expect(rlsParity).toContain(`VITEST_DOMAIN_FILTER: \${{ matrix.domains }}`);
    expect(rlsParity).toContain(`VITEST_SECURITY_SLICE: \${{ matrix.security_slice }}`);
    expect(rlsParity).toMatch(/^ {6}fail-fast: false$/m);
  });

  it('every DB lane turns off Postgres durability on its Postgres service', () => {
    for (const workflow of [integrationWorkflow, prCi, rlsParity]) {
      const services = workflow.match(/image: postgres:/g)?.length ?? 0;
      expect(services).toBeGreaterThan(0);
      const tuned = workflow.split('uses: ./.github/actions/tune-ci-postgres').length - 1;
      expect(tuned).toBe(services);
    }
  });
});
