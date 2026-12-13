import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import { generatePublicId } from '@/shared/utils/identity/public-id.util.js';
import {
  validateCreateContactTagBody,
  validateMergeContactTagsBody,
  validateUpdateContactTagBody,
} from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.validator.js';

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
      ).toEqual({ channelAccountPublicId, name: 'Spring  VIP', color: 'teal' });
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
        name: 'Spring  Sale',
        color: undefined,
        expectedUpdatedAt: undefined,
      });
    });

    it('cuts a long name to 50 characters', () => {
      expect(validateUpdateContactTagBody({ name: 'x'.repeat(60) }).name).toHaveLength(50);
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
