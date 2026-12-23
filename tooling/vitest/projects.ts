import { existsSync, readdirSync } from 'node:fs';
import type { TestProjectConfiguration } from 'vitest/config';
import { databaseProjectParallelism } from './worker-databases.js';

/**
 * Named Vitest projects — run a tier with `vitest run --project <name>`.
 *
 * Project includes are mutually exclusive so files don't run twice when
 * multiple projects execute together (`pnpm test`, `pnpm test:coverage`).
 *
 * Parallelism rules:
 *   - Pure-unit projects (`unit`, `property`, `global`, `security`, `performance`)
 *     enable file parallelism — handlers and validators are fully mocked.
 *   - Every Vitest worker that reaches Postgres runs on its own database, a clone of the
 *     migrated test database (`tooling/vitest/worker-databases.ts`), so `cleanupDatabase()` in
 *     one file never races another. `e2e` and `integration` run their files in parallel (one at
 *     a time under coverage), in their own `sequence.groupOrder` so their worker count never has
 *     to match the unit tiers'; `unit-db`, `security` and `performance` run one file at a time.
 *
 * Run a slice in parallel (CI matrix shards): `vitest run --project unit --shard=1/3`.
 *
 * Domain filtering (CI db-bound shards):
 *   Set `VITEST_DOMAIN_FILTER=tenancy,billing` to narrow the `e2e` and
 *   `integration` projects to a subset of domains. Token `rest` additionally
 *   includes non-domain integration tests (`src/tests/integration/**`).
 *   The `app` domain (the product, about 370 db-bound files and twice as slow per file as the
 *   others) is too big for one runner, so it also has slice tokens ({@link APP_SLICES}): each
 *   names a set of `app` sub-domains, and `app-rest` is the rest of `app` — its top-level tests
 *   and every sub-domain no slice names, so a new sub-domain is never left out. The slices
 *   together are exactly `app`; a filter uses either `app` or slices, never both.
 *   The filter narrows `unit-db` the same way (its `*.db.unit.test.ts` files): under coverage
 *   every DB file runs one at a time, and the whole unit-db tier (about two hours) has to be
 *   spread over several shards.
 *   Used by `.github/workflows/reusable-vitest-postgres-redis.yml` to split the db-bound suite
 *   across multiple runners (tenancy+billing, auth+user, notify+audit+upload+rest).
 *   Empty/unset → run everything (default).
 *
 * Security slicing (CI db-bound shards):
 *   Set `VITEST_SECURITY_SLICE=matrix` to narrow the `security` project to the permission route
 *   matrix (one file, about 9 minutes) or `rest` to everything else, so the matrix gets a shard of
 *   its own. Empty/unset → the whole project (default).
 */

const ALL_DOMAIN_NAMES = [
  'auth',
  'tenancy',
  'billing',
  'user',
  'notify',
  'audit',
  'upload',
  'app',
] as const;

type DomainName = (typeof ALL_DOMAIN_NAMES)[number];

/**
 * Slices of the `app` domain for the CI db-bound shards, each a set of `app` sub-domains
 * (`src/domains/app/sub-domains/<name>`). `app-rest` (not listed) is everything else in `app`.
 */
const APP_SLICES = {
  'app-sending': ['instagram-sending'],
  'app-conversations': ['instagram-conversation', 'instagram-webhook'],
  'app-accounts': ['instagram-account', 'instagram-analytics'],
  'app-audience': ['broadcast', 'contact'],
  'app-connections': ['channel-account', 'channel-connection'],
} as const;

const APP_REST_SLICE = 'app-rest';

type AppSliceName = keyof typeof APP_SLICES | typeof APP_REST_SLICE;

const ALL_APP_SLICE_NAMES = [...Object.keys(APP_SLICES), APP_REST_SLICE] as AppSliceName[];

interface DomainFilter {
  domains: DomainName[];
  appSlices: AppSliceName[];
  includeRest: boolean;
}

function parseDomainFilter(): DomainFilter | null {
  const raw = process.env.VITEST_DOMAIN_FILTER?.trim();
  if (!raw) return null;
  const tokens = raw
    .split(',')
    .map((token) => token.trim().toLowerCase())
    .filter((token) => token.length > 0);
  if (tokens.length === 0) return null;
  const domains = tokens.filter((token): token is DomainName =>
    (ALL_DOMAIN_NAMES as readonly string[]).includes(token),
  );
  const appSlices = tokens.filter((token): token is AppSliceName =>
    (ALL_APP_SLICE_NAMES as readonly string[]).includes(token),
  );
  const includeRest = tokens.includes('rest');
  if (domains.length === 0 && appSlices.length === 0 && !includeRest) {
    return null;
  }
  return { domains, appSlices, includeRest };
}

const APP_DOMAIN_DIR = 'src/domains/app';
const APP_SUB_DOMAINS_DIR = `${APP_DOMAIN_DIR}/sub-domains`;

/** Child directories of `dir`, read from disk (empty when it does not exist). */
function childDirectories(dir: string): string[] {
  if (!existsSync(dir)) return [];
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name);
}

/**
 * The directories an `app` slice covers, each searched like a domain root. `app-rest` is listed
 * from disk — every `app` directory but `sub-domains` and `__tests__` (see
 * {@link appRestTopLevelE2e}), and every sub-domain no slice names — rather than by an extglob
 * negation, which would also drop a sub-domain whose name starts with a named one.
 */
function appSliceRoots(slice: AppSliceName): string[] {
  if (slice !== APP_REST_SLICE) {
    return APP_SLICES[slice].map((subDomain) => `${APP_SUB_DOMAINS_DIR}/${subDomain}`);
  }
  const named = new Set<string>(Object.values(APP_SLICES).flat());
  return [
    ...childDirectories(APP_DOMAIN_DIR)
      .filter((name) => name !== 'sub-domains' && name !== '__tests__')
      .map((name) => `${APP_DOMAIN_DIR}/${name}`),
    ...childDirectories(APP_SUB_DOMAINS_DIR)
      .filter((name) => !named.has(name))
      .map((name) => `${APP_SUB_DOMAINS_DIR}/${name}`),
  ];
}

/** Domain roots the filter selects: `src/domains/<domain>` plus each `app` slice's roots. */
function filteredRoots(filter: DomainFilter): string[] {
  return [
    ...filter.domains.map((domain) => `src/domains/${domain}`),
    ...filter.appSlices.flatMap((slice) => appSliceRoots(slice)),
  ];
}

/**
 * `app-rest`'s tests directly in `src/domains/app/__tests__/`: no directory root in
 * {@link appSliceRoots} reaches them, so they are listed here.
 */
function appRestTopLevelE2e(filter: DomainFilter): string[] {
  if (!filter.appSlices.includes(APP_REST_SLICE)) return [];
  return ['src/domains/app/__tests__/*.test.ts', 'src/domains/app/__tests__/e2e/**/*.test.ts'];
}

function appRestTopLevelIntegration(filter: DomainFilter): string[] {
  if (!filter.appSlices.includes(APP_REST_SLICE)) return [];
  return ['src/domains/app/__tests__/integration/**/*.test.ts'];
}

const PERMISSION_ROUTE_MATRIX =
  'src/tests/security/infrastructure/permission-route-matrix.security.test.ts';

function buildSecurityFiles(): { include: string[]; exclude: string[] } {
  const slice = process.env.VITEST_SECURITY_SLICE?.trim();
  if (slice === 'matrix') return { include: [PERMISSION_ROUTE_MATRIX], exclude: [] };
  const include = ['src/tests/security/**/*.security.test.ts'];
  return { include, exclude: slice === 'rest' ? [PERMISSION_ROUTE_MATRIX] : [] };
}

function buildE2eIncludes(): string[] {
  const filter = parseDomainFilter();
  if (!filter) {
    return [
      'src/domains/**/__tests__/*.test.ts',
      'src/domains/**/__tests__/e2e/**/*.test.ts',
      'src/**/*.e2e.test.ts',
      'src/**/__tests__/*.worker.test.ts',
    ];
  }
  const patterns: string[] = [];
  for (const root of filteredRoots(filter)) {
    patterns.push(`${root}/**/__tests__/*.test.ts`);
    patterns.push(`${root}/**/__tests__/e2e/**/*.test.ts`);
    patterns.push(`${root}/**/*.e2e.test.ts`);
    patterns.push(`${root}/**/__tests__/*.worker.test.ts`);
  }
  patterns.push(...appRestTopLevelE2e(filter));
  if (filter.includeRest) {
    patterns.push('src/!(domains)/**/*.e2e.test.ts');
    patterns.push('src/!(domains)/**/__tests__/*.worker.test.ts');
  }
  return patterns;
}

function buildIntegrationIncludes(): string[] {
  const filter = parseDomainFilter();
  if (!filter) {
    return ['src/tests/integration/**/*.test.ts', 'src/**/__tests__/integration/**/*.test.ts'];
  }
  const patterns: string[] = [];
  for (const root of filteredRoots(filter)) {
    patterns.push(`${root}/**/__tests__/integration/**/*.test.ts`);
  }
  patterns.push(...appRestTopLevelIntegration(filter));
  if (filter.includeRest) {
    patterns.push('src/tests/integration/**/*.test.ts');
    // Non-domain `__tests__/integration/` suites (e.g. src/infrastructure/cache) — without this no
    // filter selected them, so a domain-filtered run skipped them.
    patterns.push('src/!(domains)/**/__tests__/integration/**/*.test.ts');
  }
  return patterns;
}

const UNIT_DB_SUFFIX = '*.db.unit.test.ts';

function buildUnitDbIncludes(): string[] {
  const filter = parseDomainFilter();
  if (!filter) return [`src/**/${UNIT_DB_SUFFIX}`];
  const patterns = filteredRoots(filter).map((root) => `${root}/**/${UNIT_DB_SUFFIX}`);
  if (filter.appSlices.includes(APP_REST_SLICE)) {
    patterns.push(`${APP_DOMAIN_DIR}/${UNIT_DB_SUFFIX}`);
    patterns.push(`${APP_DOMAIN_DIR}/__tests__/**/${UNIT_DB_SUFFIX}`);
  }
  if (filter.includeRest) patterns.push(`src/!(domains)/**/${UNIT_DB_SUFFIX}`);
  return patterns;
}

export const vitestProjects = [
  /* ─────────────────────────────  Parallel tiers  ───────────────────────────── */

  /**
   * Pure unit tests — DB and Redis are mocked via `vi.mock()`. Safe to run files
   * concurrently. Includes `__tests__/unit/`, leaf event-handler suites, and any
   * `*.unit.test.ts` outside the DB-bound `*.db.unit.test.ts` suffix.
   *
   * Many unit files use `vi.resetModules()` + dynamic `import()` of large graphs
   * (event-bus, queue/DLQ, idempotency). Unbounded forks on multi-core machines
   * starve those cold imports: hooks/tests hit the budget even though they would
   * pass, then timed-out work races the next test and pollutes `vi.fn()` counts.
   * Cap workers at 50% of CPUs on both `unit` and `global` (CI runs them in one
   * vitest process — Vitest requires matching maxWorkers when groupOrder matches),
   * and give tests 30 s / hooks 60 s — enough for contention without the old
   * unlimited-fork + 5 s default, and without serializing the whole unit lane.
   */
  {
    extends: true,
    test: {
      name: 'unit',
      include: ['src/**/__tests__/unit/**/*.test.ts', 'src/tests/unit/**/*.test.ts'],
      exclude: ['**/*.db.unit.test.ts', '**/*.property.unit.test.ts'],
      pool: 'forks',
      maxWorkers: '50%',
      testTimeout: 30_000,
      hookTimeout: 60_000,
    },
  },

  /** fast-check property tests — pure, parallelizable. */
  {
    extends: true,
    test: {
      name: 'property',
      include: ['src/**/*.property.unit.test.ts'],
      pool: 'forks',
      // Must match `unit`/`global` — `pnpm test:fast` (and the `fast` lane of
      // `pnpm test`) runs all three in one vitest process, and Vitest refuses to
      // start when projects sharing a `sequence.groupOrder` disagree on maxWorkers.
      maxWorkers: '50%',
    },
  },

  /** Global regression suite — policy scans, parallelizable. */
  {
    extends: true,
    test: {
      name: 'global',
      include: ['src/tests/global/**/*.global.test.ts'],
      // Generate the gitignored OpenAPI spec if missing so openapi-*.global.test.ts pass on a fresh clone.
      globalSetup: ['./src/tests/global/ensure-openapi-spec.global-setup.ts'],
      // Must match `unit.maxWorkers` — CI runs `--project unit --project global` together.
      maxWorkers: '50%',
      // Policy scans walk every TypeScript file, and a few suites boot the test app.
      // Those finish correctly, but they exceed Vitest's 5 s test / 10 s hook defaults
      // when the machine is busy. Match the unit budget so contention does not fail them.
      testTimeout: 30_000,
      hookTimeout: 60_000,
    },
  },

  /* ────────────────────────────  Sequential tiers  ──────────────────────────── */

  /**
   * DB-bound unit tests (repository / replay / atomic-consume specs).
   * Use a real Postgres database via `cleanupDatabase()` — one file at a time, on the worker's own
   * database (parallel is proven only for `e2e` + `integration` so far).
   */
  {
    extends: true,
    test: {
      name: 'unit-db',
      // Honors `VITEST_DOMAIN_FILTER` (see top of file).
      include: buildUnitDbIncludes(),
      pool: 'forks',
      fileParallelism: false,
      maxWorkers: 1,
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  },

  /**
   * Bundled domain e2e + dedicated `*.e2e.test.ts` suites + worker tests.
   * All hit the live test app and database; files run in parallel, each worker on its own
   * database (`databaseProjectParallelism`).
   *
   * `include` honors `VITEST_DOMAIN_FILTER` (see top of file).
   */
  {
    extends: true,
    test: {
      name: 'e2e',
      setupFiles: ['./src/tests/helpers/organization-filter-audit.setup.ts'],
      include: buildE2eIncludes(),
      exclude: [
        'src/**/__tests__/unit/**',
        'src/**/__tests__/integration/**',
        'src/**/__tests__/factories/**',
        'src/**/events/__tests__/**',
      ],
      pool: 'forks',
      ...databaseProjectParallelism(),
      sequence: { groupOrder: 1 },
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  },

  /**
   * Integration tests — `src/tests/integration/**` and per-domain
   * `__tests__/integration/**`. Postgres-backed; files in parallel, each worker on its own
   * database, like `e2e`.
   *
   * `include` honors `VITEST_DOMAIN_FILTER` (see top of file).
   *
   * `testTimeout`/`hookTimeout` 60 s — these suites exercise real Fastify routes
   * against Postgres and Redis, so a single login can take 200 ms with
   * co-located Postgres but 10 s+ when a contributor's `.env.local` points
   * `DATABASE_URL` at a hosted instance (Neon, Supabase, RDS) over the
   * internet. The 5 s vitest default surfaces as "Test timed out in 5000ms"
   * for the slow path even though the assertion would have passed. A
   * representative test (login → refresh → GET → verify) needs 30–40 s on
   * a cross-region Neon database, so the budget is set to 60 s with the
   * same value for hooks (beforeAll/beforeEach create users and organizations).
   */
  {
    extends: true,
    test: {
      name: 'integration',
      setupFiles: ['./src/tests/helpers/organization-filter-audit.setup.ts'],
      include: buildIntegrationIncludes(),
      pool: 'forks',
      ...databaseProjectParallelism(),
      sequence: { groupOrder: 1 },
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  },

  /**
   * Security tests — almost all use `cleanupDatabase()` or a live app. One file at a time, on the
   * worker's own database: parallel is proven only for `e2e` + `integration` so far.
   */
  {
    extends: true,
    test: {
      name: 'security',
      ...buildSecurityFiles(),
      pool: 'forks',
      fileParallelism: false,
      maxWorkers: 1,
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  },

  /** Performance tests — live app + DB; one file at a time, so a file's timings are its own. */
  {
    extends: true,
    test: {
      name: 'performance',
      include: ['src/tests/performance/**/*.performance.test.ts'],
      pool: 'forks',
      fileParallelism: false,
      maxWorkers: 1,
      testTimeout: 60_000,
      hookTimeout: 60_000,
    },
  },

  /* ─────────────────────────  Specialized (own configs)  ─────────────────────── */

  /** Smoke tests — long timeouts, retries; run via `pnpm test:smoke`. */
  {
    extends: true,
    test: {
      name: 'smoke',
      include: ['src/tests/smoke/**/*.smoke.test.ts'],
      pool: 'forks',
      fileParallelism: false,
      retry: 2,
      testTimeout: 30_000,
    },
  },

  /** Toxiproxy chaos suite — own setup, runs via `tooling/vitest/chaos.config.ts`. */
  {
    extends: true,
    test: {
      name: 'chaos',
      globalSetup: ['./src/tests/chaos/global-setup.ts'],
      setupFiles: ['./src/tests/chaos/bootstrap-env.ts', './src/tests/chaos/setup.ts'],
      include: ['src/tests/chaos/**/*.chaos.test.ts'],
      exclude: ['src/tests/contract/**'],
      pool: 'forks',
      fileParallelism: false,
      testTimeout: 120_000,
      hookTimeout: 30_000,
    },
  },

  /** Outbound-HTTP contract tests — runs via `tooling/vitest/contract.config.ts`. */
  {
    extends: true,
    test: {
      name: 'contract',
      setupFiles: ['./src/tests/setup.ts', './src/tests/contract/contract-vitest-setup.ts'],
      include: ['src/**/*.contract.test.ts'],
      /** Preload nock in fork workers so `http`/`https` are patched before Stripe loads (see nock ESM docs). */
      execArgv: ['--import=nock'],
    },
  },
] satisfies TestProjectConfiguration[];
