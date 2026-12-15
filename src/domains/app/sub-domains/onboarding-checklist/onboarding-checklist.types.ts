import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';

/** The read's input (feat-launch-ui-api-remainder route 13): the caller's organization scope. */
export interface OnboardingChecklistReadInput {
  scope: OrganizationPrincipalDatabaseScope;
}

/** The four steps as the repository reads them, one `EXISTS` each (D16). */
export interface OnboardingChecklistRow {
  accountConnected: boolean;
  firstAutomationLive: boolean;
  firstInboxReply: boolean;
  firstBroadcastSent: boolean;
}

/** `GET /app/onboarding/checklist`'s `data` (§ 6.6): whether each first step is done. */
export interface OnboardingChecklistOutput {
  /** A channel account of the organization is connected now. */
  account_connected: boolean;
  /** An automation (deleted or not) has ever gone live. */
  first_automation_live: boolean;
  /** A team member has replied in the inbox. */
  first_inbox_reply: boolean;
  /** A broadcast has reached `sending`, `waiting_for_chats` or `done`. */
  first_broadcast_sent: boolean;
}
