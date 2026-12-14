import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertLanes } from '@/domains/app/sub-domains/instagram-sending/__tests__/factories/instagram-sending.factory.js';
import {
  type InstagramQuietHoursReading,
  InstagramSendLaneRepository,
} from '@/domains/app/sub-domains/instagram-sending/instagram-send-lane.repository.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

/**
 * The quiet-hours read (feat-launch-ui-api-gaps D10, 7-D7, 7-C6, 7-C7): the account's
 * `is_quiet_hours_enabled` and the organization's clock from 22:00 to before 08:00 in its own time
 * zone, with the window's end — the window's edges, midnight, a daylight-saving night, the switch
 * off and no settings row; then the save-time wake of a lane sleeping on `quiet_hours`. Runs in the
 * organization's job scope (`test:rls-role` safe).
 */
describe('InstagramSendLaneRepository.readQuietHours (database)', () => {
  let organization: { id: number; public_id: string };
  let account: Awaited<ReturnType<typeof insertInstagramAccount>>;

  const scope = () => PRINCIPAL_SCOPE.JOB({ organizationPublicId: organization.public_id });

  async function readAt(now: string): Promise<InstagramQuietHoursReading> {
    return withAppDatabaseContext({
      scope: scope(),
      callback: () =>
        new InstagramSendLaneRepository().readQuietHours({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          now: new Date(now),
        }),
    });
  }

  async function setQuietHours(isEnabled: boolean): Promise<void> {
    await operatorQuery`
      INSERT INTO app.instagram_account_settings (organization_id, channel_account_id,
        is_quiet_hours_enabled)
      VALUES (${organization.id}, ${account.channel_account_id}, ${isEnabled})
      ON CONFLICT (organization_id, channel_account_id)
      DO UPDATE SET is_quiet_hours_enabled = EXCLUDED.is_quiet_hours_enabled`;
  }

  async function setTimezone(timezone: string): Promise<void> {
    await operatorQuery`
      UPDATE tenancy.organizations SET timezone = ${timezone} WHERE id = ${organization.id}`;
  }

  beforeEach(async () => {
    await cleanupDatabase();
    organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    account = await insertInstagramAccount({ organizationId: organization.id });
    await setTimezone('Europe/Berlin');
  });

  it('reads not quiet without a settings row, and with the switch off inside the window', async () => {
    // 23:00 in Berlin (UTC+1 in winter).
    expect(await readAt('2026-12-14T22:00:00.000Z')).toEqual({ isQuiet: false, endsAt: null });
    await setQuietHours(false);
    expect(await readAt('2026-12-14T22:00:00.000Z')).toEqual({ isQuiet: false, endsAt: null });
  });

  it.each([
    ['21:59 — not yet', '2026-12-14T20:59:00.000Z', null],
    ['22:00 — the window opens', '2026-12-14T21:00:00.000Z', '2026-12-15T07:00:00.000Z'],
    ['23:00', '2026-12-14T22:00:00.000Z', '2026-12-15T07:00:00.000Z'],
    ['midnight', '2026-12-14T23:00:00.000Z', '2026-12-15T07:00:00.000Z'],
    ['07:59 — still quiet', '2026-12-15T06:59:00.000Z', '2026-12-15T07:00:00.000Z'],
    ['08:00 — the window is over', '2026-12-15T07:00:00.000Z', null],
  ])('at %s organization time with the switch on', async (_case, now, endsAt) => {
    await setQuietHours(true);

    expect(await readAt(now)).toEqual(
      endsAt === null
        ? { isQuiet: false, endsAt: null }
        : { isQuiet: true, endsAt: new Date(endsAt) },
    );
  });

  it('ends at the local 08:00 across a daylight-saving night (Berlin, 2026-03-28 → 29: UTC+1 → UTC+2)', async () => {
    await setQuietHours(true);

    // 23:00 on Saturday (UTC+1); the clocks go forward at 02:00, so 08:00 on Sunday is 06:00 UTC.
    expect(await readAt('2026-03-28T22:00:00.000Z')).toEqual({
      isQuiet: true,
      endsAt: new Date('2026-03-29T06:00:00.000Z'),
    });
    // 03:30 local after the change (01:30 UTC) is still quiet, with the same end.
    expect(await readAt('2026-03-29T01:30:00.000Z')).toEqual({
      isQuiet: true,
      endsAt: new Date('2026-03-29T06:00:00.000Z'),
    });
    expect(await readAt('2026-03-29T06:00:00.000Z')).toEqual({ isQuiet: false, endsAt: null });
  });

  it("follows the organization's time zone: a change moves the window at the next read (7.10)", async () => {
    await setQuietHours(true);
    // 22:00 UTC: 23:00 in Berlin, 17:00 in New York.
    expect((await readAt('2026-12-14T22:00:00.000Z')).isQuiet).toBe(true);
    await setTimezone('America/New_York');
    expect((await readAt('2026-12-14T22:00:00.000Z')).isQuiet).toBe(false);
    expect(await readAt('2026-12-15T04:00:00.000Z')).toEqual({
      isQuiet: true,
      endsAt: new Date('2026-12-15T13:00:00.000Z'),
    });
  });

  it('the save-time wake gives a lane sleeping on quiet_hours a new turn now; the pick applies the window again (7-D7, 7-Q8)', async () => {
    await insertLanes({
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
    });
    await operatorQuery`
      UPDATE app.instagram_send_lanes
         SET state = 'sleeping', wait_reason = 'quiet_hours',
             next_run_at = now() + interval '8 hours'
       WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;

    const woken = await withAppDatabaseContext({
      scope: scope(),
      callback: () =>
        new InstagramSendLaneRepository().markIdleLanesDue({
          organizationId: organization.id,
          channelAccountId: account.channel_account_id,
          lanes: ['slow'],
          dueAt: new Date(),
        }),
    });

    expect(woken).toHaveLength(1);
    expect(Math.abs(woken[0]!.next_run_at!.getTime() - Date.now())).toBeLessThan(5_000);
    const rows = await operatorQuery<Array<{ wait_reason: string | null; state: string }>>`
      SELECT wait_reason, state FROM app.instagram_send_lanes
       WHERE channel_account_id = ${account.channel_account_id} AND lane = 'slow'`;
    expect(rows).toEqual([{ wait_reason: null, state: 'ready' }]);
  });
});
