import { describe, expect, it } from 'vitest';
import {
  readInstagramWebhookConversationMessage,
  readInstagramWebhookEchoMessage,
} from '@/domains/app/sub-domains/instagram-webhook/instagram-webhook-conversation-message.util.js';

/**
 * The intake's reading of a stored event into a conversation message (feat-instagram-inbox CVC2,
 * ROUTE row R8): kinds, files, the message answered, taps, reactions, bounds.
 */
describe('instagram-webhook-conversation-message.util', () => {
  it('reads a text message with the message it answers', () => {
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'message',
        payload: { message: { mid: 'mid.1', text: 'Hi', reply_to: { mid: 'mid.0' } } },
      }),
    ).toEqual({
      metaMessageId: 'mid.1',
      kind: 'text',
      text: 'Hi',
      attachments: [],
      replyToMetaMessageId: 'mid.0',
      reaction: null,
      tapPayload: null,
    });
  });

  it('reads a file message as its kind, and a messages change’s value (D18)', () => {
    const read = readInstagramWebhookConversationMessage({
      eventKind: 'message',
      payload: {
        field: 'messages',
        value: {
          message: {
            mid: 'mid.2',
            attachments: [{ type: 'image', payload: { url: 'https://cdn.example.test/a.jpg' } }],
          },
        },
      },
    });
    expect(read).toMatchObject({
      kind: 'image',
      attachments: [{ type: 'image', upload_id: null, meta_url: 'https://cdn.example.test/a.jpg' }],
    });
  });

  it('keeps a shared post’s caption (Meta’s payload.title), cut to 2,200 characters', () => {
    const read = readInstagramWebhookConversationMessage({
      eventKind: 'shared_post',
      payload: {
        message: {
          mid: 'mid.3',
          attachments: [
            {
              type: 'ig_post',
              payload: {
                url: 'https://cdn.example.test/post.jpg',
                title: 'Summer drop',
                ig_post_media_id: '17900000000000001',
              },
            },
          ],
        },
      },
    });
    expect(read?.attachments).toEqual([
      {
        type: 'ig_post',
        upload_id: null,
        meta_url: 'https://cdn.example.test/post.jpg',
        meta_url_expires_at: null,
        caption: 'Summer drop',
      },
    ]);
    const long = readInstagramWebhookConversationMessage({
      eventKind: 'shared_post',
      payload: {
        message: {
          mid: 'mid.4',
          attachments: [{ type: 'ig_post', payload: { title: 'é'.repeat(2300) } }],
        },
      },
    });
    expect(Array.from(long?.attachments[0]?.caption ?? '')).toHaveLength(2200);
  });

  it('keeps no caption on a file that is not a shared post', () => {
    const read = readInstagramWebhookConversationMessage({
      eventKind: 'message',
      payload: {
        message: {
          mid: 'mid.5',
          attachments: [
            { type: 'image', payload: { url: 'https://cdn.example.test/a.jpg', title: 'x' } },
          ],
        },
      },
    });
    expect(read?.attachments[0]).not.toHaveProperty('caption');
  });

  it('keeps the saved kind of a story reply and a referral', () => {
    for (const eventKind of ['story_reply', 'referral'] as const) {
      expect(
        readInstagramWebhookConversationMessage({
          eventKind,
          payload: { message: { mid: `mid.${eventKind}`, text: 'Nice' } },
        })?.kind,
      ).toBe(eventKind);
    }
  });

  it('keeps the story a story reply answers as its first file, her own files after it (fix-lane-twelve-edge-cases SR1, #9)', () => {
    const storyUrl = 'https://lookaside.fbsbx.com/ig_messaging_cdn/?asset_id=story';
    const storyFile = {
      type: 'story_reply',
      upload_id: null,
      meta_url: storyUrl,
      meta_url_expires_at: null,
    };
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'story_reply',
        payload: {
          message: {
            mid: 'mid.story',
            text: 'love it',
            reply_to: { story: { id: '17910000000000001', url: storyUrl } },
          },
        },
      }),
    ).toMatchObject({ kind: 'story_reply', text: 'love it', attachments: [storyFile] });
    // Her own file comes after the story; the ten-file cap counts the story.
    const read = readInstagramWebhookConversationMessage({
      eventKind: 'story_reply',
      payload: {
        message: {
          mid: 'mid.story.files',
          reply_to: { story: { id: '17910000000000001', url: storyUrl } },
          attachments: Array.from({ length: 10 }, (_, index) => ({
            type: 'image',
            payload: { url: `https://cdn.example.test/${index}.jpg` },
          })),
        },
      },
    });
    expect(read?.attachments).toHaveLength(10);
    expect(read?.attachments[0]).toEqual(storyFile);
    expect(read?.attachments[1]).toMatchObject({
      type: 'image',
      meta_url: 'https://cdn.example.test/0.jpg',
    });
  });

  it('keeps no story file without a link, with a link past 2 KB, or outside a story reply (SR1)', () => {
    for (const story of [
      { id: '17910000000000001' },
      { url: `https://x.test/${'a'.repeat(2048)}` },
    ]) {
      expect(
        readInstagramWebhookConversationMessage({
          eventKind: 'story_reply',
          payload: { message: { mid: 'mid.no.story', text: 'Nice', reply_to: { story } } },
        })?.attachments,
      ).toEqual([]);
    }
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'message',
        payload: {
          message: {
            mid: 'mid.plain',
            text: 'Hi',
            reply_to: { story: { url: 'https://x.test/s' } },
          },
        },
      })?.attachments,
    ).toEqual([]);
  });

  it('reads a button tap as button_tap with its title, and a reaction with its target', () => {
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'postback',
        payload: { postback: { mid: 'mid.3', title: 'Get the link', payload: 'x' } },
      }),
    ).toMatchObject({ metaMessageId: 'mid.3', kind: 'button_tap', text: 'Get the link' });
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'reaction',
        payload: { reaction: { mid: 'mid.4', action: 'react', emoji: '❤' } },
      }),
    ).toMatchObject({
      metaMessageId: null,
      kind: 'reaction',
      reaction: { emoji: '❤', target_meta_message_id: 'mid.4' },
    });
  });

  it('answers null for no message of hers and cuts a text over 2,200 characters', () => {
    expect(
      readInstagramWebhookConversationMessage({ eventKind: 'comment', payload: { value: {} } }),
    ).toBeNull();
    expect(
      readInstagramWebhookConversationMessage({ eventKind: 'referral', payload: { referral: {} } }),
    ).toBeNull();
    const long = readInstagramWebhookConversationMessage({
      eventKind: 'message',
      payload: { message: { mid: 'mid.5', text: 'a'.repeat(2300) } },
    });
    expect(long?.text).toHaveLength(2200);
  });

  it('keeps a button, starter or quick-reply tap’s payload (A4 IX5), never one past 1,000 characters', () => {
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'postback',
        payload: {
          postback: {
            mid: 'mid.6',
            title: 'Next',
            payload: 'aut_k7x9m2pqr4w8n1v3a1b2c::run_m3n5p7q9r2s4t6v8w1x3y',
          },
        },
      }),
    ).toMatchObject({
      kind: 'button_tap',
      tapPayload: 'aut_k7x9m2pqr4w8n1v3a1b2c::run_m3n5p7q9r2s4t6v8w1x3y',
    });
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'ice_breaker',
        payload: { postback: { mid: 'mid.7', title: 'What do you sell?', payload: 'starter:1' } },
      }),
    ).toMatchObject({ kind: 'button_tap', text: 'What do you sell?', tapPayload: 'starter:1' });
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'message',
        payload: {
          message: {
            mid: 'mid.8',
            text: 'Yes',
            quick_reply: { payload: 'brc_k7x9m2pqr4w8n1v3a1b2c::igm_m3n5p7q9r2s4t6v8w1x3y' },
          },
        },
      }),
    ).toMatchObject({
      kind: 'text',
      text: 'Yes',
      tapPayload: 'brc_k7x9m2pqr4w8n1v3a1b2c::igm_m3n5p7q9r2s4t6v8w1x3y',
    });
    expect(
      readInstagramWebhookConversationMessage({
        eventKind: 'postback',
        payload: { postback: { mid: 'mid.9', title: 'Next', payload: 'p'.repeat(1001) } },
      })?.tapPayload,
    ).toBeNull();
  });

  it('reads an echo’s text as a text message', () => {
    expect(readInstagramWebhookEchoMessage({ message: { mid: 'm', text: 'It is me' } })).toEqual({
      kind: 'text',
      text: 'It is me',
      attachments: [],
    });
    expect(readInstagramWebhookEchoMessage({ message: { mid: 'm' } })).toEqual({
      kind: 'text',
      text: null,
      attachments: [],
    });
    expect(readInstagramWebhookEchoMessage(null)).toEqual({
      kind: 'text',
      text: null,
      attachments: [],
    });
  });

  it('reads an echo’s photo with its file on Meta’s link and its kind (fix-lane-twelve-edge-cases AF1)', () => {
    expect(
      readInstagramWebhookEchoMessage({
        message: {
          mid: 'm',
          is_echo: true,
          attachments: [{ type: 'image', payload: { url: 'https://lookaside.example/photo' } }],
        },
      }),
    ).toEqual({
      kind: 'image',
      text: null,
      attachments: [
        {
          type: 'image',
          upload_id: null,
          meta_url: 'https://lookaside.example/photo',
          meta_url_expires_at: null,
        },
      ],
    });
  });

  it('reads an echo’s shared post with its caption (fix-lane-twelve-edge-cases AF1)', () => {
    expect(
      readInstagramWebhookEchoMessage({
        message: {
          mid: 'm',
          is_echo: true,
          attachments: [
            {
              type: 'share',
              payload: { url: 'https://lookaside.example/post', title: 'New drop' },
            },
          ],
        },
      }),
    ).toEqual({
      kind: 'shared_post',
      text: null,
      attachments: [
        {
          type: 'share',
          upload_id: null,
          meta_url: 'https://lookaside.example/post',
          meta_url_expires_at: null,
          caption: 'New drop',
        },
      ],
    });
  });
});
