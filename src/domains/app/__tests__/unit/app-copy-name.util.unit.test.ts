import { describe, expect, it } from 'vitest';
import { buildCopyName } from '@/domains/app/app-copy-name.util.js';
import { AUTOMATION_DUPLICATE_NAME_SUFFIX } from '@/domains/app/sub-domains/automation/automation.constants.js';
import { BROADCAST_NAME_MAX_LENGTH } from '@/domains/app/sub-domains/broadcast/broadcast.constants.js';

/**
 * The one copy-name helper of the app domain (feat-launch-ui-api-gaps 11.A-D4, D19): the source's
 * name and the automation's " (copy)" suffix, the name cut so the whole fits the limit — never in
 * the middle of an emoji.
 */
describe('buildCopyName', () => {
  it('adds " (copy)" to a name that fits', () => {
    expect(buildCopyName({ name: 'Winter drop', maxLength: BROADCAST_NAME_MAX_LENGTH })).toBe(
      'Winter drop (copy)',
    );
    expect(AUTOMATION_DUPLICATE_NAME_SUFFIX).toBe(' (copy)');
  });

  it('cuts a name at the limit so the whole fits it', () => {
    const copy = buildCopyName({ name: 'x'.repeat(255), maxLength: BROADCAST_NAME_MAX_LENGTH });
    expect(copy).toHaveLength(BROADCAST_NAME_MAX_LENGTH);
    expect(copy).toBe(`${'x'.repeat(248)} (copy)`);
    const justFits = buildCopyName({ name: 'y'.repeat(248), maxLength: BROADCAST_NAME_MAX_LENGTH });
    expect(justFits).toBe(`${'y'.repeat(248)} (copy)`);
  });

  it('never ends the cut on half of an emoji', () => {
    // 247 letters then an emoji (two UTF-16 units): the cut at 248 would split it.
    const copy = buildCopyName({
      name: `${'z'.repeat(247)}😀tail`,
      maxLength: BROADCAST_NAME_MAX_LENGTH,
    });
    expect(copy).toBe(`${'z'.repeat(247)} (copy)`);
  });

  it('answers the suffix alone when the limit leaves no room for the name', () => {
    expect(buildCopyName({ name: 'Anything', maxLength: 3 })).toBe(' (copy)');
  });
});
