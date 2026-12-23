# Requirements — Integrations

- `integrations.already-replied-is-sent` (#22) — Instagram's "already sent to this comment" is read as delivered (after our own unclear try) or as a duplicate; it never fails the message, stops the account or notifies the owner.

## Before → after

- Failed · no permission, account stopped, "reconnect" notice → sent, run goes on, no notice.
