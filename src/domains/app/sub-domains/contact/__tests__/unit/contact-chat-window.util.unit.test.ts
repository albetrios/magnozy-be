import { describe, expect, it } from 'vitest';
import {
  contactChatWindow,
  contactChatWindowEndsAt,
  contactChatWindowStartedAt,
  isContactChatWindowOpen,
} from '@/domains/app/sub-domains/contact/contact-chat-window.util.js';

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const START = new Date('2026-12-01T00:00:00.000Z');

/**
 * The one window rule (feat-automation-health routes-final § 4, AW3, AWC4): 24 hours after her last
 * DM, or 7 days after her ad-started first message, whichever is later — each less 15 minutes.
 */
describe('the contact chat window rule', () => {
  const at = (milliseconds: number) => new Date(START.getTime() + milliseconds);

  it('is 24 hours less 15 minutes after her last DM without an ad', () => {
    const facts = { lastDirectMessageReceivedAt: START, adConversationStartedAt: null };
    expect(contactChatWindowEndsAt(facts)?.getTime()).toBe(START.getTime() + DAY - 15 * MINUTE);
    expect(isContactChatWindowOpen({ ...facts, now: at(DAY - 16 * MINUTE) })).toBe(true);
    expect(isContactChatWindowOpen({ ...facts, now: at(DAY - 15 * MINUTE) })).toBe(false);
  });

  it('lasts 7 days less 15 minutes from an ad-started first message', () => {
    const facts = { lastDirectMessageReceivedAt: START, adConversationStartedAt: START };
    expect(isContactChatWindowOpen({ ...facts, now: at(6 * DAY) })).toBe(true);
    expect(isContactChatWindowOpen({ ...facts, now: at(7 * DAY - 15 * MINUTE) })).toBe(false);
  });

  it('ends at the later of the two — a message after the ad still gives 24 hours', () => {
    const lastDirectMessageReceivedAt = at(6 * DAY + 20 * HOUR);
    const endsAt = contactChatWindowEndsAt({
      lastDirectMessageReceivedAt,
      adConversationStartedAt: START,
    });
    expect(endsAt?.getTime()).toBe(lastDirectMessageReceivedAt.getTime() + DAY - 15 * MINUTE);
  });

  it('is closed when she never wrote', () => {
    expect(
      contactChatWindowEndsAt({ lastDirectMessageReceivedAt: null, adConversationStartedAt: null }),
    ).toBeNull();
    expect(
      isContactChatWindowOpen({
        lastDirectMessageReceivedAt: null,
        adConversationStartedAt: undefined,
        now: START,
      }),
    ).toBe(false);
  });

  it('starts at the window that ends last — a tie keeps her last DM (fix-automation-leftovers L-D6)', () => {
    const adStartedAt = START;
    expect(
      contactChatWindowStartedAt({
        lastDirectMessageReceivedAt: new Date(START.getTime() + DAY),
        adConversationStartedAt: adStartedAt,
      }),
    ).toEqual(adStartedAt);
    const lateDirectMessage = new Date(START.getTime() + 7 * DAY);
    expect(
      contactChatWindowStartedAt({
        lastDirectMessageReceivedAt: lateDirectMessage,
        adConversationStartedAt: adStartedAt,
      }),
    ).toEqual(lateDirectMessage);
    const tie = new Date(START.getTime() + 6 * DAY);
    expect(
      contactChatWindowStartedAt({
        lastDirectMessageReceivedAt: tie,
        adConversationStartedAt: adStartedAt,
      }),
    ).toEqual(tie);
    expect(
      contactChatWindowStartedAt({
        lastDirectMessageReceivedAt: null,
        adConversationStartedAt: adStartedAt,
      }),
    ).toEqual(adStartedAt);
    expect(
      contactChatWindowStartedAt({
        lastDirectMessageReceivedAt: null,
        adConversationStartedAt: null,
      }),
    ).toBeNull();
  });

  // fix-lane-seven-edge-cases TIM-1 (#21): the rule names the window that sets the end.
  it('names the window that sets the end — ad only while the ad window ends later; a tie is standard', () => {
    expect(
      contactChatWindow({ lastDirectMessageReceivedAt: null, adConversationStartedAt: START }),
    ).toEqual({ endsAt: at(7 * DAY - 15 * MINUTE), kind: 'ad', startedAt: START });
    expect(
      contactChatWindow({
        lastDirectMessageReceivedAt: at(7 * DAY),
        adConversationStartedAt: START,
      })?.kind,
    ).toBe('standard');
    expect(
      contactChatWindow({
        lastDirectMessageReceivedAt: at(6 * DAY),
        adConversationStartedAt: START,
      }),
    ).toEqual({ endsAt: at(7 * DAY - 15 * MINUTE), kind: 'standard', startedAt: at(6 * DAY) });
    expect(
      contactChatWindow({ lastDirectMessageReceivedAt: null, adConversationStartedAt: undefined }),
    ).toBeNull();
  });
});
