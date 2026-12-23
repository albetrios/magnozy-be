import { BROADCAST_OPEN_WAIT_MAX_DAYS } from '@/domains/app/sub-domains/broadcast/broadcast.constants.js';

/**
 * A recipient's statuses (feat-instagram-dm-sending routes-final § 7.C, BC17; plan §20.10): made
 * `waiting`, then the result of her first message — `sent`, `skipped`, `failed` or `unknown`; a
 * `skipped` · `owner_chat` row goes back to `waiting` while its broadcast is active.
 */
export const BROADCAST_RECIPIENT_STATUSES = [
  'waiting',
  'sent',
  'skipped',
  'failed',
  'unknown',
] as const;

/** One of {@link BROADCAST_RECIPIENT_STATUSES}. */
export type BroadcastRecipientStatus = (typeof BROADCAST_RECIPIENT_STATUSES)[number];

/** The statuses that carry a reason (`chk_broadcast_recipients_reason`, 7.C.3). */
export const BROADCAST_RECIPIENT_STATUSES_WITH_REASON = [
  'skipped',
  'failed',
] as const satisfies readonly BroadcastRecipientStatus[];

/**
 * The recipient's own reasons (7.C.3): she got a broadcast lately, the owner typed to her, her chat
 * closed, her stop word or pause, the broadcast cancelled or switched off, her erasure, or she held
 * an open automation run when a `skip_in_automation` broadcast's audience was built
 * (`in_automation`, feat-audience BR1 — a row made `skipped`, never sent), or the broadcast this one
 * replaced already reached her (`already_received`, fix-broadcasts-tell-the-truth — a row made
 * `skipped` at the send). The message
 * reasons a channel reports (`person_error`, `tries_used_up`, …) are stored as they come, so the
 * column checks only the shape ({@link BROADCAST_RECIPIENT_REASON_PATTERN}) — broadcasts name no
 * channel's list (BC18).
 */
export const BROADCAST_RECIPIENT_REASONS = [
  'recent_broadcast',
  'owner_chat',
  'window_closed',
  'opted_out',
  'contact_excluded',
  'broadcast_cancelled',
  'plan_feature_off',
  'contact_deleted',
  'in_automation',
  'already_received',
] as const;

/** One of {@link BROADCAST_RECIPIENT_REASONS}. */
export type BroadcastRecipientReason = (typeof BROADCAST_RECIPIENT_REASONS)[number];

/**
 * The reasons a broadcast's own end gives its waiting recipients (the end duty's piece). Only these
 * give way to a late `sent` or `unknown`: her message was already on its way when the broadcast ended
 * (fix-broadcasts-tell-the-truth BR1).
 */
export const BROADCAST_END_SKIP_REASONS = [
  'broadcast_cancelled',
  'plan_feature_off',
] as const satisfies readonly BroadcastRecipientReason[];

/** The shape every stored reason has: lower-case words joined by `_`, at most 30 characters. */
export const BROADCAST_RECIPIENT_REASON_PATTERN = '^[a-z][a-z_]{0,29}$';

/**
 * The statuses the recipient report shows (feat-launch-ui-api-gaps § 11.B-D5): the stored ones, except
 * that `unknown` (the channel took the message but its answer was lost) shows as `sent`.
 */
export const BROADCAST_RECIPIENT_REPORT_STATUSES = [
  'waiting',
  'sent',
  'skipped',
  'failed',
] as const satisfies readonly BroadcastRecipientStatus[];

/** One of {@link BROADCAST_RECIPIENT_REPORT_STATUSES}. */
export type BroadcastRecipientReportStatus = (typeof BROADCAST_RECIPIENT_REPORT_STATUSES)[number];

/**
 * The recipient report's `status` filter values (11.B-D6): a shown status (`sent` takes `unknown`
 * too), `replied` (she wrote back after the broadcast) or `tapped` (she tapped one of its buttons or
 * opened one of its tracked links, D20).
 */
export const BROADCAST_RECIPIENT_REPORT_FILTERS = [
  ...BROADCAST_RECIPIENT_REPORT_STATUSES,
  'replied',
  'tapped',
] as const;

/** One of {@link BROADCAST_RECIPIENT_REPORT_FILTERS}. */
export type BroadcastRecipientReportFilter = (typeof BROADCAST_RECIPIENT_REPORT_FILTERS)[number];

/** The highest version number picked for her (7.C.3: 1–3). */
export const BROADCAST_RECIPIENT_VERSION_MAX = 3;

/** How many contacts one piece of the audience build reads (WC-40, plan `BROADCAST_AUDIENCE_PIECE`). */
export const BROADCAST_AUDIENCE_PIECE_SIZE = 500;

/**
 * How long a recipient row is kept after it was made (BC16, P75, plan `BROADCAST_RECIPIENT_KEEP_DAYS`)
 * — with `SCALED_SWEEPS_ENABLED` off the hourly, time-budgeted clean-up (WC-53, ROUTE row R50) deletes
 * older rows through `idx_broadcast_recipients_created_at`, whatever the broadcast's state; with it on
 * the partition upkeep drops whole parts after {@link BROADCAST_RECIPIENT_PART_DROP_AFTER_DAYS}.
 */
export const BROADCAST_RECIPIENT_KEEP_DAYS = 90;

/**
 * Days after its week ends that a recipients part may be dropped (fix-dm-engine-hardening BC3, AW4,
 * WC-18): the part is the week of its broadcasts' start, and a "when her chat opens" broadcast adds
 * recipients for up to 7 days after it started — so 90 days after the last recipient in it can have
 * been made, plus a day (as `AUTOMATION_RUN_PART_DROP_AFTER_DAYS`).
 */
export const BROADCAST_RECIPIENT_PART_DROP_AFTER_DAYS =
  BROADCAST_RECIPIENT_KEEP_DAYS + BROADCAST_OPEN_WAIT_MAX_DAYS + 1;

/** The step path of a broadcast's message `number` (1–3) — the sender reads its content there. */
export function broadcastMessageStepPath(messageNumber: number): string {
  return `messages.${messageNumber - 1}`;
}
