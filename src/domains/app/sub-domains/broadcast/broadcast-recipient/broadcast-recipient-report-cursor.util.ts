import { fieldValidationError } from '@/shared/errors/index.js';
import { computeListFilterFingerprint } from '@/shared/utils/http/list-query.util.js';
import { parseListCursor } from '@/shared/utils/http/pagination.util.js';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import type { BroadcastRecipientReportFilter } from './broadcast-recipient.constants.js';
import type { BroadcastRecipientReportCursor } from './broadcast-recipient.types.js';

/** The cursor `sort_value` of a row that is still `waiting` — the report lists those last. */
const WAITING_SORT_VALUE = 'waiting';

/** The cursor `sort_value` of a row with a result (`sent`, `skipped`, `failed`, `unknown`). */
const SETTLED_SORT_VALUE = 'settled';

/**
 * The fingerprint a report cursor is minted under (feat-launch-ui-api-gaps § 11.B-D7): the broadcast
 * and the one `status` filter, so a cursor never continues another broadcast's or filter's pages.
 *
 * @remarks
 * Pure.
 */
export function broadcastRecipientReportFingerprint({
  broadcastPublicId,
  status,
}: {
  broadcastPublicId: string;
  status: BroadcastRecipientReportFilter | undefined;
}): string {
  return computeListFilterFingerprint({
    q: undefined,
    sort: 'report',
    order: 'desc',
    filters: { broadcast_id: broadcastPublicId, status: status ?? null },
  });
}

/**
 * The cursor `sort_value` a report row mints (11.B-D7's first key): `waiting` or `settled`.
 *
 * @remarks
 * Pure.
 */
export function broadcastRecipientReportSortValue(row: { is_waiting: boolean }): string {
  return row.is_waiting ? WAITING_SORT_VALUE : SETTLED_SORT_VALUE;
}

/**
 * Reads the report's `after` (11.B-D7, 11.B-E1): `null` for the first page, else the last row's three
 * sort keys.
 *
 * @remarks
 * - **Algorithm:** decodes the opaque cursor (`parseListCursor`), then requires the fingerprint of
 *   this broadcast and filter, a `waiting` / `settled` sort value and a `brr_…` public id.
 * - **Failure modes:** an `after` that is not such a cursor — edited, minted by another list, under
 *   another filter or another broadcast, or under a rotated key — throws `400` named on `after`
 *   (`errors:validation.invalidPagination`, 11.B-E1).
 * - **Side effects:** none.
 */
export function parseBroadcastRecipientReportCursor({
  after,
  filterFingerprint,
}: {
  after: string | undefined;
  filterFingerprint: string;
}): BroadcastRecipientReportCursor | null {
  if (after === undefined || after.length === 0) {
    return null;
  }
  const cursor = parseListCursor(after);
  const sortValue = cursor?.sort_value;
  const publicId = cursor?.public_id;
  if (
    cursor === null ||
    cursor.filter_fingerprint !== filterFingerprint ||
    (sortValue !== WAITING_SORT_VALUE && sortValue !== SETTLED_SORT_VALUE) ||
    publicId === undefined ||
    !publicIdPatternFor('broadcastRecipient').test(publicId)
  ) {
    throw fieldValidationError({
      field: 'after',
      messageKey: 'errors:validation.invalidPagination',
    });
  }
  return {
    isWaiting: sortValue === WAITING_SORT_VALUE,
    sortTimestamp: cursor.created_at,
    publicId,
  };
}
