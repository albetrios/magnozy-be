# Data changes — fix-lane-seven-edge-cases-2026-12-19-lsvq

One constraint changes; no table, column or index is added or removed.

| Table | Change | Before → after |
| --- | --- | --- |
| `app.contacts` | `chk_contacts_email` widened: the ending may be letters (2+) or punycode `xn--…` (`CONTACT_EMAIL_PATTERN`); two migrations — drop and add `NOT VALID` in one, `VALIDATE` in its own | a punycode ending was refused by the database → accepted; the full rule lives in `normalizeContactEmail` (CE1–CE2) |
| `app.contacts` | none to the schema; a re-check event leaves `comment_count` as it was | each re-check added one (NA3) |
| `app.automation_comment_logs` | none; read per comment as today | (NA2) |
| `app.instagram_webhook_events` | none; the status of the original events is read by event key within the read window | (NA2) |
| `tenancy.organization_settings` | none; `security_policy` writes are gated | (OS1) |
| `tenancy.api_keys` | none; an expired key is not retired by rotate | (AK3) |

```mermaid
erDiagram
  contacts ||--o{ automation_comment_logs : "commented"
  instagram_webhook_events ||--o| automation_comment_logs : "its comment"
  organizations ||--|| organization_settings : "has"
  organizations ||--o{ api_keys : "holds"
```
