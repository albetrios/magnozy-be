import { describe, expect, it } from 'vitest';
import {
  validateEmptyInstagramConversationActionBody,
  validateInstagramConversationChangesQuery,
  validateInstagramConversationCountsQuery,
  validateListInstagramConversationsQuery,
  validateMarkInstagramConversationReadBody,
  validateUpdateInstagramConversationBody,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.validator.js';
import { listInstagramConversationsQueryDto } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation.dto.js';

const NOW = new Date('2026-11-27T09:00:00.000Z');

/** The `errors[].field` values of a thrown validation error. */
function fieldsOf(run: () => unknown): string[] {
  try {
    run();
  } catch (error) {
    return ((error as { errors?: { field: string }[] }).errors ?? []).map((entry) => entry.field);
  }
  throw new Error('expected a validation error');
}

describe('instagram-conversation.validator', () => {
  describe('validateListInstagramConversationsQuery (route 155)', () => {
    it('reads the filters and turns the flags into booleans', () => {
      expect(
        validateListInstagramConversationsQuery({
          state: 'open',
          assignee: 'me',
          is_unread: 'true',
          is_window_closing: 'false',
          tag: 'vip',
          q: 'ja',
          limit: '10',
        }),
      ).toMatchObject({
        state: 'open',
        assignee: 'me',
        isUnread: true,
        isWindowClosing: false,
        tag: 'vip',
        q: 'ja',
        limit: 10,
      });
    });

    it('takes a member id as assignee and refuses anything else', () => {
      expect(
        validateListInstagramConversationsQuery({ assignee: 'mem_abcdefghij0123456789k' }).assignee,
      ).toBe('mem_abcdefghij0123456789k');
      expect(
        fieldsOf(() => validateListInstagramConversationsQuery({ assignee: 'usr_x' })),
      ).toEqual(['assignee']);
    });

    it('drops one leading @ from q after the 2–64 check — "@" alone is still too short (fix-lane-nine-edge-cases C2)', () => {
      expect(validateListInstagramConversationsQuery({ q: '@ana' }).q).toBe('ana');
      expect(validateListInstagramConversationsQuery({ q: ' @ja ' }).q).toBe('ja');
      expect(validateListInstagramConversationsQuery({ q: '@a' }).q).toBe('a');
      expect(validateListInstagramConversationsQuery({ q: 'ana@shop' }).q).toBe('ana@shop');
      expect(fieldsOf(() => validateListInstagramConversationsQuery({ q: '@' }))).toEqual(['q']);
    });

    it('trims the spaces a leading @ leaves — "@ ana" searches "ana", "@ " is still too short (fix-lane-nine-edge-cases C2, #65)', () => {
      expect(validateListInstagramConversationsQuery({ q: '@ ana' }).q).toBe('ana');
      expect(validateListInstagramConversationsQuery({ q: '@\t ana_shop' }).q).toBe('ana_shop');
      expect(fieldsOf(() => validateListInstagramConversationsQuery({ q: '@ ' }))).toEqual(['q']);
    });

    it('reads q the same when the route has already parsed it — "@q" is checked once, as typed (fix-partly-fixed-bugs IC1, bug 65)', () => {
      // Fastify parses the query with the route's schema, then the controller validates the result.
      const twice = (q: string) =>
        validateListInstagramConversationsQuery(listInstagramConversationsQueryDto.parse({ q })).q;
      expect(twice('@q')).toBe('q');
      expect(twice('@ q')).toBe('q');
      expect(twice('@ana')).toBe('ana');
      expect(twice('ana')).toBe('ana');
      expect(() => listInstagramConversationsQueryDto.parse({ q: '@' })).toThrow();
    });

    it('refuses a q outside 2–64, a bad state and an unknown parameter', () => {
      expect(fieldsOf(() => validateListInstagramConversationsQuery({ q: 'j' }))).toEqual(['q']);
      expect(
        fieldsOf(() => validateListInstagramConversationsQuery({ q: 'j'.repeat(65) })),
      ).toEqual(['q']);
      expect(
        fieldsOf(() => validateListInstagramConversationsQuery({ state: 'archived' })),
      ).toEqual(['state']);
      expect(() => validateListInstagramConversationsQuery({ sort: 'name' })).toThrow();
    });
  });

  describe('validateInstagramConversationCountsQuery (route 156, feat-launch-ui-api-gaps 8-D3)', () => {
    it('takes no filter, or one channel account id', () => {
      expect(validateInstagramConversationCountsQuery({})).toEqual({
        channelAccountPublicId: undefined,
      });
      expect(
        validateInstagramConversationCountsQuery({
          channel_account_id: 'cha_abcdefghij0123456789k',
        }),
      ).toEqual({ channelAccountPublicId: 'cha_abcdefghij0123456789k' });
    });

    it('refuses an id that is not a cha_… on channel_account_id (8-E3) and an unknown parameter', () => {
      for (const channelAccountId of ['igcv_abcdefghij0123456789k', 'cha_short', '']) {
        expect(
          fieldsOf(() =>
            validateInstagramConversationCountsQuery({ channel_account_id: channelAccountId }),
          ),
          channelAccountId,
        ).toEqual(['channel_account_id']);
      }
      expect(() => validateInstagramConversationCountsQuery({ state: 'open' })).toThrow();
    });
  });

  it('requires since on route 157', () => {
    expect(validateInstagramConversationChangesQuery({ since: 'abc' })).toEqual({ since: 'abc' });
    expect(fieldsOf(() => validateInstagramConversationChangesQuery({}))).toEqual(['since']);
  });

  describe('validateUpdateInstagramConversationBody (route 159)', () => {
    it('reads a state, a member, a snooze within 30 days and expected_updated_at', () => {
      expect(
        validateUpdateInstagramConversationBody({
          data: {
            state: 'closed',
            taken_by_member_id: null,
            snoozed_until: '2026-11-28T09:00:00.000Z',
            expected_updated_at: '2026-11-27T08:00:00.000Z',
          },
          now: NOW,
        }),
      ).toEqual({
        state: 'closed',
        takenByMemberPublicId: null,
        snoozedUntil: new Date('2026-11-28T09:00:00.000Z'),
        expectedUpdatedAt: '2026-11-27T08:00:00.000Z',
      });
    });

    it('keeps null as a wake and undefined as unchanged', () => {
      expect(
        validateUpdateInstagramConversationBody({ data: { snoozed_until: null }, now: NOW })
          .snoozedUntil,
      ).toBeNull();
      expect(
        validateUpdateInstagramConversationBody({ data: { state: 'open' }, now: NOW }).snoozedUntil,
      ).toBeUndefined();
    });

    it('refuses a past or too-far snooze, an empty body and an unknown field', () => {
      for (const snoozedUntil of ['2026-11-27T08:59:59.000Z', '2026-12-27T09:00:01.000Z']) {
        expect(
          fieldsOf(() =>
            validateUpdateInstagramConversationBody({
              data: { snoozed_until: snoozedUntil },
              now: NOW,
            }),
          ),
        ).toEqual(['snoozed_until']);
      }
      expect(() => validateUpdateInstagramConversationBody({ data: {}, now: NOW })).toThrow();
      expect(() =>
        validateUpdateInstagramConversationBody({ data: { note: 'x' }, now: NOW }),
      ).toThrow();
    });
  });

  it('reads route 162’s optional message id and the empty action bodies (take, release, unread)', () => {
    expect(validateMarkInstagramConversationReadBody(undefined)).toEqual({
      upToMessagePublicId: undefined,
    });
    expect(
      validateMarkInstagramConversationReadBody({ up_to_message_id: 'igcm_abcdefghij0123456789k' }),
    ).toEqual({ upToMessagePublicId: 'igcm_abcdefghij0123456789k' });
    expect(
      fieldsOf(() => validateMarkInstagramConversationReadBody({ up_to_message_id: 'igcv_x' })),
    ).toEqual(['up_to_message_id']);
    expect(() => validateEmptyInstagramConversationActionBody(undefined)).not.toThrow();
    expect(() => validateEmptyInstagramConversationActionBody({})).not.toThrow();
    expect(() => validateEmptyInstagramConversationActionBody({ force: true })).toThrow();
  });
});
