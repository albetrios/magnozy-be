import {
  AUTOMATION_TRIGGER_TYPE_GROUPS,
  type AutomationTriggerType,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import {
  AI_WRITER_BROADCAST_TEXT_MAX_LENGTH,
  AI_WRITER_LIST_MAX_ITEMS,
  AI_WRITER_LIST_MIN_ITEMS,
} from './ai-writer.constants.js';
import type { AiWriterPort } from './ai-writer.port.js';
import type { AiBroadcastMessageRequest, AiSuggestionInput } from './ai-writer.types.js';

/** A way to start's family: `comment`, `story`, `message`, `ad` or `tag`. */
type TriggerGroup = (typeof AUTOMATION_TRIGGER_TYPE_GROUPS)[AutomationTriggerType];

/** The most context words folded into a keyword or tag list. */
const CONTEXT_WORD_LIMIT = 3;

/** A topic folded into a sentence is cut to this many characters. */
const TOPIC_MAX_LENGTH = 60;

/** Words never taken from the context as a keyword or tag. */
const STOP_WORDS = new Set([
  'about',
  'and',
  'for',
  'from',
  'have',
  'our',
  'that',
  'the',
  'their',
  'this',
  'with',
  'your',
  'you',
]);

/** Default keywords per family, used after the context's own words. */
const DEFAULT_KEYWORDS: Record<TriggerGroup, readonly string[]> = {
  comment: ['info', 'price', 'link', 'details', 'yes'],
  story: ['info', 'link', 'price', 'details', 'love'],
  message: ['info', 'price', 'help', 'order', 'hello'],
  ad: ['info', 'price', 'offer', 'details', 'link'],
  tag: ['info', 'price', 'details', 'help', 'yes'],
};

/** Default tag names per family, used after the context's own words. */
const DEFAULT_TAGS: Record<TriggerGroup, readonly string[]> = {
  comment: ['commenter', 'interested', 'lead', 'engaged', 'follow-up'],
  story: ['story-fan', 'interested', 'lead', 'engaged', 'follow-up'],
  message: ['interested', 'lead', 'question', 'customer', 'follow-up'],
  ad: ['ad-lead', 'interested', 'lead', 'offer', 'follow-up'],
  tag: ['interested', 'lead', 'engaged', 'customer', 'follow-up'],
};

/** Where the contact came from, as the start of a reply. */
const SOURCE_PHRASE: Record<TriggerGroup, string> = {
  comment: 'Thanks for your comment',
  story: 'Thanks for your reply to our story',
  message: 'Thanks for your message',
  ad: 'Thanks for your interest in our ad',
  tag: 'Thanks for being with us',
};

/** The context's distinct, lower-case words (letters and digits, 3+ characters), in order. */
function contextWords(context: string | null): string[] {
  if (context === null) return [];
  const words = context.toLowerCase().match(/[\p{L}\p{N}]{3,}/gu) ?? [];
  return [...new Set(words.filter((word) => !STOP_WORDS.has(word)))];
}

/** The context as a short topic (`null` when absent), cut on a word at {@link TOPIC_MAX_LENGTH}. */
function topicOf(context: string | null): string | null {
  if (context === null) return null;
  const collapsed = context.replace(/\s+/g, ' ').trim();
  if (collapsed.length === 0) return null;
  if (collapsed.length <= TOPIC_MAX_LENGTH) return collapsed;
  const cut = collapsed.slice(0, TOPIC_MAX_LENGTH);
  const lastSpace = cut.lastIndexOf(' ');
  return lastSpace > 0 ? cut.slice(0, lastSpace) : cut;
}

/** ` about <topic>` or nothing. */
function aboutTopic(topic: string | null): string {
  return topic === null ? '' : ` about ${topic}`;
}

/** The context's words first, then the defaults, distinct, cut to {@link AI_WRITER_LIST_MAX_ITEMS}. */
function wordList({
  context,
  defaults,
}: {
  context: string | null;
  defaults: readonly string[];
}): string[] {
  const items = [...contextWords(context).slice(0, CONTEXT_WORD_LIMIT)];
  for (const fallback of defaults) {
    if (items.length >= AI_WRITER_LIST_MAX_ITEMS) break;
    if (!items.includes(fallback)) items.push(fallback);
  }
  // Every default list holds five distinct words, so the list always reaches the minimum.
  return items.length >= AI_WRITER_LIST_MIN_ITEMS
    ? items
    : [...defaults].slice(0, AI_WRITER_LIST_MIN_ITEMS);
}

/** Three quick replies for the family, folding the topic in. */
function replies({ group, topic }: { group: TriggerGroup; topic: string | null }): string[] {
  const source = SOURCE_PHRASE[group];
  return [
    `${source}! I just sent you the details${aboutTopic(topic)} in a DM.`,
    `Hi! Happy to help${aboutTopic(topic)} — check your messages.`,
    `${source}! Reply here with any question${aboutTopic(topic)} and we will answer.`,
  ];
}

/** One text for `hello`, `follow` or `message`. */
function singleText({
  target,
  group,
  topic,
}: {
  target: 'hello' | 'follow' | 'message';
  group: TriggerGroup;
  topic: string | null;
}): string {
  switch (target) {
    case 'hello':
      return `Hi! ${SOURCE_PHRASE[group]}. Want me to send you the details${aboutTopic(topic)}?`;
    case 'follow':
      return `Before I send it over, could you follow us? Tap the button below once you do and the details${aboutTopic(topic)} are yours.`;
    case 'message':
      return `Here is what you asked for${aboutTopic(topic)}. Let us know if you have any questions!`;
  }
}

/** Whitespace collapsed, the first letter upper case and a closing punctuation mark. */
function tidySentence(text: string): string {
  const collapsed = text
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  const capitalized = collapsed.charAt(0).toUpperCase() + collapsed.slice(1);
  return /[.!?…)]$/u.test(capitalized) ? capitalized : `${capitalized}.`;
}

/** The text cut to {@link AI_WRITER_BROADCAST_TEXT_MAX_LENGTH} characters. */
function capBroadcastText(text: string): string {
  return text.length <= AI_WRITER_BROADCAST_TEXT_MAX_LENGTH
    ? text
    : text.slice(0, AI_WRITER_BROADCAST_TEXT_MAX_LENGTH).trimEnd();
}

/** The closing line the local writer adds to a broadcast that has no question in it. */
const BROADCAST_CALL_TO_ACTION = 'Reply to this message and we will send you the details.';

/**
 * The `local` AI writer (feat-launch-ui-api-remainder 8-D2): deterministic English templates keyed by
 * the target and the way to start's family, folding the request's context words, broadcast name or
 * current text in — the same input always answers the same output.
 *
 * @remarks
 * - **Algorithm:** `keywords` and `tags` — the context's distinct words (3+ letters, common words
 *   dropped, at most three) then the family's defaults, 3–5 in all; `replies` — three replies opening
 *   with where the contact came from; `hello`, `follow`, `message` — one template each, the context
 *   as a topic (at most 60 characters). A broadcast — the current text tidied (whitespace, first
 *   letter, closing mark) plus a reply prompt when it asks nothing, else a short text naming the
 *   broadcast; at most 1,000 characters.
 * - **Failure modes:** none — pure.
 * - **Side effects:** none; no outside call, so it is safe in CI and E2E (8.10).
 */
export function createLocalAiWriter(): AiWriterPort {
  return {
    suggest: async (input: AiSuggestionInput) => {
      const group = AUTOMATION_TRIGGER_TYPE_GROUPS[input.triggerType];
      const topic = topicOf(input.context);
      switch (input.target) {
        case 'keywords':
          return wordList({ context: input.context, defaults: DEFAULT_KEYWORDS[group] });
        case 'tags':
          return wordList({ context: input.context, defaults: DEFAULT_TAGS[group] });
        case 'replies':
          return replies({ group, topic });
        default:
          return [singleText({ target: input.target, group, topic })];
      }
    },
    writeBroadcastMessage: async (input: AiBroadcastMessageRequest) => {
      if (input.currentText !== null) {
        const tidied = tidySentence(input.currentText);
        const text = tidied.includes('?') ? tidied : `${tidied}\n\n${BROADCAST_CALL_TO_ACTION}`;
        return capBroadcastText(text);
      }
      const name = topicOf(input.broadcastName);
      const opening =
        name === null ? 'Hi! We have something new for you.' : `Hi! News from us: ${name}.`;
      return capBroadcastText(`${opening} ${BROADCAST_CALL_TO_ACTION}`);
    },
  };
}
