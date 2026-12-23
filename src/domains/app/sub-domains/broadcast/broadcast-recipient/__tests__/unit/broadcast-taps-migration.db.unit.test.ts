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

const TAPS_MIGRATION = '20261223130006_app_broadcasts_taps_people.sql';

/** The file that first stored button taps per person; a day after it was applied is the cut-off. */
const PER_PERSON_MIGRATION = '20261213101200_app_broadcast_recipients_public_id_tapped_at.sql';

/** The one-time recount of bug 23 (D15): `taps` is the people who tapped, never above what is known. */
describe('the taps recount (bug 23, database)', () => {
  let owner: RecountOwner;

  /** Moves the broadcast's start to `hours` after the per-person file reached this database. */
  async function startAfterPerPerson(broadcastId: number, hours: number) {
    await operatorQuery`
      UPDATE app.broadcasts AS broadcast
      SET started_at = applied.applied_at + make_interval(hours => ${hours}::int),
          finished_at = applied.applied_at + make_interval(hours => ${hours}::int)
      FROM public.schema_migrations AS applied
      WHERE applied.filename = ${PER_PERSON_MIGRATION} AND broadcast.id = ${broadcastId}`;
    return readRecountBroadcast(broadcastId);
  }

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

  it('counts the kept recipients who tapped, and caps an older broadcast at sent', async () => {
    const { id: everyTapId } = await insertRecountBroadcast({
      owner,
      numbers: { matched: 3, sent: 3, taps: 12 },
      recipients: [
        { status: 'sent', hasTapped: true },
        { status: 'sent', hasTapped: true },
        { status: 'sent' },
      ],
    });
    const { id: linksOnlyId } = await insertRecountBroadcast({
      owner,
      numbers: { matched: 1, sent: 1, taps: 0 },
      recipients: [{ status: 'sent', hasTapped: true }],
    });
    const everyTap = await startAfterPerPerson(everyTapId, 48);
    const linksOnly = await startAfterPerPerson(linksOnlyId, 48);
    const pastItsKeep = await insertRecountBroadcast({
      owner,
      numbers: { matched: 9, sent: 7, taps: 20 },
      recipients: [],
    });
    const pastItsKeepBelow = await insertRecountBroadcast({
      owner,
      numbers: { matched: 9, sent: 7, taps: 4 },
      recipients: [],
    });

    // Started while that release still rolled out: its button taps were never stored per
    // person, and the link opener alone is known (D22).
    const beforePerPerson = await insertRecountBroadcast({
      owner,
      numbers: { matched: 5, sent: 5, taps: 4 },
      recipients: [{ status: 'sent', hasTapped: true }, { status: 'sent' }],
    });
    const old = await startAfterPerPerson(beforePerPerson.id, 1);
    const nobodyKnown = await insertRecountBroadcast({
      owner,
      numbers: { matched: 2, sent: 2, taps: 6 },
      recipients: [{ status: 'sent' }, { status: 'sent' }],
    });

    // Twice: the second run changes nothing.
    for (let run = 0; run < 2; run += 1) {
      await applyRecount(TAPS_MIGRATION);
      // Every other column, `updated_at` (the edit guard) included, is as it was.
      expect(await readRecountBroadcast(everyTap.id)).toEqual({ ...everyTap, taps: 2 });
      expect(await readRecountBroadcast(linksOnly.id)).toEqual({ ...linksOnly, taps: 1 });
      expect(await readRecountBroadcast(pastItsKeep.id)).toEqual({ ...pastItsKeep, taps: 7 });
      expect(await readRecountBroadcast(pastItsKeepBelow.id)).toEqual(pastItsKeepBelow);
      expect(await readRecountBroadcast(beforePerPerson.id)).toEqual(old);
      expect(await readRecountBroadcast(nobodyKnown.id)).toEqual({ ...nobodyKnown, taps: 2 });
    }
  });
});
