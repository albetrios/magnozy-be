/**
 * What an AI suggestion is for (feat-launch-ui-api-remainder 8-D5, D17): the builder's keyword list,
 * quick replies and contact tags (3–5 items each), or one text for the hello, the follow ask or a
 * message.
 */
export const AI_WRITER_TARGETS = [
  'keywords',
  'replies',
  'hello',
  'follow',
  'message',
  'tags',
] as const;

/** One value of {@link AI_WRITER_TARGETS}. */
export type AiWriterTarget = (typeof AI_WRITER_TARGETS)[number];

/** The targets answered with a list of 3–5 suggestions; every other target answers exactly one. */
export const AI_WRITER_LIST_TARGETS: readonly AiWriterTarget[] = ['keywords', 'replies', 'tags'];

/** The fewest suggestions a list target answers (8-D5). */
export const AI_WRITER_LIST_MIN_ITEMS = 3;

/** The most suggestions a list target answers (8-D5). */
export const AI_WRITER_LIST_MAX_ITEMS = 5;

/** `context` of a suggestion request: at most 500 characters (8.8). */
export const AI_WRITER_CONTEXT_MAX_LENGTH = 500;

/** `broadcast_name` of a broadcast request: at most 100 characters (8.8). */
export const AI_WRITER_BROADCAST_NAME_MAX_LENGTH = 100;

/** `current_text` of a broadcast request, and the text answered: at most 1,000 characters (8.8). */
export const AI_WRITER_BROADCAST_TEXT_MAX_LENGTH = 1_000;

/** The error reason both AI routes answer with `404` while `AI_WRITER_PROVIDER=off` (8-D3). */
export const AI_WRITER_DISABLED_REASON = 'ai_writer_disabled';
