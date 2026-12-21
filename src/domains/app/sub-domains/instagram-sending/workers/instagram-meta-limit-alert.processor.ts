import i18next from 'i18next';
import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { runGlobalRetentionWorkerJob } from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { MILLISECONDS_PER_MINUTE } from '@/shared/constants/ttl.constants.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import { dropLeadingAt } from '@/shared/utils/validation/validation.util.js';
import { sendTeamAlertEmail } from '@/domains/notify/sub-domains/notification/notification-notice.service.js';
import { ChannelConnectionUsageRepository } from '@/domains/app/sub-domains/channel-connection/channel-connection-usage.repository.js';
import { createChannelConnectionUsagePostgresStore } from '@/domains/app/sub-domains/channel-connection/channel-connection-usage.service.js';
import type { InstagramSendStopAcrossRow } from '@/domains/app/sub-domains/instagram-sending/instagram-send-stop.repository.js';
import { createRetentionInstagramSendAttemptRepository } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-send-attempt.repository.js';
import { groupOfCode } from '@/domains/app/sub-domains/instagram-sending/instagram-send-error.util.js';
import type { SendingStateRow } from '@/domains/app/sub-domains/instagram-sending/sending-state.repository.js';
import { SendingStateService } from '@/domains/app/sub-domains/instagram-sending/sending-state.service.js';

/**
 * A Meta-limit stop is alerted when it started within this many minutes of the run — wider than the
 * one-minute schedule so a late run still alerts; the dedupe key keeps each stop to one email.
 */
const META_LIMIT_ALERT_RECENT_MINUTES = 15;

/**
 * Which Meta limit stopped the sending: Meta's app-wide limit (code 4 with no subcode, or 341 —
 * `groupOfCode` `app_limit`) or one account's own limit (any other `too_fast` code).
 *
 * @remarks
 * Notes: the kind names the email's limit line and is part of the once key.
 */
export type MetaLimitKind = 'app_limit' | 'account_limit';

/**
 * One account a Meta-limit stop holds, with the lanes it holds.
 *
 * @remarks
 * Notes: `channelAccountId` (internal) joins the Meta-call counts; `username` has no leading `@`.
 */
export interface MetaLimitStoppedAccount {
  channelAccountId: number;
  channelAccountPublicId: string;
  channelConnectionPublicId: string;
  username: string;
  lanes: string[];
}

/**
 * One Meta-limit stop to alert the team about: the `too_fast` history rows of one start grouped —
 * an organization-wide code-4 stop writes a row per account and lane, still one stop.
 *
 * @remarks
 * Notes: an `account_limit` stop holds exactly one account.
 */
export interface MetaLimitStop {
  organizationPublicId: string;
  organizationName: string;
  kind: MetaLimitKind;
  errorCode: number | null;
  errorSubcode: number | null;
  startedAt: Date;
  stopUntil: Date | null;
  accounts: MetaLimitStoppedAccount[];
}

/** The limit a `too_fast` stop met, read from the Meta code it kept. */
function kindOfTooFastStop(stop: InstagramSendStopAcrossRow): MetaLimitKind {
  if (stop.errorCode === null) return 'account_limit';
  return groupOfCode({ code: stop.errorCode, subcode: stop.errorSubcode }) === 'app_limit'
    ? 'app_limit'
    : 'account_limit';
}

/**
 * The Meta-limit stops that started in the last minutes, one per stop — pure.
 *
 * @remarks
 * - **Algorithm:** the `too_fast` rows started within {@link META_LIMIT_ALERT_RECENT_MINUTES} of
 *   `now`; the kind from the kept code ({@link groupOfCode} `app_limit` = Meta's code 4); rows of
 *   one organization, kind and start time are one stop (an `account_limit` stop also per account),
 *   their accounts and lanes listed in row order.
 * - **Failure modes:** none.
 * - **Side effects:** none.
 * - **Notes:** the rows of an organization-wide stop share their start — one unit of work wrote
 *   them all.
 */
export function decideMetaLimitStops({
  stops,
  now,
}: {
  stops: readonly InstagramSendStopAcrossRow[];
  now: Date;
}): MetaLimitStop[] {
  const recentSince = now.getTime() - META_LIMIT_ALERT_RECENT_MINUTES * MILLISECONDS_PER_MINUTE;
  const byKey = new Map<string, MetaLimitStop>();
  for (const row of stops) {
    if (row.reason !== 'too_fast') continue;
    const startedAt = row.startedAt.getTime();
    if (startedAt < recentSince || startedAt > now.getTime()) continue;
    const kind = kindOfTooFastStop(row);
    const key = buildMetaLimitAlertDedupeKey({
      organizationPublicId: row.organizationPublicId,
      kind,
      startedAt: row.startedAt,
      accounts: [{ channelAccountPublicId: row.channelAccountPublicId }],
    });
    const stop = byKey.get(key) ?? {
      organizationPublicId: row.organizationPublicId,
      organizationName: row.organizationName,
      kind,
      errorCode: row.errorCode,
      errorSubcode: row.errorSubcode,
      startedAt: row.startedAt,
      stopUntil: row.stopUntil,
      accounts: [],
    };
    byKey.set(key, stop);
    const account = stop.accounts.find(
      (candidate) => candidate.channelAccountPublicId === row.channelAccountPublicId,
    );
    if (account === undefined) {
      stop.accounts.push({
        channelAccountId: row.channelAccountId,
        channelAccountPublicId: row.channelAccountPublicId,
        channelConnectionPublicId: row.channelConnectionPublicId,
        username: dropLeadingAt(row.displayName),
        lanes: [row.lane],
      });
    } else if (!account.lanes.includes(row.lane)) {
      account.lanes.push(row.lane);
    }
  }
  return [...byKey.values()];
}

/**
 * The once key of one Meta-limit stop: `meta-limit:<org_…>:<kind>:<start time>`, plus the account
 * for an `account_limit` stop.
 *
 * @remarks
 * Exported for the unit test. Never per lane — an organization-wide stop's many rows share it.
 */
export function buildMetaLimitAlertDedupeKey(
  stop: Pick<MetaLimitStop, 'organizationPublicId' | 'kind' | 'startedAt'> & {
    accounts: ReadonlyArray<Pick<MetaLimitStoppedAccount, 'channelAccountPublicId'>>;
  },
): string {
  const base = `meta-limit:${stop.organizationPublicId}:${stop.kind}:${String(stop.startedAt.getTime())}`;
  return stop.kind === 'account_limit'
    ? `${base}:${stop.accounts[0]?.channelAccountPublicId ?? ''}`
    : base;
}

/** The team alerts' copy, in English (the team's language). */
function teamAlertText({
  key,
  values = {},
}: {
  key: string;
  values?: Readonly<Record<string, string | number>>;
}): string {
  return i18next.t(`common:teamAlerts.${key}`, {
    lng: 'en',
    interpolation: { escapeValue: false },
    ...values,
  });
}

/** A usage reading as the email shows it: `62 % (read <ISO>)`, or "not read". */
function usageText(reading: { percent: number; readAt: Date } | null): string {
  return reading === null
    ? teamAlertText({ key: 'metaLimitHitNotRead' })
    : teamAlertText({
        key: 'metaLimitHitUsage',
        values: {
          percent: reading.percent,
          readAt: reading.readAt.toISOString(),
        },
      });
}

/** The newest reading of the connection's Meta usage (its highest percent at that time), or `null`. */
async function readConnectionUsage({
  organizationPublicId,
  channelConnectionPublicId,
}: {
  organizationPublicId: string;
  channelConnectionPublicId: string;
}): Promise<{ percent: number; readAt: Date } | null> {
  const entries = await createChannelConnectionUsagePostgresStore(
    new ChannelConnectionUsageRepository(),
  ).readConnectionUsageEntries({
    scope: PRINCIPAL_SCOPE.JOB({ organizationPublicId }),
    channelConnectionPublicId,
  });
  const [newest] = [...entries].sort(
    (left, right) =>
      right.readAt.getTime() - left.readAt.getTime() || right.usagePercent - left.usagePercent,
  );
  return newest === undefined ? null : { percent: newest.usagePercent, readAt: newest.readAt };
}

/** One stop's email, its stats read now (Postgres's last hour, the newest usage readings). */
async function sendMetaLimitAlert({
  stop,
  callsByAccount,
  appUsage,
}: {
  stop: MetaLimitStop;
  callsByAccount: ReadonlyMap<number, number>;
  appUsage: string;
}): Promise<number> {
  const accountLines: string[] = [];
  for (const account of stop.accounts) {
    const usage = await readConnectionUsage({
      organizationPublicId: stop.organizationPublicId,
      channelConnectionPublicId: account.channelConnectionPublicId,
    });
    accountLines.push(
      teamAlertText({
        key: 'metaLimitHitAccountLine',
        values: {
          username: account.username,
          channelAccountId: account.channelAccountPublicId,
          lanes: account.lanes.join(', '),
          callCount: callsByAccount.get(account.channelAccountId) ?? 0,
          usage: usageText(usage),
        },
      }),
    );
  }
  const none = teamAlertText({ key: 'metaLimitHitNone' });
  const limit =
    stop.kind === 'app_limit'
      ? teamAlertText({ key: 'metaLimitHitAppLimit', values: { code: stop.errorCode ?? none } })
      : teamAlertText({
          key: 'metaLimitHitAccountLimit',
          values: {
            code: stop.errorCode ?? none,
            subcode: stop.errorSubcode ?? none,
          },
        });
  let appCallCount = 0;
  for (const count of callsByAccount.values()) appCallCount += count;
  return sendTeamAlertEmail({
    key: 'metaLimitHit',
    values: {
      limit,
      organizationName: stop.organizationName,
      organizationId: stop.organizationPublicId,
      startedAt: stop.startedAt.toISOString(),
      stopUntil: stop.stopUntil === null ? none : stop.stopUntil.toISOString(),
      minutes:
        stop.stopUntil === null
          ? none
          : Math.round(
              (stop.stopUntil.getTime() - stop.startedAt.getTime()) / MILLISECONDS_PER_MINUTE,
            ),
      appCallCount,
      appUsage,
      accounts: accountLines.join(' · '),
    },
    dedupeKey: buildMetaLimitAlertDedupeKey(stop),
  });
}

/**
 * The every-account stop of Meta's app limit (a second sighting within the window stops every
 * organization — `app.sending_states`, no lane rows): one email while it holds, keyed by its end.
 */
async function sendAllAccountsAlert({
  allStopUntil,
  now,
  callsByAccount,
  appUsage,
}: {
  allStopUntil: Date;
  now: Date;
  callsByAccount: ReadonlyMap<number, number>;
  appUsage: string;
}): Promise<number> {
  let appCallCount = 0;
  for (const count of callsByAccount.values()) appCallCount += count;
  return sendTeamAlertEmail({
    key: 'metaLimitHitAll',
    values: {
      stopUntil: allStopUntil.toISOString(),
      minutes: Math.ceil((allStopUntil.getTime() - now.getTime()) / MILLISECONDS_PER_MINUTE),
      appCallCount,
      appUsage,
    },
    dedupeKey: `meta-limit:all:app_limit:${String(allStopUntil.getTime())}`,
  });
}

/**
 * The end of a live every-account `app_limit` stop, or `null` when there is none.
 *
 * @remarks
 * - **Algorithm:** the sending state's `all_stop_until` when its reason is `app_limit` and it is
 *   still after `now`.
 * - **Failure modes:** none — pure.
 * - **Side effects:** none.
 * - **Notes:** a stop for another reason (a manual stop, a test hold) is not Meta's limit.
 */
function liveAppLimitAllStopUntil({
  sendingState,
  now,
}: {
  sendingState: SendingStateRow | null;
  now: Date;
}): Date | null {
  if (sendingState?.all_stop_reason !== 'app_limit' || sendingState.all_stop_until === null) {
    return null;
  }
  return sendingState.all_stop_until.getTime() > now.getTime() ? sendingState.all_stop_until : null;
}

/**
 * Meta's last app usage reading from the sending state, or `null` when none was read.
 *
 * @remarks
 * - **Algorithm:** pairs `app_usage_percent` with `app_usage_read_at` when both are set.
 * - **Failure modes:** none — pure.
 * - **Side effects:** none.
 * - **Notes:** feeds {@link usageText}.
 */
function appUsageReading(
  sendingState: SendingStateRow | null,
): { percent: number; readAt: Date } | null {
  if (sendingState?.app_usage_percent == null || sendingState.app_usage_read_at === null) {
    return null;
  }
  return { percent: sendingState.app_usage_percent, readAt: sendingState.app_usage_read_at };
}

/**
 * Sends one alert per account-group stop; a failed one is logged and the rest go on.
 *
 * @remarks
 * - **Algorithm:** {@link sendMetaLimitAlert} per stop, summing the emails handed to the outbox.
 * - **Failure modes:** never throws — a failed stop is logged (ids and counts only).
 * - **Side effects:** mail outbox rows and mail jobs; log lines.
 * - **Notes:** each stop's dedupe key keeps a later run from sending it again.
 */
async function sendEachStopAlert({
  limitStops,
  callsByAccount,
  appUsage,
}: {
  limitStops: ReturnType<typeof decideMetaLimitStops>;
  callsByAccount: Parameters<typeof sendMetaLimitAlert>[0]['callsByAccount'];
  appUsage: string;
}): Promise<number> {
  let alertedCount = 0;
  for (const stop of limitStops) {
    try {
      alertedCount += await sendMetaLimitAlert({ stop, callsByAccount, appUsage });
    } catch (error) {
      logger.warn(
        {
          organizationPublicId: stop.organizationPublicId,
          kind: stop.kind,
          accountCount: stop.accounts.length,
          errorName: error instanceof Error ? error.name : typeof error,
        },
        'app.instagram_send.meta_limit_alert_failed',
      );
    }
  }
  return alertedCount;
}

/**
 * The team's Meta-limit alert: when Meta's rate limit stops sending, the platform admins
 * (`GLOBAL_ADMIN_EMAILS`) get one email per stop with its stats — admins only, never the customer,
 * and only once a limit is met (no early warning).
 *
 * @remarks
 * - **Algorithm:** {@link decideMetaLimitStops} over the stop rows the owners' problem run already
 *   read; then, only when there is a stop or a live every-account `app_limit` stop
 *   (`app.sending_states`), the Meta calls of Postgres's last hour per account across organizations
 *   (retention context) and Meta's app usage; per stop, each account's connection usage in its
 *   organization's job scope, then `sendTeamAlertEmail` (the `metaLimitHit…` team-alert copy) keyed by
 *   {@link buildMetaLimitAlertDedupeKey} — a later run sends nothing again.
 * - **Failure modes:** never throws — a failed read or send is logged (ids and counts only) and the
 *   rest go on; the next run tries again within the window, the key keeping it once.
 * - **Side effects:** mail outbox rows and mail jobs (through `sendTeamAlertEmail`); log lines.
 * - **Notes:** no `GLOBAL_ADMIN_EMAILS` → `sendTeamAlertEmail` logs a skip and answers `0`. The
 *   owners are not told here (a `too_fast` stop reaches them only as a `long_stop` after an hour).
 *   Returns how many emails were handed to the outbox (stops × addresses) — a stop is handed over on
 *   every run of its 15 minutes, and its key keeps the outbox to one email per address.
 */
export async function alertTeamOfMetaLimitStops({
  stops,
  now,
}: {
  stops: readonly InstagramSendStopAcrossRow[];
  now: Date;
}): Promise<number> {
  try {
    const limitStops = decideMetaLimitStops({ stops, now });
    const sendingState = await new SendingStateService().readSendingState();
    const allStopUntil = liveAppLimitAllStopUntil({ sendingState, now });
    if (limitStops.length === 0 && allStopUntil === null) return 0;
    const callsByAccount = await runGlobalRetentionWorkerJob((databaseHandle) =>
      createRetentionInstagramSendAttemptRepository(
        databaseHandle,
      ).countStartedInLastHourByAccount(),
    );
    const appUsage = usageText(appUsageReading(sendingState));
    const allAccountsCount =
      allStopUntil === null
        ? 0
        : await sendAllAccountsAlert({ allStopUntil, now, callsByAccount, appUsage });
    return allAccountsCount + (await sendEachStopAlert({ limitStops, callsByAccount, appUsage }));
  } catch (error) {
    logger.warn(
      { errorName: error instanceof Error ? error.name : typeof error },
      'app.instagram_send.meta_limit_alert_failed',
    );
    return 0;
  }
}
