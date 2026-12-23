# Brief — Bugs 12, 34, 36, 38 (server side): two quick replies reach the customer in order, a turned-off API key cannot be rotated back on, the audit log keeps the time and order things happened, and an old invite link stops saying "already joined"

Source: the "Magnozy QA · Round 3 · New Bugs on Latest Code (22 Dec 2026)" page (https://claude.ai/artifact/LMdKDznpbMUZNWhQjJL7fq), a test run against the latest code. This brief covers the server side: bug 12 (CHAT-12, server part), bug 34 (ROLES-1, server part), bug 36 (ROLES-4) and bug 38 (REGR-2). The website side is magnozy-fe's sibling iteration of the same name (bugs 11, 13, 14, 35 and the website parts of 12 and 34). Every bug was checked against `main` (`009a819`) before planning and reproduced on the running server: all four are still present.

## What changes

1. **Replies of one conversation are sent one after the other (bug 12).** A team reply, or a retry of a failed one, waits until the reply before it in the same conversation has its answer from Instagram. Its `sent_at` is stamped when its own turn comes, so the order Instagram got them, the order in the thread and the order after a reload are the same. Replies in other conversations never wait for each other.
2. **A turned-off API key cannot be rotated (bug 34).** `POST /tenancy/organization/api-keys/{api_key_id}/rotate` of a key whose `status` is `REVOKED` answers `409` with the reason `api_key_revoked`; the key stays as it is and no new secret is made. Turning it on stays the one way back (`PATCH … { "status": "ACTIVE" }`, with its existing check of the caller's own rights).
3. **The audit log keeps the time and the order of the events (bug 36).** A row the drain writes to `audit.logs` carries the time the event was staged, not the time of the drain, and a batch is written oldest first, so the list, the export and the filters by time read as things happened.
4. **An old invite link after a new invite says it no longer works (bug 38).** After an accepted member was removed and invited again, the first invite's preview answers `revoked`, not `accepted`, and accepting or declining it answers `invitation_revoked`. The new invite works as before.

## Why

Each was seen on the running server: Instagram got "Yes, the blue kurti is in stock." before "Hi Riya, thanks for asking!"; Rotate answered 200 with a working secret for a key that had been turned off; six changes made over eight seconds were all logged at one later moment; and the first invite link of a re-invited person said "accepted" while they were not in the team.

## Affected screens, entities and routes

- Screens: none on the server.
- Entities: instagram conversation message, organization API key, audit outbox and audit log, membership invitation (preview state).
- Routes: none is added, removed or renamed. Changed answers: `POST /app/social/instagram/conversations/{instagram_conversation_id}/messages` and `…/messages/{instagram_message_id}/retry` (order; `503 instagram_unavailable` when its turn does not come in time), `POST /tenancy/organization/api-keys/{api_key_id}/rotate` (`409 api_key_revoked`), `GET /tenancy/organization/audit-logs` and `GET /audit/logs` (`created_at` is the event's time), `POST /tenancy/membership-invitations/{membership_invitation_id}/preview|accept|decline` (the old link of a re-invited person).

## Rules

- Reuse before create: the existing Redis lock helper, the existing `instagram_unavailable` answer, the one invite preview function (a new migration replaces it), the existing `invitation_revoked` answer.
- A reply that waits holds no database connection, and a reply whose turn does not come saves nothing and reaches nobody.
- New messages through i18next keys (English first, then every other server locale).
- Row-level security, permissions, the idempotency contract and the database-context rules stay as they are. Audit rows already written are not rewritten: the audit log is append-only.
- Bug 38 starts only after bug 36 is done. Bugs 12, 34 and 36 do not depend on each other.

## Acceptance criteria

- [ ] Two replies sent to one conversation while Instagram is slow on the first reach Instagram in the order they were sent, and the thread lists them in that order (bug 12).
- [ ] A reply in another conversation is not held up by a slow one (bug 12).
- [ ] A retry of a failed reply waits for a reply being sent in the same conversation, and the other way round (bug 12).
- [ ] Rotating a turned-off key answers `409` with the reason `api_key_revoked`; the key is still there, still turned off, and no new key exists (bug 34).
- [ ] Rotating a live key, and turning a key on and then rotating it, still answer `200` (bug 34).
- [ ] An audit row's `created_at` equals the time its event was staged, however late the drain runs (bug 36).
- [ ] Events staged one after another are listed in that order, also when they are drained in one batch or share one time (bug 36).
- [ ] After accept, remove and a new invite, the first link previews as `revoked`, its accept and decline answer `invitation_revoked`, and the new link still previews as `valid` and can be accepted (bug 38).
- [ ] An accepted invite of a person who is still a member previews as `accepted` (bug 38).

## Out of scope

- The website parts: magnozy-fe's iteration.
- Rewriting the times of audit rows already written.
- Every other bug of the run.
