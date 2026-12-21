# Data changes — fix-tag-inner-spaces-2026-12-21-givx

**No table, column, index, constraint or migration changes**, and no saved row is rewritten ([D5](decisions.md)). What changes is the name a new tag is saved under and how one contact's tags are compared.

| Table | Change | Before → after |
| --- | --- | --- |
| `app.contacts` (its tag list) | none to the schema | a typed "Sale, 2026" was saved as "Sale  2026" → saved as "Sale 2026"; on one contact "Sale  2026" and "Sale 2026" were two tags → one ([D6](decisions.md)) |
| `app.contact_tags` (the account's tag catalog) | none to the schema | a create or rename with inner double spaces kept them → the name is saved squeezed; old rows stay as saved ([D9](decisions.md)) |

## Stage 1 — no table is built

```mermaid
erDiagram
  channel_account["channel_account · EXISTING"]
  contact["contact · EXISTING · app.contacts"]
  contact_tag["contact_tag · EXISTING · app.contact_tags"]
  channel_account ||--o{ contact : "holds"
  channel_account ||--o{ contact_tag : "names"
```
