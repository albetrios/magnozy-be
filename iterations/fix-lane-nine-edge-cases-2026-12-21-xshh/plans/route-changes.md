# Route changes — fix-lane-nine-edge-cases-2026-12-21-xshh

Iteration `fix-lane-nine-edge-cases-2026-12-21-xshh` · MODE initial (Baseline none) · Intake hash `6cf1133a2180` · 2026-12-21. Proposals: the build confirms each and records any change in `AS-BUILT.md`; the built truth is `docs/routes.txt` and the OpenAPI document.

| Area | NEW | CHANGED | REMOVED |
| --- | --- | --- | --- |
| Contacts and tags | 0 | 5 | 0 |
| Segments, audience count and broadcasts | 0 | 5 | 0 |
| Instagram conversations | 0 | 2 | 0 |
| Memberships and account deletion | 0 | 6 | 0 |
| **Total** | **0** | **18** | **0** |

No route is added, removed or renamed; no method, path, permission or success status changes. These routes change what they accept, answer or do.

## Contacts and tags

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-1 | CHANGED: `q` drops one leading `@` after its length check | GET | `/api/v1/app/contacts` | contact · read | list contacts (CS1, C2) | [BRIEF.md:9](../intake-files/BRIEF.md) |
| RC-2 | CHANGED: tag names collapse white space (`add_tags`, `remove_tags`) | PATCH | `/api/v1/app/contacts/{contact_id}` | contact · update | change a contact's tags (CT1, C4) | [BRIEF.md:8](../intake-files/BRIEF.md) |
| RC-3 | CHANGED: the bulk `tag` collapses white space | POST | `/api/v1/app/contacts/bulk-actions` | contact · update | bulk tag (CT1, C4) | [BRIEF.md:8](../intake-files/BRIEF.md) |
| RC-4 | CHANGED: `name` collapses white space | POST | `/api/v1/app/contact-tags` | contact · update | create a tag (CT1, C4) | [BRIEF.md:8](../intake-files/BRIEF.md) |
| RC-5 | CHANGED: `name` collapses white space | PATCH | `/api/v1/app/contact-tags/{contact_tag_id}` | contact · update | rename a tag (CT1, C4) | [BRIEF.md:8](../intake-files/BRIEF.md) |

## Segments, audience count and broadcasts

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-6 | CHANGED: the `automation` condition takes `days` and the state `gave_details` | POST | `/api/v1/app/segments` | contact · update | create a segment (SA1–SA3, C1) | [BRIEF.md:7](../intake-files/BRIEF.md) |
| RC-7 | CHANGED: as RC-6 | PATCH | `/api/v1/app/segments/{segment_id}` | contact · update | change a segment (SA1–SA3, C1) | [BRIEF.md:7](../intake-files/BRIEF.md) |
| RC-8 | CHANGED: as RC-6 | POST | `/api/v1/app/segments/audience-count` | contact · read | count an audience (SA1–SA3, C1) | [BRIEF.md:7](../intake-files/BRIEF.md) |
| RC-9 | CHANGED: as RC-6 | POST | `/api/v1/app/broadcasts` | automation · create | create a broadcast (SA1–SA3, C1) | [BRIEF.md:7](../intake-files/BRIEF.md) |
| RC-10 | CHANGED: as RC-6 | PATCH | `/api/v1/app/broadcasts/{broadcast_id}` | automation · update | change a broadcast (SA1–SA3, C1) | [BRIEF.md:7](../intake-files/BRIEF.md) |

The contacts list's `conditions` (RC-1's route) takes the same rule; it is counted once, under Contacts and tags.

## Instagram conversations

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-11 | CHANGED: `q` drops one leading `@` after its length check | GET | `/api/v1/app/social/instagram/conversations` | contact · read | list conversations (IC2, C2) | [BRIEF.md:12](../intake-files/BRIEF.md) |
| RC-12 | CHANGED: a `since` after the server's now asks for a full reload | GET | `/api/v1/app/social/instagram/conversations/changes` | contact · read | poll changes (IC3, C3) | [BRIEF.md:11](../intake-files/BRIEF.md) |

## Memberships and account deletion

| # | Change | Method | Path | Access | Operation | Source |
| --- | --- | --- | --- | --- | --- | --- |
| RC-13 | CHANGED: the ending releases the member's conversations | DELETE | `/api/v1/tenancy/organization/memberships/{membership_id}` | membership · delete | remove a member (MS1, IC1, C5) | [BRIEF.md:10](../intake-files/BRIEF.md) |
| RC-14 | CHANGED: as RC-13 (an invited membership holds none) | DELETE | `/api/v1/tenancy/organization/memberships/{membership_id}/invitation` | membership · delete | cancel an invitation (MS1, C5) | [BRIEF.md:10](../intake-files/BRIEF.md) |
| RC-15 | CHANGED: as RC-13 | POST | `/api/v1/tenancy/organization/leave` | signed in | leave the organization (MS1, IC1, C5) | [BRIEF.md:10](../intake-files/BRIEF.md) |
| RC-16 | CHANGED: as RC-13 (holds none) | POST | `/api/v1/tenancy/membership-invitations/{membership_invitation_id}/decline` | signed in (the invitee) | decline an invitation (MS1, C5) | [BRIEF.md:10](../intake-files/BRIEF.md) |
| RC-17 | CHANGED: as RC-13, for every team the person leaves | DELETE | `/api/v1/users/me` | signed in | delete my account (MS1, IC1, C5) | [BRIEF.md:10](../intake-files/BRIEF.md) |
| RC-18 | CHANGED: as RC-17 | DELETE | `/api/v1/users/{user_id}` | super_admin | delete a user (MS1, IC1, C5) | [BRIEF.md:10](../intake-files/BRIEF.md) |

## Before → after

| # | Route | What changes | Before | After | Why |
| --- | --- | --- | --- | --- | --- |
| RC-1 | `GET /api/v1/app/contacts` | input (`q`) | `@ana_shop` searched as typed, finds nobody | one leading `@` dropped after the 3–200 check; finds `ana_shop` | D15 |
| RC-2–RC-5 | the four tag-name routes | input (tag name) | `sale  2026` saved as another tag beside `sale 2026` | every run of white space → one space; the same tag (a create answers 409 `contact_tag_name_taken`); a legacy look-alike on a contact matches for add and remove | D12, D13 |
| RC-6–RC-10 | segments, audience count, broadcasts (and the contacts list's `conditions`) | input (`automation` condition) | no `days`; `ran` = every stored run; no "gave details" state | `days` 1–365 with `ran` and `gave_details`; `gave_details` = an email or phone given through the automation; `days` with another state → 400 at `days` | D9, D10, D11 |
| RC-11 | `GET /api/v1/app/social/instagram/conversations` | input (`q`) | `@ana` searched as typed | one leading `@` dropped after the 2–64 check | D15 |
| RC-12 | `GET /api/v1/app/social/instagram/conversations/changes` | behaviour | a future `since` handed back; empty polls until the server's clock passes it | `is_full_reload_needed: true`, no items, `next_since` = the server's now minus the settle window | D20 |
| RC-13–RC-18 | every membership ending | behaviour | the member's conversations stay taken by a person who is gone; their held messages wait | released in the same transaction (unassigned); held messages woken after the commit | D17, D18 |

The invitation expiry (background work) gets the same change as RC-13 — see [worker-changes.md](worker-changes.md).
