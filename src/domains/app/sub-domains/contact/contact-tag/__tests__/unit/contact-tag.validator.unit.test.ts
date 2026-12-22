import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  validateCreateContactTagBody,
  validateMergeContactTagsBody,
  validateUpdateContactTagBody,
} from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.validator.js';
import {
  createContactTagBodyDto,
  updateContactTagBodyDto,
} from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.dto.js';

/** "Write a tag name of 1 to 50 characters" — the message of a blank or too-long tag name. */
const TAG_NAME_KEY = 'errors:validation.contactTagName';

/**
 * The tag routes' bodies: the create (feat-launch-ui-api-gaps § 9.8, 9-R1) and routes 3–4
 * (feat-notifications-links-tags-and-inbox § 2.8, L-D42).
 */
describe('contact-tag validator', () => {
  describe('validateCreateContactTagBody (9-R1)', () => {
    const channelAccountPublicId = generatePublicId('channelAccount');

    it("answers the account, the name by A1's rule with its case kept, and the colour", () => {
      expect(
        validateCreateContactTagBody({
          channel_account_id: channelAccountPublicId,
          name: '  Spring, VIP ',
          color: 'teal',
        }),
      ).toEqual({ channelAccountPublicId, name: 'Spring VIP', color: 'teal' });
    });

    it('collapses every run of white space in the name to one space (fix-lane-nine-edge-cases C4, #56)', () => {
      for (const name of ['sale  2026', 'sale\t2026', 'sale \n\u00A0 2026', ' sale,2026 ']) {
        expect(
          validateCreateContactTagBody({
            channel_account_id: channelAccountPublicId,
            name,
            color: 'teal',
          }).name,
          name,
        ).toBe('sale 2026');
      }
    });

    it.each([
      'gray',
      'red',
      'orange',
      'yellow',
      'green',
      'teal',
      'blue',
      'indigo',
      'purple',
      'pink',
    ])('takes the colour %s', (color) => {
      expect(
        validateCreateContactTagBody({
          channel_account_id: channelAccountPublicId,
          name: 'a',
          color,
        }).color,
      ).toBe(color);
    });

    it.each([
      ['an unknown colour', { name: 'vip', color: 'black' }, 'color'],
      ['a hex colour', { name: 'vip', color: '#ff0000' }, 'color'],
      ['no colour', { name: 'vip' }, 'color'],
      ['a blank name', { name: ' , ', color: 'teal' }, 'name'],
      ['no name', { color: 'teal' }, 'name'],
      ['a name over 200 characters', { name: 'x'.repeat(201), color: 'teal' }, 'name'],
      ['a name of 70 letters (CT3, #38)', { name: 'x'.repeat(70), color: 'teal' }, 'name'],
      [
        'a name of only zero-width spaces (CT4, #39)',
        { name: '\u200B\u200B', color: 'teal' },
        'name',
      ],
    ])('refuses %s with a ValidationError at that field', (_label, body, field) => {
      let caught: unknown;
      try {
        validateCreateContactTagBody({ channel_account_id: channelAccountPublicId, ...body });
      } catch (error) {
        caught = error;
      }
      expect(caught).toBeInstanceOf(ValidationError);
      expect(((caught as ValidationError).errors ?? []).map((entry) => entry.field)).toContain(
        field,
      );
    });

    it('takes a name of exactly 50 characters and refuses 51 or more with "1 to 50 characters", never cut (CT3, D17, #38)', () => {
      const atMost = 'x'.repeat(50);
      expect(
        validateCreateContactTagBody({
          channel_account_id: channelAccountPublicId,
          name: ` ${atMost} `,
          color: 'teal',
        }).name,
      ).toBe(atMost);
      for (const name of ['x'.repeat(51), 'x'.repeat(70), `${'x'.repeat(30)},${'y'.repeat(30)}`]) {
        const result = createContactTagBodyDto.safeParse({
          channel_account_id: channelAccountPublicId,
          name,
          color: 'teal',
        });
        expect(result.error?.issues, name).toEqual([
          expect.objectContaining({ path: ['name'], message: TAG_NAME_KEY }),
        ]);
      }
    });

    it.each([
      ['two zero-width spaces', '\u200B\u200B'],
      ['a word joiner and a byte-order mark', '\u2060\uFEFF'],
      ['zero-width spaces around a comma', '\u200B,\u200B'],
    ])('refuses a name of %s like a blank one (isBlankText, CT4, D18, #39)', (_label, name) => {
      const result = createContactTagBodyDto.safeParse({
        channel_account_id: channelAccountPublicId,
        name,
        color: 'teal',
      });
      expect(result.error?.issues).toEqual([
        expect.objectContaining({ path: ['name'], message: TAG_NAME_KEY }),
      ]);
    });

    it.each([
      [{ name: 'vip', color: 'teal' }],
      [{ channel_account_id: 'nope', name: 'vip', color: 'teal' }],
      [{ channel_account_id: generatePublicId('contactTag'), name: 'vip', color: 'teal' }],
      [{ channel_account_id: channelAccountPublicId, name: 'vip', color: 'teal', extra: 1 }],
    ])('refuses %j (no or a malformed account, an unknown field)', (body) => {
      expect(() => validateCreateContactTagBody(body)).toThrow(ValidationError);
    });
  });

  describe('validateUpdateContactTagBody (route 3)', () => {
    it("applies A1's rule to a name and keeps its case", () => {
      expect(validateUpdateContactTagBody({ name: '  Spring, Sale ' })).toEqual({
        name: 'Spring Sale',
        color: undefined,
        expectedUpdatedAt: undefined,
      });
    });

    it('collapses every run of white space in a new name to one space (fix-lane-nine-edge-cases C4, #56)', () => {
      expect(validateUpdateContactTagBody({ name: 'Sale \t 2026' }).name).toBe('Sale 2026');
    });

    it('refuses a name over 50 characters with "1 to 50 characters" instead of cutting it (CT3, D17, #38)', () => {
      expect(validateUpdateContactTagBody({ name: 'x'.repeat(50) }).name).toBe('x'.repeat(50));
      expect(() => validateUpdateContactTagBody({ name: 'x'.repeat(70) })).toThrow(ValidationError);
      expect(updateContactTagBodyDto.safeParse({ name: 'x'.repeat(70) }).error?.issues).toEqual([
        expect.objectContaining({ path: ['name'], message: TAG_NAME_KEY }),
      ]);
    });

    it('refuses a name of only zero-width spaces like a blank one (CT4, D18, #39)', () => {
      expect(updateContactTagBodyDto.safeParse({ name: '\u200B\u200B' }).error?.issues).toEqual([
        expect.objectContaining({ path: ['name'], message: TAG_NAME_KEY }),
      ]);
    });

    it('takes a colour alone and a stale-check instant', () => {
      expect(
        validateUpdateContactTagBody({
          color: 'teal',
          expected_updated_at: '2026-12-10T10:00:00Z',
        }),
      ).toEqual({
        name: undefined,
        color: 'teal',
        expectedUpdatedAt: new Date('2026-12-10T10:00:00Z'),
      });
    });

    it.each([
      [{ name: ' , ' }],
      [{ color: 'black' }],
      [{}],
      [{ expected_updated_at: '2026-12-10T10:00:00Z' }],
      [{ name: 'vip', unknown: true }],
    ])('refuses %j with a ValidationError', (body) => {
      expect(() => validateUpdateContactTagBody(body)).toThrow(ValidationError);
    });
  });

  describe('validateMergeContactTagsBody (route 4)', () => {
    const target = generatePublicId('contactTag');
    const source = generatePublicId('contactTag');

    it('answers the source and target ids', () => {
      expect(
        validateMergeContactTagsBody({ source_tag_ids: [source], target_tag_id: target }),
      ).toEqual({ sourcePublicIds: [source], targetPublicId: target });
    });

    it.each([
      [{ source_tag_ids: [], target_tag_id: target }],
      [{ source_tag_ids: [source, source], target_tag_id: target }],
      [{ source_tag_ids: [target], target_tag_id: target }],
      [
        {
          source_tag_ids: Array.from({ length: 21 }, () => generatePublicId('contactTag')),
          target_tag_id: target,
        },
      ],
      [{ source_tag_ids: ['nope'], target_tag_id: target }],
      [{ source_tag_ids: [source] }],
    ])('refuses %j with a ValidationError', (body) => {
      expect(() => validateMergeContactTagsBody(body)).toThrow(ValidationError);
    });
  });
});
