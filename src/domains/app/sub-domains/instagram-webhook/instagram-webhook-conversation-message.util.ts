import { INSTAGRAM_OPAQUE_ID_MAX_LENGTH } from '@/shared/constants/instagram.constants.js';
import {
  INSTAGRAM_CONVERSATION_MESSAGE_ATTACHMENTS_MAX,
  INSTAGRAM_CONVERSATION_MESSAGE_CAPTION_MAX_CHARACTERS,
  INSTAGRAM_CONVERSATION_MESSAGE_TAP_PAYLOAD_MAX_LENGTH,
  INSTAGRAM_CONVERSATION_MESSAGE_TEXT_MAX_CHARACTERS,
  type InstagramConversationMessageKind,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.constants.js';
import type { InstagramConversationMessageAttachment } from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.schema.js';
import type {
  InboundInstagramConversationMessage,
  InstagramConversationMessageChange,
} from '@/domains/app/sub-domains/instagram-conversation/instagram-conversation-message/instagram-conversation-message.types.js';

/** A JSON object as Meta sent it. */
type MetaObject = Record<string, unknown>;

/** The longest Meta file link kept (a CDN URL); a longer one is dropped, never stored cut. */
const META_URL_MAX_LENGTH = 2048;

/** The conversation message kind of each Meta attachment type a plain message carries. */
const KIND_OF_ATTACHMENT_TYPE: Readonly<Record<string, InstagramConversationMessageKind>> = {
  image: 'image',
  video: 'video',
  audio: 'audio',
  file: 'file',
  share: 'shared_post',
  ig_reel: 'shared_post',
  reel: 'shared_post',
  ig_post: 'shared_post',
  story_mention: 'story_mention',
};

/** The saved event kinds whose item is a message of hers (the messaging item's `message`). */
const MESSAGE_EVENT_KINDS: Readonly<Record<string, InstagramConversationMessageKind | null>> = {
  message: null,
  story_reply: 'story_reply',
  story_mention: 'story_mention',
  shared_post: 'shared_post',
  referral: 'referral',
};

/** `value` as a JSON object, or `null`. */
function asMetaObject(value: unknown): MetaObject | null {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as MetaObject)
    : null;
}

/** An opaque Meta id (C-D16): a non-empty string or number within the column, else `null`. */
function readOpaqueId(value: unknown): string | null {
  const id = typeof value === 'number' && Number.isFinite(value) ? String(value) : value;
  return typeof id === 'string' && id.length > 0 && id.length <= INSTAGRAM_OPAQUE_ID_MAX_LENGTH
    ? id
    : null;
}

/** Her text, cut to the column's characters (whole characters), or `null` when empty. */
function readMessageText(value: unknown): string | null {
  if (typeof value !== 'string' || value.length === 0) return null;
  const characters = Array.from(value);
  return characters.length <= INSTAGRAM_CONVERSATION_MESSAGE_TEXT_MAX_CHARACTERS
    ? value
    : characters.slice(0, INSTAGRAM_CONVERSATION_MESSAGE_TEXT_MAX_CHARACTERS).join('');
}

/**
 * A tap's raw payload (A4 IX5): a non-empty string of at most 1,000 characters (Meta's cap, the
 * column's), else `null` — a longer one is dropped, never stored cut.
 */
function readTapPayload(value: unknown): string | null {
  return typeof value === 'string' &&
    value.length > 0 &&
    value.length <= INSTAGRAM_CONVERSATION_MESSAGE_TAP_PAYLOAD_MAX_LENGTH
    ? value
    : null;
}

/** The messaging item: the payload itself, or a `messages` change's `value` (D18). */
function readMessagingItem(payload: MetaObject): MetaObject {
  const changeValue = payload.field === 'messages' ? asMetaObject(payload.value) : null;
  return changeValue ?? payload;
}

/**
 * A shared post's or reel's caption (`payload.title`, Meta's `ig_post` share), cut to whole
 * characters; `null` for any other file or an empty title.
 */
function readCaption({
  type,
  payload,
}: {
  type: string;
  payload: MetaObject | null;
}): string | null {
  if (KIND_OF_ATTACHMENT_TYPE[type] !== 'shared_post') return null;
  const title = payload?.title;
  if (typeof title !== 'string' || title.length === 0) return null;
  const characters = Array.from(title);
  return characters.length <= INSTAGRAM_CONVERSATION_MESSAGE_CAPTION_MAX_CHARACTERS
    ? title
    : characters.slice(0, INSTAGRAM_CONVERSATION_MESSAGE_CAPTION_MAX_CHARACTERS).join('');
}

/**
 * A message's files: Meta's type and link (at most the column's 10; links over 2 KB dropped), and
 * a shared post's caption.
 */
function readAttachments(message: MetaObject): InstagramConversationMessageAttachment[] {
  const attachments = Array.isArray(message.attachments) ? message.attachments : [];
  return attachments.slice(0, INSTAGRAM_CONVERSATION_MESSAGE_ATTACHMENTS_MAX).flatMap((value) => {
    const attachment = asMetaObject(value);
    if (attachment === null || typeof attachment.type !== 'string') return [];
    const payload = asMetaObject(attachment.payload);
    const url = payload?.url;
    const type = attachment.type.slice(0, 32);
    const caption = readCaption({ type, payload });
    return [
      {
        type,
        upload_id: null,
        meta_url: typeof url === 'string' && url.length <= META_URL_MAX_LENGTH ? url : null,
        meta_url_expires_at: null,
        ...(caption === null ? {} : { caption }),
      },
    ];
  });
}

/**
 * The story a story reply answers (fix-lane-twelve-edge-cases SR1, D20): `reply_to.story.url` in the
 * story mention's attachment shape, type `story_reply`, no copy yet and no expiry; `null` when the
 * reply carries no link or one past 2 KB (as today: no attachment).
 */
function readRepliedStory(message: MetaObject): InstagramConversationMessageAttachment | null {
  const url = asMetaObject(asMetaObject(message.reply_to)?.story)?.url;
  if (typeof url !== 'string' || url.length === 0 || url.length > META_URL_MAX_LENGTH) return null;
  return { type: 'story_reply', upload_id: null, meta_url: url, meta_url_expires_at: null };
}

/** A plain message's kind from its first file, else `text`. */
function kindOfPlainMessage(
  attachments: InstagramConversationMessageAttachment[],
): InstagramConversationMessageKind {
  const first = attachments[0];
  if (first === undefined) return 'text';
  return KIND_OF_ATTACHMENT_TYPE[first.type] ?? 'file';
}

/**
 * Reads the conversation message one saved inbound event carries (feat-instagram-inbox CVC2 — the
 * intake's write, ROUTE row R8): her message (Meta's `mid`, text, files, the message it answers,
 * a quick reply's payload), a button or starter-question tap (`button_tap` with the button's title
 * and its payload — A4 IXC3), or a reaction (the emoji and the message it reacts to). `null` for an event that is no message of hers (a comment, an
 * echo, a `messaging_referral` without a message).
 *
 * @remarks
 * - **Algorithm:** the messaging item (a `messages` change's `value`, D18), then by saved kind; a
 *   story reply's first file is the story she answered (`reply_to.story.url`, type `story_reply` —
 *   fix-lane-twelve-edge-cases SR1, D20), her own files after it, within the 10-file cap — copied
 *   after the commit like every file of hers.
 * - **Failure modes:** none — a value that does not fit is dropped (bounded in code, the CHECKs
 *   are the backstop): a text past 2,200 characters is cut, an id past 1,024 or a link past 2 KB is
 *   left out (a story link past 2 KB, or none, adds no file).
 * - **Side effects:** none; pure. Never logs — the payload holds personal data (K2).
 * - **Notes:** ⚠️ the reaction's emoji field (`emoji`, else `reaction`) is owner test I1.
 */
export function readInstagramWebhookConversationMessage({
  eventKind,
  payload,
}: {
  eventKind: string;
  payload: unknown;
}): InboundInstagramConversationMessage | null {
  const object = asMetaObject(payload);
  if (object === null) return null;
  const item = readMessagingItem(object);
  if (eventKind === 'postback' || eventKind === 'ice_breaker') {
    const postback = asMetaObject(item.postback);
    if (postback === null) return null;
    return {
      metaMessageId: readOpaqueId(postback.mid),
      kind: 'button_tap',
      text: readMessageText(postback.title),
      attachments: [],
      replyToMetaMessageId: null,
      reaction: null,
      tapPayload: readTapPayload(postback.payload),
    };
  }
  if (eventKind === 'reaction') {
    const reaction = asMetaObject(item.reaction);
    const target = readOpaqueId(reaction?.mid);
    const emoji = reaction?.emoji ?? reaction?.reaction;
    if (target === null || typeof emoji !== 'string' || emoji.length === 0) return null;
    return {
      metaMessageId: null,
      kind: 'reaction',
      text: null,
      attachments: [],
      replyToMetaMessageId: null,
      reaction: { emoji: emoji.slice(0, 32), target_meta_message_id: target },
      tapPayload: null,
    };
  }
  if (!Object.hasOwn(MESSAGE_EVENT_KINDS, eventKind)) return null;
  const message = asMetaObject(item.message);
  if (message === null) return null;
  // A story reply keeps the story she answered first, her own files after it, within the cap (SR1).
  const story = eventKind === 'story_reply' ? readRepliedStory(message) : null;
  const attachments = [...(story === null ? [] : [story]), ...readAttachments(message)].slice(
    0,
    INSTAGRAM_CONVERSATION_MESSAGE_ATTACHMENTS_MAX,
  );
  return {
    metaMessageId: readOpaqueId(message.mid),
    kind: MESSAGE_EVENT_KINDS[eventKind] ?? kindOfPlainMessage(attachments),
    text: readMessageText(message.text),
    attachments,
    replyToMetaMessageId: readOpaqueId(asMetaObject(message.reply_to)?.mid),
    reaction: null,
    // A quick-reply tap arrives as her message: it stays `text` and keeps the payload (IX5).
    tapPayload: readTapPayload(asMetaObject(message.quick_reply)?.payload),
  };
}

/**
 * The message of a stored echo (the account's own message to her) — the Instagram-app message the
 * intake writes when the echo is not ours (CV4): its text, its files and its kind
 * (fix-lane-twelve-edge-cases AF1, D18), so a photo sent from the Instagram app is a photo, not an
 * empty text.
 *
 * @remarks
 * Algorithm: the messaging item's `message`, read as {@link readInstagramWebhookConversationMessage}
 * reads her plain message — the text cut the same way, the files through the one attachment
 * reader, the kind by the plain-message rule (its first file's, else `text`); a payload without a
 * message is a text without text or files. Failure modes: none. Side effects: none; pure, never
 * logs (the payload holds personal data, K2).
 */
export function readInstagramWebhookEchoMessage(
  payload: unknown,
): Pick<InboundInstagramConversationMessage, 'kind' | 'text' | 'attachments'> {
  const object = asMetaObject(payload);
  const message = object === null ? null : asMetaObject(readMessagingItem(object).message);
  if (message === null) return { kind: 'text', text: null, attachments: [] };
  const attachments = readAttachments(message);
  return {
    kind: kindOfPlainMessage(attachments),
    text: readMessageText(message.text),
    attachments,
  };
}

/**
 * The saved event kinds a change to a message the inbox holds arrives as (WC-2, CV9 — ROUTE row
 * R11): her edit, her unsend, her read receipt.
 */
export const INSTAGRAM_WEBHOOK_MESSAGE_CHANGE_EVENT_KINDS = ['edit', 'unsent', 'seen'] as const;

/**
 * The change one stored edit, unsend or read-receipt event makes to a message the inbox holds, or
 * `null` when it carries no message id.
 *
 * @remarks
 * - **Algorithm:** the messaging item (a `messages` change's `value`, D18); `edit` reads
 *   `message_edit.mid` and its new `text` (cut as a message's text); `unsent` (and `unsend`,
 *   fix-dm-engine-hardening WH5) reads `message.mid` (`is_deleted`); `seen` reads `read.mid` — the newest message she read.
 * - **Failure modes:** none — an id past 1,024 characters is dropped (`null`).
 * - **Side effects:** none; pure. Never logs — the payload holds personal data (K2).
 * - **Notes:** ⚠️ the read receipt's `read.mid` (Instagram, not Messenger's watermark) is owner test
 *   I1.
 */
export function readInstagramWebhookConversationMessageChange({
  eventKind,
  payload,
}: {
  eventKind: string;
  payload: unknown;
}): InstagramConversationMessageChange | null {
  const object = asMetaObject(payload);
  if (object === null) return null;
  const item = readMessagingItem(object);
  if (eventKind === 'edit') {
    const edit = asMetaObject(item.message_edit);
    const metaMessageId = readOpaqueId(edit?.mid);
    return metaMessageId === null
      ? null
      : { type: 'edit', metaMessageId, text: readMessageText(edit?.text) };
  }
  // `unsend` is the same `is_deleted` item, taken in with SCALED_SWEEPS_ENABLED on (WH5).
  if (eventKind === 'unsent' || eventKind === 'unsend') {
    const metaMessageId = readOpaqueId(asMetaObject(item.message)?.mid);
    return metaMessageId === null ? null : { type: 'unsent', metaMessageId };
  }
  if (eventKind === 'seen') {
    const metaMessageId = readOpaqueId(asMetaObject(item.read)?.mid);
    return metaMessageId === null ? null : { type: 'seen', metaMessageId };
  }
  return null;
}
