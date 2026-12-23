import { createHash, randomBytes } from 'node:crypto';
import { env } from '@/shared/config/env.config.js';
import { ConflictError, ForbiddenError, NotFoundError } from '@/shared/errors/index.js';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
  type OrganizationPrincipalDatabaseScope,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationRepository } from '@/domains/tenancy/sub-domains/organization/organization.repository.js';
import { claimApiKeyLastUsedWrite } from './organization-api-key-last-used.throttle.js';
import type { OrganizationApiKeyRepository } from './organization-api-key.repository.js';
import type { AuthorizationService } from '@/domains/tenancy/sub-domains/permission/authorization.service.js';
import type { PermissionRepository } from '@/domains/tenancy/sub-domains/permission/permission.repository.js';
import {
  assertCallerCanGrantPermissionCodes,
  holdsEveryPermissionCode,
  resolveCallerHeldPermissionCodes,
  resolveGrantablePermissionCodes,
} from '@/domains/tenancy/sub-domains/permission/assert-grantable-permissions.util.js';
import type {
  OrganizationApiKeyOutput,
  CreateOrganizationApiKeyResult,
  OrganizationApiKeyAuthMatch,
} from './organization-api-key.types.js';
import {
  validateCreateOrganizationApiKey,
  validateUpdateOrganizationApiKey,
  validateListOrganizationApiKeysQuery,
} from './organization-api-key.validator.js';
import { serializeOrganizationApiKey } from './organization-api-key.serializer.js';
import {
  ORGANIZATION_API_KEY_PREFIX_DISPLAY_LENGTH,
  ORGANIZATION_API_KEY_RAW_SECRET_BYTE_LENGTH,
} from '@/shared/constants/limits.constants.js';

/**
 * What an API-key mutation knows of an API-key caller: its scopes stand in for held permissions.
 *
 * @remarks
 * - **Notes:** absent for a user caller, whose held set is read from the database; used by the
 *   role ordering over another member's key (B2-11).
 */
export interface OrganizationApiKeyActionOptions {
  callerApiKeyScopes?: readonly string[] | undefined;
}

/** Who acts on the organization's keys — what the role ordering and `can_manage` are read for. */
interface OrganizationApiKeyCaller {
  organizationPublicId: string;
  /** The acting user; `undefined` for an API key. */
  callerUserPublicId: string | undefined;
  /** An API key caller's scopes — its held set; `undefined` for a user. */
  callerApiKeyScopes: readonly string[] | undefined;
}

/** Answers, per key creator's internal id, whether the caller may change, rotate or revoke the key. */
type OrganizationApiKeyManageCheck = (createdByUserId: number | null) => Promise<boolean>;

function generateApiKey(): string {
  return `ak_${randomBytes(ORGANIZATION_API_KEY_RAW_SECRET_BYTE_LENGTH).toString('hex')}`;
}

function hashApiKey(key: string): string {
  return createHash('sha256').update(key, 'utf8').digest('hex');
}

function getKeyPrefix(key: string): string {
  return key.slice(0, ORGANIZATION_API_KEY_PREFIX_DISPLAY_LENGTH);
}

/**
 * Lifecycle service for organization-scoped API keys (CRUD, rotate, and
 * authenticate-by-prefix).
 *
 * @remarks
 * - **Algorithm:** create generates `ak_<hex>` of
 *   `ORGANIZATION_API_KEY_RAW_SECRET_BYTE_LENGTH` random bytes, derives a
 *   SHA-256 hash and a fixed-length prefix; only the hash + prefix are
 *   persisted. Authentication looks up active candidates by prefix, then
 *   defers the equality check to the caller-supplied `hashCompare`
 *   (constant-time), filters expired keys, and touches `last_used_at` on a
 *   match. Rotation soft-deletes the existing key and creates a new one
 *   with the same name and scopes; a fresh raw secret is returned.
 * - **Failure modes:** `NotFoundError` for missing organization or API key;
 *   validation errors propagate from the DTO validators.
 * - **Side effects:** persistent row writes (`create`, `update`,
 *   `softDelete`, `touchLastUsedAt`); mutations are wrapped in
 *   `withAppDatabaseContext` to satisfy RLS.
 * - **Notes:** raw secret is returned to the caller exactly once (creation
 *   and rotation responses); revocation = soft-delete or status flip to
 *   `REVOKED`; key prefix is non-secret and used purely as a lookup index.
 */
export class OrganizationApiKeyService {
  constructor(
    private readonly organizationRepository: OrganizationRepository,
    private readonly apiKeyRepository: OrganizationApiKeyRepository,
    private readonly authorizationService: AuthorizationService,
    private readonly permissionRepository: PermissionRepository,
  ) {}

  /**
   * One page of the organization's live keys, each with `can_manage` for this caller.
   *
   * @remarks
   * - **Algorithm:** inside the organization context — the keyset page, then each key's
   *   `can_manage` from {@link OrganizationApiKeyService.createManageCheck} (the caller's held set
   *   and each creator's codes read once per request — fix-lane-seven-edge-cases AK1).
   * - **Failure modes:** `ValidationError` for a bad query; `NotFoundError('Organization')`.
   */
  async list({
    scope,
    query,
    options,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    query: unknown;
    options?: OrganizationApiKeyActionOptions | undefined;
  }) {
    const organization_public_id = scope.organizationPublicId;
    const parsed = validateListOrganizationApiKeysQuery(query);
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.organizationRepository.findByPublicId(organization_public_id);
        if (!organization) throw new NotFoundError('Organization');
        const result = await this.apiKeyRepository.findByOrganizationId(
          organization.id,
          omitUndefined({
            after: parsed.after,
            limit: parsed.limit,
            q: parsed.q,
            sort: parsed.sort,
            order: parsed.order,
          }),
        );
        const canManage = this.createManageCheck({
          organizationPublicId: organization_public_id,
          callerUserPublicId: scope.userPublicId,
          callerApiKeyScopes: options?.callerApiKeyScopes,
        });
        const items: OrganizationApiKeyOutput[] = [];
        // One at a time on the unit's connection; the check reads each creator once.
        for (const row of result.items) {
          const can_manage = await canManage(row.created_by_user_id);
          items.push(serializeOrganizationApiKey({ row, organization_public_id, can_manage }));
        }
        return { ...result, items };
      },
    });
  }

  /**
   * One live key of the organization, with `can_manage` for this caller (fix-lane-seven-edge-cases
   * AK1).
   *
   * @remarks
   * - **Failure modes:** `NotFoundError('Organization' | 'API key')`.
   */
  async getByPublicId({
    scope,
    api_key_public_id,
    options,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    api_key_public_id: string;
    options?: OrganizationApiKeyActionOptions | undefined;
  }): Promise<OrganizationApiKeyOutput> {
    const organization_public_id = scope.organizationPublicId;
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.organizationRepository.findByPublicId(organization_public_id);
        if (!organization) throw new NotFoundError('Organization');
        const row = await this.apiKeyRepository.findByPublicId(api_key_public_id, organization.id);
        if (!row) throw new NotFoundError('API key');
        const can_manage = await this.createManageCheck({
          organizationPublicId: organization_public_id,
          callerUserPublicId: scope.userPublicId,
          callerApiKeyScopes: options?.callerApiKeyScopes,
        })(row.created_by_user_id);
        return serializeOrganizationApiKey({ row, organization_public_id, can_manage });
      },
    });
  }

  /**
   * Mints a key: the grant check on its scopes, then — under the organization's creation lock —
   * the per-organization cap and the insert. Returns the key, its raw secret (shown once) and
   * whether the scopes were defaulted.
   *
   * @remarks
   * - **Algorithm:** a body without `scopes` gets {@link resolveGrantablePermissionCodes} — the
   *   catalog limited to what the creator holds now, read from the database (change-sign-in AK4);
   *   the grant check then runs on the final list either way.
   * - **Failure modes:** `ValidationError` for a bad body; `ForbiddenError('errors:cannotGrantPermissionNotHeld')`
   *   for a scope the creator cannot grant, or a default that comes out empty (never a key without
   *   scopes); `ConflictError('errors:organizationApiKeyMaxReached')` at the cap; `NotFoundError`.
   * - **Side effects:** one `tenancy.api_keys` row.
   */
  async create({
    scope,
    body,
    created_by_user_public_id,
    options,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    body: unknown;
    created_by_user_public_id: string;
    options?: { expiresAtOverride?: Date | null } | undefined;
  }): Promise<CreateOrganizationApiKeyResult> {
    const organization_public_id = scope.organizationPublicId;
    const parsed = validateCreateOrganizationApiKey(body);
    const scopesDefaulted = parsed.scopes === undefined;
    const scopes =
      parsed.scopes ??
      (await resolveGrantablePermissionCodes({
        authorizationService: this.authorizationService,
        permissionRepository: this.permissionRepository,
        callerUserPublicId: created_by_user_public_id,
        organizationPublicId: organization_public_id,
      }));
    // The grant check returns early on an empty list, so an empty default must be refused here —
    // a key that holds nothing is never minted.
    if (scopes.length === 0) {
      throw new ForbiddenError('errors:cannotGrantPermissionNotHeld');
    }
    await assertCallerCanGrantPermissionCodes({
      authorizationService: this.authorizationService,
      permissionRepository: this.permissionRepository,
      callerUserPublicId: created_by_user_public_id,
      organizationPublicId: organization_public_id,
      requestedPermissionCodes: scopes,
    });
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.organizationRepository.findByPublicId(organization_public_id);
        if (!organization) throw new NotFoundError('Organization');
        // sec-r5-followup-ratelimit-dos-1 + audit-#8: serialize the per-organization count + insert with a
        // transaction-scoped advisory lock so concurrent creates cannot both pass the same count
        // and overshoot ORGANIZATION_API_KEY_MAX_PER_ORG. The lock auto-releases at commit.
        await this.apiKeyRepository.acquireCreationQuotaLock(organization.id);
        const activeCount = await this.apiKeyRepository.countActiveByOrganization(organization.id);
        if (activeCount >= env.ORGANIZATION_API_KEY_MAX_PER_ORG) {
          throw new ConflictError('errors:organizationApiKeyMaxReached', {
            max: env.ORGANIZATION_API_KEY_MAX_PER_ORG,
          });
        }
        const userId =
          await this.organizationRepository.resolveUserIdByPublicId(created_by_user_public_id);
        const rawKey = generateApiKey();
        const keyHash = hashApiKey(rawKey);
        const keyPrefix = getKeyPrefix(rawKey);
        // Rotation passes the replaced key's absolute expiry through `expiresAtOverride` (which may be
        // null = no expiry) so a time-boxed key does not silently become non-expiring on rotate. A
        // normal create resolves the expiry from the request's `expires_in_days` instead.
        let expiresAt: Date | null;
        if (options?.expiresAtOverride !== undefined) {
          expiresAt = options.expiresAtOverride;
        } else if (parsed.expires_in_days) {
          expiresAt = new Date();
          expiresAt.setUTCDate(expiresAt.getUTCDate() + parsed.expires_in_days);
        } else {
          expiresAt = null;
        }
        const row = await this.apiKeyRepository.create({
          organization_id: organization.id,
          name: parsed.name,
          key_hash: keyHash,
          key_prefix: keyPrefix,
          scopes,
          expires_at: expiresAt,
          created_by_user_id: userId,
        });
        // The caller made it, so the caller may manage it (AK1).
        const apiKey = serializeOrganizationApiKey({
          row,
          organization_public_id,
          can_manage: true,
        });
        return { api_key: apiKey, raw_key: rawKey, scopes_defaulted: scopesDefaulted };
      },
    });
  }

  /**
   * Renames a key, or turns it off (`REVOKED`) or on (`ACTIVE`).
   *
   * @remarks
   * - **Algorithm:** inside the organization context — the live key read `FOR NO KEY UPDATE`, role ordering
   *   over its creator ({@link OrganizationApiKeyService.assertCallerOutranksKeyCreator}), the grant
   *   check when the locked row is off and the change turns it on
   *   ({@link OrganizationApiKeyService.assertCanReactivate}), then the write.
   * - **Failure modes:** `NotFoundError('Organization' | 'API key')`; `ForbiddenError` from the role
   *   ordering or the grant check.
   * - **Side effects:** holds the key's row lock until commit, so a turn-off, turn-on or rotate of
   *   the same key at the same time waits and decides on the row this one left (bug 34, AK1).
   */
  async update({
    scope,
    api_key_public_id,
    body,
    updated_by_user_public_id,
    options,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    api_key_public_id: string;
    body: unknown;
    updated_by_user_public_id: string | undefined;
    options?: OrganizationApiKeyActionOptions | undefined;
  }): Promise<OrganizationApiKeyOutput> {
    const organization_public_id = scope.organizationPublicId;
    const parsed = validateUpdateOrganizationApiKey(body);
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.organizationRepository.findByPublicId(organization_public_id);
        if (!organization) throw new NotFoundError('Organization');
        // Locked, so a turn-off that commits first is seen here and the turn-on below is checked.
        const row = await this.apiKeyRepository.findByPublicIdForUpdate(
          api_key_public_id,
          organization.id,
        );
        if (!row) throw new NotFoundError('API key');
        await this.assertCallerOutranksKeyCreator({
          organizationPublicId: organization_public_id,
          createdByUserId: row.created_by_user_id,
          callerUserPublicId: updated_by_user_public_id,
          callerApiKeyScopes: options?.callerApiKeyScopes,
        });
        if (parsed.status === 'ACTIVE' && row.status !== 'ACTIVE') {
          await this.assertCanReactivate({
            organizationPublicId: organization_public_id,
            scopes: row.scopes,
            callerUserPublicId: updated_by_user_public_id,
          });
        }
        const userId =
          await this.organizationRepository.resolveUserIdByPublicId(updated_by_user_public_id);
        const updated = await this.apiKeyRepository.update(
          api_key_public_id,
          organization.id,
          omitUndefined(parsed),
          userId ?? null,
        );
        if (!updated) throw new NotFoundError('API key');
        // The change passed the role ordering, so the caller may manage it (AK1).
        return serializeOrganizationApiKey({
          row: updated,
          organization_public_id,
          can_manage: true,
        });
      },
    });
  }

  /**
   * Reactivating a revoked key brings its old secret and its stored scopes back to life — a
   * fresh grant of those scopes, so it passes the same grant check as {@link create}.
   *
   * @remarks
   * The caller must be a real user holding every scope on the key
   * ({@link assertCallerCanGrantPermissionCodes}); an API-key principal has no acting user and is
   * refused. Without this, an `api-key:manage` holder could PATCH a broader revoked key back to
   * ACTIVE and use its retained secret — authority neither creation nor rotation would grant.
   * The active-key cap needs no re-check: it counts every non-deleted key, revoked ones included,
   * so the reactivated key already holds its slot.
   */
  private async assertCanReactivate(options: {
    organizationPublicId: string;
    scopes: string[];
    callerUserPublicId: string | undefined;
  }): Promise<void> {
    await assertCallerCanGrantPermissionCodes({
      authorizationService: this.authorizationService,
      permissionRepository: this.permissionRepository,
      callerUserPublicId: options.callerUserPublicId,
      organizationPublicId: options.organizationPublicId,
      requestedPermissionCodes: options.scopes,
    });
  }

  /**
   * Role ordering for another member's key (B2-11): changing, rotating or revoking a key someone
   * else created takes holding every code its creator holds now — a lower-ranked manager cannot
   * revoke the owner's or an Admin's keys. A caller's own key, and a key whose creator is gone
   * (it no longer authenticates), are not checked. MUST run inside the organization's context.
   *
   * @remarks
   * - **Algorithm:** {@link OrganizationApiKeyService.createManageCheck} — the same rule that sets
   *   `can_manage` on every answer, so the website never offers what this refuses.
   * - **Failure modes:** `ForbiddenError('errors:apiKeyCreatorOutranksCaller')` with reason
   *   `api_key_creator_outranks_caller` (fix-lane-seven-edge-cases AK2).
   * - **Notes:** the creator's codes are read from the database, never the permission cache; an API
   *   key caller's held set is its scopes.
   */
  private async assertCallerOutranksKeyCreator(
    options: OrganizationApiKeyCaller & { createdByUserId: number | null },
  ): Promise<void> {
    if (await this.createManageCheck(options)(options.createdByUserId)) return;
    throw new ForbiddenError('errors:apiKeyCreatorOutranksCaller').withReason(
      'api_key_creator_outranks_caller',
    );
  }

  /**
   * The key rule for one caller (B2-11, fix-lane-seven-edge-cases AK1): the caller may change,
   * rotate or revoke a key when the key has no creator any more, the caller made it, its creator
   * holds no code, or the caller holds every code its creator holds now. MUST be called inside the
   * organization's context.
   *
   * @remarks
   * - **Algorithm:** the creator's public id (`resolveUserPublicIdByInternalId` — `null` once the
   *   user is gone) and codes (`resolveUserOrganizationPermissionsFromDatabase`, never the cache)
   *   are read once per creator; the caller's held set
   *   ({@link resolveCallerHeldPermissionCodes}) once, and only when a creator holds a code; the
   *   answer is {@link holdsEveryPermissionCode}.
   * - **Failure modes:** database errors surface to the caller.
   * - **Notes:** call the returned check one key at a time — its reads run on the unit's
   *   connection.
   */
  private createManageCheck(caller: OrganizationApiKeyCaller): OrganizationApiKeyManageCheck {
    let heldCodes: ReadonlySet<string> | undefined;
    const answers = new Map<number, boolean>();
    const decide = async (createdByUserId: number): Promise<boolean> => {
      const creatorUserPublicId =
        await this.organizationRepository.resolveUserPublicIdByInternalId(createdByUserId);
      if (creatorUserPublicId === null || creatorUserPublicId === caller.callerUserPublicId) {
        return true;
      }
      const creatorPermissionCodes =
        await this.authorizationService.resolveUserOrganizationPermissionsFromDatabase({
          userPublicId: creatorUserPublicId,
          organizationPublicId: caller.organizationPublicId,
        });
      if (creatorPermissionCodes.length === 0) return true;
      heldCodes ??= await resolveCallerHeldPermissionCodes({
        authorizationService: this.authorizationService,
        ...caller,
      });
      return holdsEveryPermissionCode({ held: heldCodes, required: creatorPermissionCodes });
    };
    return async (createdByUserId) => {
      if (createdByUserId === null) return true;
      const known = answers.get(createdByUserId);
      if (known !== undefined) return known;
      const answer = await decide(createdByUserId);
      answers.set(createdByUserId, answer);
      return answer;
    };
  }

  /**
   * Revokes (soft-deletes) a key of the organization.
   *
   * @remarks
   * - **Algorithm:** inside the organization context — the live key, role ordering over its creator
   *   ({@link OrganizationApiKeyService.assertCallerOutranksKeyCreator}), then the soft delete.
   * - **Failure modes:** `NotFoundError('Organization' | 'API key')`; `ForbiddenError` when the
   *   key's creator holds a code the caller does not (B2-11).
   * - **Notes:** no `FOR UPDATE` read — nothing here depends on `status` or `expires_at`, and the
   *   soft delete itself waits on the row and matches a live key only.
   */
  async delete({
    scope,
    api_key_public_id,
    options,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    api_key_public_id: string;
    options?: OrganizationApiKeyActionOptions | undefined;
  }): Promise<void> {
    const organization_public_id = scope.organizationPublicId;
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.organizationRepository.findByPublicId(organization_public_id);
        if (!organization) throw new NotFoundError('Organization');
        const row = await this.apiKeyRepository.findByPublicId(api_key_public_id, organization.id);
        if (!row) throw new NotFoundError('API key');
        await this.assertCallerOutranksKeyCreator({
          organizationPublicId: organization_public_id,
          createdByUserId: row.created_by_user_id,
          callerUserPublicId: scope.userPublicId,
          callerApiKeyScopes: options?.callerApiKeyScopes,
        });
        const deleted = await this.apiKeyRepository.softDelete(api_key_public_id, organization.id);
        if (!deleted) throw new NotFoundError('API key');
      },
    });
  }

  async authenticate({
    key_prefix,
    key_hash,
    hashCompare,
  }: {
    key_prefix: string;
    key_hash: string;
    hashCompare: (options: { storedHash: string; candidateHash: string }) => boolean;
  }): Promise<OrganizationApiKeyAuthMatch | null> {
    const candidates = await this.apiKeyRepository.findActiveByKeyPrefix(key_prefix);
    const now = new Date();
    for (const candidate of candidates) {
      if (!hashCompare({ storedHash: candidate.key_hash, candidateHash: key_hash })) continue;
      if (candidate.expires_at && candidate.expires_at <= now) continue;
      // Claim the write before opening anything. This was the only transaction an authenticated
      // API-key request opened, and it ran on every request even though the UPDATE inside it is
      // itself throttled to a minute — so the connection was held to execute a statement that
      // usually matched no row. The Redis claim moves that decision ahead of the BEGIN.
      if (await claimApiKeyLastUsedWrite(candidate.public_id)) {
        // The resolver already returned the owning organization public id (FORCE RLS on
        // tenancy.organizations means we cannot read it here without an organization context). Establish that
        // context so the last_used_at touch passes the api_keys tenant-isolation policy.
        await withAppDatabaseContext({
          scope: PRINCIPAL_SCOPE.VERIFIED({
            organizationPublicId: candidate.organization_public_id,
          }),
          callback: () =>
            this.apiKeyRepository.touchLastUsedAt(candidate.public_id, candidate.organization_id),
        });
      }
      return {
        public_id: candidate.public_id,
        organization_public_id: candidate.organization_public_id,
        scopes: candidate.scopes,
      };
    }
    return null;
  }

  /**
   * Rotates a key: retires it and mints its replacement with the same name, scopes and expiry.
   *
   * @remarks
   * - **Algorithm:** inside the organization context — the live key read `FOR NO KEY UPDATE`, role ordering
   *   over its creator ({@link OrganizationApiKeyService.assertCallerOutranksKeyCreator}), the
   *   expiry check, the status check, then the guarded retire and
   *   {@link OrganizationApiKeyService.create}.
   * - **Failure modes:** `NotFoundError('Organization' | 'API key')`; `ForbiddenError` when the
   *   key's creator holds a code the caller does not (B2-11); `ConflictError('errors:apiKeyExpired')`
   *   reason `api_key_expired` when `expires_at` has passed — nothing is retired
   *   (fix-lane-seven-edge-cases AK3); `ConflictError('errors:apiKeyRevoked')` reason
   *   `api_key_revoked` when the key is turned off — nothing is retired; an expired key answers
   *   `api_key_expired` first (fix-inbox-keys-audit-and-invites AK1); a
   *   rotate that waited behind another rotate or a revoke finds no key (`NotFoundError`);
   *   `ConflictError('errors:apiKeyRotationConflict')` is the backstop when the retire matches
   *   nothing.
   */
  async rotate({
    scope,
    api_key_public_id,
    created_by_user_public_id,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    api_key_public_id: string;
    created_by_user_public_id: string;
  }): Promise<CreateOrganizationApiKeyResult> {
    const organization_public_id = scope.organizationPublicId;
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization =
          await this.organizationRepository.findByPublicId(organization_public_id);
        if (!organization) throw new NotFoundError('Organization');
        // Locked: the expiry and status checks below hold until the retire (bug 34, AK1).
        const existing = await this.apiKeyRepository.findByPublicIdForUpdate(
          api_key_public_id,
          organization.id,
        );
        if (!existing) throw new NotFoundError('API key');
        // Rotating retires the key, so it takes the same role ordering as a revoke (B2-11).
        await this.assertCallerOutranksKeyCreator({
          organizationPublicId: organization_public_id,
          createdByUserId: existing.created_by_user_id,
          callerUserPublicId: created_by_user_public_id,
          callerApiKeyScopes: undefined,
        });
        // An expired key is past rotating: its replacement would keep the same past expiry and be
        // dead on arrival. Refused before the retire, so the key stays listed and can still be
        // revoked (fix-lane-seven-edge-cases AK3, C3).
        if (existing.expires_at !== null && existing.expires_at <= new Date()) {
          throw new ConflictError('errors:apiKeyExpired').withReason('api_key_expired');
        }
        // A turned-off key comes back only through `update`, which checks the caller may grant its
        // scopes; its replacement would be ACTIVE. After the expiry check: turning an expired key on
        // would not make it rotatable, so "create a new key" is the answer that helps (bug 34, AK1).
        if (existing.status !== 'ACTIVE') {
          throw new ConflictError('errors:apiKeyRevoked').withReason('api_key_revoked');
        }
        // Only the rotation that retires the key mints the replacement. The row lock above already
        // makes a second rotate or a revoke wait (it then finds no key: 404); the guard stays so a
        // retire that matched nothing can never mint a duplicate.
        const retired = await this.apiKeyRepository.softDelete(api_key_public_id, organization.id);
        if (!retired) {
          throw new ConflictError('errors:apiKeyRotationConflict');
        }
        return this.create({
          scope,
          // A key stored before #21 may list a scope twice; `create` now refuses a repeat, so the
          // replacement takes each stored scope once.
          body: { name: existing.name, scopes: [...new Set(existing.scopes)] },
          created_by_user_public_id,
          options: { expiresAtOverride: existing.expires_at },
        });
      },
    });
  }
}
