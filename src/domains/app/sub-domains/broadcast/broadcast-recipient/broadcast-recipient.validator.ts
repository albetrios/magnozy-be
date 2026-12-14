import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { listBroadcastRecipientsQueryDto } from './broadcast-recipient.dto.js';
import type { BroadcastRecipientListQuery } from './broadcast-recipient.types.js';

/**
 * Parses the recipient report's query (feat-launch-ui-api-gaps § 11.B.8) with the strict
 * {@link listBroadcastRecipientsQueryDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400 invalid_field`, `errors[].field` the parameter) on a `status`
 * outside the six filter values, a `limit` outside 1–100, an over-long `after`, or an unknown
 * parameter (11.B-E1). A well-formed `after` is checked against the broadcast and filter in the
 * service.
 */
export function validateListBroadcastRecipientsQuery(data: unknown): BroadcastRecipientListQuery {
  const parsed = parseWithSchema({ schema: listBroadcastRecipientsQueryDto, data });
  return {
    status: parsed.status,
    limit: parsed.limit,
    after: parsed.after,
  };
}
