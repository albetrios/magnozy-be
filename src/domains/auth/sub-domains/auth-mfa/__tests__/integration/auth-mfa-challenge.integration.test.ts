import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { generate as generateTotpCode } from 'otplib';
import { and, eq, isNull } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import {
  injectAuthenticated,
  injectUnauthenticated,
} from '@/tests/helpers/test-http-inject.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { generateTestTokenAndSession, signInWithEmailCode } from '@/tests/helpers/test-auth.js';
import { seedRecentStepUpForTestUser } from '@/tests/helpers/test-step-up.helper.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { users } from '@/domains/user/user.schema.js';
import { mfa_recovery_codes } from '@/domains/auth/sub-domains/auth-mfa/auth-mfa-recovery-code.schema.js';
import { env } from '@/shared/config/env.config.js';
import { MFA_SESSION_TTL_SECONDS } from '@/shared/constants/ttl.constants.js';
import { MFA_CHALLENGE_COOKIE_NAME as COOKIE } from '@/domains/auth/auth.http.util.js';

/** Codes each TOTP secret has already spent in this file — the server refuses a replayed code. */
const spentTotpCodesBySecret = new Map<string, Set<string>>();

/** A TOTP code the server accepts now that this secret has not spent (current, next, previous window). */
async function unspentTotpCode(secret: string): Promise<string> {
  const spentCodes = spentTotpCodesBySecret.get(secret) ?? new Set<string>();
  spentTotpCodesBySecret.set(secret, spentCodes);
  const nowSeconds = Math.floor(Date.now() / 1000);
  for (const offsetSeconds of [0, 30, -30]) {
    const candidate = await generateTotpCode({ secret, epoch: nowSeconds + offsetSeconds });
    if (!spentCodes.has(candidate)) {
      spentCodes.add(candidate);
      return candidate;
    }
  }
  throw new Error('Every TOTP code in the accepted window is already spent');
}

/** The full `Set-Cookie` line of one cookie of the response, or undefined. */
function setCookie(
  headers: { 'set-cookie'?: string | string[] | number | undefined },
  name: string,
): string | undefined {
  const raw = headers['set-cookie'];
  const cookies = Array.isArray(raw) ? raw : typeof raw === 'string' ? [raw] : [];
  return cookies.find((cookie) => cookie.startsWith(`${name}=`));
}

/** Whether the `Set-Cookie` line ends the cookie in the browser. */
function isCleared(cookieLine: string | undefined): boolean {
  return cookieLine !== undefined && /Max-Age=0|Expires=Thu, 01 Jan 1970/.test(cookieLine);
}

/** The error envelope's `reason`. */
function reasonOf(response: { json: () => unknown }): string | undefined {
  return (response.json() as { error?: { reason?: string } }).error?.reason;
}

/** `GET /auth/mfa/challenge`'s body (feat-launch-ui-api-gaps § 4.6). */
interface MfaChallengeBody {
  methods: string[];
  expires_at: string;
}

/**
 * The two-factor challenge (feat-launch-ui-api-gaps routes-final § 4, B16, A-15): the first factor
 * that ends at `mfa_required` also writes the ticket as the httpOnly `mfa_challenge` cookie; after a
 * reload `GET /auth/mfa/challenge` reads it without spending it; `POST /auth/mfa/login` takes the
 * cookie when the body has no token, and the cookie goes once the ticket is spent. The body-token
 * flow is unchanged.
 */
describe('the two-factor challenge cookie and GET /auth/mfa/challenge (A-15)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  /** A person with a settled TOTP factor and fresh recovery codes (enrolled under an MFA window). */
  async function personWithTwoFactor() {
    const user = await createTestUser({ isEmailVerified: true });
    const { token, sessionPublicId } = await generateTestTokenAndSession({
      userId: user.public_id,
    });
    await seedRecentStepUpForTestUser(user.public_id, sessionPublicId, 'mfa');
    const enroll = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/mfa/enroll'),
      token,
      payload: { method_type: 'MFA_TOTP' },
    });
    expect(enroll.statusCode, enroll.body).toBe(200);
    const { secret } = (enroll.json() as { data: { secret: string } }).data;
    const confirm = await injectAuthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/me/mfa/enroll/confirm'),
      token,
      payload: { code: await unspentTotpCode(secret) },
    });
    expect(confirm.statusCode, confirm.body).toBe(200);
    const { recovery_codes: recoveryCodes } = (
      confirm.json() as { data: { recovery_codes: string[] } }
    ).data;
    return { user, secret, recoveryCodes };
  }

  /** Signs in by email code; answers the body's ticket and the `mfa_challenge` cookie line. */
  async function firstFactor(email: string) {
    const login = await signInWithEmailCode(app, { email });
    expect(login.statusCode, login.body).toBe(200);
    const body = (login.json() as { data: { mfa_required?: boolean; mfa_session_token: string } })
      .data;
    expect(body.mfa_required).toBe(true);
    return { ticket: body.mfa_session_token, cookieLine: setCookie(login.headers, COOKIE) };
  }

  function readChallenge(ticket?: string) {
    return injectUnauthenticated(app, {
      method: 'GET',
      url: testApiPath('/auth/mfa/challenge'),
      ...(ticket ? { headers: { cookie: `${COOKIE}=${ticket}` } } : {}),
    });
  }

  function finish(options: { payload: Record<string, unknown>; ticket?: string }) {
    return injectUnauthenticated(app, {
      method: 'POST',
      url: testApiPath('/auth/mfa/login'),
      payload: options.payload,
      ...(options.ticket ? { headers: { cookie: `${COOKIE}=${options.ticket}` } } : {}),
    });
  }

  it('A-15: the cookie carries the ticket, the read never spends it, the cookie alone finishes and is cleared', async () => {
    const { user, secret } = await personWithTwoFactor();
    const startedAt = Date.now();
    const { ticket, cookieLine } = await firstFactor(user.email);

    // 4-D1: the body's ticket, in an httpOnly cookie only sent to /auth/mfa/*, living as long as it.
    expect(cookieLine).toBeDefined();
    expect(cookieLine!.split(';')[0]).toBe(`${COOKIE}=${ticket}`);
    expect(cookieLine).toMatch(/;\s*HttpOnly/i);
    expect(cookieLine).toMatch(/;\s*Path=\/api\/v1\/auth\/mfa(;|$)/);
    expect(cookieLine).toMatch(new RegExp(`;\\s*Max-Age=${MFA_SESSION_TTL_SECONDS}(;|$)`));
    expect(cookieLine).toMatch(
      env.COOKIE_SAMESITE === 'none' ? /;\s*SameSite=None/i : /;\s*SameSite=Strict/i,
    );
    if (env.COOKIE_SECURE) expect(cookieLine).toMatch(/;\s*Secure/i);

    // 4-D3: after a reload — methods in order and the ticket's end.
    const read = await readChallenge(ticket);
    expect(read.statusCode, read.body).toBe(200);
    const challenge = (read.json() as { data: MfaChallengeBody }).data;
    expect(challenge.methods).toEqual(['totp', 'recovery_code']);
    expect(Object.keys(challenge).sort()).toEqual(['expires_at', 'methods']);
    // A public route answering about one person's sign-in: never stored by a browser or proxy.
    expect(read.headers['cache-control']).toBe('no-store, private');
    const expiresAt = Date.parse(challenge.expires_at);
    expect(expiresAt).toBeGreaterThan(Date.now());
    expect(expiresAt).toBeLessThanOrEqual(startedAt + MFA_SESSION_TTL_SECONDS * 1000 + 1000);
    expect(setCookie(read.headers, COOKIE)).toBeUndefined();

    // Read twice: still live, and reading never extends it.
    const readAgain = await readChallenge(ticket);
    expect(readAgain.statusCode, readAgain.body).toBe(200);
    expect((readAgain.json() as { data: MfaChallengeBody }).data.expires_at).toBe(
      challenge.expires_at,
    );

    // 4-D5: the cookie alone finishes the step; the session cookie arrives, the challenge one goes.
    const finished = await finish({
      payload: { totp_code: await unspentTotpCode(secret) },
      ticket,
    });
    expect(finished.statusCode, finished.body).toBe(200);
    expect((finished.json() as { data: { access_token?: string } }).data.access_token).toBeTypeOf(
      'string',
    );
    expect(setCookie(finished.headers, 'session_id')).toBeDefined();
    expect(isCleared(setCookie(finished.headers, COOKIE))).toBe(true);

    // Spent: the same cookie now reads 404 and is cleared again.
    const afterFinish = await readChallenge(ticket);
    expect(afterFinish.statusCode, afterFinish.body).toBe(404);
    expect(reasonOf(afterFinish)).toBe('mfa_challenge_not_found');
    expect(isCleared(setCookie(afterFinish.headers, COOKIE))).toBe(true);
  });

  it('the body-token flow is unchanged: no cookie sent, no cookie cleared', async () => {
    const { user, secret } = await personWithTwoFactor();
    const { ticket } = await firstFactor(user.email);

    const finished = await finish({
      payload: { mfa_session_token: ticket, totp_code: await unspentTotpCode(secret) },
    });
    expect(finished.statusCode, finished.body).toBe(200);
    expect(setCookie(finished.headers, COOKIE)).toBeUndefined();

    // The body spent the ticket the cookie would have carried.
    const read = await readChallenge(ticket);
    expect(read.statusCode, read.body).toBe(404);
  });

  it('a recovery code finishes through the cookie too, and the read then drops recovery_code when none is left', async () => {
    const { user, recoveryCodes } = await personWithTwoFactor();
    const first = await firstFactor(user.email);
    const finished = await finish({
      payload: { recovery_code: recoveryCodes[0] },
      ticket: first.ticket,
    });
    expect(finished.statusCode, finished.body).toBe(200);
    expect(isCleared(setCookie(finished.headers, COOKIE))).toBe(true);

    // Spend every other code directly, then a new first factor lists the app only.
    await getOperatorDatabase()
      .update(mfa_recovery_codes)
      .set({ used_at: new Date() })
      .where(and(eq(mfa_recovery_codes.user_id, user.id), isNull(mfa_recovery_codes.used_at)));
    const second = await firstFactor(user.email);
    const read = await readChallenge(second.ticket);
    expect(read.statusCode, read.body).toBe(200);
    expect((read.json() as { data: MfaChallengeBody }).data.methods).toEqual(['totp']);
  });

  it('a wrong code spends the ticket: the cookie is cleared and the next read is 404', async () => {
    const { user } = await personWithTwoFactor();
    const { ticket } = await firstFactor(user.email);

    const wrong = await finish({ payload: { totp_code: '000000' }, ticket });
    expect(wrong.statusCode, wrong.body).toBe(401);
    expect(isCleared(setCookie(wrong.headers, COOKIE))).toBe(true);

    const read = await readChallenge(ticket);
    expect(read.statusCode, read.body).toBe(404);
    expect(reasonOf(read)).toBe('mfa_challenge_not_found');
  });

  it('a body that fails validation spends nothing: the cookie stays and the read is still 200', async () => {
    const { user } = await personWithTwoFactor();
    const { ticket } = await firstFactor(user.email);

    const invalid = await finish({ payload: {}, ticket });
    expect(invalid.statusCode, invalid.body).toBe(400);
    expect(setCookie(invalid.headers, COOKIE)).toBeUndefined();

    const read = await readChallenge(ticket);
    expect(read.statusCode, read.body).toBe(200);
  });

  it('without a cookie the read answers 404 mfa_challenge_not_found and sets no cookie', async () => {
    const read = await readChallenge();
    expect(read.statusCode, read.body).toBe(404);
    expect(reasonOf(read)).toBe('mfa_challenge_not_found');
    expect(setCookie(read.headers, COOKIE)).toBeUndefined();
  });

  it('an unknown ticket in the cookie answers 404 and clears the cookie', async () => {
    const read = await readChallenge('not-a-live-ticket');
    expect(read.statusCode, read.body).toBe(404);
    expect(reasonOf(read)).toBe('mfa_challenge_not_found');
    expect(isCleared(setCookie(read.headers, COOKIE))).toBe(true);
  });

  it('neither a body token nor a cookie answers 401 mfa_session_invalid', async () => {
    const response = await finish({ payload: { totp_code: '123456' } });
    expect(response.statusCode, response.body).toBe(401);
    expect(reasonOf(response)).toBe('mfa_session_invalid');
  });

  it('a person with 2FA switched on but no app and no codes reads an empty method list', async () => {
    const user = await createTestUser({ isEmailVerified: true });
    await getOperatorDatabase()
      .update(users)
      .set({ is_mfa_enabled: true })
      .where(eq(users.public_id, user.public_id));
    const { ticket, cookieLine } = await firstFactor(user.email);
    expect(cookieLine).toBeDefined();

    const read = await readChallenge(ticket);
    expect(read.statusCode, read.body).toBe(200);
    expect((read.json() as { data: MfaChallengeBody }).data.methods).toEqual([]);
  });
});
