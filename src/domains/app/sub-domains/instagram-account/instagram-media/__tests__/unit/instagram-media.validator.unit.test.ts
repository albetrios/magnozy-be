import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  validateListInstagramMediaQuery,
  validateListInstagramPostsQuery,
  validateRefreshInstagramMedia,
} from '@/domains/app/sub-domains/instagram-account/instagram-media/instagram-media.validator.js';

/** The field named by the `ValidationError` a query raises. */
function failingFields(
  query: unknown,
  validate: (value: unknown) => unknown = validateListInstagramMediaQuery,
): string[] {
  try {
    validate(query);
  } catch (error) {
    expect(error).toBeInstanceOf(ValidationError);
    return ((error as ValidationError).errors ?? []).map((item) => item.field);
  }
  throw new Error('expected the query to fail');
}

/**
 * The pickers' query (routes 5–6, routes-final § 1.C.8, 1.C.9): Instagram's paging — `limit` 1–50,
 * default 25; `after` 1–1000 characters, passed back untouched; strict.
 */
describe('validateListInstagramMediaQuery', () => {
  it('defaults limit to 25 with no cursor', () => {
    expect(validateListInstagramMediaQuery({})).toEqual({ limit: 25 });
  });

  it('coerces limit from the query string and keeps the cursor as sent', () => {
    expect(
      validateListInstagramMediaQuery({
        limit: '50',
        after: 'QVFIUmlwbnFsM3N2cV9lZAFdCa0hDeV9qMVliT0Vu',
      }),
    ).toEqual({ limit: 50, after: 'QVFIUmlwbnFsM3N2cV9lZAFdCa0hDeV9qMVliT0Vu' });
    expect(validateListInstagramMediaQuery({ limit: '1' })).toEqual({ limit: 1 });
  });

  it.each(['0', '51', '2.5', 'many'])('refuses limit %s with 400 on limit', (limit) => {
    expect(failingFields({ limit })).toEqual(['limit']);
  });

  it('refuses an empty or over-long cursor with 400 on after', () => {
    expect(failingFields({ after: '' })).toEqual(['after']);
    expect(failingFields({ after: 'a'.repeat(1001) })).toEqual(['after']);
    expect(validateListInstagramMediaQuery({ after: 'a'.repeat(1000) }).after).toHaveLength(1000);
  });

  it('refuses an unknown query field', () => {
    expect(() => validateListInstagramMediaQuery({ offset: '10' })).toThrow(ValidationError);
  });
});

/** The post list's query: a page with its filters, or the named posts alone. */
describe('validateListInstagramPostsQuery', () => {
  it('keeps the page and the filters an open page of an older version sends', () => {
    expect(
      validateListInstagramPostsQuery({
        limit: '20',
        after: 'QVFIUmlwbnFsM3N2',
        kind: 'reel',
        media_type: 'video',
      }),
    ).toEqual({ limit: 20, after: 'QVFIUmlwbnFsM3N2', kind: 'reel', media_type: 'video' });
  });

  it('reads the named posts from one comma-separated value, at most 50', () => {
    expect(
      validateListInstagramPostsQuery({
        instagram_media_ids: '18030000000000001,18030000000000002',
      }).instagram_media_ids,
    ).toBe('18030000000000001,18030000000000002');
    const ids = (count: number) =>
      Array.from({ length: count }, (_, index) => String(index + 1)).join(',');
    expect(
      validateListInstagramPostsQuery({ instagram_media_ids: ids(50) }).instagram_media_ids,
    ).toBe(ids(50));
    expect(
      failingFields({ instagram_media_ids: ids(51) }, validateListInstagramPostsQuery),
    ).toEqual(['instagram_media_ids']);
  });

  it.each([
    ['nothing', ''],
    ['no id', 'my-post'],
    ['an id and nothing', '18030000000000001,'],
    ['an id twice', '18030000000000001,18030000000000001'],
  ])('refuses %s with 400 on instagram_media_ids', (_case, value) => {
    expect(
      new Set(failingFields({ instagram_media_ids: value }, validateListInstagramPostsQuery)),
    ).toEqual(new Set(['instagram_media_ids']));
  });

  it.each([{ after: 'cursor' }, { kind: 'post' }, { media_type: 'image' }])(
    'refuses named posts together with a page or a filter: %o',
    (extra) => {
      expect(
        failingFields(
          { instagram_media_ids: '18030000000000001', ...extra },
          validateListInstagramPostsQuery,
        ),
      ).toEqual(['instagram_media_ids']);
    },
  );
});

/** The refresh's body: nothing at all, or the posts whose links ended. */
describe('validateRefreshInstagramMedia', () => {
  it.each([undefined, null, {}])('reads the newest posts for the body %o', (body) => {
    expect(validateRefreshInstagramMedia(body)?.instagram_media_ids).toBeUndefined();
  });

  it('takes 1 to 50 different post ids', () => {
    const ids = (count: number) => Array.from({ length: count }, (_, index) => String(index + 1));
    expect(
      validateRefreshInstagramMedia({ instagram_media_ids: ids(50) })?.instagram_media_ids,
    ).toHaveLength(50);
    for (const refused of [[], ids(51), ['1', '1'], ['my-post'], '1']) {
      expect(
        failingFields({ instagram_media_ids: refused }, validateRefreshInstagramMedia).every(
          (field) => field.startsWith('instagram_media_ids'),
        ),
      ).toBe(true);
    }
  });

  it('refuses an unknown field', () => {
    expect(() => validateRefreshInstagramMedia({ limit: 200 })).toThrow(ValidationError);
  });
});
