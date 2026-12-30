import { SEVEN_DAYS_SECONDS } from '@/shared/constants/ttl.constants.js';

/**
 * Constants of the channel account (feat-instagram-dm-sending routes-final § 1B): its channels,
 * statuses, plan-stop reasons, the audit resource type and the new-account window.
 *
 * @remarks
 * Code constants, not env (P4): they do not vary by environment.
 */

/** The channels an account belongs to — `instagram` only this iteration (D27). */
export const CHANNEL_ACCOUNT_CHANNELS = ['instagram'] as const;

/** One value of {@link CHANNEL_ACCOUNT_CHANNELS}. */
export type ChannelAccountChannel = (typeof CHANNEL_ACCOUNT_CHANNELS)[number];

/** The statuses of a channel account (CA4: no `expired` — the connection's token never ends). */
export const CHANNEL_ACCOUNT_STATUS = {
  CONNECTED: 'connected',
  ERROR: 'error',
  REVOKED: 'revoked',
} as const;

/** One value of {@link CHANNEL_ACCOUNT_STATUS}. */
export type ChannelAccountStatus =
  (typeof CHANNEL_ACCOUNT_STATUS)[keyof typeof CHANNEL_ACCOUNT_STATUS];

/**
 * The plan stop's reasons (CA3, P99): `plan_limit` holds the slow, fast and broadcast lanes (the
 * reply lane goes on, D62); `plan_ended` and `plan_downgrade` hold all four. One at a time. Nothing
 * writes `plan_limit` or `plan_downgrade` any more (change-flowdm-no-limits CA1, CA3, CA8): both stay
 * allowed stored values until release 2, and an account still holding one is released — it takes
 * the organization's stop (`plan_ended` while read-only, else none).
 */
export const CHANNEL_ACCOUNT_PLAN_STOP_REASON = {
  PLAN_LIMIT: 'plan_limit',
  PLAN_ENDED: 'plan_ended',
  PLAN_DOWNGRADE: 'plan_downgrade',
} as const;

/** One value of {@link CHANNEL_ACCOUNT_PLAN_STOP_REASON}. */
export type ChannelAccountPlanStopReason =
  (typeof CHANNEL_ACCOUNT_PLAN_STOP_REASON)[keyof typeof CHANNEL_ACCOUNT_PLAN_STOP_REASON];

/** Audit `resource_type` of the account's entries (CA10). */
export const CHANNEL_ACCOUNT_AUDIT_RESOURCE_TYPE = 'channel_account';

/** How long a newly connected account keeps the new-account hour limit (D5): 7 days. */
export const CHANNEL_ACCOUNT_NEW_ACCOUNT_LIMIT_DAYS = 7;

/**
 * How many times in a row Meta may refuse an account itself (code 100, subcode 33) before the
 * account is stopped: the third refusal moves it to `error` and tells its managers.
 *
 * @remarks
 * Rationale: one refusal can be a slip on Meta's side; three in a row with no good answer between
 * them mean the account is gone or no longer shared, and only its owner can cure that. The webhook
 * subscription check runs every 10 minutes, so three take 20 to 30 minutes.
 *
 * Consequences of change:
 * - Decreasing → a short slip at Meta stops a healthy account until its owner reconnects it.
 * - Increasing → more useless calls to Meta, and the owner is told later.
 *
 * Last reviewed: 2026-12-30.
 */
export const CHANNEL_ACCOUNT_REFUSALS_IN_A_ROW_MAX = 3;

/** The Redis key of an account's refusals in a row: `…:<channel_account_public_id>`. */
export const CHANNEL_ACCOUNT_REFUSAL_COUNT_KEY_PREFIX = 'app:channel_account:refusals_in_a_row';

/**
 * How long an account's refusals in a row are kept from the first one: seven days.
 *
 * @remarks
 * Rationale: the count must outlive the longest gap between two calls — the profile is read once a
 * day, so three refusals of that check alone take two days. Consequences of change: shorter than
 * two days → that check alone never reaches the limit; longer → an old refusal still counts long
 * after. Last reviewed: 2026-12-30.
 */
export const CHANNEL_ACCOUNT_REFUSAL_COUNT_TTL_SECONDS = SEVEN_DAYS_SECONDS;

/** Unique indexes a write maps to a route answer (CAQ1). */
export const CHANNEL_ACCOUNT_UNIQUE_INDEXES = {
  /** One organization at a time per provider account → `connected_elsewhere` (P60). */
  providerAccountLive: 'idx_channel_accounts_provider_account_live',
} as const;
