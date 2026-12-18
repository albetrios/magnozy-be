# Data changes — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

**No table, column, index, constraint or migration changes.** This iteration changes how existing rows are read and written, not what is stored.

| Table | Change | Before → after |
| --- | --- | --- |
| `contacts.tags`, `contact_tags`, `contact_tag_counts` | none to the schema; a tag add takes the account's tag lock (the one tag create takes) and reuses the catalog's spelling; remove matches ignoring case | "Sale" and "SALE" could be stored as two tags, two saves at once made two catalog rows → one tag, first spelling wins |
| `uploads` | none to the schema; delete reads `organizations.logo_url` / `users.avatar_url` through their services under the row lock | a file in use could be tombstoned → refused with 409 |

```mermaid
erDiagram
  contact_tags ||--o{ contacts : "names a tag in contacts.tags (same spelling)"
  contact_tags ||--|| contact_tag_counts : "counted per account"
  uploads ||--o| organizations : "file key used as logo_url"
  uploads ||--o| users : "file key used as avatar_url"
```
