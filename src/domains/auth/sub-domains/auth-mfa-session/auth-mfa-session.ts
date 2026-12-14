import { randomBytes } from 'node:crypto';
import type { Redis } from 'ioredis';
import { UnauthorizedError } from '@/shared/errors/index.js';

import { MFA_SESSION_TTL_SECONDS, MILLISECONDS_PER_SECOND } from '@/shared/constants/index.js';
/** Redis key prefix for short-lived "password verified, MFA pending" handles handed back to clients between login and `verifyMfa`. */
export const MFA_SESSION_KEY_PREFIX = 'mfa:session:';

/**
 * Payload stored under `mfa:session:<token>` — the user's public id (no privileges are granted until
 * MFA completes) and, since feat-launch-ui-api-gaps 4-D2, when the ticket ends.
 */
export interface MfaSessionPayload {
  user_public_id: string;
  /** When the ticket ends (ISO 8601); absent on a ticket minted before 4-D2. */
  expires_at?: string;
}

/**
 * A live ticket read without spending it ({@link readMfaSession}): whose it is and when it ends.
 */
export interface MfaSessionTicket {
  user_public_id: string;
  expires_at: Date;
}

/** Rejects schema-invalid cached values before they can authorize an MFA continuation. */
function isMfaSessionPayload(payload: unknown): payload is MfaSessionPayload {
  if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) return false;
  const candidate = payload as Record<string, unknown>;
  return (
    typeof candidate.user_public_id === 'string' &&
    candidate.user_public_id.trim().length > 0 &&
    (candidate.expires_at === undefined || typeof candidate.expires_at === 'string')
  );
}

/** The stored JSON as a valid payload, or `null` when absent, not JSON or not the payload's shape. */
function parseMfaSessionPayload(storedPayloadRaw: string | null): MfaSessionPayload | null {
  if (!storedPayloadRaw) return null;
  let storedPayload: unknown;
  try {
    storedPayload = JSON.parse(storedPayloadRaw);
  } catch {
    return null;
  }
  return isMfaSessionPayload(storedPayload) ? storedPayload : null;
}

/** `401 mfa_session_invalid` — the MFA session token is unknown, spent, expired or malformed (routes-final § 10.C.9). */
function mfaSessionInvalidError(): UnauthorizedError {
  return new UnauthorizedError('errors:mfaInvalidOrExpiredSession').withReason(
    'mfa_session_invalid',
  );
}

/** Mints a 32-byte hex MFA session token, stores `{user_public_id, expires_at}` under `mfa:session:<token>` with {@link MFA_SESSION_TTL_SECONDS} TTL, and returns the token for the client to echo back (in the body, or through the `mfa_challenge` cookie). */
export async function createMfaSession({
  redis,
  userPublicId,
}: {
  redis: Redis;
  userPublicId: string;
}): Promise<string> {
  const mfaSessionToken = randomBytes(32).toString('hex');
  const expiresAt = new Date(Date.now() + MFA_SESSION_TTL_SECONDS * MILLISECONDS_PER_SECOND);
  const payload: MfaSessionPayload = {
    user_public_id: userPublicId,
    expires_at: expiresAt.toISOString(),
  };
  await redis.set(
    `${MFA_SESSION_KEY_PREFIX}${mfaSessionToken}`,
    JSON.stringify(payload),
    'EX',
    MFA_SESSION_TTL_SECONDS,
  );
  return mfaSessionToken;
}

/** Single-use lookup: atomically reads-and-deletes the Redis entry (`GETDEL`), parses the JSON payload, and returns the original user public id; throws `UnauthorizedError` (`errors:mfaInvalidOrExpiredSession`, reason `mfa_session_invalid`) on any failure. The atomic consume guarantees only one of two concurrent verifies can read a non-null value, preventing token replay in a GET-then-DEL race. */
export async function verifyMfaSession({
  redis,
  mfaSessionToken,
}: {
  redis: Redis;
  mfaSessionToken: string;
}): Promise<MfaSessionPayload> {
  if (!mfaSessionToken || mfaSessionToken.length === 0) {
    throw mfaSessionInvalidError();
  }

  const storedPayload = parseMfaSessionPayload(
    await redis.getdel(`${MFA_SESSION_KEY_PREFIX}${mfaSessionToken}`),
  );
  if (!storedPayload) {
    throw mfaSessionInvalidError();
  }
  // The ticket as its consumer read it before 4-D2: the recorded `expires_at` is the challenge
  // read's business and is left out; anything else the payload carries passes through.
  const { expires_at: _recordedExpiresAt, ...consumedPayload } = storedPayload;
  return consumedPayload;
}

/**
 * When a live ticket ends: its recorded `expires_at`, or — a ticket minted before 4-D2 records none
 * — now plus the key's remaining time. `null` when the ticket has already ended.
 */
async function resolveTicketExpiresAt({
  redis,
  key,
  payload,
}: {
  redis: Redis;
  key: string;
  payload: MfaSessionPayload;
}): Promise<Date | null> {
  const recordedExpiresAt = payload.expires_at ? new Date(payload.expires_at) : null;
  if (recordedExpiresAt && !Number.isNaN(recordedExpiresAt.getTime())) {
    return recordedExpiresAt.getTime() > Date.now() ? recordedExpiresAt : null;
  }
  const remainingMilliseconds = await redis.pttl(key);
  return remainingMilliseconds > 0 ? new Date(Date.now() + remainingMilliseconds) : null;
}

/**
 * Reads a ticket WITHOUT spending it (a plain `GET`, never `GETDEL` — feat-launch-ui-api-gaps
 * 4-D3): whose it is and when it ends. `null` for a missing token and for an unknown, spent,
 * expired or malformed ticket. Reading never extends the ticket's time.
 */
export async function readMfaSession({
  redis,
  mfaSessionToken,
}: {
  redis: Redis;
  mfaSessionToken: string | undefined;
}): Promise<MfaSessionTicket | null> {
  if (!mfaSessionToken) return null;
  const key = `${MFA_SESSION_KEY_PREFIX}${mfaSessionToken}`;
  const payload = parseMfaSessionPayload(await redis.get(key));
  if (!payload) return null;
  const expiresAt = await resolveTicketExpiresAt({ redis, key, payload });
  return expiresAt ? { user_public_id: payload.user_public_id, expires_at: expiresAt } : null;
}
