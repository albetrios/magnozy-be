import { describe, expect, it } from 'vitest';
import { AUTOMATION_TRIGGER_TYPES } from '@/domains/app/sub-domains/automation/automation.constants.js';
import { AI_WRITER_TARGETS } from '@/domains/app/sub-domains/ai-writer/ai-writer.constants.js';
import { createLocalAiWriter } from '@/domains/app/sub-domains/ai-writer/local-ai-writer.js';

describe('createLocalAiWriter', () => {
  const writer = createLocalAiWriter();

  it('answers 3–5 distinct items for a list target and exactly one otherwise, for every way to start', async () => {
    for (const triggerType of AUTOMATION_TRIGGER_TYPES) {
      for (const target of AI_WRITER_TARGETS) {
        for (const context of [null, 'Summer sale on shoes and bags for the whole family']) {
          const suggestions = await writer.suggest({ target, triggerType, context });
          if (target === 'keywords' || target === 'replies' || target === 'tags') {
            expect(suggestions.length).toBeGreaterThanOrEqual(3);
            expect(suggestions.length).toBeLessThanOrEqual(5);
            expect(new Set(suggestions).size).toBe(suggestions.length);
          } else {
            expect(suggestions).toHaveLength(1);
          }
          for (const suggestion of suggestions) expect(suggestion.trim().length).toBeGreaterThan(0);
        }
      }
    }
  });

  it('is deterministic: the same input answers the same output', async () => {
    const input = {
      target: 'replies',
      triggerType: 'comment',
      context: 'price of the hoodie',
    } as const;
    expect(await writer.suggest(input)).toEqual(await createLocalAiWriter().suggest(input));
    const broadcast = { broadcastName: 'Spring drop', currentText: null };
    expect(await writer.writeBroadcastMessage(broadcast)).toBe(
      await writer.writeBroadcastMessage(broadcast),
    );
  });

  it('puts the context words first in keywords and tags, without common words', async () => {
    expect(
      await writer.suggest({
        target: 'keywords',
        triggerType: 'dm_keyword',
        context: 'The shoes, the SALE!',
      }),
    ).toEqual(['shoes', 'sale', 'info', 'price', 'help']);
    expect(
      await writer.suggest({ target: 'tags', triggerType: 'ad_comment', context: null }),
    ).toEqual(['ad-lead', 'interested', 'lead', 'offer', 'follow-up']);
  });

  it('folds the context into a single text as a topic of at most 60 characters', async () => {
    const [hello] = await writer.suggest({
      target: 'hello',
      triggerType: 'story_reply',
      context: 'our new collection',
    });
    expect(hello).toBe(
      'Hi! Thanks for your reply to our story. Want me to send you the details about our new collection?',
    );
    const [message] = await writer.suggest({
      target: 'message',
      triggerType: 'comment',
      context: 'word '.repeat(40),
    });
    expect(message).toMatch(/^Here is what you asked for about (word ){10,}/);
    expect(message!.length).toBeLessThan(140);
  });

  it('tidies a current text and adds a reply prompt when it asks nothing', async () => {
    expect(
      await writer.writeBroadcastMessage({ broadcastName: null, currentText: 'new   drop today' }),
    ).toBe('New drop today.\n\nReply to this message and we will send you the details.');
    expect(
      await writer.writeBroadcastMessage({ broadcastName: null, currentText: 'want 10% off?' }),
    ).toBe('Want 10% off?');
  });

  it('names the broadcast when there is no text, and opens generically without a name', async () => {
    expect(
      await writer.writeBroadcastMessage({ broadcastName: 'Black Friday', currentText: null }),
    ).toBe(
      'Hi! News from us: Black Friday. Reply to this message and we will send you the details.',
    );
    expect(await writer.writeBroadcastMessage({ broadcastName: null, currentText: null })).toBe(
      'Hi! We have something new for you. Reply to this message and we will send you the details.',
    );
  });

  it('never answers more than 1,000 characters', async () => {
    const text = await writer.writeBroadcastMessage({
      broadcastName: null,
      currentText: 'a'.repeat(1_000),
    });
    expect(text.length).toBeLessThanOrEqual(1_000);
  });
});
