import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import { and, eq, like } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { getOperatorDatabase } from '@/tests/helpers/operator-database.js';
import { createTestApp } from '@/tests/helpers/test-app.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { notifications } from '@/domains/notify/sub-domains/notification/notification.schema.js';
import { mail_outbox } from '@/infrastructure/mail/mail-outbox.schema.js';
import { user_notification_preferences } from '@/domains/user/sub-domains/user-notification-preferences/user-notification-preferences.schema.js';
import { organization_notification_policies } from '@/domains/tenancy/sub-domains/organization/organization-notification-policy/organization-notification-policy.schema.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  PRINCIPAL_SCOPE,
  withAppDatabaseContext,
} from '@/infrastructure/database/contexts/database-context.js';
import {
  createAndDispatchNotification,
  type DispatchNotificationInput,
} from '@/domains/notify/sub-domains/notification/notification-dispatch.service.js';
import { findNotificationKindForType } from '@/shared/constants/notification.constants.js';

/**
 * The check before each send (feat-instagram-dm-sending UN11, AC-14.7) against Postgres: the
 * recipients' choices are read through the SECURITY DEFINER resolver from the organization's own
 * RLS context, an email without an inbox row lands in the mail outbox with the caller's dedupe
 * key, a replay sends nothing twice, and the organization's rules decide each channel in order — a
 * live mute, then `is_mandatory`, then the person's choice, then `default_enabled` (D13). Runs as
 * the RLS-subject role in `pnpm test:rls-role`.
 */
describe('Notification dispatch — the check before send (UN11)', () => {
  let app: FastifyInstance;

  beforeAll(async () => {
    // The app wires the dispatch singleton (notify container), as in the API and the worker.
    ({ app } = await createTestApp());
  });

  afterAll(async () => {
    await app.close();
  });

  beforeEach(async () => {
    await cleanupDatabase();
  });

  async function setup() {
    const owner = await createTestUser();
    const member = await createTestUser();
    const organization = await createTestOrganization({ ownerUserId: owner.id });
    return { owner, member, organization };
  }

  function dispatchIn(
    organizationPublicId: string,
    input: Omit<DispatchNotificationInput, 'title' | 'message' | 'locale' | 'channels'> &
      Partial<DispatchNotificationInput>,
  ) {
    return withAppDatabaseContext({
      scope: PRINCIPAL_SCOPE.VERIFIED({ organizationPublicId }),
      callback: () =>
        createAndDispatchNotification({
          input: {
            title: 'Automation stopped',
            message: 'It stopped after repeated errors.',
            locale: 'en',
            channels: ['in_app', 'email'],
            ...input,
          },
        }),
    });
  }

  async function choose(options: {
    userId: number;
    types: string[];
    channel: string;
    isEnabled: boolean;
  }) {
    await getOperatorDatabase()
      .insert(user_notification_preferences)
      .values(
        options.types.map((notification_type) => ({
          user_id: options.userId,
          notification_type,
          channel: options.channel,
          is_enabled: options.isEnabled,
        })),
      );
  }

  /** One organization rule for a type and channel (`tenancy.organization_notification_policies`). */
  async function addRule(options: {
    organizationId: number;
    type: string;
    channel: string;
    defaultEnabled?: boolean;
    isMandatory?: boolean;
    mutedUntil?: Date;
  }) {
    await getOperatorDatabase()
      .insert(organization_notification_policies)
      .values({
        public_id: generatePublicId('organizationNotificationPolicy'),
        organization_id: options.organizationId,
        notification_type: options.type,
        channel: options.channel,
        default_enabled: options.defaultEnabled ?? true,
        is_mandatory: options.isMandatory ?? false,
        muted_until: options.mutedUntil ?? null,
      });
  }

  async function rowsOf(organizationId: number, userId: number) {
    return getOperatorDatabase()
      .select({ data: notifications.data })
      .from(notifications)
      .where(
        and(eq(notifications.organization_id, organizationId), eq(notifications.user_id, userId)),
      );
  }

  async function outboxRows(dedupeKeyPrefix: string) {
    return getOperatorDatabase()
      .select({ to: mail_outbox.to_addresses, dedupeKey: mail_outbox.dedupe_key })
      .from(mail_outbox)
      .where(like(mail_outbox.dedupe_key, `${dedupeKeyPrefix}%`));
  }

  it('an email-only app kind: no inbox row for anyone, one email each keyed by the caller’s dedupe key; a replay sends nothing twice (NT1)', async () => {
    const { owner, member, organization } = await setup();
    // A stored in-app choice is not honoured for an email-only kind.
    await choose({
      userId: member.id,
      types: ['broadcast.done', 'automation.backfill_done'],
      channel: 'IN_APP',
      isEnabled: true,
    });
    const input = {
      recipientUserIds: [owner.id, member.id],
      organization_id: organization.id,
      type: 'broadcast.done' as const,
      dedupe_key: 'brd_check:done-1',
    };

    const first = await dispatchIn(organization.public_id, input);
    expect(first.inAppUserIds).toEqual([]);
    expect(first.emailOnlyUserIds).toEqual([owner.id, member.id]);
    expect(await rowsOf(organization.id, member.id)).toHaveLength(0);
    expect(await rowsOf(organization.id, owner.id)).toHaveLength(0);

    const memberKey = `notification:broadcast.done:brd_check:done-1:${member.public_id}`;
    expect(await outboxRows(memberKey)).toEqual([{ to: [member.email], dedupeKey: memberKey }]);

    // The emitter's job runs again: the member's email converges on the same outbox row.
    await dispatchIn(organization.public_id, input);
    expect(await outboxRows(memberKey)).toHaveLength(1);
    expect(await rowsOf(organization.id, member.id)).toHaveLength(0);
  });

  it('automation_problem is in-app and email by default: an inbox row for each, carrying the email; in-app off keeps that person email only (S-INTAKE-26)', async () => {
    const { owner, member, organization } = await setup();
    await choose({
      userId: member.id,
      types: [...findNotificationKindForType('automation.stopped')!.types],
      channel: 'IN_APP',
      isEnabled: false,
    });

    const result = await dispatchIn(organization.public_id, {
      recipientUserIds: [owner.id, member.id],
      organization_id: organization.id,
      type: 'automation.stopped',
      dedupe_key: 'owner-problem:cha_check:missed_comments_found:1',
      data: { problem: 'missed_comments_found', count: 2 },
    });

    expect(result.inAppUserIds).toEqual([owner.id]);
    expect(result.emailOnlyUserIds).toEqual([member.id]);
    const ownerRows = await rowsOf(organization.id, owner.id);
    expect(ownerRows).toHaveLength(1);
    expect(ownerRows[0]!.data).toMatchObject({
      problem: 'missed_comments_found',
      count: 2,
      channels: ['in_app', 'email'],
      dedupe_key: 'owner-problem:cha_check:missed_comments_found:1',
    });
    expect(await rowsOf(organization.id, member.id)).toHaveLength(0);
    const memberKey = `notification:automation.stopped:owner-problem:cha_check:missed_comments_found:1:${member.public_id}`;
    expect(await outboxRows(memberKey)).toEqual([{ to: [member.email], dedupeKey: memberKey }]);
  });

  it('a type in no kind (security.alert) still writes the inbox row', async () => {
    const { owner, organization } = await setup();
    const result = await dispatchIn(organization.public_id, {
      recipientUserIds: [owner.id],
      organization_id: organization.id,
      type: 'security.alert',
      dedupe_key: 'security_check',
    });
    expect(result.inAppUserIds).toEqual([owner.id]);
    const ownerRows = await rowsOf(organization.id, owner.id);
    expect(ownerRows).toHaveLength(1);
    expect(ownerRows[0]!.data).toMatchObject({
      channels: ['in_app', 'email'],
      dedupe_key: 'security_check',
    });
  });

  it('email off: nothing is written for that person; the others get the default email (NT4)', async () => {
    const { owner, member, organization } = await setup();
    await choose({
      userId: member.id,
      types: ['broadcast.done', 'automation.backfill_done'],
      channel: 'EMAIL',
      isEnabled: false,
    });
    const result = await dispatchIn(organization.public_id, {
      recipientUserIds: [owner.id, member.id],
      organization_id: organization.id,
      type: 'broadcast.done',
      dedupe_key: 'brd_check',
    });
    expect(result.skippedCount).toBe(1);
    expect(result.emailOnlyUserIds).toEqual([owner.id]);
    expect(await rowsOf(organization.id, member.id)).toHaveLength(0);
    expect(
      await outboxRows(`notification:broadcast.done:brd_check:${member.public_id}`),
    ).toHaveLength(0);
    // The owner keeps the kind's new default: email on, no inbox row.
    expect(await rowsOf(organization.id, owner.id)).toHaveLength(0);
    expect(
      await outboxRows(`notification:broadcast.done:brd_check:${owner.public_id}`),
    ).toHaveLength(1);
  });

  it('the organization’s email mute wins over a person’s choice', async () => {
    const { owner, organization } = await setup();
    await getOperatorDatabase()
      .insert(organization_notification_policies)
      .values({
        public_id: generatePublicId('organizationNotificationPolicy'),
        organization_id: organization.id,
        notification_type: 'broadcast.done',
        channel: 'EMAIL',
        muted_until: new Date(Date.now() + 60 * 60 * 1000),
      });
    const result = await dispatchIn(organization.public_id, {
      recipientUserIds: [owner.id],
      organization_id: organization.id,
      type: 'broadcast.done',
      dedupe_key: 'brd_muted',
    });
    expect(result.inAppUserIds).toEqual([]);
    expect(result.emailOnlyUserIds).toEqual([]);
    expect(result.skippedCount).toBe(1);
    expect(await rowsOf(organization.id, owner.id)).toHaveLength(0);
  });

  it('an organization email mute on automation.stopped leaves the inbox row, without the email (S-INTAKE-26)', async () => {
    const { owner, organization } = await setup();
    await getOperatorDatabase()
      .insert(organization_notification_policies)
      .values({
        public_id: generatePublicId('organizationNotificationPolicy'),
        organization_id: organization.id,
        notification_type: 'automation.stopped',
        channel: 'EMAIL',
        muted_until: new Date(Date.now() + 60 * 60 * 1000),
      });
    const result = await dispatchIn(organization.public_id, {
      recipientUserIds: [owner.id],
      organization_id: organization.id,
      type: 'automation.stopped',
      dedupe_key: 'aut_muted',
    });
    expect(result.inAppUserIds).toEqual([owner.id]);
    expect(result.emailOnlyUserIds).toEqual([]);
    const ownerRows = await rowsOf(organization.id, owner.id);
    expect(ownerRows).toHaveLength(1);
    expect(ownerRows[0]!.data).toMatchObject({ channels: ['in_app'], dedupe_key: 'aut_muted' });
  });

  it('an off-by-default rule stops the email for a person with no stored choice; one who chose it on still gets it (D13, #31)', async () => {
    const { owner, member, organization } = await setup();
    await addRule({
      organizationId: organization.id,
      type: 'broadcast.done',
      channel: 'EMAIL',
      defaultEnabled: false,
    });
    await choose({
      userId: member.id,
      types: ['broadcast.done', 'automation.backfill_done'],
      channel: 'EMAIL',
      isEnabled: true,
    });

    const result = await dispatchIn(organization.public_id, {
      recipientUserIds: [owner.id, member.id],
      organization_id: organization.id,
      type: 'broadcast.done',
      dedupe_key: 'brd_off_by_default',
    });

    expect(result.emailOnlyUserIds).toEqual([member.id]);
    expect(result.skippedCount).toBe(1);
    expect(
      await outboxRows(`notification:broadcast.done:brd_off_by_default:${owner.public_id}`),
    ).toHaveLength(0);
    const memberKey = `notification:broadcast.done:brd_off_by_default:${member.public_id}`;
    expect(await outboxRows(memberKey)).toEqual([{ to: [member.email], dedupeKey: memberKey }]);
  });

  it('a mandatory rule sends the email to a person who turned it off (D13, #31)', async () => {
    const { owner, member, organization } = await setup();
    await addRule({
      organizationId: organization.id,
      type: 'broadcast.done',
      channel: 'EMAIL',
      isMandatory: true,
    });
    await choose({
      userId: member.id,
      types: ['broadcast.done', 'automation.backfill_done'],
      channel: 'EMAIL',
      isEnabled: false,
    });

    const result = await dispatchIn(organization.public_id, {
      recipientUserIds: [owner.id, member.id],
      organization_id: organization.id,
      type: 'broadcast.done',
      dedupe_key: 'brd_mandatory',
    });

    expect(result.emailOnlyUserIds).toEqual([owner.id, member.id]);
    expect(result.skippedCount).toBe(0);
    const memberKey = `notification:broadcast.done:brd_mandatory:${member.public_id}`;
    expect(await outboxRows(memberKey)).toEqual([{ to: [member.email], dedupeKey: memberKey }]);
  });

  it('a live mute wins over a mandatory rule; an expired mute silences nothing (D13)', async () => {
    const { owner, organization } = await setup();
    await addRule({
      organizationId: organization.id,
      type: 'broadcast.done',
      channel: 'EMAIL',
      isMandatory: true,
      mutedUntil: new Date(Date.now() + 60 * 60 * 1000),
    });
    await addRule({
      organizationId: organization.id,
      type: 'contact.details_left',
      channel: 'EMAIL',
      mutedUntil: new Date(Date.now() - 60 * 60 * 1000),
    });

    const muted = await dispatchIn(organization.public_id, {
      recipientUserIds: [owner.id],
      organization_id: organization.id,
      type: 'broadcast.done',
      dedupe_key: 'brd_muted_mandatory',
    });
    expect(muted.skippedCount).toBe(1);
    expect(
      await outboxRows(`notification:broadcast.done:brd_muted_mandatory:${owner.public_id}`),
    ).toHaveLength(0);

    const expired = await dispatchIn(organization.public_id, {
      recipientUserIds: [owner.id],
      organization_id: organization.id,
      type: 'contact.details_left',
      dedupe_key: 'cdl_mute_expired',
    });
    expect(expired.emailOnlyUserIds).toEqual([owner.id]);
    expect(
      await outboxRows(`notification:contact.details_left:cdl_mute_expired:${owner.public_id}`),
    ).toHaveLength(1);
  });
});
