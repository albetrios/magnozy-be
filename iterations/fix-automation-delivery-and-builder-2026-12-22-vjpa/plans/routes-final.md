# Magnozy API — final routes, sub-domain by sub-domain — fix-automation-delivery-and-builder-2026-12-22-vjpa

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour, before → after. Agent-os was checked up front (`be-api-contract-guard`, `be-workers-events`, `be-rls-tenant-isolation-guard`, `be-idempotency-guard`): nothing here conflicts.

**Route review final** — every sub-domain confirmed 2026-12-22 ([D15–D17](decisions.md)).

| #   | Sub-domain                                   | Folder                                                   | Routes changed      | Builds on         | Status        |
| --- | -------------------------------------------- | -------------------------------------------------------- | ------------------- | ----------------- | ------------- |
| 1   | Automation run (live edit, second comment)   | `src/domains/app/sub-domains/automation/automation-run/` | 0 (background work) | none              | final (rev 1) |
| 2   | Automation (target ids, contract C1)         | `src/domains/app/sub-domains/automation/`                | 4 (stored value)    | § 1 (one service) | final (rev 1) |
| 3   | Instagram sending (already sent, giving way) | `src/domains/app/sub-domains/instagram-sending/`         | 0 (background work) | none              | final (rev 1) |

Domain total: 0 routes added, 0 removed.

## 1. Automation run

Folder: `src/domains/app/sub-domains/automation/automation-run/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D15](decisions.md))

### 1.1 Decisions

- **AR1** (#21) — a live edit that removes a message or turns a step off ends, in its own commit, the open runs that waited for what was removed: `cancelled` · `cancelled_by_owner`, open key deleted, events and logs written ([D8](decisions.md), [D9](decisions.md)). A run waiting for something kept goes on. Today: the messages are cancelled and the runs stay open for good.
- **AR2** (#21) — a start that meets an open `running` run with no message waiting, sending or unclear ends that run as `cancelled_by_owner` and goes on ([D10](decisions.md)). Today: `run_in_progress` for ever.
- **AR3** (#15) — an allowed comment replaces her open run only when the new first DM can go now, as the channel's sending port answers; otherwise it is ignored as `run_in_progress` and the first run and its button stay ([D11](decisions.md), [D12](decisions.md)). Today: always replaced.

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed.

### 1.4 Permissions

None changed.

### 1.5–1.8 Routes, objects, requests

None (background work).

### 1.9 Errors

None new.

### 1.10 Rules worth knowing

- The lock order stays: her contact, the automations, the runs. The live edit holds its automation `FOR UPDATE`, as the delete and the pause do.
- The once-per-post and once-per-day rules are read before any of these.

## 2. Automation

Folder: `src/domains/app/sub-domains/automation/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D16](decisions.md))

### 2.1 Decisions

- **AU1** (#17, **C1**) — a target id is kept only for the scope that uses it: the post id for `specific` (not a story reply) and `from_post`, and the post a `next` / `next_live` target has locked to; the story id for a `specific` story reply. Any other is stored empty on create, save and duplicate, and cleared at go-live ([D13](decisions.md)).

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed.

### 2.4 Permissions

None changed.

### 2.5–2.8 Routes, objects, requests

No shape changes. `target_instagram_media_id` / `target_instagram_story_id` are accepted as before; the answer carries what is stored.

### 2.9 Errors

None new; the `422` for a leftover id no longer happens.

### 2.10 Rules worth knowing

- A linked "next" target still answers `409 next_post_already_linked` when a save changes its post: the website keeps sending the stored id for it.
- `chk_automations_live_target` stays as the last guard.

## 3. Instagram sending

Folder: `src/domains/app/sub-domains/instagram-sending/` · Status: **final (rev 1, confirmed 2026-12-22)** ([D17](decisions.md))

### 3.1 Decisions

- **IS1** (#22) — "a private reply was already sent to this comment" is its own error group: `sent` with no provider id when an earlier try of the message was unclear, else `skipped` · `duplicate`. It is never `wrong_permission` and never counts for the in-a-row stop ([D5](decisions.md), [D6](decisions.md)).
- **IS2** (#23) — the slow, reply and broadcast lanes give way only to a due DM the fast lane could send now: no running stop on the fast lane, its automation live (or none) and not cut off by a pause with cancel ([D7](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed.

### 3.4 Permissions

None changed.

### 3.5–3.8 Routes, objects, requests

None (background work).

### 3.9 Errors

None new.

### 3.10 Rules worth knowing

- After a message counted as sent this way the run waits for her tap as after any other; a late echo fills in the provider id.
- The give-way rule itself, its window and its recheck time stay.
