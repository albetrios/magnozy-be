import { parseWithSchema } from '@/shared/utils/validation/parse-with-schema.util.js';
import { aiBroadcastMessageBodyDto, aiSuggestionsBodyDto } from './ai-writer.dto.js';
import type { AiBroadcastMessageInput, AiSuggestionInput } from './ai-writer.types.js';

/** A trimmed text, or `null` when absent or blank. */
function trimmedOrNull(value: string | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed.length === 0 ? null : trimmed;
}

/**
 * Parses route 15's body with the strict {@link aiSuggestionsBodyDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`, `errors[].field` the field) on an unknown `target` or
 * `trigger_type`, a `context` over 500 characters, or an unknown field.
 */
export function validateAiSuggestionsBody(data: unknown): AiSuggestionInput {
  const parsed = parseWithSchema({ schema: aiSuggestionsBodyDto, data });
  return {
    target: parsed.target,
    triggerType: parsed.trigger_type,
    context: trimmedOrNull(parsed.context),
  };
}

/**
 * Parses route 16's body with the strict {@link aiBroadcastMessageBodyDto}.
 *
 * @remarks
 * Failure modes: `ValidationError` (`400`) on a malformed `channel_account_id`, a `broadcast_name`
 * over 100 or a `current_text` over 1,000 characters, or an unknown field.
 */
export function validateAiBroadcastMessageBody(data: unknown): AiBroadcastMessageInput {
  const parsed = parseWithSchema({ schema: aiBroadcastMessageBodyDto, data });
  return {
    channelAccountPublicId: parsed.channel_account_id,
    broadcastName: trimmedOrNull(parsed.broadcast_name),
    currentText: trimmedOrNull(parsed.current_text),
  };
}
