import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import type { AutomationSteps } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import type { AutomationWritableFields } from '@/domains/app/sub-domains/automation/automation.types.js';
import {
  AUTOMATION_TRIGGER_TYPE_GROUPS,
  type AutomationTriggerType,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import {
  assertAutomationDatesInOrder,
  assertNoContentProblems,
  assertTriggerTypeGroupUnchanged,
  generateAutomationRefCode,
  isAutomationSentTextChanged,
  isAutomationStepsChanged,
  isStarterQuestionSyncNeeded,
  listAutomationContentProblems,
  listAutomationDateOrderProblems,
  listAutomationFeatureParts,
  listAutomationProFeatures,
  listAutomationUploads,
  listAutomationWindowProblems,
  mergeAutomationForCreate,
  mergeAutomationForUpdate,
  specificTargetPostMediaId,
  targetPostNotFoundProblem,
  validateCreateAutomation,
  validateDeleteAutomationQuery,
  validateListAutomationSuggestionsQuery,
  validateListAutomationsQuery,
  validatePauseAutomation,
  validateUpdateAutomation,
} from '@/domains/app/sub-domains/automation/automation.validator.js';

const CHANNEL_ACCOUNT_ID = generatePublicId('channelAccount');

/** A comment automation that passes every content check: a hello with its next button, one text. */
function completeFields(
  overrides: Partial<AutomationWritableFields> = {},
): AutomationWritableFields {
  return {
    ...mergeAutomationForCreate({
      changes: { name: 'Guide', trigger_type: 'comment', channel_account_id: CHANNEL_ACCOUNT_ID },
      isReplyLikePersonDefault: false,
    }),
    steps: {
      hello: {
        on: true,
        versions: [{ text: 'Hi {name}!', buttons: [{ title: 'Send it', action: 'next' }] }],
      },
      messages: [{ kind: 'text', wait_minutes: 0, text: 'Here is your guide' }],
    },
    ...overrides,
  };
}

/** The `field: reason` pairs of a content check. */
function problemsOf(fields: AutomationWritableFields): string[] {
  return listAutomationContentProblems(fields).map((item) => `${item.field}: ${item.reason}`);
}

describe('automation validator (feat-instagram-dm-sending § 4.A)', () => {
  describe('isAutomationSentTextChanged — what clears a refused-text stop (#25)', () => {
    const stored = {
      steps: { messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hi' }] },
      public_reply_texts: ['Sent you a DM!'],
      is_public_reply_enabled: true,
    };

    it('answers true for a changed step, a changed reply line, or public replies switched', () => {
      const steps: AutomationSteps = {
        messages: [{ kind: 'text', wait_minutes: 0, text: 'Hello' }],
      };
      expect(isAutomationSentTextChanged({ stored, merged: { ...stored, steps } })).toBe(true);
      expect(
        isAutomationSentTextChanged({
          stored,
          merged: { ...stored, public_reply_texts: ['Check your DMs'] },
        }),
      ).toBe(true);
      expect(
        isAutomationSentTextChanged({
          stored,
          merged: { ...stored, is_public_reply_enabled: false },
        }),
      ).toBe(true);
    });

    it('answers false when nothing it sends changed', () => {
      expect(isAutomationSentTextChanged({ stored, merged: structuredClone(stored) })).toBe(false);
    });
  });

  describe('isAutomationStepsChanged — the bad_text stop is cleared only by changed steps (B-05)', () => {
    const steps: AutomationSteps = {
      hello: {
        on: true,
        versions: [{ text: 'Hi {name}!', buttons: [{ title: 'Send it', action: 'next' }] }],
      },
      messages: [{ kind: 'text', wait_minutes: 0, text: 'Here is your guide' }],
    };

    it('answers false for the same steps with their keys in another order (a jsonb read)', () => {
      const reordered = JSON.parse(
        '{"messages":[{"text":"Here is your guide","wait_minutes":0,"kind":"text"}],' +
          '"hello":{"versions":[{"buttons":[{"action":"next","title":"Send it"}],"text":"Hi {name}!"}],"on":true}}',
      ) as AutomationSteps;
      expect(JSON.stringify(reordered)).not.toBe(JSON.stringify(steps));
      expect(isAutomationStepsChanged({ stored: reordered, merged: steps })).toBe(false);
      expect(isAutomationStepsChanged({ stored: steps, merged: structuredClone(steps) })).toBe(
        false,
      );
    });

    it('answers true when a text, a value, an array order or a part changes', () => {
      const changedText = structuredClone(steps);
      changedText.messages = [{ kind: 'text', wait_minutes: 0, text: 'Here is the fixed guide' }];
      const changedWait = structuredClone(steps);
      changedWait.messages = [{ kind: 'text', wait_minutes: 5, text: 'Here is your guide' }];
      const withoutHello: AutomationSteps = { messages: steps.messages };
      const twoMessages: AutomationSteps = {
        messages: [
          { kind: 'text', wait_minutes: 0, text: 'One' },
          { kind: 'text', wait_minutes: 0, text: 'Two' },
        ],
      };
      const swapped: AutomationSteps = { messages: [...(twoMessages.messages ?? [])].reverse() };
      expect(isAutomationStepsChanged({ stored: steps, merged: changedText })).toBe(true);
      expect(isAutomationStepsChanged({ stored: steps, merged: changedWait })).toBe(true);
      expect(isAutomationStepsChanged({ stored: steps, merged: withoutHello })).toBe(true);
      expect(isAutomationStepsChanged({ stored: twoMessages, merged: swapped })).toBe(true);
    });
  });

  describe('the mention trigger (feat-instagram-engage IM3)', () => {
    it('saves a mention draft with both sources by default, or the ones it names', () => {
      const changes = validateCreateAutomation({
        name: 'Mentions',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        trigger_type: 'mention',
      });
      expect(
        mergeAutomationForCreate({ changes, isReplyLikePersonDefault: false }).mention_sources,
      ).toEqual(['caption', 'comment']);
      expect(
        validateCreateAutomation({
          name: 'Mentions',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'mention',
          mention_sources: ['comment'],
        }).mention_sources,
      ).toEqual(['comment']);
    });

    it('names the repeated source by its own message', () => {
      try {
        validateCreateAutomation({
          name: 'Mentions',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'mention',
          mention_sources: ['comment', 'comment'],
        });
        expect.unreachable('a repeated source must be refused');
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationError);
        expect(JSON.stringify((error as ValidationError).errors)).toContain(
          'automationMentionSourcesRepeated',
        );
      }
    });
  });

  describe('route 28 body — a draft needs a name, an account and a way to start (AU11, P70)', () => {
    it('cleans the tags — trimmed, inner spaces collapsed, case-only repeats dropped, first spelling kept — and writes `when` (AL8, AC-9, AC-10)', () => {
      const changes = validateCreateAutomation({
        name: 'Guide',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        trigger_type: 'comment',
        steps: {
          messages: [],
          tags: { on: true, list: ['  VIP   Buyer ', 'vip buyer', '   ', 'Lead'] },
        },
      });
      expect(changes.steps?.tags).toEqual({ on: true, list: ['VIP Buyer', 'Lead'], when: 'sent' });
    });

    it('cleans the tag step by the one tag-name rule — a comma read as a space, every run of white space one space (fix-lane-nine-edge-cases C4, #56)', () => {
      const changes = validateCreateAutomation({
        name: 'Guide',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        trigger_type: 'comment',
        steps: {
          messages: [],
          tags: { on: true, list: ['Sale,2026', 'sale \u00a0 2026', ' , ', 'VIP\tBuyer'] },
        },
      });
      expect(changes.steps?.tags?.list).toEqual(['Sale 2026', 'VIP Buyer']);
    });

    it('spaces a tag trigger by the one tag-name rule before its length check (fix-lane-nine-edge-cases C4, #56)', () => {
      const tagTrigger = (triggerTag: string) => ({
        name: 'Tagged',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        trigger_type: 'tag_added',
        trigger_tag: triggerTag,
      });
      expect(validateCreateAutomation(tagTrigger(' Sale,\t 2026  ')).trigger_tag).toBe('Sale 2026');
      expect(validateUpdateAutomation({ trigger_tag: 'Sale  2026' }).changes).toEqual({
        trigger_tag: 'Sale 2026',
      });
      expect(validateUpdateAutomation({ trigger_tag: null }).changes).toEqual({
        trigger_tag: null,
      });
      // 52 characters as sent, 50 once spaced: the length is checked on the spaced tag.
      expect(
        validateCreateAutomation(tagTrigger(`${'a'.repeat(24)}   ${'b'.repeat(25)}`)).trigger_tag,
      ).toBe(`${'a'.repeat(24)} ${'b'.repeat(25)}`);
      expect(() => validateCreateAutomation(tagTrigger(' , '))).toThrow(ValidationError);
      expect(() => validateCreateAutomation(tagTrigger(`${'a'.repeat(51)}`))).toThrow(
        ValidationError,
      );
    });

    it('refuses a `steps.tags.when` outside the list (AL8)', () => {
      expect(() =>
        validateCreateAutomation({
          name: 'Guide',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'comment',
          steps: { messages: [], tags: { on: true, list: ['VIP'], when: 'opened' } },
        }),
      ).toThrow(ValidationError);
    });

    it('counts a save that only fills `when` as unchanged steps (AL8, B-05)', () => {
      expect(
        isAutomationStepsChanged({
          stored: { messages: [], tags: { on: true, list: ['VIP'] } },
          merged: { messages: [], tags: { on: true, list: ['VIP'], when: 'sent' } },
        }),
      ).toBe(false);
    });

    it('accepts the three required fields and lowercases and deduplicates keywords', () => {
      const changes = validateCreateAutomation({
        name: ' Guide ',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        trigger_type: 'dm_keyword',
        keywords: ['Guide', 'guide', 'Price'],
      });
      expect(changes).toMatchObject({
        name: 'Guide',
        trigger_type: 'dm_keyword',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        keywords: ['guide', 'price'],
      });
    });

    it('accepts the hour limit 0 — "no cap" (change-automation-lifecycle AL7)', () => {
      const changes = validateCreateAutomation({
        name: 'Guide',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        trigger_type: 'comment',
        public_reply_hour_limit: 0,
      });
      expect(changes.public_reply_hour_limit).toBe(0);
    });

    it.each([
      ['no way to start', { name: 'Guide', channel_account_id: CHANNEL_ACCOUNT_ID }],
      ['no account', { name: 'Guide', trigger_type: 'comment' }],
      [
        'status (actions only)',
        {
          name: 'G',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'comment',
          status: 'live',
        },
      ],
      [
        'a launch way to start',
        { name: 'G', channel_account_id: CHANNEL_ACCOUNT_ID, trigger_type: 'dm' },
      ],
      [
        'a ref code with other signs (AC-6.12)',
        {
          name: 'G',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'ref_link',
          ref_code: 'spring sale!',
        },
      ],
      [
        'a ref code over 64 (AC-6.12)',
        {
          name: 'G',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'ref_link',
          ref_code: 'a'.repeat(65),
        },
      ],
      [
        'an unknown step part',
        {
          name: 'G',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'comment',
          steps: { greeting: {} },
        },
      ],
      [
        'an hour limit outside the list',
        {
          name: 'G',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'comment',
          public_reply_hour_limit: 50,
        },
      ],
      // A `mention` automation's sources (feat-instagram-engage IM3): 1–2, known, no repeat.
      [
        'empty mention sources',
        {
          name: 'G',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'mention',
          mention_sources: [],
        },
      ],
      [
        'an unknown mention source',
        {
          name: 'G',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'mention',
          mention_sources: ['story'],
        },
      ],
      [
        'a repeated mention source',
        {
          name: 'G',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'mention',
          mention_sources: ['caption', 'caption'],
        },
      ],
    ])('refuses %s with a 400', (_label, body) => {
      expect(() => validateCreateAutomation(body)).toThrow(ValidationError);
    });

    it('keeps a draft incomplete: empty texts and eleven messages pass the every-save level', () => {
      const steps: AutomationSteps = {
        hello: { on: true, versions: [{ text: '', buttons: [] }] },
        messages: Array.from({ length: 11 }, () => ({
          kind: 'text' as const,
          wait_minutes: 5000,
          text: '',
        })),
      };
      expect(() =>
        validateCreateAutomation({
          name: 'Draft',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'comment',
          steps,
        }),
      ).not.toThrow();
    });
  });

  it('route 30 body needs one field besides expected_updated_at and never takes the account', () => {
    expect(() =>
      validateUpdateAutomation({ expected_updated_at: new Date().toISOString() }),
    ).toThrow(ValidationError);
    expect(() => validateUpdateAutomation({ channel_account_id: CHANNEL_ACCOUNT_ID })).toThrow(
      ValidationError,
    );
    expect(validateUpdateAutomation({ name: 'New' }).changes).toEqual({ name: 'New' });
  });

  it('route 27 needs the account and splits the comma lists (AU10, AC-6.2)', () => {
    expect(() => validateListAutomationsQuery({})).toThrow(ValidationError);
    expect(
      validateListAutomationsQuery({
        channel_account_id: CHANNEL_ACCOUNT_ID,
        status: 'live,paused',
        trigger_type: 'comment',
      }),
    ).toMatchObject({ statuses: ['live', 'paused'], triggerTypes: ['comment'] });
  });

  it('the suggestions need exactly one account id (feat-launch-ui-api-gaps 12-D5)', () => {
    expect(
      validateListAutomationSuggestionsQuery({ channel_account_id: CHANNEL_ACCOUNT_ID }),
    ).toEqual({ channelAccountPublicId: CHANNEL_ACCOUNT_ID });
    for (const query of [
      {},
      { channel_account_id: 'not-an-id' },
      { channel_account_id: generatePublicId('automation') },
      { channel_account_id: CHANNEL_ACCOUNT_ID, status: 'live' },
    ]) {
      expect(() => validateListAutomationSuggestionsQuery(query)).toThrow(ValidationError);
    }
  });

  it('route 31 takes no reason, but other needs a note (AU16, P11, AC-6.18)', () => {
    expect(validateDeleteAutomationQuery({})).toEqual({ reason: null, note: null });
    expect(() => validateDeleteAutomationQuery({ reason: 'other' })).toThrow(ValidationError);
  });

  it('route 33 needs keep or cancel', () => {
    expect(validatePauseAutomation({ mode: 'cancel' })).toBe('cancel');
    expect(() => validatePauseAutomation({})).toThrow(ValidationError);
  });

  it('a way to start changes only within its group (AU12)', () => {
    expect(() =>
      assertTriggerTypeGroupUnchanged({ stored: 'comment', next: 'live_comment' }),
    ).not.toThrow();
    expect(() =>
      assertTriggerTypeGroupUnchanged({ stored: 'comment', next: 'dm_keyword' }),
    ).toThrow(ValidationError);
  });

  describe('the go-live content checks (AU13, AC-6.3, AC-6.4, AC-6.13, AC-6.14)', () => {
    it('passes a complete comment automation', () => {
      expect(problemsOf(completeFields())).toEqual([]);
    });

    it('refuses a hello without a "sends your next step" button (P2, AC-6.4)', () => {
      const fields = completeFields({
        steps: {
          hello: {
            on: true,
            versions: [
              {
                text: 'Hi',
                buttons: [{ title: 'Shop', action: 'link', url: 'https://shop.example' }],
              },
            ],
          },
          messages: [{ kind: 'text', wait_minutes: 0, text: 'Here' }],
        },
      });
      expect(problemsOf(fields)).toEqual(['steps.hello.versions.0.buttons: next_button_missing']);
    });

    it('lists every problem with its step (AC-6.3)', () => {
      const fields = completeFields({
        name: ' ',
        trigger_type: 'ref_link',
        also_start_from: ['dm'],
        steps: {
          follow: {
            on: true,
            versions: [{ text: '', profile_button_title: 'P', following_button_title: 'F' }],
          },
          email: { on: true, wordings: [] },
          messages: [],
          tags: { on: true, list: [] },
        },
      });
      expect(problemsOf(fields)).toEqual([
        'name: missing',
        'ref_code: missing',
        'also_start_from: not_allowed',
        'keywords: missing',
        'steps.follow.versions.0.text: text_invalid',
        'steps.email.wordings: count',
        'steps.messages: count',
        'steps.tags.list: count',
      ]);
    });

    it('refuses 0 or 11 messages, a wait over 23 hours and a text over 1,000 bytes (AC-6.14)', () => {
      const text = { kind: 'text' as const, wait_minutes: 0, text: 'Hi' };
      expect(
        problemsOf(completeFields({ steps: { ...completeFields().steps, messages: [] } })),
      ).toContain('steps.messages: count');
      expect(
        problemsOf(
          completeFields({ steps: { ...completeFields().steps, messages: Array(11).fill(text) } }),
        ),
      ).toContain('steps.messages: count');
      expect(
        problemsOf(
          completeFields({
            steps: { ...completeFields().steps, messages: [{ ...text, wait_minutes: 1381 }] },
          }),
        ),
      ).toEqual(['steps.messages.0.wait_minutes: wait_too_long']);
      expect(
        problemsOf(
          completeFields({
            steps: { ...completeFields().steps, messages: [{ ...text, text: 'ગ'.repeat(334) }] },
          }),
        ),
      ).toEqual(['steps.messages.0.text: text_invalid']);
    });

    it('counts the 1,000 in UTF-8 bytes: exactly 1,000 passes, 1,001 fails — emoji and ZWJ sequences included (plan §18.5)', () => {
      const emoji = '😀'; // 4 bytes, 2 UTF-16 units
      const family = '👨‍👩‍👧'; // 3 emoji + 2 zero-width joiners: 18 bytes, one picture
      expect(Buffer.byteLength(emoji, 'utf8')).toBe(4);
      expect(Buffer.byteLength(family, 'utf8')).toBe(18);
      const textProblems = (text: string) =>
        problemsOf(
          completeFields({
            steps: {
              ...completeFields().steps,
              messages: [{ kind: 'text', wait_minutes: 0, text }],
            },
          }),
        );
      // 250 emoji = 1,000 bytes (only 500 UTF-16 units — a `.length` check would pass 1,001 too).
      expect(textProblems(emoji.repeat(250))).toEqual([]);
      expect(textProblems(`a${emoji.repeat(250)}`)).toEqual([
        'steps.messages.0.text: text_invalid',
      ]);
      // 55 families (990 bytes) + 10 letters = 1,000; one letter more is over.
      expect(textProblems(`${family.repeat(55)}${'a'.repeat(10)}`)).toEqual([]);
      expect(textProblems(`${family.repeat(55)}${'a'.repeat(11)}`)).toEqual([
        'steps.messages.0.text: text_invalid',
      ]);
      // A ZWJ sequence that would cross the limit is not cut short to fit: the whole text fails.
      expect(textProblems(`${'a'.repeat(983)}${family}`)).toEqual([
        'steps.messages.0.text: text_invalid',
      ]);
      expect(textProblems(`${'a'.repeat(982)}${family}`)).toEqual([]);

      // The same byte count for a quick-replies text and an email wording.
      const withQuickReplies = (text: string) =>
        problemsOf(
          completeFields({
            steps: {
              ...completeFields().steps,
              messages: [{ kind: 'quick_replies', wait_minutes: 0, text, replies: ['Yes'] }],
            },
          }),
        );
      expect(withQuickReplies(emoji.repeat(250))).toEqual([]);
      expect(withQuickReplies(`${emoji.repeat(250)}a`)).toEqual([
        'steps.messages.0.text: text_invalid',
      ]);
      const withEmailWording = (wording: string) =>
        problemsOf(
          completeFields({
            steps: { ...completeFields().steps, email: { on: true, wordings: [wording] } },
          }),
        );
      expect(withEmailWording(`${family.repeat(55)}${'a'.repeat(10)}`)).toEqual([]);
      expect(withEmailWording(`${family.repeat(55)}${'a'.repeat(11)}`)).toEqual([
        'steps.email.wordings.0: text_invalid',
      ]);
    });

    it('a comment start without a hello sends one plain text only (check 12)', () => {
      const withoutHello = completeFields({
        steps: {
          messages: [
            { kind: 'text', wait_minutes: 0, text: 'One' },
            { kind: 'text', wait_minutes: 0, text: 'Two' },
          ],
        },
      });
      expect(problemsOf(withoutHello)).toEqual(['steps.hello.on: comment_needs_hello']);
      expect(
        problemsOf(
          completeFields({ steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'One' }] } }),
        ),
      ).toEqual([]);
    });

    it('"Reply like a person" needs 3 lines (AC-6.13)', () => {
      const fields = completeFields({
        is_public_reply_enabled: true,
        is_reply_like_person_enabled: true,
        public_reply_texts: ['One', 'Two'],
      });
      expect(problemsOf(fields)).toEqual(['public_reply_texts: reply_lines_too_few']);
      expect(problemsOf({ ...fields, public_reply_texts: ['One', 'Two', 'Three'] })).toEqual([]);
    });

    it('the way to start needs its own field and listens only where it may (check 6)', () => {
      expect(
        problemsOf(
          completeFields({
            trigger_type: 'tag_added',
            steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }] },
          }),
        ),
      ).toEqual(['trigger_tag: missing']);
      expect(problemsOf(completeFields({ target_scope: 'specific' }))).toContain(
        'target_instagram_media_id: missing',
      );
      expect(
        problemsOf(completeFields({ trigger_type: 'live_comment', target_scope: 'next' })),
      ).toContain('target_scope: target_scope_not_allowed');
      expect(
        problemsOf(
          completeFields({
            trigger_type: 'tag_added',
            trigger_tag: 'vip',
            steps: {
              messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }],
              tags: { on: true, list: ['vip'] },
            },
          }),
        ),
      ).toEqual(['steps.tags.list: trigger_tag_in_tags']);
    });

    it('finds the trigger tag in the tag step by the key a tag event matches on — spacing and case aside (fix-lane-nine-edge-cases C4, #56)', () => {
      const withTagStep = ({ triggerTag, tag }: { triggerTag: string; tag: string }) =>
        problemsOf(
          completeFields({
            trigger_type: 'tag_added',
            trigger_tag: triggerTag,
            steps: {
              messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi' }],
              tags: { on: true, list: [tag] },
            },
          }),
        );
      expect(withTagStep({ triggerTag: 'Sale  2026', tag: 'sale 2026' })).toEqual([
        'steps.tags.list: trigger_tag_in_tags',
      ]);
      expect(withTagStep({ triggerTag: 'VIP', tag: 'vip' })).toEqual([
        'steps.tags.list: trigger_tag_in_tags',
      ]);
      expect(withTagStep({ triggerTag: 'VIP', tag: 'Lead' })).toEqual([]);
    });

    it('a card button name over 20 characters names that button, as a link button is (fix-lane-three-and-five-edge-cases AU1, #14)', () => {
      const withCards = (cards: { title: string; button_title?: string; url?: string }[]) =>
        completeFields({
          steps: {
            hello: completeFields().steps.hello,
            messages: [
              { kind: 'text', wait_minutes: 0, text: 'Here' },
              { kind: 'cards', wait_minutes: 0, cards },
            ],
          },
        });
      const link = 'https://shop.example';
      expect(
        problemsOf(withCards([{ title: 'Guide', button_title: 'b'.repeat(20), url: link }])),
      ).toEqual([]);
      expect(
        problemsOf(
          withCards([
            { title: 'Guide', button_title: 'Open', url: link },
            { title: 'Shop', button_title: 'b'.repeat(21), url: link },
          ]),
        ),
      ).toEqual(['steps.messages.1.cards.1.button_title: text_invalid']);
      // The same limit and reason a text message's link button gets.
      expect(
        problemsOf(
          completeFields({
            steps: {
              ...completeFields().steps,
              messages: [
                {
                  kind: 'text',
                  wait_minutes: 0,
                  text: 'Here',
                  buttons: [{ title: 'b'.repeat(21), url: link }],
                },
              ],
            },
          }),
        ),
      ).toEqual(['steps.messages.0.buttons.0.title: text_invalid']);
      // Each version of a cards message is checked the same way.
      expect(
        problemsOf(
          completeFields({
            steps: {
              hello: completeFields().steps.hello,
              messages: [
                {
                  kind: 'cards',
                  wait_minutes: 0,
                  versions: [
                    { cards: [{ title: 'A', button_title: 'Open', url: link }] },
                    { cards: [{ title: 'B', button_title: 'b'.repeat(21), url: link }] },
                  ],
                },
              ],
            },
          }),
        ),
      ).toEqual(['steps.messages.0.versions.1.cards.0.button_title: text_invalid']);
      // A live or paused save answers 400 with the body path of that button.
      try {
        assertNoContentProblems({
          problems: listAutomationContentProblems(
            withCards([{ title: 'Guide', button_title: 'b'.repeat(21), url: link }]),
          ),
        });
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationError);
        expect((error as ValidationError).statusCode).toBe(400);
        expect((error as ValidationError).errors).toEqual([
          expect.objectContaining({
            field: 'body.steps.messages.1.cards.0.button_title',
            reason: 'text_invalid',
          }),
        ]);
      }
    });

    describe('text that shows nothing and a card button without a link (fix-lane-three-and-five-edge-cases AU5, #52)', () => {
      const invisible = '\u200B\u200B\u200B';
      const link = 'https://shop.example';

      /** The `field: reason` pairs of the 400 a live or paused save answers (AU12). */
      function liveSaveErrorsOf(fields: AutomationWritableFields): string[] {
        try {
          assertNoContentProblems({ problems: listAutomationContentProblems(fields) });
        } catch (error) {
          expect(error).toBeInstanceOf(ValidationError);
          expect((error as ValidationError).statusCode).toBe(400);
          return ((error as ValidationError).errors ?? []).map(
            (item) => `${item.field}: ${item.reason}`,
          );
        }
        return [];
      }

      it('a public reply line of only spaces or invisible characters names that line; visible lines pass', () => {
        const withLines = (lines: string[]) =>
          completeFields({ is_public_reply_enabled: true, public_reply_texts: lines });
        // Visible text passes, the invisible characters inside it kept (the joiner of 👩‍💻).
        expect(
          problemsOf(withLines(['Sent you a DM', '\u{1F469}\u200D\u{1F4BB} on its way'])),
        ).toEqual([]);
        expect(problemsOf(withLines(['Sent you a DM', invisible, ' \u2060\uFEFF ']))).toEqual([
          'public_reply_texts.1: text_invalid',
          'public_reply_texts.2: text_invalid',
        ]);
        // With the public reply off its lines are never posted, so never checked.
        expect(
          problemsOf(
            completeFields({ is_public_reply_enabled: false, public_reply_texts: [invisible] }),
          ),
        ).toEqual([]);
        expect(liveSaveErrorsOf(withLines([invisible]))).toEqual([
          'body.public_reply_texts.0: text_invalid',
        ]);
      });

      it('a tag of only invisible characters names that tag, as a blank one is', () => {
        const withTags = (list: string[]) =>
          completeFields({ steps: { ...completeFields().steps, tags: { on: true, list } } });
        expect(problemsOf(withTags(['vip', 'new lead']))).toEqual([]);
        expect(problemsOf(withTags(['vip', invisible]))).toEqual([
          'steps.tags.list.1: text_invalid',
        ]);
        expect(problemsOf(withTags(['vip', ' ']))).toEqual(['steps.tags.list.1: text_invalid']);
      });

      it('a card button with a name and no link names the card link, as a link button without one is', () => {
        const withCards = (
          cards: { title: string; subtitle?: string; button_title?: string; url?: string }[],
        ) =>
          completeFields({
            steps: {
              hello: completeFields().steps.hello,
              messages: [
                { kind: 'text', wait_minutes: 0, text: 'Here' },
                { kind: 'cards', wait_minutes: 0, cards },
              ],
            },
          });
        // A named button with its link, a link alone and a card without a button all pass.
        expect(
          problemsOf(
            withCards([
              { title: 'Guide', button_title: 'Open', url: link },
              { title: 'Shop', url: link },
              { title: 'Bag', subtitle: 'New in' },
            ]),
          ),
        ).toEqual([]);
        expect(
          problemsOf(
            withCards([
              { title: 'Guide', button_title: 'Open', url: link },
              { title: 'Shop', button_title: 'Buy' },
            ]),
          ),
        ).toEqual(['steps.messages.1.cards.1.url: link_invalid']);
        // A button name of only invisible characters is no button: the card needs something more.
        expect(problemsOf(withCards([{ title: 'Guide', button_title: invisible }]))).toEqual([
          'steps.messages.1.cards.0: card_needs_more',
        ]);
        // The hello's link button without a link gets the same field and reason.
        expect(
          problemsOf(
            completeFields({
              steps: {
                ...completeFields().steps,
                hello: {
                  on: true,
                  versions: [
                    {
                      text: 'Hi',
                      buttons: [
                        { title: 'Send it', action: 'next' },
                        { title: 'Shop', action: 'link' },
                      ],
                    },
                  ],
                },
              },
            }),
          ),
        ).toEqual(['steps.hello.versions.0.buttons.1.url: link_invalid']);
        // Each version of a cards message is checked the same way.
        expect(
          problemsOf(
            completeFields({
              steps: {
                hello: completeFields().steps.hello,
                messages: [
                  {
                    kind: 'cards',
                    wait_minutes: 0,
                    versions: [
                      { cards: [{ title: 'A', button_title: 'Open', url: link }] },
                      { cards: [{ title: 'B', button_title: 'Open' }] },
                    ],
                  },
                ],
              },
            }),
          ),
        ).toEqual(['steps.messages.0.versions.1.cards.0.url: link_invalid']);
        expect(liveSaveErrorsOf(withCards([{ title: 'Shop', button_title: 'Buy' }]))).toEqual([
          'body.steps.messages.1.cards.0.url: link_invalid',
        ]);
      });
    });

    it('throws a 400 with the body path of each problem (AU12)', () => {
      const problems = listAutomationContentProblems(completeFields({ name: ' ' }));
      try {
        assertNoContentProblems({ problems });
        expect.unreachable();
      } catch (error) {
        expect(error).toBeInstanceOf(ValidationError);
        // The automation keeps its own top message (a broadcast passes its own, bug #44).
        expect(error).toMatchObject({ messageKey: 'errors:automationContentInvalid' });
        expect((error as ValidationError).errors?.[0]).toMatchObject({
          field: 'body.name',
          reason: 'missing',
        });
      }
    });
  });

  it('names the PRO parts and every feature-check part (AU4, AU34, AC-6.7)', () => {
    const fields = completeFields({
      is_public_reply_enabled: true,
      is_reply_like_person_enabled: true,
      public_reply_texts: ['A', 'B', 'C'],
      steps: {
        ...completeFields().steps,
        email: { on: true, wordings: ['Your email?'] },
        messages: [
          { kind: 'cards', wait_minutes: 0, cards: [{ title: 'T', subtitle: 'S' }] },
          { kind: 'file', wait_minutes: 0, upload_id: generatePublicId('upload') },
        ],
      },
    });
    expect(listAutomationProFeatures(fields)).toEqual([
      'email_ask',
      'reply_like_person',
      'multiple_public_reply_lines',
    ]);
    expect(listAutomationFeatureParts(fields)).toMatchObject({
      triggerType: 'comment',
      steps: ['messages', 'hello', 'email', 'public_reply'],
      messageKinds: ['cards', 'file'],
    });
    expect(listAutomationUploads(fields.steps)).toHaveLength(1);
  });

  describe('the no_reply condition (feat-automation-messages AM5, AMC4, AMC6)', () => {
    const withMessages = (messages: NonNullable<AutomationSteps['messages']>) =>
      completeFields({ steps: { ...completeFields().steps, messages } });
    const saveSteps = (condition: unknown) =>
      validateCreateAutomation({
        name: 'Guide',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        trigger_type: 'comment',
        steps: { messages: [{ kind: 'text', wait_minutes: 0, text: 'Hi', condition }] },
      });

    it('saves always and no_reply, and refuses any other condition', () => {
      expect(saveSteps('no_reply').steps?.messages?.[0]?.condition).toBe('no_reply');
      expect(saveSteps('always').steps?.messages?.[0]?.condition).toBe('always');
      expect(() => saveSteps('sometimes')).toThrow(ValidationError);
    });

    it('passes no_reply on a later message', () => {
      expect(
        problemsOf(
          withMessages([
            { kind: 'text', wait_minutes: 0, text: 'First' },
            { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
          ]),
        ),
      ).toEqual([]);
    });

    it('refuses no_reply on the first message (no_reply_first)', () => {
      expect(
        problemsOf(
          withMessages([
            { kind: 'text', wait_minutes: 0, condition: 'no_reply', text: 'First' },
            { kind: 'text', wait_minutes: 0, text: 'Second' },
          ]),
        ),
      ).toContain('steps.messages.0.condition: no_reply_first');
    });
  });

  it('names the card_images feature part for a card picture, top-level or in a version (AM11, M-D11)', () => {
    const withMessages = (messages: NonNullable<AutomationSteps['messages']>) =>
      completeFields({ steps: { ...completeFields().steps, messages } });
    const picture = generatePublicId('upload');
    expect(
      listAutomationFeatureParts(
        withMessages([{ kind: 'cards', wait_minutes: 0, cards: [{ title: 'T' }] }]),
      ).features,
    ).not.toContain('card_images');
    expect(
      listAutomationFeatureParts(
        withMessages([
          { kind: 'cards', wait_minutes: 0, cards: [{ title: 'T', image_upload_id: picture }] },
        ]),
      ).features,
    ).toContain('card_images');
    const versioned = withMessages([
      {
        kind: 'cards',
        wait_minutes: 0,
        versions: [
          { cards: [{ title: 'A' }] },
          { cards: [{ title: 'B', image_upload_id: picture }] },
        ],
      },
    ]);
    expect(listAutomationFeatureParts(versioned).features).toContain('card_images');
    // Not a PRO part: no plan switch, only Meta's test (the untested list).
    expect(listAutomationProFeatures(versioned)).not.toContain('card_images');
    // A text's picture is not a card picture.
    expect(
      listAutomationFeatureParts(
        withMessages([{ kind: 'text', wait_minutes: 0, text: 'Hi', image_upload_id: picture }]),
      ).features,
    ).not.toContain('card_images');
  });

  describe('message versions (feat-automation-messages AM4, AM7, M-D18)', () => {
    const withMessages = (messages: NonNullable<AutomationSteps['messages']>) =>
      completeFields({ steps: { ...completeFields().steps, messages } });

    it('passes a message with 3 complete versions and names the PRO part', () => {
      const fields = withMessages([
        {
          kind: 'text',
          wait_minutes: 0,
          versions: [{ text: 'One' }, { text: 'Two' }, { text: 'Three' }],
        },
      ]);
      expect(problemsOf(fields)).toEqual([]);
      expect(listAutomationProFeatures(fields)).toContain('message_versions');
    });

    it('one version is not a PRO part', () => {
      const fields = withMessages([{ kind: 'text', wait_minutes: 0, versions: [{ text: 'One' }] }]);
      expect(listAutomationProFeatures(fields)).not.toContain('message_versions');
    });

    it('refuses versions beside a body, 0 or 4 versions, and checks each version at its own path', () => {
      expect(
        problemsOf(
          withMessages([
            { kind: 'text', wait_minutes: 0, text: 'Hi', versions: [{ text: 'One' }] },
          ]),
        ),
      ).toContain('steps.messages.0: versions_and_body');
      expect(problemsOf(withMessages([{ kind: 'text', wait_minutes: 0, versions: [] }]))).toContain(
        'steps.messages.0.versions: count',
      );
      expect(
        problemsOf(
          withMessages([
            { kind: 'text', wait_minutes: 0, versions: Array(4).fill({ text: 'One' }) },
          ]),
        ),
      ).toContain('steps.messages.0.versions: count');
      expect(
        problemsOf(
          withMessages([
            { kind: 'quick_replies', wait_minutes: 0, versions: [{ text: 'Pick', replies: [] }] },
          ]),
        ).some((problem) => problem.startsWith('steps.messages.0.versions.0.')),
      ).toBe(true);
    });

    it("lists every version's file at its own path", () => {
      const first = generatePublicId('upload');
      const second = generatePublicId('upload');
      const fields = withMessages([
        {
          kind: 'image',
          wait_minutes: 0,
          versions: [{ upload_id: first }, { upload_id: second }],
        },
      ]);
      expect(listAutomationUploads(fields.steps).map((upload) => upload.uploadPublicId)).toEqual([
        first,
        second,
      ]);
    });
  });

  describe('the hello wait (feat-automation-messages AM6, M-D10)', () => {
    const helloWith = (wait: unknown) => ({
      on: true,
      versions: [{ text: 'Hi {name}!', buttons: [{ title: 'Send it', action: 'next' }] }],
      wait,
    });

    it.each(['now', 'human', 'slow'])('keeps `steps.hello.wait: %s` on save', (wait) => {
      const changes = validateCreateAutomation({
        name: 'Guide',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        trigger_type: 'comment',
        steps: { hello: helloWith(wait) },
      });
      expect(changes.steps?.hello?.wait).toBe(wait);
    });

    it('refuses a wait outside the list with a 400', () => {
      expect(() =>
        validateCreateAutomation({
          name: 'Guide',
          channel_account_id: CHANNEL_ACCOUNT_ID,
          trigger_type: 'comment',
          steps: { hello: helloWith('later') },
        }),
      ).toThrow(ValidationError);
    });

    it('a hello with a wait, or with none, passes the go-live content checks (K4)', () => {
      const slow = completeFields({
        steps: {
          ...completeFields().steps,
          hello: { ...completeFields().steps.hello!, wait: 'slow' },
        },
      });
      expect(problemsOf(slow)).toEqual([]);
      expect(problemsOf(completeFields())).toEqual([]);
    });
  });

  it('a free ref code keeps its base and adds a tail within 64 characters (AU15)', () => {
    const code = generateAutomationRefCode('x'.repeat(64));
    expect(code).toMatch(/^x{59}-[A-Za-z0-9]{4}$/);
    expect(generateAutomationRefCode(null)).toMatch(/^link-[A-Za-z0-9]{4}$/);
  });
});

describe('isStarterQuestionSyncNeeded (fix-starter-question-resync B-04)', () => {
  const messageTypes = (
    Object.keys(AUTOMATION_TRIGGER_TYPE_GROUPS) as AutomationTriggerType[]
  ).filter((type) => AUTOMATION_TRIGGER_TYPE_GROUPS[type] === 'message');
  const otherMessageTypes = messageTypes.filter((type) => type !== 'starter_question');
  const questions = ['Price?', 'Shipping?'];

  /** A stored/merged pair: the questions travel with the merge unless `mergedQuestions` says otherwise. */
  function pair({
    from,
    to,
    storedQuestions = questions,
    mergedQuestions = storedQuestions,
  }: {
    from: AutomationTriggerType;
    to: AutomationTriggerType;
    storedQuestions?: string[];
    mergedQuestions?: string[];
  }) {
    return {
      stored: completeFields({ trigger_type: from, starter_questions: storedQuestions }),
      merged: completeFields({ trigger_type: to, starter_questions: mergedQuestions }),
    };
  }

  it('covers the six ways to start of the message group', () => {
    expect(messageTypes).toHaveLength(6);
    expect(otherMessageTypes).toEqual(
      expect.arrayContaining([
        'dm_keyword',
        'first_message',
        'shared_post',
        'ref_link',
        'default_reply',
      ]),
    );
  });

  it.each(otherMessageTypes)(
    'syncs when a starter-question automation moves to %s (AC-1)',
    (to) => {
      expect(isStarterQuestionSyncNeeded(pair({ from: 'starter_question', to }))).toBe(true);
    },
  );

  it.each(otherMessageTypes)(
    'syncs when %s moves back to starter_question with its stored questions (AC-1)',
    (from) => {
      expect(isStarterQuestionSyncNeeded(pair({ from, to: 'starter_question' }))).toBe(true);
    },
  );

  it.each(otherMessageTypes)(
    'syncs when %s moves to starter_question with new questions (AC-1)',
    (from) => {
      expect(
        isStarterQuestionSyncNeeded(
          pair({ from, to: 'starter_question', storedQuestions: [], mergedQuestions: questions }),
        ),
      ).toBe(true);
    },
  );

  it('syncs a starter-question save only when its questions changed (AC-2)', () => {
    const from = 'starter_question';
    const to = 'starter_question';
    expect(isStarterQuestionSyncNeeded(pair({ from, to, mergedQuestions: ['Price?'] }))).toBe(true);
    expect(
      isStarterQuestionSyncNeeded(pair({ from, to, mergedQuestions: ['Shipping?', 'Price?'] })),
    ).toBe(true);
    expect(isStarterQuestionSyncNeeded(pair({ from, to }))).toBe(false);
  });

  it('never syncs between two ways to start that are not starter_question (AC-2)', () => {
    for (const from of otherMessageTypes) {
      for (const to of otherMessageTypes) {
        expect(isStarterQuestionSyncNeeded(pair({ from, to }))).toBe(false);
        expect(isStarterQuestionSyncNeeded(pair({ from, to, mergedQuestions: ['New?'] }))).toBe(
          false,
        );
      }
    }
  });
});

describe('keyword match modes on save and go-live (feat-automation-triggers AT4, T-D14, T-D28)', () => {
  const create = (changes: Record<string, unknown>) =>
    mergeAutomationForCreate({
      changes: {
        name: 'Guide',
        trigger_type: 'comment',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        ...changes,
      } as Parameters<typeof mergeAutomationForCreate>[0]['changes'],
      isReplyLikePersonDefault: false,
    });

  it('route 28/30 bodies accept the four modes and the active dates; refuse other values', () => {
    const parsed = validateCreateAutomation({
      name: 'Guide',
      channel_account_id: CHANNEL_ACCOUNT_ID,
      trigger_type: 'comment',
      keyword_match: 'exact',
      active_starts_at: '2026-12-10T09:00:00+05:30',
      active_ends_at: null,
    });
    expect(parsed.keyword_match).toBe('exact');
    expect(parsed.active_starts_at).toEqual(new Date('2026-12-10T03:30:00.000Z'));
    expect(parsed.active_ends_at).toBeNull();
    expect(() => validateUpdateAutomation({ keyword_match: 'fuzzy' })).toThrow(ValidationError);
    expect(() => validateUpdateAutomation({ active_ends_at: '2026-12-10' })).toThrow(
      ValidationError,
    );
  });

  it('a create that leaves the mode out: any without keywords on a comment, contains otherwise', () => {
    expect(create({}).keyword_match).toBe('any');
    expect(create({ keywords: ['price'] }).keyword_match).toBe('contains');
    expect(create({ trigger_type: 'dm_keyword' }).keyword_match).toBe('contains');
    expect(create({ keyword_match: 'similar', keywords: ['guide'] }).keyword_match).toBe('similar');
    // No keywords on a comment is "any" whatever the body says (T-D28).
    expect(create({ keyword_match: 'exact' }).keyword_match).toBe('any');
    expect(create({}).active_starts_at).toBeNull();
  });

  it('an edit that changes the keywords but leaves the mode out infers it; else the stored mode stays', () => {
    const stored = completeFields({ keywords: [], keyword_match: 'any' });
    expect(
      mergeAutomationForUpdate({ stored, changes: { keywords: ['price'] } }).keyword_match,
    ).toBe('contains');
    const exact = completeFields({ keywords: ['price'], keyword_match: 'exact' });
    expect(
      mergeAutomationForUpdate({ stored: exact, changes: { keywords: [] } }).keyword_match,
    ).toBe('any');
    expect(
      mergeAutomationForUpdate({ stored: exact, changes: { keywords: ['cost'] } }).keyword_match,
    ).toBe('exact');
    expect(
      mergeAutomationForUpdate({ stored: exact, changes: { name: 'New' } }).keyword_match,
    ).toBe('exact');
  });

  it('go-live: a keyword DM needs a keyword unless any; "also start from" always does', () => {
    expect(
      problemsOf(
        completeFields({ trigger_type: 'dm_keyword', keyword_match: 'contains', keywords: [] }),
      ),
    ).toContain('keywords: missing');
    expect(problemsOf(completeFields({ keyword_match: 'contains', keywords: [] }))).not.toContain(
      'keywords: missing',
    );
    expect(problemsOf(completeFields({ keyword_match: 'any', keywords: [] }))).not.toContain(
      'keywords: missing',
    );
    expect(
      problemsOf(
        completeFields({ trigger_type: 'dm_keyword', keyword_match: 'any', keywords: [] }),
      ),
    ).not.toContain('keywords: missing');
    expect(
      problemsOf(
        completeFields({ keyword_match: 'any', keywords: [], also_start_from: ['story_reply'] }),
      ),
    ).toContain('keywords: missing');
  });
});

describe('the window checks (feat-automation-triggers AT6, T-D17)', () => {
  const NOW = new Date('2026-12-10T12:00:00.000Z');
  const HOUR = 60 * 60 * 1000;
  const at = (hours: number) => new Date(NOW.getTime() + hours * HOUR);
  const reasons = (fields: Partial<AutomationWritableFields>) =>
    listAutomationWindowProblems({ fields: completeFields(fields), now: NOW }).map(
      (item) => `${item.field}: ${item.reason}`,
    );

  it('the active window: order, at least 1 hour, not ended; a start alone or a future end is fine', () => {
    expect(reasons({ active_starts_at: at(2), active_ends_at: at(1) })).toEqual([
      'active_ends_at: window_order',
    ]);
    expect(reasons({ active_starts_at: at(1), active_ends_at: at(1.5) })).toEqual([
      'active_ends_at: window_too_short',
    ]);
    expect(reasons({ active_starts_at: at(-5), active_ends_at: at(0) })).toEqual([
      'active_ends_at: window_ended',
    ]);
    expect(reasons({ active_starts_at: at(-5) })).toEqual([]);
    expect(reasons({ active_starts_at: at(1), active_ends_at: at(2) })).toEqual([]);
  });

  it('"posts between" gets the same three checks; another scope ignores its dates', () => {
    expect(
      reasons({ target_scope: 'between', target_starts_at: at(-48), target_ends_at: at(-24) }),
    ).toEqual(['target_ends_at: window_ended']);
    expect(
      reasons({ target_scope: 'between', target_starts_at: at(1), target_ends_at: at(1.25) }),
    ).toEqual(['target_ends_at: window_too_short']);
    expect(
      reasons({ target_scope: 'any', target_starts_at: at(-48), target_ends_at: at(-24) }),
    ).toEqual([]);
  });

  it('go-live lists them with the other content problems', () => {
    expect(
      problemsOf(completeFields({ active_starts_at: new Date(0), active_ends_at: new Date(1000) })),
    ).toContain('active_ends_at: window_too_short');
  });
});

describe('an end date before its start, on every save (AUTO-11, #53)', () => {
  const START = new Date('2030-01-01T00:00:00.000Z');
  const EARLIER = new Date('2029-01-01T00:00:00.000Z');
  const LATER = new Date('2030-01-02T00:00:00.000Z');
  const reasons = (fields: Partial<AutomationWritableFields>) =>
    listAutomationDateOrderProblems(completeFields(fields)).map(
      (item) => `${item.field}: ${item.reason}`,
    );

  it('names the end field of a pair whose end is before or equal to its start, whatever the scope', () => {
    expect(reasons({ active_starts_at: START, active_ends_at: EARLIER })).toEqual([
      'active_ends_at: window_order',
    ]);
    expect(reasons({ active_starts_at: START, active_ends_at: START })).toEqual([
      'active_ends_at: window_order',
    ]);
    expect(
      reasons({ target_scope: 'between', target_starts_at: START, target_ends_at: EARLIER }),
    ).toEqual(['target_ends_at: window_order']);
    // The database rule holds whatever the scope, so the check does too.
    expect(
      reasons({ target_scope: 'any', target_starts_at: START, target_ends_at: EARLIER }),
    ).toEqual(['target_ends_at: window_order']);
  });

  it('a missing end or start, or an end after the start, is fine — the past included', () => {
    expect(reasons({ active_starts_at: START, active_ends_at: null })).toEqual([]);
    expect(reasons({ active_starts_at: null, active_ends_at: EARLIER })).toEqual([]);
    expect(reasons({ target_starts_at: null, target_ends_at: EARLIER })).toEqual([]);
    expect(reasons({ active_starts_at: START, active_ends_at: LATER })).toEqual([]);
    expect(reasons({ active_starts_at: EARLIER, active_ends_at: START })).toEqual([]);
  });

  it('throws one 400 listing both bad end fields with the window_order message', () => {
    let thrown: unknown;
    try {
      assertAutomationDatesInOrder(
        completeFields({
          active_starts_at: START,
          active_ends_at: EARLIER,
          target_scope: 'between',
          target_starts_at: START,
          target_ends_at: START,
        }),
      );
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(ValidationError);
    expect(thrown).toMatchObject({
      statusCode: 400,
      messageKey: 'errors:automationProblems.window_order',
      errors: [
        {
          field: 'active_ends_at',
          reason: 'window_order',
          messageKey: 'errors:automationProblems.window_order',
        },
        {
          field: 'target_ends_at',
          reason: 'window_order',
          messageKey: 'errors:automationProblems.window_order',
        },
      ],
    });
    expect(() =>
      assertAutomationDatesInOrder(
        completeFields({ active_starts_at: START, active_ends_at: LATER }),
      ),
    ).not.toThrow();
  });
});

describe('"from this post on" at go-live (feat-automation-triggers AT7, T-D19)', () => {
  it('needs the picked post, and the post stored (its time saved)', () => {
    expect(problemsOf(completeFields({ target_scope: 'from_post' }))).toContain(
      'target_instagram_media_id: missing',
    );
    expect(
      problemsOf(
        completeFields({
          target_scope: 'from_post',
          target_instagram_media_id: '17900000000000001',
        }),
      ),
    ).toContain('target_instagram_media_id: target_post_not_found');
    expect(
      problemsOf(
        completeFields({
          target_scope: 'from_post',
          target_instagram_media_id: '17900000000000001',
          target_starts_at: new Date('2026-12-01T00:00:00.000Z'),
        }),
      ),
    ).not.toContain('target_instagram_media_id: target_post_not_found');
    expect(
      problemsOf(
        completeFields({ trigger_type: 'dm_keyword', keywords: ['x'], target_scope: 'from_post' }),
      ),
    ).toContain('target_scope: target_scope_not_allowed');
  });
});

describe('the post a "specific" target must find stored (fix-lane-two D16, #51)', () => {
  it("is a post or reel target's media id — never another scope, an empty one or a story", () => {
    const post = '17900000000000001';
    expect(
      specificTargetPostMediaId(
        completeFields({ target_scope: 'specific', target_instagram_media_id: post }),
      ),
    ).toBe(post);
    expect(
      specificTargetPostMediaId(
        completeFields({
          trigger_type: 'shared_post',
          target_scope: 'specific',
          target_instagram_media_id: post,
        }),
      ),
    ).toBe(post);
    expect(specificTargetPostMediaId(completeFields({ target_scope: 'specific' }))).toBeNull();
    expect(
      specificTargetPostMediaId(
        completeFields({ target_scope: 'from_post', target_instagram_media_id: post }),
      ),
    ).toBeNull();
    // A story lives 24 hours and is not kept as a post: its id is never looked up.
    expect(
      specificTargetPostMediaId(
        completeFields({
          trigger_type: 'story_reply',
          target_scope: 'specific',
          target_instagram_story_id: '17800000000000001',
        }),
      ),
    ).toBeNull();
  });

  it("answers from_post's own problem", () => {
    expect(targetPostNotFoundProblem()).toEqual({
      field: 'target_instagram_media_id',
      reason: 'target_post_not_found',
      messageKey: 'errors:automationProblems.target_post_not_found',
    });
  });
});

describe('any ad (feat-automation-triggers AT8)', () => {
  it('an ad comment or ad message automation may go live without an ad', () => {
    expect(problemsOf(completeFields({ trigger_type: 'ad_comment', ad_id: null }))).not.toContain(
      'ad_id: missing',
    );
    expect(
      problemsOf(completeFields({ trigger_type: 'ad_message', ad_id: null, keywords: [] })),
    ).not.toContain('ad_id: missing');
  });
});

describe('Live scopes and the Live timing rule (feat-automation-messages AM9, AM10, M-D24)', () => {
  const createLive = (changes: Record<string, unknown> = {}) =>
    mergeAutomationForCreate({
      changes: {
        name: 'Live',
        trigger_type: 'live_comment',
        channel_account_id: CHANNEL_ACCOUNT_ID,
        ...changes,
      } as Parameters<typeof mergeAutomationForCreate>[0]['changes'],
      isReplyLikePersonDefault: false,
    });

  it('a Live comment created without a scope (or with `any`) gets any_live; next_live is kept; other ways keep `any`', () => {
    expect(createLive().target_scope).toBe('any_live');
    expect(createLive({ target_scope: 'any' }).target_scope).toBe('any_live');
    expect(createLive({ target_scope: 'next_live' }).target_scope).toBe('next_live');
    expect(
      mergeAutomationForCreate({
        changes: { name: 'Guide', trigger_type: 'comment', channel_account_id: CHANNEL_ACCOUNT_ID },
        isReplyLikePersonDefault: false,
      }).target_scope,
    ).toBe('any');
  });

  it("an edit reads a stored Live comment's `any` as any_live, and a move off a Live comment reads any_live as `any`", () => {
    const storedLive = completeFields({ trigger_type: 'live_comment', target_scope: 'any' });
    expect(mergeAutomationForUpdate({ stored: storedLive, changes: {} }).target_scope).toBe(
      'any_live',
    );
    const anyLive = completeFields({ trigger_type: 'live_comment', target_scope: 'any_live' });
    expect(
      mergeAutomationForUpdate({ stored: anyLive, changes: { trigger_type: 'comment' } })
        .target_scope,
    ).toBe('any');
    expect(
      mergeAutomationForUpdate({ stored: anyLive, changes: { target_scope: 'next_live' } })
        .target_scope,
    ).toBe('next_live');
  });

  it('go-live allows any_live and next_live on a Live comment only', () => {
    for (const targetScope of ['any_live', 'next_live'] as const) {
      expect(
        problemsOf(completeFields({ trigger_type: 'live_comment', target_scope: targetScope })),
      ).toEqual([]);
      expect(problemsOf(completeFields({ target_scope: targetScope }))).toContain(
        'target_scope: target_scope_not_allowed',
      );
    }
  });

  it('refuses live_wait_not_allowed when a Live comment hello waits', () => {
    const helloWith = (wait: string | undefined) =>
      completeFields({
        trigger_type: 'live_comment',
        target_scope: 'any_live',
        steps: {
          hello: {
            on: true,
            ...(wait === undefined ? {} : { wait }),
            versions: [{ text: 'Hi {name}!', buttons: [{ title: 'Send it', action: 'next' }] }],
          } as AutomationSteps['hello'],
          messages: [{ kind: 'text', wait_minutes: 5, text: 'Here is your guide' }],
        },
      });
    expect(problemsOf(helloWith('human'))).toContain('steps.hello.wait: live_wait_not_allowed');
    expect(problemsOf(helloWith('now'))).not.toContain('steps.hello.wait: live_wait_not_allowed');
    expect(problemsOf(helloWith(undefined))).toEqual([]);
  });

  it('refuses live_wait_not_allowed when, with no hello or ask, the first message waits', () => {
    const firstWaiting = (waitMinutes: number, steps: Partial<AutomationSteps> = {}) =>
      completeFields({
        trigger_type: 'live_comment',
        target_scope: 'any_live',
        steps: { messages: [{ kind: 'text', wait_minutes: waitMinutes, text: 'Hi' }], ...steps },
      });
    expect(problemsOf(firstWaiting(5))).toContain(
      'steps.messages.0.wait_minutes: live_wait_not_allowed',
    );
    expect(problemsOf(firstWaiting(0))).toEqual([]);
    expect(
      problemsOf(firstWaiting(5, { email: { on: true, wordings: ['Your email?'] } })),
    ).not.toContain('steps.messages.0.wait_minutes: live_wait_not_allowed');
    // A post comment's first message may wait.
    expect(
      problemsOf(
        completeFields({
          steps: { messages: [{ kind: 'text', wait_minutes: 5, text: 'Hi' }] },
        }),
      ),
    ).not.toContain('steps.messages.0.wait_minutes: live_wait_not_allowed');
  });
});

describe('the target ids a scope uses (fix-automation-delivery-and-builder #17, C1)', () => {
  const POST = '17900000000000001';
  const STORY = '17800000000000001';
  const LEFTOVERS = { target_instagram_media_id: POST, target_instagram_story_id: STORY };
  const NONE = { target_instagram_media_id: null, target_instagram_story_id: null };
  const POST_ONLY = { ...NONE, target_instagram_media_id: POST };
  const STORY_ONLY = { ...NONE, target_instagram_story_id: STORY };
  /** Each way to start and scope, and what a save keeps of a leftover post and story id. */
  const KEPT = [
    ['comment', 'any', NONE],
    ['comment', 'between', NONE],
    ['comment', 'next', NONE],
    ['comment', 'specific', POST_ONLY],
    ['comment', 'from_post', POST_ONLY],
    ['shared_post', 'specific', POST_ONLY],
    ['story_reply', 'any', NONE],
    ['story_reply', 'between', NONE],
    ['story_reply', 'specific', STORY_ONLY],
    ['live_comment', 'any_live', NONE],
    ['live_comment', 'next_live', NONE],
    ['dm_keyword', 'any', NONE],
  ] as const;

  it.each(KEPT)('a create of %s on %s keeps only the id it uses', (triggerType, scope, kept) => {
    const created = mergeAutomationForCreate({
      changes: {
        name: 'Guide',
        trigger_type: triggerType,
        channel_account_id: CHANNEL_ACCOUNT_ID,
        target_scope: scope,
        ...LEFTOVERS,
      } as Parameters<typeof mergeAutomationForCreate>[0]['changes'],
      isReplyLikePersonDefault: false,
    });
    expect(created).toMatchObject({ target_scope: scope, ...kept });
  });

  it.each(KEPT)('an edit of %s to %s keeps only the id it uses', (triggerType, scope, kept) => {
    const stored = completeFields({ trigger_type: triggerType, ...LEFTOVERS });
    const merged = mergeAutomationForUpdate({ stored, changes: { target_scope: scope } });
    expect(merged).toMatchObject({ target_scope: scope, ...kept });
    // The same save again changes nothing more.
    expect(mergeAutomationForUpdate({ stored: merged, changes: { target_scope: scope } })).toEqual(
      merged,
    );
  });

  it('a "specific" one that moves from a post to a story reply forgets the post', () => {
    const stored = completeFields({ target_scope: 'specific', ...POST_ONLY });
    expect(
      mergeAutomationForUpdate({
        stored,
        changes: { trigger_type: 'story_reply', target_instagram_story_id: STORY },
      }),
    ).toMatchObject(STORY_ONLY);
  });
});
