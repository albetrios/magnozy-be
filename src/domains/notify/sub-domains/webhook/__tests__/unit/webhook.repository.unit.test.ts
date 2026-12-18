import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { SQL } from 'drizzle-orm';
import { PgDialect } from 'drizzle-orm/pg-core';
import { WebhookRepository } from '@/domains/notify/sub-domains/webhook/webhook.repository.js';

const mockReturning = vi.fn();
const mockLimit = vi.fn();
const mockOffset = vi.fn();
const mockOrderBy = vi.fn(() => ({ limit: mockLimit, offset: mockOffset }));
const mockWhere = vi.fn(() => ({
  limit: mockLimit,
  orderBy: mockOrderBy,
  returning: mockReturning,
}));
const mockFrom = vi.fn(() => ({ where: mockWhere }));
const mockSelect = vi.fn(() => ({ from: mockFrom }));
const mockSet = vi.fn(() => ({ where: mockWhere }));
const mockUpdate = vi.fn(() => ({ set: mockSet }));
const mockOnConflictDoUpdate = vi.fn(
  (_config: { set?: Record<string, unknown>; setWhere?: SQL }) => ({
    returning: mockReturning,
  }),
);
const mockValues = vi.fn(() => ({
  onConflictDoUpdate: mockOnConflictDoUpdate,
  returning: mockReturning,
}));
const mockInsert = vi.fn(() => ({ values: mockValues }));

vi.mock('@/shared/utils/infrastructure/postgres-error.util.js', () => ({
  runInsertWithPublicIdentifierRetry: async ({
    insert: operation,
  }: {
    insert: () => Promise<unknown>;
  }) => operation(),
}));

vi.mock('@/shared/utils/identity/public-id.util.js', () => ({
  generatePublicId: () => 'webhook_public_test',
}));

vi.mock(
  '@/infrastructure/database/contexts/database-context-runtime.js',
  async (importOriginal) => {
    const actual = await importOriginal<Record<string, unknown>>();
    return {
      ...actual,
      getRequestDatabase: () => ({
        select: mockSelect,
        insert: mockInsert,
        update: mockUpdate,
      }),
    };
  },
);

describe('WebhookRepository', () => {
  const repository = new WebhookRepository();

  beforeEach(() => {
    vi.clearAllMocks();
    mockLimit.mockReset();
    mockOffset.mockReset();
    mockReturning.mockReset();
  });

  it('listByOrganization returns webhooks for organization', async () => {
    const rows = [
      { public_id: 'wh_1', is_enabled: true, events: { 'subscription.updated': true } },
    ];
    mockLimit.mockResolvedValue(rows);

    const result = await repository.listByOrganization(10, { limit: 20 });

    expect(result.items).toEqual(rows);
    expect(result.total).toBeNull();
    expect(result.has_more).toBe(false);
  });

  it('listEnabledSubscribedToEvent returns SQL-filtered enabled subscribers', async () => {
    const rows = [{ public_id: 'wh_1', is_enabled: true, events: ['subscription.updated'] }];
    mockLimit.mockResolvedValue(rows);

    const result = await repository.listEnabledSubscribedToEvent(10, 'subscription.updated');

    expect(result).toHaveLength(1);
    expect(result[0]?.public_id).toBe('wh_1');
  });

  it('findByPublicId returns null when missing', async () => {
    mockLimit.mockResolvedValue([]);

    const result = await repository.findByPublicId('missing', 10);

    expect(result).toBeNull();
  });

  it('create inserts webhook row', async () => {
    const row = { public_id: 'webhook_public_test', url: 'https://example.com/hook' };
    mockReturning.mockResolvedValue([row]);

    const result = await repository.create({
      organization_id: 10,
      url: 'https://example.com/hook',
      encrypted_secret: 'secret',
      events: ['subscription.updated'],
    });

    expect(mockInsert).toHaveBeenCalled();
    expect(result).toEqual(row);
  });

  it('fix-lane-two-edge-cases D12: create revives only a soft-deleted row and returns null on a live one', async () => {
    // A live row with the URL fails the upsert's WHERE, so Postgres returns no row and leaves it.
    mockReturning.mockResolvedValue([]);

    const result = await repository.create({
      organization_id: 10,
      url: 'https://example.com/hook',
      encrypted_secret: 'secret',
      events: ['subscription.updated'],
    });

    expect(result).toBeNull();
    const setWhere = mockOnConflictDoUpdate.mock.calls[0]?.[0].setWhere;
    expect(setWhere).toBeDefined();
    expect(new PgDialect().sqlToQuery(setWhere!).sql).toBe(
      '"notify"."webhooks"."deleted_at" is not null',
    );
  });

  it('fix-lane-two-edge-cases R3 follow-up: a revived webhook drops the secret it rotated out and its rotation stamp', async () => {
    // A revive is a new add with a new secret: the previous secret would keep the worker
    // dual-signing with it, and a non-null secret_rotated_at keeps the 200 out of the idempotency
    // cache (a secret-named field), so a same-key retry would re-run create and answer 409.
    const row = { public_id: 'webhook_public_test', url: 'https://example.com/hook' };
    mockReturning.mockResolvedValue([row]);

    await repository.create({
      organization_id: 10,
      url: 'https://example.com/hook',
      encrypted_secret: 'new-secret',
      events: ['subscription.updated'],
    });

    const set = mockOnConflictDoUpdate.mock.calls[0]?.[0].set;
    expect(set).toMatchObject({
      deleted_at: null,
      encrypted_secret: 'new-secret',
      encrypted_secret_previous: null,
      secret_rotated_at: null,
    });
  });

  it('update and softDelete return null when webhook missing', async () => {
    mockReturning.mockResolvedValue([]);

    expect(await repository.update('missing', 10, { url: 'https://example.com/new' })).toBeNull();
    expect(await repository.softDelete('missing', 10)).toBeNull();
  });
});
