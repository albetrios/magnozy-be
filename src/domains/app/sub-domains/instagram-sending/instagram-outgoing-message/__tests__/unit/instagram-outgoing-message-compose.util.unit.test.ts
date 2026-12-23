import { describe, expect, it } from 'vitest';
import englishCommon from '@/shared/locales/en/common.json' with { type: 'json' };
import spanishCommon from '@/shared/locales/es/common.json' with { type: 'json' };
import type { AutomationSteps } from '@/domains/app/sub-domains/automation/automation-steps.dto.js';
import {
  composeInstagramMessage,
  fillInstagramName,
  isSkippedAsReplied,
} from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message-compose.util.js';

const steps: AutomationSteps = {
  hello: {
    on: true,
    versions: [
      { text: 'Hey {name}!', buttons: [] },
      {
        text: 'Hi {name}, tap below.',
        buttons: [
          { title: 'Send me the guide', action: 'next' },
          { title: 'Shop', action: 'link', url: 'https://shop.example' },
        ],
      },
    ],
  },
  follow: {
    on: true,
    versions: [
      { text: 'Follow first', profile_button_title: 'Profile', following_button_title: 'Done' },
    ],
  },
  phone: { on: true, wordings: ['Your number, {name}?'] },
  messages: [
    {
      kind: 'text',
      wait_minutes: 0,
      text: 'The link',
      buttons: [{ title: '', url: 'https://x.example' }],
    },
    { kind: 'image', wait_minutes: 0, upload_id: 'upl_aaaaaaaaaaaaaaaaaaaaa' },
    { kind: 'post', wait_minutes: 0, media_id: 'newest' },
    { kind: 'text', wait_minutes: 0, versions: [{ text: 'First take' }, { text: 'Second take' }] },
  ],
};

function compose(overrides: Partial<Parameters<typeof composeInstagramMessage>[0]['message']>) {
  return composeInstagramMessage({
    message: {
      message_type: 'opening_message',
      message_number: null,
      message_kind: 'text',
      version_number: null,
      wording_number: null,
      ...overrides,
    },
    steps,
    contactName: 'Riya',
    accountUsername: 'shop.account',
    buttonPayload: 'aut_x::run_y',
    newestMediaId: '17800000000000777',
    translate: (key) => `t:${key}`,
  });
}

function built(result: ReturnType<typeof compose>, attachmentId: string | null = null) {
  if (result.kind !== 'send') throw new Error(`expected a send, got ${result.reason}`);
  return result.build(attachmentId);
}

/**
 * The text a lane sends, read at the last moment (feat-instagram-dm-sending routes-final § 6.B.10;
 * plan §5.6, §18.5; ROUTE row R43; P133's default texts and plain-text fallback).
 */
describe('composeInstagramMessage', () => {
  it('fills {name}, and leaves it out tidily when she has neither name nor username', () => {
    expect(fillInstagramName({ text: 'Hi {name}, tap below.', name: 'Riya' })).toBe(
      'Hi Riya, tap below.',
    );
    expect(fillInstagramName({ text: 'Hi {name}, tap below.', name: null })).toBe('Hi, tap below.');
    expect(fillInstagramName({ text: 'Hey {name}!', name: null })).toBe('Hey!');
  });

  it('puts her name in as written: `$` patterns and a placeholder in it stay plain text (fix-lane-two-edge-cases NM1, D15)', () => {
    const template = 'hi {name}, thanks for writing!';
    for (const name of ["$'$'$'", '$&', '$`', '$1', '$$', 'Cash $$ {name}']) {
      expect(fillInstagramName({ text: template, name })).toBe(`hi ${name}, thanks for writing!`);
      expect(fillInstagramName({ text: template, name, limit: { maxBytes: 1000 } })).toBe(
        `hi ${name}, thanks for writing!`,
      );
    }
    // Two placeholders: each gets her name as written, never the text around the other.
    expect(fillInstagramName({ text: '{name} and {name}', name: "$'" })).toBe("$' and $'");
    // The automation and broadcast send: a list message's text and a card title.
    const result = composeInstagramMessage({
      message: {
        message_type: 'broadcast',
        message_number: 1,
        message_kind: 'text',
        version_number: null,
        wording_number: null,
      },
      steps: { messages: [{ kind: 'text', wait_minutes: 0, text: template }] },
      contactName: "$'$'$'",
      accountUsername: 'shop.account',
      buttonPayload: 'brc_x::igm_y',
      newestMediaId: null,
      translate: (key) => `t:${key}`,
    });
    expect(built(result)).toEqual({ text: "hi $'$'$', thanks for writing!" });
  });

  it('fills another placeholder the same way when given one', () => {
    const placeholder = /\{username\}/g;
    expect(fillInstagramName({ text: 'Hi @{username}!', name: 'riya', placeholder })).toBe(
      'Hi @riya!',
    );
    // The `{name}` of the text is not this placeholder: it stays as written.
    expect(fillInstagramName({ text: '{name} @{username}', name: 'riya', placeholder })).toBe(
      '{name} @riya',
    );
    expect(fillInstagramName({ text: 'Hi {username}, thanks!', name: null, placeholder })).toBe(
      'Hi, thanks!',
    );
    // 990 bytes besides two placeholders: 5 bytes each.
    expect(
      fillInstagramName({
        text: `${'a'.repeat(990)}{username}{username}`,
        name: 'riyaaaa',
        limit: { maxBytes: 1000 },
        placeholder,
      }),
    ).toBe(`${'a'.repeat(990)}riyaariyaa`);
  });

  it('cuts a long {name} at a grapheme boundary so a text near the 1,000-byte limit stays within it (plan §5.6, §18.5)', () => {
    // A saved text of 998 bytes: the go-live check counts `{name}` as its 6 written bytes.
    const saved = `${'😀'.repeat(248)}{name}`;
    expect(Buffer.byteLength(saved, 'utf8')).toBe(998);
    const name = 'Riya 🌸✨'; // 4 letters + a space + 4 + 3 bytes = 12 bytes
    const filled = fillInstagramName({ text: saved, name, limit: { maxBytes: 1000 } });
    // 992 bytes of text leave 8 for her name: "Riya " then the 4-byte flower would be 9 — cut
    // before it, the trailing space dropped; no emoji is split.
    expect(filled).toBe(`${'😀'.repeat(248)}Riya`);
    expect(Buffer.byteLength(filled, 'utf8')).toBeLessThanOrEqual(1000);
    const result = composeInstagramMessage({
      message: {
        message_type: 'message',
        message_number: 1,
        message_kind: 'text',
        version_number: null,
        wording_number: null,
      },
      steps: { messages: [{ kind: 'text', wait_minutes: 0, text: saved }] },
      contactName: name,
      accountUsername: 'shop.account',
      buttonPayload: 'aut_x::run_y',
      newestMediaId: null,
      translate: (key) => `t:${key}`,
    });
    expect(built(result)).toEqual({ text: filled });
    // Without a limit the name goes in whole; a short name under the limit is never cut.
    expect(fillInstagramName({ text: saved, name })).toBe(`${'😀'.repeat(248)}${name}`);
    expect(fillInstagramName({ text: 'Hey {name}!', name, limit: { maxBytes: 1000 } })).toBe(
      `Hey ${name}!`,
    );
  });

  it('shares the room between two {name}s, and leaves her name out when no whole grapheme fits', () => {
    // 990 bytes besides two placeholders: 5 bytes each.
    const twice = `${'a'.repeat(990)}{name}{name}`;
    expect(fillInstagramName({ text: twice, name: 'Riyaaaa', limit: { maxBytes: 1000 } })).toBe(
      `${'a'.repeat(990)}RiyaaRiyaa`,
    );
    // A family emoji is one 25-byte grapheme: it never fits the 6 bytes, so the name is left out.
    const family = '👨‍👩‍👧‍👦';
    const tight = `${'a'.repeat(994)}{name}`;
    expect(fillInstagramName({ text: tight, name: family, limit: { maxBytes: 1000 } })).toBe(
      'a'.repeat(994),
    );
  });

  it('cuts {name} by characters in a button template (640) and a card (80)', () => {
    const cardTitle = `${'b'.repeat(74)}{name}`;
    const result = composeInstagramMessage({
      message: {
        message_type: 'message',
        message_number: 1,
        message_kind: 'cards',
        version_number: null,
        wording_number: null,
      },
      steps: { messages: [{ kind: 'cards', wait_minutes: 0, cards: [{ title: cardTitle }] }] },
      contactName: 'Krishnamurthy',
      accountUsername: 'shop.account',
      buttonPayload: 'aut_x::run_y',
      newestMediaId: null,
      translate: (key) => `t:${key}`,
    });
    expect(built(result)).toMatchObject({
      attachment: { payload: { elements: [{ title: `${'b'.repeat(74)}Krishn` }] } },
    });
    const hello = `${'c'.repeat(630)}{name}`;
    expect(
      fillInstagramName({ text: hello, name: 'Krishnamurthy', limit: { maxLength: 640 } }),
    ).toBe(`${'c'.repeat(630)}Krishnamur`);
  });

  it('sends the hello version she got: plain text, or a button template with next and link buttons', () => {
    expect(built(compose({}))).toEqual({ text: 'Hey Riya!' });
    expect(built(compose({ version_number: 2 }))).toEqual({
      attachment: {
        type: 'template',
        payload: {
          template_type: 'button',
          text: 'Hi Riya, tap below.',
          buttons: [
            { type: 'postback', title: 'Send me the guide', payload: 'aut_x::run_y' },
            { type: 'web_url', title: 'Shop', url: 'https://shop.example' },
          ],
        },
      },
    });
  });

  it('sends the follow ask with the account profile and the "done" postback', () => {
    expect(built(compose({ message_type: 'follow_request' }))).toMatchObject({
      attachment: {
        payload: {
          buttons: [
            { type: 'web_url', title: 'Profile', url: 'https://www.instagram.com/shop.account' },
            { type: 'postback', title: 'Done', payload: 'aut_x::run_y' },
          ],
        },
      },
    });
  });

  it('asks for the phone and the email as plain text — no Instagram email / phone button (AF-4)', () => {
    expect(built(compose({ message_type: 'phone_question' }))).toEqual({
      text: 'Your number, Riya?',
    });
    expect(built(compose({ message_type: 'email_question' }))).toEqual({
      text: 't:common:automationMessages.emailQuestion',
    });
    expect(built(compose({ message_type: 'invalid_email' }))).toEqual({
      text: 't:common:automationMessages.invalidEmail',
    });
  });

  it('asks her to type a wrong email again and names no button — Meta disabled the email quick reply (fix-instagram-automation-test-run SN6)', () => {
    expect(englishCommon.automationMessages.invalidEmail).toBe(
      "That doesn't look like a valid email address. Please type your email again.",
    );
    expect(spanishCommon.automationMessages.invalidEmail).toBe(
      'Eso no parece un correo electrónico válido. Escribe tu correo de nuevo.',
    );
    for (const copy of [
      englishCommon.automationMessages.invalidEmail,
      spanishCommon.automationMessages.invalidEmail,
    ]) {
      expect(copy).not.toMatch(/button|botón/i);
    }
  });

  it('sends list messages: a text with a default link title, a file by its Meta id, the newest post', () => {
    expect(built(compose({ message_type: 'message', message_number: 1 }))).toMatchObject({
      attachment: {
        payload: {
          text: 'The link',
          buttons: [{ type: 'web_url', title: 't:common:automationMessages.linkButtonTitle' }],
        },
      },
    });
    const image = compose({ message_type: 'message', message_number: 2, message_kind: 'image' });
    expect(image.kind === 'send' && image.uploadPublicId).toBe('upl_aaaaaaaaaaaaaaaaaaaaa');
    expect(built(image, '9988')).toEqual({
      attachment: { type: 'image', payload: { attachment_id: '9988' } },
    });
    expect(
      built(compose({ message_type: 'message', message_number: 3, message_kind: 'post' })),
    ).toEqual({
      attachment: { type: 'MEDIA_SHARE', payload: { id: '17800000000000777' } },
    });
  });

  it('skips a message whose step is gone from the automation (a live edit raced the claim)', () => {
    expect(compose({ version_number: 3 })).toEqual({ kind: 'skip', reason: 'cancelled_by_owner' });
    expect(compose({ message_type: 'message', message_number: 9 })).toEqual({
      kind: 'skip',
      reason: 'cancelled_by_owner',
    });
  });

  it('sends the list message version drawn for the row, and skips a version a live edit removed (A3 AS4)', () => {
    expect(
      built(compose({ message_type: 'message', message_number: 4, version_number: 2 })),
    ).toMatchObject({ text: 'Second take' });
    expect(
      built(compose({ message_type: 'message', message_number: 4, version_number: null })),
    ).toMatchObject({ text: 'First take' });
    expect(compose({ message_type: 'message', message_number: 4, version_number: 3 })).toEqual({
      kind: 'skip',
      reason: 'cancelled_by_owner',
    });
  });

  describe('card pictures (feat-automation-messages AS5, A-6)', () => {
    const pictureUpload = 'upl_bbbbbbbbbbbbbbbbbbbbb';
    const secondPictureUpload = 'upl_ccccccccccccccccccccc';
    const cardSteps: AutomationSteps = {
      messages: [
        {
          kind: 'cards',
          wait_minutes: 0,
          versions: [
            { cards: [{ title: 'Plain' }] },
            {
              cards: [
                { title: 'With picture', image_upload_id: pictureUpload },
                {
                  title: 'Picture gone',
                  image_upload_id: secondPictureUpload,
                  subtitle: 'Still sent',
                },
              ],
            },
          ],
        },
      ],
    };
    const composeCards = ({
      versionNumber,
      cardImageUrls,
    }: {
      versionNumber: number;
      cardImageUrls?: ReadonlyMap<string, string>;
    }) =>
      composeInstagramMessage({
        message: {
          message_type: 'message',
          message_number: 1,
          message_kind: 'cards',
          version_number: versionNumber,
          wording_number: null,
        },
        steps: cardSteps,
        contactName: 'Riya',
        accountUsername: 'shop.account',
        buttonPayload: 'aut_x::run_y',
        newestMediaId: null,
        translate: (key) => `t:${key}`,
        cardImageUrls,
      });

    it('sends a card picture as Meta’s image_url from the passed link, in the drawn version', () => {
      const link = 'https://files.example/picture.jpg?X-Amz-Signature=abc';
      expect(
        built(composeCards({ versionNumber: 2, cardImageUrls: new Map([[pictureUpload, link]]) })),
      ).toEqual({
        attachment: {
          type: 'template',
          payload: {
            template_type: 'generic',
            elements: [
              { title: 'With picture', image_url: link },
              // No link for this upload (unusable at send time): the card goes without its picture.
              { title: 'Picture gone', subtitle: 'Still sent' },
            ],
          },
        },
      });
    });

    it('sends cards without image_url when no link is passed or the card has no picture', () => {
      expect(built(composeCards({ versionNumber: 2 }))).toEqual({
        attachment: {
          type: 'template',
          payload: {
            template_type: 'generic',
            elements: [
              { title: 'With picture' },
              { title: 'Picture gone', subtitle: 'Still sent' },
            ],
          },
        },
      });
      expect(
        built(
          composeCards({
            versionNumber: 1,
            cardImageUrls: new Map([[pictureUpload, 'https://files.example/x.jpg']]),
          }),
        ),
      ).toEqual({
        attachment: {
          type: 'template',
          payload: { template_type: 'generic', elements: [{ title: 'Plain' }] },
        },
      });
    });
  });

  describe('{name} in button titles (fix-lane-fourteen #12)', () => {
    const nameSteps: AutomationSteps = {
      hello: {
        on: true,
        versions: [
          {
            text: 'Hi {name}',
            buttons: [
              { title: 'Yes, {name}!', action: 'next' },
              { title: 'For {name}', action: 'link', url: 'https://shop.example' },
              { title: '{name}', action: 'next' },
            ],
          },
        ],
      },
      follow: {
        on: true,
        versions: [
          {
            text: 'Follow first',
            profile_button_title: '{name}',
            following_button_title: 'Done, {name}',
          },
        ],
      },
      messages: [
        {
          kind: 'text',
          wait_minutes: 0,
          text: 'Here you go {name}',
          buttons: [{ title: 'For {name}', url: 'https://x.example' }],
        },
        {
          kind: 'quick_replies',
          wait_minutes: 0,
          text: 'Pick',
          replies: ['I am {name}', '{name}'],
        },
        {
          kind: 'cards',
          wait_minutes: 0,
          cards: [{ title: 'Lamp', url: 'https://x.example', button_title: 'For {name}' }],
        },
      ],
    };

    /** Every button and quick reply title sent, and those kept for the inbox — equal. */
    function titlesOf(
      message: Partial<Parameters<typeof composeInstagramMessage>[0]['message']>,
      contactName: string | null,
    ): string[] {
      const composed = composeInstagramMessage({
        message: {
          message_type: 'message',
          message_number: 1,
          message_kind: 'text',
          version_number: null,
          wording_number: null,
          ...message,
        },
        steps: nameSteps,
        contactName,
        accountUsername: 'shop.account',
        buttonPayload: 'aut_x::run_y',
        newestMediaId: null,
        translate: (key) => `t:${key.split('.').at(-1)}`,
      });
      const sent = built(composed) as unknown as {
        quick_replies?: readonly { title: string }[];
        attachment?: {
          payload: {
            buttons?: readonly { title: string }[];
            elements?: readonly { buttons: readonly { title: string }[] }[];
          };
        };
      };
      const payload = sent.attachment?.payload;
      const titles = (
        sent.quick_replies ??
        payload?.buttons ??
        (payload?.elements ?? []).flatMap((element) => element.buttons)
      ).map((button) => button.title);
      const content = composed.kind === 'send' ? composed.content : null;
      const kept =
        content?.quick_replies ??
        content?.buttons ??
        (content?.cards ?? []).flatMap((card) => card.buttons ?? []);
      expect(kept.map((button) => button.title)).toEqual(titles);
      return titles;
    }

    const HELLO = { message_type: 'opening_message' } as const;
    const FOLLOW = { message_type: 'follow_request' } as const;
    const QUICK = { message_number: 2, message_kind: 'quick_replies' } as const;
    const CARDS = { message_number: 3, message_kind: 'cards' } as const;

    it('fills her name in every title we send, and keeps the same for the inbox', () => {
      expect(titlesOf(HELLO, 'Nina Rao')).toEqual(['Yes, Nina Rao!', 'For Nina Rao', 'Nina Rao']);
      expect(titlesOf(FOLLOW, 'Nina Rao')).toEqual(['Nina Rao', 'Done, Nina Rao']);
      expect(titlesOf({}, 'Nina Rao')).toEqual(['For Nina Rao']);
      expect(titlesOf(QUICK, 'Nina Rao')).toEqual(['I am Nina Rao', 'Nina Rao']);
      expect(titlesOf(CARDS, 'Nina Rao')).toEqual(['For Nina Rao']);
    });

    it('cuts a long name to 20 characters and keeps `$` as plain text', () => {
      expect(titlesOf({}, 'Krishnamurthy Venkatesan')).toEqual(['For Krishnamurthy Ve']);
      expect(titlesOf({}, "A$$P $'")).toEqual(["For A$$P $'"]);
    });

    it('leaves the word out without a name, and never sends a blank title', () => {
      expect(titlesOf(HELLO, null)).toEqual(['Yes,!', 'For', 't:tapButtonTitle']);
      expect(titlesOf(FOLLOW, null)).toEqual(['t:linkButtonTitle', 'Done,']);
      expect(titlesOf(QUICK, null)).toEqual(['I am', 't:tapButtonTitle']);
      expect(englishCommon.automationMessages.tapButtonTitle).toBe('Continue');
      expect(spanishCommon.automationMessages.tapButtonTitle).toBe('Continuar');
    });
  });

  it('gives a card button with an empty or blank title the default link title — Meta refuses an empty one (S-STEP-33, #52)', () => {
    const blankTitleSteps: AutomationSteps = {
      messages: [
        {
          kind: 'cards',
          wait_minutes: 0,
          cards: [
            { title: 'Lamp', url: 'https://shop.example.com/lamp', button_title: '' },
            { title: 'Rug', url: 'https://shop.example.com/rug', button_title: '   ' },
            { title: 'Bowl', url: 'https://shop.example.com/bowl', button_title: 'Buy' },
            // Only invisible characters (zero-width space, word joiner, BOM): blank too (#52).
            {
              title: 'Mug',
              url: 'https://shop.example.com/mug',
              button_title: '\u200B\u2060\uFEFF',
            },
          ],
        },
      ],
    };
    const composed = composeInstagramMessage({
      message: {
        message_type: 'message',
        message_number: 1,
        message_kind: 'cards',
        version_number: null,
        wording_number: null,
      },
      steps: blankTitleSteps,
      contactName: 'Riya',
      accountUsername: 'shop.account',
      buttonPayload: 'aut_x::run_y',
      newestMediaId: null,
      translate: (key) => `t:${key}`,
    });
    const defaultTitle = 't:common:automationMessages.linkButtonTitle';
    expect(built(composed)).toMatchObject({
      attachment: {
        payload: {
          elements: [
            { title: 'Lamp', buttons: [{ type: 'web_url', title: defaultTitle }] },
            { title: 'Rug', buttons: [{ type: 'web_url', title: defaultTitle }] },
            { title: 'Bowl', buttons: [{ type: 'web_url', title: 'Buy' }] },
            { title: 'Mug', buttons: [{ type: 'web_url', title: defaultTitle }] },
          ],
        },
      },
    });
    // What the inbox keeps is what she got.
    expect(composed.kind === 'send' && composed.content).toMatchObject({
      cards: [
        { buttons: [{ title: defaultTitle }] },
        { buttons: [{ title: defaultTitle }] },
        { buttons: [{ title: 'Buy' }] },
        { buttons: [{ title: defaultTitle }] },
      ],
    });
  });
});

/** The "no reply" skip (feat-automation-messages AS6, M-D9; acceptance A-4). */
describe('isSkippedAsReplied', () => {
  const noReplySteps: Pick<AutomationSteps, 'messages'> = {
    messages: [
      { kind: 'text', wait_minutes: 0, text: 'First' },
      { kind: 'text', wait_minutes: 60, condition: 'no_reply', text: 'Still there?' },
      { kind: 'text', wait_minutes: 0, condition: 'always', text: 'Always' },
    ],
  };
  const savedAt = new Date('2026-12-10T10:00:00.000Z');
  const before = new Date('2026-12-10T09:59:59.000Z');
  const after = new Date('2026-12-10T10:00:01.000Z');
  const skipped = ({
    messageType = 'message',
    messageNumber = 2,
    lastDirectMessageReceivedAt,
  }: {
    messageType?: 'message' | 'broadcast' | 'nudge';
    messageNumber?: number;
    lastDirectMessageReceivedAt: Date | null;
  }) =>
    isSkippedAsReplied({
      message: { message_type: messageType, message_number: messageNumber, created_at: savedAt },
      steps: noReplySteps,
      lastDirectMessageReceivedAt,
    });

  it('skips a no_reply message when her DM or tap is newer than the waiting row', () => {
    expect(skipped({ lastDirectMessageReceivedAt: after })).toBe(true);
    expect(skipped({ messageType: 'broadcast', lastDirectMessageReceivedAt: after })).toBe(true);
  });

  it('sends it when she stayed silent: no DM, or one before the row (a reaction never moves it)', () => {
    expect(skipped({ lastDirectMessageReceivedAt: null })).toBe(false);
    expect(skipped({ lastDirectMessageReceivedAt: before })).toBe(false);
    expect(skipped({ lastDirectMessageReceivedAt: savedAt })).toBe(false);
  });

  it('never skips an always message, a message gone from the list, or another message type', () => {
    expect(skipped({ messageNumber: 1, lastDirectMessageReceivedAt: after })).toBe(false);
    expect(skipped({ messageNumber: 3, lastDirectMessageReceivedAt: after })).toBe(false);
    expect(skipped({ messageNumber: 9, lastDirectMessageReceivedAt: after })).toBe(false);
    expect(skipped({ messageType: 'nudge', lastDirectMessageReceivedAt: after })).toBe(false);
  });

  it("sends a text version's picture from its `image` row by Meta id and the text from its `text` row, both from the row's version (A3 AS8, F2)", () => {
    const pictureSteps: AutomationSteps = {
      messages: [
        {
          kind: 'text',
          wait_minutes: 0,
          versions: [
            { text: 'Look at A', image_upload_id: 'upl_pictureaaaaaaaaaaaaaa' },
            { text: 'Look at B', image_upload_id: 'upl_picturebbbbbbbbbbbbbb' },
          ],
        },
      ],
    };
    const composeRow = ({
      messageType,
      messageKind,
    }: {
      messageType: 'message' | 'broadcast';
      messageKind: 'text' | 'image';
    }) =>
      composeInstagramMessage({
        message: {
          message_type: messageType,
          message_number: 1,
          message_kind: messageKind,
          version_number: 2,
          wording_number: null,
        },
        steps: pictureSteps,
        contactName: 'Riya',
        accountUsername: 'shop.account',
        buttonPayload: 'aut_x::run_y',
        newestMediaId: null,
        translate: (key) => `t:${key}`,
      });
    for (const messageType of ['message', 'broadcast'] as const) {
      const picture = composeRow({ messageType, messageKind: 'image' });
      expect(picture.kind === 'send' && picture.uploadPublicId).toBe('upl_picturebbbbbbbbbbbbbb');
      expect(built(picture, '5544')).toEqual({
        attachment: { type: 'image', payload: { attachment_id: '5544' } },
      });
      const text = composeRow({ messageType, messageKind: 'text' });
      expect(text.kind === 'send' && text.uploadPublicId).toBeNull();
      expect(built(text)).toEqual({ text: 'Look at B' });
    }
  });
});
