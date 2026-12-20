import type { FastifyReply, FastifyRequest } from 'fastify';
import { ForbiddenError, NotFoundError, ValidationError } from '@/shared/errors/index.js';
import { successResponse } from '@/shared/utils/http/response.util.js';
import { getRequestIdentifier, requireAuth } from '@/shared/utils/http/request.util.js';
import { redisConnection } from '@/infrastructure/cache/redis.client.js';
import { recordRecentStepUp } from '@/shared/utils/auth/recent-step-up.util.js';
import { recordScopedAuditEvent } from '@/shared/utils/infrastructure/audit-request-context.util.js';
import {
  type LoginAuditSource,
  recordLoginAuditEvent,
  recordLoginFailureAuditEvent,
  recordTrustedDeviceAudit,
} from '@/domains/auth/shared/audit-login.util.js';
import {
  clearMfaChallengeCookie,
  clearTrustedDeviceCookie,
  getIpAddress,
  readMfaChallengeCookie,
  setSessionCookie,
  setTrustedDeviceCookie,
} from '@/domains/auth/auth.http.util.js';
import { getUserAgent } from '@/shared/utils/http/user-agent.util.js';
import {
  validateMfaMethodIdParam,
  validateMfaRecoveryCodesRegenerate,
} from '@/domains/auth/auth.validator.js';
import { AuthSerializer } from '@/domains/auth/auth.serializer.js';
import type { AuthContainer } from '@/domains/auth/auth.container.js';
import { toSupportedLanguage } from '@/shared/constants/i18n.constants.js';
import { ACCOUNT_SECURITY_NOTICE } from '@/domains/auth/sub-domains/auth-method/events/auth.events.js';

type AuthMfaHandlersDependencies = Pick<AuthContainer, 'mfaService' | 'authMethodService'>;

/**
 * Best-effort discriminator for a FAILED MFA login attempt, inferred from which credential field the
 * request carried (the service threw before returning a factor). Defaults to `mfa_totp` when neither
 * field is a string, so the audit `source` is never blank.
 */
function mfaLoginSourceFromBody(body: unknown): LoginAuditSource {
  if (body !== null && typeof body === 'object' && 'recovery_code' in body) {
    const recoveryCode = (body as { recovery_code?: unknown }).recovery_code;
    if (typeof recoveryCode === 'string' && recoveryCode.length > 0) return 'mfa_recovery_code';
  }
  return 'mfa_totp';
}

/**
 * Whether a failed `POST /auth/mfa/login` ended the ticket the `mfa_challenge` cookie carries, so the
 * cookie is cleared with the error (feat-launch-ui-api-gaps 4-D5): the ticket is read with `GETDEL`
 * right after the body passes validation, so every later failure spent it — or found none
 * (`mfa_session_invalid`). A body `ValidationError` spent nothing, and a body that names another
 * ticket (a second tab's) leaves the cookie's alone.
 */
function failureEndedCookieTicket(options: {
  error: unknown;
  body: unknown;
  cookieMfaSessionToken: string | undefined;
}): boolean {
  if (options.cookieMfaSessionToken === undefined) return false;
  if (options.error instanceof ValidationError) return false;
  const bodyToken =
    options.body !== null && typeof options.body === 'object' && 'mfa_session_token' in options.body
      ? (options.body as { mfa_session_token?: unknown }).mfa_session_token
      : undefined;
  const trimmedBodyToken = typeof bodyToken === 'string' ? bodyToken.trim() : '';
  return trimmedBodyToken === '' || trimmedBodyToken === options.cookieMfaSessionToken;
}

/** Builds the MFA Fastify handlers: `readMfaChallenge` (the pending 2FA step, read through the `mfa_challenge` cookie without spending it), `verifyMfaLogin` (public login completion via `mfa_session_token` or the cookie), `verifyMfa` (authenticated step-up), `enrollMfa`, `confirmEnrollMfa`, `regenerateRecoveryCodes`, `listMfaMethods`, and `deleteMfa`. */
export function createAuthMfaHandlers({
  mfaService,
  authMethodService,
}: AuthMfaHandlersDependencies) {
  return {
    // feat-launch-ui-api-gaps 4-D3: the pending 2FA step after a reload — never spends the ticket.
    readMfaChallenge: async (request: FastifyRequest, reply: FastifyReply) => {
      const mfaSessionToken = readMfaChallengeCookie(request);
      let challenge: Awaited<ReturnType<typeof mfaService.readChallenge>>;
      try {
        challenge = await mfaService.readChallenge({ mfaSessionToken });
      } catch (error) {
        // 4-A4: a stale cookie (its ticket unknown, spent or expired) is cleared with the 404.
        if (mfaSessionToken !== undefined && error instanceof NotFoundError) {
          clearMfaChallengeCookie(reply);
        }
        throw error;
      }
      return successResponse({
        data: AuthSerializer.mfaChallenge(challenge),
        request_id: getRequestIdentifier(request),
      });
    },
    verifyMfaLogin: async (request: FastifyRequest, reply: FastifyReply) => {
      const ipAddress = getIpAddress(request);
      const userAgent = getUserAgent(request) ?? undefined;
      // 4-D5: the cookie stands in when the body omits mfa_session_token (the body wins).
      const cookieMfaSessionToken = readMfaChallengeCookie(request);
      let data: Awaited<ReturnType<typeof mfaService.verifyLoginMfa>>;
      try {
        data = await mfaService.verifyLoginMfa({
          body: request.body,
          cookieMfaSessionToken,
          ipAddress,
          userAgent,
        });
      } catch (error) {
        if (failureEndedCookieTicket({ error, body: request.body, cookieMfaSessionToken })) {
          clearMfaChallengeCookie(reply);
        }
        // The second factor failed/locked out — record the symmetric failure event (no actor id is
        // asserted; the failed-attempt source + IP are what an investigator queries on).
        await recordLoginFailureAuditEvent({
          request,
          source: mfaLoginSourceFromBody(request.body),
          error,
        });
        throw error;
      }
      setSessionCookie({
        reply,
        sessionPublicId: data.session_public_id,
        refreshSecret: data.session_refresh_secret,
      });
      // 4-D5: the 2FA step is over — the pending-challenge cookie goes with it.
      if (cookieMfaSessionToken !== undefined) clearMfaChallengeCookie(reply);
      // The session is minted HERE (after the second factor), so this is where the login is audited.
      // The source encodes the factor; for a recovery code, recordLoginAuditEvent also emits the
      // dedicated high-severity `auth.mfa.recovery_code_used` signal (the TOTP-bypass break-glass
      // path an incident responder must be able to find), attributed to the same user.
      const source: LoginAuditSource =
        data.factor === 'recovery_code' ? 'mfa_recovery_code' : 'mfa_totp';
      await recordLoginAuditEvent({ request, loginResult: data, source });
      // AT17: "trust this device" — the cookie carries the raw token; the row holds its hash.
      if (data.trusted_device) {
        setTrustedDeviceCookie({ reply, token: data.trusted_device.token });
        await recordTrustedDeviceAudit({
          request,
          actorUserPublicId: data.trusted_device.user_public_id,
          action: 'auth.trusted_device.create',
          trustedDeviceIds: [data.trusted_device.public_id],
        });
        await recordTrustedDeviceAudit({
          request,
          actorUserPublicId: data.trusted_device.user_public_id,
          action: 'auth.trusted_device.revoke',
          trustedDeviceIds: data.trusted_device.revoked_public_ids,
          reason: 'over_limit',
        });
      }
      return successResponse({
        data: AuthSerializer.accessToken(data),
        request_id: getRequestIdentifier(request),
      });
    },
    verifyMfa: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      let data: Awaited<ReturnType<typeof mfaService.verify>>;
      try {
        data = await mfaService.verify({
          userPublicId: auth.userId,
          sessionPublicId: auth.sessionPublicId,
          body: request.body,
        });
      } catch (error) {
        await recordScopedAuditEvent({
          request,
          input: {
            actorUserPublicId: auth.userId,
            action: 'auth.mfa.step_up_failure',
            resource_type: 'mfa_method',
            severity: 'INFO',
          },
        });
        throw error;
      }
      // Step-up sentinel is per-(user, session) (sec-A2); fail closed if session id is missing.
      if (!auth.sessionPublicId) {
        throw new ForbiddenError('errors:recentStepUpRequired');
      }
      await recordRecentStepUp({
        redis: redisConnection,
        userPublicId: auth.userId,
        sessionPublicId: auth.sessionPublicId,
        // A-1: a provisional factor (enrolled under an email-code window) opens only a weak window.
        factor: data.factor,
      });
      // The session has now proved a second factor: organizations requiring MFA admit it
      // (switch / refresh re-mint its token with `amr: ['mfa']`) — marked under the credential
      // lock, only while the person still holds 2FA (re-review of #28).
      await mfaService.markSessionSecondFactorProved({
        userPublicId: auth.userId,
        sessionPublicId: auth.sessionPublicId,
      });
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'auth.mfa.step_up',
          resource_type: 'mfa_method',
          metadata: { factor: data.factor },
        },
      });
      return successResponse({
        data: AuthSerializer.mfaVerified({ verified: data.verified }),
        request_id: getRequestIdentifier(request),
      });
    },
    enrollMfa: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      const data = await mfaService.enrollInit({ userPublicId: auth.userId, body: request.body });
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'auth.mfa.enroll_init',
          resource_type: 'mfa_method',
        },
      });
      return successResponse({
        data: AuthSerializer.mfaEnroll(data),
        request_id: getRequestIdentifier(request),
      });
    },
    confirmEnrollMfa: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      const data = await mfaService.enrollConfirm({
        userPublicId: auth.userId,
        sessionPublicId: auth.sessionPublicId,
        body: request.body,
      });
      // Confirming enrollment verified a fresh code from the new factor — a second factor proven
      // on this session, so an invited user who must enroll can enter an MFA-required organization.
      if (auth.sessionPublicId) {
        await mfaService.markSessionSecondFactorProved({
          userPublicId: auth.userId,
          sessionPublicId: auth.sessionPublicId,
        });
      }
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'auth.mfa.enroll_confirm',
          resource_type: 'mfa_method',
          metadata: { mfa_method_id: data.method_public_id },
        },
      });
      await authMethodService.sendAccountSecurityNotice({
        userPublicId: auth.userId,
        notice: ACCOUNT_SECURITY_NOTICE.FACTOR_ENROLLED,
        locale: toSupportedLanguage(request.language),
      });
      return successResponse({
        data: AuthSerializer.mfaEnrollConfirm(data),
        request_id: getRequestIdentifier(request),
      });
    },
    // change-sign-in route 12 (MF1–MF5): the strong re-sign-in is the route's preHandler.
    regenerateRecoveryCodes: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      validateMfaRecoveryCodesRegenerate(request.body);
      const data = await mfaService.regenerateRecoveryCodes({ userPublicId: auth.userId });
      // After the commit; never a code in the metadata (MF5).
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'auth.mfa.recovery_codes_regenerate',
          resource_type: 'mfa_method',
          severity: 'WARNING',
          metadata: { mfa_method_id: data.method_public_id },
        },
      });
      // Best effort: a mail outage never fails the route (the codes are already replaced).
      await authMethodService.sendAccountSecurityNotice({
        userPublicId: auth.userId,
        notice: ACCOUNT_SECURITY_NOTICE.RECOVERY_CODES_CHANGED,
        locale: toSupportedLanguage(request.language),
      });
      return successResponse({
        data: AuthSerializer.mfaRecoveryCodes(data),
        request_id: getRequestIdentifier(request),
      });
    },
    deleteMfa: async (
      request: FastifyRequest<{ Params: { mfa_method_id: string } }>,
      reply: FastifyReply,
    ) => {
      const auth = requireAuth(request);
      const mfaMethodId = validateMfaMethodIdParam(request.params.mfa_method_id);
      const removal = await mfaService.deleteMfa({
        userPublicId: auth.userId,
        mfaMethodPublicId: mfaMethodId,
      });
      await recordScopedAuditEvent({
        request,
        input: {
          actorUserPublicId: auth.userId,
          action: 'auth.mfa.delete',
          resource_type: 'mfa_method',
          metadata: { mfa_method_id: mfaMethodId },
        },
      });
      // AT17: 2FA turned off ended every trusted device — this browser's cookie is dead too.
      if (removal.revoked_trusted_device_ids.length > 0) {
        clearTrustedDeviceCookie(reply);
      }
      await recordTrustedDeviceAudit({
        request,
        actorUserPublicId: auth.userId,
        action: 'auth.trusted_device.revoke',
        trustedDeviceIds: removal.revoked_trusted_device_ids,
        reason: 'mfa_off',
      });
      return reply.code(204).send();
    },
    listMfaMethods: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      const data = await mfaService.listMfaMethods(auth.userId);
      return successResponse({ data, request_id: getRequestIdentifier(request) });
    },
  };
}
