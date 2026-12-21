import { describe, it, expect, beforeEach } from 'vitest';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { eq } from 'drizzle-orm';
import { env } from '@/shared/config/env.config.js';
import { database } from '@/infrastructure/database/connection.js';
import { AuthSessionRepository } from '@/domains/auth/sub-domains/auth-session/auth-session.repository.js';
import { sessions } from '@/domains/auth/sub-domains/auth-session/auth-session.schema.js';
import { sessionLiveThresholds } from '@/domains/auth/sub-domains/auth-session/session-lifetime.js';

/** The live bounds now — what `AuthSessionService.list` passes, at the test machine's clock. */
function liveNow() {
  return sessionLiveThresholds(new Date());
}

describe('AuthSessionRepository (database)', () => {
  const repository = new AuthSessionRepository();

  beforeEach(async () => {
    await cleanupDatabase();
  });

  it('creates, lists, rotates token hash, and revokes sessions', async () => {
    const user = await createTestUser();
    const expiresAt = new Date(Date.now() + 86_400_000);

    const session = await repository.create({
      user_id: user.id,
      token_hash: 'initial-hash',
      refresh_token_hash: 'refresh-hash',
      ip_address: '127.0.0.1',
      user_agent: 'vitest',
      expires_at: expiresAt,
    });

    const listed = await repository.listLiveByUserId(user.id, liveNow());
    expect(listed.some((row) => row.public_id === session.public_id)).toBe(true);

    const byPublicId = await repository.findByPublicId(session.public_id);
    expect(byPublicId?.user_id).toBe(user.id);

    const byPublicIdForUser = await repository.findByPublicIdForUser(session.public_id, user.id);
    expect(byPublicIdForUser?.public_id).toBe(session.public_id);

    await repository.updateLastActiveAt(session.public_id);
    await repository.rotateTokenHash(session.public_id, 'rotated-hash');

    const byRotatedHash = await repository.findByTokenHash('rotated-hash');
    expect(byRotatedHash?.public_id).toBe(session.public_id);

    const revoked = await repository.revoke(session.public_id, user.id);
    expect(revoked?.token_hash).toBe('rotated-hash');

    const afterRevoke = await repository.findByPublicId(session.public_id);
    expect(afterRevoke).toBeNull();
  });

  it('revokeOldestActiveBeyond keeps the newest sessions and revokes the oldest beyond keepCount', async () => {
    const user = await createTestUser({ email: 'session-cap@example.com' });
    const expiresAt = new Date(Date.now() + 86_400_000);
    for (let index = 0; index < 5; index++) {
      await repository.create({
        user_id: user.id,
        token_hash: `cap-hash-${index}`,
        refresh_token_hash: 'refresh-hash',
        ip_address: '127.0.0.1',
        user_agent: 'vitest',
        expires_at: expiresAt,
      });
    }

    // Keep the 2 most-recently-created, revoke the oldest 3 (by created_at then id).
    const evicted = await repository.revokeOldestActiveBeyond(user.id, 2);
    expect(evicted).toHaveLength(3);
    expect(evicted.map((row) => row.token_hash).sort()).toEqual([
      'cap-hash-0',
      'cap-hash-1',
      'cap-hash-2',
    ]);

    const remaining = await repository.listLiveByUserId(user.id, liveNow());
    expect(remaining.map((row) => row.token_hash).sort()).toEqual(['cap-hash-3', 'cap-hash-4']);
  });

  it('revokeOldestActiveBeyond is a no-op when the user is at or under keepCount', async () => {
    const user = await createTestUser({ email: 'session-undercap@example.com' });
    await repository.create({
      user_id: user.id,
      token_hash: 'under-cap-1',
      refresh_token_hash: 'refresh-hash',
      ip_address: '127.0.0.1',
      user_agent: 'vitest',
      expires_at: new Date(Date.now() + 86_400_000),
    });

    const evicted = await repository.revokeOldestActiveBeyond(user.id, 5);
    expect(evicted).toHaveLength(0);
    expect(await repository.listLiveByUserId(user.id, liveNow())).toHaveLength(1);
  });

  it('listLiveByUserId leaves out an idle, an expired, a too-old and a revoked session (fix-lane-eleven-edge-cases #83)', async () => {
    const user = await createTestUser({ email: 'session-live-list@example.com' });
    const secondsAgo = (seconds: number) => new Date(Date.now() - seconds * 1000);
    const plant = async (options: {
      tokenHash: string;
      createdAt: Date;
      lastActiveAt: Date;
      expiresAt: Date;
    }) => {
      const session = await repository.create({
        user_id: user.id,
        token_hash: options.tokenHash,
        refresh_token_hash: 'refresh-hash',
        ip_address: '127.0.0.1',
        user_agent: 'vitest',
        expires_at: new Date(Date.now() + 86_400_000),
      });
      await database
        .update(sessions)
        .set({
          created_at: options.createdAt,
          last_active_at: options.lastActiveAt,
          expires_at: options.expiresAt,
        })
        .where(eq(sessions.id, session.id));
      return session;
    };
    const idle = env.AUTH_SESSION_IDLE_TIMEOUT_SECONDS;
    const absolute = env.AUTH_SESSION_ABSOLUTE_TIMEOUT_SECONDS;
    const farExpiry = new Date(Date.now() + 86_400_000);

    await plant({
      tokenHash: 'live-hash',
      createdAt: secondsAgo(idle * 2),
      lastActiveAt: secondsAgo(idle - 60),
      expiresAt: farExpiry,
    });
    // Idle past the limit: the refresh answers idle_timeout.
    await plant({
      tokenHash: 'idle-hash',
      createdAt: secondsAgo(idle * 2),
      lastActiveAt: secondsAgo(idle + 60),
      expiresAt: farExpiry,
    });
    // expires_at passed while still recently active.
    await plant({
      tokenHash: 'expired-hash',
      createdAt: secondsAgo(600),
      lastActiveAt: secondsAgo(30),
      expiresAt: secondsAgo(10),
    });
    // Created before the absolute limit with a later expires_at (issued before the cap shrank).
    await plant({
      tokenHash: 'too-old-hash',
      createdAt: secondsAgo(absolute + 60),
      lastActiveAt: secondsAgo(30),
      expiresAt: farExpiry,
    });
    const revoked = await plant({
      tokenHash: 'revoked-hash',
      createdAt: secondsAgo(600),
      lastActiveAt: secondsAgo(30),
      expiresAt: farExpiry,
    });
    await repository.revoke(revoked.public_id, user.id);

    const listed = await repository.listLiveByUserId(user.id, liveNow());
    expect(listed.map((row) => row.token_hash)).toEqual(['live-hash']);
  });

  it('revokes by token hash and revokes all sessions for user', async () => {
    const user = await createTestUser({ email: 'sessions@example.com' });
    const expiresAt = new Date(Date.now() + 86_400_000);

    const first = await repository.create({
      user_id: user.id,
      token_hash: 'hash-one',
      refresh_token_hash: 'refresh-hash',
      ip_address: '127.0.0.1',
      user_agent: 'vitest',
      expires_at: expiresAt,
    });
    await repository.create({
      user_id: user.id,
      token_hash: 'hash-two',
      refresh_token_hash: 'refresh-hash',
      ip_address: '127.0.0.1',
      user_agent: 'vitest',
      expires_at: expiresAt,
    });

    const revokedByHash = await repository.revokeByTokenHash('hash-one');
    expect(revokedByHash?.public_id).toBe(first.public_id);

    await repository.revokeAllByUserId(user.id);
    const remaining = await repository.listLiveByUserId(user.id, liveNow());
    expect(remaining).toHaveLength(0);
  });
});
