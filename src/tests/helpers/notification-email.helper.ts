import { operatorQuery } from '@/tests/helpers/operator-database.js';

/** One notification email as the outbox holds it, with its recipient mapped back to the user. */
export interface NotificationEmail {
  userId: number;
  subject: string;
  dedupeKey: string;
}

/**
 * The notification emails of a type, sent or due, read as the operator: the `auth.mail_outbox`
 * rows (an email-only kind's email, written at once — feat-notifications-links-tags-and-inbox NT1)
 * and the inbox rows of `notify.notifications` whose `data.channels` carries `email` (an in-app
 * kind — `automation_problem` since fix-instagram-flow-tests S-INTAKE-26 — whose email the
 * notification worker sends from the row), each counted once.
 *
 * @remarks
 * The outbox key is `notification:<type>:<emitter key>:<user public id>` and carries no
 * organization, so the read narrows by `type` (and the emitter key's start, when given) and maps
 * the key's last part back to the user. An inbox row stands for the email of the same key (the
 * worker's key: the row's `data.dedupe_key`), skipped once that email is in the outbox. The
 * subject is the notice's title; the body is scrubbed once sent, so tests never read it. Ordered
 * by user id, then the outbox emails before the inbox rows.
 */
export async function readNotificationEmails({
  type,
  emitterKeyStart = '',
}: {
  type: string;
  emitterKeyStart?: string;
}): Promise<NotificationEmail[]> {
  const keyPattern = `notification:${type}:${emitterKeyStart}%`;
  const rows = await operatorQuery<Array<{ user_id: number; subject: string; dedupe_key: string }>>`
    SELECT user_id, subject, dedupe_key FROM (
      SELECT u.id::int AS user_id, o.subject, o.dedupe_key, 0 AS source, o.id AS row_id
      FROM auth.mail_outbox o
      JOIN auth.users u ON split_part(o.dedupe_key, ':', -1) = u.public_id
      WHERE o.dedupe_key LIKE ${keyPattern}
      UNION ALL
      SELECT due.user_id, due.subject, due.dedupe_key, 1 AS source, due.row_id
      FROM (
        SELECT u.id::int AS user_id, n.title AS subject, n.id AS row_id,
               'notification:' || n.type || ':' || (n.data ->> 'dedupe_key') || ':' || u.public_id
                 AS dedupe_key
        FROM notify.notifications n
        JOIN auth.users u ON u.id = n.user_id
        WHERE n.type = ${type}
          AND n.data ->> 'dedupe_key' IS NOT NULL
          AND n.data -> 'channels' ? 'email'
      ) due
      WHERE due.dedupe_key LIKE ${keyPattern}
        AND NOT EXISTS (SELECT 1 FROM auth.mail_outbox o WHERE o.dedupe_key = due.dedupe_key)
    ) emails
    ORDER BY user_id, source, row_id`;
  return rows.map((row) => ({
    userId: row.user_id,
    subject: row.subject,
    dedupeKey: row.dedupe_key,
  }));
}

/**
 * The internal user ids a notification type was emailed to, ascending — one id per email, so a
 * doubled email shows as a repeated id.
 *
 * @remarks
 * A thin projection of {@link readNotificationEmails}, for the common "who was told" assertion.
 */
export async function readNotificationEmailUserIds(options: {
  type: string;
  emitterKeyStart?: string;
}): Promise<number[]> {
  return (await readNotificationEmails(options)).map((email) => email.userId);
}
