import { join } from 'node:path';
import i18next from 'i18next';
import Backend from 'i18next-fs-backend';
import { beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { ValidationError } from '@/shared/errors/index.js';
import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import {
  dropLeadingAt,
  dropLeadingAtAndSpaces,
  escapeLikePattern,
  slugFromText,
  storableJsonValue,
  storableString,
  trimmedEmail,
  trimmedSlug,
  trimmedString,
  trimmedStringMinMax,
} from '@/shared/utils/validation/validation.util.js';

const NUL = '\u0000';
const ZERO_WIDTH_SPACE = '\u200b';
const ZERO_WIDTH_JOINER = '\u200d';

/** The error `parseWithSchema` throws for `data`, which the schema must refuse. */
function refusalOf({ schema, data }: { schema: z.ZodType; data: unknown }): ValidationError {
  try {
    parseWithSchema({ schema, data });
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return error as ValidationError;
  }
  throw new Error('expected the input to be refused');
}

describe('validation.util', () => {
  describe('storableString', () => {
    it('keeps the text exactly as sent, whitespace included', () => {
      expect(storableString().parse('  hello\n')).toBe('  hello\n');
      expect(storableString().parse(`${ZERO_WIDTH_SPACE}`)).toBe(ZERO_WIDTH_SPACE);
    });

    it.each([NUL, `a${NUL}`, `${NUL}a`, `a${NUL}b`, ` ${NUL} `])(
      'refuses %j with the NUL message key (bug #6, #13, #17, #35)',
      (text) => {
        const result = storableString().safeParse(text);
        expect(result.success).toBe(false);
        expect(result.error?.issues[0]?.message).toBe('errors:validation.nulCharacter');
      },
    );

    it('keeps the length bounds a caller chains', () => {
      expect(storableString().min(1).safeParse('').success).toBe(false);
      expect(storableString().max(3).safeParse('abcd').success).toBe(false);
    });
  });

  describe('storableJsonValue', () => {
    it('accepts any JSON value without a NUL', () => {
      for (const value of ['text', 7, true, null, ['a', 1], { key: { list: ['b'] } }]) {
        expect(storableJsonValue().parse(value)).toEqual(value);
      }
    });

    it('refuses a NUL in a string at any depth, an object key included', () => {
      for (const value of [`a${NUL}`, ['a', [`b${NUL}`]], { key: { [`k${NUL}`]: 'v' } }]) {
        expect(storableJsonValue().safeParse(value).success).toBe(false);
      }
    });
  });

  describe('trimmedString', () => {
    it('trims whitespace', () => {
      expect(trimmedString().parse('  hello  ')).toBe('hello');
    });

    it('refuses a NUL instead of stripping it', () => {
      expect(trimmedString().safeParse(`  team${NUL}  `).error?.issues[0]?.message).toBe(
        'errors:validation.nulCharacter',
      );
      expect(trimmedString().safeParse(NUL).success).toBe(false);
    });

    it.each([
      ZERO_WIDTH_SPACE.repeat(3),
      `  ${ZERO_WIDTH_SPACE} \u2060 `,
      '\ufeff\u00ad',
      `${ZERO_WIDTH_JOINER}\u200c`,
      '\u3164',
    ])('reads %j — invisible characters only — as empty (bug #7)', (text) => {
      expect(trimmedString().parse(text)).toBe('');
      expect(trimmedString().min(1).safeParse(text).success).toBe(false);
    });

    it('keeps every invisible character inside real text', () => {
      const developer = `👩${ZERO_WIDTH_JOINER}💻`;
      expect(trimmedString().parse(`  ${developer}  `)).toBe(developer);
      expect(trimmedString().parse(`Acme${ZERO_WIDTH_SPACE}Studio`)).toBe(
        `Acme${ZERO_WIDTH_SPACE}Studio`,
      );
      expect(trimmedString().parse('co\u00adoperative')).toBe('co\u00adoperative');
    });
  });

  describe('trimmedStringMinMax', () => {
    it('enforces min and max after trim', () => {
      expect(trimmedStringMinMax({ min: 2, max: 5 }).parse(' ab ')).toBe('ab');
      expect(() => trimmedStringMinMax({ min: 2, max: 5 }).parse(' a ')).toThrow();
      expect(() => trimmedStringMinMax({ min: 2, max: 5 }).parse(' abcdef ')).toThrow();
    });

    it('refuses a name of three zero-width spaces with min 1 (bug #7)', () => {
      expect(
        trimmedStringMinMax({ min: 1, max: 255 }).safeParse(ZERO_WIDTH_SPACE.repeat(3)).success,
      ).toBe(false);
    });

    it('refuses a name with a NUL (bug #6)', () => {
      expect(trimmedStringMinMax({ min: 1, max: 255 }).safeParse(`Acme${NUL}`).success).toBe(false);
    });
  });

  describe('the 400 a request gets', () => {
    beforeAll(async () => {
      await i18next.use(Backend).init({
        lng: 'en',
        fallbackLng: 'en',
        ns: ['errors'],
        defaultNS: 'errors',
        preload: ['en', 'es'],
        backend: { loadPath: join(process.cwd(), 'src/shared/locales/{{lng}}/{{ns}}.json') },
      });
    });

    it('names the snake_case field and translates the NUL message in every language', () => {
      const schema = z.object({ display_name: trimmedStringMinMax({ min: 1, max: 255 }) }).strict();
      const refusal = refusalOf({ schema, data: { display_name: `Acme${NUL}` } });
      expect(refusal.statusCode).toBe(400);
      expect(refusal.errors).toEqual([
        {
          field: 'display_name',
          message: 'Must not contain the NUL character (U+0000)',
          localizedMessages: {
            en: 'Must not contain the NUL character (U+0000)',
            es: 'No debe contener el carácter NUL (U+0000)',
          },
        },
      ]);
    });

    it('names the field of an invisible-only value as too short', () => {
      const schema = z.object({ display_name: trimmedStringMinMax({ min: 1, max: 255 }) }).strict();
      const refusal = refusalOf({ schema, data: { display_name: ZERO_WIDTH_SPACE.repeat(3) } });
      expect(refusal.errors?.map((item) => item.field)).toEqual(['display_name']);
    });
  });

  describe('trimmedSlug', () => {
    it('accepts valid lowercase slug', () => {
      expect(trimmedSlug().parse('demo-org')).toBe('demo-org');
    });

    it('rejects invalid slug characters', () => {
      expect(() => trimmedSlug().parse('Demo Org')).toThrow();
      expect(() => trimmedSlug().parse('demo_org')).toThrow();
    });

    it('rejects empty slug after trim', () => {
      expect(() => trimmedSlug().parse('   ')).toThrow();
    });
  });

  describe('dropLeadingAt', () => {
    it('drops one leading @ only, as an Instagram name is written (fix-lane-nine-edge-cases C2)', () => {
      expect(dropLeadingAt('@ana_shop')).toBe('ana_shop');
      expect(dropLeadingAt('@@ana')).toBe('@ana');
      expect(dropLeadingAt('@')).toBe('');
    });

    it('keeps text with no leading @ as typed, an @ inside included', () => {
      expect(dropLeadingAt('ana_shop')).toBe('ana_shop');
      expect(dropLeadingAt('ana@shop.com')).toBe('ana@shop.com');
      expect(dropLeadingAt(' @ana')).toBe(' @ana');
      expect(dropLeadingAt('')).toBe('');
    });
  });

  describe('dropLeadingAtAndSpaces', () => {
    it('drops one leading @ and the spaces after it (fix-lane-nine-edge-cases C2, #57, #65)', () => {
      expect(dropLeadingAtAndSpaces('@ ana')).toBe('ana');
      expect(dropLeadingAtAndSpaces('@ \t ana shop')).toBe('ana shop');
      expect(dropLeadingAtAndSpaces('@ana')).toBe('ana');
      expect(dropLeadingAtAndSpaces('@')).toBe('');
      expect(dropLeadingAtAndSpaces('@ ')).toBe('');
    });

    it('drops nothing when another @ would lead, so a second read changes nothing', () => {
      expect(dropLeadingAtAndSpaces('@@ana')).toBe('@@ana');
      expect(dropLeadingAtAndSpaces('@ @ana')).toBe('@ @ana');
      for (const typed of ['@@ana', '@ @ana', '@ ana', '@ana', 'ana', '@', '@ ', ' @ana']) {
        const once = dropLeadingAtAndSpaces(typed);
        expect(dropLeadingAtAndSpaces(once)).toBe(once);
      }
    });

    it('keeps an @ that does not lead and the spaces inside; leading spaces go either way', () => {
      expect(dropLeadingAtAndSpaces('ana @shop')).toBe('ana @shop');
      expect(dropLeadingAtAndSpaces('ana@shop.com')).toBe('ana@shop.com');
      expect(dropLeadingAtAndSpaces(' ana')).toBe('ana');
    });
  });

  describe('escapeLikePattern', () => {
    it('escapes SQL LIKE wildcards and backslashes', () => {
      expect(escapeLikePattern('100%_off\\sale')).toBe('100\\%\\_off\\\\sale');
    });

    it('leaves strings without wildcards unchanged', () => {
      expect(escapeLikePattern('acme')).toBe('acme');
    });
  });

  describe('trimmedEmail', () => {
    it('accepts valid email and lowercases it', () => {
      expect(trimmedEmail().parse('User@Example.COM')).toBe('user@example.com');
    });

    it('trims whitespace', () => {
      expect(trimmedEmail().parse('  user@example.com  ')).toBe('user@example.com');
    });

    it('rejects invalid email format', () => {
      expect(() => trimmedEmail().parse('not-an-email')).toThrow();
      expect(() => trimmedEmail().parse('@nodomain.com')).toThrow();
    });

    it('accepts non-Gmail addresses with plus in local part', () => {
      expect(trimmedEmail().parse('user+tag@example.com')).toBe('user+tag@example.com');
      expect(trimmedEmail().parse('user+label@company.co.uk')).toBe('user+label@company.co.uk');
    });

    it('rejects Gmail addresses with plus in local part', () => {
      expect(() => trimmedEmail().parse('user+tag@gmail.com')).toThrow();
      expect(() => trimmedEmail().parse('user+label@gmail.com')).toThrow();
      expect(() => trimmedEmail().parse('  name+filter@GMAIL.COM  ')).toThrow();
    });

    it('rejects Googlemail addresses with plus in local part', () => {
      expect(() => trimmedEmail().parse('user+tag@googlemail.com')).toThrow();
    });

    it('accepts Gmail and Googlemail without plus', () => {
      expect(trimmedEmail().parse('user@gmail.com')).toBe('user@gmail.com');
      expect(trimmedEmail().parse('user@googlemail.com')).toBe('user@googlemail.com');
    });
  });

  describe('slugFromText', () => {
    it('makes a kebab slug that trimmedSlug accepts', () => {
      const slug = slugFromText({ text: '  Café Ölberg & Co. ', maxLength: 100 });
      expect(slug).toBe('cafe-olberg-co');
      expect(trimmedSlug().parse(slug)).toBe(slug);
    });

    it('cuts to the length without a trailing hyphen, and gives empty text for no letter or digit', () => {
      expect(slugFromText({ text: 'Acme Studio Group', maxLength: 12 })).toBe('acme-studio');
      expect(slugFromText({ text: '🌸 — 🌸', maxLength: 100 })).toBe('');
    });

    it('drops the leading and trailing hyphens and keeps one between words', () => {
      expect(slugFromText({ text: '--- a -- b ---', maxLength: 100 })).toBe('a-b');
      expect(slugFromText({ text: '-', maxLength: 100 })).toBe('');
      expect(slugFromText({ text: 'ab cd', maxLength: 3 })).toBe('ab');
    });

    it('stays linear on a long run of separators (no backtracking)', () => {
      const separators = `a${' -'.repeat(100_000)}!`;
      const startedAt = performance.now();
      expect(slugFromText({ text: separators, maxLength: 100 })).toBe('a');
      expect(slugFromText({ text: `${'-'.repeat(200_000)}x`, maxLength: 100 })).toBe('x');
      expect(performance.now() - startedAt).toBeLessThan(1_000);
    });
  });
});
