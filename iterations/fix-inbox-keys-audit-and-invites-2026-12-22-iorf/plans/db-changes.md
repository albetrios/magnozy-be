# Data changes — fix-inbox-keys-audit-and-invites-2026-12-22-iorf

No table, column, index or policy is added, changed or removed. One SECURITY DEFINER reader is replaced in place, with the same signature and columns.

| Object | Change | Before → after |
| --- | --- | --- |
| `tenancy.resolve_membership_invitation_preview(public_id, token_hash)` | CHANGED — the state's rule | an accepted invitation of a membership that is waiting for an answer again answered `accepted` → `revoked` (MI1, [D14](decisions.md)) |
| `audit.logs.created_at` | none — the drain now writes it from the outbox row's own time instead of leaving the default | (AL1, [D12](decisions.md)) |
| `app.instagram_conversation_messages.sent_at` | none — stamped at the reply's turn | (IM2, [D9](decisions.md)) |

```mermaid
erDiagram
  membership["membership · EXISTING · tenancy.memberships"] {
    id id PK
    choice status
    datetime deleted_at
  }
  membership_invitation["membership_invitation · EXISTING · tenancy.membership_invitations"] {
    id id PK
    id membership_id FK
    datetime accepted_at
    datetime revoked_at
    datetime expires_at
  }
  audit_outbox["audit_outbox · EXISTING · audit.outbox"] {
    id id PK
    choice status
    datetime created_at
  }
  audit_log["audit_log · EXISTING · audit.logs"] {
    id id PK
    datetime created_at
  }
  membership ||--o{ membership_invitation : "invited through"
```
