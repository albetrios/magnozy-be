# Magnozy API — final routes, sub-domain by sub-domain — fix-lane-thirteen-edge-cases-2026-12-23-ersc

The route review for a fix: no route, table, column, index, policy or permission is added, so each section says what changes in behaviour, before → after. Read against `main` at `9bd38f8`. Agent-os was checked up front (`be-api-contract-guard`, `be-rls-tenant-isolation-guard`, `be-workers-events`, `be-idempotency-guard`, `be-tsdoc-export-guard`, the naming rules and the server-clock rule). Paths are under `/api/v1`.

**Route review final — 2026-12-23.** Every sub-domain is confirmed ([D18](decisions.md)); the frontend may kick off on C1 and C2.

| # | Sub-domain | Folder (`src/domains/app/sub-domains/…`) | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Automation run and Instagram webhook — whose post was shared (#3) | `automation/automation-run/`, `automation/`, `instagram-webhook/`, `channel-connection/channel-connection-meta/` | 0 (the intake) | none | final (rev 1, confirmed 2026-12-23) |
| 2 | Automation run, contact and Instagram webhook — the welcome after an unanswered start (#9) | `automation/automation-run/`, `contact/`, `instagram-webhook/` | 0 (the intake) | 1 (same files) | final (rev 1, confirmed 2026-12-23) |
| 3 | Automation — the list's follow step and answering count (#14, #6) | `automation/` | 1 (`GET /app/automations`) | none | final (rev 1, confirmed 2026-12-23) |

Domain total: 0 routes added, removed or renamed; one route answers two more fields. Rules across sections: status policy, error shape, idempotency, row-level security, the database-context rules and the server clock stay as they are.

**The contract with the website:**

- **C1 (#14)** — each row of `GET /app/automations` has `summary.has_follow_step` (boolean): the follow ask is on and has a version to send.
- **C2 (#6)** — `meta.totals.answering_count` (integer, at least 0): the account's live automations the engine would pick now — not stopped by the system, inside their dates — and whose health is not `stopped` ([D26](decisions.md)). `live_count` is unchanged. An account's own pause is not in it: the website reads `is_paused`.

## 1. Whose post was shared (#3)

### 1.1 Decisions

- **SP1** — today a `shared_post` automation for any post matches every shared post (`automation-run-matching.util.ts`, `isOwnTargetedMatch`); nothing says whose it is. After: the event says whether the post is the account's own, and "any" needs it ([D8](decisions.md)). "One post" is unchanged: its target is the account's own post by its go-live check.
- **SP2** — the intake settles it before the event's transaction ([D10](decisions.md)): stored for the account → own; else, only with a live "any" `shared_post` automation, one read of the post with the account's login, asking for its owner's username ([D9](decisions.md)). The comment's read keeps its fields.
- **SP3** — an own post read this way is stored ([D11](decisions.md)); a failed store is logged and the share is still answered.

### 1.2 Open questions — none. 1.3 Tables — `app.instagram_media` (a value more). 1.4 Permissions — none. 1.5–1.8 Routes, objects, request details — none.

### 1.9 Errors

A refused token breaks the connection, as on a comment's read, but her message is still taken in ([D25](decisions.md)); a "no permission" answer and any other failure are logged and read as "not the account's" ([D20](decisions.md)).

### 1.10 Rules worth knowing

A share no automation takes reaches the welcome and the catch-all as today.

### 1.11 Code changes

SPC1 the matcher's input and rule · SPC2 the direct message's input · SPC3 the intake's read before the transaction · SPC4 the one post read may ask for the owner · SPC5 a light "is there one" read in the automation sub-domain · SPC6 tests: matcher, intake (stored, own unstored, another's, refused, none live), a whole flow.

## 2. The welcome after an unanswered start (#9)

### 2.1 Decisions

- **WL1** — a starter question no automation takes goes on as a message without its two flags, so the welcome skips a new person (`handleUnmatchedTapValue`). After: both flags travel with it ([D12](decisions.md), [D14](decisions.md)).
- **WL2** — a bare link or ad open sets her first message time when her contact is recorded, before the engine is asked (`recordInboundContactEvent`). After: a bare open leaves it open, and the intake sets it after the engine only when a run started or moved ([D13](decisions.md)), in the same transaction, under her contact's lock.

### 2.2 Open questions — none. 2.3 Tables — `app.contact_activities` (when a value is written). 2.4–2.8 — none. 2.9 Errors — none new.

### 2.10 Rules worth knowing

The welcome's once key still keeps it to one per person. A referral with a message keeps today's path. An event the intake skips (automations off, flood) starts nothing, so a bare open in it is not counted either.

### 2.11 Code changes

WLC1 the tap's input and fall-through · WLC2 the contact seam: a bare open is not counted at recording · WLC3 the intake: the owner-chatting read for a starter question, the flags, the count after the engine · WLC4 tests: engine, contact, intake, a whole flow.

## 3. The list's follow step and answering count (#14, #6)

### 3.1 Decisions

- **LT1** — `summary.has_follow_step` is one more computed column of the list's one query ([D15](decisions.md)); the steps are still never shipped.
- **LT2** — `answering_count` is counted in the same read as `live_count`, with the engine's own conditions ([D16](decisions.md)), on the server clock.

### 3.2 Open questions — none. 3.3 Tables — read only. 3.4 Permissions — `automation:read`, unchanged.

### 3.5–3.8 Route

`GET /app/automations` — query unchanged; answer gains C1 and C2; an unknown account answers `answering_count: 0`.

### 3.9 Errors — unchanged. 3.10 Rules — the one-automation read is unchanged (it carries the steps).

### 3.11 Code changes

LTC1 the summary column, type and serializer · LTC2 the count · LTC3 the OpenAPI response map and examples · LTC4 tests: serializer, service, integration.
