import type { AutomationHealthSummaryOutput } from './automation.types.js';

/** The columns the served health reads. */
interface ServedHealthRow {
  status: string;
  health_status: string | null;
  health_reason: string | null;
  health_since: Date | null;
  stopped_reason: string | null;
  stopped_at: Date | null;
}

/**
 * A live automation's health as every route serves it (fix-lane-fifteen-edge-cases AU-A): an
 * automatic stop (`stopped_reason`) is `stopped` with its own reason and time, from the moment it is
 * stored; else what the health check wrote. All `null` while the automation is not live.
 *
 * @remarks
 * Pure. `servedAutomationHealthStatusSql` (the repository) is the same rule for a filter or a count.
 */
export function servedAutomationHealthOf(
  automation: ServedHealthRow,
): AutomationHealthSummaryOutput {
  if (automation.status !== 'live') return { status: null, reason: null, since: null };
  if (automation.stopped_reason !== null) {
    return {
      status: 'stopped',
      reason: automation.stopped_reason,
      since: automation.stopped_at?.toISOString() ?? null,
    };
  }
  return {
    status: automation.health_status,
    reason: automation.health_reason,
    since: automation.health_since?.toISOString() ?? null,
  };
}
