import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import type { SegmentConditions } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.dto.js';
import { segments } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment.schema.js';
import {
  insertContact,
  insertInstagramAccount,
  readContactRow,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { contact_bulk_actions } from '@/domains/app/sub-domains/contact/contact-bulk-action/contact-bulk-action.schema.js';
import { contact_tag_count_deltas } from '@/domains/app/sub-domains/contact/contact-tag-count-delta.schema.js';
import { contact_tag_counts } from '@/domains/app/sub-domains/contact/contact-tag-count.schema.js';
import { contact_tag_events } from '@/domains/app/sub-domains/contact/contact-tag-event/contact-tag-event.schema.js';
import {
  applyOneSpellingMigration,
  applyOneSpellingMigrationAsTableOwner,
} from '@/domains/app/sub-domains/contact/contact-tag/__tests__/factories/contact-tag-one-spelling.factory.js';
import type { ContactTagColor } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.constants.js';
import { contact_tags } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.schema.js';
import { runContactTagCountFoldDuty } from '@/domains/app/sub-domains/contact/workers/contact-tag-count-fold.processor.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

const COMPOSED = 'caf\u00E9 lover';
const DECOMPOSED = 'cafe\u0301 lover';

type TagAccount = { id: number; channel_account_id: number; organizationId: number };

/**
 * The tags saved in two Unicode forms of one word, joined once at the deploy by migration
 * `20261224120000` and again by the tag-count fold for a pair the release before saves meanwhile
 * (Round 5 bug 9): the real migration file on seeded pairs.
 */
describe('one spelling per saved tag (Round 5 bug 9, database)', () => {
  let account: TagAccount;

  beforeEach(async () => {
    await cleanupDatabase();
    account = await accountOfNewOrganization();
  });

  async function accountOf(organizationId: number): Promise<TagAccount> {
    return { ...(await insertInstagramAccount({ organizationId })), organizationId };
  }

  async function accountOfNewOrganization(): Promise<TagAccount> {
    const owner = await createTestUser();
    return accountOf((await createTestOrganization({ ownerUserId: owner.id })).id);
  }

  const keyOf = (holder: TagAccount) => ({
    organization_id: holder.organizationId,
    channel_account_id: holder.channel_account_id,
  });

  /** A person holding `tags`, counted — or, `isPending`, with the changes still to be folded. */
  async function personWith(
    tags: string[],
    { on = account, isPending = false }: { on?: TagAccount; isPending?: boolean } = {},
  ): Promise<number> {
    const contact = await insertContact({
      organizationId: on.organizationId,
      instagramAccountId: on.id,
      tags,
    });
    for (const tag of tags) {
      if (isPending) {
        await getOperatorDatabase()
          .insert(contact_tag_count_deltas)
          .values({ ...keyOf(on), tag, change: 1 });
        continue;
      }
      await operatorQuery`
        INSERT INTO app.contact_tag_counts AS counts
          (organization_id, channel_account_id, tag, contact_count)
        VALUES (${on.organizationId}, ${on.channel_account_id}, ${tag}, 1)
        ON CONFLICT (organization_id, channel_account_id, tag)
        DO UPDATE SET contact_count = counts.contact_count + 1`;
    }
    return contact.id;
  }

  async function tagRow(
    name: string,
    { on = account, color = 'gray' }: { on?: TagAccount; color?: ContactTagColor } = {},
  ): Promise<string> {
    const public_id = generatePublicId('contactTag');
    await getOperatorDatabase()
      .insert(contact_tags)
      .values({ ...keyOf(on), public_id, name, color });
    return public_id;
  }

  const tagsOf = async (contactId: number) => (await readContactRow(contactId))?.tags;

  async function rowsOf(on: TagAccount = account) {
    return getOperatorDatabase()
      .select({ id: contact_tags.public_id, name: contact_tags.name, color: contact_tags.color })
      .from(contact_tags)
      .where(eq(contact_tags.channel_account_id, on.channel_account_id))
      .orderBy(asc(contact_tags.id));
  }

  async function countsOf(on: TagAccount = account): Promise<Record<string, number>> {
    const rows = await getOperatorDatabase()
      .select()
      .from(contact_tag_counts)
      .where(eq(contact_tag_counts.channel_account_id, on.channel_account_id));
    return Object.fromEntries(rows.map((row) => [row.tag, row.contact_count]));
  }

  async function pendingTags(): Promise<string[]> {
    const rows = await getOperatorDatabase().select().from(contact_tag_count_deltas);
    return rows.map((row) => row.tag);
  }

  const tagTree = (values: string[]): SegmentConditions => ({
    op: 'and',
    items: [{ field: 'tags', match: 'any', values }],
  });

  async function insertSegment(conditions: SegmentConditions, on = account): Promise<number> {
    const [segment] = await getOperatorDatabase()
      .insert(segments)
      .values({
        ...keyOf(on),
        public_id: generatePublicId('segment'),
        name: `Segment ${generatePublicId('segment').slice(-6)}`,
        conditions,
      })
      .returning({ id: segments.id });
    return segment!.id;
  }

  async function conditionsOf(segmentId: number): Promise<SegmentConditions | undefined> {
    const [segment] = await getOperatorDatabase()
      .select({ conditions: segments.conditions })
      .from(segments)
      .where(eq(segments.id, segmentId));
    return segment?.conditions;
  }

  /** The every-minute fold as the repair worker runs it, one round. */
  const runFoldDuty = () =>
    runContactTagCountFoldDuty({
      context: { now: new Date(), isBudgetSpent: () => false },
      runInDatabaseSlot: (callback) => callback(),
    });

  it.each([
    ['café: one sign, or e and an accent', COMPOSED, DECOMPOSED],
    ['naïve: one sign, or i and two dots', 'na\u00EFve fan', 'nai\u0308ve fan'],
    [
      'the Hindi word with ज़: the letter and a dot, or one sign',
      '\u091C\u093C\u0930\u0942\u0930\u0940',
      '\u095B\u0930\u0942\u0930\u0940',
    ],
    ['Vietnamese: composed, or the tone apart', 'l\u1EDBp', 'l\u01A1\u0301p'],
  ])('%s — everyone holds one tag, once', async (_word, composed, other) => {
    const both = await personWith(['first', other, 'middle', composed, 'last']);
    const otherOnly = await personWith([other]);
    const composedOnly = await personWith(['vip', composed]);
    await tagRow(composed);
    await tagRow(other);

    await applyOneSpellingMigrationAsTableOwner();

    expect(await tagsOf(both)).toEqual(['first', composed, 'middle', 'last']);
    expect(await tagsOf(otherOnly)).toEqual([composed]);
    expect(await tagsOf(composedOnly)).toEqual(['vip', composed]);
    expect((await rowsOf()).map((row) => row.name)).toEqual([composed]);
    expect(await countsOf()).toEqual({ first: 1, middle: 1, last: 1, vip: 1, [composed]: 3 });
  });

  it("keeps the older row's id and colour, and writes no tag event", async () => {
    await personWith([DECOMPOSED, COMPOSED]);
    const older = await tagRow(DECOMPOSED, { color: 'teal' });
    await tagRow(COMPOSED, { color: 'red' });

    await applyOneSpellingMigration();

    expect(await rowsOf()).toEqual([{ id: older, name: COMPOSED, color: 'teal' }]);
    expect(await getOperatorDatabase().select().from(contact_tag_events)).toEqual([]);
  });

  it('writes a tag saved only in the other form composed, with or without a tag row', async () => {
    const withRow = await personWith([DECOMPOSED]);
    const row = await tagRow(DECOMPOSED);
    const withoutRow = await personWith(['nai\u0308ve']);

    await applyOneSpellingMigration();

    expect(await tagsOf(withRow)).toEqual([COMPOSED]);
    expect(await tagsOf(withoutRow)).toEqual(['na\u00EFve']);
    expect(await rowsOf()).toEqual([{ id: row, name: COMPOSED, color: 'gray' }]);
    expect(await countsOf()).toEqual({ [COMPOSED]: 1, 'na\u00EFve': 1 });
  });

  it('keeps an empty tag, and one name of two that nobody holds', async () => {
    await tagRow(DECOMPOSED);
    await tagRow(COMPOSED);

    await applyOneSpellingMigration();

    expect((await rowsOf()).map((row) => row.name)).toEqual([COMPOSED]);
    expect(await countsOf()).toEqual({});
  });

  it('counts the real holders: a drifted count is put right and a pending change never brings the old name back', async () => {
    const holder = await personWith([DECOMPOSED], { isPending: true });
    await personWith([DECOMPOSED, COMPOSED], { isPending: true });
    await personWith(['vip'], { isPending: true });
    await getOperatorDatabase()
      .insert(contact_tag_counts)
      .values({ ...keyOf(account), tag: COMPOSED, contact_count: 9 });

    await applyOneSpellingMigration();

    expect(await countsOf()).toEqual({ [COMPOSED]: 2 });
    expect(await pendingTags()).toEqual(['vip']);
    await runFoldDuty();
    expect(await countsOf()).toEqual({ [COMPOSED]: 2, vip: 1 });
    expect(await tagsOf(holder)).toEqual([COMPOSED]);
  });

  it('other capitals of the word join it too, spelled as the oldest row; the segments and broadcasts that named them follow', async () => {
    const capital = await personWith(['Caf\u00E9 lover']);
    const small = await personWith([DECOMPOSED]);
    await tagRow('Caf\u00E9 lover');
    await tagRow(DECOMPOSED);
    const nested = await insertSegment({
      op: 'or',
      items: [
        { field: 'has_email', value: true },
        {
          op: 'and',
          items: [
            { field: 'tags', match: 'all', values: ['vip', DECOMPOSED, COMPOSED] },
            { field: 'username', operator: 'contains', value: DECOMPOSED },
          ],
        },
      ],
    } as SegmentConditions);
    const [broadcast] = await getOperatorDatabase()
      .insert(broadcasts)
      .values({
        ...keyOf(account),
        public_id: generatePublicId('broadcast'),
        name: 'Tagged people',
        status: 'draft',
        mode: 'now',
        conditions: tagTree([DECOMPOSED]),
      })
      .returning({ id: broadcasts.id });

    await applyOneSpellingMigration();

    for (const contactId of [capital, small]) {
      expect(await tagsOf(contactId)).toEqual(['Caf\u00E9 lover']);
    }
    expect((await rowsOf()).map((row) => row.name)).toEqual(['Caf\u00E9 lover']);
    expect(await conditionsOf(nested)).toEqual({
      op: 'or',
      items: [
        { field: 'has_email', value: true },
        {
          op: 'and',
          items: [
            { field: 'tags', match: 'all', values: ['vip', 'Caf\u00E9 lover'] },
            { field: 'username', operator: 'contains', value: DECOMPOSED },
          ],
        },
      ],
    });
    const [draft] = await getOperatorDatabase()
      .select({ conditions: broadcasts.conditions })
      .from(broadcasts)
      .where(eq(broadcasts.id, broadcast!.id));
    expect(draft?.conditions).toEqual(tagTree(['Caf\u00E9 lover']));
  });

  it('leaves different words, other spaces and composed names in two cases as they are', async () => {
    const plain = ['cafe lover', 'caf\u00E9  lover', 'Sale', 'SALE', '\uD83D\uDE00 fan'];
    const person = await personWith([...plain, DECOMPOSED]);
    for (const name of plain) await tagRow(name);
    const segment = await insertSegment(tagTree(['cafe lover', 'SALE']));

    await applyOneSpellingMigration();

    expect(await tagsOf(person)).toEqual([...plain, COMPOSED]);
    expect((await rowsOf()).map((row) => row.name)).toEqual(plain);
    expect(await conditionsOf(segment)).toEqual(tagTree(['cafe lover', 'SALE']));
    expect(await countsOf()).toEqual(
      Object.fromEntries([...plain, COMPOSED].map((name) => [name, 1])),
    );
  });

  it('never joins across accounts or organizations: each keeps its own row, count and segments', async () => {
    const sibling = await accountOf(account.organizationId);
    const stranger = await accountOfNewOrganization();
    const mine = await personWith([DECOMPOSED]);
    const siblings = await personWith([COMPOSED], { on: sibling });
    const strangers = await personWith([DECOMPOSED, COMPOSED], { on: stranger });
    const ids = {
      mine: await tagRow(DECOMPOSED),
      sibling: await tagRow(COMPOSED, { on: sibling, color: 'blue' }),
      stranger: await tagRow('CAF\u00C9 LOVER', { on: stranger, color: 'pink' }),
    };
    const siblingSegment = await insertSegment(tagTree([DECOMPOSED]), sibling);

    await applyOneSpellingMigration();

    expect(await tagsOf(mine)).toEqual([COMPOSED]);
    expect(await tagsOf(siblings)).toEqual([COMPOSED]);
    expect(await tagsOf(strangers)).toEqual(['CAF\u00C9 LOVER']);
    expect(await rowsOf()).toEqual([{ id: ids.mine, name: COMPOSED, color: 'gray' }]);
    expect(await rowsOf(sibling)).toEqual([{ id: ids.sibling, name: COMPOSED, color: 'blue' }]);
    expect(await rowsOf(stranger)).toEqual([
      { id: ids.stranger, name: 'CAF\u00C9 LOVER', color: 'pink' },
    ]);
    expect(await countsOf()).toEqual({ [COMPOSED]: 1 });
    expect(await countsOf(sibling)).toEqual({ [COMPOSED]: 1 });
    expect(await countsOf(stranger)).toEqual({ 'CAF\u00C9 LOVER': 1 });
    // The sibling account had no pair, so nothing of it was written.
    expect(await conditionsOf(siblingSegment)).toEqual(tagTree([DECOMPOSED]));
  });

  it('a second run changes nothing, and an empty database runs clean', async () => {
    await applyOneSpellingMigration();
    const person = await personWith([DECOMPOSED, COMPOSED]);
    await tagRow(DECOMPOSED);
    await applyOneSpellingMigration();
    const snapshot = () =>
      Promise.all([
        operatorQuery`SELECT xmin::text AS written, * FROM app.contacts`,
        operatorQuery`SELECT xmin::text AS written, * FROM app.contact_tags`,
        operatorQuery`SELECT xmin::text AS written, * FROM app.contact_tag_counts`,
      ]);
    const before = await snapshot();

    await applyOneSpellingMigration();

    expect(await snapshot()).toEqual(before);
    expect(await tagsOf(person)).toEqual([COMPOSED]);
  });

  it('a name composing would take past 50 characters keeps its form, joined all the same', async () => {
    const oneSign = `\u095B${'\u0930'.repeat(49)}`;
    const capital = `${oneSign.slice(0, 49)}a`;
    const other = `${oneSign.slice(0, 49)}A`;
    const person = await personWith([capital, other]);
    await tagRow(capital);

    await applyOneSpellingMigration();
    await applyOneSpellingMigration();

    expect(await tagsOf(person)).toEqual([capital]);
    expect((await rowsOf()).map((row) => row.name)).toEqual([capital]);
    expect(await countsOf()).toEqual({ [capital]: 1 });
  });

  it('leaves a tag that a rename, merge or delete is changing now; the next run joins it', async () => {
    const person = await personWith([DECOMPOSED]);
    await tagRow(DECOMPOSED);
    await getOperatorDatabase()
      .insert(contact_bulk_actions)
      .values({
        ...keyOf(account),
        public_id: generatePublicId('contactBulkAction'),
        token: 'abcdefabcdef',
        action: 'rename_tag',
        tag: DECOMPOSED,
        target_tag: 'regular',
        selection: { contactPublicIds: null, filter: null, isTagRoute: true },
      });

    await applyOneSpellingMigration();
    expect(await tagsOf(person)).toEqual([DECOMPOSED]);

    await operatorQuery`
      UPDATE app.contact_bulk_actions SET status = 'done', finished_at = now()`;
    await applyOneSpellingMigration();
    expect(await tagsOf(person)).toEqual([COMPOSED]);
  });

  it("the minute's fold joins a pair the release before saved after the migration, in its organization only", async () => {
    await applyOneSpellingMigration();
    const stranger = await accountOfNewOrganization();
    const strangers = await personWith([DECOMPOSED], { on: stranger });
    const composedHolder = await personWith([COMPOSED]);
    await tagRow(COMPOSED);
    // Its save: the tag, the tag's own row, and the pending count change that brings the fold here.
    const late = await personWith([DECOMPOSED], { isPending: true });
    await tagRow(DECOMPOSED);

    await runFoldDuty();

    expect(await tagsOf(late)).toEqual([COMPOSED]);
    expect(await tagsOf(composedHolder)).toEqual([COMPOSED]);
    expect((await rowsOf()).map((row) => row.name)).toEqual([COMPOSED]);
    expect(await countsOf()).toEqual({ [COMPOSED]: 2 });
    expect(await pendingTags()).toEqual([]);
    // No change of its tags was pending, so its turn has not come.
    expect(await tagsOf(strangers)).toEqual([DECOMPOSED]);
  });
});
