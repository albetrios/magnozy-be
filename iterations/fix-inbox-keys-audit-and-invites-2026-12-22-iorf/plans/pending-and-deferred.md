# Pending and deferred — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

| Kind | Item | Owner | Note |
| --- | --- | --- | --- |
| Deferred work | none | — | every ROUTE row is done |
| Open owner questions | none | — | — |
| Deploy steps | one migration, run by the deploy | — | replaces one function, no table change; no environment variable or job change |
| Sibling-repository work | magnozy-fe `fix-inbox-keys-audit-and-invites-2026-12-22-iorf` — bugs 11, 13, 14, 12, 34, 35 | Claude | same branch name; merges after this repository's PR |
| Out of scope, noted | audit rows already written keep the late time they were given | owner | an audit log is not rewritten (D13) |
| Out of scope, noted | two open invitations made for one membership before this change both stay valid until used, expired or re-invited | owner | D20 — both lead to the same seat |
