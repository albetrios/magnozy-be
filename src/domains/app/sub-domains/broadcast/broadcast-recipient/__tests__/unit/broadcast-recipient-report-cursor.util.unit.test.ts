import { describe, expect, it } from 'vitest';
import { ValidationError } from '@/shared/errors/index.js';
import {
  broadcastRecipientReportFingerprint,
  broadcastRecipientReportSortValue,
  parseBroadcastRecipientReportCursor,
} from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient-report-cursor.util.js';
import { createOpaqueCursorFromRow } from '@/shared/utils/http/pagination.util.js';

const BROADCAST = 'brc_a1b2c3d4e5f6g7h8i9j0k';
const RECIPIENT = 'brr_a1b2c3d4e5f6g7h8i9j0k';
const SORT_TIMESTAMP = '2026-12-01T10:00:00.123456Z';

/** A cursor as `finishKeysetPage` mints it for a report row. */
function mint({
  sortValue = 'settled',
  publicId = RECIPIENT,
  filterFingerprint = broadcastRecipientReportFingerprint({
    broadcastPublicId: BROADCAST,
    status: undefined,
  }),
}: {
  sortValue?: string;
  publicId?: string;
  filterFingerprint?: string;
} = {}): string {
  return createOpaqueCursorFromRow({
    cursor_created_at: SORT_TIMESTAMP,
    id: 41,
    public_id: publicId,
    sort_value: sortValue,
    filter_fingerprint: filterFingerprint,
  });
}

/**
 * The recipient report's cursor (feat-launch-ui-api-gaps routes-final § 11.B-D7, 11.B-E1): bound to
 * one broadcast and one filter, carrying the waiting mark, the sort timestamp and the public id; any
 * other `after` is a `400` on `after`.
 */
describe('broadcast recipient report cursor', () => {
  const fingerprint = broadcastRecipientReportFingerprint({
    broadcastPublicId: BROADCAST,
    status: undefined,
  });

  it('binds the fingerprint to the broadcast and the filter', () => {
    expect(
      broadcastRecipientReportFingerprint({ broadcastPublicId: BROADCAST, status: 'tapped' }),
    ).not.toBe(fingerprint);
    expect(
      broadcastRecipientReportFingerprint({
        broadcastPublicId: 'brc_k0j9i8h7g6f5e4d3c2b1a',
        status: undefined,
      }),
    ).not.toBe(fingerprint);
    expect(
      broadcastRecipientReportFingerprint({ broadcastPublicId: BROADCAST, status: undefined }),
    ).toBe(fingerprint);
  });

  it('mints waiting or settled as the sort value', () => {
    expect(broadcastRecipientReportSortValue({ is_waiting: true })).toBe('waiting');
    expect(broadcastRecipientReportSortValue({ is_waiting: false })).toBe('settled');
  });

  it('reads no after as the first page', () => {
    expect(
      parseBroadcastRecipientReportCursor({ after: undefined, filterFingerprint: fingerprint }),
    ).toBeNull();
    expect(
      parseBroadcastRecipientReportCursor({ after: '', filterFingerprint: fingerprint }),
    ).toBeNull();
  });

  it('reads a minted cursor back into its three sort keys', () => {
    expect(
      parseBroadcastRecipientReportCursor({ after: mint(), filterFingerprint: fingerprint }),
    ).toEqual({ isWaiting: false, sortTimestamp: SORT_TIMESTAMP, publicId: RECIPIENT });
    expect(
      parseBroadcastRecipientReportCursor({
        after: mint({ sortValue: 'waiting' }),
        filterFingerprint: fingerprint,
      }),
    ).toMatchObject({ isWaiting: true });
  });

  it('answers 400 on after for a forged cursor, another filter, or a cursor of another list', () => {
    const otherFilter = broadcastRecipientReportFingerprint({
      broadcastPublicId: BROADCAST,
      status: 'failed',
    });
    for (const after of [
      'not-a-cursor',
      mint({ filterFingerprint: otherFilter }),
      mint({ sortValue: 'name' }),
      mint({ publicId: 'con_a1b2c3d4e5f6g7h8i9j0k' }),
    ]) {
      expect(() =>
        parseBroadcastRecipientReportCursor({ after, filterFingerprint: fingerprint }),
      ).toThrow(ValidationError);
    }
  });
});
