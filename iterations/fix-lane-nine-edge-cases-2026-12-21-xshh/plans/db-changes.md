# Data changes — fix-lane-nine-edge-cases-2026-12-21-xshh

Iteration `fix-lane-nine-edge-cases-2026-12-21-xshh` · MODE initial (Baseline none) · Intake hash `6cf1133a2180` · 2026-12-21.

**No table, column, index, constraint or policy is added, changed or removed, and there is no migration.** The fixes change what is written into existing columns and what is read from existing tables. No saved data is rewritten ([D13](decisions.md), [D18](decisions.md)).

| Table | Change | Before → after | Requirement |
| --- | --- | --- | --- |
| `app.contacts` (`tags`) | none to the schema | a tag name is written with one space between words; a legacy look-alike stays as saved | `data.tag-name-single-space` |
| `app.contact_tags` (`name`) | none to the schema | as above; the exact-name uniqueness is unchanged | `data.tag-name-single-space` |
| `app.automation_runs` | none; read | the `automation` condition reads `started_at` within `days` for `ran` | `operations.segment-automation-days` |
| `app.automation_run_events` | none; read | the `automation` condition reads `email_received` / `phone_received` events (within `days`) for `gave_details` | `operations.segment-gave-details` |
| `app.instagram_conversations` (`taken_by`, `taken_by_membership_id`, `taken_at`, `updated_at`) | none to the schema | cleared for every conversation an ended membership holds, in the ending's transaction | `operations.membership-end-releases-conversations` |
| `tenancy.memberships` | none | the ending is unchanged; it now also calls the release | `operations.membership-end-releases-conversations` |

## Build stages

One stage, no table work: the rows build behaviour only (KICKOFF R1–R6).

## Overview

```mermaid
erDiagram
  membership["membership · EXISTING · tenancy.memberships"]
  instagram_conversation["instagram_conversation · EXISTING · app.instagram_conversations"]
  contact["contact · EXISTING · app.contacts"]
  contact_tag["contact_tag · EXISTING · app.contact_tags"]
  automation_run["automation_run · EXISTING · app.automation_runs"]
  automation_run_event["automation_run_event · EXISTING · app.automation_run_events"]
  membership ||--o{ instagram_conversation : "holds (released when it ends)"
  contact ||--o| instagram_conversation : "talks in"
  contact ||--o{ automation_run : "ran"
  automation_run ||--o{ automation_run_event : "recorded (email or phone given)"
```

## Tables read or written (no change to their shape)

### `app.instagram_conversations` — EXISTING

- **Holds:** one conversation per contact and account, and who holds it.
- **Table:** `app.instagram_conversations`.
- **Sources:** [BRIEF.md:10](../intake-files/BRIEF.md).
- **Added / replaced:** nothing; the release ([D17](decisions.md)) clears the holder fields.
- **Open:** none.

```mermaid
erDiagram
  instagram_conversation["instagram_conversation · EXISTING · app.instagram_conversations"] {
    id id PK
    id taken_by_membership_id FK "→ membership; cleared when the membership ends"
    choice taken_by "cleared when the membership ends"
    datetime taken_at "cleared when the membership ends"
    datetime updated_at "moved, so the changes poll shows the release"
  }
```

### `app.automation_run_events` — EXISTING

- **Holds:** what happened in a run, an email or phone she gave included.
- **Table:** `app.automation_run_events`.
- **Sources:** [BRIEF.md:7](../intake-files/BRIEF.md).
- **Added / replaced:** nothing; read by the `gave_details` state ([D9](decisions.md), [D11](decisions.md)).
- **Open:** none.

```mermaid
erDiagram
  automation_run_event["automation_run_event · EXISTING · app.automation_run_events"] {
    id id PK
    id automation_run_id FK
    choice event_type "read: email_received, phone_received"
    datetime created_at "read: within days"
  }
```
