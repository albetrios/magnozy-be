import { describe, expect, it } from 'vitest';
import {
  decideUploadConfirmSettlement,
  type UploadConfirmVerdict,
} from '@/domains/upload/utils/upload-confirm-settlement.util.js';

const SOURCE_KEY = 'pending/avatars/user_abcdefghijklmnopqrstu/a.png';
const FINAL_KEY = 'avatars/user_abcdefghijklmnopqrstu/a.png';
const VERDICTS: UploadConfirmVerdict[] = ['verified', 'rejected', 'errored'];

/**
 * A confirm re-reads its upload under the row lock delete takes too, and moves it only while it is
 * still the PENDING row, on the pending key, that the confirm checked (edge-case run #11, #29).
 */
describe('decideUploadConfirmSettlement', () => {
  const pendingRow = { status: 'PENDING', file_key: SOURCE_KEY };

  it.each([
    ['verified', 'confirm'],
    ['rejected', 'fail'],
    ['errored', 'left_pending'],
  ] as const)('moves the PENDING row it checked: %s → %s', (verdict, settlement) => {
    expect(
      decideUploadConfirmSettlement({ lockedRow: pendingRow, sourceKey: SOURCE_KEY, verdict }),
    ).toBe(settlement);
  });

  // #11: the second of two confirms sent together finds the pending object already published and
  // deleted by the first — a missing object, a failed copy — and must still answer OK.
  it.each(VERDICTS)(
    'answers an upload a concurrent confirm already confirmed, whatever its own verdict (%s)',
    (verdict) => {
      expect(
        decideUploadConfirmSettlement({
          lockedRow: { status: 'UPLOADED', file_key: FINAL_KEY },
          sourceKey: SOURCE_KEY,
          verdict,
        }),
      ).toBe('already_confirmed');
    },
  );

  // #29: the upload was deleted while the confirm checked and published it.
  it.each(VERDICTS)('answers gone for an upload deleted meanwhile (%s)', (verdict) => {
    expect(decideUploadConfirmSettlement({ lockedRow: null, sourceKey: SOURCE_KEY, verdict })).toBe(
      'gone',
    );
  });

  it.each(VERDICTS)('never moves an upload that failed meanwhile (%s)', (verdict) => {
    expect(
      decideUploadConfirmSettlement({
        lockedRow: { status: 'FAILED', file_key: SOURCE_KEY },
        sourceKey: SOURCE_KEY,
        verdict,
      }),
    ).toBe('not_pending');
  });

  it('never moves a PENDING row whose key is no longer the one this confirm checked', () => {
    expect(
      decideUploadConfirmSettlement({
        lockedRow: { status: 'PENDING', file_key: 'pending/avatars/user_other/b.png' },
        sourceKey: SOURCE_KEY,
        verdict: 'verified',
      }),
    ).toBe('not_pending');
  });
});
