/**
 * THE database-context module — the three RLS scope patterns behind one roof:
 * principal (minted identity), session (pre-auth artifacts), and maintenance
 * (registry-dispatched bypasses). Callers use the pattern wrapper matching their
 * scope; a generic any-scope dispatcher was deliberately removed as unused API.
 *
 * @remarks
 * - **Notes:** this file and `database-context-runtime.ts` (plumbing) are the
 *   ONLY files allowed in `contexts/` — pinned by
 *   `context-directory-standard.policy.unit.test.ts`. A new way to open an
 *   RLS-scoped context is a new KIND in one of the three registries here,
 *   never a new file or wrapper.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import { runInCommitUnit } from '@/core/events/on-commit-scope.js';
import { sql as drizzleSql, type SQL } from 'drizzle-orm';
import * as databaseConnection from '@/infrastructure/database/connection.js';
import { database } from '@/infrastructure/database/connection.js';
import type { MaintenanceBypassGuc } from '@/infrastructure/database/pg-schemas.js';

/**
 * Pool selector for maintenance (bypass) contexts: the dedicated maintenance pool on
 * `DATABASE_MAINTENANCE_URL`. Accessed via the module namespace with an optional call so unit
 * suites that mock `connection.js` with only `database` run their maintenance contexts on
 * that mock.
 */
function resolveMaintenancePool(): typeof database {
  // try/catch (not just optional call): a Vitest module mock THROWS on access to
  // an export its factory did not define, and many suites mock connection.js with
  // only `database`.
  try {
    return (
      (databaseConnection.getMaintenanceDatabase?.() as typeof database | undefined) ?? database
    );
  } catch {
    return database;
  }
}
import {
  assertTransactionNotFailed,
  buildLocalConfigStatement,
  buildMaintenanceRoleStatement,
  buildWorkerTimeoutStatements,
  getOrganizationRequestDatabaseSession,
  isWorkerRuntime,
  runWithPinnedDatabaseHandle,
  runWithPinnedOrganizationDatabaseSession,
  runWithWorkerDatabaseContext,
  buildExchangeConfigStatement,
  readExchangedConfig,
  workerDatabaseContextForOrganization,
  workerDatabaseContextForUser,
  type RequestScopedPostgresDatabase,
  type WorkerDatabaseContextKind,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import {
  beginConnectionWait,
  decrementOrganizationRlsCheckoutCount,
  endConnectionWait,
  incrementOrganizationRlsCheckoutCount,
  type OrganizationRlsCheckoutPath,
  observeOrganizationRlsCheckoutHold,
} from '@/infrastructure/database/pool/organization-rls-checkout-counter.js';
import { DATABASE_ACQUIRE_RETRY_AFTER_SECONDS } from '@/infrastructure/database/pool/pool.constants.js';
import {
  brandWorkerContextDatabaseHandle,
  type WorkerContextDatabaseHandle,
} from '@/infrastructure/database/utils/database-handle.types.js';
import { isPipelined, sendAhead } from '@/infrastructure/database/utils/pipelined-database.util.js';
import { getEnv } from '@/shared/config/env.config.js';
import { ConfigurationError, ServiceUnavailableError } from '@/shared/errors/index.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { isDatabaseUnavailableError } from '@/shared/utils/infrastructure/postgres-error.util.js';
import { trace } from '@opentelemetry/api';

declare const PRINCIPAL_SCOPE_BRAND: unique symbol;

/**
 * Where a {@link PrincipalDatabaseScope} was minted — the legitimate "tops" of a call
 * chain. `request` = authenticated HTTP request (JWT or API key), `job` = validated
 * BullMQ job payload, `verified` = an id the calling flow proved itself (invitation
 * match, Stripe-signed event, a row the flow just created).
 */
export type PrincipalScopeSource = 'request' | 'job' | 'verified' | 'support';
// 'support' is RESERVED for a future support/impersonation doorway: no minter emits it
// today. Adding one means a new PRINCIPAL_SCOPE member with its own confinement lock
// and audit trail — never widening an existing member. The source stays observability
// metadata either way (never branched on).

/**
 * Unforgeable identity scope for one unit of database work: the verified user and/or
 * organization public ids a policy-visible GUC may be set to, plus the provenance of
 * those values.
 *
 * @remarks
 * The brand is compile-time only — services and repositories can relay a scope but
 * cannot construct one from raw strings. Only the {@link PRINCIPAL_SCOPE}
 * members build it, each confined to its boundary. Enforced by
 * `src/tests/unit/infrastructure/database/principal-scope-minting.policy.unit.test.ts`.
 */
export interface PrincipalDatabaseScope {
  readonly userPublicId?: string;
  readonly organizationPublicId?: string;
  readonly source: PrincipalScopeSource;
  readonly [PRINCIPAL_SCOPE_BRAND]: true;
}

/**
 * A {@link PrincipalDatabaseScope} guaranteed to carry an organization — what
 * organization-scoped service methods accept. Under the personal/team organization model
 * every authenticated principal has an active organization; controllers narrow
 * to this via `requireOrganizationScope(request)`.
 */
export type OrganizationPrincipalDatabaseScope = PrincipalDatabaseScope & {
  readonly organizationPublicId: string;
};

/**
 * The common token scope narrowed to a real end user: `userPublicId` guaranteed,
 * organization OPTIONAL — controllers narrow to this via
 * `requireUserScope(request)` for user-owned resources (API keys rejected).
 *
 * @remarks
 * The organization stays optional here because user-scoped routes are the
 * self-heal surface of the personal/team-organization invariant: `GET /users/me`
 * provisions a missing personal organization on demand, so an organization-less token is
 * a legitimate TRANSITIONAL state on this family (and only this family — the
 * organization-scoped accessor still 403s it).
 */
export type UserPrincipalDatabaseScope = PrincipalDatabaseScope & {
  readonly userPublicId: string;
};

// Minting primitive — file-private: the ONLY constructor of the branded scope.
// Reachable exclusively through the PRINCIPAL_SCOPE members below.
function createPrincipalDatabaseScope(input: {
  userPublicId?: string | undefined;
  organizationPublicId?: string | undefined;
  source: PrincipalScopeSource;
}): PrincipalDatabaseScope {
  if (input.userPublicId === undefined && input.organizationPublicId === undefined) {
    throw new ConfigurationError(
      'PrincipalDatabaseScope requires at least one of userPublicId / organizationPublicId.',
    );
  }
  return {
    userPublicId: input.userPublicId,
    organizationPublicId: input.organizationPublicId,
    source: input.source,
  } as PrincipalDatabaseScope;
}

/**
 * Raw pre-proven identity ids accepted by every {@link PRINCIPAL_SCOPE} member —
 * always an object, whichever ids are present get armed by the app wrapper.
 */
export interface PrincipalScopeIdentityInput {
  readonly userPublicId?: string | undefined;
  readonly organizationPublicId?: string | undefined;
}

/**
 * One {@link PRINCIPAL_SCOPE} member — overloads narrow the returned scope from
 * the identity shape passed (organization-bearing → organization scope, user-only → user
 * scope), matching the service signatures that demand one or the other.
 */
export interface PrincipalScopeMinter {
  (identity: {
    organizationPublicId: string;
    userPublicId?: string;
  }): OrganizationPrincipalDatabaseScope;
  (identity: {
    userPublicId: string;
    organizationPublicId?: undefined;
  }): UserPrincipalDatabaseScope;
  (identity: PrincipalScopeIdentityInput): PrincipalDatabaseScope;
}

/**
 * THE principal-scope family namespace — one member per legitimate source of
 * pre-proven raw ids, each stamping its own provenance:
 *
 * - `PRINCIPAL_SCOPE.REQUEST` — ids read off the verified JWT / API key by the
 *   auth middleware, which attaches the minted scope as `request.principalScope`.
 *   Mintable ONLY from the auth middleware (and the test request helper).
 * - `PRINCIPAL_SCOPE.JOB` — ids from a zod-validated BullMQ job payload, written
 *   at enqueue time by already-scoped code. Mintable ONLY from worker-runtime.
 * - `PRINCIPAL_SCOPE.VERIFIED` — ids the calling flow proved itself (invitation
 *   match, Stripe-signed event, row the flow just created). Every caller is
 *   enumerated in the verified-usage ledger test.
 *
 * @remarks
 * Per-member usage allowlists are pinned by
 * `principal-scope-minting.policy.unit.test.ts` and
 * `verified-scope-usage.policy.unit.test.ts`. Members verify nothing — proof
 * happens once, upstream, per boundary; an empty identity throws
 * {@link ConfigurationError} via the private factory.
 */
export const PRINCIPAL_SCOPE: {
  readonly REQUEST: PrincipalScopeMinter;
  readonly JOB: PrincipalScopeMinter;
  readonly VERIFIED: PrincipalScopeMinter;
} = Object.freeze({
  REQUEST: ((identity: PrincipalScopeIdentityInput) =>
    createPrincipalDatabaseScope({ ...identity, source: 'request' })) as PrincipalScopeMinter,
  JOB: ((identity: PrincipalScopeIdentityInput) =>
    createPrincipalDatabaseScope({ ...identity, source: 'job' })) as PrincipalScopeMinter,
  VERIFIED: ((identity: PrincipalScopeIdentityInput) =>
    createPrincipalDatabaseScope({ ...identity, source: 'verified' })) as PrincipalScopeMinter,
});

// Only the original identity of a fresh principal transaction may be reused.
// Once a different user is requested, optimization stays disabled until the
// transaction ends, including after a savepoint rollback or concurrent layering.
const principalIdentityReuseStorage = new AsyncLocalStorage<{
  databaseHandle: RequestScopedPostgresDatabase;
  userPublicId: string | undefined;
  identityChanged: boolean;
}>();

/**
 * Runs `callback` with the user identity layered onto a reused transaction, and puts the previous
 * identity back when it ends.
 *
 * @remarks
 * - **Why:** a `SET LOCAL` lasts for the whole transaction (and RELEASE SAVEPOINT keeps it), so
 *   without the restore the outer unit of work would carry on as the inner user.
 * - **Algorithm:** the new identity is sent ahead of the callback's first statement and the restore
 *   ahead of the outer unit's next one ({@link sendAhead}), so neither costs a round trip. Postgres
 *   runs a connection's statements in the order they were sent: no statement of the callback runs
 *   under the outer identity, and none of the outer unit's later statements under the inner one. A
 *   connection that does not pipeline ({@link isPipelined}) waits for both answers.
 * - **Failure modes:** a refused switch aborts the transaction, so every statement behind it is
 *   refused too (25P02); the switch's own error surfaces. The restore runs whether the callback
 *   succeeds or fails; a refused restore aborts the transaction the same way, and the unit of work
 *   refuses to commit it (`assertTransactionNotFailed`). A callback that failed surfaces its own
 *   error, never the restore's: an aborted transaction refuses the restore too.
 */
async function runWithLayeredUserIdentity<T>(options: {
  databaseHandle: RequestScopedPostgresDatabase;
  userPublicId: string;
  callback: () => Promise<T>;
}): Promise<T> {
  const original = principalIdentityReuseStorage.getStore();
  if (
    original !== undefined &&
    !original.identityChanged &&
    original.databaseHandle === options.databaseHandle &&
    original.userPublicId === options.userPublicId
  ) {
    return options.callback();
  }
  if (original !== undefined) original.identityChanged = true;
  const switched = sendAhead(
    options.databaseHandle.execute<{ previous: string | null }>(
      buildExchangeConfigStatement({
        key: 'app.current_user_public_id',
        value: options.userPublicId,
      }),
    ),
  );
  let isCallbackDone = false;
  try {
    if (!isPipelined(options.databaseHandle)) await switched;
    const result = await options.callback();
    isCallbackDone = true;
    return result;
  } finally {
    // Rejects with the switch's own error, the cause of the callback's when it was refused.
    const previousUserPublicId = readExchangedConfig(await switched);
    if (previousUserPublicId !== options.userPublicId) {
      const restored = sendAhead(
        options.databaseHandle.execute(
          buildLocalConfigStatement({
            key: 'app.current_user_public_id',
            value: previousUserPublicId ?? '',
          }),
        ),
      );
      if (!isPipelined(options.databaseHandle)) {
        // safe-catch: only behind a failed callback, whose own error is the one to surface.
        await (isCallbackDone ? restored : restored.catch(() => undefined));
      }
    }
  }
}

/**
 * Applies the settings of an opened transaction: sent together on a connection that pipelines
 * ({@link isPipelined}), one after another on any other.
 */
async function applySettings(options: {
  databaseHandle: RequestScopedPostgresDatabase;
  settings: readonly SQL[];
}): Promise<void> {
  const { databaseHandle, settings } = options;
  if (isPipelined(databaseHandle)) {
    await Promise.all(settings.map((setting) => sendAhead(databaseHandle.execute(setting))));
    return;
  }
  for (const setting of settings) await databaseHandle.execute(setting);
}

/** What a unit of work does once its transaction is open. */
export interface OpenedTransaction<T> {
  databaseHandle: RequestScopedPostgresDatabase;
  /** Transaction-local settings (identity GUCs, role, timeouts) that precede every statement of `work`. */
  settings: readonly SQL[];
  work: () => Promise<T>;
}

/** Runs the body of an opened transaction; {@link runPooledUnitOfWork} hands it to `openTransaction`. */
export type EnterTransaction<T> = (opened: OpenedTransaction<T>) => Promise<T>;

/**
 * Runs one pooled transaction with what every unit of work shares: the in-flight checkout gauge the
 * overload guard reads, the hold-time sample, a deadline on getting the connection, and settings
 * that travel with the first statement.
 *
 * @remarks
 * - **Algorithm:** `openTransaction` calls `enterTransaction` first thing inside the transaction. On
 *   the application pool it sends the `settings` together and `work` behind them, without waiting
 *   for their answers; Postgres runs a connection's statements in order, so no statement of `work`
 *   can run before the settings, and a refused setting aborts the transaction, so none can run
 *   without them. On a connection that does not pipeline (the maintenance pool, or
 *   `DATABASE_PIPELINE_ENABLED=false`) each setting is awaited before `work` runs. The transaction
 *   commits only after every setting was answered and no statement failed
 *   ({@link assertTransactionNotFailed}).
 * - **Read-only units** (`readOnly`) also send `BEGIN` without waiting for it, which only a unit that
 *   writes nothing may do ({@link createPipelinedDatabase}), and answer the caller as soon as `work`
 *   has succeeded inside an open transaction: there is nothing `COMMIT` could still refuse. The
 *   gauge and the hold sample keep following the transaction itself until the connection is back.
 * - **Unavailable database:** node-postgres fails a checkout at once when the database refuses the
 *   connection, and after `connectionTimeoutMillis` when it does not answer or no pooled connection
 *   frees up. A unit of work that fails that way before its transaction started
 *   ({@link isDatabaseUnavailableError}) answers 503 with `Retry-After`: the database is
 *   unavailable, the request is not wrong. When `DATABASE_POOL_ACQUIRE_TIMEOUT_MS` passes before the
 *   transaction started, the unit of work is abandoned with the same 503: a connection that arrives
 *   later throws out of `enterTransaction` before `work` runs, and a transaction whose opening is
 *   answered later rolls back — a unit of work never outlives the request that started it and
 *   commits after the client was told it failed. Once the transaction has started (its settings are
 *   answered), neither applies; `statement_timeout` bounds the work.
 * - **Side effects:** an abandoned waiter keeps counting as in flight — and the overload guard keeps
 *   shedding — until the pool lets it go. Every pooled unit counts, user-only and `withTransaction`
 *   ones included: an uncounted unit holds a connection the guard cannot see. The wait itself is
 *   tracked until the connection is claimed, so the guard can also shed on how long the oldest
 *   waiter has waited (`OVERLOAD_DB_ACQUIRE_WAIT_SHED_MS`).
 */
export async function runPooledUnitOfWork<T>(options: {
  path: OrganizationRlsCheckoutPath;
  readOnly?: boolean;
  openTransaction: (enterTransaction: EnterTransaction<T>) => Promise<T>;
}): Promise<T> {
  incrementOrganizationRlsCheckoutCount();
  const waitToken = beginConnectionWait();
  const checkoutStartedAtNanoseconds = process.hrtime.bigint();
  let started = false;
  let abandoned = false;
  let answerReadOnly: (result: T) => void = () => undefined;
  const readOnlyAnswer = new Promise<T>((resolve) => {
    answerReadOnly = resolve;
  });
  const refuseWhenAbandoned = () => {
    if (abandoned) {
      throw new Error('Unit of work abandoned: its connection arrived after the acquire deadline');
    }
  };
  const enterTransaction: EnterTransaction<T> = async ({ databaseHandle, settings, work }) => {
    refuseWhenAbandoned();
    endConnectionWait(waitToken);
    const settled = applySettings({ databaseHandle, settings }).then(() => {
      started = true;
    });
    // Awaited below, maybe only after `work`: a setting refused before that is not unhandled.
    settled.catch(() => undefined);
    if (!isPipelined(databaseHandle)) await settled;
    const runWork = async () => {
      let result: T;
      try {
        result = await work();
      } catch (error) {
        // A refused setting fails the work behind it too; the refusal is the error to surface.
        await settled;
        throw error;
      }
      await settled;
      await assertTransactionNotFailed(databaseHandle);
      refuseWhenAbandoned();
      return result;
    };
    const result = await (options.readOnly === true ? runInCommitUnit(runWork) : runWork());
    if (options.readOnly === true) answerReadOnly(result);
    return result;
  };
  // Called from an async function, a synchronous throw from openTransaction becomes a rejection,
  // so the gauge below is still released, as the per-site try/finally did.
  const openUnit = async () => options.openTransaction(enterTransaction);
  // The unit's after-commit tasks survive only if it commits (see runInCommitUnit); a read-only
  // unit answers before COMMIT, so its tasks follow its work instead.
  const transaction = (options.readOnly === true ? openUnit() : runInCommitUnit(openUnit)).catch(
    (error: unknown) => {
      if (started || !isDatabaseUnavailableError(error)) throw error;
      logger.warn({ path: options.path, error }, 'database.acquire_failed');
      throw new ServiceUnavailableError().withRetryAfter(DATABASE_ACQUIRE_RETRY_AFTER_SECONDS);
    },
  );
  const unitOfWork = transaction.finally(() => {
    endConnectionWait(waitToken);
    decrementOrganizationRlsCheckoutCount();
    observeOrganizationRlsCheckoutHold({
      path: options.path,
      durationSeconds:
        Number(process.hrtime.bigint() - checkoutStartedAtNanoseconds) / 1_000_000_000,
    });
  });
  // Nothing awaits the unit of work any more once it was abandoned (it settles later: rolled back,
  // or failed by the pool) or, read-only, has answered.
  unitOfWork.catch(() => undefined);

  const deadlineMs = getEnv().DATABASE_POOL_ACQUIRE_TIMEOUT_MS;
  if (deadlineMs === 0) {
    return Promise.race([unitOfWork, readOnlyAnswer]);
  }
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_resolve, reject) => {
    deadlineTimer = setTimeout(() => {
      if (started) {
        return;
      }
      abandoned = true;
      logger.warn({ path: options.path, deadlineMs }, 'database.acquire_deadline_exceeded');
      reject(new ServiceUnavailableError().withRetryAfter(DATABASE_ACQUIRE_RETRY_AFTER_SECONDS));
    }, deadlineMs);
  });
  try {
    return await Promise.race([unitOfWork, readOnlyAnswer, deadline]);
  } finally {
    clearTimeout(deadlineTimer);
  }
}

// The principal branch of withAppDatabaseContext: same-organization reuse, user-GUC
// layering, and a fresh transaction with both identity GUCs in one statement
// otherwise. Only reachable through the exported app wrapper.
async function runPrincipalDatabaseContext<T>({
  scope,
  callback,
  readOnly,
}: {
  scope: PrincipalDatabaseScope;
  callback: (databaseHandle: WorkerContextDatabaseHandle) => Promise<T>;
  readOnly: boolean;
}): Promise<T> {
  const { userPublicId, organizationPublicId } = scope;
  const workerContext =
    organizationPublicId !== undefined
      ? workerDatabaseContextForOrganization(organizationPublicId)
      : workerDatabaseContextForUser(userPublicId as string);

  const activeSession = getOrganizationRequestDatabaseSession();
  if (
    activeSession !== undefined &&
    organizationPublicId !== undefined &&
    activeSession.organizationPublicId === organizationPublicId
  ) {
    return runWithWorkerDatabaseContext({
      context: workerContext,
      callback: () => {
        const run = () => callback(brandWorkerContextDatabaseHandle(activeSession.databaseHandle));
        return userPublicId === undefined
          ? run()
          : runWithLayeredUserIdentity({
              databaseHandle: activeSession.databaseHandle,
              userPublicId,
              callback: run,
            });
      },
    });
  }

  // USER-ONLY scopes reuse ANY pinned handle: under FORCE RLS, auth.users / auth.auth_methods / auth.sessions FK
  // and RLS-subquery a user row that may be UNCOMMITTED in the surrounding
  // transaction (OAuth find-or-create), so a second pooled connection could
  // neither see it nor preserve atomicity. Only the user GUC is layered — the
  // pinned session's organization GUC (if any) is left untouched, so an outer organization scope
  // is never overwritten.
  if (
    activeSession !== undefined &&
    organizationPublicId === undefined &&
    userPublicId !== undefined
  ) {
    return runWithWorkerDatabaseContext({
      context: workerContext,
      callback: () =>
        runWithLayeredUserIdentity({
          databaseHandle: activeSession.databaseHandle,
          userPublicId,
          callback: () => callback(brandWorkerContextDatabaseHandle(activeSession.databaseHandle)),
        }),
    });
  }

  return runPooledUnitOfWork<T>({
    path: 'scoped_context',
    readOnly,
    openTransaction: (enterTransaction) =>
      runWithWorkerDatabaseContext({
        context: workerContext,
        callback: () =>
          database.transaction(
            (transaction) =>
              runPrincipalTransaction({
                databaseHandle: transaction as unknown as RequestScopedPostgresDatabase,
                enterTransaction,
                scope,
                callback,
              }),
            readOnly ? READ_ONLY_TRANSACTION : undefined,
          ),
      }),
  });
}

/** A transaction Postgres refuses to write in (25006). */
const READ_ONLY_TRANSACTION = { accessMode: 'read only' } as const;

/**
 * The body of a principal unit of work once its transaction is open: lift the statement caps for
 * workers, arm the identity GUCs in one statement, and run the callback on the pinned handle.
 */
async function runPrincipalTransaction<T>(options: {
  databaseHandle: RequestScopedPostgresDatabase;
  enterTransaction: EnterTransaction<T>;
  scope: PrincipalDatabaseScope;
  callback: (databaseHandle: WorkerContextDatabaseHandle) => Promise<T>;
}): Promise<T> {
  const { databaseHandle, callback } = options;
  const { userPublicId, organizationPublicId } = options.scope;
  // The cache is bookkeeping, never an authorization source. It follows nested
  // pinned savepoint handles too: layering there invalidates the outer shortcut,
  // since RELEASE SAVEPOINT preserves its identity settings.
  const originalIdentity = { databaseHandle, userPublicId, identityChanged: false };
  const runCallback = () =>
    principalIdentityReuseStorage.run(originalIdentity, () =>
      callback(brandWorkerContextDatabaseHandle(databaseHandle)),
    );
  try {
    return await options.enterTransaction({
      databaseHandle,
      settings: [
        // Worker runtime only: lift the HTTP statement/lock caps to the worker
        // budget for job-scope units of work (sec-re-16 semantics). HTTP paths
        // keep the connection-level caps — see PR #1122's rationale.
        ...(isWorkerRuntime() ? buildWorkerTimeoutStatements() : []),
        buildIdentityGucStatement({ userPublicId, organizationPublicId }),
      ],
      work: () =>
        organizationPublicId !== undefined
          ? runWithPinnedOrganizationDatabaseSession({
              organizationPublicId,
              databaseHandle,
              callback: runCallback,
            })
          : runWithPinnedDatabaseHandle({ databaseHandle, callback: runCallback }),
    });
  } finally {
    originalIdentity.identityChanged = true;
  }
}

/**
 * Builds the single `SELECT set_config(...)` statement for the identity GUCs a scope
 * carries — one statement whether the scope has one identity or both. The two GUC
 * keys named here are the ONLY keys this module can ever set.
 */
function buildIdentityGucStatement(identity: {
  userPublicId?: string | undefined;
  organizationPublicId?: string | undefined;
}) {
  const { userPublicId, organizationPublicId } = identity;
  if (userPublicId !== undefined && organizationPublicId !== undefined) {
    return drizzleSql`SELECT set_config('app.current_user_public_id', ${userPublicId}, true), set_config('app.current_organization_public_id', ${organizationPublicId}, true)`;
  }
  if (organizationPublicId !== undefined) {
    return drizzleSql`SELECT set_config('app.current_organization_public_id', ${organizationPublicId}, true)`;
  }
  return drizzleSql`SELECT set_config('app.current_user_public_id', ${userPublicId as string}, true)`;
}

/**
 * THE registry of pre-auth session database contexts — the single source of
 * truth for the session-artifact GUCs: each kind names the `app.*` GUC that
 * lets RLS resolve exactly one `auth.sessions` row by that artifact.
 *
 * @remarks
 * - **Notes:** session contexts run BEFORE a verified identity exists — the
 *   artifact (cookie session public id, or a token hash) IS the identity being
 *   verified, which is why this family is separate from the principal scope and
 *   must never gain user/organization kinds. The policy arm for
 *   `app.current_session_refresh_token_hash` exists in migrations but has no
 *   kind here because no code path sets it — add the row only together with a
 *   real minting call site (or drop the arm in a migration).
 */
export const SESSION_CONTEXTS = {
  sessionPublicId: { guc: 'app.current_session_public_id' },
  sessionTokenHash: { guc: 'app.current_session_token_hash' },
} as const satisfies Record<string, { readonly guc: string }>;

/** Derived — the closed set of session-artifact field names (each names its GUC). */
export type SessionContextKind = keyof typeof SESSION_CONTEXTS;

declare const SESSION_SCOPE_BRAND: unique symbol;

/**
 * Unforgeable pre-auth session scope — named artifact fields, exactly one
 * present, mirroring the principal grammar (`sessionPublicId` →
 * `app.current_session_public_id`, `sessionTokenHash` →
 * `app.current_session_token_hash`).
 *
 * @remarks
 * Minted only by {@link SESSION_SCOPE}.ARTIFACT, whose usage is confined to the
 * auth domain by the session-context confinement policy test.
 */
export interface SessionDatabaseScope {
  readonly sessionPublicId?: string;
  readonly sessionTokenHash?: string;
  readonly [SESSION_SCOPE_BRAND]: true;
}

/**
 * The session-artifact input — exactly one named field, the artifact the
 * pre-auth flow holds. The field name selects the GUC; the value fills it.
 */
export type SessionArtifactInput =
  | { readonly sessionPublicId: string; readonly sessionTokenHash?: undefined }
  | { readonly sessionTokenHash: string; readonly sessionPublicId?: undefined };

/**
 * The session-scope family namespace — one member, because session scopes have
 * one source: the artifact itself (`SESSION_SCOPE.ARTIFACT({ sessionPublicId })`
 * or `({ sessionTokenHash })`; the field passed decides which GUC is armed).
 * The ONLY way to obtain a {@link SessionDatabaseScope}; usage is confined to
 * the auth domain by `session-context-confinement.policy.unit.test.ts`.
 */
export const SESSION_SCOPE: {
  readonly ARTIFACT: (artifact: SessionArtifactInput) => SessionDatabaseScope;
} = Object.freeze({
  ARTIFACT: (artifact: SessionArtifactInput): SessionDatabaseScope => {
    const { sessionPublicId, sessionTokenHash } = artifact;
    if ((sessionPublicId === undefined) === (sessionTokenHash === undefined)) {
      throw new ConfigurationError(
        'SessionDatabaseScope requires exactly one of sessionPublicId / sessionTokenHash.',
      );
    }
    if ((sessionPublicId ?? sessionTokenHash ?? '').length === 0) {
      throw new ConfigurationError('SessionDatabaseScope requires a non-empty artifact value.');
    }
    return { sessionPublicId, sessionTokenHash } as SessionDatabaseScope;
  },
});

// The session branch of withAppDatabaseContext: exactly one session-artifact
// GUC (the field present names it), always a fresh transaction (pre-auth flows
// never nest), HTTP timeouts kept. Only reachable through the exported app wrapper.
async function runSessionDatabaseContext<T>({
  scope,
  callback,
  readOnly,
}: {
  scope: SessionDatabaseScope;
  callback: (databaseHandle: WorkerContextDatabaseHandle) => Promise<T>;
  readOnly: boolean;
}): Promise<T> {
  const armed =
    scope.sessionPublicId !== undefined
      ? { guc: SESSION_CONTEXTS.sessionPublicId.guc, value: scope.sessionPublicId }
      : { guc: SESSION_CONTEXTS.sessionTokenHash.guc, value: scope.sessionTokenHash as string };
  const runPinned = (databaseHandle: RequestScopedPostgresDatabase) =>
    runWithPinnedDatabaseHandle({
      databaseHandle,
      callback: () => callback(brandWorkerContextDatabaseHandle(databaseHandle)),
    });
  return runPooledUnitOfWork<T>({
    path: 'session_context',
    readOnly,
    openTransaction: (enterTransaction) =>
      database.transaction(
        (transaction) => {
          const databaseHandle = transaction as unknown as RequestScopedPostgresDatabase;
          return enterTransaction({
            databaseHandle,
            settings: [buildLocalConfigStatement({ key: armed.guc, value: armed.value })],
            work: () => runPinned(databaseHandle),
          });
        },
        readOnly ? READ_ONLY_TRANSACTION : undefined,
      ),
  });
}

/**
 * A scope accepted by {@link withAppDatabaseContext} — a verified principal
 * (organization/user identity) or a pre-auth session artifact. Both run on the
 * shared `magnozy_be_app` pool; the scope alone decides which GUCs are armed.
 */
export type AppDatabaseScope = PrincipalDatabaseScope | SessionDatabaseScope;

/**
 * THE unit-of-work wrapper for the application (`magnozy_be_app`) pool: opens one
 * transaction, arms exactly the GUCs the scope carries, pins the handle in ALS,
 * and releases everything at COMMIT/ROLLBACK. The name states the connection
 * role; the scope states the identity — principal scopes arm
 * `app.current_user_public_id` / `app.current_organization_public_id`, session
 * scopes arm their single session-artifact GUC.
 *
 * @remarks
 * - **Algorithm:** dispatches on the scope brand. Principal scopes reuse a
 *   pinned same-organization unit of work (user GUC layered, no second
 *   checkout) and otherwise open a fresh transaction setting both identity
 *   GUCs in the round trip of its first statement; session scopes always open a fresh transaction
 *   (pre-auth flows never nest) and set the artifact GUC via
 *   {@link SESSION_CONTEXTS}.
 * - **Failure modes:** any callback error rolls the transaction back; the GUCs
 *   die with the transaction (`SET LOCAL` semantics — nothing to unset).
 * - **Side effects:** organization-bearing and session scopes take one pooled
 *   checkout, counted for the pool-exhaustion alerter and the
 *   `database_rls_checkout_hold_seconds` histogram.
 * - **Notes:** worker runtime lifts the HTTP statement/lock timeouts for
 *   job-scope units of work; HTTP paths keep the connection-level caps. This
 *   wrapper can only ever set identity/session GUCs — bypass GUCs
 *   (`app.global_*`, retention, audit-drain) have no path through it, pinned by
 *   its unit tests. External I/O (Stripe, S3, Resend) must not run inside the
 *   callback. The callback shape is deliberate — release is impossible to
 *   forget, commit-vs-rollback is automatic, and nesting reuses the transaction
 *   (see rls-architecture.md).
 */
/**
 * One-line human-readable rendering of any scope for logs and error context —
 * describes, never decides: public ids are shown (they are public), session
 * artifact VALUES are redacted to their field name.
 */
export function describeScope(
  scope: PrincipalDatabaseScope | SessionDatabaseScope | MaintenanceDatabaseScope,
): string {
  if ('source' in scope) {
    const parts = [
      scope.organizationPublicId ? `organization=${scope.organizationPublicId}` : undefined,
      scope.userPublicId ? `user=${scope.userPublicId}` : undefined,
    ].filter(Boolean);
    return `principal(${scope.source} ${parts.join(' ')})`;
  }
  if ('kind' in scope) {
    return `maintenance(${scope.kind})`;
  }
  const artifact = scope.sessionPublicId !== undefined ? 'sessionPublicId' : 'sessionTokenHash';
  return `session(${artifact} set)`;
}

// Observability only: stamp the active OTel span (when tracing is on) with what
// this unit of work is scoped to. Describes the scope — arms nothing, so it can
// never change row visibility. Public ids are safe span attributes.
function recordScopeOnActiveSpan(
  scope: PrincipalDatabaseScope | SessionDatabaseScope | MaintenanceDatabaseScope,
): void {
  try {
    const span = trace.getActiveSpan?.();
    if (!span) return;
    if ('source' in scope) {
      span.setAttribute('rls.scope.family', 'principal');
      span.setAttribute('rls.scope.source', scope.source);
      if (scope.organizationPublicId)
        span.setAttribute('rls.scope.organization_public_id', scope.organizationPublicId);
      if (scope.userPublicId) span.setAttribute('rls.scope.user_public_id', scope.userPublicId);
    } else if ('kind' in scope) {
      span.setAttribute('rls.scope.family', 'maintenance');
      span.setAttribute('rls.scope.kind', scope.kind);
    } else {
      span.setAttribute('rls.scope.family', 'session');
      span.setAttribute(
        'rls.scope.artifact',
        scope.sessionPublicId !== undefined ? 'sessionPublicId' : 'sessionTokenHash',
      );
    }
  } catch {
    // Tracing must never affect the data path.
  }
}

/**
 * THE entry point for application (RLS-enforcing) database work: picks the context that can
 * satisfy the scope and runs `callback` inside it.
 *
 * @remarks
 * The `source` discriminant selects the arm — a {@link PrincipalDatabaseScope} carries where the
 * identity came from and runs under the principal context; a {@link SessionDatabaseScope} has no
 * source and runs under the session context. The scope is recorded on the active span before
 * either arm runs, so a query's tenancy stays visible in the trace even when the callback throws.
 *
 * `readOnly: true` opens a `READ ONLY` transaction that answers without waiting for `COMMIT`, which
 * saves a round trip on a hot read. Set it only when nothing in the callback writes or locks rows:
 * Postgres refuses that (25006), so a wrongly marked unit fails loudly. It has no effect on a unit
 * that reuses a pinned transaction.
 */
export async function withAppDatabaseContext<T>({
  scope,
  callback,
  readOnly = false,
}: {
  scope: AppDatabaseScope;
  callback: (databaseHandle: WorkerContextDatabaseHandle) => Promise<T>;
  readOnly?: boolean;
}): Promise<T> {
  recordScopeOnActiveSpan(scope);
  return 'source' in scope
    ? runPrincipalDatabaseContext({ scope, callback, readOnly })
    : runSessionDatabaseContext({ scope, callback, readOnly });
}

/** One row of the maintenance-context registry — the GUC it arms and how its transaction is tuned. */
interface MaintenanceContextDefinition {
  /** The `app.*` GUC this kind sets to `'true'` — `null` for system-table kinds that require no tenant/user session GUC; role-based RLS may still apply. */
  readonly guc: MaintenanceBypassGuc | null;
  /** Open a Postgres transaction (default behavior). `false` = pin the shared pool handle without a transaction — for callbacks that perform external I/O and must not hold a checkout across network calls. */
  readonly opensTransaction: boolean;
  /** ALS context kind pinned for worker-runtime assertions. */
  readonly workerContextKind: WorkerDatabaseContextKind;
  /** Lift the HTTP statement/lock timeouts to the worker budget (bulk background work). */
  readonly appliesWorkerStatementTimeout: boolean;
  /** Human-readable description of access permitted by the scope's GUC or existing database-role grants and policies. */
  readonly grants: string;
}

/**
 * THE registry of maintenance (bypass) database contexts — the single source of
 * truth for every `app.*` bypass GUC: which GUC each kind arms, how its
 * transaction is tuned, and (via {@link MAINTENANCE_SCOPE}) the only values that
 * can enter {@link withMaintenanceDatabaseContext}.
 *
 * @remarks
 * - **Notes:** GUC-backed kinds enable specific RLS bypass policy arms — and only on the
 *   maintenance pool, since every arm also requires `current_user = 'magnozy_be_maintenance'`;
 *   system-table kinds rely on existing database-role grants and policies. Scopes are static
 *   frozen singletons (there is nothing per-request about maintenance authority), and
 *   which files may use each kind is pinned by
 *   `maintenance-context-confinement.policy.unit.test.ts`. Adding a kind means
 *   adding a row here and a confinement entry, plus a migration if new grants or
 *   policy arms are required.
 */
export const MAINTENANCE_CONTEXTS = {
  GLOBAL_RETENTION_CLEANUP: {
    guc: 'app.global_retention_cleanup',
    opensTransaction: true,
    workerContextKind: 'global_retention_cleanup',
    appliesWorkerStatementTimeout: true,
    grants: 'cross-tenant read/delete via the USING bypass arms on tenant policies',
  },
  SESSION_RETENTION_CLEANUP: {
    guc: 'app.session_retention_cleanup',
    opensTransaction: true,
    workerContextKind: 'session_retention_cleanup',
    appliesWorkerStatementTimeout: true,
    grants: 'cross-user delete on auth.sessions',
  },
  GLOBAL_ADMIN: {
    guc: 'app.global_admin',
    opensTransaction: true,
    workerContextKind: 'global_admin',
    appliesWorkerStatementTimeout: false,
    grants: 'cross-user/cross-tenant reads on auth.users, auth.auth_methods, audit.logs',
  },
  SYSTEM_AUDIT_INSERT: {
    guc: 'app.system_audit_insert',
    opensTransaction: true,
    workerContextKind: 'system_table',
    appliesWorkerStatementTimeout: false,
    grants: 'tenantless INSERT into audit.logs (organization_id IS NULL only)',
  },
  AUDIT_OUTBOX_DRAIN: {
    guc: 'app.audit_outbox_drain',
    opensTransaction: true,
    workerContextKind: 'audit_outbox_drain',
    appliesWorkerStatementTimeout: true,
    grants: 'exclusive SELECT/UPDATE/DELETE on audit.outbox',
  },
  SENDING_STATE: {
    guc: 'app.sending_state_access',
    opensTransaction: true,
    workerContextKind: 'sending_state',
    appliesWorkerStatementTimeout: false,
    grants:
      'exclusive SELECT/INSERT/UPDATE on app.sending_states (the one tenantless sending row, P16)',
  },
  APP_PARTITION_UPKEEP: {
    guc: null,
    opensTransaction: true,
    workerContextKind: 'system_table',
    appliesWorkerStatementTimeout: true,
    grants:
      'EXECUTE on app.fn_manage_time_partitions only — the SECURITY DEFINER part maker / dropper of the sixteen time-split app tables, granted to the maintenance role alone (feat-instagram-dm-sending WC-55, P410; one part per call with SCALED_SWEEPS_ENABLED, fix-dm-engine-hardening AW2); no table access of its own',
  },
  SYSTEM_TABLE_RETENTION: {
    guc: null,
    opensTransaction: true,
    workerContextKind: 'system_table',
    appliesWorkerStatementTimeout: true,
    grants: 'pure-DB bulk retention on system tables without tenant/user session requirements',
  },
  SYSTEM_TABLE_WORKER: {
    guc: null,
    opensTransaction: false,
    workerContextKind: 'system_table',
    appliesWorkerStatementTimeout: false,
    grants:
      'system-table access without tenant/user session requirements for workers doing external I/O — no transaction held across network calls',
  },
} as const satisfies Record<string, MaintenanceContextDefinition>;

/** Derived — the closed set of maintenance-context kinds; never declared separately. */
export type MaintenanceContextKind = keyof typeof MAINTENANCE_CONTEXTS;

declare const MAINTENANCE_SCOPE_BRAND: unique symbol;

/**
 * Unforgeable static scope for one maintenance (bypass) context — generic over
 * the kind so code can demand one specific authority at the type level.
 *
 * @remarks
 * The only instances are the frozen singletons in {@link MAINTENANCE_SCOPE};
 * the brand is compile-time only and `Object.freeze` prevents runtime mutation
 * of `kind` (which would otherwise be an authority-escalation vector).
 */
export interface MaintenanceDatabaseScope<
  K extends MaintenanceContextKind = MaintenanceContextKind,
> {
  readonly kind: K;
  readonly [MAINTENANCE_SCOPE_BRAND]: true;
}

/**
 * The static maintenance scopes — one frozen singleton per kind, derived from
 * {@link MAINTENANCE_CONTEXTS}. These are the ONLY values accepted by
 * {@link withMaintenanceDatabaseContext}; which files may reference each kind is
 * pinned by the confinement policy test.
 */
export const MAINTENANCE_SCOPE: {
  readonly [K in MaintenanceContextKind]: MaintenanceDatabaseScope<K>;
} = Object.freeze(
  Object.fromEntries(
    (Object.keys(MAINTENANCE_CONTEXTS) as MaintenanceContextKind[]).map((kind) => [
      kind,
      Object.freeze({ kind }),
    ]),
  ),
) as never;

/** Options for {@link withMaintenanceDatabaseContext}. */
export type MaintenanceDatabaseContextOptions = {
  /** When true, switch to the maintenance role (`setLocalMaintenanceRole`) so tests whose maintenance pool is privileged (the CI superuser) exercise the production bypass posture. */
  useMaintenanceDatabaseRole?: boolean;
};

/**
 * Runs a maintenance callback with the transaction and database context declared
 * by its scope. Transactional kinds pin a transaction in ALS and set the scope's
 * GUC when present. Nontransactional kinds pass the shared pool handle, pinning it
 * only in worker runtime so HTTP callers retain their existing request context.
 *
 * @remarks
 * - **Algorithm:** dispatches on `scope.kind` through {@link MAINTENANCE_CONTEXTS};
 *   the registry controls transaction use, GUCs, timeouts, and worker context kind.
 * - **Failure modes:** callback errors roll back transactional kinds and their
 *   transaction-local GUCs expire. Nontransactional kinds propagate errors without
 *   rolling back earlier writes; external I/O is not rolled back in either case.
 * - **Side effects:** transactional kinds open one Postgres transaction; configured
 *   kinds lift HTTP statement/lock timeouts to the worker budget. Nontransactional
 *   kinds hold no transaction or connection checkout across the callback.
 * - **SECURITY:** GUC-backed kinds enable specific RLS bypass policy arms, which also require
 *   the maintenance role — so they open only on the maintenance pool;
 *   system-table kinds rely on existing database-role grants and policies.
 *   Enter only from paths allowed by the confinement policy test: worker
 *   processors, admin-authorized routes, and trusted system flows. Never enter
 *   from a self-service request path.
 */
export async function withMaintenanceDatabaseContext<T>({
  scope,
  callback,
  options,
}: {
  scope: MaintenanceDatabaseScope;
  callback: (databaseHandle: WorkerContextDatabaseHandle) => Promise<T>;
  options?: MaintenanceDatabaseContextOptions | undefined;
}): Promise<T> {
  recordScopeOnActiveSpan(scope);
  const definition = MAINTENANCE_CONTEXTS[scope.kind];
  if (!definition.opensTransaction) {
    // Non-transactional kinds pin the shared pool handle so getRequestDatabase()
    // resolves in worker runtime WITHOUT holding a checkout across the callback's
    // external I/O (mail sends, BullMQ re-enqueues). Outside worker runtime the
    // handle is passed straight through with no ALS pinning — an HTTP caller
    // (stripe-webhook service, commit-dispatch executor) must not have its
    // pinned unit-of-work handle shadowed by the bare pool.
    const maintenancePool = resolveMaintenancePool();
    if (!isWorkerRuntime()) {
      return callback(
        brandWorkerContextDatabaseHandle(
          maintenancePool as unknown as RequestScopedPostgresDatabase,
        ),
      );
    }
    return runWithWorkerDatabaseContext({
      context: { kind: definition.workerContextKind },
      callback: () =>
        runWithPinnedDatabaseHandle({
          databaseHandle: maintenancePool as unknown as RequestScopedPostgresDatabase,
          callback: () =>
            callback(
              brandWorkerContextDatabaseHandle(
                maintenancePool as unknown as RequestScopedPostgresDatabase,
              ),
            ),
        }),
    });
  }
  return runPooledUnitOfWork<T>({
    path: 'maintenance_context',
    openTransaction: (enterTransaction) =>
      runWithWorkerDatabaseContext({
        context: { kind: definition.workerContextKind },
        callback: () =>
          resolveMaintenancePool().transaction((transaction) =>
            runMaintenanceTransaction({
              databaseHandle: transaction as unknown as RequestScopedPostgresDatabase,
              enterTransaction,
              definition,
              useMaintenanceDatabaseRole: options?.useMaintenanceDatabaseRole === true,
              callback,
            }),
          ),
      }),
  });
}

/**
 * The body of a transactional maintenance unit of work once its transaction is open: drop to the
 * maintenance role when asked, lift the statement caps when the kind does, arm the kind's bypass
 * GUC, and run the callback on the pinned handle.
 */
function runMaintenanceTransaction<T>(options: {
  databaseHandle: RequestScopedPostgresDatabase;
  enterTransaction: EnterTransaction<T>;
  definition: MaintenanceContextDefinition;
  useMaintenanceDatabaseRole: boolean;
  callback: (databaseHandle: WorkerContextDatabaseHandle) => Promise<T>;
}): Promise<T> {
  const { databaseHandle, definition, callback } = options;
  return options.enterTransaction({
    databaseHandle,
    settings: [
      ...(options.useMaintenanceDatabaseRole ? [buildMaintenanceRoleStatement()] : []),
      ...(definition.appliesWorkerStatementTimeout ? buildWorkerTimeoutStatements() : []),
      ...(definition.guc === null
        ? []
        : [buildLocalConfigStatement({ key: definition.guc, value: 'true' })]),
    ],
    work: () =>
      runWithPinnedDatabaseHandle({
        databaseHandle,
        callback: () => callback(brandWorkerContextDatabaseHandle(databaseHandle)),
      }),
  });
}
