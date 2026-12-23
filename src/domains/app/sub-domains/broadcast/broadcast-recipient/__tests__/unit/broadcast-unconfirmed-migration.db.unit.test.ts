import { beforeEach, describe, expect, it } from 'vitest';
import {
  applyRecount,
  insertRecountBroadcast,
  readRecountBroadcast,
  type RecountOwner,
} from '@/domains/app/sub-domains/broadcast/broadcast-recipient/__tests__/factories/broadcast-recount.factory.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

const UNCONFIRMED_MIGRATION = '20261223130003_app_broadcasts_unconfirmed.sql';

/** The one-time recount of bug 22 (D15): kept `unknown` recipients join `sent` and `unconfirmed`. */
describe('the not-confirmed recount (bug 22, database)', () => {
  let owner: RecountOwner;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    const account = await insertInstagramAccount({ organizationId: organization.id });
    owner = {
      organizationId: organization.id,
      channelAccountId: account.channel_account_id,
      instagramAccountId: account.id,
    };
  });

  it('adds the kept unknown recipients to sent and unconfirmed, and moves nothing else', async () => {
    const withUnknown = await insertRecountBroadcast({
      owner,
      numbers: { matched: 5, sent: 1, skipped: 1, taps: 3 },
      recipients: [
        { status: 'unknown' },
        { status: 'unknown' },
        { status: 'sent' },
        { status: 'skipped' },
        { status: 'waiting' },
      ],
    });
    const without = await insertRecountBroadcast({
      owner,
      numbers: { matched: 1, sent: 1 },
      recipients: [{ status: 'sent' }],
    });
    const pastItsKeep = await insertRecountBroadcast({
      owner,
      numbers: { matched: 9, sent: 7 },
      recipients: [],
    });

    await applyRecount(UNCONFIRMED_MIGRATION);

    // Every other column, `updated_at` (the edit guard) included, is as it was.
    expect(await readRecountBroadcast(withUnknown.id)).toEqual({
      ...withUnknown,
      sent: 3,
      unconfirmed: 2,
    });
    expect(await readRecountBroadcast(without.id)).toEqual(without);
    expect(await readRecountBroadcast(pastItsKeep.id)).toEqual(pastItsKeep);
  });

  it('refuses an unconfirmed below 0 or above sent', async () => {
    const { id } = await insertRecountBroadcast({ owner, numbers: { sent: 1 }, recipients: [] });
    for (const unconfirmed of [-1, 2]) {
      await expect(
        operatorQuery`UPDATE app.broadcasts SET unconfirmed = ${unconfirmed} WHERE id = ${id}`,
      ).rejects.toThrow('chk_broadcasts_unconfirmed');
    }
    await operatorQuery`UPDATE app.broadcasts SET unconfirmed = 1 WHERE id = ${id}`;
  });
});
