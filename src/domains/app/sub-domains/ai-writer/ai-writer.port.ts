import type { AiBroadcastMessageRequest, AiSuggestionInput } from './ai-writer.types.js';

/**
 * The AI writer port (feat-launch-ui-api-remainder 8-D2): what writes the builder's suggestions and a
 * broadcast's text. The one implementation today is the deterministic `local` template writer
 * ({@link createLocalAiWriter}); a real model provider is a later implementation of this port.
 *
 * @remarks
 * A writer receives only the request's own words (target, way to start, context, broadcast name and
 * text) — never another organization's data, nor any stored row — and stores nothing (8.10).
 */
export interface AiWriterPort {
  /** 3–5 suggestions for `keywords`, `replies` and `tags`; exactly one otherwise. */
  suggest(input: AiSuggestionInput): Promise<string[]>;
  /** One broadcast text, at most 1,000 characters. */
  writeBroadcastMessage(input: AiBroadcastMessageRequest): Promise<string>;
}
