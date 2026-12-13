import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import { validateListBroadcastRecipientsQuery } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.validator.js';

/**
 * The recipient report's query (feat-launch-ui-api-gaps routes-final § 11.B.8, 11.B-E1): one optional
 * `status` of six, `after`, `limit` 1–100 (default 25), strict.
 */
describe('validateListBroadcastRecipientsQuery', () => {
  it('defaults the limit to 25 and leaves the filter and cursor out', () => {
    expect(validateListBroadcastRecipientsQuery({})).toEqual({
      status: undefined,
      limit: 25,
      after: undefined,
    });
  });

  it('accepts each of the six filter values (11.B-D6)', () => {
    for (const status of ['waiting', 'sent', 'skipped', 'failed', 'replied', 'tapped']) {
      expect(validateListBroadcastRecipientsQuery({ status, limit: '10' })).toMatchObject({
        status,
        limit: 10,
      });
    }
  });

  it('refuses an unknown status, a limit out of range and an unknown parameter with a 400', () => {
    for (const query of [
      { status: 'unknown' },
      { status: 'sent,failed' },
      { limit: '0' },
      { limit: '101' },
      { q: 'maya' },
    ]) {
      expect(() => validateListBroadcastRecipientsQuery(query), JSON.stringify(query)).toThrow(
        ValidationError,
      );
    }
  });
});
