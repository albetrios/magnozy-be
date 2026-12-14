import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import type { Redis } from 'ioredis';
import { UnauthorizedError } from '@/shared/errors/index.js';
import { MFA_SESSION_TTL_SECONDS } from '@/shared/constants/index.js';
import {
  createMfaSession,
  readMfaSession,
  verifyMfaSession,
  MFA_SESSION_KEY_PREFIX,
} from '@/domains/auth/sub-domains/auth-mfa-session/auth-mfa-session.js';

describe('auth-mfa-session', () => {
  const redis = {
    set: vi.fn(),
    get: vi.fn(),
    pttl: vi.fn(),
    getdel: vi.fn(),
    del: vi.fn(),
  } as unknown as Redis;

  beforeEach(() => {
    vi.mocked(redis.set).mockReset();
    vi.mocked(redis.get).mockReset();
    vi.mocked(redis.pttl).mockReset();
    vi.mocked(redis.getdel).mockReset();
    vi.mocked(redis.del).mockReset();
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('createMfaSession stores user_public_id and expires_at (now + TTL) with the TTL (4-D2)', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-13T10:00:00.000Z'));
    const token = await createMfaSession({ redis, userPublicId: 'user_public_abc' });
    expect(token).toMatch(/^[a-f0-9]{64}$/);
    expect(redis.set).toHaveBeenCalledWith(
      `${MFA_SESSION_KEY_PREFIX}${token}`,
      JSON.stringify({
        user_public_id: 'user_public_abc',
        expires_at: '2026-12-13T10:05:00.000Z',
      }),
      'EX',
      MFA_SESSION_TTL_SECONDS,
    );
  });

  it('createMfaSession returns unique tokens across invocations', async () => {
    vi.mocked(redis.set).mockResolvedValue('OK' as never);
    const a = await createMfaSession({ redis, userPublicId: 'user_public_abc' });
    const b = await createMfaSession({ redis, userPublicId: 'user_public_abc' });
    expect(a).not.toBe(b);
  });

  it('verifyMfaSession rejects missing token', async () => {
    await expect(verifyMfaSession({ redis, mfaSessionToken: '' })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
    expect(redis.getdel).not.toHaveBeenCalled();
  });

  it('verifyMfaSession rejects expired or missing Redis entry', async () => {
    vi.mocked(redis.getdel).mockResolvedValue(null);
    await expect(verifyMfaSession({ redis, mfaSessionToken: 'token-abc' })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('verifyMfaSession rejects malformed JSON payload', async () => {
    vi.mocked(redis.getdel).mockResolvedValue('{not-json');
    await expect(verifyMfaSession({ redis, mfaSessionToken: 'token-abc' })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it.each([
    ['null', null],
    ['a number', 42],
    ['a boolean', true],
    ['a string', 'user_public_abc'],
    ['an array', [{ user_public_id: 'user_public_abc' }]],
    ['a null user id', { user_public_id: null }],
    ['a numeric user id', { user_public_id: 123 }],
    ['a boolean user id', { user_public_id: true }],
    ['an object user id', { user_public_id: {} }],
    ['an array user id', { user_public_id: ['user_public_abc'] }],
    ['a whitespace-only user id', { user_public_id: '   ' }],
  ])(
    'rejects valid JSON containing %s with a typed denial and consumes the entry',
    async (_label, payload) => {
      vi.mocked(redis.getdel)
        .mockResolvedValueOnce(JSON.stringify(payload))
        .mockResolvedValueOnce(null);
      const consumption = verifyMfaSession({ redis, mfaSessionToken: 'invalid-payload-token' });
      await expect(consumption).rejects.toBeInstanceOf(UnauthorizedError);
      await expect(consumption).rejects.toMatchObject({
        messageKey: 'errors:mfaInvalidOrExpiredSession',
      });
      expect(redis.getdel).toHaveBeenCalledOnce();
      expect(redis.getdel).toHaveBeenCalledWith(`${MFA_SESSION_KEY_PREFIX}invalid-payload-token`);
      await expect(
        verifyMfaSession({ redis, mfaSessionToken: 'invalid-payload-token' }),
      ).rejects.toBeInstanceOf(UnauthorizedError);
      expect(redis.getdel).toHaveBeenCalledTimes(2);
    },
  );

  it('preserves additional metadata on a valid MFA payload', async () => {
    const payload = { user_public_id: 'user_public_abc', metadata: { request_id: 'request-1' } };
    vi.mocked(redis.getdel).mockResolvedValueOnce(JSON.stringify(payload));
    await expect(verifyMfaSession({ redis, mfaSessionToken: 'metadata-token' })).resolves.toEqual(
      payload,
    );
    expect(redis.getdel).toHaveBeenCalledOnce();
  });

  it('verifyMfaSession rejects payload missing user_public_id', async () => {
    vi.mocked(redis.getdel).mockResolvedValue(JSON.stringify({}));
    await expect(verifyMfaSession({ redis, mfaSessionToken: 'token-abc' })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('verifyMfaSession rejects payload with empty user_public_id', async () => {
    vi.mocked(redis.getdel).mockResolvedValue(JSON.stringify({ user_public_id: '' }));
    await expect(verifyMfaSession({ redis, mfaSessionToken: 'token-abc' })).rejects.toBeInstanceOf(
      UnauthorizedError,
    );
  });

  it('verifyMfaSession atomically reads-and-deletes the token on successful consume', async () => {
    vi.mocked(redis.getdel).mockResolvedValue(
      JSON.stringify({ user_public_id: 'user_public_abc' }),
    );
    const payload = await verifyMfaSession({ redis, mfaSessionToken: 'token-success' });
    expect(payload.user_public_id).toBe('user_public_abc');
    expect(redis.getdel).toHaveBeenCalledWith(`${MFA_SESSION_KEY_PREFIX}token-success`);
  });

  it('verifyMfaSession rejects replayed token after first successful consume', async () => {
    vi.mocked(redis.getdel).mockResolvedValueOnce(
      JSON.stringify({ user_public_id: 'user_public_abc' }),
    );
    await expect(verifyMfaSession({ redis, mfaSessionToken: 'replay-token' })).resolves.toEqual({
      user_public_id: 'user_public_abc',
    });

    // Second call: GETDEL already removed the entry, Redis returns null
    vi.mocked(redis.getdel).mockResolvedValueOnce(null);
    await expect(
      verifyMfaSession({ redis, mfaSessionToken: 'replay-token' }),
    ).rejects.toBeInstanceOf(UnauthorizedError);
  });

  it('verifyMfaSession accepts a ticket minted with expires_at and one minted before it, leaving out its expires_at', async () => {
    const current = { user_public_id: 'user_public_abc', expires_at: '2026-12-13T10:05:00.000Z' };
    vi.mocked(redis.getdel).mockResolvedValueOnce(JSON.stringify(current));
    await expect(verifyMfaSession({ redis, mfaSessionToken: 'current-token' })).resolves.toEqual({
      user_public_id: 'user_public_abc',
    });
    vi.mocked(redis.getdel).mockResolvedValueOnce(
      JSON.stringify({ user_public_id: 'user_public_abc' }),
    );
    await expect(verifyMfaSession({ redis, mfaSessionToken: 'legacy-token' })).resolves.toEqual({
      user_public_id: 'user_public_abc',
    });
  });

  it('verifyMfaSession rejects a payload whose expires_at is not a string, consuming it', async () => {
    vi.mocked(redis.getdel).mockResolvedValueOnce(
      JSON.stringify({ user_public_id: 'user_public_abc', expires_at: 1_765_620_300 }),
    );
    await expect(verifyMfaSession({ redis, mfaSessionToken: 'bad-expiry' })).rejects.toMatchObject({
      reason: 'mfa_session_invalid',
    });
    expect(redis.getdel).toHaveBeenCalledOnce();
  });

  it('verifyMfaSession lets exactly one of two concurrent consumes succeed (atomic GETDEL)', async () => {
    // Simulate Redis GETDEL atomicity: only the first caller observes the value,
    // every subsequent caller observes null because the key is already gone.
    let consumed = false;
    vi.mocked(redis.getdel).mockImplementation(async () => {
      if (consumed) return null;
      consumed = true;
      return JSON.stringify({ user_public_id: 'user_public_abc' });
    });

    const results = await Promise.allSettled([
      verifyMfaSession({ redis, mfaSessionToken: 'race-token' }),
      verifyMfaSession({ redis, mfaSessionToken: 'race-token' }),
    ]);

    const fulfilled = results.filter((result) => result.status === 'fulfilled');
    const rejected = results.filter((result) => result.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
  });
});

/**
 * feat-launch-ui-api-gaps 4-D2, 4-D3: `GET /auth/mfa/challenge` reads a ticket with a plain `GET` —
 * never `GETDEL` or `DEL` — so the 2FA sign-in still completes afterwards.
 */
describe('readMfaSession (read without spending)', () => {
  const redis = {
    get: vi.fn(),
    pttl: vi.fn(),
    getdel: vi.fn(),
    del: vi.fn(),
  } as unknown as Redis;

  beforeEach(() => {
    vi.mocked(redis.get).mockReset();
    vi.mocked(redis.pttl).mockReset();
    vi.mocked(redis.getdel).mockReset();
    vi.mocked(redis.del).mockReset();
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-13T10:01:00.000Z'));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('answers whose ticket it is and its recorded expires_at, and never spends it', async () => {
    vi.mocked(redis.get).mockResolvedValue(
      JSON.stringify({ user_public_id: 'user_public_abc', expires_at: '2026-12-13T10:05:00.000Z' }),
    );
    const ticket = await readMfaSession({ redis, mfaSessionToken: 'live-token' });
    expect(ticket).toEqual({
      user_public_id: 'user_public_abc',
      expires_at: new Date('2026-12-13T10:05:00.000Z'),
    });
    expect(redis.get).toHaveBeenCalledWith(`${MFA_SESSION_KEY_PREFIX}live-token`);
    expect(redis.getdel).not.toHaveBeenCalled();
    expect(redis.del).not.toHaveBeenCalled();
    expect(redis.pttl).not.toHaveBeenCalled();
  });

  it('answers a ticket minted before 4-D2 (no expires_at) from the key’s remaining time', async () => {
    vi.mocked(redis.get).mockResolvedValue(JSON.stringify({ user_public_id: 'user_public_abc' }));
    vi.mocked(redis.pttl).mockResolvedValue(120_000);
    const ticket = await readMfaSession({ redis, mfaSessionToken: 'legacy-token' });
    expect(ticket).toEqual({
      user_public_id: 'user_public_abc',
      expires_at: new Date('2026-12-13T10:03:00.000Z'),
    });
    expect(redis.pttl).toHaveBeenCalledWith(`${MFA_SESSION_KEY_PREFIX}legacy-token`);
    expect(redis.getdel).not.toHaveBeenCalled();
  });

  it('answers null for a legacy ticket whose key is already gone or has no expiry', async () => {
    vi.mocked(redis.get).mockResolvedValue(JSON.stringify({ user_public_id: 'user_public_abc' }));
    vi.mocked(redis.pttl).mockResolvedValueOnce(-2).mockResolvedValueOnce(-1);
    await expect(readMfaSession({ redis, mfaSessionToken: 'gone' })).resolves.toBeNull();
    await expect(readMfaSession({ redis, mfaSessionToken: 'no-expiry' })).resolves.toBeNull();
  });

  it('answers null for a recorded expires_at already past', async () => {
    vi.mocked(redis.get).mockResolvedValue(
      JSON.stringify({ user_public_id: 'user_public_abc', expires_at: '2026-12-13T10:00:59.000Z' }),
    );
    await expect(readMfaSession({ redis, mfaSessionToken: 'ended' })).resolves.toBeNull();
  });

  it('falls back to the remaining time when the recorded expires_at is not a date', async () => {
    vi.mocked(redis.get).mockResolvedValue(
      JSON.stringify({ user_public_id: 'user_public_abc', expires_at: 'not-a-date' }),
    );
    vi.mocked(redis.pttl).mockResolvedValue(60_000);
    await expect(readMfaSession({ redis, mfaSessionToken: 'odd' })).resolves.toEqual({
      user_public_id: 'user_public_abc',
      expires_at: new Date('2026-12-13T10:02:00.000Z'),
    });
  });

  it('answers null without a Redis call when there is no token', async () => {
    await expect(readMfaSession({ redis, mfaSessionToken: undefined })).resolves.toBeNull();
    await expect(readMfaSession({ redis, mfaSessionToken: '' })).resolves.toBeNull();
    expect(redis.get).not.toHaveBeenCalled();
  });

  it.each([
    ['an unknown, spent or expired ticket', null],
    ['malformed JSON', '{not-json'],
    [
      'a payload without user_public_id',
      JSON.stringify({ expires_at: '2026-12-13T10:05:00.000Z' }),
    ],
    ['an array', JSON.stringify([{ user_public_id: 'user_public_abc' }])],
  ])('answers null for %s', async (_label, stored) => {
    vi.mocked(redis.get).mockResolvedValue(stored);
    await expect(readMfaSession({ redis, mfaSessionToken: 'token-abc' })).resolves.toBeNull();
    expect(redis.getdel).not.toHaveBeenCalled();
  });
});
