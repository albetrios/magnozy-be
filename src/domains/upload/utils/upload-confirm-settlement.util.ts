import { UPLOAD_STATUS } from '@/domains/upload/upload.constants.js';

/**
 * What a confirm's storage step concluded about the pending object: `verified` (checked and
 * published to the final key), `rejected` (a verdict against the object — missing, wrong size or
 * type, wrong magic bytes, an SVG that sanitizes to nothing) or `errored` (storage failed, or the
 * pending object changed between the check and the copy — no verdict).
 */
export type UploadConfirmVerdict = 'verified' | 'rejected' | 'errored';

/**
 * What a confirm does with the upload row it re-read under the row lock:
 * - `confirm` — still the PENDING row it checked, and verified: move it to UPLOADED.
 * - `fail` — still that PENDING row, and the object was refused: move it to FAILED.
 * - `already_confirmed` — a concurrent confirm moved it first: answer the confirmed upload, OK.
 * - `left_pending` — storage failed and nothing moved the row: leave it PENDING for a retry.
 * - `not_pending` — failed meanwhile, or re-keyed: nothing this confirm may change.
 * - `gone` — deleted while this confirm ran: remove what it published, answer not found.
 */
export type UploadConfirmSettlement =
  | 'confirm'
  | 'fail'
  | 'already_confirmed'
  | 'left_pending'
  | 'not_pending'
  | 'gone';

/**
 * Decides a confirm's {@link UploadConfirmSettlement} from the row as the row lock shows it and the
 * confirm's own {@link UploadConfirmVerdict} — a confirm moves the row only while it is still the
 * PENDING row, on the pending key, that this confirm checked.
 *
 * @remarks
 * An upload confirmed by a concurrent confirm is `already_confirmed` whatever this confirm's
 * verdict: the second of two confirms sent together finds the pending object already published
 * and deleted by the first, and that says nothing about the confirmed upload (edge-case run #11 —
 * it used to mark a good upload FAILED for good).
 */
export function decideUploadConfirmSettlement(options: {
  lockedRow: { status: string; file_key: string } | null;
  sourceKey: string;
  verdict: UploadConfirmVerdict;
}): UploadConfirmSettlement {
  const { lockedRow, sourceKey, verdict } = options;
  if (lockedRow === null) return 'gone';
  if (lockedRow.status === UPLOAD_STATUS.UPLOADED) return 'already_confirmed';
  if (lockedRow.status !== UPLOAD_STATUS.PENDING || lockedRow.file_key !== sourceKey) {
    return 'not_pending';
  }
  if (verdict === 'verified') return 'confirm';
  if (verdict === 'rejected') return 'fail';
  return 'left_pending';
}
