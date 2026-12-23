import {
  and,
  arrayContains,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lt,
  type SQL,
  sql,
} from 'drizzle-orm';
import { beforeEach, describe, expect, it } from 'vitest';
import { MILLISECONDS_PER_DAY, MILLISECONDS_PER_HOUR } from '@/shared/constants/ttl.constants.js';
import { contacts } from '@/domains/app/sub-domains/contact/contact.schema.js';
import { contact_activities } from '@/domains/app/sub-domains/contact/contact-activity.schema.js';
import type { ContactFilter } from '@/domains/app/sub-domains/contact/contact.types.js';
import { contactHadRunOfAutomation } from '@/domains/app/sub-domains/automation/automation-run/automation-run.schema.js';
import { instagram_comments } from '@/domains/app/sub-domains/instagram-account/instagram-comment/instagram-comment.schema.js';
import { appContactInboxConditions } from '@/domains/app/app-contact-inbox.repository.js';
import { insertInstagramConversation } from '@/domains/app/sub-domains/instagram-conversation/__tests__/factories/instagram-conversation.factory.js';
import {
  type ConditionReferences,
  buildConditionTreeSql,
  buildSegmentAudienceCondition,
  contactFilterConditionsSql,
  hasSegmentDayWindow,
  segmentAutomationPublicIds,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.repository.js';
import type {
  SegmentCondition,
  SegmentConditions,
} from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.dto.js';
import {
  insertContact,
  insertInstagramAccount,
} from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { insertAutomation } from '@/domains/app/sub-domains/automation/__tests__/factories/automation.factory.js';
import {
  insertAutomationCommentLog,
  insertAutomationRun,
  insertAutomationRunEvent,
  nextInstagramObjectId,
} from '@/domains/app/sub-domains/automation/automation-run/__tests__/factories/automation-run.factory.js';
import { BroadcastSegmentConditionService } from '@/domains/app/sub-domains/broadcast/broadcast-segment/broadcast-segment-condition.service.js';
import {
  type ContactPropertyFixtureRow,
  insertContactProperty,
  insertContactPropertyValue,
} from '@/domains/app/sub-domains/contact/contact-property/__tests__/factories/contact-property.factory.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { getOperatorDatabase, operatorQuery } from '@/tests/helpers/operator-database.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';

/** A time `milliseconds` ago. */
function ago(milliseconds: number): Date {
  return new Date(Date.now() - milliseconds);
}

/** The contact list's filter with nothing set but `overrides`. */
function contactFilter(overrides: Partial<ContactFilter>): ContactFilter {
  return {
    q: undefined,
    tags: [],
    tagsMatch: undefined,
    hasEmail: undefined,
    hasPhone: undefined,
    isFollowingAccount: undefined,
    isFollowedByAccount: undefined,
    firstSeenFrom: undefined,
    firstSeenTo: undefined,
    automationPublicId: undefined,
    isOptedOut: undefined,
    isAutomationsPaused: undefined,
    cameInVia: [],
    firstAutomationPublicId: undefined,
    isInAutomation: undefined,
    isUnread: undefined,
    assignee: undefined,
    isWindowOpen: undefined,
    followersMin: undefined,
    followersMax: undefined,
    username: undefined,
    inAnyAutomation: undefined,
    conditionsText: undefined,
    ...overrides,
  };
}

/** A one-condition `and` tree. */
function only(condition: SegmentCondition): SegmentConditions {
  return { op: 'and', items: [condition] };
}

/**
 * The one condition language's builders against the database (feat-audience routes-final § 2.B
 * BS3, BSC3; AU-D7; AC-1): each twin of a contact list flat filter selects exactly the set the old
 * flat filter selected — the old expressions are written out here as they stood before R1 — the
 * tree builder leaves nobody out while the segment audience keeps its exclusions, an unknown field
 * throws, and `ran` reads every stored run while `started` reads the last 90 days. `in_automation`
 * (R2) selects the contacts holding an open run, and its flat twin `is_in_automation` the same set;
 * `has_unread` and `window_open` (R3) select theirs — `false` includes the contacts with no
 * conversation and the ones who never wrote — and their flat twins `is_unread` / `is_window_open`
 * the same sets. `followers` (R5) selects an inclusive range where an unknown count never matches,
 * and the flat `tags` + `tags_match` and `followers_min` / `followers_max` select what their
 * conditions select. `followed_by_account` (R8) selects the contacts the account follows or not —
 * a never-read contact matches neither — and its flat twin `is_followed_by_account` the same set.
 * `property` (R7) selects by her value of one custom property with every operator of every type —
 * each negative includes the contacts with no value — and throws on a property that did not
 * resolve; the usage read finds the live segments and the broadcasts that are not done or
 * cancelled naming a property, and the option values they list.
 */
describe('broadcast-segment condition builders (database)', () => {
  let organizationId: number;
  let organizationPublicId: string;
  let channelAccountId: number;
  let instagramAccountId: number;
  let automationPublicId: string;
  let automationId: number;
  let references: ConditionReferences;
  const firstSeenEdge = new Date('2026-11-15T00:00:00.000Z');
  const ids: Record<string, number> = {};
  /** Avery's run (100 days ago) and blake's (this week), the two runs every test starts with. */
  let averyRun: Awaited<ReturnType<typeof insertAutomationRun>>;
  let blakeRun: Awaited<ReturnType<typeof insertAutomationRun>>;

  beforeEach(async () => {
    await cleanupDatabase();
    const organization = await createTestOrganization({ ownerUserId: (await createTestUser()).id });
    organizationId = organization.id;
    organizationPublicId = organization.public_id;
    const account = await insertInstagramAccount({ organizationId });
    channelAccountId = account.channel_account_id;
    instagramAccountId = account.id;
    const automation = await insertAutomation({ organizationId, instagramAccountId: account.id });
    automationPublicId = automation.public_id;
    automationId = automation.id;
    references = {
      automationIds: new Map([[automation.public_id, automation.id]]),
      timeZone: 'UTC',
    };
    const contact = async (
      name: string,
      overrides: Omit<Parameters<typeof insertContact>[0], 'organizationId' | 'instagramAccountId'>,
    ) => {
      ids[name] = (
        await insertContact({
          organizationId,
          instagramAccountId: account.id,
          username: name,
          first_seen_at: new Date('2026-12-01T00:00:00.000Z'),
          ...overrides,
        })
      ).id;
    };

    // Followers: avery 1,500, blake 100, gray unknown (never read), river 0. The account follows
    // river, not avery; blake and gray were never read for it (R8).
    await contact('avery', {
      tags: ['vip', 'buyer'],
      followers_count: 1500,
      email: 'avery@example.com',
      email_collected_at: new Date(),
      is_following_account: true,
      follow_checked_at: new Date(),
      is_followed_by_account: false,
      came_in_via: 'comment',
      first_automation_id: automation.id,
      first_seen_at: new Date('2026-11-01T00:00:00.000Z'),
    });
    await contact('blake', {
      tags: ['vip'],
      followers_count: 100,
      phone: '+14155550123',
      phone_collected_at: new Date(),
      is_following_account: false,
      follow_checked_at: new Date(),
      came_in_via: 'story_reply',
      opted_out_at: new Date(),
    });
    await contact('gray', {
      tags: [],
      came_in_via: 'ref_link',
      came_in_ref: 'spring',
      automations_off_at: new Date(),
      first_seen_at: firstSeenEdge,
    });
    await contact('river', {
      tags: ['buyer'],
      followers_count: 0,
      is_followed_by_account: true,
      last_broadcast_at: ago(MILLISECONDS_PER_HOUR),
    });
    // Ran the automation 100 days ago: inside `ran` (no lookback), outside `started` (90 days).
    averyRun = await insertAutomationRun({
      organizationId,
      automationId: automation.id,
      contactId: ids.avery ?? 0,
      status: 'completed',
      current_step: 'messages',
      waiting_for: null,
      waiting_since_at: null,
      started_at: ago(100 * MILLISECONDS_PER_DAY),
      trigger_occurred_at: ago(100 * MILLISECONDS_PER_DAY),
      completed_at: ago(100 * MILLISECONDS_PER_DAY),
    });
    // Ran it this week: inside both.
    blakeRun = await insertAutomationRun({
      organizationId,
      automationId: automation.id,
      contactId: ids.blake ?? 0,
      status: 'completed',
      current_step: 'messages',
      waiting_for: null,
      waiting_since_at: null,
      completed_at: new Date(),
    });
  });

  /** The live contacts of the account a `WHERE` part selects, by username. */
  async function select(where: SQL | undefined): Promise<string[]> {
    const rows = await getOperatorDatabase()
      .select({ username: contacts.username })
      .from(contacts)
      .innerJoin(
        contact_activities,
        and(
          eq(contact_activities.organization_id, contacts.organization_id),
          eq(contact_activities.contact_id, contacts.id),
        ),
      )
      .where(
        and(
          eq(contacts.organization_id, organizationId),
          eq(contacts.channel_account_id, channelAccountId),
          isNull(contacts.deleted_at),
          where,
        ),
      );
    return rows.map((row) => row.username ?? '').sort();
  }

  /** The twin's set and the old flat filter's set — equal, and neither empty nor everyone. */
  async function expectSameSet(filter: Partial<ContactFilter>, oldFlatFilter: SQL | undefined) {
    const twinSet = await select(
      contactFilterConditionsSql({ filter: contactFilter(filter), references }),
    );
    expect(twinSet).toEqual(await select(oldFlatFilter));
    expect(twinSet.length).toBeGreaterThan(0);
    expect(twinSet.length).toBeLessThan(4);
  }

  it('tags: every one held (tags @> …) — without a mode and with tags_match all (R5)', async () => {
    await expectSameSet({ tags: ['vip'] }, arrayContains(contacts.tags, ['vip']));
    await expectSameSet({ tags: ['vip', 'buyer'] }, arrayContains(contacts.tags, ['vip', 'buyer']));
    await expectSameSet(
      { tags: ['vip', 'buyer'], tagsMatch: 'all' },
      arrayContains(contacts.tags, ['vip', 'buyer']),
    );
  });

  it.each([
    ['all', ['vip', 'buyer'], ['avery']],
    ['any', ['vip', 'buyer'], ['avery', 'blake', 'river']],
    ['none', ['vip'], ['gray', 'river']],
  ] as const)(
    'tags_match %s of %j: the flat twin selects what the tags condition selects; none includes the untagged (R5, CT5)',
    async (match, tags, expected) => {
      const conditionSet = await select(
        buildConditionTreeSql({
          conditions: only({ field: 'tags', match, values: [...tags] }),
          references,
        }),
      );
      expect(conditionSet).toEqual(expected);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ tags: [...tags], tagsMatch: match }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it.each<[{ min?: number; max?: number }, string[]]>([
    [{ min: 100 }, ['avery', 'blake']],
    [{ max: 100 }, ['blake', 'river']],
    [{ min: 100, max: 100 }, ['blake']],
    [{ min: 0 }, ['avery', 'blake', 'river']],
    [{ min: 101, max: 1499 }, []],
  ])(
    'followers %j: both ends inclusive, an unknown count never matches; the flat twin selects the same set (R5, CT6)',
    async (range, expected) => {
      const conditionSet = await select(
        buildConditionTreeSql({ conditions: only({ field: 'followers', ...range }), references }),
      );
      expect(conditionSet).toEqual(expected);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ followersMin: range.min, followersMax: range.max }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it('followers: an unknown count matches no range, inside an or group too (R5, CT6)', async () => {
    const eitherEnd = {
      op: 'or' as const,
      items: [
        { field: 'followers' as const, min: 1 },
        { field: 'followers' as const, max: 0 },
      ],
    };
    expect(await select(buildConditionTreeSql({ conditions: eitherEnd, references }))).toEqual([
      'avery',
      'blake',
      'river',
    ]);
  });

  it.each([
    [true, ['river']],
    [false, ['avery']],
  ] as const)(
    'followed_by_account %s: a never-read contact matches neither value; the flat twin is_followed_by_account selects the same set (R8, CT11)',
    async (value, expected) => {
      const conditionSet = await select(
        buildConditionTreeSql({
          conditions: only({ field: 'followed_by_account', value }),
          references,
        }),
      );
      expect(conditionSet).toEqual(expected);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ isFollowedByAccount: value }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
      await expectSameSet(
        { isFollowedByAccount: value },
        eq(contacts.is_followed_by_account, value),
      );
    },
  );

  it.each([true, false])('has_email %s', async (value) => {
    await expectSameSet(
      { hasEmail: value },
      value ? isNotNull(contacts.email) : isNull(contacts.email),
    );
  });

  it.each([true, false])('has_phone %s', async (value) => {
    await expectSameSet(
      { hasPhone: value },
      value ? isNotNull(contacts.phone) : isNull(contacts.phone),
    );
  });

  it.each([true, false])(
    'is_following_account %s (never checked matches neither)',
    async (value) => {
      await expectSameSet({ isFollowingAccount: value }, eq(contacts.is_following_account, value));
    },
  );

  it.each([true, false])('is_opted_out %s', async (value) => {
    await expectSameSet(
      { isOptedOut: value },
      value ? isNotNull(contacts.opted_out_at) : isNull(contacts.opted_out_at),
    );
  });

  it.each([true, false])('is_automations_paused %s', async (value) => {
    await expectSameSet(
      { isAutomationsPaused: value },
      value ? isNotNull(contacts.automations_off_at) : isNull(contacts.automations_off_at),
    );
  });

  it('came_in_via: one or more ways in', async () => {
    await expectSameSet({ cameInVia: ['comment'] }, inArray(contacts.came_in_via, ['comment']));
    await expectSameSet(
      { cameInVia: ['comment', 'story_reply'] },
      inArray(contacts.came_in_via, ['comment', 'story_reply']),
    );
  });

  it("first_automation_id: her first run's automation", async () => {
    await expectSameSet(
      { firstAutomationPublicId: automationPublicId },
      eq(contacts.first_automation_id, automationId),
    );
  });

  it('came_in first_automation without a value: every known first automation, nothing to resolve (bug 12)', async () => {
    const anyAutomation = only({ field: 'came_in', via: 'first_automation' });
    expect(segmentAutomationPublicIds(anyAutomation)).toEqual([]);
    expect(
      await select(
        buildConditionTreeSql({
          conditions: anyAutomation,
          references: { automationIds: new Map() },
        }),
      ),
    ).toEqual(['avery']);
  });

  it('first_seen_from inclusive, first_seen_to exclusive, and both', async () => {
    await expectSameSet(
      { firstSeenFrom: firstSeenEdge },
      gte(contacts.first_seen_at, firstSeenEdge),
    );
    await expectSameSet({ firstSeenTo: firstSeenEdge }, lt(contacts.first_seen_at, firstSeenEdge));
    const from = new Date('2026-10-01T00:00:00.000Z');
    await expectSameSet(
      { firstSeenFrom: from, firstSeenTo: firstSeenEdge },
      and(gte(contacts.first_seen_at, from), lt(contacts.first_seen_at, firstSeenEdge)),
    );
  });

  it('automation_id: any stored run of the automation (ran, no lookback)', async () => {
    await expectSameSet({ automationPublicId }, contactHadRunOfAutomation(automationId));
  });

  it.each([true, false])(
    'in_automation %s: an open run of any automation, never an ended one; the flat twin selects the same set (R2)',
    async (value) => {
      // Gray is waiting in a run (an open key); avery's and blake's runs have ended.
      await insertAutomationRun({ organizationId, automationId, contactId: ids.gray ?? 0 });

      const conditionSet = await select(
        buildConditionTreeSql({ conditions: only({ field: 'in_automation', value }), references }),
      );
      expect(conditionSet).toEqual(value ? ['gray'] : ['avery', 'blake', 'river']);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ isInAutomation: value }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it.each([true, false])(
    'has_unread %s: unread messages in her conversation; false includes no conversation; the flat twin selects the same set (R3)',
    async (value) => {
      // Avery has two unread; blake read everything; gray and river have no conversation.
      await insertInstagramConversation({
        organizationId,
        channelAccountId,
        contactId: ids.avery ?? 0,
        unread_count: 2,
      });
      await insertInstagramConversation({
        organizationId,
        channelAccountId,
        contactId: ids.blake ?? 0,
        unread_count: 0,
      });

      const conditionSet = await select(
        buildConditionTreeSql({
          conditions: only({ field: 'has_unread', value }),
          references,
          inbox: appContactInboxConditions,
        }),
      );
      expect(conditionSet).toEqual(value ? ['avery'] : ['blake', 'gray', 'river']);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ isUnread: value }),
            references,
            inbox: appContactInboxConditions,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it.each([true, false])(
    'window_open %s: the 24-hour and the 7-day ad window; false includes never wrote; the flat twin selects the same set (R3, CT9)',
    async (value) => {
      // Avery wrote an hour ago (24-hour window); blake wrote two days ago but started from an ad
      // three days ago (7-day window); gray wrote two days ago (closed); river never wrote.
      await operatorQuery`UPDATE app.contact_activities SET last_direct_message_received_at = ${ago(MILLISECONDS_PER_HOUR)}
        WHERE contact_id = ${ids.avery ?? 0}`;
      await operatorQuery`UPDATE app.contact_activities SET last_direct_message_received_at = ${ago(2 * MILLISECONDS_PER_DAY)},
        ad_conversation_started_at = ${ago(3 * MILLISECONDS_PER_DAY)}
        WHERE contact_id = ${ids.blake ?? 0}`;
      await operatorQuery`UPDATE app.contact_activities SET last_direct_message_received_at = ${ago(2 * MILLISECONDS_PER_DAY)}
        WHERE contact_id = ${ids.gray ?? 0}`;

      const conditionSet = await select(
        buildConditionTreeSql({ conditions: only({ field: 'window_open', value }), references }),
      );
      expect(conditionSet).toEqual(value ? ['avery', 'blake'] : ['gray', 'river']);
      expect(
        await select(
          contactFilterConditionsSql({
            filter: contactFilter({ isWindowOpen: value }),
            references,
          }),
        ),
      ).toEqual(conditionSet);
    },
  );

  it('throws on has_unread without the inbox port instead of reading it as no condition (AU-A9)', () => {
    expect(() =>
      buildConditionTreeSql({
        conditions: only({ field: 'has_unread', value: true }),
        references,
      }),
    ).toThrow('inbox port');
  });

  it('ran reads every stored run; started reads the last 90 days', async () => {
    const ran = only({ field: 'automation', automation_id: automationPublicId, state: 'ran' });
    const started = only({
      field: 'automation',
      automation_id: automationPublicId,
      state: 'started',
    });

    expect(await select(buildConditionTreeSql({ conditions: ran, references }))).toEqual([
      'avery',
      'blake',
    ]);
    expect(await select(buildConditionTreeSql({ conditions: started, references }))).toEqual([
      'blake',
    ]);
  });

  describe('ran within days and gave_details (fix-lane-nine-edge-cases C1, D9–D11, #52)', () => {
    beforeEach(async () => {
      // Gray ran the automation 3 days ago and gave an email 2 days ago; river ran a second
      // automation 10 days ago and gave a phone then. Avery's only run (100 days ago) recorded an
      // email at its start; blake's run this week recorded only a status change.
      const runOf = ({
        contactId,
        runAutomationId,
        daysAgo,
      }: {
        contactId: number;
        runAutomationId: number;
        daysAgo: number;
      }) =>
        insertAutomationRun({
          organizationId,
          automationId: runAutomationId,
          contactId,
          started_at: ago(daysAgo * MILLISECONDS_PER_DAY),
          trigger_occurred_at: ago(daysAgo * MILLISECONDS_PER_DAY),
        });
      const second = await insertAutomation({ organizationId, instagramAccountId });
      const grayRun = await runOf({
        contactId: ids.gray ?? 0,
        runAutomationId: automationId,
        daysAgo: 3,
      });
      await insertAutomationRunEvent({
        organizationId,
        run: grayRun,
        eventType: 'email_received',
        createdAt: ago(2 * MILLISECONDS_PER_DAY),
      });
      const riverRun = await runOf({
        contactId: ids.river ?? 0,
        runAutomationId: second.id,
        daysAgo: 10,
      });
      await insertAutomationRunEvent({
        organizationId,
        run: riverRun,
        eventType: 'phone_received',
        createdAt: ago(10 * MILLISECONDS_PER_DAY),
      });
      await insertAutomationRunEvent({
        organizationId,
        run: averyRun,
        eventType: 'email_received',
        createdAt: averyRun.started_at,
      });
      await insertAutomationRunEvent({ organizationId, run: blakeRun, status: 'completed' });
    });

    const condition = (fields: Record<string, unknown>): SegmentConditions =>
      only({ field: 'automation', ...fields } as SegmentCondition);

    it.each([
      [{ automation: true }, ['avery', 'blake', 'gray']],
      [{ automation: true, days: 7 }, ['blake', 'gray']],
      [{ automation: true, days: 120 }, ['avery', 'blake', 'gray']],
      [{ automation: false }, ['avery', 'blake', 'gray', 'river']],
      [{ automation: false, days: 7 }, ['blake', 'gray']],
      [{ automation: false, days: 30 }, ['blake', 'gray', 'river']],
    ])('ran %j: a run started within days, else any stored run', async (shape, expected) => {
      const conditions = condition({
        state: 'ran',
        ...(shape.automation ? { automation_id: automationPublicId } : {}),
        ...('days' in shape ? { days: shape.days } : {}),
      });
      expect(await select(buildConditionTreeSql({ conditions, references }))).toEqual(expected);
    });

    it.each([
      [{ automation: true }, ['avery', 'gray']],
      [{ automation: true, days: 7 }, ['gray']],
      [{ automation: false }, ['avery', 'gray', 'river']],
      [{ automation: false, days: 7 }, ['gray']],
      [{ automation: false, days: 30 }, ['gray', 'river']],
    ])(
      'gave_details %j: an email or phone given through a run, its event within days — never a run that gave nothing',
      async (shape, expected) => {
        const conditions = condition({
          state: 'gave_details',
          ...(shape.automation ? { automation_id: automationPublicId } : {}),
          ...('days' in shape ? { days: shape.days } : {}),
        });
        expect(await select(buildConditionTreeSql({ conditions, references }))).toEqual(expected);
      },
    );

    it('bounds gave_details by when she gave them, not when the run started (D11)', async () => {
      // A run started 20 days ago whose phone came yesterday.
      const longRun = await insertAutomationRun({
        organizationId,
        automationId,
        contactId: ids.blake ?? 0,
        started_at: ago(20 * MILLISECONDS_PER_DAY),
        trigger_occurred_at: ago(20 * MILLISECONDS_PER_DAY),
        status: 'completed',
        current_step: 'messages',
        waiting_for: null,
        waiting_since_at: null,
        completed_at: ago(MILLISECONDS_PER_DAY),
      });
      await insertAutomationRunEvent({
        organizationId,
        run: longRun,
        eventType: 'phone_received',
        createdAt: ago(MILLISECONDS_PER_DAY),
      });
      const conditions = condition({
        state: 'gave_details',
        automation_id: automationPublicId,
        days: 7,
      });
      expect(await select(buildConditionTreeSql({ conditions, references }))).toEqual([
        'blake',
        'gray',
      ]);
    });

    it('bounds gave_details days by the detail event, not the run start: a run of 10 days ago with an email of 2 days ago counts (D11)', async () => {
      // Jordan's only run started 10 days ago and recorded an email 2 days ago.
      const jordan = await insertContact({
        organizationId,
        instagramAccountId,
        username: 'jordan',
        first_seen_at: new Date('2026-12-01T00:00:00.000Z'),
      });
      const jordanRun = await insertAutomationRun({
        organizationId,
        automationId,
        contactId: jordan.id,
        started_at: ago(10 * MILLISECONDS_PER_DAY),
        trigger_occurred_at: ago(10 * MILLISECONDS_PER_DAY),
      });
      await insertAutomationRunEvent({
        organizationId,
        run: jordanRun,
        eventType: 'email_received',
        createdAt: ago(2 * MILLISECONDS_PER_DAY),
      });
      const within = (fields: Record<string, unknown>) =>
        select(
          buildConditionTreeSql({ conditions: condition({ days: 7, ...fields }), references }),
        );

      // In gave_details within 7 days — of this automation and of any — though her run started
      // 10 days ago, so `ran` within the same 7 days leaves her out.
      expect(await within({ state: 'gave_details', automation_id: automationPublicId })).toEqual([
        'gray',
        'jordan',
      ]);
      expect(await within({ state: 'gave_details' })).toEqual(['gray', 'jordan']);
      expect(await within({ state: 'ran', automation_id: automationPublicId })).toEqual([
        'blake',
        'gray',
      ]);
      // The mirror: blake's run started this week but recorded no detail, so a run start inside
      // the 7 days alone never counts.
      expect(await within({ state: 'gave_details' })).not.toContain('blake');
    });
  });

  describe('any automation and username (feat-launch-ui-api-remainder 3-D1, 3-D2)', () => {
    beforeEach(async () => {
      // River is waiting in a run of a second automation of the account, started 10 days ago; gray
      // never ran one. Avery's only run is 100 days old, blake's is this week (completed).
      const second = await insertAutomation({ organizationId, instagramAccountId });
      await insertAutomationRun({
        organizationId,
        automationId: second.id,
        contactId: ids.river ?? 0,
        started_at: ago(10 * MILLISECONDS_PER_DAY),
        trigger_occurred_at: ago(10 * MILLISECONDS_PER_DAY),
      });
    });

    it.each([
      ['ran', ['avery', 'blake', 'river']],
      ['started', ['blake', 'river']],
      ['finished', ['blake']],
      ['in_progress', ['river']],
      ['never', ['avery', 'gray']],
    ] as const)(
      'automation %s without an automation_id reads the runs of any automation (D13)',
      async (state, expected) => {
        const conditions = only({ field: 'automation', state });
        expect(await select(buildConditionTreeSql({ conditions, references }))).toEqual(expected);
      },
    );

    it('got_message without an automation_id: any run of the last 90 days that got that far', async () => {
      await operatorQuery`UPDATE app.automation_runs SET last_message_number = 2
        WHERE contact_id = ${ids.river ?? 0}`;
      const conditions = only({ field: 'automation', state: 'got_message', message_number: 2 });
      expect(await select(buildConditionTreeSql({ conditions, references }))).toEqual(['river']);
    });

    it('resolves nothing for an automation condition without an id', () => {
      expect(segmentAutomationPublicIds(only({ field: 'automation', state: 'ran' }))).toEqual([]);
    });

    it.each([true, false])(
      'in_any_automation %s: any stored run of any automation, or none — no lookback (4-D2, D12)',
      async (value) => {
        expect(
          await select(
            contactFilterConditionsSql({
              filter: contactFilter({ inAnyAutomation: value }),
              references,
            }),
          ),
        ).toEqual(value ? ['avery', 'blake', 'river'] : ['gray']);
      },
    );

    it('the flat username selects what its twin condition contains selects (4-D1)', async () => {
      await expectSameSet(
        { username: 'ra' },
        buildConditionTreeSql({
          conditions: only({ field: 'username', match: 'contains', value: 'ra' }),
          references,
        }),
      );
    });

    it.each([
      ['contains', 'a', ['avery', 'blake', 'gray']],
      ['contains', 'AV', ['avery']],
      ['contains', '%', []],
      ['contains', '_', []],
      ['is', 'RIVER', ['river']],
      ['is', 'riv', []],
    ] as const)('username %s %s: her handle in any case (D14)', async (match, value, expected) => {
      const conditions = only({ field: 'username', match, value });
      expect(await select(buildConditionTreeSql({ conditions, references }))).toEqual(expected);
    });

    it('username never matches a contact without one, in a negated group too', async () => {
      await operatorQuery`UPDATE app.contacts SET username = NULL WHERE id = ${ids.gray ?? 0}`;
      const conditions = only({ field: 'username', match: 'contains', value: 'a' });
      expect(await select(buildConditionTreeSql({ conditions, references }))).toEqual([
        'avery',
        'blake',
      ]);
    });
  });

  // fix-lane-fourteen #8: "today" is the organization's calendar day, never the last 24 hours.
  describe.each(['Asia/Tokyo', 'America/Los_Angeles'])('day windows in %s', (timeZone) => {
    /** Midnight of the organization's day, `daysBack` days before its today, less `milliseconds`. */
    async function midnight(daysBack: number, milliseconds = 0): Promise<Date> {
      const [row] = await operatorQuery<{ at: string }[]>`
        SELECT (((now() AT TIME ZONE ${timeZone})::date - ${daysBack}::int)::timestamp
          AT TIME ZONE ${timeZone})::text AS at`;
      return new Date(new Date(row?.at ?? '').getTime() - milliseconds);
    }

    async function runAt(name: string, startedAt: Date): Promise<void> {
      const contactId = (
        await insertContact({ organizationId, instagramAccountId, username: name })
      ).id;
      await insertAutomationRun({
        organizationId,
        automationId,
        contactId,
        started_at: startedAt,
        trigger_occurred_at: startedAt,
      });
    }

    beforeEach(async () => {
      await operatorQuery`
        UPDATE tenancy.organizations SET timezone = ${timeZone} WHERE id = ${organizationId}`;
      // Blake's run of the shared set-up started just now.
      await runAt('after-midnight', await midnight(0));
      await runAt('before-midnight', await midnight(0, 1));
      await runAt('six-days-back', await midnight(6));
      await runAt('seven-days-back', await midnight(6, 1));
    });

    const ran = (days: number) => only({ field: 'automation', state: 'ran', days });

    it('starts at midnight in the organization’s time zone, today included', async () => {
      const inZone = { ...references, timeZone };
      expect(
        await select(buildConditionTreeSql({ conditions: ran(1), references: inZone })),
      ).toEqual(['after-midnight', 'blake']);
      expect(
        await select(buildConditionTreeSql({ conditions: ran(7), references: inZone })),
      ).toEqual(['after-midnight', 'before-midnight', 'blake', 'six-days-back']);
    });

    it('counts from the day the work started on when one is given', async () => {
      const started = { ...references, timeZone, dayWindowAt: await midnight(6) };
      const sinceThatDay = ['after-midnight', 'before-midnight', 'blake', 'six-days-back'];
      expect(
        await select(buildConditionTreeSql({ conditions: ran(1), references: started })),
      ).toEqual(sinceThatDay);
      expect(
        await select(buildConditionTreeSql({ conditions: ran(2), references: started })),
      ).toEqual([...sinceThatDay, 'seven-days-back'].sort());
    });

    it('reads her last direct message from midnight; a comment or no message at all never matches (bug 10)', async () => {
      const wrote = async (name: string, at: Date) => {
        await insertContact({
          organizationId,
          instagramAccountId,
          username: name,
          last_message_received_at: at,
          last_direct_message_received_at: at,
        });
      };
      await wrote('wrote-today', await midnight(0));
      await wrote('wrote-yesterday', await midnight(0, 1));
      // Only commented: her last event is now, her last direct message is empty.
      await insertContact({
        organizationId,
        instagramAccountId,
        username: 'commented-now',
        last_message_received_at: new Date(),
        last_comment_at: new Date(),
        comment_count: 1,
        last_direct_message_received_at: null,
      });
      const within = (days: number) =>
        buildConditionTreeSql({
          conditions: only({ field: 'active', last_direct_message_within_days: days }),
          references: { ...references, timeZone },
        });
      expect(await select(within(1))).toEqual(['wrote-today']);
      expect(await select(within(2))).toEqual(['wrote-today', 'wrote-yesterday']);
    });

    it('the contact list and the segment audience read the same day through the service', async () => {
      const service = new BroadcastSegmentConditionService();
      const selected = await withAppDatabaseContext({
        scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
        callback: async () => {
          const account = { organizationId, channelAccountId };
          const list = await service.buildContactFilterSql({
            ...account,
            filter: contactFilter({ conditionsText: JSON.stringify(ran(1)) }),
            field: 'querystring',
          });
          const { references: resolved } = await service.resolveConditionReferences({
            ...account,
            conditions: ran(1),
            field: null,
          });
          return {
            list: list.isReadable ? list.where : sql`false`,
            audience: service.buildAudienceSql({
              ...account,
              conditions: ran(1),
              references: resolved,
            }),
          };
        },
      });
      expect(await select(selected.list)).toEqual(['after-midnight', 'blake']);
      // Blake opted out, so the audience leaves him out as always.
      expect(await select(selected.audience)).toEqual(['after-midnight']);
    });
  });

  describe('commented on a post, with a keyword or more than once (fix-audience-tags-notes-and-filters bug 11)', () => {
    const postId = '18030000000000777';

    /** One stored comment of a contact on the post, a new Meta comment id each. */
    async function storeComment(
      name: string,
      overrides: Partial<typeof instagram_comments.$inferInsert> = {},
    ): Promise<string> {
      const [row] = await getOperatorDatabase()
        .insert(instagram_comments)
        .values({
          public_id: generatePublicId('instagramComment'),
          organization_id: organizationId,
          channel_account_id: channelAccountId,
          instagram_media_id: postId,
          instagram_comment_id: nextInstagramObjectId(),
          contact_id: ids[name] ?? 0,
          text: 'nice photo',
          commented_at: new Date(),
          ...overrides,
        })
        .returning({ commentId: instagram_comments.instagram_comment_id });
      return row?.commentId ?? '';
    }

    const commented = (more: Partial<Extract<SegmentCondition, { field: 'commented' }>> = {}) =>
      select(
        buildConditionTreeSql({
          conditions: only({ field: 'commented', post: postId, ...more }),
          references,
          inbox: appContactInboxConditions,
        }),
      );

    it('counts a stored comment no automation logged, a hidden and a deleted one too', async () => {
      await storeComment('avery');
      await storeComment('blake', { is_hidden: true, hidden_at: new Date() });
      await storeComment('gray', { deleted_at: new Date() });
      await storeComment('river', { instagram_media_id: '18030000000000778' });
      expect(await commented()).toEqual(['avery', 'blake', 'gray']);
    });

    it('keeps a comment only the log holds, and counts one held in both once', async () => {
      // Logged before comments were stored (or whose stored part is dropped): the log alone.
      await insertAutomationCommentLog({
        organizationId,
        automationId,
        contactId: ids.avery ?? 0,
        instagram_media_id: postId,
        comment_text: 'price please',
      });
      const both = await storeComment('blake', { text: 'price please' });
      await insertAutomationCommentLog({
        organizationId,
        automationId,
        contactId: ids.blake ?? 0,
        instagram_media_id: postId,
        instagram_comment_id: both,
        comment_text: 'price please',
      });
      expect(await commented()).toEqual(['avery', 'blake']);
      expect(await commented({ keyword: 'PRICE' })).toEqual(['avery', 'blake']);
      expect(await commented({ at_least: 2 })).toEqual([]);
      await storeComment('blake');
      expect(await commented({ at_least: 2 })).toEqual(['blake']);
      expect(await commented({ keyword: 'nice' })).toEqual(['blake']);
    });

    it("bounds days by the comment's own time, not by when it was stored or logged", async () => {
      const commentedAt = ago(3 * MILLISECONDS_PER_DAY);
      const old = await storeComment('avery', { commented_at: commentedAt });
      await insertAutomationCommentLog({
        organizationId,
        automationId,
        contactId: ids.avery ?? 0,
        instagram_media_id: postId,
        instagram_comment_id: old,
        comment_occurred_at: commentedAt,
      });
      expect(await commented({ days: 1 })).toEqual([]);
      expect(await commented({ days: 7 })).toEqual(['avery']);
    });

    it('throws without the inbox port instead of counting the logs alone; any post reads her activity', () => {
      const build = (condition: SegmentCondition) => () =>
        buildConditionTreeSql({ conditions: only(condition), references });
      expect(build({ field: 'commented', post: postId })).toThrow(/inbox port/);
      expect(build({ field: 'commented', post: 'any', days: 7 })).not.toThrow();
    });

    it('probes both tables by contact through their contact indexes, never a whole month part', async () => {
      await operatorQuery`
        INSERT INTO app.contacts
          (public_id, organization_id, channel_account_id, instagram_user_id, username, first_seen_at)
        SELECT 'con_' || lpad(series::text, 21, '0'), ${organizationId}, ${channelAccountId},
               (17900000000000000 + series)::text, 'crowd' || series, now()
          FROM generate_series(1, 2000) AS series`;
      await operatorQuery`
        INSERT INTO app.instagram_comments
          (public_id, organization_id, channel_account_id, instagram_media_id, instagram_comment_id,
           contact_id, text, commented_at)
        SELECT 'igco_' || lpad((contacts.id * 10 + series)::text, 21, '0'), organization_id,
               channel_account_id, ${postId}, (18000000000000000 + contacts.id * 10 + series)::text,
               contacts.id, 'nice photo', now()
          FROM app.contacts, generate_series(1, 5) AS series
         WHERE organization_id = ${organizationId} AND username LIKE 'crowd%'`;
      await operatorQuery`
        INSERT INTO app.automation_comment_logs
          (public_id, organization_id, contact_id, instagram_media_id, instagram_comment_id,
           overall_status)
        SELECT 'acl_' || lpad(id::text, 21, '0'), organization_id, contact_id, instagram_media_id,
               instagram_comment_id, 'nothing_matched'
          FROM app.instagram_comments WHERE organization_id = ${organizationId}`;
      for (const table of ['contacts', 'instagram_comments', 'automation_comment_logs']) {
        await operatorQuery.unsafe(`ANALYZE app.${table}`);
      }
      const where = buildConditionTreeSql({
        conditions: only({ field: 'commented', post: postId, keyword: 'nice' }),
        references,
        inbox: appContactInboxConditions,
      });
      const plan = await getOperatorDatabase().execute<{ 'QUERY PLAN': string }>(sql`
        EXPLAIN SELECT ${contacts.id} FROM ${contacts}
         WHERE ${contacts.organization_id} = ${organizationId} AND ${where}`);
      const lines = plan.rows.map((row) => row['QUERY PLAN']);
      const parts = await operatorQuery<Array<{ part: string; name: string }>>`
        SELECT parent.relname AS name, child.relname AS part
          FROM pg_inherits
          JOIN pg_class AS child ON child.oid = pg_inherits.inhrelid
          JOIN pg_class AS parent ON parent.oid = pg_inherits.inhparent
         WHERE pg_inherits.inhparent IN ('app.idx_instagram_comments_contact'::regclass,
                                         'app.idx_automation_comment_logs_contact'::regclass)`;
      for (const parent of [
        'idx_instagram_comments_contact',
        'idx_automation_comment_logs_contact',
      ]) {
        const partIndexes = parts.filter((row) => row.name === parent).map((row) => row.part);
        expect(
          lines.some((line) => partIndexes.some((name) => line.includes(name))),
          lines.join('\n'),
        ).toBe(true);
      }
      // The month part that holds the rows is never read whole.
      const [stored] = await operatorQuery<Array<{ comments: string; logs: string }>>`
        SELECT (SELECT split_part(tableoid::regclass::text, '.', 2)
                  FROM app.instagram_comments LIMIT 1) AS comments,
               (SELECT split_part(tableoid::regclass::text, '.', 2)
                  FROM app.automation_comment_logs LIMIT 1) AS logs`;
      for (const part of [stored?.comments, stored?.logs]) {
        expect(
          lines.filter((line) => line.includes(`Seq Scan on ${part}`)),
          lines.join('\n'),
        ).toEqual([]);
      }
    });
  });

  it('throws on a day window without the time zone instead of guessing one (#8)', () => {
    expect(() =>
      buildConditionTreeSql({
        conditions: only({ field: 'story_activity', days: 7 }),
        references: { automationIds: new Map() },
      }),
    ).toThrow(/time zone/);
  });

  it.each<[SegmentCondition, boolean]>([
    [{ field: 'automation', state: 'ran', days: 1 }, true],
    [{ field: 'automation', state: 'gave_details', days: 1 }, true],
    [{ field: 'clicked_link', state: 'clicked', within_days: 1 }, true],
    [{ field: 'commented', post: 'any', days: 1 }, true],
    [{ field: 'active', last_message_within_days: 1 }, true],
    [{ field: 'active', last_direct_message_within_days: 1 }, true],
    [{ field: 'active', first_seen_within_days: 1 }, true],
    [{ field: 'story_activity', days: 1 }, true],
    [{ field: 'no_broadcast', days: 1 }, true],
    // No day window: a lookback of its own, hours, or a date compared with dates.
    [{ field: 'automation', state: 'started' }, false],
    [{ field: 'clicked_link', state: 'clicked' }, false],
    [{ field: 'active', last_message_within_hours: 24 }, false],
    [{ field: 'property', property_id: 'cprop_x', operator: 'within_last_days', days: 7 }, false],
  ])('hasSegmentDayWindow %j → %s, nested groups included (#8)', (condition, expected) => {
    expect(hasSegmentDayWindow(only(condition))).toBe(expected);
    expect(hasSegmentDayWindow({ op: 'and', items: [{ op: 'or', items: [condition] }] })).toBe(
      expected,
    );
  });

  it('the tree builder leaves nobody out; the segment audience keeps its exclusions (AU-D7)', async () => {
    const everyone = {
      op: 'or' as const,
      items: [
        { field: 'opted_out' as const, value: true },
        { field: 'opted_out' as const, value: false },
      ],
    };

    expect(await select(buildConditionTreeSql({ conditions: everyone, references }))).toEqual([
      'avery',
      'blake',
      'gray',
      'river',
    ]);
    // Opted out (blake), paused (gray) and a broadcast in the last 24 hours (river) are left out.
    expect(
      await select(
        buildSegmentAudienceCondition({
          organizationId,
          channelAccountId,
          conditions: everyone,
          references,
        }),
      ),
    ).toEqual(['avery']);
  });

  it('throws on an unknown field instead of reading it as no condition (AU-A2)', () => {
    const unknown = {
      op: 'and',
      items: [{ field: 'zodiac', sign: 'leo' }],
    } as unknown as SegmentConditions;

    expect(() => buildConditionTreeSql({ conditions: unknown, references })).toThrow('zodiac');
  });

  describe('property (feat-audience § 1.B.10, § 2.B.3 row 21, R7)', () => {
    const properties: Record<
      'color' | 'size' | 'vip' | 'birthday' | 'plan',
      ContactPropertyFixtureRow
    > = {} as never;
    /** `YYYY-MM-DD` ten days ago (UTC, as the database's `current_date`). */
    const tenDaysAgo = new Date(Date.now() - 10 * MILLISECONDS_PER_DAY).toISOString().slice(0, 10);

    beforeEach(async () => {
      for (const [key, propertyType] of [
        ['color', 'text'],
        ['size', 'number'],
        ['vip', 'yes_no'],
        ['birthday', 'date'],
        ['plan', 'one_of'],
      ] as const) {
        properties[key] = await insertContactProperty({
          organizationId,
          channelAccountId,
          key,
          label: key,
          propertyType,
        });
      }
      // Avery, blake and river hold values; gray holds none.
      const values: Array<[string, keyof typeof properties, string | number | boolean]> = [
        ['avery', 'color', 'Red Wine'],
        ['avery', 'size', 42],
        ['avery', 'vip', true],
        ['avery', 'birthday', tenDaysAgo],
        ['avery', 'plan', 'gold'],
        ['blake', 'color', 'blue'],
        ['blake', 'size', 38.5],
        ['blake', 'vip', false],
        ['blake', 'birthday', '1994-05-17'],
        ['blake', 'plan', 'silver'],
        ['river', 'color', 'Redwood'],
        ['river', 'size', 0],
        ['river', 'birthday', '2000-01-01'],
        ['river', 'plan', 'bronze'],
      ];
      for (const [name, key, value] of values) {
        await insertContactPropertyValue({
          organizationId,
          contactId: ids[name] ?? 0,
          property: properties[key],
          value,
        });
      }
      references = {
        ...references,
        properties: new Map(
          Object.values(properties).map((property) => [
            property.public_id,
            {
              id: property.id,
              propertyType: property.property_type,
              optionValues: (property.options ?? []).map((option) => option.value),
            },
          ]),
        ),
      };
    });

    /** The contacts one `property` condition on `key` selects. */
    function selectByProperty(
      key: keyof typeof properties,
      condition: Record<string, unknown>,
    ): Promise<string[]> {
      return select(
        buildConditionTreeSql({
          conditions: only({
            field: 'property',
            property_id: properties[key].public_id,
            ...condition,
          } as unknown as SegmentCondition),
          references,
        }),
      );
    }

    it.each<[string, Record<string, unknown>, string[]]>([
      ['is (exact, trimmed)', { operator: 'is', value: '  Red Wine ' }, ['avery']],
      ['is (case counts)', { operator: 'is', value: 'red wine' }, []],
      [
        'is_not (with no value)',
        { operator: 'is_not', value: 'Red Wine' },
        ['blake', 'gray', 'river'],
      ],
      ['contains (any case)', { operator: 'contains', value: 'RED' }, ['avery', 'river']],
      ['contains (a wildcard is a character)', { operator: 'contains', value: '%' }, []],
      ['is_set', { operator: 'is_set' }, ['avery', 'blake', 'river']],
      ['is_not_set', { operator: 'is_not_set' }, ['gray']],
    ])('text %s', async (_label, condition, expected) => {
      expect(await selectByProperty('color', condition)).toEqual(expected);
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      ['equals', { operator: 'equals', value: 42 }, ['avery']],
      [
        'not_equals (with no value)',
        { operator: 'not_equals', value: 42 },
        ['blake', 'gray', 'river'],
      ],
      ['greater_than', { operator: 'greater_than', value: 38.5 }, ['avery']],
      ['at_least', { operator: 'at_least', value: 38.5 }, ['avery', 'blake']],
      ['less_than', { operator: 'less_than', value: 38.5 }, ['river']],
      ['at_most', { operator: 'at_most', value: 38.5 }, ['blake', 'river']],
      ['between (inclusive)', { operator: 'between', min: 0, max: 38.5 }, ['blake', 'river']],
      ['is_set', { operator: 'is_set' }, ['avery', 'blake', 'river']],
      ['is_not_set', { operator: 'is_not_set' }, ['gray']],
    ])('number %s', async (_label, condition, expected) => {
      expect(await selectByProperty('size', condition)).toEqual(expected);
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      ['is true', { operator: 'is', value: true }, ['avery']],
      ['is false', { operator: 'is', value: false }, ['blake']],
      ['is_set', { operator: 'is_set' }, ['avery', 'blake']],
      ['is_not_set', { operator: 'is_not_set' }, ['gray', 'river']],
    ])('yes_no %s', async (_label, condition, expected) => {
      expect(await selectByProperty('vip', condition)).toEqual(expected);
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      ['on', { operator: 'on', value: '1994-05-17' }, ['blake']],
      ['before', { operator: 'before', value: '2000-01-01' }, ['blake']],
      ['after', { operator: 'after', value: '2000-01-01' }, ['avery']],
      [
        'between (inclusive)',
        { operator: 'between', from: '1994-05-17', to: '2000-01-01' },
        ['blake', 'river'],
      ],
      ['within_last_days', { operator: 'within_last_days', days: 30 }, ['avery']],
      ['within_last_days (shorter)', { operator: 'within_last_days', days: 5 }, []],
      ['is_not_set', { operator: 'is_not_set' }, ['gray']],
    ])('date %s', async (_label, condition, expected) => {
      expect(await selectByProperty('birthday', condition)).toEqual(expected);
    });

    it.each<[string, Record<string, unknown>, string[]]>([
      ['is_any_of', { operator: 'is_any_of', values: ['gold', 'silver'] }, ['avery', 'blake']],
      [
        'is_none_of (with no value)',
        { operator: 'is_none_of', values: ['gold'] },
        ['blake', 'gray', 'river'],
      ],
      ['is_set', { operator: 'is_set' }, ['avery', 'blake', 'river']],
    ])('one_of %s', async (_label, condition, expected) => {
      expect(await selectByProperty('plan', condition)).toEqual(expected);
    });

    it('throws on a property that did not resolve instead of reading it as no value', () => {
      expect(() =>
        buildConditionTreeSql({
          conditions: only({
            field: 'property',
            property_id: generatePublicId('contactProperty'),
            operator: 'is_not_set',
          } as SegmentCondition),
          references,
        }),
      ).toThrow('did not resolve');
    });

    describe('the usage read (CP8, CP9, AU-A16, AU-A17)', () => {
      /** A tree naming the plan property with `is_any_of` of `values`. */
      const naming = (values: string[]) =>
        JSON.stringify({
          op: 'and',
          items: [
            {
              field: 'property',
              property_id: properties.plan.public_id,
              operator: 'is_any_of',
              values,
            },
          ],
        });

      function usage() {
        return withAppDatabaseContext({
          scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId }),
          callback: (databaseHandle) =>
            new BroadcastSegmentConditionService().findPropertyUsage({
              databaseHandle,
              organizationId,
              channelAccountId,
              contactPropertyPublicId: properties.plan.public_id,
            }),
        });
      }

      async function insertSegment({
        conditions,
        accountId = channelAccountId,
        deletedAt = null,
      }: {
        conditions: string;
        accountId?: number;
        deletedAt?: Date | null;
      }) {
        await operatorQuery`
          INSERT INTO app.segments (public_id, organization_id, channel_account_id, name, conditions, deleted_at)
          VALUES (${generatePublicId('segment')}, ${organizationId}, ${accountId}, 'Named',
            ${conditions}::jsonb, ${deletedAt})`;
      }

      async function insertBroadcast({
        conditions,
        status,
      }: {
        conditions: string;
        status: 'draft' | 'scheduled' | 'sending' | 'waiting_for_chats' | 'done' | 'cancelled';
      }) {
        const scheduledAt =
          status === 'scheduled' ? new Date(Date.now() + MILLISECONDS_PER_DAY) : null;
        const cancelledAt = status === 'cancelled' ? new Date() : null;
        await operatorQuery`
          INSERT INTO app.broadcasts
            (public_id, organization_id, channel_account_id, name, status, mode, scheduled_at,
             conditions, messages, cancelled_at, cancel_reason)
          VALUES (${generatePublicId('broadcast')}, ${organizationId}, ${channelAccountId}, 'Drop',
            ${status}, ${status === 'scheduled' ? 'scheduled' : 'now'}, ${scheduledAt},
            ${conditions}::jsonb, ${JSON.stringify([{ kind: 'text', wait_minutes: 0, text: 'Hi' }])}::jsonb,
            ${cancelledAt}, ${cancelledAt === null ? null : 'owner'})`;
      }

      it('answers not named when nothing live names it: a deleted segment, a done or cancelled broadcast, another account', async () => {
        const otherAccount = await insertInstagramAccount({ organizationId });
        await insertSegment({ conditions: naming(['gold']), deletedAt: new Date() });
        await insertSegment({
          conditions: naming(['gold']),
          accountId: otherAccount.channel_account_id,
        });
        await insertBroadcast({ conditions: naming(['gold']), status: 'done' });
        await insertBroadcast({ conditions: naming(['gold']), status: 'cancelled' });
        // A live segment naming another property.
        await insertSegment({
          conditions: JSON.stringify({
            op: 'and',
            items: [
              { field: 'property', property_id: properties.size.public_id, operator: 'is_set' },
            ],
          }),
        });
        expect(await usage()).toEqual({ isNamed: false, namedOptionValues: [] });
      });

      it('finds a live segment and every broadcast that is not done or cancelled, with the option values they list', async () => {
        await insertSegment({ conditions: naming(['gold']) });
        expect(await usage()).toEqual({ isNamed: true, namedOptionValues: ['gold'] });
        for (const status of ['draft', 'scheduled', 'sending', 'waiting_for_chats'] as const) {
          await insertBroadcast({
            conditions: naming([status === 'draft' ? 'silver' : 'gold']),
            status,
          });
        }
        const found = await usage();
        expect(found.isNamed).toBe(true);
        expect([...found.namedOptionValues].sort()).toEqual(['gold', 'silver']);
      });
    });
  });
});
