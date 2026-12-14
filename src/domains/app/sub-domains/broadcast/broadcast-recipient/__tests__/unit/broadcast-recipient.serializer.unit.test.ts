import { describe, expect, it } from 'vitest';
import {
  broadcastRecipientShownStatus,
  broadcastRecipientsKeptUntil,
  serializeBroadcastRecipient,
} from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.serializer.js';
import type { BroadcastRecipientReportRow } from '@/domains/app/sub-domains/broadcast/broadcast-recipient/broadcast-recipient.types.js';

const UPDATED_AT = new Date('2026-12-01T10:05:00.000Z');
const CONVERSATION = 'igcv_a1b2c3d4e5f6g7h8i9j0k';

/** One report row as the repository reads it; every field may be overridden. */
function row(overrides: Partial<BroadcastRecipientReportRow> = {}): BroadcastRecipientReportRow {
  return {
    id: 41,
    public_id: 'brr_a1b2c3d4e5f6g7h8i9j0k',
    contact_id: 9,
    status: 'sent',
    reason: null,
    sent_at: new Date('2026-12-01T10:00:00.000Z'),
    updated_at: UPDATED_AT,
    replied_at: null,
    tapped_at: null,
    is_waiting: false,
    contact_public_id: 'con_a1b2c3d4e5f6g7h8i9j0k',
    username: 'maya.makes',
    full_name: 'Maya Lopez',
    profile_picture_url: 'https://cdn.example.com/maya.jpg',
    cursor_created_at: '2026-12-01T10:00:00.000000Z',
    ...overrides,
  };
}

/** The row as the report answers it, with her conversation's id. */
function serialize(
  overrides: Partial<BroadcastRecipientReportRow> = {},
  conversationPublicId: string | null = CONVERSATION,
) {
  return serializeBroadcastRecipient({ row: row(overrides), conversationPublicId });
}

/**
 * The recipient report's row (feat-launch-ui-api-gaps routes-final § 11.B-D4, D5, D8): the status
 * mapping (`unknown` → `sent` with `updated_at` as its `sent_at`), the reason only with `skipped` /
 * `failed`, `replied` / `tapped` from their times, an erased contact's nulls (her conversation too),
 * and the keep date.
 */
describe('serializeBroadcastRecipient', () => {
  it('answers the listed fields of a sent row', () => {
    expect(
      serialize({ replied_at: new Date('2026-12-01T11:00:00.000Z'), tapped_at: UPDATED_AT }),
    ).toEqual({
      id: 'brr_a1b2c3d4e5f6g7h8i9j0k',
      contact_id: 'con_a1b2c3d4e5f6g7h8i9j0k',
      username: 'maya.makes',
      full_name: 'Maya Lopez',
      profile_picture_url: 'https://cdn.example.com/maya.jpg',
      status: 'sent',
      reason: null,
      replied: true,
      tapped: true,
      sent_at: '2026-12-01T10:00:00.000Z',
      conversation_id: CONVERSATION,
    });
  });

  it('shows unknown as sent, its sent_at falling back to updated_at, its reason hidden (11.B-Q3)', () => {
    expect(serialize({ status: 'unknown', sent_at: null, reason: 'person_error' })).toMatchObject({
      status: 'sent',
      sent_at: UPDATED_AT.toISOString(),
      reason: null,
    });
  });

  it('passes a skipped or failed reason through as stored (11.B-Q4)', () => {
    expect(serialize({ status: 'skipped', sent_at: null, reason: 'opted_out' })).toMatchObject({
      status: 'skipped',
      reason: 'opted_out',
      sent_at: null,
    });
    expect(serialize({ status: 'failed', sent_at: null, reason: 'tries_used_up' })).toMatchObject({
      status: 'failed',
      reason: 'tries_used_up',
      sent_at: null,
    });
  });

  it('answers a waiting row with no sent_at and no reason', () => {
    expect(serialize({ status: 'waiting', sent_at: null, is_waiting: true })).toMatchObject({
      status: 'waiting',
      sent_at: null,
      reason: null,
      replied: false,
    });
  });

  it('keeps an erased contact’s row with its contact fields and conversation null (11.B-Q2)', () => {
    expect(
      serialize({
        contact_public_id: null,
        username: null,
        full_name: null,
        profile_picture_url: null,
      }),
    ).toMatchObject({
      contact_id: null,
      username: null,
      full_name: null,
      profile_picture_url: null,
      conversation_id: null,
    });
  });

  it('answers no conversation_id when she has none', () => {
    expect(serialize({}, null)).toMatchObject({ conversation_id: null });
  });
});

describe('broadcastRecipientShownStatus', () => {
  it('maps unknown to sent and keeps the other stored statuses (11.B-D5)', () => {
    expect(
      ['waiting', 'sent', 'skipped', 'failed', 'unknown'].map(broadcastRecipientShownStatus),
    ).toEqual(['waiting', 'sent', 'skipped', 'failed', 'sent']);
  });
});

describe('broadcastRecipientsKeptUntil', () => {
  it('answers the start plus 90 days, or null when the broadcast never started (11.B-D8)', () => {
    expect(broadcastRecipientsKeptUntil(new Date('2026-12-01T10:00:00.000Z'))).toBe(
      '2027-03-01T10:00:00.000Z',
    );
    expect(broadcastRecipientsKeptUntil(null)).toBeNull();
  });
});
