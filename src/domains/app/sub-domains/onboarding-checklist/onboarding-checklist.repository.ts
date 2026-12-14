import { sql } from 'drizzle-orm';
import {
  type RequestScopedPostgresDatabase,
  resolveRepositoryDatabaseHandle,
} from '@/infrastructure/database/contexts/database-context-runtime.js';
import { sqlLiteralList } from '@/infrastructure/database/utils/sql-literal.util.js';
import { channel_accounts } from '@/domains/app/sub-domains/channel-account/channel-account.schema.js';
import { CHANNEL_ACCOUNT_STATUS } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import { automations } from '@/domains/app/sub-domains/automation/automation.schema.js';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { instagram_conversation_messages } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';
import { ONBOARDING_BROADCAST_SENT_STATUSES } from './onboarding-checklist.constants.js';
import type { OnboardingChecklistRow } from './onboarding-checklist.types.js';

/** The one row the checklist statement answers, as the driver returns it. */
interface OnboardingChecklistDatabaseRow {
  account_connected: boolean;
  first_automation_live: boolean;
  first_inbox_reply: boolean;
  first_broadcast_sent: boolean;
}

/** The rows an `execute` answered, whatever the driver's shape. */
function rowsOf<TRow>(result: unknown): TRow[] {
  return (Array.isArray(result) ? result : ((result as { rows?: unknown[] }).rows ?? [])) as TRow[];
}

/**
 * The onboarding checklist's read model (feat-launch-ui-api-remainder § 6, D16): no table of its
 * own — four `EXISTS` over the organization's channel accounts, automations, conversation messages
 * and broadcasts.
 *
 * @remarks
 * Reads the other sub-domains' tables by their schema objects only (same domain, read-only, D46).
 * Every probe leads with `organization_id` and runs under the caller's RLS context, so another
 * organization's rows never count.
 */
export class OnboardingChecklistRepository {
  constructor(private readonly databaseHandle?: RequestScopedPostgresDatabase) {}

  private db(): RequestScopedPostgresDatabase {
    return resolveRepositoryDatabaseHandle(this.databaseHandle);
  }

  /**
   * The four booleans of one organization in one statement.
   *
   * @remarks
   * Algorithm: `account_connected` — an account with `connection_status = connected` now;
   * `first_automation_live` — an automation, deleted or not, with `published_at` set;
   * `first_inbox_reply` — a team reply: a message with its sending member (the partial
   * `idx_instagram_conversation_messages_sent_by_membership` answers it), else any `team_member`
   * message (its member since purged, D45); `first_broadcast_sent` — a broadcast, deleted or not,
   * in `sending`, `waiting_for_chats` or `done`. Each `EXISTS` stops at its first row.
   */
  async readChecklist(organizationId: number): Promise<OnboardingChecklistRow> {
    const result = await this.db().execute(sql`
      SELECT
        EXISTS (
          SELECT 1 FROM ${channel_accounts}
          WHERE ${channel_accounts.organization_id} = ${organizationId}
            AND ${channel_accounts.connection_status} = ${CHANNEL_ACCOUNT_STATUS.CONNECTED}
        ) AS account_connected,
        EXISTS (
          SELECT 1 FROM ${automations}
          WHERE ${automations.organization_id} = ${organizationId}
            AND ${automations.published_at} IS NOT NULL
        ) AS first_automation_live,
        (
          EXISTS (
            SELECT 1 FROM ${instagram_conversation_messages}
            WHERE ${instagram_conversation_messages.organization_id} = ${organizationId}
              AND ${instagram_conversation_messages.sent_by_membership_id} IS NOT NULL
          )
          OR EXISTS (
            SELECT 1 FROM ${instagram_conversation_messages}
            WHERE ${instagram_conversation_messages.organization_id} = ${organizationId}
              AND ${instagram_conversation_messages.sender_type} = 'team_member'
          )
        ) AS first_inbox_reply,
        EXISTS (
          SELECT 1 FROM ${broadcasts}
          WHERE ${broadcasts.organization_id} = ${organizationId}
            AND ${broadcasts.status} IN (${sqlLiteralList(ONBOARDING_BROADCAST_SENT_STATUSES)})
        ) AS first_broadcast_sent
    `);
    const row = rowsOf<OnboardingChecklistDatabaseRow>(result)[0];
    return {
      accountConnected: row?.account_connected === true,
      firstAutomationLive: row?.first_automation_live === true,
      firstInboxReply: row?.first_inbox_reply === true,
      firstBroadcastSent: row?.first_broadcast_sent === true,
    };
  }
}
