import { z } from 'zod';
import { expectedUpdatedAtSchema } from '@/shared/utils/validation/record-fields.util.js';
import { trimmedStringMinMax } from '@/shared/utils/validation/validation.util.js';
import {
  channelAccountIdSchema,
  contactTagNameSchema,
} from '@/domains/app/sub-domains/contact/contact.dto.js';
import {
  CONTACT_TAG_COLORS,
  CONTACT_TAG_MERGE_SOURCES_MAX_COUNT,
} from './contact-tag.constants.js';

/** A tag public id in a path or body (`ctag_…`, checked for shape by the controller / validator). */
const contactTagPublicIdSchema = trimmedStringMinMax({ min: 1, max: 28 });

/**
 * Body of `POST /app/contact-tags` (feat-launch-ui-api-gaps routes-final § 9, 9-D1): the channel
 * account (`cha_…`), the name ({@link contactTagNameSchema} — A1's rule, 1–50 characters, case kept;
 * longer or invisible-only refused, never cut, fix-lane-three-and-five-edge-cases CT3, CT4) and one
 * of the ten colours. Strict.
 */
export const createContactTagBodyDto = z
  .object({
    channel_account_id: channelAccountIdSchema,
    name: contactTagNameSchema,
    color: z.enum(CONTACT_TAG_COLORS),
  })
  .strict();

/** The parsed body of {@link createContactTagBodyDto}. */
export type CreateContactTagBodyInput = z.infer<typeof createContactTagBodyDto>;

/** Path of the routes on one tag (routes 3 and 5). */
export const contactTagIdParamsDto = z
  .object({ contact_tag_id: contactTagPublicIdSchema })
  .strict();

/**
 * Body of `PATCH /app/contact-tags/{contact_tag_id}` (route 3, § 2.8): at least one of `name`
 * ({@link contactTagNameSchema}, as the create takes it) and `color` (CG9); optional
 * `expected_updated_at` (→ `409 contact_tag_changed`). Strict.
 */
export const updateContactTagBodyDto = z
  .object({
    name: contactTagNameSchema.optional(),
    color: z.enum(CONTACT_TAG_COLORS).optional(),
    expected_updated_at: expectedUpdatedAtSchema,
  })
  .strict()
  .refine((value) => value.name !== undefined || value.color !== undefined, {
    message: 'errors:validation.sendAtLeastOneField',
  });

/** The parsed body of {@link updateContactTagBodyDto}. */
export type UpdateContactTagBodyInput = z.infer<typeof updateContactTagBodyDto>;

/**
 * Body of `POST /app/contact-tags/merge` (route 4, § 2.8): `source_tag_ids` (1–20, distinct, not
 * the target) and `target_tag_id`. Strict.
 */
export const mergeContactTagsBodyDto = z
  .object({
    source_tag_ids: z
      .array(contactTagPublicIdSchema)
      .min(1)
      .max(CONTACT_TAG_MERGE_SOURCES_MAX_COUNT)
      .refine((ids) => new Set(ids).size === ids.length, {
        message: 'errors:validation.contactTagMergeSources',
      }),
    target_tag_id: contactTagPublicIdSchema,
  })
  .strict()
  .refine((value) => !value.source_tag_ids.includes(value.target_tag_id), {
    message: 'errors:validation.contactTagMergeSources',
    path: ['source_tag_ids'],
  });

/** The parsed body of {@link mergeContactTagsBodyDto}. */
export type MergeContactTagsBodyInput = z.infer<typeof mergeContactTagsBodyDto>;
