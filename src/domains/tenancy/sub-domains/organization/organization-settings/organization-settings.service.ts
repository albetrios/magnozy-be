import { ForbiddenError, NotFoundError } from '@/shared/errors/index.js';
import { omitUndefined } from '@/shared/utils/validation/omit-undefined.util.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
  type OrganizationPrincipalDatabaseScope,
} from '@/infrastructure/database/contexts/database-context.js';
import type { OrganizationRepository } from '@/domains/tenancy/sub-domains/organization/organization.repository.js';
import type { UserService } from '@/domains/user/user.service.js';
import type { OrganizationSettingsRepository } from './organization-settings.repository.js';
import type {
  OrganizationDefaultLocale,
  OrganizationSettingsOutput,
} from './organization-settings.types.js';
import { validateUpdateOrganizationSettings } from './organization-settings.validator.js';
import { serializeOrganizationSettings } from './organization-settings.serializer.js';
import {
  getCachedOrganizationDefaultLocale,
  invalidateCachedOrganizationDefaultLocale,
  setCachedOrganizationDefaultLocale,
} from './i18n-locale.cache.js';
import { invalidateOrganizationMfaPolicy } from './organization-mfa-policy.js';
import { assertCallerOwnsOrganization } from '@/domains/tenancy/sub-domains/organization/organization-owner.js';

/**
 * Read/write service for the per-organization settings row plus two
 * unscoped helpers used during authentication.
 *
 * @remarks
 * - **Algorithm:** `get` and `update` take the token-minted
 *   {@link OrganizationPrincipalDatabaseScope} from the controller and run inside
 *   `withAppDatabaseContext` (RLS) — they lazily upsert the row when
 *   missing; `update` strips undefined fields with `omitUndefined` so PATCH
 *   semantics preserve unchanged columns.
 *   `resolveDefaultLocaleForOrganization` falls back to `'en'` when nothing
 *   is configured. `userHasOrganizationRequiringMfa` is delegated to the
 *   repository's unscoped query (no tenant context yet at login time).
 * - **Failure modes:** `NotFoundError('Organization')` when the parent
 *   organization is missing or invisible under RLS; validation errors
 *   propagate from {@link validateUpdateOrganizationSettings}.
 * - **Side effects:** `upsert` writes to `tenancy.organization_settings`;
 *   no events are emitted and no external I/O is performed.
 * - **Notes:** the locale and MFA helpers intentionally bypass tenant RLS
 *   because they run during login flow before the tenant cookie/header is
 *   resolved.
 */
export class OrganizationSettingsService {
  constructor(
    private readonly organizationRepository: OrganizationRepository,
    private readonly settingsRepository: OrganizationSettingsRepository,
    /** Reads whether the caller holds 2FA now (#28 review) — the token's mark can outlive it. */
    private readonly userService: Pick<UserService, 'requireUserRecordByPublicId'>,
  ) {}

  async get(scope: OrganizationPrincipalDatabaseScope): Promise<OrganizationSettingsOutput> {
    return withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationRepository.findByPublicId(
          scope.organizationPublicId,
        );
        if (!organization) throw new NotFoundError('Organization');
        const settings = await this.settingsRepository.findByOrganizationId(organization.id);
        if (!settings) {
          const created = await this.settingsRepository.upsert(organization.id, {});
          return serializeOrganizationSettings({
            organization_public_id: organization.public_id,
            row: created,
          });
        }
        return serializeOrganizationSettings({
          organization_public_id: organization.public_id,
          row: settings,
        });
      },
    });
  }

  /**
   * Upserts the organization's settings (PATCH semantics) and drops the caches a change outdates.
   *
   * @remarks
   * - **Algorithm:** validates the body, then inside the caller's RLS scope finds the organization
   *   and, when the body carries `security_policy` (#28 ACC-4), checks that the caller is its Owner
   *   and that a caller turning `mfa_required` on has proved 2FA on this session AND still holds it
   *   (their user row's `is_mfa_enabled`, read before the unit: a token's `amr` outlives a removed
   *   last factor until it expires) — so the Owner can never lock themself out with their own rule.
   *   Then one upsert of the sent fields.
   * - **Failure modes:** `ValidationError` on a bad body; `NotFoundError('Organization')`;
   *   `ForbiddenError('errors:onlyOwnerCanChangeSecurityPolicy')` reason `owner_only`;
   *   `ForbiddenError('errors:organizationMfaRuleNeedsOwnMfa')` reason `mfa_required`. The route's
   *   preHandlers already asked for `organization:update` and, for `security_policy`, a recent
   *   strong step-up.
   * - **Side effects:** writes `tenancy.organization_settings`; after the commit drops the locale
   *   cache (a `default_locale` change) and the MFA-policy cache (a `security_policy` change).
   */
  async update({
    scope,
    body,
    caller,
  }: {
    scope: OrganizationPrincipalDatabaseScope;
    body: unknown;
    /** Who is writing: their user public id (none for an API key) and whether this session proved 2FA. */
    caller: { userPublicId: string | undefined; isMfaVerified: boolean };
  }): Promise<OrganizationSettingsOutput> {
    const parsed = validateUpdateOrganizationSettings(body);
    const turnsMfaRuleOn = parsed.security_policy?.mfa_required === true;
    const holdsOwnMfa =
      turnsMfaRuleOn && caller.isMfaVerified && caller.userPublicId !== undefined
        ? (await this.userService.requireUserRecordByPublicId(caller.userPublicId)).is_mfa_enabled
        : false;
    const result = await withAppDatabaseContext({
      scope,
      callback: async () => {
        const organization = await this.organizationRepository.findByPublicId(
          scope.organizationPublicId,
        );
        if (!organization) throw new NotFoundError('Organization');
        if (parsed.security_policy !== undefined) {
          // #28 ACC-4: the policy decides who may use the team — the Owner's call alone.
          await assertCallerOwnsOrganization({
            organizationRepository: this.organizationRepository,
            organization,
            callerUserPublicId: caller.userPublicId,
            messageKey: 'errors:onlyOwnerCanChangeSecurityPolicy',
          });
          if (turnsMfaRuleOn && !holdsOwnMfa) {
            throw new ForbiddenError('errors:organizationMfaRuleNeedsOwnMfa').withReason(
              'mfa_required',
            );
          }
        }
        const updated = await this.settingsRepository.upsert(
          organization.id,
          omitUndefined({
            is_email_notifications_enabled: parsed.is_email_notifications_enabled,
            default_locale: parsed.default_locale,
            security_policy: parsed.security_policy as object | undefined,
          }),
        );
        return serializeOrganizationSettings({
          organization_public_id: organization.public_id,
          row: updated,
        });
      },
    });
    // sec-M1: drop the i18n locale cache for the organization so a dashboard switch
    // is reflected in the next request rather than waiting for the TTL.
    // Outside the DB context (cache write must not roll back with the organization tx).
    if (parsed.default_locale !== undefined) {
      await invalidateCachedOrganizationDefaultLocale(scope.organizationPublicId);
    }
    // A security-policy change (e.g. turning `mfa_required` on) must apply to the next request,
    // not after the policy cache's TTL.
    if (parsed.security_policy !== undefined) {
      await invalidateOrganizationMfaPolicy(scope.organizationPublicId);
    }
    return result;
  }

  async resolveDefaultLocaleForOrganization(
    organizationPublicId: string,
  ): Promise<OrganizationDefaultLocale> {
    /**
     * sec-M1: Redis cache short-circuits the SECURITY DEFINER DB call on every
     * pre-auth i18n preHandler hit. Without it, every unauthenticated request
     * authenticated without `Accept-Language`
     * triggers a DB round-trip — distributed attackers can drive thousands of
     * pre-auth lookups per second and use the differential response language
     * as an organization-existence oracle. The cache stores the canonical
     * `'en'` fallback too, so unknown ids stop hitting the DB after the first
     * lookup. Mutations to `default_locale` (via `update`) invalidate the
     * cache so a dashboard change is visible on the next request.
     */
    const cached = await getCachedOrganizationDefaultLocale(organizationPublicId);
    if (cached !== null) {
      return cached as OrganizationDefaultLocale;
    }
    const locale = await withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId: organizationPublicId }),
      callback: async () => {
        const found =
          await this.settingsRepository.findDefaultLocaleByOrganizationPublicId(
            organizationPublicId,
          );
        return found ?? 'en';
      },
    });
    await setCachedOrganizationDefaultLocale({ organizationPublicId, locale });
    return locale;
  }

  async userHasOrganizationRequiringMfa(userId: number): Promise<boolean> {
    return this.settingsRepository.userHasOrganizationRequiringMfa(userId);
  }
}
