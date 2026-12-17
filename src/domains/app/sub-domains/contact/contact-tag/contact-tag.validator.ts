import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { validatePublicIdParam } from '@/shared/utils/identity/public-id-param.util.js';
import {
  createContactTagBodyDto,
  mergeContactTagsBodyDto,
  updateContactTagBodyDto,
} from './contact-tag.dto.js';
import type { ContactTagColor } from './contact-tag.constants.js';
import type { ContactTagCreateInput } from './contact-tag.types.js';

/** Route 3's parsed body: the new name (A1's rule applied), colour and stale-check instant. */
export interface ContactTagChangeInput {
  name: string | undefined;
  color: ContactTagColor | undefined;
  expectedUpdatedAt: Date | undefined;
}

/** Route 4's parsed body: the source tags' and the target tag's public ids. */
export interface ContactTagMergeInput {
  sourcePublicIds: string[];
  targetPublicId: string;
}

/**
 * Parses the create's body (`POST /app/contact-tags`, feat-launch-ui-api-gaps 9-D1) with the
 * strict {@link createContactTagBodyDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) at `name` — "Write a tag name of 1 to 50 characters" —
 * when it is over 50 characters after A1's rule (refused, never cut) or shows nothing (only spaces
 * and invisible characters such as U+200B; fix-lane-three-and-five-edge-cases CT3, CT4), `color`
 * (not one of the ten), `channel_account_id` (missing or not a `cha_…` id), or an unknown field.
 */
export function validateCreateContactTagBody(data: unknown): ContactTagCreateInput {
  const parsed = parseWithSchema({ schema: createContactTagBodyDto, data });
  return {
    channelAccountPublicId: parsed.channel_account_id,
    name: parsed.name,
    color: parsed.color,
  };
}

/**
 * Parses route 3's body with the strict {@link updateContactTagBodyDto} (§ 2.8).
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a name over 50 characters after A1's rule (refused,
 * never cut) or showing nothing — invisible characters only too (L-D42; fix-lane-three-and-five-edge-cases
 * CT3, CT4) — a colour outside the ten, neither field sent, a malformed `expected_updated_at`, or an
 * unknown field.
 */
export function validateUpdateContactTagBody(data: unknown): ContactTagChangeInput {
  const parsed = parseWithSchema({ schema: updateContactTagBodyDto, data });
  return {
    name: parsed.name,
    color: parsed.color,
    expectedUpdatedAt:
      parsed.expected_updated_at === undefined ? undefined : new Date(parsed.expected_updated_at),
  };
}

/**
 * Parses route 4's body with the strict {@link mergeContactTagsBodyDto} (§ 2.8), then checks each
 * id's public-id shape.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on 0 or more than 20 sources, a repeated source, the
 * target among the sources, a malformed id (`source_tag_ids` / `target_tag_id`), or an unknown
 * field.
 */
export function validateMergeContactTagsBody(data: unknown): ContactTagMergeInput {
  const parsed = parseWithSchema({ schema: mergeContactTagsBodyDto, data });
  return {
    sourcePublicIds: parsed.source_tag_ids.map((value) =>
      validatePublicIdParam({ value, fieldName: 'source_tag_ids' }),
    ),
    targetPublicId: validatePublicIdParam({
      value: parsed.target_tag_id,
      fieldName: 'target_tag_id',
    }),
  };
}
