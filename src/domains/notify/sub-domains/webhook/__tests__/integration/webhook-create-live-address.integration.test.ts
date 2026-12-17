import { randomUUID } from 'node:crypto';
import { lookup } from 'node:dns/promises';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { BILLING_PERMISSIONS } from '@/domains/billing/billing.permissions.js';
import { NOTIFY_PERMISSIONS } from '@/domains/notify/notify.permissions.js';
import { webhooks } from '@/domains/notify/sub-domains/webhook/webhook.schema.js';
import {
  createMembership,
  createRoleWithPermissions,
  seedPermissions,
} from '@/domains/tenancy/__tests__/factories/permission.factory.js';
import enErrors from '@/shared/locales/en/errors.json' with { type: 'json' };
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { testApiPath } from '@/tests/helpers/test-api-prefix.helper.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { generateTestToken } from '@/tests/helpers/test-auth.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { injectAuthenticated } from '@/tests/helpers/test-http-inject.helper.js';

// The webhook URL check resolves the host (SSRF guard); the harness has no network beyond
// loopback, so the lookup answers with a public address instead of real DNS.
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(),
}));

// Subscribing to `subscription.*` also needs the permission to read subscriptions.
const WEBHOOK_PERMISSIONS = [
  NOTIFY_PERMISSIONS.WEBHOOK_READ,
  NOTIFY_PERMISSIONS.WEBHOOK_MANAGE,
  BILLING_PERMISSIONS.SUBSCRIPTION_READ,
];

/** One webhook as `POST` / `GET /notify/webhooks…` answer it. */
interface WebhookBody {
  data: { id: string; url: string; events: string[]; is_enabled: boolean };
}

/**
 * fix-lane-two-edge-cases #30 (D12, routes-final § 3 WH1): adding the URL of a webhook the team
 * already has live used to overwrite that webhook's signing secret, events and enabled state and
 * answer 200 — the team's receiver then refused every delivery (a new secret). The upsert now
 * revives only a soft-deleted webhook; a live one answers 409 `webhook_url_in_use` and is left as
 * it was.
 */
describe('POST /api/v1/notify/webhooks — the URL of an existing webhook (WH1)', () => {
  let application: FastifyInstance;

  beforeAll(async () => {
    const { app } = await createTestApp();
    application = app;
  });

  afterAll(async () => {
    await application.close();
  });

  beforeEach(async () => {
    vi.mocked(lookup).mockResolvedValue([
      { address: '93.184.216.34', family: 4 },
    ] as unknown as Awaited<ReturnType<typeof lookup>>);
    await cleanupDatabase();
    await seedPermissions(WEBHOOK_PERMISSIONS);
  });

  async function createAuthorizedContext() {
    const user = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: user.id });
    const role = await createRoleWithPermissions({
      organizationId: organization.id,
      permissionCodes: WEBHOOK_PERMISSIONS,
    });
    await createMembership({ userId: user.id, organizationId: organization.id, roleId: role.id });
    // Flat webhook routes resolve the organization from the JWT `org` claim.
    const token = await generateTestToken({
      userId: user.public_id,
      organizationPublicId: organization.public_id,
    });
    return { organization, token };
  }

  function send(options: {
    token: string;
    method: 'POST' | 'GET' | 'DELETE';
    path: string;
    payload?: Record<string, unknown>;
  }) {
    return injectAuthenticated(application, {
      method: options.method,
      url: testApiPath(options.path),
      token: options.token,
      // A fresh key per write: each request here is a new add, never a replay.
      ...(options.method === 'GET'
        ? {}
        : { headers: { 'x-idempotency-key': `webhook-live-address-${randomUUID()}` } }),
      ...(options.payload ? { payload: options.payload } : {}),
    });
  }

  async function storedWebhooks(organizationId: number) {
    return getOperatorDatabase()
      .select()
      .from(webhooks)
      .where(eq(webhooks.organization_id, organizationId));
  }

  it('answers 409 webhook_url_in_use for a live webhook’s URL and leaves that webhook as it was', async () => {
    const { organization, token } = await createAuthorizedContext();
    const url = 'https://example.com/hooks/live';

    const created = await send({
      token,
      method: 'POST',
      path: '/notify/webhooks',
      payload: {
        url,
        secret: 'first-signing-secret-value',
        events: ['subscription.created'],
        is_enabled: true,
      },
    });
    expect(created.statusCode, created.body).toBe(200);
    const webhookId = (created.json() as WebhookBody).data.id;
    const [before] = await storedWebhooks(organization.id);
    expect(before?.public_id).toBe(webhookId);

    const again = await send({
      token,
      method: 'POST',
      path: '/notify/webhooks',
      payload: {
        url,
        secret: 'second-signing-secret-value',
        events: ['subscription.updated'],
        is_enabled: false,
      },
    });

    expect(again.statusCode, again.body).toBe(409);
    const error = (again.json() as { error: { code: string; reason?: string; detail: string } })
      .error;
    expect(error.code).toBe('conflict');
    expect(error.reason).toBe('webhook_url_in_use');
    expect(error.detail).toBe(enErrors.webhookUrlInUse);

    // The live webhook still answers with its own events and state.
    const read = await send({ token, method: 'GET', path: `/notify/webhooks/${webhookId}` });
    expect(read.statusCode, read.body).toBe(200);
    expect((read.json() as WebhookBody).data).toMatchObject({
      id: webhookId,
      url,
      events: ['subscription.created'],
      is_enabled: true,
    });

    // …and keeps its signing secret: the stored row is untouched, and no second row was added.
    const after = await storedWebhooks(organization.id);
    expect(after).toHaveLength(1);
    expect(after[0]).toMatchObject({
      public_id: webhookId,
      encrypted_secret: before?.encrypted_secret,
      encrypted_secret_previous: before?.encrypted_secret_previous,
      events: ['subscription.created'],
      is_enabled: true,
      deleted_at: null,
    });
    expect(after[0]?.updated_at).toEqual(before?.updated_at);
  });

  it('revives a deleted webhook when its URL is added again (200, the same webhook back)', async () => {
    const { organization, token } = await createAuthorizedContext();
    const url = 'https://example.com/hooks/revived';

    const created = await send({
      token,
      method: 'POST',
      path: '/notify/webhooks',
      payload: { url, events: ['subscription.created'] },
    });
    expect(created.statusCode, created.body).toBe(200);
    const webhookId = (created.json() as WebhookBody).data.id;
    const [before] = await storedWebhooks(organization.id);

    const deleted = await send({ token, method: 'DELETE', path: `/notify/webhooks/${webhookId}` });
    expect(deleted.statusCode, deleted.body).toBe(204);

    const again = await send({
      token,
      method: 'POST',
      path: '/notify/webhooks',
      payload: { url, events: ['subscription.updated'], is_enabled: false },
    });

    expect(again.statusCode, again.body).toBe(200);
    expect((again.json() as WebhookBody).data).toMatchObject({
      id: webhookId,
      url,
      events: ['subscription.updated'],
      is_enabled: false,
    });
    const read = await send({ token, method: 'GET', path: `/notify/webhooks/${webhookId}` });
    expect(read.statusCode, read.body).toBe(200);

    // The same row is back, live, with the new add's secret (generated afresh: none was sent).
    const after = await storedWebhooks(organization.id);
    expect(after).toHaveLength(1);
    expect(after[0]?.public_id).toBe(webhookId);
    expect(after[0]?.deleted_at).toBeNull();
    expect(after[0]?.encrypted_secret).not.toBe(before?.encrypted_secret);
  });
});
