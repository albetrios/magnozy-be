import {
  AUTOMATION_ANY_KEYWORD_TRIGGER_TYPES,
  AUTOMATION_NEXT_TARGET_SCOPES,
  type AutomationKeywordMatchMode,
  type AutomationTargetScope,
  type AutomationTriggerType,
  type AutomationWindowState,
} from '@/domains/app/sub-domains/automation/automation.constants.js';
import type { AutomationExactTarget } from '@/domains/app/sub-domains/automation/automation.types.js';
import { contactTagKey } from '@/domains/app/sub-domains/contact/contact.validator.js';

/**
 * The automation fields the matching rules read (plan §4.3, §4.4) — a row of `app.automations` fits.
 */
export interface AutomationMatchCandidate {
  id: number;
  created_at: Date;
  /** The latest go-live (change-automation-lifecycle AL5); `null` when never live — newest wins. */
  published_at: Date | null;
  trigger_type: string;
  also_start_from: readonly string[];
  target_scope: string;
  /**
   * A `next` / `next_live` automation's lock (`waiting` · `linked`, AU20, feat-automation-messages
   * AM9); absent on rows read before it.
   */
  next_post_status?: string | null;
  target_instagram_media_id: string | null;
  target_instagram_story_id: string | null;
  target_starts_at: Date | null;
  target_ends_at: Date | null;
  keywords: readonly string[];
  /**
   * How the keywords match (feat-automation-triggers AT4); absent on rows read before it — then
   * today's rule (`similar`, T-D28).
   */
  keyword_match?: string;
  ad_id: string | null;
  ref_code: string | null;
  starter_questions: readonly string[];
  trigger_tag: string | null;
  /** A `mention` automation's sources (feat-instagram-engage IM3); absent on rows read before it. */
  mention_sources?: readonly string[];
}

/** A chosen automation and the way to start the run takes from it (the "also start from" one's). */
export interface AutomationMatch<T extends AutomationMatchCandidate> {
  automation: T;
  /** How the run starts — the automation's own way, or the event's kind through "also start from". */
  triggerType: AutomationTriggerType;
}

/** The shortest word that may match with one wrong letter (D39, D60 — AU17). */
export const AUTOMATION_KEYWORD_CLOSE_MATCH_MIN_LETTERS = 5;

/** A keyword match: which keyword, and whether as written (`exact`) or with one wrong letter (`close`). */
export interface AutomationKeywordMatch {
  keyword: string;
  kind: 'exact' | 'close';
}

/** The emoji variation selector (U+FE0F): ❤ and ❤️ are one symbol, with and without it. */
const EMOJI_VARIATION_SELECTOR = /\uFE0F/gu;

/**
 * A text as every match mode reads it, the keyword's side and the text's
 * (fix-lane-three-and-five-edge-cases AU2, AU3, D8, D9, D28): lowercased, in Unicode NFC — so a
 * letter typed as one character (é, U+00E9) and as a letter plus its accent (e + U+0301) read the
 * same — and without the emoji variation selector U+FE0F, so ❤ and ❤️ are one keyword in every mode
 * (`contains` and `similar` as well as `exact`), inside an emoji sequence (❤️‍🔥) too.
 */
function foldForMatch(text: string): string {
  return text.toLowerCase().normalize('NFC').replace(EMOJI_VARIATION_SELECTOR, '');
}

/** The words of a folded text ({@link foldForMatch}): runs of letters, marks and digits (any script). */
function wordsOf(foldedText: string): string[] {
  return foldedText.match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

/** Whether two words differ by at most one letter — one changed, added or missing (edit distance ≤ 1). */
function isOneLetterApart({ left, right }: { left: string; right: string }): boolean {
  const leftLetters = [...left];
  const rightLetters = [...right];
  if (Math.abs(leftLetters.length - rightLetters.length) > 1) return false;
  let leftIndex = 0;
  let rightIndex = 0;
  let differences = 0;
  while (leftIndex < leftLetters.length && rightIndex < rightLetters.length) {
    if (leftLetters[leftIndex] === rightLetters[rightIndex]) {
      leftIndex += 1;
      rightIndex += 1;
      continue;
    }
    differences += 1;
    if (differences > 1) return false;
    if (leftLetters.length > rightLetters.length) leftIndex += 1;
    else if (rightLetters.length > leftLetters.length) rightIndex += 1;
    else {
      leftIndex += 1;
      rightIndex += 1;
    }
  }
  return differences + (leftLetters.length - leftIndex) + (rightLetters.length - rightIndex) <= 1;
}

/**
 * Whether a keyword's words stand together and in order among the text's words, each a word of 5+
 * letters allowed one wrong letter, a shorter one only as written (AU17, D60).
 */
function isCloseKeywordMatch({
  keywordWords,
  textWords,
}: {
  keywordWords: readonly string[];
  textWords: readonly string[];
}): boolean {
  if (keywordWords.length === 0) return false;
  for (let start = 0; start + keywordWords.length <= textWords.length; start += 1) {
    const isMatch = keywordWords.every((keywordWord, offset) => {
      const textWord = textWords[start + offset] ?? '';
      if (textWord === keywordWord) return true;
      return (
        [...keywordWord].length >= AUTOMATION_KEYWORD_CLOSE_MATCH_MIN_LETTERS &&
        isOneLetterApart({ left: keywordWord, right: textWord })
      );
    });
    if (isMatch) return true;
  }
  return false;
}

/**
 * Where a time stands against an automation's active window (feat-automation-triggers AT5, T-D30):
 * `upcoming` before `active_starts_at`, `ended` from `active_ends_at` on (the window is half-open —
 * the start counts, the end does not), else `active`; `null` when neither date is set.
 *
 * @remarks
 * Pure. The read model's `window_state` (at now) and every matcher's window filter (at the event's
 * time) share it.
 */
export function automationWindowStateAt({
  activeStartsAt,
  activeEndsAt,
  at,
}: {
  activeStartsAt: Date | null | undefined;
  activeEndsAt: Date | null | undefined;
  at: Date;
}): AutomationWindowState | null {
  const startsAt = activeStartsAt ?? null;
  const endsAt = activeEndsAt ?? null;
  if (startsAt === null && endsAt === null) return null;
  if (startsAt !== null && at.getTime() < startsAt.getTime()) return 'upcoming';
  if (endsAt !== null && at.getTime() >= endsAt.getTime()) return 'ended';
  return 'active';
}

/**
 * The mode an automation's keywords match under (feat-automation-triggers T-D28): no keywords on a
 * trigger that matched every text without them (comment, Live and ad comment, story reply, shared
 * post) is `any`, whatever the stored mode — a row an older release saved, or a body that left the
 * keywords empty; else the stored mode ({@link automationKeywordMatchModeOf}).
 *
 * @remarks
 * Pure. The save, the read and the go-live check share it, so what is shown, checked and matched agree.
 */
export function effectiveAutomationKeywordMatch({
  triggerType,
  keywords,
  keywordMatch,
}: {
  triggerType: string;
  keywords: readonly string[];
  keywordMatch: string | undefined;
}): AutomationKeywordMatchMode {
  if (
    keywords.length === 0 &&
    AUTOMATION_ANY_KEYWORD_TRIGGER_TYPES.includes(triggerType as AutomationTriggerType)
  ) {
    return 'any';
  }
  return automationKeywordMatchModeOf(keywordMatch);
}

/** The match mode a stored value names; anything else (a row read before it) is today's rule, `similar`. */
export function automationKeywordMatchModeOf(
  value: string | undefined,
): AutomationKeywordMatchMode {
  return value === 'contains' || value === 'exact' || value === 'any' ? value : 'similar';
}

/**
 * One character `exact` trims from a word keyword's and a text's ends (feat-automation-triggers
 * T-D12): white space, punctuation, a symbol such as an emoji, or an invisible character such as
 * the emoji variation selector U+FE0F — so "price 😊" still matches `price`.
 */
const EXACT_MATCH_EDGE_CHARACTER = /^[\s\p{P}\p{S}\p{Default_Ignorable_Code_Point}]$/u;

/**
 * One character `exact` trims from a symbol keyword's and a text's ends
 * (fix-lane-three-and-five-edge-cases AU2, D8, D28): white space, punctuation or an invisible
 * character such as the emoji variation selector U+FE0F (so ❤ and ❤️ are one keyword) — never the
 * emoji or other symbol such a keyword is made of.
 */
const EXACT_MATCH_PUNCTUATION_EDGE_CHARACTER = /^[\s\p{P}\p{Default_Ignorable_Code_Point}]$/u;

/** A folded text as typed, for `exact`: inner white space collapsed to one space, ends trimmed. */
function typedForExactMatch(foldedText: string): string {
  return foldedText.replace(/\s+/gu, ' ').trim();
}

/**
 * A text as `exact` compares it: as typed ({@link typedForExactMatch}), then every character
 * `edgeCharacter` names trimmed from both ends.
 */
function cleanForExactMatch({
  typedText,
  edgeCharacter,
}: {
  typedText: string;
  edgeCharacter: RegExp;
}): string {
  const characters = Array.from(typedText);
  let start = 0;
  let end = characters.length;
  // A linear trim, one character at a time — no backtracking on long runs of punctuation.
  while (start < end && edgeCharacter.test(characters[start] as string)) start += 1;
  while (end > start && edgeCharacter.test(characters[end - 1] as string)) end -= 1;
  return characters.slice(start, end).join('');
}

/**
 * Whether a text is a keyword under `exact` (T-D12, AU2, D8, D28), in three steps so no keyword is
 * ever silently skipped: a word keyword compares with white space, punctuation and symbols trimmed
 * from both ends ("price 😊" matches `price`); a keyword of symbols alone (🔥, ❤️) compares with only
 * white space and punctuation trimmed ("🔥!" matches 🔥, "🔥 sale" does not); a keyword of
 * punctuation alone (`!!!`) compares as typed.
 */
function isExactKeywordMatch({
  keyword,
  typedText,
}: {
  keyword: string;
  typedText: string;
}): boolean {
  const typedKeyword = typedForExactMatch(foldForMatch(keyword));
  if (typedKeyword.length === 0) return false;
  for (const edgeCharacter of [
    EXACT_MATCH_EDGE_CHARACTER,
    EXACT_MATCH_PUNCTUATION_EDGE_CHARACTER,
  ]) {
    const cleanedKeyword = cleanForExactMatch({ typedText: typedKeyword, edgeCharacter });
    if (cleanedKeyword.length > 0) {
      return cleanedKeyword === cleanForExactMatch({ typedText, edgeCharacter });
    }
  }
  return typedKeyword === typedText;
}

/**
 * The first of an automation's keywords a text matches under a mode (schema-routes § 6.5, AU17,
 * feat-automation-triggers AT4 — the one function intake, the saved test and the draft test share):
 * `contains` — the text contains the keyword; `exact` — the cleaned text equals the cleaned keyword
 * ("  Price!! " matches `price`, "🔥" matches `🔥`; a keyword of punctuation alone, `!!!`, as typed);
 * `similar` (the default, today's rule) — contains, else the keyword's words stand together and in
 * order with at most one wrong letter in each word of 5 or more letters ("guide" matches "guida",
 * kind `close`). Both sides are lowercased and in Unicode NFC first, in every mode (AU3, D9).
 * `null` when none matches; `any` matches through {@link matchesAutomationKeywords}, never here.
 *
 * @remarks
 * Pure. The keywords are tried in their order; a match as written wins over a close one.
 */
export function matchAutomationKeyword({
  keywords,
  text,
  mode = 'similar',
}: {
  keywords: readonly string[];
  text: string | null;
  mode?: AutomationKeywordMatchMode;
}): AutomationKeywordMatch | null {
  if (mode === 'any') return null;
  const foldedText = foldForMatch(text ?? '');
  if (mode === 'exact') {
    const typedText = typedForExactMatch(foldedText);
    const equal = keywords.find((keyword) => isExactKeywordMatch({ keyword, typedText }));
    return equal === undefined ? null : { keyword: equal, kind: 'exact' };
  }
  const contained = keywords.find((keyword) => {
    // Folded first: a keyword the fold empties (a lone U+FE0F) is no keyword, never "in" every text.
    const foldedKeyword = foldForMatch(keyword);
    return foldedKeyword.length > 0 && foldedText.includes(foldedKeyword);
  });
  if (contained !== undefined) return { keyword: contained, kind: 'exact' };
  if (mode === 'contains') return null;
  const textWords = wordsOf(foldedText);
  const close = keywords.find((keyword) =>
    isCloseKeywordMatch({ keywordWords: wordsOf(foldForMatch(keyword)), textWords }),
  );
  return close === undefined ? null : { keyword: close, kind: 'close' };
}

/**
 * Whether a text matches an automation's keywords under its mode ({@link matchAutomationKeyword}):
 * `any` matches every text; no keywords matches every comment, story reply and shared post
 * (`isMatchWithoutKeywords` — a row saved before the modes, T-D28) but never a DM.
 */
export function matchesAutomationKeywords({
  keywords,
  text,
  mode = 'similar',
  isMatchWithoutKeywords,
}: {
  keywords: readonly string[];
  text: string | null;
  mode?: AutomationKeywordMatchMode;
  isMatchWithoutKeywords: boolean;
}): boolean {
  if (mode === 'any') return true;
  if (keywords.length === 0) return isMatchWithoutKeywords;
  return matchAutomationKeyword({ keywords, text, mode }) !== null;
}

/**
 * Whether a candidate matched by its keywords rather than by "any" (feat-automation-triggers T-D9):
 * a keyword-matched automation ranks before an `any` one on the same target.
 */
export function isKeywordSpecific(
  candidate: Pick<AutomationMatchCandidate, 'keywords' | 'keyword_match'>,
): boolean {
  return (
    automationKeywordMatchModeOf(candidate.keyword_match) !== 'any' && candidate.keywords.length > 0
  );
}

/**
 * Whether an automation is set on a target rather than on every post, story, ad or Live — the
 * engine's first rank among the keyword-matched ways to start (AUTO-3, #45): a comment automation
 * on one post, the next post, posts between two dates or from a post on (`target_scope` not `any`)
 * before an "any post" one; a `next_live` Live-comment automation before an `any_live` one; an
 * ad-comment automation on one ad (`ad_id` set) before "any ad" (AT8); a story-reply automation on
 * one story or stories between two dates, and a shared-post one on one post, before `any`. Every
 * other way to start (a DM keyword, a mention, a tag, the exact sources) names no target the
 * keyword order ranks.
 *
 * @remarks
 * Pure. {@link commentCandidateGroup}, {@link chooseCommentAutomation}'s order and the level-3
 * order of {@link chooseMessageAutomation} read it, and so does the `keyword_shared` warning — the
 * warning can never drift from the engine.
 */
export function isTargetSpecificAutomation(
  candidate: Pick<AutomationMatchCandidate, 'trigger_type' | 'target_scope' | 'ad_id'>,
): boolean {
  switch (candidate.trigger_type) {
    case 'comment':
    case 'story_reply':
    case 'shared_post':
      return candidate.target_scope !== 'any';
    case 'live_comment':
      return candidate.target_scope === 'next_live';
    case 'ad_comment':
      return candidate.ad_id !== null;
    default:
      return false;
  }
}

/**
 * The one target a target-specific automation ({@link isTargetSpecificAutomation}) answers on alone,
 * or `null` when it can answer on more than one (AUTO-3, #45): the post of a comment or shared-post
 * automation on one post (`specific`), of a `next` one already linked, or the Live a `next_live`
 * one is locked to (`media`); the story of a story-reply one on one story (`story`); the ad of an
 * ad-comment one on one ad (`ad`). "Posts between", "from a post on" and a still-waiting `next` /
 * `next_live` have none. Two automations of one way to start whose exact targets are of one kind
 * and differ can never take the same event — the `keyword_shared` warning leaves them out.
 *
 * @remarks
 * Pure. `listOtherLiveSharingKeywords` holds its SQL twin.
 */
export function automationExactTargetOf(
  candidate: Pick<
    AutomationMatchCandidate,
    | 'trigger_type'
    | 'target_scope'
    | 'next_post_status'
    | 'target_instagram_media_id'
    | 'target_instagram_story_id'
    | 'ad_id'
  >,
): AutomationExactTarget | null {
  switch (candidate.trigger_type) {
    case 'comment':
    case 'live_comment':
    case 'shared_post': {
      const isOnePost =
        candidate.target_scope === 'specific' ||
        (AUTOMATION_NEXT_TARGET_SCOPES.includes(candidate.target_scope as AutomationTargetScope) &&
          candidate.next_post_status === 'linked');
      return isOnePost && candidate.target_instagram_media_id !== null
        ? { kind: 'media', id: candidate.target_instagram_media_id }
        : null;
    }
    case 'story_reply':
      return candidate.target_scope === 'specific' && candidate.target_instagram_story_id !== null
        ? { kind: 'story', id: candidate.target_instagram_story_id }
        : null;
    case 'ad_comment':
      return candidate.ad_id === null ? null : { kind: 'ad', id: candidate.ad_id };
    default:
      return null;
  }
}

/**
 * Keyword-matched before `any` (feat-automation-triggers T-D9), then newest (AL5) — the matcher's
 * clash order and the `keyword_shared` warning's winner when neither or both are target-specific
 * ({@link isTargetSpecificAutomation}).
 */
export function byKeywordThenNewest<
  T extends Pick<AutomationMatchCandidate, 'id' | 'published_at' | 'keywords' | 'keyword_match'>,
>({ left, right }: { left: T; right: T }): number {
  const leftSpecific = isKeywordSpecific(left);
  if (leftSpecific !== isKeywordSpecific(right)) return leftSpecific ? -1 : 1;
  return byNewest({ left, right });
}

/**
 * Newest wins (AL5): the latest `published_at` first, then the newest `id`; a never-live candidate
 * (`published_at` null) last — the same order as the candidates read (`published_at DESC NULLS LAST, id DESC`).
 * The matcher, the keyword test and the `keyword_shared` warning (AL6) all rank by it.
 */
export function byNewest<T extends Pick<AutomationMatchCandidate, 'id' | 'published_at'>>({
  left,
  right,
}: {
  left: T;
  right: T;
}): number {
  if (left.published_at === null || right.published_at === null) {
    if (left.published_at !== right.published_at) return left.published_at === null ? 1 : -1;
    return right.id - left.id;
  }
  const timeDifference = right.published_at.getTime() - left.published_at.getTime();
  return timeDifference === 0 ? right.id - left.id : timeDifference;
}

/** Whether a time falls inside an automation's `between` dates (both ends count); unknown never does. */
function isInsideTargetDates<T extends AutomationMatchCandidate>({
  candidate,
  publishedAt,
}: {
  candidate: T;
  publishedAt: Date | null;
}): boolean {
  if (publishedAt === null) return false;
  const time = publishedAt.getTime();
  return (
    (candidate.target_starts_at === null || candidate.target_starts_at.getTime() <= time) &&
    (candidate.target_ends_at === null || time <= candidate.target_ends_at.getTime())
  );
}

/**
 * Whether a comment's post is the one an automation targets (one post, a linked next post, between,
 * from a post on).
 */
function isPostLinked<T extends AutomationMatchCandidate>({
  candidate,
  mediaId,
  mediaPublishedAt,
}: {
  candidate: T;
  mediaId: string;
  mediaPublishedAt: Date | null;
}): boolean {
  if (candidate.target_scope === 'specific') {
    return candidate.target_instagram_media_id === mediaId;
  }
  if (candidate.target_scope === 'next') {
    // Only the post the server linked: a draft may still hold an id from an earlier choice (#17).
    return (
      candidate.next_post_status === 'linked' && candidate.target_instagram_media_id === mediaId
    );
  }
  if (candidate.target_scope === 'between') {
    return isInsideTargetDates({ candidate, publishedAt: mediaPublishedAt });
  }
  if (candidate.target_scope === 'from_post') {
    // The picked post, or one published at or after it (feat-automation-triggers AT7, T-D18).
    if (candidate.target_instagram_media_id === mediaId) return true;
    return (
      candidate.target_starts_at !== null &&
      isInsideTargetDates({ candidate, publishedAt: mediaPublishedAt })
    );
  }
  return false;
}

/**
 * A Live comment's group for a `live_comment` candidate (feat-automation-messages AM9): `any_live`
 * (and a stored `any`, M-D24) takes every Live (`any_post`); `next_live` takes the Live it is
 * locked to, or — still waiting — any Live commented at or after its go-live (`target_starts_at`),
 * which the run's unit then locks it to (`linked`); else `null`.
 */
function liveCommentCandidateGroup<T extends AutomationMatchCandidate>({
  candidate,
  mediaId,
  commentedAt,
}: {
  candidate: T;
  mediaId: string;
  commentedAt: Date | null;
}): 'linked' | 'any_post' | null {
  if (!isTargetSpecificAutomation(candidate)) return 'any_post';
  if (candidate.next_post_status === 'linked') {
    return candidate.target_instagram_media_id === mediaId ? 'linked' : null;
  }
  const isLockable =
    candidate.next_post_status === 'waiting' &&
    candidate.target_starts_at !== null &&
    commentedAt !== null &&
    candidate.target_starts_at.getTime() <= commentedAt.getTime();
  return isLockable ? 'linked' : null;
}

/**
 * Which group of {@link chooseCommentAutomation} a keyword-matching candidate joins: `linked` (a
 * post-linked comment automation, or the ad-comment automation of the comment's ad), `any_post`
 * (an "any post" comment automation, or a Live automation for a Live comment), or `null` (none).
 *
 * @remarks
 * Pure; also the automation test's post check (feat-never-silent AT1), so the test can never drift
 * from the engine.
 */
export function commentCandidateGroup<T extends AutomationMatchCandidate>({
  candidate,
  kind,
  mediaId,
  adId,
  mediaPublishedAt,
  originalMediaId = null,
  originalMediaPublishedAt = null,
  commentedAt = null,
}: {
  candidate: T;
  kind: 'comment' | 'live_comment' | 'ad_comment';
  mediaId: string;
  adId: string | null;
  mediaPublishedAt: Date | null;
  /** A boosted post's own id (`media.original_media_id`) on its ad's comment (T-D10). */
  originalMediaId?: string | null;
  /** That post's stored publish time — `between` and `from_post` on it. */
  originalMediaPublishedAt?: Date | null;
  /** When the comment was made — a waiting `next_live` takes a Live comment at or after go-live (AM9). */
  commentedAt?: Date | null;
}): 'linked' | 'any_post' | null {
  if (kind === 'live_comment') {
    return candidate.trigger_type === 'live_comment'
      ? liveCommentCandidateGroup({ candidate, mediaId, commentedAt })
      : null;
  }
  if (candidate.trigger_type === 'ad_comment') {
    // `ad_id` null = any ad (feat-automation-triggers AT8).
    return adId !== null && (candidate.ad_id === null || candidate.ad_id === adId)
      ? 'linked'
      : null;
  }
  if (candidate.trigger_type !== 'comment') return null;
  if (!isTargetSpecificAutomation(candidate)) return 'any_post';
  // An ad comment on a boosted post reaches the post's own automations (AT8, T-D10).
  const isBoosted = kind === 'ad_comment' && originalMediaId !== null;
  return isPostLinked({
    candidate,
    mediaId: isBoosted ? originalMediaId : mediaId,
    mediaPublishedAt: isBoosted ? originalMediaPublishedAt : mediaPublishedAt,
  })
    ? 'linked'
    : null;
}

/**
 * How exactly a linked comment candidate names its target (AT8): `1` an "any ad" automation, `0`
 * every other linked one ({@link isTargetSpecificAutomation} — a post-linked one always is) — the
 * post-linked ones keep their order (keyword, then newest).
 */
function commentTargetRank<T extends AutomationMatchCandidate>(candidate: T): number {
  return isTargetSpecificAutomation(candidate) ? 0 : 1;
}

/**
 * One automation answers a comment (plan §4.4, D37): among the account's live comment automations
 * whose keywords the comment matches (none = every comment), the post-linked ones — one post, a
 * linked "next post", "posts between" or "from a post on" holding the post (a boosted post's ad
 * comment reaches them, T-D10), an ad-comment automation of the comment's ad or of any ad (one ad
 * first, AT8) — come first; within them keyword-matched before `any` (T-D9), then the newest; else
 * the "any post" ones in the same order. A Live comment matches only
 * `live_comment` automations — a `next_live` one locked to (or about to lock to) this Live before
 * the `any_live` ones (feat-automation-messages AM9). Every other match is returned in `otherMatches` (logged
 * `comment_already_answered`).
 *
 * @remarks
 * Pure. The caller passes the account's live, not-stopped automations only.
 */
export function chooseCommentAutomation<T extends AutomationMatchCandidate>({
  candidates,
  kind,
  mediaId,
  adId,
  mediaPublishedAt,
  originalMediaId = null,
  originalMediaPublishedAt = null,
  commentedAt = null,
  text,
}: {
  candidates: readonly T[];
  kind: 'comment' | 'live_comment' | 'ad_comment';
  mediaId: string;
  adId: string | null;
  mediaPublishedAt: Date | null;
  /** A boosted post's own id on its ad's comment (T-D10). */
  originalMediaId?: string | null;
  originalMediaPublishedAt?: Date | null;
  /** When the comment was made — a waiting `next_live`'s go-live check (AM9). */
  commentedAt?: Date | null;
  text: string | null;
}): { chosen: AutomationMatch<T> | null; otherMatches: T[] } {
  const isKeywordMatch = (candidate: T) =>
    matchesAutomationKeywords({
      keywords: candidate.keywords,
      text,
      mode: automationKeywordMatchModeOf(candidate.keyword_match),
      isMatchWithoutKeywords: true,
    });
  const linked: T[] = [];
  const anyPost: T[] = [];
  for (const candidate of candidates) {
    if (!isKeywordMatch(candidate)) continue;
    const group = commentCandidateGroup({
      candidate,
      kind,
      mediaId,
      adId,
      mediaPublishedAt,
      originalMediaId,
      originalMediaPublishedAt,
      commentedAt,
    });
    if (group === 'linked') linked.push(candidate);
    else if (group === 'any_post') anyPost.push(candidate);
  }
  // One ad before any ad (AT8), then keyword-matched before `any` (T-D9), then newest.
  linked.sort(
    (left, right) =>
      commentTargetRank(left) - commentTargetRank(right) || byKeywordThenNewest({ left, right }),
  );
  anyPost.sort((left, right) => byKeywordThenNewest({ left, right }));
  const chosen = linked[0] ?? anyPost[0] ?? null;
  const otherMatches = [...linked, ...anyPost]
    .filter((candidate) => candidate !== chosen)
    .sort((left, right) => byNewest({ left, right }));
  return {
    chosen:
      chosen === null
        ? null
        : { automation: chosen, triggerType: chosen.trigger_type as AutomationTriggerType },
    otherMatches,
  };
}

/**
 * Whether a post is watched for missed comments (WH17, plan §34 rule 19): one of the account's live
 * comment or ad-comment automations could take a comment on it — an "any post" one, one linked to
 * this post (one post, a linked "next post", "posts between" holding it), or an ad-comment one (an
 * ad's post was watched because an ad comment on it started the watch; the post row keeps no ad id).
 *
 * @remarks
 * Pure; keywords are not looked at (any comment may match). The caller passes the account's live,
 * not-stopped automations only.
 */
export function isPostWatchedByCommentAutomations<T extends AutomationMatchCandidate>({
  candidates,
  mediaId,
  mediaPublishedAt,
}: {
  candidates: readonly T[];
  mediaId: string;
  mediaPublishedAt: Date | null;
}): boolean {
  return candidates.some(
    (candidate) =>
      candidate.trigger_type === 'ad_comment' ||
      commentCandidateGroup({
        candidate,
        kind: 'comment',
        mediaId,
        adId: null,
        mediaPublishedAt,
      }) !== null,
  );
}

/** What a message event is, for the match order of plan §4.3. */
export interface AutomationMessageMatchInput {
  kind: 'message' | 'story_reply' | 'story_mention' | 'shared_post';
  text: string | null;
  storyId: string | null;
  /** The replied-to story's stored publish time — `between` on a story reply (AT5); `null` unknown. */
  storyPublishedAt?: Date | null;
  sharedMediaId: string | null;
  /**
   * The shared post is one of the account's own (fix-lane-thirteen-edge-cases SP1, #3): an "any post"
   * automation answers no other. Absent — not known to be its own.
   */
  isOwnSharedPost?: boolean;
  /** A plain message sharing a story — a live story-repost automation takes it first (AT10, T-D21). */
  isStoryShare?: boolean;
  /** The welcome may start on it (`AutomationDirectMessageInput.isFirstMessage`, bug 46). */
  isFirstMessage: boolean;
  /**
   * `false` — she wrote before (a story reply, a mention, a tap) and types only now: the welcome then
   * leaves a chat the owner answers by hand alone (bug 46). Absent — her very first message.
   */
  isFirstInChat?: boolean;
  isOwnerChatting: boolean;
  /**
   * A run of hers waits on a live automation for her text (plan §4.3 level 1): a story reply, story
   * mention or shared post then stops after level 3, as her typed DM never reaches levels 4 and 5
   * while such a run waits (fix-lane-eight-edge-cases D22). Absent — none waits.
   */
  hasLiveWaitingRun?: boolean;
  /**
   * Her tap on an automation's quick reply that moved no run: her text is matched up to level
   * 3 only — the welcome and the catch-all never answer a tap on our own reply
   * (fix-lane-eight-edge-cases D25). Absent — no such tap.
   */
  isQuickReplyTap?: boolean;
}

/** One level-3 candidate, ranked: an exact target first, its own way to start, keyword before any, the newest. */
interface RankedMatch<T extends AutomationMatchCandidate> {
  automation: T;
  triggerType: AutomationTriggerType;
  isExactTarget: boolean;
  isOwnWay: boolean;
}

/**
 * A candidate started its own targeted way (a story reply, a shared post): its trigger is
 * `triggerType`, its target is "any", the event's, or — a story reply's `between` (AT5) — dates
 * holding the event's publish time, and the text matches its keywords (none = all).
 */
function isOwnTargetedMatch<T extends AutomationMatchCandidate>({
  candidate,
  triggerType,
  targetId,
  eventId,
  eventPublishedAt = null,
  text,
}: {
  candidate: T;
  triggerType: AutomationTriggerType;
  targetId: string | null;
  eventId: string | null;
  eventPublishedAt?: Date | null;
  text: string | null;
}): boolean {
  if (candidate.trigger_type !== triggerType) return false;
  const isTargetMatch =
    candidate.target_scope === 'any' ||
    (candidate.target_scope === 'between'
      ? isInsideTargetDates({ candidate, publishedAt: eventPublishedAt })
      : eventId !== null && targetId === eventId);
  return (
    isTargetMatch &&
    matchesAutomationKeywords({
      keywords: candidate.keywords,
      text,
      mode: automationKeywordMatchModeOf(candidate.keyword_match),
      isMatchWithoutKeywords: true,
    })
  );
}

/**
 * A shared-post automation answers this share: "one of your posts" only the account's own
 * (fix-lane-thirteen-edge-cases SP1, #3); "one post" names the account's own already.
 */
function isSharedPostMatch<T extends AutomationMatchCandidate>({
  candidate,
  input,
}: {
  candidate: T;
  input: AutomationMessageMatchInput;
}): boolean {
  if (candidate.target_scope === 'any' && input.isOwnSharedPost !== true) return false;
  return isOwnTargetedMatch({
    candidate,
    triggerType: 'shared_post',
    targetId: candidate.target_instagram_media_id,
    eventId: input.sharedMediaId,
    text: input.text,
  });
}

/** A level-3 match of one candidate for one message kind, or `null`. */
function levelThreeMatchOf<T extends AutomationMatchCandidate>({
  candidate,
  input,
}: {
  candidate: T;
  input: AutomationMessageMatchInput;
}): RankedMatch<T> | null {
  const mode = automationKeywordMatchModeOf(candidate.keyword_match);
  const keywordMatch = (isMatchWithoutKeywords: boolean) =>
    matchesAutomationKeywords({
      keywords: candidate.keywords,
      text: input.text,
      mode,
      isMatchWithoutKeywords,
    });
  // "Also start from" always needs a keyword (T-D14); under `any` it matches them as written (contains).
  const alsoKeywordMatch = () =>
    matchesAutomationKeywords({
      keywords: candidate.keywords,
      text: input.text,
      mode: mode === 'any' ? 'contains' : mode,
      isMatchWithoutKeywords: false,
    });
  const ranked = ({
    triggerType,
    isExactTarget,
    isOwnWay,
  }: {
    triggerType: AutomationTriggerType;
    isExactTarget: boolean;
    isOwnWay: boolean;
  }) => ({ automation: candidate, triggerType, isExactTarget, isOwnWay });
  const isAlso = (way: string) => candidate.also_start_from.includes(way) && alsoKeywordMatch();
  switch (input.kind) {
    case 'message':
      if (candidate.trigger_type === 'dm_keyword' && keywordMatch(false)) {
        return ranked({ triggerType: 'dm_keyword', isExactTarget: false, isOwnWay: true });
      }
      return isAlso('dm')
        ? ranked({ triggerType: 'dm_keyword', isExactTarget: false, isOwnWay: false })
        : null;
    case 'story_reply':
      if (
        isOwnTargetedMatch({
          candidate,
          triggerType: 'story_reply',
          targetId: candidate.target_instagram_story_id,
          eventId: input.storyId,
          eventPublishedAt: input.storyPublishedAt ?? null,
          text: input.text,
        })
      ) {
        return ranked({
          triggerType: 'story_reply',
          isExactTarget: isTargetSpecificAutomation(candidate),
          isOwnWay: true,
        });
      }
      return isAlso('story_reply')
        ? ranked({ triggerType: 'story_reply', isExactTarget: false, isOwnWay: false })
        : null;
    case 'story_mention':
      return candidate.trigger_type === 'story_mention'
        ? ranked({ triggerType: 'story_mention', isExactTarget: false, isOwnWay: true })
        : null;
    case 'shared_post':
      return isSharedPostMatch({ candidate, input })
        ? ranked({
            triggerType: 'shared_post',
            isExactTarget: isTargetSpecificAutomation(candidate),
            isOwnWay: true,
          })
        : null;
  }
}

/**
 * Level 3 of plan §4.3: keyword or kind — an exact target first, then its own way, then keyword-matched
 * before `any` (T-D9), then the newest (AL5).
 */
function levelThreeMatches<T extends AutomationMatchCandidate>({
  candidates,
  input,
}: {
  candidates: readonly T[];
  input: AutomationMessageMatchInput;
}): RankedMatch<T>[] {
  return candidates
    .flatMap((candidate) => {
      const match = levelThreeMatchOf({ candidate, input });
      return match === null ? [] : [match];
    })
    .sort((left, right) => {
      if (left.isExactTarget !== right.isExactTarget) return left.isExactTarget ? -1 : 1;
      if (left.isOwnWay !== right.isOwnWay) return left.isOwnWay ? -1 : 1;
      return byKeywordThenNewest({ left: left.automation, right: right.automation });
    });
}

/**
 * The one automation a message event starts (plan §4.3 levels 3–5, D37): a story share goes to the
 * newest live story-repost automation first (feat-automation-triggers AT10, T-D21); then keyword or kind (an exact
 * target first, then its own way to start before "also start from", then the newest); else her first
 * ever DM's "first message" automation; else "no other automation answered" — not while the owner
 * chats with her by hand. A message without words (a photo, a sticker) reaches only levels 4 and 5;
 * a story reply, story mention or shared post that level 3 does not take goes on to levels 4 and 5
 * as a typed DM does (fix-lane-eight-edge-cases AR2, #46 #47) — not while a run of hers waits on a
 * live automation (D22); her tap on our quick reply stops after level 3 (D25). `null` when nothing
 * matches.
 *
 * @remarks
 * Pure. A match whose once key is used still ends the search — the caller logs it ignored.
 */
export function chooseMessageAutomation<T extends AutomationMatchCandidate>({
  candidates,
  input,
}: {
  candidates: readonly T[];
  input: AutomationMessageMatchInput;
}): AutomationMatch<T> | null {
  if (input.kind === 'message' && input.isStoryShare === true) {
    const repost = newestStoryRepostOf(candidates);
    if (repost !== undefined) return { automation: repost, triggerType: 'story_repost' };
  }
  const hasWords = input.text !== null && input.text.trim() !== '';
  if (hasWords || input.kind !== 'message') {
    const [first] = levelThreeMatches({ candidates, input });
    if (first !== undefined)
      return { automation: first.automation, triggerType: first.triggerType };
  }
  // Her typed DM answers that run before any match (level 1); her story kinds leave it waiting (D22).
  if (input.kind !== 'message' && input.hasLiveWaitingRun === true) return null;
  // A tap on our own quick reply gets no welcome and no catch-all (D25).
  if (input.isQuickReplyTap === true) return null;
  return welcomeOrCatchAllOf({ candidates, input });
}

/**
 * The newest live story-repost automation a shared story starts — its own way first (T-D21); the
 * share names no story of the account, so only `any` (AT10). `undefined` when none.
 */
function newestStoryRepostOf<T extends AutomationMatchCandidate>(
  candidates: readonly T[],
): T | undefined {
  return candidates
    .filter(
      (candidate) => candidate.trigger_type === 'story_repost' && candidate.target_scope === 'any',
    )
    .sort((left, right) => byNewest({ left, right }))[0];
}

/**
 * Levels 4–5 (plan §4.3): the newest "first message" automation on her first DM — or on her first
 * typed one after only other starts (bug 46), then not while the owner chats with her by hand; else
 * the newest "no other automation answered", never while the owner chats. `null` when none.
 */
function welcomeOrCatchAllOf<T extends AutomationMatchCandidate>({
  candidates,
  input,
}: {
  candidates: readonly T[];
  input: AutomationMessageMatchInput;
}): AutomationMatch<T> | null {
  const newestOf = (triggerType: AutomationTriggerType) =>
    candidates
      .filter((candidate) => candidate.trigger_type === triggerType)
      .sort((left, right) => byNewest({ left, right }))[0];
  if (input.isFirstMessage && !(input.isOwnerChatting && input.isFirstInChat === false)) {
    const first = newestOf('first_message');
    if (first !== undefined) return { automation: first, triggerType: 'first_message' };
  }
  if (input.isOwnerChatting) return null;
  const fallback = newestOf('default_reply');
  return fallback === undefined ? null : { automation: fallback, triggerType: 'default_reply' };
}

/**
 * The automation an exact source names (plan §4.3 level 2): a starter question's text, an ig.me
 * link's `ref` or an ad's id, the newest first. `null` when none.
 *
 * @remarks
 * Pure. A paused automation is not a candidate, so its starter question falls through (rule 5).
 */
export function chooseExactSourceAutomation<T extends AutomationMatchCandidate>({
  candidates,
  kind,
  value,
}: {
  candidates: readonly T[];
  kind: 'starter_question' | 'ref_link' | 'ad_message';
  value: string;
}): AutomationMatch<T> | null {
  const trimmed = value.trim();
  const matching = candidates
    .filter((candidate) => {
      if (candidate.trigger_type !== kind) return false;
      if (kind === 'starter_question') return candidate.starter_questions.includes(trimmed);
      if (kind === 'ref_link') return candidate.ref_code === trimmed;
      // `ad_id` null = any ad (feat-automation-triggers AT8).
      return candidate.ad_id === null || candidate.ad_id === trimmed;
    })
    // One ad before any ad (AT8), then newest.
    .sort(
      (left, right) =>
        Number(left.ad_id === null) - Number(right.ad_id === null) || byNewest({ left, right }),
    );
  const [chosen] = matching;
  return chosen === undefined ? null : { automation: chosen, triggerType: kind };
}

/**
 * The one automation a tag event starts (plan §5.12, D45): the newest live one of that change and
 * tag, never the automation whose tag step made the event. `null` when none. The tags compare by
 * `contactTagKey` — spacing, case and Unicode form aside, as a contact's tags do
 * (fix-lane-nine-edge-cases C4, fix-audience-tags-notes-and-filters TG1) — so a trigger saved before the one-space rule (`Sale  2026`) still fires on `Sale 2026`.
 *
 * @remarks
 * Pure.
 */
export function chooseTagAutomation<T extends AutomationMatchCandidate>({
  candidates,
  change,
  tag,
  sourceAutomationId,
}: {
  candidates: readonly T[];
  change: 'added' | 'removed';
  tag: string;
  sourceAutomationId: number | null;
}): AutomationMatch<T> | null {
  const triggerType: AutomationTriggerType = change === 'added' ? 'tag_added' : 'tag_removed';
  const tagKey = contactTagKey(tag);
  const [chosen] = candidates
    .filter(
      (candidate) =>
        candidate.trigger_type === triggerType &&
        candidate.trigger_tag !== null &&
        contactTagKey(candidate.trigger_tag) === tagKey &&
        candidate.id !== sourceAutomationId,
    )
    .sort((left, right) => byNewest({ left, right }));
  return chosen === undefined ? null : { automation: chosen, triggerType };
}

/**
 * The one automation a stored @mention starts (feat-instagram-engage IM3, E-D4): the newest live
 * `mention` automation of the account whose sources hold the mention's — a caption or a comment.
 * `null` when none.
 *
 * @remarks
 * Pure. An automation with no sources stored (`mention_sources` absent) takes both — the column's
 * default.
 */
export function chooseMentionAutomation<T extends AutomationMatchCandidate>({
  candidates,
  source,
}: {
  candidates: readonly T[];
  source: 'caption' | 'comment';
}): AutomationMatch<T> | null {
  const [chosen] = candidates
    .filter(
      (candidate) =>
        candidate.trigger_type === 'mention' &&
        (candidate.mention_sources === undefined || candidate.mention_sources.includes(source)),
    )
    .sort((left, right) => byNewest({ left, right }));
  return chosen === undefined ? null : { automation: chosen, triggerType: 'mention' };
}

/** A non-blank string, trimmed; `null` otherwise. */
function nonBlank(value: string | null | undefined): string | null {
  const trimmed = value?.trim() ?? '';
  return trimmed === '' ? null : trimmed;
}

/**
 * The email a DM answers with (D18): a quick reply's payload first, then an attachment's email,
 * then the typed text. `null` when the message carries none of them. Since Meta disabled the
 * `user_email` quick reply (5 Oct 2026, fix-meta-unified-login F2) the typed text is the usual source.
 */
export function pickEmailAnswer({
  quickReplyPayload,
  attachmentEmail,
  text,
}: {
  quickReplyPayload: string | null;
  attachmentEmail: string | null;
  text: string | null;
}): string | null {
  return nonBlank(quickReplyPayload) ?? nonBlank(attachmentEmail) ?? nonBlank(text);
}

/**
 * The phone number a DM answers with: a quick reply's payload first, then the typed text. `null`
 * when the message carries neither. Since Meta disabled the `user_phone_number` quick reply
 * (5 Oct 2026, fix-meta-unified-login F2) the typed text is the usual source.
 */
export function pickPhoneAnswer({
  quickReplyPayload,
  text,
}: {
  quickReplyPayload: string | null;
  text: string | null;
}): string | null {
  return nonBlank(quickReplyPayload) ?? nonBlank(text);
}
