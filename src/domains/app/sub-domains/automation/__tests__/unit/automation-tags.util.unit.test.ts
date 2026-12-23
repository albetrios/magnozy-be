import { describe, expect, it } from 'vitest';
import { cleanAutomationTags } from '@/domains/app/sub-domains/automation/automation-tags.util.js';

/** An automation's tag list as saved: one entry per word whatever its hidden Unicode spelling (fix-audience-tags-notes-and-filters TG1, bug 9). */
describe('cleanAutomationTags: one Unicode form', () => {
  it('saves the composed form and keeps two forms of one name once, in any case', () => {
    expect(
      cleanAutomationTags([
        'cafe\u0301',
        'caf\u00E9',
        'CAF\u00C9',
        '\u095B',
        '\u091C\u093C',
        'cafe',
      ]),
    ).toEqual(['caf\u00E9', '\u091C\u093C', 'cafe']);
  });
});
