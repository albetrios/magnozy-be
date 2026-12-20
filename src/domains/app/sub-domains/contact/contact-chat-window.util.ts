import { CONTACT_AD_CHAT_WINDOW_MS, CONTACT_CHAT_WINDOW_MS } from './contact.constants.js';

/**
 * Which window sets when her chat window ends (fix-lane-seven-edge-cases TIM-1, #21): `standard`
 * — her last DM, story reply or tap + 24 h — or `ad` — her ad-started first message + 7 days.
 */
export type ContactChatWindowKind = 'standard' | 'ad';

/** Her chat window as the one rule reads it: when it ends, which window sets that end, and when that window started. */
export interface ContactChatWindow {
  endsAt: Date;
  kind: ContactChatWindowKind;
  startedAt: Date;
}

/**
 * Her chat window (feat-automation-health AW3 — the one rule): of her last DM, story reply or tap +
 * 24 h and her ad-started first message + 7 days, each less 15 minutes, the one that ends later —
 * `ad` only when the ad window ends strictly later, so a tie is `standard` (fix-automation-leftovers
 * L-D6); `null` when neither is known.
 */
export function contactChatWindow({
  lastDirectMessageReceivedAt,
  adConversationStartedAt,
}: {
  lastDirectMessageReceivedAt: Date | null;
  adConversationStartedAt: Date | null | undefined;
}): ContactChatWindow | null {
  const adStartedAt = adConversationStartedAt ?? null;
  const standard =
    lastDirectMessageReceivedAt === null
      ? null
      : {
          endsAt: new Date(lastDirectMessageReceivedAt.getTime() + CONTACT_CHAT_WINDOW_MS),
          kind: 'standard' as const,
          startedAt: lastDirectMessageReceivedAt,
        };
  if (adStartedAt === null) return standard;
  const adEndsAt = new Date(adStartedAt.getTime() + CONTACT_AD_CHAT_WINDOW_MS);
  if (standard !== null && adEndsAt.getTime() <= standard.endsAt.getTime()) return standard;
  return { endsAt: adEndsAt, kind: 'ad', startedAt: adStartedAt };
}

/** When her window ends ({@link contactChatWindow}); `null` when neither time is known. */
export function contactChatWindowEndsAt(options: {
  lastDirectMessageReceivedAt: Date | null;
  adConversationStartedAt: Date | null | undefined;
}): Date | null {
  return contactChatWindow(options)?.endsAt ?? null;
}

/** Whether her standard window is open at `now` (AW3) — {@link contactChatWindowEndsAt} is ahead. */
export function isContactChatWindowOpen({
  lastDirectMessageReceivedAt,
  adConversationStartedAt,
  now,
}: {
  lastDirectMessageReceivedAt: Date | null;
  adConversationStartedAt: Date | null | undefined;
  now: Date;
}): boolean {
  const endsAt = contactChatWindowEndsAt({ lastDirectMessageReceivedAt, adConversationStartedAt });
  return endsAt !== null && endsAt.getTime() > now.getTime();
}

/**
 * When the window that ends last started (fix-automation-leftovers L-D6): her ad-started message when
 * the ad window ends later than her 24-hour one, else her last DM (a tie keeps the last DM) — the
 * window-closing notice's once-per-window key. `null` when neither is known ({@link contactChatWindow}).
 */
export function contactChatWindowStartedAt(options: {
  lastDirectMessageReceivedAt: Date | null;
  adConversationStartedAt: Date | null | undefined;
}): Date | null {
  return contactChatWindow(options)?.startedAt ?? null;
}

/** Her activity row's two window times, as the rows name them (the serializers' input). */
export interface ContactChatWindowRow {
  last_direct_message_received_at: Date | null;
  ad_conversation_started_at?: Date | null | undefined;
}

/**
 * {@link contactChatWindow} over an activity row (the serializers' form): its end, the window that
 * sets it and its start, or `null` with no window.
 */
export function contactRowChatWindow(row: ContactChatWindowRow): ContactChatWindow | null {
  return contactChatWindow({
    lastDirectMessageReceivedAt: row.last_direct_message_received_at,
    adConversationStartedAt: row.ad_conversation_started_at ?? null,
  });
}
