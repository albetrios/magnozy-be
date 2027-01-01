import { createHash } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runWithOnCommitScope } from '@/core/events/on-commit-scope.js';
import { AuthSessionRepository } from '@/domains/auth/sub-domains/auth-session/auth-session.repository.js';
import { sessions } from '@/domains/auth/sub-domains/auth-session/auth-session.schema.js';
import { AuthSessionService } from '@/domains/auth/sub-domains/auth-session/auth-session.service.js';
import { UserRepository } from '@/domains/user/user.repository.js';
import { UserService } from '@/domains/user/user.service.js';
import { database } from '@/infrastructure/database/connection.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import {
  countHeldConnections,
  type HeldConnectionCounter,
} from '@/tests/helpers/held-connection-counter.helper.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { UnauthorizedError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';

vi.mock('@/domains/auth/sub-domains/auth-session/session-token-cache.service.js', () => ({
  getCachedSessionTokenValid: vi.fn().mockResolvedValue(null),
  setCachedSessionTokenValid: vi.fn().mockResolvedValue(undefined),
  invalidateCachedSessionToken: vi.fn().mockResolvedValue(undefined),
}));

const RAW_TOKEN = 'one-connection-token';
const hashOf = (rawToken: string) => createHash('sha256').update(rawToken).digest('hex');

/**
 * Every request whose session is not in the cache runs this check. With a unit of work for each of
 * its two reads it would take two pooled connections at once, and a burst of them would empty the
 * pool with half as many requests.
 */
describe('the session check on a cache miss (database)', () => {
  const service = new AuthSessionService(
    new UserService(new UserRepository(), {} as never),
    new AuthSessionRepository(),
  );
  let held: HeldConnectionCounter;

  beforeEach(async () => {
    await cleanupDatabase();
    held = countHeldConnections();
  });
  afterEach(() => held.stop());

  async function seedSession(options: { status?: 'ACTIVE' | 'SUSPENDED'; isRevoked?: boolean }) {
    const user = await createTestUser({ status: options.status ?? 'ACTIVE' });
    const publicId = generatePublicId('authSession');
    await database.insert(sessions).values({
      public_id: publicId,
      user_id: user.id,
      token_hash: hashOf(RAW_TOKEN),
      ip_address: '127.0.0.1',
      expires_at: new Date(Date.now() + 86_400_000),
      is_revoked: options.isRevoked ?? false,
    });
    held.reset();
    return { userPublicId: user.public_id, sessionPublicId: publicId };
  }

  // The request scope keeps the "last active" write for after the response, as over HTTP.
  const check = (userPublicId: string) =>
    runWithOnCommitScope(() =>
      service.verifyActiveAccessToken({ rawToken: RAW_TOKEN, userPublicId }),
    );

  it('reads the session and its user on one pooled connection', async () => {
    const { userPublicId, sessionPublicId } = await seedSession({});

    await expect(check(userPublicId)).resolves.toEqual({ sessionPublicId });

    expect(held.taken()).toBe(1);
    expect(held.mostAtOnce()).toBe(1);
  });

  it('refuses a revoked session and a suspended user, on that one connection too', async () => {
    const revoked = await seedSession({ isRevoked: true });
    await expect(check(revoked.userPublicId)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(held.taken()).toBe(1);

    await cleanupDatabase();
    const suspended = await seedSession({ status: 'SUSPENDED' });
    await expect(check(suspended.userPublicId)).rejects.toBeInstanceOf(UnauthorizedError);
    expect(held.taken()).toBe(1);
  });
});
