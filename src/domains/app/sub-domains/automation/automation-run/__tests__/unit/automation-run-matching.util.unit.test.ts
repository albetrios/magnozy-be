import { describe, expect, it } from 'vitest';
import {
  type AutomationMatchCandidate,
  automationExactTargetOf,
  automationWindowStateAt,
  chooseCommentAutomation,
  chooseExactSourceAutomation,
  chooseMessageAutomation,
  chooseMentionAutomation,
  chooseTagAutomation,
  commentCandidateGroup,
  isTargetSpecificAutomation,
  matchAutomationKeyword,
  matchesAutomationKeywords,
  pickEmailAnswer,
  pickPhoneAnswer,
} from '@/domains/app/sub-domains/automation/automation-run/automation-run-matching.util.js';

/**
 * The run engine's matching rules (feat-instagram-dm-sending routes-final § 4.B, plan §4.3–§4.4, D37)
 * as pure functions: which automation answers a comment (post-linked first, the newest, every other
 * match returned), which one a message, a tap or a tag starts, and where a DM's answer comes from.
 */

const POST = '17900000000000001';
const OTHER_POST = '17900000000000002';
const STORY = '17910000000000001';

let nextId = 1;

/** A candidate created and gone live `ageInMinutes` ago (older = published first; newest wins, AL5). */
function candidate(
  overrides: Partial<AutomationMatchCandidate> & { ageInMinutes?: number } = {},
): AutomationMatchCandidate {
  const { ageInMinutes = 0, ...rest } = overrides;
  nextId += 1;
  const publishedAt = new Date(Date.UTC(2026, 10, 21, 12, 0) - ageInMinutes * 60_000);
  return {
    id: nextId,
    created_at: publishedAt,
    published_at: publishedAt,
    trigger_type: 'comment',
    also_start_from: [],
    target_scope: 'any',
    target_instagram_media_id: null,
    target_instagram_story_id: null,
    target_starts_at: null,
    target_ends_at: null,
    keywords: [],
    ad_id: null,
    ref_code: null,
    starter_questions: [],
    trigger_tag: null,
    ...rest,
  };
}

/** A message event's match input. */
function message(overrides: Partial<Parameters<typeof chooseMessageAutomation>[0]['input']> = {}) {
  return {
    kind: 'message' as const,
    text: 'price please',
    storyId: null,
    sharedMediaId: null,
    isFirstMessage: false,
    isOwnerChatting: false,
    ...overrides,
  };
}

describe('matchAutomationKeyword / matchesAutomationKeywords (D39, D60)', () => {
  it('matches a keyword the text contains, and a close spelling of a long word', () => {
    expect(matchAutomationKeyword({ keywords: ['guide'], text: 'Send the GUIDE' })).toEqual({
      keyword: 'guide',
      kind: 'exact',
    });
    expect(matchAutomationKeyword({ keywords: ['guide'], text: 'the guida please' })).toEqual({
      keyword: 'guide',
      kind: 'close',
    });
  });

  it('no keywords matches every comment and story reply, never a DM', () => {
    expect(
      matchesAutomationKeywords({ keywords: [], text: 'x', isMatchWithoutKeywords: true }),
    ).toBe(true);
    expect(
      matchesAutomationKeywords({ keywords: [], text: 'x', isMatchWithoutKeywords: false }),
    ).toBe(false);
  });
});

describe('chooseCommentAutomation (plan §4.4)', () => {
  it('a post-linked match beats an older "any post" one; every other match is returned', () => {
    const anyPost = candidate({ ageInMinutes: 30 });
    const linked = candidate({ target_scope: 'specific', target_instagram_media_id: POST });
    const otherPost = candidate({
      target_scope: 'specific',
      target_instagram_media_id: OTHER_POST,
    });
    const { chosen, otherMatches } = chooseCommentAutomation({
      candidates: [anyPost, linked, otherPost],
      kind: 'comment',
      mediaId: POST,
      adId: null,
      mediaPublishedAt: null,
      text: 'hi',
    });
    expect(chosen?.automation).toBe(linked);
    expect(chosen?.triggerType).toBe('comment');
    expect(otherMatches).toEqual([anyPost]);
  });

  it('"posts between" holds a post published inside its dates; an ad comment matches its ad', () => {
    const between = candidate({
      target_scope: 'between',
      target_starts_at: new Date('2026-11-01T00:00:00Z'),
      target_ends_at: new Date('2026-11-30T00:00:00Z'),
    });
    const ad = candidate({ trigger_type: 'ad_comment', ad_id: '777', ageInMinutes: 10 });
    expect(
      chooseCommentAutomation({
        candidates: [between],
        kind: 'comment',
        mediaId: POST,
        adId: null,
        mediaPublishedAt: new Date('2026-11-10T00:00:00Z'),
        text: null,
      }).chosen?.automation,
    ).toBe(between);
    expect(
      chooseCommentAutomation({
        candidates: [between, ad],
        kind: 'ad_comment',
        mediaId: POST,
        adId: '777',
        mediaPublishedAt: new Date('2026-12-10T00:00:00Z'),
        text: null,
      }).chosen?.automation,
    ).toBe(ad);
  });

  it('a Live comment matches only Live comment automations', () => {
    const live = candidate({ trigger_type: 'live_comment', ageInMinutes: 1 });
    const comment = candidate({ ageInMinutes: 5 });
    const { chosen, otherMatches } = chooseCommentAutomation({
      candidates: [comment, live],
      kind: 'live_comment',
      mediaId: POST,
      adId: null,
      mediaPublishedAt: null,
      text: 'x',
    });
    expect(chosen?.automation).toBe(live);
    expect(otherMatches).toEqual([]);
  });
});

describe('Live scopes (feat-automation-messages AM9, M-D24)', () => {
  const goLiveAt = new Date('2026-12-10T10:00:00Z');
  /** A Live comment on `mediaId` at `commentedAt` among `candidates`. */
  function chooseLive({
    candidates,
    mediaId = POST,
    commentedAt = new Date('2026-12-10T10:05:00Z'),
  }: {
    candidates: AutomationMatchCandidate[];
    mediaId?: string;
    commentedAt?: Date | null;
  }) {
    return chooseCommentAutomation({
      candidates,
      kind: 'live_comment',
      mediaId,
      adId: null,
      mediaPublishedAt: null,
      commentedAt,
      text: 'link',
    });
  }

  it('any_live, and a stored `any` on a Live comment, take every Live', () => {
    const anyLive = candidate({ trigger_type: 'live_comment', target_scope: 'any_live' });
    const stored = candidate({ trigger_type: 'live_comment', target_scope: 'any' });
    expect(chooseLive({ candidates: [anyLive] }).chosen?.automation).toBe(anyLive);
    expect(chooseLive({ candidates: [stored], mediaId: OTHER_POST }).chosen?.automation).toBe(
      stored,
    );
  });

  it('a waiting next_live takes a Live comment at or after its go-live, never one before', () => {
    const nextLive = candidate({
      trigger_type: 'live_comment',
      target_scope: 'next_live',
      next_post_status: 'waiting',
      target_starts_at: goLiveAt,
    });
    expect(chooseLive({ candidates: [nextLive] }).chosen?.automation).toBe(nextLive);
    expect(chooseLive({ candidates: [nextLive], commentedAt: goLiveAt }).chosen?.automation).toBe(
      nextLive,
    );
    expect(
      chooseLive({ candidates: [nextLive], commentedAt: new Date('2026-12-10T09:59:59Z') }).chosen,
    ).toBeNull();
    expect(chooseLive({ candidates: [nextLive], commentedAt: null }).chosen).toBeNull();
  });

  it('a "next post" takes only the post it is linked to, never an id left from an earlier choice (#17, C1)', () => {
    const group = (overrides: Partial<AutomationMatchCandidate>) =>
      commentCandidateGroup({
        candidate: candidate({
          target_scope: 'next',
          target_instagram_media_id: POST,
          ...overrides,
        }),
        kind: 'comment',
        mediaId: POST,
        adId: null,
        mediaPublishedAt: null,
      });
    expect(group({ next_post_status: 'linked' })).toBe('linked');
    expect(group({ next_post_status: null })).toBeNull();
  });

  it('a linked next_live takes only its own Live (Live X locked at 10:05; Live Y the next day never matches)', () => {
    const locked = candidate({
      trigger_type: 'live_comment',
      target_scope: 'next_live',
      next_post_status: 'linked',
      target_starts_at: goLiveAt,
      target_instagram_media_id: POST,
    });
    expect(chooseLive({ candidates: [locked] }).chosen?.automation).toBe(locked);
    expect(
      chooseLive({
        candidates: [locked],
        mediaId: OTHER_POST,
        commentedAt: new Date('2026-12-11T10:00:00Z'),
      }).chosen,
    ).toBeNull();
  });

  it('a next_live on this Live comes before an any_live one, which is logged as another match', () => {
    const anyLive = candidate({ trigger_type: 'live_comment', target_scope: 'any_live' });
    const nextLive = candidate({
      trigger_type: 'live_comment',
      target_scope: 'next_live',
      next_post_status: 'linked',
      target_instagram_media_id: POST,
      target_starts_at: goLiveAt,
      ageInMinutes: 30,
    });
    const { chosen, otherMatches } = chooseLive({ candidates: [anyLive, nextLive] });
    expect(chosen?.automation).toBe(nextLive);
    expect(otherMatches).toEqual([anyLive]);
  });

  it('a post comment never reaches a Live automation', () => {
    const anyLive = candidate({ trigger_type: 'live_comment', target_scope: 'any_live' });
    expect(
      chooseCommentAutomation({
        candidates: [anyLive],
        kind: 'comment',
        mediaId: POST,
        adId: null,
        mediaPublishedAt: null,
        text: 'link',
      }).chosen,
    ).toBeNull();
  });
});

describe('newest wins (change-automation-lifecycle AL5)', () => {
  /** Two "any post" comment automations that both match; the chosen one and the other. */
  function chooseBetween(candidates: AutomationMatchCandidate[]) {
    return chooseCommentAutomation({
      candidates,
      kind: 'comment',
      mediaId: POST,
      adId: null,
      mediaPublishedAt: null,
      text: 'hi',
    });
  }

  it('the latest go-live wins, even when it was created first (a resume moves it to the front)', () => {
    const resumed = candidate({ ageInMinutes: 600 });
    const resumedNow = { ...resumed, published_at: new Date(Date.UTC(2026, 10, 21, 12, 5)) };
    const newerCreated = candidate({ ageInMinutes: 5 });
    const { chosen, otherMatches } = chooseBetween([newerCreated, resumedNow]);
    expect(chosen?.automation).toBe(resumedNow);
    expect(otherMatches).toEqual([newerCreated]);
  });

  it('the same go-live time: the newest id wins; a never-live candidate comes last', () => {
    const lowerId = candidate();
    const higherId = { ...candidate(), published_at: lowerId.published_at };
    expect(chooseBetween([lowerId, higherId]).chosen?.automation).toBe(higherId);
    const neverLive = { ...candidate(), published_at: null };
    const { chosen, otherMatches } = chooseBetween([neverLive, lowerId]);
    expect(chosen?.automation).toBe(lowerId);
    expect(otherMatches).toEqual([neverLive]);
  });
});

describe('chooseMessageAutomation (plan §4.3 levels 3–5)', () => {
  it('a keyword DM: its own way before "also start from", then newest first', () => {
    const also = candidate({ also_start_from: ['dm'], keywords: ['price'], ageInMinutes: 60 });
    const own = candidate({ trigger_type: 'dm_keyword', keywords: ['price'] });
    const match = chooseMessageAutomation({ candidates: [also, own], input: message() });
    expect(match?.automation).toBe(own);
    expect(match?.triggerType).toBe('dm_keyword');
    const viaAlso = chooseMessageAutomation({ candidates: [also], input: message() });
    expect(viaAlso).toEqual({ automation: also, triggerType: 'dm_keyword' });
  });

  it('a story reply: one story before "any story"; a story mention; a shared post', () => {
    const anyStory = candidate({ trigger_type: 'story_reply', ageInMinutes: 60 });
    const thisStory = candidate({
      trigger_type: 'story_reply',
      target_scope: 'specific',
      target_instagram_story_id: STORY,
    });
    expect(
      chooseMessageAutomation({
        candidates: [anyStory, thisStory],
        input: message({ kind: 'story_reply', storyId: STORY }),
      })?.automation,
    ).toBe(thisStory);
    const mention = candidate({ trigger_type: 'story_mention' });
    expect(
      chooseMessageAutomation({
        candidates: [mention],
        input: message({ kind: 'story_mention', text: null, storyId: STORY }),
      })?.triggerType,
    ).toBe('story_mention');
    const shared = candidate({ trigger_type: 'shared_post' });
    expect(
      chooseMessageAutomation({
        candidates: [shared],
        input: message({
          kind: 'shared_post',
          text: null,
          sharedMediaId: POST,
          isOwnSharedPost: true,
        }),
      })?.automation,
    ).toBe(shared);
  });

  // fix-lane-thirteen-edge-cases #3 (SP1).
  it('"any post" answers only a share of the account\'s own post; "one post" needs no owner', () => {
    const anyPost = candidate({ trigger_type: 'shared_post' });
    const onePost = candidate({
      trigger_type: 'shared_post',
      target_scope: 'specific',
      target_instagram_media_id: POST,
    });
    const first = candidate({ trigger_type: 'first_message' });
    const share = message({ kind: 'shared_post', text: null, sharedMediaId: POST });
    expect(chooseMessageAutomation({ candidates: [anyPost], input: share })).toBeNull();
    expect(
      chooseMessageAutomation({
        candidates: [anyPost],
        input: { ...share, isOwnSharedPost: false },
      }),
    ).toBeNull();
    expect(
      chooseMessageAutomation({
        candidates: [anyPost, first],
        input: { ...share, isFirstMessage: true },
      })?.automation,
    ).toBe(first);
    expect(chooseMessageAutomation({ candidates: [onePost], input: share })?.automation).toBe(
      onePost,
    );
  });

  it('the welcome after only other starts waits out a chat the owner answers by hand; her very first message still gets it (bug 46)', () => {
    const first = candidate({ trigger_type: 'first_message' });
    const chosen = (input: { isFirstInChat: boolean; isOwnerChatting: boolean }) =>
      chooseMessageAutomation({
        candidates: [first],
        input: message({ text: 'hi', isFirstMessage: true, ...input }),
      })?.automation;
    expect(chosen({ isFirstInChat: false, isOwnerChatting: false })).toBe(first);
    expect(chosen({ isFirstInChat: false, isOwnerChatting: true })).toBeUndefined();
    expect(chosen({ isFirstInChat: true, isOwnerChatting: true })).toBe(first);
  });

  it('her first DM, then "no other automation answered" — not while the owner chats by hand', () => {
    const first = candidate({ trigger_type: 'first_message' });
    const fallback = candidate({ trigger_type: 'default_reply' });
    expect(
      chooseMessageAutomation({
        candidates: [first, fallback],
        input: message({ text: 'hi', isFirstMessage: true }),
      })?.automation,
    ).toBe(first);
    expect(
      chooseMessageAutomation({ candidates: [first, fallback], input: message({ text: 'hi' }) })
        ?.automation,
    ).toBe(fallback);
    expect(
      chooseMessageAutomation({
        candidates: [fallback],
        input: message({ text: 'hi', isOwnerChatting: true }),
      }),
    ).toBeNull();
  });

  it('a story reply, story mention or shared post level 3 does not take reaches levels 4 and 5 (fix-lane-eight-edge-cases AR2, #46 #47)', () => {
    const first = candidate({ trigger_type: 'first_message' });
    const fallback = candidate({ trigger_type: 'default_reply' });
    const otherStory = candidate({
      trigger_type: 'story_reply',
      target_scope: 'specific',
      target_instagram_story_id: '17910000000000099',
    });
    const inputs = [
      message({ kind: 'story_reply', text: 'love this', storyId: STORY }),
      message({ kind: 'story_mention', text: null, storyId: null }),
      message({ kind: 'shared_post', text: null, sharedMediaId: POST }),
    ];
    for (const input of inputs) {
      const candidates = [otherStory, first, fallback];
      expect(
        chooseMessageAutomation({ candidates, input: { ...input, isFirstMessage: true } }),
      ).toEqual({ automation: first, triggerType: 'first_message' });
      expect(chooseMessageAutomation({ candidates, input })).toEqual({
        automation: fallback,
        triggerType: 'default_reply',
      });
      expect(
        chooseMessageAutomation({ candidates, input: { ...input, isOwnerChatting: true } }),
      ).toBeNull();
    }
    // Level 3 still beats level 4: a story-reply automation that takes it leaves no welcome.
    const anyStory = candidate({ trigger_type: 'story_reply' });
    expect(
      chooseMessageAutomation({
        candidates: [first, fallback, anyStory],
        input: { ...inputs[0]!, isFirstMessage: true },
      }),
    ).toEqual({ automation: anyStory, triggerType: 'story_reply' });
  });

  it('while a run of hers waits on a live automation, a story kind stops after level 3 (fix-lane-eight-edge-cases D22)', () => {
    const first = candidate({ trigger_type: 'first_message' });
    const fallback = candidate({ trigger_type: 'default_reply' });
    const anyStory = candidate({ trigger_type: 'story_reply' });
    const input = message({
      kind: 'story_reply',
      text: 'love this',
      storyId: STORY,
      isFirstMessage: true,
      hasLiveWaitingRun: true,
    });
    expect(chooseMessageAutomation({ candidates: [first, fallback], input })).toBeNull();
    expect(chooseMessageAutomation({ candidates: [first, fallback, anyStory], input })).toEqual({
      automation: anyStory,
      triggerType: 'story_reply',
    });
    // Her typed DM never gets here with such a run: level 1 answers it first.
    expect(
      chooseMessageAutomation({
        candidates: [first, fallback],
        input: message({ text: 'hi', isFirstMessage: true, hasLiveWaitingRun: true }),
      }),
    ).toEqual({ automation: first, triggerType: 'first_message' });
  });

  it('a message without words reaches only levels 4 and 5', () => {
    const keyword = candidate({ trigger_type: 'dm_keyword', keywords: ['price'] });
    expect(
      chooseMessageAutomation({ candidates: [keyword], input: message({ text: null }) }),
    ).toBeNull();
  });
});

describe('chooseExactSourceAutomation and chooseTagAutomation', () => {
  it('a starter question, a ref and an ad name their automation', () => {
    const starter = candidate({ trigger_type: 'starter_question', starter_questions: ['Prices?'] });
    const ref = candidate({ trigger_type: 'ref_link', ref_code: 'spring' });
    const ad = candidate({ trigger_type: 'ad_message', ad_id: '55' });
    const candidates = [starter, ref, ad];
    expect(
      chooseExactSourceAutomation({ candidates, kind: 'starter_question', value: 'Prices?' })
        ?.automation,
    ).toBe(starter);
    expect(
      chooseExactSourceAutomation({ candidates, kind: 'ref_link', value: 'spring' })?.automation,
    ).toBe(ref);
    expect(
      chooseExactSourceAutomation({ candidates, kind: 'ad_message', value: '55' })?.automation,
    ).toBe(ad);
    expect(
      chooseExactSourceAutomation({ candidates, kind: 'ref_link', value: 'other' }),
    ).toBeNull();
  });

  it('a tag starts the newest automation of that change and tag, never its own source', () => {
    const older = candidate({ trigger_type: 'tag_added', trigger_tag: 'vip', ageInMinutes: 9 });
    const newer = candidate({ trigger_type: 'tag_added', trigger_tag: 'vip' });
    expect(
      chooseTagAutomation({
        candidates: [older, newer],
        change: 'added',
        tag: 'vip',
        sourceAutomationId: null,
      })?.automation,
    ).toBe(newer);
    expect(
      chooseTagAutomation({
        candidates: [newer, older],
        change: 'added',
        tag: 'vip',
        sourceAutomationId: newer.id,
      })?.automation,
    ).toBe(older);
    expect(
      chooseTagAutomation({
        candidates: [older],
        change: 'removed',
        tag: 'vip',
        sourceAutomationId: null,
      }),
    ).toBeNull();
  });
});

describe('a tag trigger matches by the one tag-name rule (fix-lane-nine-edge-cases C4, #56)', () => {
  it('a legacy two-space trigger fires on a one-space tag, and a one-space trigger on a legacy two-space tag', () => {
    const legacy = candidate({ trigger_type: 'tag_added', trigger_tag: 'Sale  2026' });
    expect(
      chooseTagAutomation({
        candidates: [legacy],
        change: 'added',
        tag: 'Sale 2026',
        sourceAutomationId: null,
      })?.automation,
    ).toBe(legacy);
    const spaced = candidate({ trigger_type: 'tag_removed', trigger_tag: 'Sale 2026' });
    expect(
      chooseTagAutomation({
        candidates: [spaced],
        change: 'removed',
        tag: 'sale \t 2026',
        sourceAutomationId: null,
      })?.automation,
    ).toBe(spaced);
  });

  it('a trigger fires on its tag in the other Unicode form (fix-audience-tags-notes-and-filters TG1, bug 9)', () => {
    const composed = 'caf\u00E9';
    const decomposed = 'cafe\u0301';
    for (const [triggerTag, tag] of [
      [composed, decomposed],
      [decomposed, composed],
    ] as const) {
      const trigger = candidate({ trigger_type: 'tag_added', trigger_tag: triggerTag });
      expect(
        chooseTagAutomation({
          candidates: [trigger],
          change: 'added',
          tag,
          sourceAutomationId: null,
        })?.automation,
      ).toBe(trigger);
    }
  });

  it('never matches another tag, a tagless automation or its own source', () => {
    const sale = candidate({ trigger_type: 'tag_added', trigger_tag: 'Sale 2026' });
    const tagless = candidate({ trigger_type: 'tag_added', trigger_tag: null });
    expect(
      chooseTagAutomation({
        candidates: [sale, tagless],
        change: 'added',
        tag: 'Sale 2025',
        sourceAutomationId: null,
      }),
    ).toBeNull();
    expect(
      chooseTagAutomation({
        candidates: [sale],
        change: 'added',
        tag: 'Sale  2026',
        sourceAutomationId: sale.id,
      }),
    ).toBeNull();
  });
});

describe('the answer a DM carries (D18)', () => {
  it('the email: the quick reply, then an attachment, then the typed text', () => {
    expect(
      pickEmailAnswer({ quickReplyPayload: 'a@x.com', attachmentEmail: 'b@x.com', text: 'c' }),
    ).toBe('a@x.com');
    expect(pickEmailAnswer({ quickReplyPayload: ' ', attachmentEmail: 'b@x.com', text: 'c' })).toBe(
      'b@x.com',
    );
    expect(
      pickEmailAnswer({ quickReplyPayload: null, attachmentEmail: null, text: null }),
    ).toBeNull();
  });

  it('the phone: the quick reply, then the typed text', () => {
    expect(pickPhoneAnswer({ quickReplyPayload: '+15550100123', text: 'x' })).toBe('+15550100123');
    expect(pickPhoneAnswer({ quickReplyPayload: null, text: '555 010 0123' })).toBe('555 010 0123');
  });
});

describe('chooseMentionAutomation (feat-instagram-engage IM3)', () => {
  it('the newest live mention automation whose sources hold the mention’s, never another way to start', () => {
    const captionOnly = candidate({
      trigger_type: 'mention',
      mention_sources: ['caption'],
      ageInMinutes: 10,
    });
    const both = candidate({
      trigger_type: 'mention',
      mention_sources: ['caption', 'comment'],
      ageInMinutes: 30,
    });
    const storyMention = candidate({ trigger_type: 'story_mention', ageInMinutes: 0 });
    const candidates = [both, storyMention, captionOnly];

    expect(chooseMentionAutomation({ candidates, source: 'caption' })).toEqual({
      automation: captionOnly,
      triggerType: 'mention',
    });
    expect(chooseMentionAutomation({ candidates, source: 'comment' })?.automation).toBe(both);
  });

  it('a row without stored sources takes both; none of the source → null', () => {
    const legacy = candidate({ trigger_type: 'mention' });
    expect(chooseMentionAutomation({ candidates: [legacy], source: 'comment' })?.automation).toBe(
      legacy,
    );
    const captionOnly = candidate({ trigger_type: 'mention', mention_sources: ['caption'] });
    expect(chooseMentionAutomation({ candidates: [captionOnly], source: 'comment' })).toBeNull();
    expect(chooseMentionAutomation({ candidates: [], source: 'caption' })).toBeNull();
  });
});

describe('keyword match modes (feat-automation-triggers AT4, T-D7, T-D12)', () => {
  it('contains: the keyword as written inside the text; a typo does not match', () => {
    expect(
      matchAutomationKeyword({ keywords: ['link'], text: 'send the LINK', mode: 'contains' }),
    ).toEqual({
      keyword: 'link',
      kind: 'exact',
    });
    expect(
      matchAutomationKeyword({ keywords: ['guide'], text: 'the guida', mode: 'contains' }),
    ).toBeNull();
  });

  it('exact: the whole text equals a keyword once case, spaces and outer punctuation are dropped', () => {
    expect(
      matchAutomationKeyword({ keywords: ['price'], text: '  Price!! ', mode: 'exact' }),
    ).toEqual({
      keyword: 'price',
      kind: 'exact',
    });
    expect(
      matchAutomationKeyword({ keywords: ['price list'], text: 'Price   list?', mode: 'exact' }),
    ).not.toBeNull();
    expect(
      matchAutomationKeyword({ keywords: ['price'], text: 'price please', mode: 'exact' }),
    ).toBeNull();
    // A keyword of punctuation alone is compared as typed, never skipped
    // (fix-lane-three-and-five-edge-cases D8).
    expect(matchAutomationKeyword({ keywords: ['!!'], text: '!!', mode: 'exact' })).toEqual({
      keyword: '!!',
      kind: 'exact',
    });
  });

  it("similar (the default — today's rule): contains, else one wrong letter on words of 5+ letters", () => {
    expect(
      matchAutomationKeyword({ keywords: ['guide'], text: 'the guida', mode: 'similar' })?.kind,
    ).toBe('close');
    expect(matchAutomationKeyword({ keywords: ['guide'], text: 'the guida' })?.kind).toBe('close');
  });

  it('any matches every text, even with keywords stored; a stored value outside the list reads as similar', () => {
    expect(
      matchesAutomationKeywords({
        keywords: ['price'],
        text: 'hello',
        mode: 'any',
        isMatchWithoutKeywords: false,
      }),
    ).toBe(true);
    expect(matchAutomationKeyword({ keywords: ['price'], text: 'price', mode: 'any' })).toBeNull();
    const legacy = candidate({ keywords: ['guide'] });
    expect(
      chooseCommentAutomation({
        candidates: [legacy],
        kind: 'comment',
        mediaId: POST,
        adId: null,
        mediaPublishedAt: null,
        text: 'guida please',
      }).chosen?.automation,
    ).toBe(legacy);
  });

  it('no keywords under a keyword mode still matches every comment (rows saved without a mode, T-D28)', () => {
    const empty = candidate({ keywords: [], keyword_match: 'contains' });
    expect(
      chooseCommentAutomation({
        candidates: [empty],
        kind: 'comment',
        mediaId: POST,
        adId: null,
        mediaPublishedAt: null,
        text: 'hi',
      }).chosen?.automation,
    ).toBe(empty);
  });

  it('an any DM automation answers a DM with words; "also start from DM" under any needs a keyword', () => {
    const anyDm = candidate({ trigger_type: 'dm_keyword', keywords: [], keyword_match: 'any' });
    expect(
      chooseMessageAutomation({ candidates: [anyDm], input: message({ text: 'hello' }) })
        ?.automation,
    ).toBe(anyDm);
    expect(
      chooseMessageAutomation({ candidates: [anyDm], input: message({ text: null }) }),
    ).toBeNull();
    const anyComment = candidate({
      keywords: ['price'],
      keyword_match: 'any',
      also_start_from: ['dm'],
    });
    expect(
      chooseMessageAutomation({ candidates: [anyComment], input: message({ text: 'hello' }) }),
    ).toBeNull();
    expect(
      chooseMessageAutomation({ candidates: [anyComment], input: message({ text: 'price?' }) })
        ?.triggerType,
    ).toBe('dm_keyword');
  });
});

describe('emoji, symbols and accents typed two ways (fix-lane-three-and-five-edge-cases AU2, AU3, D8, D9)', () => {
  const FIRE = '\u{1F525}'; // 🔥 — one symbol, no letter
  const HEART = '\u2764\uFE0F'; // ❤️ — the heart and its emoji variation selector
  const COMPOSED_CAFE = 'caf\u00E9'; // é as one character
  const DECOMPOSED_CAFE = 'cafe\u0301'; // e + the combining acute accent
  const exact = (keyword: string, text: string) =>
    matchAutomationKeyword({ keywords: [keyword], text, mode: 'exact' });

  it('an exact keyword of only emoji matches a comment that is exactly it (#49)', () => {
    expect(exact(FIRE, FIRE)).toEqual({ keyword: FIRE, kind: 'exact' });
    expect(exact(FIRE, `  ${FIRE} `)).toEqual({ keyword: FIRE, kind: 'exact' });
    expect(exact(FIRE, `${FIRE}!`)).toEqual({ keyword: FIRE, kind: 'exact' });
    expect(exact(HEART, HEART)).toEqual({ keyword: HEART, kind: 'exact' });
    // The heart with and without its emoji variation selector is one keyword.
    expect(exact(HEART, '\u2764')).toEqual({ keyword: HEART, kind: 'exact' });
    expect(exact('\u2764', HEART)).toEqual({ keyword: '\u2764', kind: 'exact' });
    // Exact is still exact: another emoji, a doubled one or words beside it do not match.
    expect(exact(FIRE, HEART)).toBeNull();
    expect(exact(FIRE, `${FIRE}${FIRE}`)).toBeNull();
    expect(exact(FIRE, `${FIRE} sale`)).toBeNull();
    // An emoji-only text never matches a word keyword, nor a punctuation-only one.
    expect(exact('price', FIRE)).toBeNull();
    expect(exact('!!!', FIRE)).toBeNull();
  });

  it('a keyword that cleaning leaves empty (!!!) is compared as typed, trimmed, never skipped (#49)', () => {
    expect(exact('!!!', '!!!')).toEqual({ keyword: '!!!', kind: 'exact' });
    expect(exact('!!!', '  !!!  ')).toEqual({ keyword: '!!!', kind: 'exact' });
    expect(exact('!!!', '!!')).toBeNull();
    expect(exact('!!!', '!!!?')).toBeNull();
    expect(exact('!!!', '')).toBeNull();
    expect(exact('!!!', 'price')).toBeNull();
  });

  it('a word keyword still ignores case, spacing and the punctuation around it', () => {
    expect(exact('price', 'price?')).toEqual({ keyword: 'price', kind: 'exact' });
    expect(exact('price', '  ¿Price?! ')).toEqual({ keyword: 'price', kind: 'exact' });
    expect(exact('price list', 'Price   list...')).not.toBeNull();
    expect(exact('price', 'prices')).toBeNull();
  });

  it('a word keyword still ignores an emoji or symbol around it (D28)', () => {
    expect(exact('price', `price ${String.fromCodePoint(0x1f60a)}`)).toEqual({
      keyword: 'price',
      kind: 'exact',
    });
    expect(exact('price', `${FIRE} price ${HEART}`)).toEqual({ keyword: 'price', kind: 'exact' });
    expect(exact('price', `price ${FIRE} now`)).toBeNull();
  });

  it('contains and similar already find an emoji keyword inside the text', () => {
    for (const mode of ['contains', 'similar'] as const) {
      expect(matchAutomationKeyword({ keywords: [FIRE], text: `so ${FIRE} today`, mode })).toEqual({
        keyword: FIRE,
        kind: 'exact',
      });
      expect(matchAutomationKeyword({ keywords: [HEART], text: `love it ${HEART}`, mode })).toEqual(
        { keyword: HEART, kind: 'exact' },
      );
    }
  });

  it('é as one character matches e + accent, and the reverse, in contains, exact and similar (#50)', () => {
    expect(COMPOSED_CAFE).not.toBe(DECOMPOSED_CAFE);
    for (const mode of ['contains', 'similar'] as const) {
      expect(
        matchAutomationKeyword({
          keywords: [COMPOSED_CAFE],
          text: `${DECOMPOSED_CAFE} please`,
          mode,
        }),
      ).toEqual({ keyword: COMPOSED_CAFE, kind: 'exact' });
      expect(
        matchAutomationKeyword({
          keywords: [DECOMPOSED_CAFE],
          text: `${COMPOSED_CAFE} please`,
          mode,
        }),
      ).toEqual({ keyword: DECOMPOSED_CAFE, kind: 'exact' });
    }
    expect(exact(COMPOSED_CAFE, `${DECOMPOSED_CAFE}!`)).toEqual({
      keyword: COMPOSED_CAFE,
      kind: 'exact',
    });
    expect(exact(DECOMPOSED_CAFE, COMPOSED_CAFE.toUpperCase())).toEqual({
      keyword: DECOMPOSED_CAFE,
      kind: 'exact',
    });
  });

  it('similar counts an accented letter as one letter, typed either way (#50)', () => {
    // "résumé" (6 letters) one letter off as "resumé": the accent typed apart is no second difference.
    const composed = 'r\u00E9sum\u00E9';
    const decomposedTypo = 'resume\u0301';
    expect(
      matchAutomationKeyword({
        keywords: [composed],
        text: `my ${decomposedTypo}`,
        mode: 'similar',
      }),
    ).toEqual({ keyword: composed, kind: 'close' });
    expect(
      matchAutomationKeyword({
        keywords: [composed],
        text: `my ${decomposedTypo}`,
        mode: 'contains',
      }),
    ).toBeNull();
  });

  it('❤ and ❤️ are one keyword in contains and similar too, both ways (D28)', () => {
    const heartAlone = '\u2764';
    for (const mode of ['contains', 'similar'] as const) {
      expect(
        matchAutomationKeyword({ keywords: [HEART], text: `${heartAlone} love`, mode }),
      ).toEqual({ keyword: HEART, kind: 'exact' });
      expect(
        matchAutomationKeyword({ keywords: [heartAlone], text: `${HEART} love`, mode }),
      ).toEqual({ keyword: heartAlone, kind: 'exact' });
    }
    // Inside an emoji sequence as well: ❤️‍🔥 typed with or without the selector.
    const heartOnFire = '\u2764\uFE0F\u200D\u{1F525}';
    const heartOnFireBare = '\u2764\u200D\u{1F525}';
    expect(exact(heartOnFire, heartOnFireBare)).toEqual({ keyword: heartOnFire, kind: 'exact' });
    // A keyword the fold empties (a lone selector) matches nothing, never every text.
    expect(
      matchAutomationKeyword({ keywords: ['\uFE0F'], text: 'any comment', mode: 'contains' }),
    ).toBeNull();
    // Another emoji is still another keyword.
    expect(
      matchAutomationKeyword({ keywords: [HEART], text: `${FIRE} love`, mode: 'contains' }),
    ).toBeNull();
  });

  it('the boolean match agrees (the run worker and the past-comment read use it)', () => {
    expect(
      matchesAutomationKeywords({
        keywords: [FIRE],
        text: FIRE,
        mode: 'exact',
        isMatchWithoutKeywords: false,
      }),
    ).toBe(true);
    expect(
      matchesAutomationKeywords({
        keywords: [DECOMPOSED_CAFE],
        text: COMPOSED_CAFE,
        mode: 'exact',
        isMatchWithoutKeywords: false,
      }),
    ).toBe(true);
  });
});

describe('keyword-matched before any (feat-automation-triggers T-D9, AT12)', () => {
  it('on the same target a keyword-matched automation beats a newer any one', () => {
    const keyworded = candidate({
      keywords: ['price'],
      keyword_match: 'contains',
      ageInMinutes: 60,
    });
    const anyNewer = candidate({ keywords: [], keyword_match: 'any', ageInMinutes: 1 });
    const result = chooseCommentAutomation({
      candidates: [anyNewer, keyworded],
      kind: 'comment',
      mediaId: POST,
      adId: null,
      mediaPublishedAt: null,
      text: 'price?',
    });
    expect(result.chosen?.automation).toBe(keyworded);
    expect(result.otherMatches).toEqual([anyNewer]);
  });

  it('a post-linked any automation still beats an "any post" keyword one (target first)', () => {
    const linkedAny = candidate({
      target_scope: 'specific',
      target_instagram_media_id: POST,
      keyword_match: 'any',
    });
    const anyPostKeyword = candidate({ keywords: ['price'], keyword_match: 'contains' });
    expect(
      chooseCommentAutomation({
        candidates: [anyPostKeyword, linkedAny],
        kind: 'comment',
        mediaId: POST,
        adId: null,
        mediaPublishedAt: null,
        text: 'price',
      }).chosen?.automation,
    ).toBe(linkedAny);
  });

  it('a keyword DM automation beats a newer any DM automation', () => {
    const keyworded = candidate({
      trigger_type: 'dm_keyword',
      keywords: ['price'],
      ageInMinutes: 30,
    });
    const anyNewer = candidate({
      trigger_type: 'dm_keyword',
      keyword_match: 'any',
      ageInMinutes: 1,
    });
    expect(
      chooseMessageAutomation({ candidates: [anyNewer, keyworded], input: message() })?.automation,
    ).toBe(keyworded);
  });
});

describe('automationWindowStateAt (feat-automation-triggers AT5, T-D30)', () => {
  const START = new Date('2026-12-10T00:00:00.000Z');
  const END = new Date('2026-12-11T00:00:00.000Z');
  it('null without dates; upcoming before the start; active from the start; ended from the end', () => {
    expect(
      automationWindowStateAt({ activeStartsAt: null, activeEndsAt: null, at: START }),
    ).toBeNull();
    expect(
      automationWindowStateAt({
        activeStartsAt: START,
        activeEndsAt: END,
        at: new Date(START.getTime() - 1),
      }),
    ).toBe('upcoming');
    expect(automationWindowStateAt({ activeStartsAt: START, activeEndsAt: END, at: START })).toBe(
      'active',
    );
    expect(
      automationWindowStateAt({
        activeStartsAt: START,
        activeEndsAt: END,
        at: new Date(END.getTime() - 1),
      }),
    ).toBe('active');
    expect(automationWindowStateAt({ activeStartsAt: START, activeEndsAt: END, at: END })).toBe(
      'ended',
    );
    expect(automationWindowStateAt({ activeStartsAt: null, activeEndsAt: END, at: START })).toBe(
      'active',
    );
  });
});

describe('a story reply between two dates (feat-automation-triggers AT5)', () => {
  const STARTS = new Date('2026-12-01T00:00:00.000Z');
  const ENDS = new Date('2026-12-08T00:00:00.000Z');
  const between = () =>
    candidate({
      trigger_type: 'story_reply',
      target_scope: 'between',
      target_starts_at: STARTS,
      target_ends_at: ENDS,
      keyword_match: 'any',
    });
  it('matches a stored story published inside the dates; outside or unknown never', () => {
    const automation = between();
    const reply = (storyPublishedAt: Date | null) =>
      chooseMessageAutomation({
        candidates: [automation],
        input: message({ kind: 'story_reply', storyId: STORY, storyPublishedAt }),
      });
    expect(reply(new Date('2026-12-03T00:00:00.000Z'))?.automation).toBe(automation);
    expect(reply(ENDS)?.automation).toBe(automation);
    expect(reply(new Date('2026-12-09T00:00:00.000Z'))).toBeNull();
    expect(reply(null)).toBeNull();
  });
});

describe('"from this post on" (feat-automation-triggers AT7, T-D18)', () => {
  const PICKED_AT = new Date('2026-12-01T10:00:00.000Z');
  const fromPost = () =>
    candidate({
      target_scope: 'from_post',
      target_instagram_media_id: POST,
      target_starts_at: PICKED_AT,
      keyword_match: 'any',
    });
  const commentOn = (
    automation: AutomationMatchCandidate,
    mediaId: string,
    mediaPublishedAt: Date | null,
  ) =>
    chooseCommentAutomation({
      candidates: [automation],
      kind: 'comment',
      mediaId,
      adId: null,
      mediaPublishedAt,
      text: 'hi',
    }).chosen?.automation ?? null;

  it('takes the picked post and every post published at or after it; an older or unknown-time post never', () => {
    const automation = fromPost();
    expect(commentOn(automation, POST, null)).toBe(automation);
    expect(commentOn(automation, OTHER_POST, PICKED_AT)).toBe(automation);
    expect(commentOn(automation, OTHER_POST, new Date('2026-12-05T00:00:00.000Z'))).toBe(
      automation,
    );
    expect(commentOn(automation, OTHER_POST, new Date('2026-11-30T00:00:00.000Z'))).toBeNull();
    expect(commentOn(automation, OTHER_POST, null)).toBeNull();
  });

  it('ranks with the linked automations, before an "any post" one', () => {
    const automation = fromPost();
    const anyPostNewer = candidate({ keyword_match: 'any', ageInMinutes: -5 });
    expect(
      chooseCommentAutomation({
        candidates: [anyPostNewer, automation],
        kind: 'comment',
        mediaId: OTHER_POST,
        adId: null,
        mediaPublishedAt: new Date('2026-12-05T00:00:00.000Z'),
        text: 'hi',
      }).chosen?.automation,
    ).toBe(automation);
  });
});

describe('any ad and boosted posts (feat-automation-triggers AT8, T-D10)', () => {
  const AD = '23850000000000001';
  const OTHER_AD = '23850000000000002';
  const adComment = (
    candidates: AutomationMatchCandidate[],
    extra: Partial<Parameters<typeof chooseCommentAutomation>[0]> = {},
  ) =>
    chooseCommentAutomation({
      candidates,
      kind: 'ad_comment',
      mediaId: OTHER_POST,
      adId: AD,
      mediaPublishedAt: null,
      text: 'hi',
      ...extra,
    });

  it('an ad comment automation without an ad answers every ad; one ad beats any ad even when older', () => {
    const anyAd = candidate({
      trigger_type: 'ad_comment',
      ad_id: null,
      keyword_match: 'any',
      ageInMinutes: 1,
    });
    const oneAd = candidate({
      trigger_type: 'ad_comment',
      ad_id: AD,
      keyword_match: 'any',
      ageInMinutes: 60,
    });
    expect(adComment([anyAd]).chosen?.automation).toBe(anyAd);
    expect(adComment([anyAd, oneAd]).chosen?.automation).toBe(oneAd);
    expect(adComment([anyAd, oneAd], { adId: OTHER_AD }).chosen?.automation).toBe(anyAd);
    expect(adComment([anyAd], { adId: null, kind: 'comment' }).chosen).toBeNull();
  });

  it("a boosted post's ad comment reaches the post's own comment automations, with the post's time", () => {
    const onePost = candidate({
      target_scope: 'specific',
      target_instagram_media_id: POST,
      keyword_match: 'any',
    });
    expect(adComment([onePost]).chosen).toBeNull();
    expect(adComment([onePost], { originalMediaId: POST }).chosen?.automation).toBe(onePost);
    const between = candidate({
      target_scope: 'between',
      target_starts_at: new Date('2026-12-01T00:00:00.000Z'),
      target_ends_at: new Date('2026-12-08T00:00:00.000Z'),
      keyword_match: 'any',
    });
    expect(
      adComment([between], {
        originalMediaId: POST,
        originalMediaPublishedAt: new Date('2026-12-02T00:00:00.000Z'),
      }).chosen?.automation,
    ).toBe(between);
    expect(
      adComment([between], { originalMediaId: POST, originalMediaPublishedAt: null }).chosen,
    ).toBeNull();
  });

  it('an ad message: one ad before any ad, then newest', () => {
    const anyAd = candidate({ trigger_type: 'ad_message', ad_id: null, ageInMinutes: 1 });
    const oneAd = candidate({ trigger_type: 'ad_message', ad_id: AD, ageInMinutes: 60 });
    expect(
      chooseExactSourceAutomation({ candidates: [anyAd, oneAd], kind: 'ad_message', value: AD })
        ?.automation,
    ).toBe(oneAd);
    expect(
      chooseExactSourceAutomation({
        candidates: [anyAd, oneAd],
        kind: 'ad_message',
        value: OTHER_AD,
      })?.automation,
    ).toBe(anyAd);
  });
});

describe('a story share starts a story repost first (feat-automation-triggers AT10, T-D20, T-D21)', () => {
  it('offers a story share to the newest live `any` story repost before a DM keyword', () => {
    const older = candidate({ trigger_type: 'story_repost', ageInMinutes: 10 });
    const newer = candidate({ trigger_type: 'story_repost' });
    const keyword = candidate({ trigger_type: 'dm_keyword', keywords: ['price'] });
    const match = chooseMessageAutomation({
      candidates: [older, keyword, newer],
      input: message({ text: 'price please', isStoryShare: true }),
    });
    expect(match).toEqual({ automation: newer, triggerType: 'story_repost' });
  });

  it('falls back to the usual message order without a story repost, or for a plain DM', () => {
    const keyword = candidate({ trigger_type: 'dm_keyword', keywords: ['price'] });
    const repost = candidate({ trigger_type: 'story_repost' });
    expect(
      chooseMessageAutomation({
        candidates: [keyword],
        input: message({ text: 'price please', isStoryShare: true }),
      })?.automation,
    ).toBe(keyword);
    // Not a story share: a story-repost automation never takes a plain DM.
    expect(
      chooseMessageAutomation({
        candidates: [repost],
        input: message({ text: 'price please' }),
      }),
    ).toBeNull();
    // A specific-story scope cannot match: a share names no story of the account.
    expect(
      chooseMessageAutomation({
        candidates: [candidate({ trigger_type: 'story_repost', target_scope: 'specific' })],
        input: message({ text: null, isStoryShare: true }),
      }),
    ).toBeNull();
  });
});

describe('the target-specific rank and the exact target (AUTO-3, #45)', () => {
  const AD = '23850000000000001';
  const LIVE = '17900000000000003';

  it('names a comment, story-reply and shared-post automation set on a target, a next Live and one ad', () => {
    const specific = (overrides: Partial<AutomationMatchCandidate>) =>
      isTargetSpecificAutomation(candidate(overrides));
    expect(specific({ trigger_type: 'comment', target_scope: 'any' })).toBe(false);
    for (const targetScope of ['specific', 'next', 'between', 'from_post']) {
      expect(specific({ trigger_type: 'comment', target_scope: targetScope })).toBe(true);
    }
    expect(specific({ trigger_type: 'live_comment', target_scope: 'any_live' })).toBe(false);
    expect(specific({ trigger_type: 'live_comment', target_scope: 'any' })).toBe(false);
    expect(specific({ trigger_type: 'live_comment', target_scope: 'next_live' })).toBe(true);
    expect(specific({ trigger_type: 'ad_comment', ad_id: null })).toBe(false);
    expect(specific({ trigger_type: 'ad_comment', ad_id: AD })).toBe(true);
    expect(specific({ trigger_type: 'story_reply', target_scope: 'any' })).toBe(false);
    expect(specific({ trigger_type: 'story_reply', target_scope: 'specific' })).toBe(true);
    expect(specific({ trigger_type: 'story_reply', target_scope: 'between' })).toBe(true);
    expect(specific({ trigger_type: 'shared_post', target_scope: 'specific' })).toBe(true);
    expect(specific({ trigger_type: 'dm_keyword', target_scope: 'specific' })).toBe(false);
  });

  it('agrees with the engine: the targeted one answers on its target, even older and without keywords', () => {
    const onPost = candidate({
      target_scope: 'specific',
      target_instagram_media_id: POST,
      keyword_match: 'any',
      ageInMinutes: 60,
    });
    const anyPost = candidate({ keywords: ['qaauto'], ageInMinutes: 1 });
    const comment = (mediaId: string) =>
      chooseCommentAutomation({
        candidates: [anyPost, onPost],
        kind: 'comment',
        mediaId,
        adId: null,
        mediaPublishedAt: null,
        text: 'qaauto',
      }).chosen?.automation;
    expect(isTargetSpecificAutomation(onPost)).toBe(true);
    expect(isTargetSpecificAutomation(anyPost)).toBe(false);
    expect(comment(POST)).toBe(onPost);
    expect(comment(OTHER_POST)).toBe(anyPost);

    const onStory = candidate({
      trigger_type: 'story_reply',
      target_scope: 'specific',
      target_instagram_story_id: STORY,
      keyword_match: 'any',
      ageInMinutes: 60,
    });
    const anyStory = candidate({ trigger_type: 'story_reply', keywords: ['qaauto'] });
    expect(
      chooseMessageAutomation({
        candidates: [anyStory, onStory],
        input: message({ kind: 'story_reply', text: 'qaauto', storyId: STORY }),
      })?.automation,
    ).toBe(onStory);
  });

  it('reads one exact post, story, ad or locked Live; none for a broad, ranged or waiting target', () => {
    const exact = (overrides: Partial<AutomationMatchCandidate>) =>
      automationExactTargetOf(candidate(overrides));
    expect(exact({ target_scope: 'specific', target_instagram_media_id: POST })).toEqual({
      kind: 'media',
      id: POST,
    });
    expect(
      exact({ target_scope: 'next', next_post_status: 'linked', target_instagram_media_id: POST }),
    ).toEqual({ kind: 'media', id: POST });
    expect(exact({ target_scope: 'next', next_post_status: 'waiting' })).toBeNull();
    expect(exact({ target_scope: 'from_post', target_instagram_media_id: POST })).toBeNull();
    expect(exact({ target_scope: 'between' })).toBeNull();
    expect(exact({ target_scope: 'any' })).toBeNull();
    expect(
      exact({
        trigger_type: 'shared_post',
        target_scope: 'specific',
        target_instagram_media_id: POST,
      }),
    ).toEqual({ kind: 'media', id: POST });
    expect(
      exact({
        trigger_type: 'live_comment',
        target_scope: 'next_live',
        next_post_status: 'linked',
        target_instagram_media_id: LIVE,
      }),
    ).toEqual({ kind: 'media', id: LIVE });
    expect(
      exact({
        trigger_type: 'live_comment',
        target_scope: 'next_live',
        next_post_status: 'waiting',
      }),
    ).toBeNull();
    expect(
      exact({
        trigger_type: 'story_reply',
        target_scope: 'specific',
        target_instagram_story_id: STORY,
      }),
    ).toEqual({ kind: 'story', id: STORY });
    expect(exact({ trigger_type: 'story_reply', target_scope: 'between' })).toBeNull();
    expect(exact({ trigger_type: 'ad_comment', ad_id: AD })).toEqual({ kind: 'ad', id: AD });
    expect(exact({ trigger_type: 'ad_comment', ad_id: null })).toBeNull();
    expect(exact({ trigger_type: 'ad_message', ad_id: AD })).toBeNull();
  });

  it('two different exact targets never take the same comment', () => {
    const onPost = candidate({
      target_scope: 'specific',
      target_instagram_media_id: POST,
      keywords: ['qaauto'],
    });
    const onOtherPost = candidate({
      target_scope: 'specific',
      target_instagram_media_id: OTHER_POST,
      keywords: ['qaauto'],
    });
    for (const mediaId of [POST, OTHER_POST]) {
      const result = chooseCommentAutomation({
        candidates: [onPost, onOtherPost],
        kind: 'comment',
        mediaId,
        adId: null,
        mediaPublishedAt: null,
        text: 'qaauto',
      });
      expect(result.otherMatches).toEqual([]);
    }
    expect(automationExactTargetOf(onPost)).not.toEqual(automationExactTargetOf(onOtherPost));
  });
});
