import type {
  OnboardingChecklistOutput,
  OnboardingChecklistRow,
} from './onboarding-checklist.types.js';

/** Maps the repository's four booleans onto route 13's snake_case `data` (§ 6.6). */
export function serializeOnboardingChecklist(
  row: OnboardingChecklistRow,
): OnboardingChecklistOutput {
  return {
    account_connected: row.accountConnected,
    first_automation_live: row.firstAutomationLive,
    first_inbox_reply: row.firstInboxReply,
    first_broadcast_sent: row.firstBroadcastSent,
  };
}
