import { describe, expect, it } from 'vitest';
import { serializeOnboardingChecklist } from '@/domains/app/sub-domains/onboarding-checklist/onboarding-checklist.serializer.js';

/** Route 13's `data` (feat-launch-ui-api-remainder § 6.6): the four booleans, snake_case, nothing else. */
describe('serializeOnboardingChecklist', () => {
  it('maps each step onto its snake_case key and adds nothing', () => {
    expect(
      serializeOnboardingChecklist({
        accountConnected: true,
        firstAutomationLive: false,
        firstInboxReply: true,
        firstBroadcastSent: false,
      }),
    ).toStrictEqual({
      account_connected: true,
      first_automation_live: false,
      first_inbox_reply: true,
      first_broadcast_sent: false,
    });
  });
});
