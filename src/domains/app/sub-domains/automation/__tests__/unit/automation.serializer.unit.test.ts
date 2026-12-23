import { describe, expect, it } from 'vitest';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  buildAutomationLinkUrl,
  serializeAutomation,
  serializeAutomationListRow,
  serializeAutomationSuggestions,
} from '@/domains/app/sub-domains/automation/automation.serializer.js';
import {
  sumAutomationCounts,
  sumAutomationListTotals,
} from '@/domains/app/sub-domains/automation/automation-count.service.js';
import { AUTOMATION_TRIGGER_TYPES } from '@/domains/app/sub-domains/automation/automation.constants.js';
import type { AutomationCountRow } from '@/domains/app/sub-domains/automation/automation-count.repository.js';
import type { AutomationSteps } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';

const CREATED_AT = new Date('2026-11-24T08:00:00.000Z');

/** One stored automation row as the serializer reads it. */
function row(overrides: Record<string, unknown> = {}) {
  return {
    public_id: generatePublicId('automation'),
    channel: 'instagram',
    name: 'Guide',
    status: 'live',
    trigger_type: 'ref_link',
    also_start_from: [],
    target_scope: 'any',
    target_instagram_media_id: null,
    target_instagram_story_id: null,
    target_starts_at: null,
    target_ends_at: null,
    next_post_status: null,
    next_post_linked_at: null,
    keywords: [],
    keyword_match: 'contains',
    active_starts_at: null,
    active_ends_at: null,
    ref_code: 'spring-event',
    starter_questions: [],
    ad_id: null,
    trigger_tag: null,
    mention_sources: ['caption', 'comment'],
    default_reply_mode: null,
    is_public_reply_enabled: false,
    public_reply_texts: [],
    is_public_reply_mention_enabled: true,
    is_reply_like_person_enabled: false,
    public_reply_hour_limit: null,
    is_hide_comment_after_direct_message_enabled: false,
    steps: { messages: [{ kind: 'text' as const, wait_minutes: 0, text: 'Hi' }] },
    stopped_reason: null,
    stopped_at: null,
    cancelled_before_at: null,
    last_triggered_at: null,
    published_at: new Date('2026-11-20T10:00:00.000Z'),
    health_status: null,
    health_reason: null,
    health_since: null,
    created_at: CREATED_AT,
    updated_at: CREATED_AT,
    ...overrides,
  };
}

/** One slot row of `app.automation_counts`. */
function slot(overrides: Partial<AutomationCountRow>): AutomationCountRow {
  return {
    id: 1,
    organization_id: 1,
    automation_id: 7,
    slot: 0,
    runs_started: 0,
    taps: 0,
    typed_answers: 0,
    followers_gained: 0,
    messages_sent: 0,
    runs_by_version: {},
    taps_by_version: {},
    typed_by_version: {},
    updated_at: CREATED_AT,
    ...overrides,
  };
}

describe('automation serializer and counts (feat-instagram-dm-sending § 4.A.6, AU19)', () => {
  it('sums the 16 slots into totals, % tapped and per-version numbers (D61, AC-6.2)', () => {
    const counts = sumAutomationCounts([
      slot({ slot: 0, runs_started: 600, taps: 250, runs_by_version: { 'hello.1': 600 } }),
      slot({
        slot: 9,
        runs_started: 400,
        taps: 200,
        typed_answers: 60,
        taps_by_version: { 'hello.1': 200 },
      }),
      slot({ automation_id: 8, runs_started: 3 }),
    ]).get(7);
    expect(counts).toEqual({
      runs_started: 1000,
      taps: 450,
      typed_answers: 60,
      tapped_percent: 51,
      by_version: { 'hello.1': { runs_started: 600, taps: 200, typed_answers: 0 } },
    });
  });

  it('shapes the Automation: public ids, the ref link, zero counts before a run, the PRO parts off', () => {
    const output = serializeAutomation({
      automation: row(),
      channel_account_public_id: 'cha_x',
      created_by_user_public_id: null,
      updated_by_user_public_id: null,
      counts: undefined,
      pro_parts_off: ['email_ask'],
      username: 'acme.shop',
    });
    expect(output).toMatchObject({
      channel_account_id: 'cha_x',
      link_url: 'https://ig.me/m/acme.shop?ref=spring-event',
      counts: { runs_started: 0, tapped_percent: null, by_version: {} },
      pro_parts_off: ['email_ask'],
      open_backfill: null,
      published_at: '2026-11-20T10:00:00.000Z',
      created_at: CREATED_AT.toISOString(),
    });
    expect(Object.keys(output)).not.toContain('organization_id');
  });

  it('answers a tag step saved before AL8 with `when: sent` (AC-10)', () => {
    const shape = (steps: AutomationSteps) =>
      serializeAutomation({
        automation: row({ steps }),
        channel_account_public_id: 'cha_x',
        created_by_user_public_id: null,
        updated_by_user_public_id: null,
        counts: undefined,
        pro_parts_off: [],
        username: null,
      }).steps;
    expect(shape({ messages: [], tags: { on: true, list: ['VIP'] } }).tags).toEqual({
      on: true,
      list: ['VIP'],
      when: 'sent',
    });
    expect(shape({ messages: [] }).tags).toBeUndefined();
  });

  it('gives no ref link to another way to start or without a username', () => {
    expect(
      buildAutomationLinkUrl({ triggerType: 'comment', refCode: 'x', username: 'a' }),
    ).toBeNull();
    expect(
      buildAutomationLinkUrl({ triggerType: 'ref_link', refCode: 'x', username: null }),
    ).toBeNull();
  });

  it('shapes the list row with its runs and % tapped (AU10)', () => {
    expect(
      serializeAutomationListRow({
        automation: listRow({ status: 'draft' }),
        channel_account_public_id: 'cha_x',
        counts: { runs_started: 10, taps: 4, typed_answers: 1, tapped_percent: 50, by_version: {} },
      }),
    ).toMatchObject({
      status: 'draft',
      runs_started: 10,
      tapped_percent: 50,
      updated_at: CREATED_AT.toISOString(),
    });
  });
});

/** A list row as route 27's query reads it: no `steps`, the summary columns (5-D2). */
function listRow(
  overrides: Parameters<typeof row>[0] & {
    summary_first_message?: string | null;
    summary_first_button_title?: string | null;
    summary_message_count?: number;
    summary_has_follow_step?: boolean;
  } = {},
) {
  const {
    summary_first_message = null,
    summary_first_button_title = null,
    summary_message_count = 0,
    summary_has_follow_step = false,
    ...rowOverrides
  } = overrides;
  const { steps: _steps, ...columns } = row(rowOverrides);
  return {
    ...columns,
    summary_first_message,
    summary_first_button_title,
    summary_message_count,
    summary_has_follow_step,
  };
}

describe('the list row summary (feat-launch-ui-api-remainder 5-D1, D15)', () => {
  it('carries the keywords as saved and the summary columns the query computed', () => {
    expect(
      serializeAutomationListRow({
        automation: listRow({
          keywords: ['price', 'link'],
          summary_first_message: 'Hi! Want the link?',
          summary_first_button_title: 'Send it',
          summary_message_count: 3,
          summary_has_follow_step: true,
        }),
        channel_account_public_id: 'cha_x',
        counts: undefined,
      }).summary,
    ).toEqual({
      keywords: ['price', 'link'],
      first_message: 'Hi! Want the link?',
      first_button_title: 'Send it',
      message_count: 3,
      has_follow_step: true,
    });
  });

  it('answers an empty draft as no keywords, no message, no button and 0', () => {
    expect(
      serializeAutomationListRow({
        automation: listRow({ keywords: [] }),
        channel_account_public_id: 'cha_x',
        counts: undefined,
      }).summary,
    ).toEqual({
      keywords: [],
      first_message: null,
      first_button_title: null,
      message_count: 0,
      has_follow_step: false,
    });
  });
});

describe('the list row post (fix-design-ditto BR1)', () => {
  it('carries the post or reel a one-post automation listens to, for its picture', () => {
    expect(
      serializeAutomationListRow({
        automation: listRow({ target_scope: 'specific', target_instagram_media_id: '17890001' }),
        channel_account_public_id: 'cha_x',
        counts: undefined,
      }).target_instagram_media_id,
    ).toBe('17890001');
  });

  it('answers null when it listens to any post', () => {
    expect(
      serializeAutomationListRow({
        automation: listRow({ target_scope: 'any', target_instagram_media_id: null }),
        channel_account_public_id: 'cha_x',
        counts: undefined,
      }).target_instagram_media_id,
    ).toBeNull();
  });
});

describe('the list row post scope (fix-partly-fixed-bugs AL1, bug 20)', () => {
  const scopeOf = (overrides: Parameters<typeof listRow>[0]) => {
    const { target_scope, target_starts_at, target_ends_at } = serializeAutomationListRow({
      automation: listRow(overrides),
      channel_account_public_id: 'cha_x',
      counts: undefined,
    });
    return { target_scope, target_starts_at, target_ends_at };
  };

  it('names a draft next-post automation next, with no dates', () => {
    expect(scopeOf({ trigger_type: 'comment', target_scope: 'next' })).toEqual({
      target_scope: 'next',
      target_starts_at: null,
      target_ends_at: null,
    });
  });

  it('keeps the go-live time of a live next-post automation, as the one-automation read does', () => {
    expect(
      scopeOf({
        trigger_type: 'comment',
        target_scope: 'next',
        status: 'live',
        target_starts_at: new Date('2026-12-20T09:00:00.000Z'),
      }),
    ).toEqual({
      target_scope: 'next',
      target_starts_at: '2026-12-20T09:00:00.000Z',
      target_ends_at: null,
    });
  });

  it('names a date-range automation between, with its start and end', () => {
    expect(
      scopeOf({
        trigger_type: 'comment',
        target_scope: 'between',
        target_starts_at: new Date('2026-12-01T00:00:00.000Z'),
        target_ends_at: new Date('2026-12-31T23:59:00.000Z'),
      }),
    ).toEqual({
      target_scope: 'between',
      target_starts_at: '2026-12-01T00:00:00.000Z',
      target_ends_at: '2026-12-31T23:59:00.000Z',
    });
  });

  it('names one post specific and any post any, as the one-automation read does', () => {
    expect(
      scopeOf({ trigger_type: 'comment', target_scope: 'specific', target_instagram_media_id: '1' })
        .target_scope,
    ).toBe('specific');
    expect(scopeOf({ trigger_type: 'comment', target_scope: 'any' }).target_scope).toBe('any');
  });

  it("reads a Live comment's stored any as any_live, as the one-automation read does", () => {
    expect(scopeOf({ trigger_type: 'live_comment', target_scope: 'any' }).target_scope).toBe(
      'any_live',
    );
  });
});

describe('the list row counts and the suggestions (feat-launch-ui-api-gaps § 12)', () => {
  it('A-9: sums followers_gained and messages_sent over the slots, per automation (12-D4)', () => {
    const totals = sumAutomationListTotals([
      slot({ slot: 0, followers_gained: 2, messages_sent: 40 }),
      slot({ slot: 11, followers_gained: 1, messages_sent: 5 }),
      slot({ automation_id: 8, messages_sent: 3 }),
    ]);
    expect(totals.get(7)).toEqual({ followersGained: 3, messagesSent: 45 });
    expect(totals.get(8)).toEqual({ followersGained: 0, messagesSent: 3 });
    expect(totals.get(9)).toBeUndefined();
  });

  it('A-9: the list row carries followers_count and messages_count — 0 and 0 before any (12-D4)', () => {
    const counts = {
      runs_started: 10,
      taps: 4,
      typed_answers: 1,
      tapped_percent: 50,
      by_version: {},
    };
    expect(
      serializeAutomationListRow({
        automation: listRow(),
        channel_account_public_id: 'cha_x',
        counts,
        totals: { followersGained: 4, messagesSent: 31 },
      }),
    ).toMatchObject({ runs_started: 10, followers_count: 4, messages_count: 31 });
    expect(
      serializeAutomationListRow({
        automation: listRow(),
        channel_account_public_id: 'cha_x',
        counts: undefined,
      }),
    ).toMatchObject({ followers_count: 0, messages_count: 0 });
  });

  it('keeps the two totals off the automation object (12-Q4)', () => {
    const automation = serializeAutomation({
      automation: row(),
      channel_account_public_id: 'cha_x',
      created_by_user_public_id: null,
      updated_by_user_public_id: null,
      counts: undefined,
      pro_parts_off: [],
      username: null,
    });
    expect(automation).not.toHaveProperty('followers_count');
    expect(automation).not.toHaveProperty('messages_count');
    expect(automation.counts).not.toHaveProperty('followers_gained');
  });

  it('A-17: suggests every trigger type with no live automation, in the list order (12-D5)', () => {
    const suggestions = serializeAutomationSuggestions(['comment', 'dm_keyword', 'comment']);
    expect(suggestions.map((suggestion) => suggestion.trigger_type)).toEqual(
      AUTOMATION_TRIGGER_TYPES.filter((type) => type !== 'comment' && type !== 'dm_keyword'),
    );
    expect(new Set(suggestions.map((suggestion) => suggestion.reason))).toEqual(
      new Set(['unused']),
    );
  });

  it('A-17: suggests all 16 with none live, none with all live, and ignores an unknown type', () => {
    expect(serializeAutomationSuggestions([])).toHaveLength(AUTOMATION_TRIGGER_TYPES.length);
    expect(serializeAutomationSuggestions([...AUTOMATION_TRIGGER_TYPES, 'retired_kind'])).toEqual(
      [],
    );
  });
});
