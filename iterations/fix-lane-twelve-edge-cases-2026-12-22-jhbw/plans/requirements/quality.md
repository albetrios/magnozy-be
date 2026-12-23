# Quality requirements — fix-lane-twelve-edge-cases-2026-12-22-jhbw

n/a — no audit, privacy, retention, limit, idempotency or performance requirement changes. The rules every row keeps ([BRIEF.md:24-25](../../intake-files/BRIEF.md)): reuse the one helper and improve it in place; row-level security, the idempotency contract, the split message table and the database-context rules unchanged; the server clock; message text and links never logged (K2). The one new read (the page's reactions, D16) is bounded by the conversation, the page's Meta ids and the page's oldest time.

## Before → after

none — nothing here changes
