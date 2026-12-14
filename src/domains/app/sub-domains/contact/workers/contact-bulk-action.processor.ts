import { PRINCIPAL_SCOPE } from '@/infrastructure/database/contexts/database-context.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import type { ContactService } from '@/domains/app/sub-domains/contact/contact.service.js';
import {
  type ContactBulkActionTaskInput,
  toContactBulkActionPieceInput,
} from '@/domains/app/sub-domains/contact/queues/contact-bulk-action.job.schema.js';

/**
 * Works one piece of a bulk contact change (WC-36, CT7 — the `contact-bulk-action` task, ROUTE row
 * R46) — a tag or pause piece of 500, or a bulk delete piece of 100 (feat-audience CB5, WC-3) — and
 * chains the next.
 *
 * @remarks
 * - **Algorithm:** the piece in one unit of work in a database slot, in the job's scope — the
 *   organization and the acting user (so the pause names her); a piece that was not the last adds
 *   the next piece (`pieceNumber + 1`, the cursor from this piece) after the commit. The piece
 *   re-reads its row's status under the row lock first, so a delete restored inside its grace
 *   window (`cancelled`, feat-launch-ui-api-gaps 10-D4) erases nobody and ends the chain. A bulk
 *   delete's first piece is queued `CONTACT_BULK_DELETE_GRACE_SECONDS` delayed (10-D2); one that
 *   still runs before its `restore_until` on the database clock (an early worker, a skewed clock)
 *   erases nobody and goes back to the queue for the rest of the window through `returnTicket` —
 *   the same job, no try used — logged `app.contact.bulk_action.grace_wait`.
 * - **Failure modes:** a database error propagates (the task's one attempt, then the dead letter —
 *   committed pieces stay, a replay re-runs this piece and writes nothing twice); an add error of
 *   the next piece propagates too, so the dead letter keeps the chain's place. A stored filter that
 *   no longer reads, or names a reference that is gone, ends the action row `failed` in the piece's
 *   unit and touches nobody (feat-audience CB1, CBC3) — logged
 *   (`app.contact.bulk_action.filter_unreadable`), no next piece; so does a delete without its
 *   snapshot (a delete queued before it — AU-D34), logged `app.contact.bulk_action.snapshot_missing`.
 * - **Side effects:** the piece's contacts, tag counts, tag events, pause steps or erasure steps
 *   (a delete — of its snapshot's next ids, never a re-run filter); the next job, or this job put
 *   back delayed.
 * - **Notes:** channel-neutral — the app container wraps it as an Instagram task handler (S19), so
 *   `contact/` imports no channel (CTC12).
 */
export async function runContactBulkActionPiece({
  contactService,
  organizationPublicId,
  taskInput,
  runInDatabaseSlot,
  enqueuePiece,
  returnTicket,
}: {
  contactService: Pick<ContactService, 'applyBulkActionPiece'>;
  organizationPublicId: string;
  taskInput: ContactBulkActionTaskInput;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
  enqueuePiece: (input: {
    organizationPublicId: string;
    taskInput: ContactBulkActionTaskInput;
  }) => Promise<void>;
  /** Puts this job back `delayMilliseconds` later with no try used — the ticket context's. */
  returnTicket: (delayMilliseconds: number) => Promise<never>;
}): Promise<void> {
  const scope = PRINCIPAL_SCOPE.JOB(
    taskInput.actorUserPublicId === ''
      ? { organizationPublicId }
      : { organizationPublicId, userPublicId: taskInput.actorUserPublicId },
  );
  const piece = await runInDatabaseSlot(() =>
    contactService.applyBulkActionPiece({
      scope,
      input: toContactBulkActionPieceInput(taskInput),
    }),
  );
  if (piece.isFilterUnreadable === true || piece.isSnapshotMissing === true) {
    // The stored filter no longer reads (or names a gone reference), or a delete has no snapshot:
    // the row ended `failed`, nobody was touched, no next piece (feat-audience CBC3, AU-D34).
    logger.warn(
      {
        organizationPublicId,
        channelAccountPublicId: taskInput.channelAccountPublicId,
        action: taskInput.action,
        pieceNumber: taskInput.pieceNumber,
      },
      piece.isSnapshotMissing === true
        ? 'app.contact.bulk_action.snapshot_missing'
        : 'app.contact.bulk_action.filter_unreadable',
    );
    return;
  }
  if (piece.graceRemainingMilliseconds !== undefined) {
    // A bulk delete's piece before its restore_until: nobody erased, nothing committed — back to
    // the queue for the rest of the window (feat-launch-ui-api-gaps 10-D2).
    logger.info(
      {
        organizationPublicId,
        channelAccountPublicId: taskInput.channelAccountPublicId,
        pieceNumber: taskInput.pieceNumber,
        graceRemainingMilliseconds: piece.graceRemainingMilliseconds,
      },
      'app.contact.bulk_action.grace_wait',
    );
    await returnTicket(piece.graceRemainingMilliseconds);
    return;
  }
  logger.info(
    {
      organizationPublicId,
      channelAccountPublicId: taskInput.channelAccountPublicId,
      action: taskInput.action,
      pieceNumber: taskInput.pieceNumber,
      changedCount: piece.changedCount,
      isLastPiece: piece.isLastPiece,
    },
    'app.contact.bulk_action.piece_done',
  );
  if (piece.isLastPiece) return;
  await enqueuePiece({
    organizationPublicId,
    taskInput: {
      ...taskInput,
      pieceNumber: taskInput.pieceNumber + 1,
      afterContactPublicId: piece.lastContactPublicId,
    },
  });
}
