import type { BroadcastStatus } from '@/domains/app/sub-domains/broadcast/broadcast.constants.js';

/** The broadcast statuses that mean "sent" for the checklist (D16): it has reached sending. */
export const ONBOARDING_BROADCAST_SENT_STATUSES = [
  'sending',
  'waiting_for_chats',
  'done',
] as const satisfies readonly BroadcastStatus[];
