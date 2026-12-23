import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type OrganizationPrincipalDatabaseScope,
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { insertChannelAccount } from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import { InstagramSendLaneRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';
import { InstagramSendLaneService } from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.service.js';
import { InstagramSendStopRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import type { InstagramSendLaneTarget } from '@/domains/app/sub-domains/instagram-sending/instagram-sending.types.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { serverNow } from '@/shared/utils/infrastructure/server-clock.util.js';

/**
 * The broadcasts' stop port (fix-broadcasts-tell-the-truth BT5, D17, D18): Instagram's error stop of
 * each account's `broadcast` lane while it holds, one read for the whole list in the caller's unit.
 * Runs in the organization's own scope, so it also holds under `pnpm test:rls-role`.
 */
describe('InstagramSendLaneService.readBroadcastStops (database)', () => {
  const service = new InstagramSendLaneService(
    new InstagramSendLaneRepository(),
    new InstagramSendStopRepository(),
  );
  let organization: { id: number; public_id: string };
  let target: InstagramSendLaneTarget;

  /** An organization with an account that has its four lanes. */
  async function createOrganization() {
    return createTestOrganization({ ownerUserId: (await createTestUser()).id });
  }

  async function createAccount({
    owner,
    providerAccountId,
  }: {
    owner: { id: number; public_id: string };
    providerAccountId: string;
  }): Promise<InstagramSendLaneTarget> {
    const account = await insertChannelAccount({ organizationId: owner.id, providerAccountId });
    const created = {
      scope: PRINCIPAL_SCOPE.VERIFIED({
        organizationPublicId: owner.public_id,
      }) as OrganizationPrincipalDatabaseScope,
      organizationId: owner.id,
      channelAccountId: account.id,
    };
    await service.createLanesForAccount(created);
    return created;
  }

  /** The stops as the organization of `target` reads them, in one unit of its own. */
  function readStops(channelAccountIds: readonly number[]) {
    return withAppDatabaseContext({
      scope: target.scope,
      callback: () =>
        service.readBroadcastStops({ organizationId: target.organizationId, channelAccountIds }),
    });
  }

  function minutesFromNow(minutes: number): Date {
    return new Date(serverNow() + minutes * MILLISECONDS_PER_MINUTE);
  }

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createOrganization();
    target = await createAccount({ owner: organization, providerAccountId: '17841477000000001' });
  });

  it('tells a too fast stop with its end', async () => {
    const stopUntil = minutesFromNow(15);
    await service.startLaneStop({ ...target, lanes: ['broadcast'], reason: 'too_fast', stopUntil });
    expect(await readStops([target.channelAccountId])).toEqual(
      new Map([[target.channelAccountId, { reason: 'too_fast', stopUntil }]]),
    );
  });

  it('tells an expired login with no end — the owner must act', async () => {
    await service.startLaneStop({
      ...target,
      lanes: 'all',
      reason: 'login_expired',
      stopUntil: null,
    });
    expect(await readStops([target.channelAccountId])).toEqual(
      new Map([[target.channelAccountId, { reason: 'login_expired', stopUntil: null }]]),
    );
  });

  it('tells nothing once the end has passed, though the lane still carries the stop', async () => {
    await service.startLaneStop({
      ...target,
      lanes: ['broadcast'],
      reason: 'too_fast',
      stopUntil: minutesFromNow(-1),
    });
    const lanes = await operatorQuery<Array<{ stop_reason: string | null }>>`
      SELECT stop_reason FROM app.instagram_send_lanes
      WHERE channel_account_id = ${target.channelAccountId} AND lane = 'broadcast'`;
    expect(lanes[0]?.stop_reason).toBe('too_fast');
    expect(await readStops([target.channelAccountId])).toEqual(new Map());
  });

  it('tells nothing for a stop of the other lanes, nor for an account with no stop', async () => {
    expect(await readStops([target.channelAccountId])).toEqual(new Map());
    await service.startLaneStop({
      ...target,
      lanes: ['slow', 'reply', 'fast'],
      reason: 'too_fast',
      stopUntil: minutesFromNow(15),
    });
    expect(await readStops([target.channelAccountId])).toEqual(new Map());
  });

  it('tells nothing of another organization’s account', async () => {
    const other = await createAccount({
      owner: await createOrganization(),
      providerAccountId: '17841477000000002',
    });
    await service.startLaneStop({
      ...other,
      lanes: ['broadcast'],
      reason: 'login_expired',
      stopUntil: null,
    });
    expect(await readStops([target.channelAccountId, other.channelAccountId])).toEqual(new Map());
  });

  it('reads several accounts with one query, and none for an empty list', async () => {
    const second = await createAccount({
      owner: organization,
      providerAccountId: '17841477000000003',
    });
    const free = await createAccount({
      owner: organization,
      providerAccountId: '17841477000000004',
    });
    const stopUntil = minutesFromNow(30);
    await service.startLaneStop({ ...target, lanes: ['broadcast'], reason: 'too_fast', stopUntil });
    await service.startLaneStop({
      ...second,
      lanes: ['broadcast'],
      reason: 'access_off',
      stopUntil: null,
    });

    const counted = await withAppDatabaseContext({
      scope: target.scope,
      callback: async (databaseHandle) => {
        const select = vi.spyOn(databaseHandle, 'select');
        const reader = new InstagramSendLaneService(
          new InstagramSendLaneRepository(databaseHandle),
          new InstagramSendStopRepository(databaseHandle),
        );
        const none = await reader.readBroadcastStops({
          organizationId: target.organizationId,
          channelAccountIds: [],
        });
        const queriesForNone = select.mock.calls.length;
        const stops = await reader.readBroadcastStops({
          organizationId: target.organizationId,
          channelAccountIds: [
            target.channelAccountId,
            second.channelAccountId,
            free.channelAccountId,
          ],
        });
        return { none, queriesForNone, stops, queries: select.mock.calls.length };
      },
    });
    expect(counted).toEqual({
      none: new Map(),
      queriesForNone: 0,
      stops: new Map([
        [target.channelAccountId, { reason: 'too_fast', stopUntil }],
        [second.channelAccountId, { reason: 'access_off', stopUntil: null }],
      ]),
      queries: 1,
    });
  });
});
