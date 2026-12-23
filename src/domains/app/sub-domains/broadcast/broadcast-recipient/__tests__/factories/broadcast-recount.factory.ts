import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { eq } from 'drizzle-orm';
import { broadcasts } from '@/domains/app/sub-domains/broadcast/broadcast.schema.js';
import { broadcast_recipients } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.schema.js';
import { insertContact } from '@/domains/app/sub-domains/contact/__tests__/factories/contact.factory.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import { getOperatorDatabase, getOperatorPool } from '@/tests/helpers/operator-database.js';

/** The organization and Instagram account the recount rows belong to. */
export interface RecountOwner {
  organizationId: number;
  channelAccountId: number;
  instagramAccountId: number;
}

/** When the recount rows were last saved — a recount must not move it. */
export const RECOUNT_SAVED_AT = new Date('2026-12-20T10:00:00.000Z');

/** One recipient of a recount broadcast. */
export interface RecountRecipient {
  status: 'waiting' | 'sent' | 'skipped' | 'failed' | 'unknown';
  hasTapped?: boolean;
}

/** A `done` broadcast with the numbers the previous release left and the recipients still kept. */
export async function insertRecountBroadcast({
  owner,
  numbers,
  recipients,
}: {
  owner: RecountOwner;
  numbers: Partial<Pick<typeof broadcasts.$inferInsert, 'matched' | 'sent' | 'taps' | 'skipped'>>;
  recipients: readonly RecountRecipient[];
}): Promise<typeof broadcasts.$inferSelect> {
  const [broadcast] = await getOperatorDatabase()
    .insert(broadcasts)
    .values({
      public_id: generatePublicId('broadcast'),
      organization_id: owner.organizationId,
      channel_account_id: owner.channelAccountId,
      name: 'Drop',
      status: 'done',
      mode: 'now',
      conditions: { op: 'and', items: [] },
      messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hello' }],
      started_at: RECOUNT_SAVED_AT,
      finished_at: RECOUNT_SAVED_AT,
      created_at: RECOUNT_SAVED_AT,
      updated_at: RECOUNT_SAVED_AT,
      ...numbers,
    })
    .returning();
  for (const { status, hasTapped = false } of recipients) {
    const contact = await insertContact({
      organizationId: owner.organizationId,
      instagramAccountId: owner.instagramAccountId,
    });
    await getOperatorDatabase()
      .insert(broadcast_recipients)
      .values({
        organization_id: owner.organizationId,
        channel_account_id: owner.channelAccountId,
        broadcast_id: broadcast!.id,
        contact_id: contact.id,
        broadcast_started_at: RECOUNT_SAVED_AT,
        status,
        reason: status === 'skipped' || status === 'failed' ? 'window_closed' : null,
        sent_at: status === 'sent' ? RECOUNT_SAVED_AT : null,
        tapped_at: hasTapped ? RECOUNT_SAVED_AT : null,
      });
  }
  return broadcast!;
}

/** The broadcast row as stored now. */
export async function readRecountBroadcast(
  broadcastId: number,
): Promise<typeof broadcasts.$inferSelect> {
  const [row] = await getOperatorDatabase()
    .select()
    .from(broadcasts)
    .where(eq(broadcasts.id, broadcastId));
  return row!;
}

/**
 * Runs a migration's one `UPDATE` again on the operator connection — it bypasses row-level security;
 * the file's NO FORCE / FORCE bracket is the table owner's and is left out.
 */
export async function applyRecount(migrationFile: string): Promise<void> {
  const statements = readFileSync(resolve(process.cwd(), 'migrations', migrationFile), 'utf8')
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement.startsWith('UPDATE '));
  if (statements.length !== 1) throw new Error(`${migrationFile}: expected one UPDATE`);
  await getOperatorPool().query(statements[0]!);
}
