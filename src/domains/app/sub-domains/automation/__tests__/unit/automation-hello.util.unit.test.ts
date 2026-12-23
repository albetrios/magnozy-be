import { describe, expect, it } from 'vitest';
import {
  AUTOMATION_HELLO_TRIGGER_TYPES,
  AUTOMATION_TRIGGER_TYPES,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import {
  hasAutomationHelloStep,
  withoutHiddenAutomationHello,
} from '@/domains/app/sub-domains/automation/automation-hello.util.js';

/**
 * The website's `HELLO_TRIGGERS` (magnozy-fe, automations `shared/trigger-catalog.ts` —
 * `[...COMMENT_TRIGGERS, 'dm_keyword']`), the starts its builder shows "Say hello first" for. Its own
 * test (`trigger-catalog.test.ts`, `hasHelloStep`) pins it there. A change here means the website's
 * list changes too, in a sibling pull request: a start on one side only sends a hello nobody sees,
 * or drops one the owner does see.
 */
const WEBSITE_HELLO_TRIGGERS = ['comment', 'mention', 'live_comment', 'ad_comment', 'dm_keyword'];

describe('the starts with a "Say hello first" step (bug 35)', () => {
  it("are the website's HELLO_TRIGGERS, no more and no fewer", () => {
    expect([...AUTOMATION_HELLO_TRIGGER_TYPES].sort()).toEqual([...WEBSITE_HELLO_TRIGGERS].sort());
    expect(AUTOMATION_TRIGGER_TYPES.filter(hasAutomationHelloStep).sort()).toEqual(
      [...WEBSITE_HELLO_TRIGGERS].sort(),
    );
  });
});

describe('withoutHiddenAutomationHello (bug 35)', () => {
  const steps = {
    hello: {
      on: true,
      nudge: true,
      versions: [{ text: 'Hi', buttons: [{ title: 'Go', action: 'next' as const }] }],
    },
    messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'The real message' }],
  };

  it('switches the hello off on a start without the step and keeps its versions and every other step', () => {
    expect(withoutHiddenAutomationHello({ triggerType: 'first_message', steps })).toEqual({
      ...steps,
      hello: { ...steps.hello, on: false },
    });
    expect(steps.hello.on).toBe(true);
  });

  it('answers the same object when there is nothing to hide', () => {
    const off = { ...steps, hello: { ...steps.hello, on: false } };
    expect(withoutHiddenAutomationHello({ triggerType: 'comment', steps })).toBe(steps);
    expect(withoutHiddenAutomationHello({ triggerType: 'ref_link', steps: off })).toBe(off);
    const none = { messages: steps.messages };
    expect(withoutHiddenAutomationHello({ triggerType: 'ref_link', steps: none })).toBe(none);
  });
});
