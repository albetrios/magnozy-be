import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import { updateOrganizationSettingsDto } from '@/domains/tenancy/sub-domains/organization/organization-settings/organization-settings.dto.js';
import { validateUpdateOrganizationSettings } from '@/domains/tenancy/sub-domains/organization/organization-settings/organization-settings.validator.js';

const MFA_REQUIRED_NOT_BOOLEAN_KEY = 'errors:validation.mfaRequiredNotBoolean';

function captureValidationError(data: unknown): ValidationError {
  try {
    validateUpdateOrganizationSettings(data);
  } catch (error) {
    if (error instanceof ValidationError) return error;
    throw error;
  }
  throw new Error('expected validateUpdateOrganizationSettings to throw a ValidationError');
}

describe('organization-settings validators', () => {
  it('validateUpdateOrganizationSettings accepts flags', () => {
    expect(validateUpdateOrganizationSettings({ is_email_notifications_enabled: false })).toEqual({
      is_email_notifications_enabled: false,
    });
  });

  it('accepts a normal security_policy record', () => {
    const result = validateUpdateOrganizationSettings({
      security_policy: { require_mfa: true, max_sessions: 5 },
    });
    expect(result.security_policy).toEqual({ require_mfa: true, max_sessions: 5 });
  });

  it('route-audit hardening: rejects constructor / prototype keys in security_policy', () => {
    for (const key of ['constructor', 'prototype']) {
      expect(() => validateUpdateOrganizationSettings({ security_policy: { [key]: 'x' } })).toThrow(
        ValidationError,
      );
    }
  });

  it('route-audit C4: rejects an explicit __proto__ key in security_policy (raw scan before Zod)', () => {
    // A computed-key `['__proto__']` is an OWN property; the validator's raw-key scan rejects it
    // BEFORE Zod (which would otherwise silently drop it and return 200). No pollution either way.
    expect(() =>
      validateUpdateOrganizationSettings({ security_policy: { ['__proto__']: 'x', safe: 'ok' } }),
    ).toThrow(ValidationError);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  // #23 (D11): sign-in enforces only `mfa_required === true`, so a value that merely looks true
  // must be refused instead of saved and shown as on while nothing is enforced.
  describe('security_policy.mfa_required must be a boolean (#23)', () => {
    it.each([
      ['the string "true"', 'true'],
      ['the number 1', 1],
      ['the string "yes"', 'yes'],
      ['null', null],
    ])(
      'refuses %s with the mfaRequiredNotBoolean key on field security_policy',
      (_label, value) => {
        const parsed = updateOrganizationSettingsDto.safeParse({
          security_policy: { mfa_required: value },
        });
        expect(parsed.success).toBe(false);
        expect(parsed.error?.issues).toEqual([
          expect.objectContaining({
            path: ['security_policy'],
            message: MFA_REQUIRED_NOT_BOOLEAN_KEY,
          }),
        ]);

        const error = captureValidationError({ security_policy: { mfa_required: value } });
        expect(error.statusCode).toBe(400);
        expect(error.errors).toHaveLength(1);
        expect(error.errors?.[0]?.field).toBe('security_policy');
        // Translated when i18next is initialized in this worker, the raw key otherwise.
        expect([MFA_REQUIRED_NOT_BOOLEAN_KEY, enErrors.validation.mfaRequiredNotBoolean]).toContain(
          error.errors?.[0]?.message,
        );
      },
    );

    it.each([true, false])('accepts mfa_required %s', (value) => {
      expect(
        validateUpdateOrganizationSettings({ security_policy: { mfa_required: value } }),
      ).toEqual({ security_policy: { mfa_required: value } });
    });

    it('keeps the scalar union for every other key, beside a boolean mfa_required', () => {
      const securityPolicy = {
        mfa_required: true,
        session_timeout_minutes: 30,
        allowed_domain: 'example.com',
        sso_enforced: 'yes',
        note: null,
      };
      expect(validateUpdateOrganizationSettings({ security_policy: securityPolicy })).toEqual({
        security_policy: securityPolicy,
      });
    });
  });
});
