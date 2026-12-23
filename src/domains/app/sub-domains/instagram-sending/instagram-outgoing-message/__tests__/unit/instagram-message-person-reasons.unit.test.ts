import { describe, expect, it } from 'vitest';
import { INSTAGRAM_MESSAGE_PERSON_REASONS } from '@/domains/app/sub-domains/instagram-sending/instagram-outgoing-message/instagram-outgoing-message.constants.js';

/** Which endings the health check leaves out (fix-lane-fifteen-edge-cases #28). */
describe('INSTAGRAM_MESSAGE_PERSON_REASONS', () => {
  it('holds what is about the person or her comment, never a failure to send', () => {
    expect(INSTAGRAM_MESSAGE_PERSON_REASONS).toEqual(
      expect.arrayContaining(['person_error', 'opted_out', 'window_closed', 'deleted_comment']),
    );
    for (const reason of [
      'wrong_permission',
      'bad_text',
      'tries_used_up',
      'attachment_failed',
      'no_answer',
      'worker_lost',
      'expired',
      'reply_too_old',
      'plan_limit',
      'hour_limit',
      'live_ended',
      'conversation_owned_elsewhere',
    ] as const) {
      expect(INSTAGRAM_MESSAGE_PERSON_REASONS).not.toContain(reason);
    }
  });
});
