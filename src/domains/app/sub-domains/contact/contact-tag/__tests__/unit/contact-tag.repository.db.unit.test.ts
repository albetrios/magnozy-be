import { drizzle } from 'drizzle-orm/node-postgres';
import { beforeEach, describe, expect, it } from 'vitest';
import { pool } from '@/infrastructure/database/connection.js';
import type { RequestScopedPostgresDatabase } from '@/infrastructure/database/contexts/database-context-runtime.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { insertInstagramAccount } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { contact_tag_counts } from '@/domains/app/sub-domains/contact/contact-tag-count.schema.js';
import { contact_tag_count_deltas } from '@/domains/app/sub-domains/contact/contact-tag-count-delta.schema.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import { segments } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  ContactTagRepository,
  isContactTagNameConflict,
} from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.repository.js';

/**
 * The tag rows against the database (feat-notifications-links-tags-and-inbox routes-final § 2, CG2,
 * L-D42; feat-launch-ui-api-gaps § 9): rows made on demand keep the tag's case and are never
 * doubled — in any case (9-D2); every read and lock names one organization (and one account where
 * it takes one); rename, recolour and delete change only the named row; the create's insert, count
 * and taken checks; the account's spellings (9-D5).
 */
describe('ContactTagRepository (database)', () => {
  const repository = new ContactTagRepository(
    drizzle({ client: pool }) as unknown as RequestScopedPostgresDatabase,
  );
  let organizationId: number;
  let channelAccountId: number;
  let channelAccountPublicId: string;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    channelAccountPublicId = account.public_id;
  });

  /** Names the account's contacts hold: folded counts and pending deltas, as tag writes leave them. */
  async function holdNames({
    counts = [],
    deltas = [],
  }: {
    counts?: { tag: string; contact_count: number }[];
    deltas?: { tag: string; change: number }[];
  }): Promise<void> {
    const key = { organization_id: organizationId, channel_account_id: channelAccountId };
    if (counts.length > 0) {
      await getOperatorDatabase()
        .insert(contact_tag_counts)
        .values(counts.map((count) => ({ ...key, ...count })));
    }
    if (deltas.length > 0) {
      await getOperatorDatabase()
        .insert(contact_tag_count_deltas)
        .values(deltas.map((delta) => ({ ...key, ...delta })));
    }
  }

  it('makes the missing rows once, gray and in the case given, and lists them by name', async () => {
    await repository.insertMissing({ organizationId, channelAccountId, names: ['VIP', 'lead'] });
    await repository.insertMissing({ organizationId, channelAccountId, names: ['VIP', 'new'] });
    const rows = await repository.listByNames({
      organizationId,
      channelAccountId,
      names: ['VIP', 'lead', 'new', 'vip', 'absent'],
    });
    expect(rows.map((row) => row.name).sort()).toEqual(['VIP', 'lead', 'new']);
    for (const row of rows) {
      expect(row.color).toBe('gray');
      expect(row.public_id).toMatch(/^ctag_[a-z0-9]{21}$/);
      expect(row.channel_account_public_id).toMatch(/^cha_/);
    }
    expect(await repository.listByNames({ organizationId, channelAccountId, names: [] })).toEqual(
      [],
    );
  });

  it('locks by public id and by name only inside the named organization and account', async () => {
    await repository.insertMissing({ organizationId, channelAccountId, names: ['vip'] });
    const [vip] = await repository.listByNames({
      organizationId,
      channelAccountId,
      names: ['vip'],
    });
    const otherOrganization = await createTestOrganization({
      ownerUserId: (await createTestUser()).id,
    });
    const otherAccountId = (await insertInstagramAccount({ organizationId: otherOrganization.id }))
      .channel_account_id;

    expect(
      (await repository.lockByPublicIds({ organizationId, publicIds: [vip?.public_id ?? ''] })).map(
        (row) => row.name,
      ),
    ).toEqual(['vip']);
    expect(
      await repository.lockByPublicIds({
        organizationId: otherOrganization.id,
        publicIds: [vip?.public_id ?? ''],
      }),
    ).toEqual([]);
    expect(await repository.lockByPublicIds({ organizationId, publicIds: [] })).toEqual([]);
    expect(
      (await repository.lockByName({ organizationId, channelAccountId, name: 'vip' }))?.id,
    ).toBe(vip?.id);
    expect(
      await repository.lockByName({
        organizationId,
        channelAccountId: otherAccountId,
        name: 'vip',
      }),
    ).toBeNull();
  });

  it('renames, recolours and deletes only the named row', async () => {
    await repository.insertMissing({ organizationId, channelAccountId, names: ['vip', 'lead'] });
    const [lead, vip] = await repository
      .listByNames({
        organizationId,
        channelAccountId,
        names: ['vip', 'lead'],
      })
      .then((rows) => [...rows].sort((left, right) => left.name.localeCompare(right.name)));
    if (lead === undefined || vip === undefined) throw new Error('rows missing');

    await repository.update({
      organizationId,
      contactTagId: vip.id,
      values: { name: 'VIP buyers', color: 'teal' },
    });
    const [renamed] = await repository.listByNames({
      organizationId,
      channelAccountId,
      names: ['VIP buyers'],
    });
    expect(renamed).toMatchObject({ id: vip.id, public_id: vip.public_id, color: 'teal' });
    expect(renamed?.updated_at.getTime()).toBeGreaterThanOrEqual(vip.updated_at.getTime());

    await repository.delete({ organizationId, contactTagId: vip.id });
    await repository.deleteByName({ organizationId, channelAccountId, name: 'absent' });
    expect(
      (
        await repository.listByNames({
          organizationId,
          channelAccountId,
          names: ['VIP buyers', 'lead'],
        })
      ).map((row) => row.name),
    ).toEqual(['lead']);

    await repository.deleteByName({ organizationId, channelAccountId, name: 'lead' });
    expect(
      await repository.listByNames({ organizationId, channelAccountId, names: ['lead'] }),
    ).toEqual([]);
  });

  it('holds one row per account and name in any case (9-D2): the on-demand insert skips another case — of a row or of an earlier name in its list — and the insert refuses the exact name as a name conflict', async () => {
    await repository.insertMissing({ organizationId, channelAccountId, names: ['VIP'] });
    await repository.insertMissing({
      organizationId,
      channelAccountId,
      names: ['vip', 'Lead', 'LEAD'],
    });
    expect(
      (
        await repository.listByNames({
          organizationId,
          channelAccountId,
          names: ['VIP', 'vip', 'Lead', 'LEAD'],
        })
      )
        .map((row) => row.name)
        .sort(),
    ).toEqual(['Lead', 'VIP']);

    let caught: unknown;
    try {
      await repository.insert({
        organizationId,
        channelAccountId,
        channelAccountPublicId,
        name: 'Lead',
        color: 'teal',
      });
    } catch (error) {
      caught = error;
    }
    expect(isContactTagNameConflict(caught)).toBe(true);
    expect(isContactTagNameConflict(new Error('another failure'))).toBe(false);

    const gold = await repository.insert({
      organizationId,
      channelAccountId,
      channelAccountPublicId,
      name: 'Gold',
      color: 'yellow',
    });
    expect(gold).toMatchObject({
      name: 'Gold',
      color: 'yellow',
      channel_account_public_id: channelAccountPublicId,
    });
    expect(gold.public_id).toMatch(/^ctag_[a-z0-9]{21}$/);
    expect(await repository.countForAccount({ organizationId, channelAccountId })).toBe(3);
  });

  it('finds a name in any case, leaving out the tag named as the exception (9-D6)', async () => {
    await repository.insertMissing({ organizationId, channelAccountId, names: ['VIP'] });

    const vip = await repository.lockByName({ organizationId, channelAccountId, name: 'vip' });

    if (vip === null) throw new Error('no VIP row');
    expect(vip.name).toBe('VIP');
    expect(
      await repository.lockByName({
        organizationId,
        channelAccountId,
        name: 'Vip',
        exceptContactTagId: vip.id,
      }),
    ).toBeNull();
    expect(await repository.findChannelAccountId({ organizationId, channelAccountPublicId })).toBe(
      channelAccountId,
    );
    expect(
      await repository.findChannelAccountId({
        organizationId: organizationId + 1_000_000,
        channelAccountPublicId,
      }),
    ).toBeNull();
  });

  it("reads the account's spelling of each name: its row, else the spelling its contacts hold most, else the name as given (9-D5)", async () => {
    await repository.insertMissing({ organizationId, channelAccountId, names: ['VIP'] });
    await holdNames({
      counts: [
        { tag: 'Gold', contact_count: 3 },
        { tag: 'GOLD', contact_count: 1 },
        { tag: 'Gone', contact_count: 1 },
      ],
      deltas: [
        { tag: 'Lead', change: 1 },
        { tag: 'Gone', change: -1 },
      ],
    });

    const spellings = await repository.findSpellings({
      organizationId,
      channelAccountId,
      names: ['vip', 'gold', 'GOLD', 'lead', 'gone', 'new'],
    });

    expect(Object.fromEntries(spellings)).toEqual({
      vip: 'VIP',
      gold: 'Gold',
      // A spelling contacts hold exactly keeps itself.
      GOLD: 'GOLD',
      lead: 'Lead',
      // Nobody holds "Gone" any more (its pending delta takes it to 0).
      gone: 'gone',
      new: 'new',
    });
    expect(
      await repository.findHeldSpellings({ organizationId, channelAccountId, name: 'gold' }),
    ).toEqual(['Gold', 'GOLD']);
    expect(
      await repository.findHeldSpellings({ organizationId, channelAccountId, name: 'gone' }),
    ).toEqual([]);
    expect(await repository.findSpellings({ organizationId, channelAccountId, names: [] })).toEqual(
      new Map(),
    );
  });

  describe('one tag per word whatever its Unicode form (fix-audience-tags-notes-and-filters TG1, bug 9)', () => {
    const composed = 'caf\u00E9';
    const decomposed = 'cafe\u0301';
    const singleSign = '\u095B';
    const twoSigns = '\u091C\u093C';

    it('the on-demand insert makes a row for each form contacts hold, and skips another case', async () => {
      const key = { organizationId, channelAccountId };
      await repository.insertMissing({ ...key, names: [decomposed] });
      await repository.insertMissing({
        ...key,
        names: [composed, 'CAF\u00C9', singleSign, twoSigns, 'cafe'],
      });

      const rows = await repository.listByNames({
        ...key,
        names: [composed, decomposed, 'CAF\u00C9', singleSign, twoSigns, 'cafe'],
      });
      // Each held form gets its row, so Manage tags lists both and can merge them (D5).
      expect(rows.map((row) => row.name).sort()).toEqual(
        [composed, decomposed, singleSign, twoSigns, 'cafe'].sort(),
      );
    });

    it('finds, locks and spells a name by its stored form', async () => {
      const key = { organizationId, channelAccountId };
      await repository.insertMissing({ ...key, names: [decomposed] });
      await holdNames({
        counts: [{ tag: singleSign, contact_count: 2 }],
        deltas: [{ tag: 'nai\u0308ve', change: 1 }],
      });

      expect((await repository.lockByName({ ...key, name: composed }))?.name).toBe(decomposed);
      expect(await repository.findHeldSpellings({ ...key, name: twoSigns })).toEqual([singleSign]);
      expect(
        Object.fromEntries(
          await repository.findSpellings({
            ...key,
            names: [composed, 'Caf\u00E9', twoSigns, 'na\u00EFve', 'cafe'],
          }),
        ),
      ).toEqual({
        [composed]: decomposed,
        'Caf\u00E9': decomposed,
        [twoSigns]: singleSign,
        'na\u00EFve': 'nai\u0308ve',
        cafe: 'cafe',
      });
    });

    it('prefers the exact form where an account already has both rows', async () => {
      const key = { organizationId, channelAccountId };
      for (const name of [decomposed, composed]) {
        await repository.insert({ ...key, channelAccountPublicId, name, color: 'gray' });
      }

      expect((await repository.lockByName({ ...key, name: composed }))?.name).toBe(composed);
      expect((await repository.lockByName({ ...key, name: decomposed }))?.name).toBe(decomposed);
      expect((await repository.findSpellings({ ...key, names: [composed] })).get(composed)).toBe(
        composed,
      );
    });

    it('counts and names the automations and segments that use a tag in either form, case kept apart', async () => {
      const key = { organizationId, channelAccountId };
      const automation = await insertAutomation({ ...key, name: 'Tags them', tags: [composed] });
      await getOperatorDatabase()
        .insert(segments)
        .values({
          public_id: generatePublicId('segment'),
          organization_id: organizationId,
          channel_account_id: channelAccountId,
          name: 'Cafe people',
          conditions: {
            op: 'and',
            items: [{ field: 'tags', match: 'any', values: [decomposed] }],
          },
        });

      const usage = await repository.countUsage({
        ...key,
        names: [composed, decomposed, 'CAF\u00C9', 'cafe'],
      });
      expect(Object.fromEntries(usage)).toEqual({
        [composed]: { automation_count: 1, segment_count: 1 },
        [decomposed]: { automation_count: 1, segment_count: 1 },
        'CAF\u00C9': { automation_count: 0, segment_count: 0 },
        cafe: { automation_count: 0, segment_count: 0 },
      });
      for (const name of [composed, decomposed]) {
        expect(await repository.listUsers({ ...key, name })).toEqual({
          automations: [{ id: automation.public_id, name: 'Tags them' }],
          segments: [{ id: expect.stringMatching(/^seg/), name: 'Cafe people' }],
        });
      }
    });
  });
});
