import {
  REPAIR_DUTY_PIECE_SIZE,
  type RepairDutyContext,
  type RepairDutyOutcome,
  runRepairDutyPieces,
} from '@/infrastructure/queue/worker-runtime/repair-duty.util.js';
import {
  runGlobalRetentionWorkerJob,
  runOrganizationScopedWorkerJob,
} from '@/infrastructure/queue/worker-runtime/worker-processor.util.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  createRetentionContactRepository,
  createWorkerContactRepository,
} from '@/domains/app/sub-domains/contact/contact.repository.js';
import { createWorkerContactTagRepository } from '@/domains/app/sub-domains/contact/contact-tag/contact-tag.repository.js';

/**
 * The repair duty's job name: fold tag-count deltas into the counts (fix-dm-engine-hardening R5).
 *
 * @remarks
 * Notes: one of the every-minute repair duties (`INSTAGRAM_SEND_REPAIR_DUTY_JOB_NAMES`), ungated —
 * it never sends; the backlog alert tier is "repairs and sweeps" (D14).
 */
export const CONTACT_TAG_COUNT_FOLD_JOB_NAME = 'repair-tag-count-fold';

/**
 * Joins the organization's tags saved in two Unicode forms of one word (Round 5 bug 9), in its own
 * transaction before the fold. The deploy's migration joined every pair once; the release before it
 * can save one more until its last pod is gone, and that save's delta brings the organization here.
 * A failure is logged and the fold goes on: the next tag change brings it here again.
 */
async function mergeTagSpellings({
  organization,
  runInDatabaseSlot,
}: {
  organization: { organizationId: number; organizationPublicId: string };
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<void> {
  const { organizationId, organizationPublicId } = organization;
  try {
    const merged = await runInDatabaseSlot(() =>
      runOrganizationScopedWorkerJob({
        job: { organizationPublicId },
        processor: (databaseHandle) =>
          createWorkerContactTagRepository(databaseHandle).mergeStoredSpellings(organizationId),
      }),
    );
    if (merged > 0) {
      logger.info({ merged, organizationPublicId }, 'app.contact_tag.spellings_merged');
    }
  } catch (error) {
    logger.warn({ error, organizationPublicId }, 'app.contact_tag.spelling_merge_failed');
  }
}

/**
 * Folds every organization's pending tag-count deltas into `app.contact_tag_counts`, then recounts
 * one random tag of each folded organization from its live contacts (fix-dm-engine-hardening R5,
 * F14, CT3–CT5).
 *
 * @remarks
 * - **Algorithm:** a repair duty ({@link runRepairDutyPieces}): each piece lists up to
 *   {@link REPAIR_DUTY_PIECE_SIZE} organizations with deltas (retention scope, ids only), joins the
 *   tags of each saved in two Unicode forms (Round 5 bug 9 — {@link mergeTagSpellings}), then folds
 *   each inside its own organization scope — one transaction: the fold's single
 *   `DELETE … RETURNING` statement, the zero-count clean-up and the one-tag recount.
 * - **Failure modes:** one organization's failure is logged and skipped (its deltas stay for the
 *   next round, since a fold deletes only what it applies); a database error on the list ends
 *   the round.
 * - **Side effects:** the count rows; the deltas deleted; a tag in two spellings written as one.
 * - **Notes:** safe to run twice at once: a delta is deleted by exactly one fold. Ungated —
 *   it never sends.
 */
export async function runContactTagCountFoldDuty({
  context,
  runInDatabaseSlot,
}: {
  context: RepairDutyContext;
  runInDatabaseSlot: <T>(callback: () => Promise<T>) => Promise<T>;
}): Promise<RepairDutyOutcome> {
  return runRepairDutyPieces<number>({
    context,
    runPiece: async (cursor) => {
      const organizations = await runInDatabaseSlot(() =>
        runGlobalRetentionWorkerJob((databaseHandle) =>
          createRetentionContactRepository(databaseHandle).listOrganizationsWithTagCountDeltas({
            afterOrganizationId: cursor ?? 0,
            limit: REPAIR_DUTY_PIECE_SIZE,
          }),
        ),
      );
      let folded = 0;
      let corrected = 0;
      for (const organization of organizations) {
        await mergeTagSpellings({ organization, runInDatabaseSlot });
        try {
          const result = await runInDatabaseSlot(() =>
            runOrganizationScopedWorkerJob({
              job: { organizationPublicId: organization.organizationPublicId },
              processor: async (databaseHandle) => {
                const repository = createWorkerContactRepository(databaseHandle);
                const count = await repository.foldTagCountDeltas(organization.organizationId);
                const isCorrected = await repository.recountOneTagCount(
                  organization.organizationId,
                );
                return { count, isCorrected };
              },
            }),
          );
          folded += result.count;
          if (result.isCorrected) corrected += 1;
        } catch (error) {
          logger.warn(
            { error, organizationPublicId: organization.organizationPublicId },
            'app.contact_tag_count.fold_failed',
          );
        }
      }
      if (corrected > 0) {
        logger.info({ corrected }, 'app.contact_tag_count.drift_corrected');
      }
      const last = organizations.at(-1);
      return {
        done: folded,
        size: organizations.length,
        nextCursor:
          last === undefined || organizations.length < REPAIR_DUTY_PIECE_SIZE
            ? null
            : last.organizationId,
      };
    },
  });
}
