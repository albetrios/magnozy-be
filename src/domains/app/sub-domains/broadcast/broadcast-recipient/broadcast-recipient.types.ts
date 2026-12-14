import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { ChannelPortDatabaseHandle } from '@/domains/app/app.channel-ports.js';
import type { ChannelAccountChannel } from '@/domains/app/sub-domains/channel-account/channel-account.constants.js';
import type { CursorTimestampRow } from '@/shared/utils/http/pagination.util.js';
import type {
  BroadcastRecipientReportFilter,
  BroadcastRecipientReportStatus,
} from './broadcast-recipient.constants.js';

/** A recipient's key: her broadcast and her contact (the once-per-person key, BC16). */
export interface BroadcastRecipientKey {
  /** The caller's transaction handle; absent on an HTTP path, which joins the request's unit. */
  databaseHandle?: ChannelPortDatabaseHandle | undefined;
  organizationId: number;
  broadcastId: number;
  contactId: number;
}

/** One piece of the audience build (WC-40): where it starts. */
export interface BroadcastAudiencePieceInput {
  /** The audience job's handle (its organization scope). */
  databaseHandle: ChannelPortDatabaseHandle;
  /** The audience job's own scope — for the stop notice when an automation it names is gone (B-08). */
  scope: OrganizationPrincipalDatabaseScope;
  /** The broadcast the job names (`brc_…`). */
  broadcastPublicId: string;
  /**
   * The contact the previous piece ended on (`con_…`, the chained job's cursor); `null` for the
   * first piece. One no longer found starts over (the inserts are once per person).
   */
  afterContactPublicId: string | null;
}

/**
 * What one piece of the audience build did (WC-40): the recipients it made, the ones made `skipped`
 * (her first message could not be saved, or she held an open run — `in_automation`, feat-audience
 * BR3), where the next piece starts, and whether this was the last.
 */
export interface BroadcastAudiencePieceResult {
  /** Every recipient row the piece made — `waiting` and `skipped` · `in_automation` alike. */
  createdCount: number;
  /** The rows made `skipped` — a refused first message or `in_automation`; never more than created. */
  skippedCount: number;
  /** The last contact this piece read (`con_…`) — the next piece's `afterContactPublicId`. */
  lastContactPublicId: string | null;
  /**
   * `true` when no contact is left after this piece (the broadcast's "audience built" mark is set
   * in this commit), or the broadcast is no longer `sending`.
   */
  isLastPiece: boolean;
  /** The broadcast's account — the sending lane to wake after commit; `null` when not `sending`. */
  channelAccount: { organizationId: number; channelAccountId: number } | null;
}

/** What a "when her chat opens" hook did with her (BC17): a new row, the `owner_chat` row put back, or nothing. */
export type BroadcastChatOpenedOutcome = 'created' | 'reopened' | 'unchanged';

/** A reason the recipients of a contact or a broadcast leave `waiting` with. */
export interface BroadcastRecipientSkipInput {
  databaseHandle?: ChannelPortDatabaseHandle | undefined;
  organizationId: number;
  reason: string;
}

/** The recipient report's query as the service reads it (feat-launch-ui-api-gaps § 11.B-D6, D7). */
export interface BroadcastRecipientListQuery {
  /** One filter value; absent lists every recipient. */
  status?: BroadcastRecipientReportFilter | undefined;
  limit: number;
  after?: string | undefined;
}

/** The broadcast the report reads (11.B-D7, D8). */
export interface BroadcastRecipientReportBroadcast {
  /** Its internal id. */
  id: number;
  /** Its account's channel — whose conversation reader names her conversation. */
  channel: string;
  /** When it started; `null` for a draft or a broadcast never started (an empty report). */
  startedAt: Date | null;
  /**
   * `COALESCE(started_at, created_at)` as Postgres text — the split key every recipient of it
   * carries in `broadcast_started_at`, so the read stays in that week's part.
   */
  splitKey: string;
}

/** Where the report's next page starts (11.B-D7): the last row's three sort keys. */
export interface BroadcastRecipientReportCursor {
  /** The last row was `waiting` — the next page stays among the waiting rows. */
  isWaiting: boolean;
  /** The last row's `coalesce(sent_at, updated_at)` as microsecond UTC text. */
  sortTimestamp: string;
  /** The last row's `brr_…` public id. */
  publicId: string;
}

/** The report's repository read: one broadcast's rows, one filter, one page. */
export interface BroadcastRecipientReportListInput {
  organizationId: number;
  broadcast: BroadcastRecipientReportBroadcast;
  status?: BroadcastRecipientReportFilter | undefined;
  limit: number;
  /** The decoded cursor; `null` for the first page. */
  cursor: BroadcastRecipientReportCursor | null;
  /** The fingerprint of the broadcast and filter, minted into the next cursor. */
  filterFingerprint: string;
}

/** One report row as the repository reads it — the recipient, her contact and her conversation. */
export interface BroadcastRecipientReportRow extends CursorTimestampRow {
  /** The internal id — the page builder's tie-break, never shown. */
  id: number;
  public_id: string;
  /** Her contact's internal id — the conversation reader's key, never shown. */
  contact_id: number;
  /** The stored status (`unknown` included). */
  status: string;
  reason: string | null;
  sent_at: Date | null;
  updated_at: Date;
  replied_at: Date | null;
  tapped_at: Date | null;
  /** `status = 'waiting'` — the report's first sort key. */
  is_waiting: boolean;
  /** `con_…`; `null` when the contact is erased. */
  contact_public_id: string | null;
  username: string | null;
  full_name: string | null;
  profile_picture_url: string | null;
}

/**
 * A channel's read of its conversations' public ids for a page of the report's contacts (11.B-D4),
 * by contact id — a contact with none is absent. Wired by the app container per channel, so
 * `broadcast/` names no channel (BC18); runs inside the report's unit.
 */
export type BroadcastRecipientConversationReader = (input: {
  organizationId: number;
  contactIds: readonly number[];
}) => Promise<ReadonlyMap<number, string>>;

/** One {@link BroadcastRecipientConversationReader} per channel that has conversations. */
export type BroadcastRecipientConversationReaders = Partial<
  Record<ChannelAccountChannel, BroadcastRecipientConversationReader>
>;

/** One page of report rows (`finishKeysetPage`). */
export interface BroadcastRecipientReportPage {
  items: BroadcastRecipientReportRow[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
}

/** One row of the recipient report (11.B-D4, 11.B.6). */
export interface BroadcastRecipientOutput {
  /** `brr_…`. */
  id: string;
  /** `con_…`; `null` when the contact is erased. */
  contact_id: string | null;
  username: string | null;
  full_name: string | null;
  profile_picture_url: string | null;
  /** The shown status — `unknown` shows as `sent` (11.B-D5). */
  status: BroadcastRecipientReportStatus;
  /** Only with `skipped` or `failed`, passed through as stored. */
  reason: string | null;
  /** She wrote back after the broadcast went. */
  replied: boolean;
  /** She tapped one of its buttons or opened one of its tracked links. */
  tapped: boolean;
  /** When her message went (an `unknown` row: its `updated_at`); `null` while waiting or skipped. */
  sent_at: string | null;
  /** `igcv_…`; `null` when she has none or the contact is erased. */
  conversation_id: string | null;
}

/** One page of the recipient report, with the date its rows are kept until (11.B-D8). */
export interface BroadcastRecipientPageOutput {
  items: BroadcastRecipientOutput[];
  limit: number;
  has_more: boolean;
  next_cursor: string | null;
  /** The broadcast's start + 90 days; `null` when it never started. */
  recipients_kept_until: string | null;
}
