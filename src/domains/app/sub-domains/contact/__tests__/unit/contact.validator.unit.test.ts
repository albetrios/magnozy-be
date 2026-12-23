import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  contactTagKey,
  isStorableContactTagName,
  mergeContactTags,
  normalizeContactEmail,
  normalizeContactPhone,
  normalizeContactTag,
  readStoredContactFilter,
  spellContactTags,
  validateContactBulkActionBody,
  validateListContactTagsQuery,
  validateListContactsQuery,
  validateUpdateContactBody,
} from '@/domains/app/sub-domains/contact/contact.validator.js';
import {
  contactBulkActionBodyDto,
  updateContactBodyDto,
} from '@/domains/app/sub-domains/contact/contact.dto.js';
import { CONTACT_EMAIL_PATTERN } from '@/domains/app/sub-domains/contact/contact.constants.js';

/** "Write a tag name of 1 to 50 characters" — the message of a blank or too-long typed tag. */
const TAG_NAME_KEY = 'errors:validation.contactTagName';

/**
 * The contact sub-domain's pure rules (routes-final § 3.A.8, CT5, CT7, CT9, CT12): the list query,
 * route 20's and route 21's bodies, route 22's query, and the email, phone and tag rules the worker
 * operations apply before they write.
 */

const ACCOUNT_ID = 'cha_k7x9m2pqr4w8n1v3a1b2c';

/** The `errors[].field` values a refused input names. */
function refusedFieldsOf(validate: () => unknown): string[] {
  try {
    validate();
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return ((error as ValidationError).errors ?? []).map((item) => item.field);
  }
  throw new Error('expected the input to be refused');
}

/** The `errors[].field` values a refused list query names (the account always given). */
function refusedFields(query: Record<string, unknown>): string[] {
  return refusedFieldsOf(() =>
    validateListContactsQuery({ channel_account_id: ACCOUNT_ID, ...query }),
  );
}

/** The list query of one account. */
function listQuery(query: Record<string, unknown> = {}) {
  return validateListContactsQuery({ channel_account_id: ACCOUNT_ID, ...query });
}

describe('validateListContactsQuery (route 18)', () => {
  it('reads an account-only query as the defaults: 25 per page, no sort, order or filter', () => {
    expect(listQuery()).toEqual({
      limit: 25,
      after: undefined,
      q: undefined,
      sort: undefined,
      order: undefined,
      channelAccountPublicId: ACCOUNT_ID,
      tags: [],
      hasEmail: undefined,
      hasPhone: undefined,
      isFollowingAccount: undefined,
      firstSeenFrom: undefined,
      firstSeenTo: undefined,
      automationPublicId: undefined,
      isOptedOut: undefined,
      isAutomationsPaused: undefined,
      cameInVia: [],
      firstAutomationPublicId: undefined,
    });
  });

  it('refuses a query without the account, or with a malformed one (CT2, AC-5.1)', () => {
    expect(refusedFieldsOf(() => validateListContactsQuery({}))).toEqual(['channel_account_id']);
    expect(refusedFields({ channel_account_id: 'cha_short' })).toContain('channel_account_id');
    expect(refusedFields({ channel_account_id: 'con_k7x9m2pqr4w8n1v3a1b2c' })).toContain(
      'channel_account_id',
    );
  });

  it('reads every filter, sort and page parameter', () => {
    const query = listQuery({
      q: '  jordan lee ',
      sort: 'username',
      order: 'desc',
      limit: '100',
      after: 'cursor',
      tags: 'vip, giveaway ,vip',
      has_email: 'true',
      has_phone: 'false',
      is_following_account: 'false',
      is_opted_out: 'true',
      is_automations_paused: 'false',
      came_in_via: 'comment, dm_keyword',
      first_automation_id: 'aut_k7x9m2pqr4w8n1v3a1b2c',
      first_seen_from: '2026-11-01T00:00:00+05:30',
      first_seen_to: '2026-11-21T00:00:00Z',
    });
    expect(query).toEqual({
      limit: 100,
      after: 'cursor',
      q: 'jordan lee',
      sort: 'username',
      order: 'desc',
      channelAccountPublicId: ACCOUNT_ID,
      tags: ['vip', 'giveaway'],
      hasEmail: true,
      hasPhone: false,
      isFollowingAccount: false,
      firstSeenFrom: new Date('2026-10-31T18:30:00.000Z'),
      firstSeenTo: new Date('2026-11-21T00:00:00.000Z'),
      automationPublicId: undefined,
      isOptedOut: true,
      isAutomationsPaused: false,
      cameInVia: ['comment', 'dm_keyword'],
      firstAutomationPublicId: 'aut_k7x9m2pqr4w8n1v3a1b2c',
    });
  });

  it("reads conditions as its text, 2 to 4,000 characters; the tree is the service's (CT1)", () => {
    expect(listQuery({ conditions: '{}' }).conditionsText).toBe('{}');
    expect(listQuery({ conditions: 'x'.repeat(4000) }).conditionsText).toHaveLength(4000);
    expect(listQuery().conditionsText).toBeUndefined();
    expect(refusedFields({ conditions: 'x' })).toEqual(['conditions']);
    expect(refusedFields({ conditions: 'x'.repeat(4001) })).toEqual(['conditions']);
  });

  it.each(['last_message_received_at', 'first_seen_at', 'username'])('accepts sort=%s', (sort) => {
    expect(listQuery({ sort }).sort).toBe(sort);
  });

  it.each([
    [{ sort: 'email' }, 'sort'],
    [{ order: 'up' }, 'order'],
    [{ limit: '0' }, 'limit'],
    [{ limit: '101' }, 'limit'],
    [{ q: '' }, 'q'],
    [{ q: 'jo' }, 'q'],
    [{ q: '  jo  ' }, 'q'],
    [{ q: 'x'.repeat(201) }, 'q'],
    [{ has_email: 'yes' }, 'has_email'],
    [{ has_phone: '1' }, 'has_phone'],
    [{ is_following_account: 'maybe' }, 'is_following_account'],
    [{ is_opted_out: 'maybe' }, 'is_opted_out'],
    [{ is_automations_paused: '1' }, 'is_automations_paused'],
    [{ came_in_via: 'comment,carrier_pigeon' }, 'came_in_via'],
    [{ first_automation_id: 'aut_short' }, 'first_automation_id'],
    [{ first_seen_from: '2026-11-01' }, 'first_seen_from'],
    [{ first_seen_to: '2026-11-01T00:00:00' }, 'first_seen_to'],
    [{ automation_id: 'con_k7x9m2pqr4w8n1v3a1b2c' }, 'automation_id'],
    [{ automation_id: 'aut_short' }, 'automation_id'],
    [{ is_unread: 'yes' }, 'is_unread'],
    [{ is_window_open: '1' }, 'is_window_open'],
    [{ assignee: 'someone' }, 'assignee'],
    [{ assignee: 'ME' }, 'assignee'],
    [{ assignee: 'mem_k7x9m2pqr4w8n1v3a1b2c' }, 'assignee'],
    [{ tags: 'vip', tags_match: 'some' }, 'tags_match'],
    [{ tags: 'vip', tags_match: 'ALL' }, 'tags_match'],
    [{ followers_min: '-1' }, 'followers_min'],
    [{ followers_min: '' }, 'followers_min'],
    [{ followers_min: 'many' }, 'followers_min'],
    [{ followers_min: '1e3' }, 'followers_min'],
    [{ followers_max: '1.5' }, 'followers_max'],
    [{ followers_max: '2147483648' }, 'followers_max'],
  ])('refuses %j naming %s', (query, field) => {
    expect(refusedFields(query)).toContain(field);
  });

  it('accepts a search of 3 characters (S6, AC-5.2)', () => {
    expect(listQuery({ q: '555' }).q).toBe('555');
  });

  it('drops one leading @ from q after its length check (fix-lane-nine-edge-cases C2, #57)', () => {
    expect(listQuery({ q: '@ana_shop' }).q).toBe('ana_shop');
    expect(listQuery({ q: '  @ana_shop ' }).q).toBe('ana_shop');
    expect(listQuery({ q: '@ab' }).q).toBe('ab');
    expect(listQuery({ q: '@@ana' }).q).toBe('@@ana');
    expect(listQuery({ q: 'ana@shop.com' }).q).toBe('ana@shop.com');
    expect(refusedFields({ q: '@a' })).toEqual(['q']);
    expect(refusedFields({ q: `@${'x'.repeat(200)}` })).toEqual(['q']);
  });

  it('trims the spaces a leading @ leaves — "@ ana_shop" searches "ana_shop" (fix-lane-nine-edge-cases C2, #65)', () => {
    expect(listQuery({ q: '@ ana_shop' }).q).toBe('ana_shop');
    expect(listQuery({ q: '@  ab' }).q).toBe('ab');
    expect(refusedFields({ q: '@ ' })).toEqual(['q']);
  });

  it('keeps at least 2 characters of q after the @ and its spaces go — "@ a" is refused, "@ab" searches "ab" (fix-lane-nine-edge-cases C2, #57)', () => {
    expect(refusedFields({ q: '@ a' })).toEqual(['q']);
    expect(refusedFields({ q: '@  a' })).toEqual(['q']);
    // `@ @` keeps its `@`s (another would lead) — still refused, never a `%@%` search.
    for (const q of ['@ @', '@@ a', '@ @a', '@@@']) expect(refusedFields({ q })).toEqual(['q']);
    expect(listQuery({ q: '@@ab' }).q).toBe('@@ab');
    expect(listQuery({ q: '@ab' }).q).toBe('ab');
    expect(listQuery({ q: '@ ab' }).q).toBe('ab');
    expect(() => listQuery({ q: '@ a' })).toThrow(ValidationError);
  });

  it('gives a short q one message, never the same one twice (fix-lane-nine-edge-cases C2, #57)', () => {
    for (const q of ['a', '@a', '@', '@ ', '@ a']) {
      let messages: string[] = [];
      try {
        listQuery({ q });
      } catch (error) {
        messages = ((error as ValidationError).errors ?? []).map((item) => item.message ?? '');
      }
      expect(messages).toHaveLength(1);
      expect(messages[0]).not.toContain(', ');
    }
  });

  it('reads a tag filter value as typed — its spaces are not collapsed (fix-lane-nine-edge-cases D14)', () => {
    expect(listQuery({ tags: 'sale  2026, vip' }).tags).toEqual(['sale  2026', 'vip']);
  });

  it('reads the automation filter (CT5)', () => {
    expect(listQuery({ automation_id: 'aut_k7x9m2pqr4w8n1v3a1b2c' }).automationPublicId).toBe(
      'aut_k7x9m2pqr4w8n1v3a1b2c',
    );
  });

  it.each([
    ['me', 'true', 'false', { assignee: 'me', isUnread: true, isWindowOpen: false }],
    ['none', 'false', 'true', { assignee: 'none', isUnread: false, isWindowOpen: true }],
  ] as const)(
    'reads assignee=%s, is_unread=%s and is_window_open=%s (feat-audience CT4, CT9)',
    (assignee, isUnread, isWindowOpen, expected) => {
      expect(
        listQuery({ assignee, is_unread: isUnread, is_window_open: isWindowOpen }),
      ).toMatchObject(expected);
    },
  );

  it.each(['all', 'any', 'none'] as const)(
    'reads tags_match=%s beside tags (feat-audience CT5)',
    (tagsMatch) => {
      expect(listQuery({ tags: 'vip,giveaway', tags_match: tagsMatch })).toMatchObject({
        tags: ['vip', 'giveaway'],
        tagsMatch,
      });
    },
  );

  it('leaves tags_match unset without one — the twin reads it as all, today (feat-audience CT5)', () => {
    expect(listQuery({ tags: 'vip' }).tagsMatch).toBeUndefined();
  });

  it('refuses tags_match without tags (feat-audience CT5, AC-9)', () => {
    expect(refusedFields({ tags_match: 'any' })).toEqual(['tags_match']);
  });

  it('reads followers_min and followers_max as whole numbers, both inclusive, 0 to 2,147,483,647 (feat-audience CT6)', () => {
    expect(listQuery({ followers_min: '100', followers_max: '5000' })).toMatchObject({
      followersMin: 100,
      followersMax: 5000,
    });
    expect(listQuery({ followers_min: '0', followers_max: '2147483647' })).toMatchObject({
      followersMin: 0,
      followersMax: 2147483647,
    });
    expect(listQuery({ followers_min: '100', followers_max: '100' })).toMatchObject({
      followersMin: 100,
      followersMax: 100,
    });
    const unset = listQuery();
    expect(unset.followersMin).toBeUndefined();
    expect(unset.followersMax).toBeUndefined();
  });

  it('refuses followers_min above followers_max at followers_min (feat-audience CT6, AC-8)', () => {
    expect(refusedFields({ followers_min: '101', followers_max: '100' })).toEqual([
      'followers_min',
    ]);
  });

  it('leaves assignee, is_unread and is_window_open unset when absent', () => {
    const query = listQuery();
    expect(query.assignee).toBeUndefined();
    expect(query.isUnread).toBeUndefined();
    expect(query.isWindowOpen).toBeUndefined();
  });

  it('reads username without spaces and a leading @, and in_any_automation as a boolean (feat-launch-ui-api-remainder 4-D1, 4-D2)', () => {
    expect(listQuery({ username: ' @Ana ', in_any_automation: 'true' })).toMatchObject({
      username: 'Ana',
      inAnyAutomation: true,
    });
    expect(listQuery({ in_any_automation: 'false' })).toMatchObject({ inAnyAutomation: false });
    expect(listQuery()).toMatchObject({ username: undefined, inAnyAutomation: undefined });
    expect(listQuery({ username: 'a'.repeat(30) }).username).toBe('a'.repeat(30));
  });

  it('trims the spaces a leading @ leaves in username — "@ ana" reads "ana" (fix-lane-nine-edge-cases C2, #57)', () => {
    expect(listQuery({ username: '@ ana' }).username).toBe('ana');
    expect(listQuery({ username: ' @ \t Ana ' }).username).toBe('Ana');
    expect(listQuery({ username: 'ana @shop' }).username).toBe('ana @shop');
    expect(refusedFields({ username: '@ ' })).toContain('username');
    expect(refusedFields({ username: '@' })).toContain('username');
  });

  it.each([
    [{ username: '' }, 'username'],
    [{ username: '@' }, 'username'],
    [{ username: 'a'.repeat(31) }, 'username'],
    [{ in_any_automation: 'yes' }, 'in_any_automation'],
  ])('refuses %j at its parameter (feat-launch-ui-api-remainder 4.9)', (query, field) => {
    expect(refusedFields(query)).toContain(field);
  });

  it('refuses the unknown parameters search and instagram_account_id (strict)', () => {
    expect(() => listQuery({ search: 'jordan' })).toThrow(ValidationError);
    expect(() => listQuery({ instagram_account_id: ACCOUNT_ID })).toThrow(ValidationError);
  });

  it('refuses more than ten tags, an empty tag and a tag over 50 characters', () => {
    const elevenTags = Array.from({ length: 11 }, (_, index) => `tag${index}`).join(',');
    expect(refusedFields({ tags: elevenTags })).toEqual(['tags']);
    expect(refusedFields({ tags: 'vip,,giveaway' })).toEqual(['tags']);
    expect(refusedFields({ tags: 'x'.repeat(51) })).toEqual(['tags']);
    expect(
      listQuery({ tags: Array.from({ length: 10 }, (_, i) => `t${i}`).join(',') }).tags,
    ).toHaveLength(10);
  });

  it('refuses a first-seen range whose start is not before its end (`to` is exclusive)', () => {
    expect(
      refusedFields({
        first_seen_from: '2026-11-21T00:00:00Z',
        first_seen_to: '2026-11-21T00:00:00Z',
      }),
    ).toEqual(['first_seen_from']);
  });
});

describe('validateUpdateContactBody (route 20)', () => {
  it('reads the note, the tags (normalised, once each), the pause and expected_updated_at', () => {
    expect(
      validateUpdateContactBody({
        note: '  Asked about sizes ',
        add_tags: ['vip', ' vip ', 'spring,sale'],
        remove_tags: ['lead'],
        is_automations_paused: true,
        expected_updated_at: '2026-11-21T09:00:00Z',
      }),
    ).toEqual({
      note: 'Asked about sizes',
      addTags: ['vip', 'spring sale'],
      removeTags: ['lead'],
      isAutomationsPaused: true,
      expectedUpdatedAt: new Date('2026-11-21T09:00:00Z'),
    });
    expect(validateUpdateContactBody({ note: null }).note).toBeNull();
  });

  it.each([
    [{ note: '' }, 'note'],
    [{ note: 'x'.repeat(2001) }, 'note'],
    [{ add_tags: [] }, 'add_tags'],
    [{ add_tags: Array.from({ length: 21 }, (_, index) => `t${index}`) }, 'add_tags'],
    [{ add_tags: ['x'.repeat(51)] }, 'add_tags'],
    [{ add_tags: ['vip'], remove_tags: ['vip'] }, 'remove_tags'],
  ])('refuses %j (AC-5.4)', (body, field) => {
    expect(refusedFieldsOf(() => validateUpdateContactBody(body))).toContain(field);
  });

  it('refuses an empty body and any opt-out field — the owner cannot change it (AC-5.10)', () => {
    expect(() => validateUpdateContactBody({})).toThrow(ValidationError);
    expect(() => validateUpdateContactBody({ note: 'hi', opted_out: false })).toThrow(
      ValidationError,
    );
    expect(() => validateUpdateContactBody({ is_opted_out: false })).toThrow(ValidationError);
  });

  it('accepts a note of exactly 2,000 characters', () => {
    expect(validateUpdateContactBody({ note: 'x'.repeat(2000) }).note).toHaveLength(2000);
  });

  it('collapses every run of white space in a typed tag to one space (fix-lane-nine-edge-cases C4, #56)', () => {
    expect(
      validateUpdateContactBody({
        add_tags: ['Sale  2026', 'gift\tcard', ' a ,\n b '],
        remove_tags: ['old\u00A0\u00A0tag'],
      }),
    ).toMatchObject({ addTags: ['Sale 2026', 'gift card', 'a b'], removeTags: ['old tag'] });
    expect(
      validateUpdateContactBody({
        add_tags: [`${'x'.repeat(25)}${' '.repeat(30)}${'y'.repeat(24)}`],
      }).addTags,
    ).toEqual([`${'x'.repeat(25)} ${'y'.repeat(24)}`]);
  });

  describe('a typed tag is checked, never cut (fix-lane-three-and-five-edge-cases CT3, CT4, #38, #39)', () => {
    it('adds a tag of exactly 50 characters as typed', () => {
      expect(validateUpdateContactBody({ add_tags: [` ${'x'.repeat(50)} `] }).addTags).toEqual([
        'x'.repeat(50),
      ]);
    });

    it.each([
      ['a 70-letter tag to add', { add_tags: ['vip', 'x'.repeat(70)] }, 'add_tags'],
      ['a 51-letter tag to remove', { remove_tags: ['x'.repeat(51)] }, 'remove_tags'],
      ['a tag of only zero-width spaces', { add_tags: ['\u200B\u200B'] }, 'add_tags'],
      ['a tag of only a word joiner and a comma', { add_tags: ['\u2060,'] }, 'add_tags'],
    ])('refuses %s with "1 to 50 characters" at its field', (_label, body, field) => {
      expect(refusedFieldsOf(() => validateUpdateContactBody(body))).toEqual([field]);
      expect(updateContactBodyDto.safeParse(body).error?.issues).toEqual([
        expect.objectContaining({ path: [field, expect.any(Number)], message: TAG_NAME_KEY }),
      ]);
    });
  });

  describe('a typed tag squeezes its inner spaces (fix-tag-inner-spaces TS1, bug 56)', () => {
    it('reads "Sale, 2026", "Sale  2026" and a tab or no-break space between the words as one "Sale 2026"', () => {
      expect(
        validateUpdateContactBody({
          add_tags: ['Sale, 2026', 'Sale  2026', 'Sale\t2026', 'Sale\u00A02026'],
          remove_tags: ['Old ,  tag'],
        }),
      ).toMatchObject({ addTags: ['Sale 2026'], removeTags: ['Old tag'] });
    });

    it('counts the squeezed name against 50 characters — a name long only through its spaces is kept', () => {
      expect(validateUpdateContactBody({ add_tags: [`a${' '.repeat(60)}b`] }).addTags).toEqual([
        'a b',
      ]);
    });
  });
});

describe('validateContactBulkActionBody (route 21)', () => {
  const ids = (count: number) =>
    Array.from({ length: count }, (_, index) => `con_${String(index).padStart(21, '0')}`);

  it('squeezes the inner spaces of the bulk tag (fix-tag-inner-spaces TS1)', () => {
    expect(
      validateContactBulkActionBody({
        channel_account_id: ACCOUNT_ID,
        action: 'add_tag',
        tag: 'Sale,  2026',
        contact_ids: ids(1),
      }).tag,
    ).toBe('Sale 2026');
  });

  it('reads a tag action on ids and a pause action on a filter', () => {
    expect(
      validateContactBulkActionBody({
        channel_account_id: ACCOUNT_ID,
        action: 'add_tag',
        tag: ' vip ',
        contact_ids: ids(2),
      }),
    ).toEqual({
      channelAccountPublicId: ACCOUNT_ID,
      action: 'add_tag',
      tag: 'vip',
      contactPublicIds: ids(2),
      filter: null,
    });
    const paused = validateContactBulkActionBody({
      channel_account_id: ACCOUNT_ID,
      action: 'pause_automations',
      filter: { tags: 'vip', is_opted_out: 'false' },
    });
    expect(paused.tag).toBeNull();
    // The filter as sent: stored and queued verbatim, re-read in each piece (feat-audience CB1).
    expect(paused.filter).toEqual({ tags: 'vip', is_opted_out: 'false' });
  });

  it('accepts conditions in the filter, within the list query bounds (feat-audience CB1)', () => {
    const conditions = '{"op":"and","items":[{"field":"has_email","value":true}]}';
    expect(
      validateContactBulkActionBody({
        channel_account_id: ACCOUNT_ID,
        action: 'add_tag',
        tag: 'vip',
        filter: { tags: 'lead', conditions },
      }).filter,
    ).toEqual({ tags: 'lead', conditions });
    expect(
      refusedFieldsOf(() =>
        validateContactBulkActionBody({
          channel_account_id: ACCOUNT_ID,
          action: 'add_tag',
          tag: 'vip',
          filter: { conditions: 'x'.repeat(4001) },
        }),
      ),
    ).toContain('filter');
  });

  it('keeps assignee, is_unread and is_window_open in the filter as sent (feat-audience CB2)', () => {
    const filter = { assignee: 'me', is_unread: 'true', is_window_open: 'false' };
    expect(
      validateContactBulkActionBody({
        channel_account_id: ACCOUNT_ID,
        action: 'add_tag',
        tag: 'vip',
        filter,
      }).filter,
    ).toEqual(filter);
    expect(
      refusedFieldsOf(() =>
        validateContactBulkActionBody({
          channel_account_id: ACCOUNT_ID,
          action: 'add_tag',
          tag: 'vip',
          filter: { assignee: 'everyone' },
        }),
      ),
    ).toContain('filter');
  });

  it('keeps tags_match and the follower range in the filter, and a stored copy reads back the same (feat-audience CT5, CT6, CB1)', () => {
    const filter = validateContactBulkActionBody({
      channel_account_id: ACCOUNT_ID,
      action: 'add_tag',
      tag: 'vip',
      filter: { tags: 'lead', tags_match: 'none', followers_min: '10', followers_max: 2000 },
    }).filter;
    expect(filter).toEqual({
      tags: 'lead',
      tags_match: 'none',
      followers_min: 10,
      followers_max: 2000,
    });
    // The job and the action row carry the parsed filter; each piece re-reads it strictly.
    expect(readStoredContactFilter(JSON.parse(JSON.stringify(filter)))).toMatchObject({
      tags: ['lead'],
      tagsMatch: 'none',
      followersMin: 10,
      followersMax: 2000,
    });
  });

  it('takes username and in_any_automation in a bulk filter, and a stored copy reads back the same (feat-launch-ui-api-remainder 4.10)', () => {
    const filter = validateContactBulkActionBody({
      channel_account_id: ACCOUNT_ID,
      action: 'add_tag',
      tag: 'vip',
      filter: { username: '@ana', in_any_automation: 'false' },
    }).filter;
    expect(filter).toEqual({ username: 'ana', in_any_automation: 'false' });
    expect(readStoredContactFilter(JSON.parse(JSON.stringify(filter)))).toMatchObject({
      username: 'ana',
      inAnyAutomation: false,
    });
  });

  it('stores q and username as typed, so a stored filter reads back the same search (fix-lane-nine-edge-cases C2, #57)', () => {
    const filter = validateContactBulkActionBody({
      channel_account_id: ACCOUNT_ID,
      action: 'add_tag',
      tag: 'vip',
      filter: { q: '@ab', username: '@@ana' },
    }).filter;
    expect(filter).toEqual({ q: '@ab', username: '@@ana' });
    // Stored as `ab`, the 3-character rule would refuse it and fail every piece (filter_unreadable).
    const stored = readStoredContactFilter(JSON.parse(JSON.stringify(filter)));
    expect(stored).toMatchObject({ q: 'ab', username: '@@ana' });
    const storedAgain = validateContactBulkActionBody({
      channel_account_id: ACCOUNT_ID,
      action: 'add_tag',
      tag: 'vip',
      filter: JSON.parse(JSON.stringify(filter)),
    }).filter;
    expect(storedAgain).toEqual(filter);
  });

  it.each<[Record<string, unknown>, string]>([
    [{ tags_match: 'any' }, 'tags_match without tags'],
    [{ followers_min: 11, followers_max: 10 }, 'a minimum above the maximum'],
    [{ followers_min: null }, 'a null bound'],
    [{ followers_max: -1 }, 'a negative bound'],
    [{ username: 'a'.repeat(31) }, 'a username past 30 characters'],
    [{ in_any_automation: true }, 'in_any_automation as a JSON boolean, not its text'],
  ])('refuses a filter of %j — %s (feat-audience CT5, CT6)', (filter) => {
    expect(
      refusedFieldsOf(() =>
        validateContactBulkActionBody({
          channel_account_id: ACCOUNT_ID,
          action: 'add_tag',
          tag: 'vip',
          filter,
        }),
      ),
    ).toContain('filter');
    expect(readStoredContactFilter(filter)).toBeNull();
  });

  it.each([
    [{ action: 'add_tag', tag: 'vip', contact_ids: ids(501) }, 'contact_ids'],
    [{ action: 'add_tag', tag: 'vip' }, 'contact_ids'],
    [{ action: 'add_tag', tag: 'vip', contact_ids: ids(1), filter: {} }, 'contact_ids'],
    [{ action: 'add_tag', tag: 'vip', contact_ids: [...ids(1), ...ids(1)] }, 'contact_ids'],
    [{ action: 'add_tag', contact_ids: ids(1) }, 'tag'],
    [{ action: 'pause_automations', tag: 'vip', contact_ids: ids(1) }, 'tag'],
    [{ action: 'add_tag', tag: 'vip', filter: { sort: 'username' } }, 'filter'],
    [{ action: 'shout', contact_ids: ids(1) }, 'action'],
  ])('refuses %j (AC-5.6)', (body, field) => {
    expect(
      refusedFieldsOf(() =>
        validateContactBulkActionBody({ channel_account_id: ACCOUNT_ID, ...body }),
      ),
    ).toContain(field);
  });

  it('accepts exactly 500 ids', () => {
    expect(
      validateContactBulkActionBody({
        channel_account_id: ACCOUNT_ID,
        action: 'remove_tag',
        tag: 'vip',
        contact_ids: ids(500),
      }).contactPublicIds,
    ).toHaveLength(500);
  });

  it('takes a bulk tag of exactly 50 characters (fix-lane-three-and-five-edge-cases CT3)', () => {
    expect(
      validateContactBulkActionBody({
        channel_account_id: ACCOUNT_ID,
        action: 'add_tag',
        tag: 'x'.repeat(50),
        contact_ids: ids(1),
      }).tag,
    ).toBe('x'.repeat(50));
  });

  it.each([
    ['a 70-letter tag', 'x'.repeat(70)],
    ['a tag of only zero-width spaces', '\u200B\u200B'],
  ])(
    'refuses %s to add with "1 to 50 characters", never cut (CT3, CT4, #38, #39)',
    (_label, tag) => {
      const body = { channel_account_id: ACCOUNT_ID, action: 'add_tag', tag, contact_ids: ids(1) };
      expect(refusedFieldsOf(() => validateContactBulkActionBody(body))).toEqual(['tag']);
      expect(contactBulkActionBodyDto.safeParse(body).error?.issues).toEqual([
        expect.objectContaining({ path: ['tag'], message: TAG_NAME_KEY }),
      ]);
    },
  );
});

describe('validateListContactTagsQuery (route 22)', () => {
  it('needs the account and defaults the page to 1,000', () => {
    expect(validateListContactTagsQuery({ channel_account_id: ACCOUNT_ID })).toEqual({
      channelAccountPublicId: ACCOUNT_ID,
      limit: 1000,
    });
    expect(refusedFieldsOf(() => validateListContactTagsQuery({}))).toEqual(['channel_account_id']);
    expect(
      refusedFieldsOf(() =>
        validateListContactTagsQuery({ channel_account_id: ACCOUNT_ID, limit: '1001' }),
      ),
    ).toEqual(['limit']);
  });
});

describe('normalizeContactEmail (CT9 — the strict shape, plus addresses accepted, P19)', () => {
  it('trims and lower-cases a valid email', () => {
    expect(normalizeContactEmail('  Jordan.Lee@Example.COM ')).toBe('jordan.lee@example.com');
  });

  it('accepts a plus address', () => {
    expect(normalizeContactEmail('Jordan+Shop@Gmail.com')).toBe('jordan+shop@gmail.com');
  });

  it.each([
    'jordan',
    'jordan@',
    '@example.com',
    'jordan lee@example.com',
    'jordan<x>@example.com',
    'jordan@example.c',
    `${'x'.repeat(250)}@example.com`,
  ])('answers null for %j', (email) => {
    expect(normalizeContactEmail(email)).toBeNull();
  });

  it.each([
    'a..b@example.com',
    '.a@example.com',
    'a.@example.com',
    'a@example..com',
    'a@.example.com',
  ])('answers null for a stray dot in %j (bug #46)', (email) => {
    expect(normalizeContactEmail(email)).toBeNull();
  });

  it('keeps single dots and a plus address, trimmed and lower-cased (bug #46)', () => {
    expect(normalizeContactEmail(' A.B+Tag@Example.COM ')).toBe('a.b+tag@example.com');
  });

  /** A label of `length` letters. */
  const label = (length: number) => 'a'.repeat(length);

  it.each([
    ['qa@my-shop.com', 'a hyphen inside a label'],
    ['qa@mail.my-shop.co.in', 'subdomains and a hyphen'],
    ['qa@example.com', 'a plain address'],
    ['first.last+tag@example.com', 'a dotted name and a plus tag'],
    ['first_last%shop@example.org', 'an underscore and a percent in the name part'],
    ['qa@xn--bcher-kva.example', 'a punycode label'],
    ['qa@xn--80ak6aa92e.xn--p1ai', 'a punycode ending'],
    ['qa@a1-b2.c3.io', 'digits inside labels'],
    ['qa@1example.com', 'a label starting with a digit'],
    ['qa@x.co', 'a one-letter label'],
    [`qa@${label(63)}.com`, 'a 63-letter label'],
    [`${label(64)}@example.com`, 'a 64-letter name part'],
    [`qa@${label(63)}.${label(63)}.${label(63)}.${label(55)}.com`, 'exactly 254 characters'],
  ])('keeps %j (%s — Round 1 #46)', (email) => {
    expect(normalizeContactEmail(email)).toBe(email);
    // The code's rule is stricter than the database check: whatever it keeps, the check takes.
    expect(email).toMatch(new RegExp(CONTACT_EMAIL_PATTERN));
  });

  it.each([
    ['qa@-example.com', 'a hyphen at the start of a label'],
    ['qa@shop.-example.com', 'a hyphen at the start of an inner label'],
    ['qa@-.com', 'a label of one hyphen'],
    ['qa@example-.com', 'a hyphen at the end of a label'],
    ['qa@shop-.example.com', 'a hyphen at the end of an inner label'],
    ['qa@example.com-', 'a hyphen at the end of the ending'],
    ['qa@exa_mple.com', 'an underscore in the domain'],
    [`qa@${label(64)}.com`, 'a 64-letter label'],
    [`qa@${label(70)}.com`, 'a 70-letter label'],
    ['a..b@x.com', 'two dots in a row in the name part'],
    ['.a@x.com', 'a dot at the start of the name part'],
    ['a.@x.com', 'a dot at the end of the name part'],
    ['a@.x.com', 'a dot right after the @'],
    ['a@x..com', 'an empty label'],
    ['a@x.com.', 'a dot at the end of the domain'],
    ['a@x.c', 'a one-letter ending'],
    ['a@x.123', 'a digit ending'],
    ['a@x.c0m', 'a digit in a letters ending'],
    ['a@localhost', 'a domain of one label'],
    ['a@b@example.com', 'two @'],
    ['qa@exämple.com', 'a letter outside a–z (not punycode)'],
    [`${label(65)}@example.com`, 'a 65-letter name part'],
    [`qa@${label(63)}.${label(63)}.${label(63)}.${label(56)}.com`, '255 characters'],
  ])('answers null for %j (%s — Round 1 #46)', (email) => {
    expect(normalizeContactEmail(email)).toBeNull();
  });
});

describe('normalizeContactPhone (CT9)', () => {
  it.each([
    ['+1 (555) 010-0123', '+15550100123'],
    ['+91 98250 12345', '+919825012345'],
    ['98250.12345', '9825012345'],
    ['  +44 20 7946 0958 ', '+442079460958'],
    ['[0049] 30 1234 5678', '00493012345678'],
  ])('normalises %j to %j', (typed, stored) => {
    expect(normalizeContactPhone(typed)).toBe(stored);
  });

  it.each([
    '12345',
    '+1 555 0100',
    '1234567890123456',
    '+1-555-CALL-NOW',
    '++15550100123',
    '15550100123+',
    '',
  ])('answers null for %j', (typed) => {
    expect(normalizeContactPhone(typed)).toBeNull();
  });
});

describe('normalizeContactTag (CT9)', () => {
  it('turns a comma into a space, every run of white space into one space, and trims (fix-lane-nine-edge-cases C4, #56)', () => {
    expect(normalizeContactTag('  Spring sale, DM ')).toBe('Spring sale DM');
    expect(normalizeContactTag('sale  2026')).toBe('sale 2026');
    expect(normalizeContactTag('sale\t\n\u00A0 2026')).toBe('sale 2026');
    expect(normalizeContactTag('sale\u200B2026')).toBe('sale\u200B2026');
  });

  it('cuts after the spaces are collapsed, so a spaced-out 50-letter name is kept whole', () => {
    expect(normalizeContactTag(`${'x'.repeat(25)}${' '.repeat(10)}${'y'.repeat(24)}`)).toBe(
      `${'x'.repeat(25)} ${'y'.repeat(24)}`,
    );
  });

  it('turns a comma into a space, squeezes the inner spaces and trims (fix-tag-inner-spaces TS2)', () => {
    expect(normalizeContactTag('  Spring sale, DM ')).toBe('Spring sale DM');
    expect(normalizeContactTag('Sale  \t 2026')).toBe('Sale 2026');
  });

  it("cuts a name nobody typed (a run's tag step) to 50 characters and drops an empty one — a typed one is refused before it (CT3)", () => {
    expect(normalizeContactTag('x'.repeat(300))).toHaveLength(50);
    expect(normalizeContactTag(' , ')).toBeNull();
    expect(normalizeContactTag('')).toBeNull();
  });
});

describe('mergeContactTags (addContactTags, CT9)', () => {
  it('appends the tags not held yet, in order, once each', () => {
    expect(
      mergeContactTags({ heldTags: ['vip'], newTags: ['giveaway', 'vip', 'catalog', 'giveaway'] }),
    ).toEqual({
      tags: ['vip', 'giveaway', 'catalog'],
      addedTags: ['giveaway', 'catalog'],
      droppedTags: [],
    });
  });

  it('normalises each new tag and skips an empty one', () => {
    expect(mergeContactTags({ heldTags: [], newTags: [' a,b ', '  '] })).toEqual({
      tags: ['a b'],
      addedTags: ['a b'],
      droppedTags: [],
    });
  });

  it('stops at 50 tags — the rest are dropped, never an error', () => {
    const heldTags = Array.from({ length: 49 }, (_, index) => `held${index}`);
    const merged = mergeContactTags({ heldTags, newTags: ['fiftieth', 'over', 'held0', 'also'] });
    expect(merged.tags).toHaveLength(50);
    expect(merged.tags.at(-1)).toBe('fiftieth');
    expect(merged.addedTags).toEqual(['fiftieth']);
    expect(merged.droppedTags).toEqual(['over', 'also']);
  });

  it('adds nothing to a contact that already holds 50', () => {
    const heldTags = Array.from({ length: 50 }, (_, index) => `held${index}`);
    expect(mergeContactTags({ heldTags, newTags: ['new'] })).toEqual({
      tags: heldTags,
      addedTags: [],
      droppedTags: ['new'],
    });
  });

  it('skips a new tag a legacy look-alike already stands for — one chip (fix-lane-nine-edge-cases C4, #56)', () => {
    expect(mergeContactTags({ heldTags: ['sale  2026'], newTags: ['Sale 2026'] })).toEqual({
      tags: ['sale  2026'],
      addedTags: [],
      droppedTags: [],
    });
  });

  it('stores a tag step\'s "Sale, 2026" as "Sale 2026" and skips it on a contact holding an old "Sale  2026" (fix-tag-inner-spaces TS2, TS3)', () => {
    expect(mergeContactTags({ heldTags: [], newTags: ['Sale, 2026'] }).tags).toEqual(['Sale 2026']);
    expect(mergeContactTags({ heldTags: ['Sale  2026'], newTags: ['Sale 2026'] })).toEqual({
      tags: ['Sale  2026'],
      addedTags: [],
      droppedTags: [],
    });
  });

  it('skips a tag held in another case and keeps the first of two new spellings (fix-lane-three-and-five-edge-cases CT1)', () => {
    expect(
      mergeContactTags({ heldTags: ['VIP'], newTags: ['vip', 'Sale', 'SALE', 'sale'] }),
    ).toEqual({
      tags: ['VIP', 'Sale'],
      addedTags: ['Sale'],
      droppedTags: [],
    });
  });
});

describe('isStorableContactTagName (fix-tag-inner-spaces D5)', () => {
  it('keeps an old name with inner double spaces storable, as saved', () => {
    expect(isStorableContactTagName('Sale  2026')).toBe(true);
    expect(isStorableContactTagName('Sale 2026')).toBe(true);
  });

  it('refuses what the stored-name check refuses: empty, over 50, a space at an end, a comma', () => {
    expect(isStorableContactTagName('')).toBe(false);
    expect(isStorableContactTagName('a'.repeat(51))).toBe(false);
    expect(isStorableContactTagName(' Sale')).toBe(false);
    expect(isStorableContactTagName('Sale ')).toBe(false);
    expect(isStorableContactTagName('Sale, 2026')).toBe(false);
  });
});

describe('contactTagKey (fix-lane-three-and-five-edge-cases CT1, CT2)', () => {
  it('gives every spelling of one tag the same form, and two tags different ones', () => {
    expect(contactTagKey('Sale')).toBe(contactTagKey('SALE'));
    expect(contactTagKey('Sale')).toBe(contactTagKey('sale'));
    expect(contactTagKey('VIP')).toBe('vip');
    expect(contactTagKey('Sale')).not.toBe(contactTagKey('Sales'));
  });

  it('gives a look-alike saved before the one-space rule the key of its single-spaced name (fix-lane-nine-edge-cases C4, #56)', () => {
    expect(contactTagKey('sale  2026')).toBe(contactTagKey('Sale 2026'));
    expect(contactTagKey('sale\t2026')).toBe('sale 2026');
    expect(contactTagKey('sale 2026')).not.toBe(contactTagKey('sale2026'));
  });

  it('gives a name saved with inner double spaces the same form as its squeezed spelling (fix-tag-inner-spaces TS3, D6)', () => {
    expect(contactTagKey('Sale  2026')).toBe(contactTagKey('sale 2026'));
    expect(contactTagKey('Sale 2026')).not.toBe(contactTagKey('Sale2026'));
  });
});

describe('spellContactTags (the tag adds, feat-launch-ui-api-gaps 9-D5)', () => {
  it("replaces a name by the account's spelling of it and keeps the others as normalised", () => {
    expect(
      spellContactTags({
        names: ['vip', ' New, lead ', 'Gold'],
        spellings: new Map([
          ['vip', 'VIP'],
          ['Gold', 'Gold'],
        ]),
      }),
    ).toEqual(['VIP', 'New lead', 'Gold']);
  });

  it('keeps one of the names the spelling made the same, the first in order', () => {
    expect(
      spellContactTags({
        names: ['vip', 'VIP', 'Vip', 'lead', 'lead'],
        spellings: new Map([
          ['vip', 'VIP'],
          ['Vip', 'VIP'],
        ]),
      }),
    ).toEqual(['VIP', 'lead']);
  });

  it("keeps two new spellings of one name once, the first spelling: 'Sale' and 'SALE' → 'Sale' (fix-lane-three-and-five-edge-cases CT1, D11, #36)", () => {
    expect(
      spellContactTags({ names: ['Sale', 'lead', 'SALE', 'sale', 'Lead'], spellings: new Map() }),
    ).toEqual(['Sale', 'lead']);
  });

  it("the account's spelling wins over the first one typed, and its other cases are repeats (CT1)", () => {
    expect(
      spellContactTags({
        names: ['sale', 'SALE', 'Sale'],
        spellings: new Map([
          ['sale', 'Sale'],
          ['SALE', 'Sale'],
          ['Sale', 'Sale'],
        ]),
      }),
    ).toEqual(['Sale']);
  });

  it("runs a remove's names through the same step: normalised, one per name ignoring case (CT2, D12)", () => {
    expect(spellContactTags({ names: ['vip', ' VIP ', 'Vip'], spellings: new Map() })).toEqual([
      'vip',
    ]);
  });

  it('drops an empty name and answers [] for none', () => {
    expect(spellContactTags({ names: [' , ', '  '], spellings: new Map() })).toEqual([]);
    expect(spellContactTags({ names: [], spellings: new Map() })).toEqual([]);
  });

  it('without spellings it only normalises (no catalog wired)', () => {
    expect(spellContactTags({ names: ['a,b', ' Sale '], spellings: new Map() })).toEqual([
      'a b',
      'Sale',
    ]);
  });

  it("cuts only a name nobody typed — a run's tag step; a typed one over 50 is refused by the body first (CT3, D17, #38)", () => {
    // The run's tag step reads an automation's list, checked at go-live: the cut keeps a run from
    // failing on an older over-long tag. Route 20's and route 21's typed tags never reach it.
    expect(spellContactTags({ names: ['x'.repeat(60)], spellings: new Map() })).toEqual([
      'x'.repeat(50),
    ]);
    expect(
      refusedFieldsOf(() => validateUpdateContactBody({ add_tags: ['x'.repeat(60)] })),
    ).toEqual(['add_tags']);
  });
});

describe('one tag per word whatever its Unicode form (fix-audience-tags-notes-and-filters TG1, bug 9)', () => {
  const composed = 'caf\u00E9 lover';
  const decomposed = 'cafe\u0301 lover';
  // 50 letters composed, 100 signs decomposed.
  const longComposed = '\u00E9'.repeat(50);
  const longDecomposed = 'e\u0301'.repeat(50);

  it('writes and compares the composed form, case still folded and other words still different', () => {
    expect(normalizeContactTag(decomposed)).toBe(composed);
    expect(contactTagKey(decomposed)).toBe(contactTagKey(composed));
    expect(contactTagKey('CAFE\u0301 Lover')).toBe(contactTagKey(composed));
    expect(contactTagKey('cafe lover')).not.toBe(contactTagKey(composed));
    // A capital with no composed form (J and a caron) still folds into its small letter.
    expect(contactTagKey('J\u030C')).toBe(contactTagKey('\u01F0'));
  });

  it('judges 1–50 characters on the composed name', () => {
    expect(validateUpdateContactBody({ add_tags: [longDecomposed] })).toMatchObject({
      addTags: [longComposed],
    });
    expect(
      refusedFieldsOf(() => validateUpdateContactBody({ add_tags: [`${longDecomposed}x`] })),
    ).toEqual(['add_tags']);
    // The Hindi single sign counts as the two signs it is saved as.
    expect(
      refusedFieldsOf(() => validateUpdateContactBody({ add_tags: ['\u095B'.repeat(26)] })),
    ).toEqual(['add_tags']);
  });

  it('takes both forms of one name in one save as one tag, and refuses them in both lists', () => {
    expect(validateUpdateContactBody({ add_tags: [decomposed, composed] })).toMatchObject({
      addTags: [composed],
    });
    expect(
      refusedFieldsOf(() =>
        validateUpdateContactBody({ add_tags: [decomposed], remove_tags: [composed] }),
      ),
    ).toEqual(['remove_tags']);
  });

  it('the list filter keeps the typed form and takes 50 characters in either form', () => {
    expect(listQuery({ tags: decomposed }).tags).toEqual([decomposed]);
    expect(listQuery({ tags: longDecomposed }).tags).toEqual([longDecomposed]);
    expect(listQuery({ tags: '\u095B'.repeat(50) }).tags).toEqual(['\u095B'.repeat(50)]);
    expect(refusedFields({ tags: `${longDecomposed}x` })).toEqual(['tags']);
  });

  it("a run's tag keeps the account's own form, and is skipped on a contact holding either form", () => {
    const spelled = spellContactTags({
      names: [composed],
      spellings: new Map([[composed, decomposed]]),
    });
    expect(spelled).toEqual([decomposed]);
    expect(mergeContactTags({ heldTags: ['vip'], newTags: spelled }).tags).toEqual([
      'vip',
      decomposed,
    ]);
    expect(mergeContactTags({ heldTags: [decomposed], newTags: [composed] }).addedTags).toEqual([]);
    expect(mergeContactTags({ heldTags: [composed], newTags: [decomposed] }).addedTags).toEqual([]);
  });
});
