import { describe, expect, it } from 'vitest';
import { CONTACT_EXPORT_FIXED_COLUMNS } from '@/domains/app/sub-domains/contact/contact-export/contact-export.constants.js';
import { contactExportHeaders } from '@/domains/app/sub-domains/contact/contact-export/contact-export-headers.util.js';

/** The headers of properties with these names, the fixed columns' left out. */
function propertyHeaders(labels: readonly string[]): string[] {
  return contactExportHeaders(labels.map((label) => ({ label }))).slice(
    CONTACT_EXPORT_FIXED_COLUMNS.length,
  );
}

describe('contactExportHeaders (bug 51)', () => {
  it("answers the fixed columns' API names, then each property's name untouched", () => {
    expect(contactExportHeaders([{ label: 'City' }, { label: 'શહેર' }])).toEqual([
      ...CONTACT_EXPORT_FIXED_COLUMNS,
      'City',
      'શહેર',
    ]);
  });

  it.each([
    ['the same name', ['City', 'City', 'City'], ['City', 'City (2)', 'City (3)']],
    ['another case', ['City', 'CITY'], ['City', 'CITY (2)']],
    ['a fixed column', ['Email', 'Tags'], ['Email (2)', 'Tags (2)']],
    ['other spacing', ['Home city', 'Home\u00A0 city'], ['Home city', 'Home\u00A0 city (2)']],
    ['an invisible character', ['City', 'Ci\u200Bty'], ['City', 'Ci\u200Bty (2)']],
    ['the other Unicode spelling', ['Caf\u00E9', 'Cafe\u0301'], ['Caf\u00E9', 'Cafe\u0301 (2)']],
    ['the formula guard', ['=Total', "'=Total"], ['=Total', "'=Total (2)"]],
  ])('numbers a later header that reads the same: %s', (_case, labels, headers) => {
    expect(propertyHeaders(labels)).toEqual(headers);
  });

  it("never takes another property's own name, whichever comes first", () => {
    expect(propertyHeaders(['City', 'City', 'City (2)'])).toEqual(['City', 'City (3)', 'City (2)']);
    expect(propertyHeaders(['City (2)', 'City', 'city'])).toEqual(['City (2)', 'City', 'city (3)']);
    expect(propertyHeaders(['City', 'City (2)', 'City (2)'])).toEqual([
      'City',
      'City (2)',
      'City (2) (2)',
    ]);
  });

  it('keeps names that only look alike: a joiner that changes the letters, another digit form', () => {
    const labels = ['क्ष', 'क्\u200Dष', 'm2', 'm²'];
    expect(propertyHeaders(labels)).toEqual(labels);
  });
});
