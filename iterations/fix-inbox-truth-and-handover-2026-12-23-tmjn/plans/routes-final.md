# Magnozy API — final routes, sub-domain by sub-domain — fix-inbox-truth-and-handover-2026-12-23-tmjn

**Route review final — 2026-12-23.** Every sub-domain is confirmed; the frontend may kick off on these routes.

The route review for a fix: no route, table or permission is added, so every section says what changes in behaviour. This plan owns the contract with magnozy-fe's sibling iteration (C1, [D8](decisions.md)).

| # | Sub-domain | Folder | Routes changed | Builds on | Status |
| --- | --- | --- | --- | --- | --- |
| 1 | Instagram conversation (with its messages) | `src/domains/app/sub-domains/instagram-conversation/` | 8 | none | final (rev 3) |
| 2 | Membership | `src/domains/tenancy/sub-domains/membership/` | 2 | 1 | final (rev 1) |
| 3 | Instagram sending | `src/domains/app/sub-domains/instagram-sending/` | 0 | none | final (rev 1) |

Domain total: 0 routes added, 0 removed; ten routes change what they answer or do.

**The contract with the website:**

- **C2 (bug #3)** — `GET …/messages` answers a link for the team's own file; the send's answer has none, so the website reads the list again after a file was sent.
- **C1 (bug #2)** — every conversation object's `last_message` carries `is_unsent` (boolean): `true` when the newest message was taken back, and `preview` is then `null`. After an edit `preview` is the new text. The change poll reports both.

## 1. Instagram conversation

Folder: `src/domains/app/sub-domains/instagram-conversation/` · Status: **final (rev 3, confirmed 2026-12-23)** ([D18](decisions.md))

### 1.1 Decisions

- **IE1 (bug #1)** — an echo settles a team reply only by its words, or is told by an id already saved. While a reply of the chat is `sending` and the words do not tell, the echo is kept as the owner's at once ([D6](decisions.md), [D20](decisions.md)); a file that may be the reply's own changes nothing else until its answer ([D23](decisions.md)).
- **IE3 (bug #1)** — the reply's settlement removes the kept copy that carries one of its own ids, or shows it as the owner's ([D20](decisions.md), [D23](decisions.md)).
- **IE2 (bug #1)** — a sent file reply keeps the file message's id in its stored file, so a second echo is told by id ([D7](decisions.md)).
- **IL1 (bug #2)** — an unsend or an edit of the newest message rewrites the preview in the same commit, behind the conversation lock; an older message's does not ([D8](decisions.md)).
- **IL2 (bug #2)** — one migration corrects the lines saved wrong before ([D9](decisions.md)).
- **IF1 (bug #3)** — a file link for the team's `message-media` upload as for a copied inbound file, on the message list only; the replayed answers carry none ([D11](decisions.md), [D19](decisions.md)).
- **IH1 (bug #4)** — the hand-over stop moves from the save of the reply to its acceptance: the settlement, the retry's settlement, the late echo ([D12](decisions.md)).
- **IT1 (bug #5)** — a holder must hold `contact:update`, read under the membership's share lock, for the assign, the take and a settling reply's take ([D14](decisions.md)).

### 1.2 Open questions

None.

### 1.3 Tables and relations

None changed (one data correction, IL2; one optional JSON entry, IE2).

### 1.4 Permissions

None changed.

### 1.5 Common to every route

As today.

### 1.6 Objects returned

`last_message.is_unsent` (boolean) is added. `attachments[].url` is filled for a team file on the message list.

### 1.7 Routes

RC-1 to RC-8.

### 1.8 Request details

None.

### 1.9 Errors

None new: assigning to a member who may not answer is the existing `400` on `taken_by_member_id`.

### 1.10 Rules worth knowing

The lock order stays contact → automations → runs → conversation → message. The stop runs before the conversation lock in every path. No database connection is held while Instagram is called.

### 1.11 Code changes

- **IC1** — the echo matching and the settlement's correction (R1). **IC2** — the newest-message line and the migration (R2). **IC3** — the links (R3). **IC4** — the stop (R4). **IC5** — the holder check and the release (R5).

### 1.12 Nested sub-domains

None.

## 2. Membership

Folder: `src/domains/tenancy/sub-domains/membership/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D18](decisions.md))

### 2.1 Decisions

- **MR1 (bug #5)** — after a role change or an ownership transfer is written, the member's permission codes are handed to the leave port; the app releases the member's chats when the right to answer is gone, in the same transaction, and wakes the waiting messages after the commit ([D13](decisions.md)).

### 2.2 Open questions

None.

### 2.3 Tables and relations

None changed.

### 2.4 Permissions

None changed.

### 2.5 Common to every route

As today.

### 2.6 Objects returned

None changed.

### 2.7 Routes

RC-9, RC-10.

### 2.8 Request details

None.

### 2.9 Errors

None new. A failed release rolls the role change back, as a failed release rolls a removal back today.

### 2.10 Rules worth knowing

Tenancy names no app permission: it passes the codes, the app decides.

### 2.11 Code changes

- **MC1** — the port's second function and its two callers (R5).

### 2.12 Nested sub-domains

None.

## 3. Instagram sending

Folder: `src/domains/app/sub-domains/instagram-sending/` · Status: **final (rev 1, confirmed 2026-12-23)** ([D18](decisions.md))

### 3.1 Decisions

- **IS1 (bug #6)** — the text a send reports for the chat copy is the message's text or, for a button template, the template's text ([D16](decisions.md)).

### 3.2 Open questions

None.

### 3.3 Tables and relations

None changed.

### 3.4 Permissions

None changed.

### 3.5 Common to every route

As today.

### 3.6 Objects returned

None changed.

### 3.7 Routes

None.

### 3.8 Request details

None.

### 3.9 Errors

None.

### 3.10 Rules worth knowing

The buttons keep the owner's own links; the text is what the customer read.

### 3.11 Code changes

- **SC1** — one line in the composed send's answer (R6).

### 3.12 Nested sub-domains

None.
