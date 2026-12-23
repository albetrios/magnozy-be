# Pending and deferred — fix-inbox-truth-and-handover-2026-12-23-tmjn

- **Deploy:** the migration `20261223072229` runs with the release, before the new code serves; the old code reads its result as a file's empty preview. Either repository can deploy first.
- **Not part of these bugs, found on the way:** a message an automation or a broadcast sent whose result was saved only from Instagram's late echo, a tap or the repair keeps no text in the inbox, for plain text as for a button message. It is written down as today's behaviour.
- **Not recoverable:** the words of button messages sent before this change ([D16](decisions.md)).
- **Chats a Viewer already holds when this ships** are not released by it; the existing 24-hour idle release frees them.
- **Custom roles** are switched off; if they are ever turned on, editing a role's rights must release chats too ([D15](decisions.md)).
- **Deploy, the API before the worker, off-peak:** a new worker beside an old API could keep a duplicate of a team photo sent in those minutes. Time the migration on a copy of production first; it gives up after 20 seconds.
