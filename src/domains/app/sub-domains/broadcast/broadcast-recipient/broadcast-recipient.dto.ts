import { z } from 'zod';
import { cursorPaginationSchema } from '@/shared/utils/http/pagination.util.js';
import { BROADCAST_RECIPIENT_REPORT_FILTERS } from './broadcast-recipient.constants.js';

/**
 * The query of the broadcast recipient report (feat-launch-ui-api-gaps § 11.B.8 —
 * `GET /app/broadcasts/{broadcast_id}/recipients`): one optional `status` filter (11.B-D6), the
 * opaque `after` cursor and `limit` (1–100, default 25); strict, so an unknown parameter is a `400`.
 */
export const listBroadcastRecipientsQueryDto = cursorPaginationSchema
  .extend({
    status: z.enum(BROADCAST_RECIPIENT_REPORT_FILTERS).optional(),
  })
  .strict();

/** The parsed query of {@link listBroadcastRecipientsQueryDto}. */
export type ListBroadcastRecipientsQueryInput = z.infer<typeof listBroadcastRecipientsQueryDto>;
