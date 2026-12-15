import type { OrganizationPrincipalDatabaseScope } from '@/infrastructure/database/contexts/database-context.js';
import type { AutomationTriggerType } from '@/domains/app/sub-domains/automation/automation.constants.js';
import type { AiWriterTarget } from './ai-writer.constants.js';

/** A parsed `POST /app/ai/suggestions` body (route 15, 8.8). */
export interface AiSuggestionInput {
  target: AiWriterTarget;
  triggerType: AutomationTriggerType;
  /** Free text the writer folds in (trimmed; `null` when absent or blank). */
  context: string | null;
}

/** A parsed `POST /app/ai/broadcast-message` body (route 16, 8.8). */
export interface AiBroadcastMessageInput {
  channelAccountPublicId: string;
  /** Trimmed; `null` when absent or blank. */
  broadcastName: string | null;
  /** Trimmed; `null` when absent or blank. */
  currentText: string | null;
}

/** What the writer is given for a broadcast — never the account or any other organization data. */
export interface AiBroadcastMessageRequest {
  broadcastName: string | null;
  currentText: string | null;
}

/** The answer of route 15: `{ suggestions }` — 3–5 for a list target, one otherwise. */
export interface AiSuggestionsOutput {
  suggestions: string[];
}

/** The answer of route 16: `{ text }` — at most 1,000 characters. */
export interface AiBroadcastMessageOutput {
  text: string;
}

/** The caller of an AI route: the verified organization scope. */
export interface AiWriterCaller {
  scope: OrganizationPrincipalDatabaseScope;
}
