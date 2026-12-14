import { z } from 'zod';

/**
 * Query of `GET /app/onboarding/checklist` (feat-launch-ui-api-remainder R8): the checklist takes
 * no query today; the schema is reserved for future query params.
 */
export const readOnboardingChecklistQueryDto = z.object({}).strict();

/** Validated query inferred from {@link readOnboardingChecklistQueryDto}. */
export type ReadOnboardingChecklistQueryInput = z.infer<typeof readOnboardingChecklistQueryDto>;
