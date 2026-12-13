import { MILLISECONDS_PER_DAY } from '@/shared/constants/ttl.constants.js';
import {
  BROADCAST_RECIPIENT_KEEP_DAYS,
  BROADCAST_RECIPIENT_STATUSES_WITH_REASON,
  type BroadcastRecipientReportStatus,
} from './broadcast-recipient.constants.js';
import type {
  BroadcastRecipientOutput,
  BroadcastRecipientReportRow,
} from './broadcast-recipient.types.js';

/** The statuses whose stored reason the report shows (11.B-D5). */
const STATUSES_WITH_SHOWN_REASON: ReadonlySet<string> = new Set(
  BROADCAST_RECIPIENT_STATUSES_WITH_REASON,
);

/**
 * The status the report shows for a stored one (feat-launch-ui-api-gaps § 11.B-D5): `unknown` — the
 * channel took the message but its answer was lost — shows as `sent`; the others as stored.
 */
export function broadcastRecipientShownStatus(
  storedStatus: string,
): BroadcastRecipientReportStatus {
  return storedStatus === 'unknown' ? 'sent' : (storedStatus as BroadcastRecipientReportStatus);
}

/**
 * One row of the recipient report (11.B-D4, D5, 11.B.6): the `brr_…` id, her contact's display
 * fields (`null` once erased, 11.B-Q2), the shown status, the reason only with `skipped` or `failed`
 * (passed through as stored, 11.B-Q4), `replied` / `tapped`, `sent_at` (an `unknown` row: its
 * `updated_at`, 11.B-Q3) and her conversation's `igcv_…` id (the channel reader's; `null` when she
 * has none or is erased).
 */
export function serializeBroadcastRecipient({
  row,
  conversationPublicId,
}: {
  row: BroadcastRecipientReportRow;
  conversationPublicId: string | null;
}): BroadcastRecipientOutput {
  const sentAt = row.sent_at ?? (row.status === 'unknown' ? row.updated_at : null);
  return {
    id: row.public_id,
    contact_id: row.contact_public_id,
    username: row.username,
    full_name: row.full_name,
    profile_picture_url: row.profile_picture_url,
    status: broadcastRecipientShownStatus(row.status),
    reason: STATUSES_WITH_SHOWN_REASON.has(row.status) ? row.reason : null,
    replied: row.replied_at !== null,
    tapped: row.tapped_at !== null,
    sent_at: sentAt === null ? null : sentAt.toISOString(),
    conversation_id: row.contact_public_id === null ? null : conversationPublicId,
  };
}

/**
 * The report's `meta.recipients_kept_until` (11.B-D8, 11.B-Q5): the broadcast's start plus the
 * 90-day keep, as ISO text — `null` while it never started.
 */
export function broadcastRecipientsKeptUntil(startedAt: Date | null): string | null {
  if (startedAt === null) return null;
  return new Date(
    startedAt.getTime() + BROADCAST_RECIPIENT_KEEP_DAYS * MILLISECONDS_PER_DAY,
  ).toISOString();
}
