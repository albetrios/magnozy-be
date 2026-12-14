import { z } from 'zod';
import { publicIdPatternFor } from '@/shared/utils/identity/public-id.util.js';
import { AUTOMATION_TRIGGER_TYPES } from '@/domains/app/sub-domains/automation/automation.constants.js';
import {
  AI_WRITER_BROADCAST_NAME_MAX_LENGTH,
  AI_WRITER_BROADCAST_TEXT_MAX_LENGTH,
  AI_WRITER_CONTEXT_MAX_LENGTH,
  AI_WRITER_TARGETS,
} from './ai-writer.constants.js';

/**
 * Body of `POST /app/ai/suggestions` (route 15, 8.8): `target` (one of the six), `trigger_type` (an
 * automation way to start), optional `context` (at most 500 characters). Strict.
 */
export const aiSuggestionsBodyDto = z
  .object({
    target: z.enum(AI_WRITER_TARGETS),
    trigger_type: z.enum(AUTOMATION_TRIGGER_TYPES),
    context: z
      .string()
      .max(AI_WRITER_CONTEXT_MAX_LENGTH)
      .optional()
      .meta({
        description: `Free text the writer folds in; at most ${AI_WRITER_CONTEXT_MAX_LENGTH} characters.`,
      }),
  })
  .strict();

/** The parsed body of {@link aiSuggestionsBodyDto}. */
export type AiSuggestionsBodyInput = z.infer<typeof aiSuggestionsBodyDto>;

/**
 * Body of `POST /app/ai/broadcast-message` (route 16, 8.8): `channel_account_id` (a `cha_…` id,
 * checked to be the organization's in the service), optional `broadcast_name` (at most 100
 * characters) and `current_text` (at most 1,000). Strict.
 */
export const aiBroadcastMessageBodyDto = z
  .object({
    channel_account_id: z
      .string()
      .regex(publicIdPatternFor('channelAccount'), 'errors:validation.invalidPublicId'),
    broadcast_name: z.string().max(AI_WRITER_BROADCAST_NAME_MAX_LENGTH).optional(),
    current_text: z.string().max(AI_WRITER_BROADCAST_TEXT_MAX_LENGTH).optional(),
  })
  .strict();

/** The parsed body of {@link aiBroadcastMessageBodyDto}. */
export type AiBroadcastMessageBodyInput = z.infer<typeof aiBroadcastMessageBodyDto>;
