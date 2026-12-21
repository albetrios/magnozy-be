import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { env } from '@/shared/config/env.config.js';
import { initializeI18nextForBackgroundWork } from '@/shared/middlewares/core/i18n.middleware.js';
import { createTestOrganization } from '@/tests/factories/organization.factory.js';
import { createTestUser } from '@/tests/factories/user.factory.js';
import { cleanupDatabase } from '@/tests/helpers/test-database.js';
import { operatorQuery } from '@/tests/helpers/operator-database.js';
import { insertChannelAccount } from '@/domains/app/sub-domains/channel-account/__tests__/factories/channel-account.factory.js';
import { SendingStateService } from '@/domains/app/sub-domains/instagram-sending/sending-state.service.js';
import { runInstagramOwnerProblemEmailJob } from '@/domains/app/sub-domains/instagram-sending/workers/instagram-owner-problem-email.processor.js';

vi.setConfig({ testTimeout: 60_000, hookTimeout: 60_000 });

const MINUTE = 60 * 1000;

/**
 * The Meta-limit team alert against Postgres: when Meta's rate limit stops sending, the platform
 * admins (`GLOBAL_ADMIN_EMAILS`) get one email per stop — never per lane — with the limit's kind,
 * the organization, the accounts and lanes held, the Meta calls of the last hour and the usage
 * readings; a second run sends nothing again; no admin address skips without throwing.
 */
describe('Meta-limit team alert (database)', () => {
  let organization: { id: number; public_id: string; name: string };
  const adminEmails = env.GLOBAL_ADMIN_EMAILS;

  beforeAll(async () => {
    await initializeI18nextForBackgroundWork();
  });

  beforeEach(async () => {
    await cleanupDatabase();
    env.GLOBAL_ADMIN_EMAILS = 'ops@example.com';
    organization = await createTestOrganization({
      ownerUserId: (await createTestUser()).id,
      name: 'Acme Meta Limit',
    });
    await new SendingStateService().ensureSendingState({ environmentId: 'test' });
  });

  afterEach(() => {
    env.GLOBAL_ADMIN_EMAILS = adminEmails;
  });

  async function alertEmails() {
    return operatorQuery<{ dedupe_key: string; subject: string; html: string }[]>`
      SELECT dedupe_key, subject, html FROM auth.mail_outbox
      WHERE dedupe_key LIKE 'team-alert:meta-limit:%' ORDER BY dedupe_key`;
  }

  async function addAttempts({
    channelAccountId,
    count,
    minutesAgo,
  }: {
    channelAccountId: number;
    count: number;
    minutesAgo: number;
  }) {
    await operatorQuery`
      INSERT INTO app.instagram_send_attempts
        (organization_id, channel_account_id, instagram_message_id, contact_id, lane, count_group,
         started_at)
      SELECT ${organization.id}, ${channelAccountId}, n, 1, 'slow', 'open',
             now() - make_interval(mins => ${minutesAgo})
      FROM generate_series(1, ${count}) AS n`;
  }

  it('a code-4 organization stop across several lanes sends one alert with its kind and counts; a second run sends none', async () => {
    const shop = await insertChannelAccount({
      organizationId: organization.id,
      providerAccountId: '17841499000000201',
      displayName: '@acme.shop',
    });
    const outlet = await insertChannelAccount({
      organizationId: organization.id,
      providerAccountId: '17841499000000202',
      displayName: '@acme.outlet',
    });
    await addAttempts({ channelAccountId: shop.id, count: 3, minutesAgo: 10 });
    await addAttempts({ channelAccountId: outlet.id, count: 2, minutesAgo: 30 });
    // Outside the last hour: not counted.
    await addAttempts({ channelAccountId: shop.id, count: 4, minutesAgo: 90 });
    await operatorQuery`
      UPDATE app.sending_states SET app_usage_percent = 62, app_usage_read_at = now() WHERE id = 1`;
    await operatorQuery`
      INSERT INTO app.channel_connection_usages
        (organization_id, channel_connection_id, asset_id, usage_type, usage_percent, read_at)
      VALUES (${organization.id}, ${shop.channel_connection_id}, '17841499000000201', 'instagram', 91, now())`;
    const now = new Date();
    const startedAt = new Date(now.getTime() - MINUTE).toISOString();
    const stopUntil = new Date(now.getTime() + 14 * MINUTE).toISOString();
    await operatorQuery`
      INSERT INTO app.instagram_send_stops
        (organization_id, channel_account_id, lane, reason, error_code, started_at, stop_until)
      VALUES (${organization.id}, ${shop.id}, 'all', 'too_fast', 4, ${startedAt}, ${stopUntil}),
             (${organization.id}, ${outlet.id}, 'slow', 'too_fast', 4, ${startedAt}, ${stopUntil}),
             (${organization.id}, ${outlet.id}, 'reply', 'too_fast', 4, ${startedAt}, ${stopUntil})`;

    const result = await runInstagramOwnerProblemEmailJob({ now });
    expect(result.metaLimitAlertedCount).toBe(1);
    const emails = await alertEmails();
    expect(emails).toHaveLength(1);
    expect(emails[0]?.dedupe_key).toBe(
      `team-alert:meta-limit:${organization.public_id}:app_limit:${String(new Date(startedAt).getTime())}:ops@example.com`,
    );
    expect(emails[0]?.subject).toBe("Meta's rate limit stopped sending for Acme Meta Limit");
    const html = emails[0]?.html ?? '';
    expect(html).toContain('app-wide limit (code 4)');
    expect(html).toContain(organization.public_id);
    expect(html).toContain('the whole app: 5.');
    expect(html).toContain(`@acme.shop (${shop.public_id})`);
    expect(html).toContain('lanes held: all; Meta calls in the last hour: 3;');
    expect(html).toContain('lanes held: slow, reply; Meta calls in the last hour: 2;');
    expect(html).toContain('usage: 91 % (read');
    expect(html).toContain('usage: not read');
    expect(html).toContain('app usage: 62 % (read');
    expect(html).toContain(`until ${stopUntil} (15 minutes)`);

    // The next minute: the same stop is handed over again but its key keeps it to one email.
    await runInstagramOwnerProblemEmailJob({ now: new Date(now.getTime() + MINUTE) });
    expect(await alertEmails()).toHaveLength(1);
  });

  it("an account's own too_fast stop sends one alert naming that account; no admin address skips without throwing", async () => {
    const shop = await insertChannelAccount({
      organizationId: organization.id,
      providerAccountId: '17841499000000203',
      displayName: '@acme.solo',
    });
    const now = new Date();
    const startedAt = new Date(now.getTime() - 2 * MINUTE).toISOString();
    await operatorQuery`
      INSERT INTO app.instagram_send_stops
        (organization_id, channel_account_id, lane, reason, error_code, error_subcode, started_at, stop_until)
      VALUES (${organization.id}, ${shop.id}, 'slow', 'too_fast', 613, 1234, ${startedAt},
              ${new Date(now.getTime() + 3 * MINUTE).toISOString()})`;

    env.GLOBAL_ADMIN_EMAILS = '';
    const skipped = await runInstagramOwnerProblemEmailJob({ now });
    expect(skipped.metaLimitAlertedCount).toBe(0);
    expect(await alertEmails()).toHaveLength(0);

    env.GLOBAL_ADMIN_EMAILS = 'ops@example.com';
    const result = await runInstagramOwnerProblemEmailJob({ now });
    expect(result.metaLimitAlertedCount).toBe(1);
    const emails = await alertEmails();
    expect(emails).toHaveLength(1);
    expect(emails[0]?.dedupe_key).toContain(`:account_limit:`);
    expect(emails[0]?.dedupe_key).toContain(shop.public_id);
    const html = emails[0]?.html ?? '';
    expect(html).toContain('One Instagram account&#39;s limit (code 613/subcode 1234)');
    expect(html).toContain(`@acme.solo (${shop.public_id})`);
    expect(html).toContain('the whole app: 0.');
  });
});
