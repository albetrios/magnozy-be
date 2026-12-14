import type { FastifyReply, FastifyRequest } from 'fastify';
import { successResponse } from '@/shared/utils/http/response.util.js';
import { getRequestIdentifier, requireAuth } from '@/shared/utils/http/request.util.js';
import {
  clearTrustedDeviceCookie,
  readTrustedDeviceCookie,
} from '@/domains/auth/auth.http.util.js';
import type { AuthContainer } from '@/domains/auth/auth.container.js';
import { recordTrustedDeviceAudit } from '@/domains/auth/shared/audit-login.util.js';
import { serializeTrustedDevices } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.serializer.js';
import { validateTrustedDeviceIdParam } from '@/domains/auth/sub-domains/auth-trusted-device/auth-trusted-device.validator.js';

type AuthTrustedDeviceHandlersDependencies = Pick<AuthContainer, 'trustedDeviceService'>;

/**
 * Builds the trusted-device Fastify handlers (change-sign-in § 3, feat-launch-ui-api-gaps § 3):
 * `listTrustedDevices` — the person's live trusted devices, newest first, this browser's marked
 * `is_current`; `revokeTrustedDevice` — ends one (behind a strong re-sign-in), clears this
 * browser's `trusted_device` cookie when it was this one, audits `auth.trusted_device.revoke`
 * (`revoked_by_user`); and `revokeAllTrustedDevices` — ends every one, this browser's included
 * (behind the same strong re-sign-in), clears this browser's cookie when it sent one, audits one
 * `auth.trusted_device.revoke` row (`revoked_all_by_user`) naming every ended id, none when
 * nothing was live, and answers `204` either way.
 */
export function createAuthTrustedDeviceHandlers({
  trustedDeviceService,
}: AuthTrustedDeviceHandlersDependencies) {
  return {
    listTrustedDevices: async (request: FastifyRequest, _reply: FastifyReply) => {
      const auth = requireAuth(request);
      const entries = await trustedDeviceService.listForUser({
        userPublicId: auth.userId,
        currentToken: readTrustedDeviceCookie(request),
      });
      return successResponse({
        data: serializeTrustedDevices(entries),
        request_id: getRequestIdentifier(request),
      });
    },
    revokeTrustedDevice: async (
      request: FastifyRequest<{ Params: { trusted_device_id: string } }>,
      reply: FastifyReply,
    ) => {
      const auth = requireAuth(request);
      const trustedDevicePublicId = validateTrustedDeviceIdParam(request.params.trusted_device_id);
      const { was_current: wasCurrent } = await trustedDeviceService.revokeOne({
        userPublicId: auth.userId,
        trustedDevicePublicId,
        currentToken: readTrustedDeviceCookie(request),
      });
      // TD4: revoking this browser's own device is allowed; its cookie goes with it.
      if (wasCurrent) {
        clearTrustedDeviceCookie(reply);
      }
      await recordTrustedDeviceAudit({
        request,
        actorUserPublicId: auth.userId,
        action: 'auth.trusted_device.revoke',
        trustedDeviceIds: [trustedDevicePublicId],
        reason: 'revoked_by_user',
      });
      return reply.code(204).send();
    },
    revokeAllTrustedDevices: async (request: FastifyRequest, reply: FastifyReply) => {
      const auth = requireAuth(request);
      const revokedIds = await trustedDeviceService.revokeAll({ userPublicId: auth.userId });
      // 3-D3: this browser's device is among the ended ones; its cookie goes with it.
      if (readTrustedDeviceCookie(request)) {
        clearTrustedDeviceCookie(reply);
      }
      // One row naming every ended id; the helper records nothing when nothing was live (3-A2).
      await recordTrustedDeviceAudit({
        request,
        actorUserPublicId: auth.userId,
        action: 'auth.trusted_device.revoke',
        trustedDeviceIds: revokedIds,
        reason: 'revoked_all_by_user',
      });
      return reply.code(204).send();
    },
  };
}
