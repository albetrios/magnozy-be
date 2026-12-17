import { eventBus, scheduleCommitDispatch, type DomainEvent } from '@/core/events/event-bus.js';
import { recordOutboxEmail } from '@/infrastructure/mail/queues/mail.queue.js';
import { invitationTemplate } from '@/infrastructure/mail/templates/invitation.template.js';
import { translateMailText } from '@/infrastructure/mail/templates/base.template.js';
import { isMailConfigured } from '@/infrastructure/mail/mail.service.js';
import { env } from '@/shared/config/env.config.js';
import { DEFAULT_FRONTEND_URL } from '@/shared/constants/index.js';
import { logger } from '@/shared/utils/infrastructure/logger.util.js';
import {
  MEMBERSHIP_INVITATION_EVENT,
  type MembershipInvitationEmailPayload,
} from './membership-invitation.events.js';

/** The most characters of one person-chosen name the invitation subject carries. */
const SUBJECT_NAME_MAX_CHARACTERS = 80;

/**
 * A person-chosen name made safe for the subject line: control characters and line breaks become
 * spaces, runs of spaces collapse, and a name over {@link SUBJECT_NAME_MAX_CHARACTERS} ends in "…".
 * Keeps the subject inside `mail_outbox.subject` (`varchar(500)`) and on one line.
 */
function subjectName(name: string): string {
  const printable = Array.from(name, (character) => {
    const codePoint = character.codePointAt(0) ?? 0;
    return codePoint < 32 || codePoint === 127 ? ' ' : character;
  })
    .join('')
    .replace(/\s+/g, ' ')
    .trim();
  const characters = Array.from(printable);
  return characters.length > SUBJECT_NAME_MAX_CHARACTERS
    ? `${characters
        .slice(0, SUBJECT_NAME_MAX_CHARACTERS - 1)
        .join('')
        .trimEnd()}…`
    : printable;
}

async function handleMembershipInvitationEmail({
  payload,
  requestId,
}: {
  payload: MembershipInvitationEmailPayload;
  requestId?: string | undefined;
}): Promise<void> {
  if (!isMailConfigured()) {
    logger.warn({ email: payload.email }, 'Mail not configured — invitation email skipped');
    return;
  }

  const frontendUrl = env.FRONTEND_URL ?? DEFAULT_FRONTEND_URL;
  // Link to the FRONTEND invite page (magnozy-fe route `/invite/:invitation_id`, feat-launch-ui-api-gaps
  // B2), which reads the token from the query string, shows the preview
  // (`POST /api/v1/tenancy/membership-invitations/:membership_invitation_id/preview`) and POSTs it to
  // `…/accept` (launch T9). Emails sent before B2 link `/accept-invite/…`, which the app redirects.
  // NOT the API route — a browser GET on the API path is a POST-only, auth-gated 404 the recipient
  // can never complete. One place for create and resend alike.
  const acceptUrl = `${frontendUrl}/invite/${payload.invitation_public_id}?token=${payload.token}`;

  const inviterName =
    payload.inviter_name ||
    translateMailText({ key: 'invitationFallbackInviter', locale: payload.locale });

  const html = invitationTemplate({
    inviterName,
    organizationName: payload.organization_name,
    acceptUrl,
    expiresInDays: payload.expires_in_days,
    locale: payload.locale,
  });

  const mailOutboxToken = await recordOutboxEmail({
    to: payload.email,
    subject: translateMailText({
      key: 'invitationSubject',
      locale: payload.locale,
      values: {
        inviterName: subjectName(inviterName),
        organizationName: subjectName(payload.organization_name),
      },
    }),
    html,
    tags: [{ name: 'category', value: 'invitation' }],
  });
  await scheduleCommitDispatch({
    task: { type: 'mail_outbox', mailOutboxToken },
    options: requestId !== undefined ? { requestId } : undefined,
  });
}

async function onMembershipInvitationEmailEvent(event: DomainEvent): Promise<void> {
  const payload = event.payload as MembershipInvitationEmailPayload;
  try {
    await handleMembershipInvitationEmail({ payload, requestId: event.requestId });
  } catch (error) {
    logger.warn(
      { error, eventType: event.type, email: payload.email },
      'membership-invitation.email.enqueue.failed',
    );
    throw error;
  }
}

let membershipInvitationHandlersRegistered = false;

/**
 * Subscribes the invitation email handler to {@link MEMBERSHIP_INVITATION_EVENT}
 * `CREATED` and `RESENT`. Idempotent: re-invocation is a no-op so the API and
 * worker bootstraps can both call it without double-wiring listeners.
 */
export function registerMembershipInvitationEventHandlers(): void {
  if (membershipInvitationHandlersRegistered) return;
  membershipInvitationHandlersRegistered = true;
  eventBus.on({
    eventType: MEMBERSHIP_INVITATION_EVENT.CREATED,
    handler: onMembershipInvitationEmailEvent,
  });
  eventBus.on({
    eventType: MEMBERSHIP_INVITATION_EVENT.RESENT,
    handler: onMembershipInvitationEmailEvent,
  });
}
