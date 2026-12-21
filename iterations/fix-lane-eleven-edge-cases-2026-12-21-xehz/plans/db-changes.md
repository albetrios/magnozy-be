# Data changes — fix-lane-eleven-edge-cases-2026-12-21-xehz

No table, column, index or policy is added, changed or removed. One SECURITY DEFINER reader is replaced in place (the same signature and columns); the others are read as they are.

| Object | Change | Before → after |
| --- | --- | --- |
| `tenancy.resolve_membership_invitation_preview(public_id, token_hash)` | CHANGED — the state's order: an ended membership first | an accepted invitation answered `accepted` after its membership ended (left, removed) → `revoked`; `accepted` stays while the membership is there (MI1, [D11](decisions.md)) — built: `migrations/20261221123006_tenancy_membership_invitation_preview_ended_membership.sql` ([AS-BUILT R2](../AS-BUILT.md)) |
| `tenancy.resolve_main_roles_for_user(user_public_id, organization_ids)` | none — read by the data export too | read by the organization chooser only → also by the data export (UE1, [D10](decisions.md)) |
| `tenancy.memberships` | none — the export read adds `organization_id` | (UE1) |
| `auth.sessions` | none — the list filters on `created_at`, `expires_at`, `last_active_at` beside `is_revoked` | (AS1, [D13](decisions.md)) |

```mermaid
erDiagram
  membership["membership · EXISTING · tenancy.memberships"] {
    id id PK
    id organization_id FK
    id role_id FK "→ role (the main role)"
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
  role["role · EXISTING · tenancy.roles"] {
    id id PK
    text name
  }
  session["session · EXISTING · auth.sessions"] {
    id id PK
    boolean is_revoked
    datetime created_at
    datetime last_active_at
    datetime expires_at
  }
  membership ||--o{ membership_invitation : "invited through"
  role ||--o{ membership : "main role of"
```
