# Acceptance — fix-lane-nine-edge-cases-2026-12-21-xshh

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Result and Evidence are filled at Close from each row's verification in `AS-BUILT.md` and the test report.

| # | Criterion | Brief line | Row | Result | Evidence |
| --- | --- | --- | --- | --- | --- |
| AC1 | `{ field: automation, state: ran, automation_id, days: 7 }` matches a contact whose run of that automation started 3 days ago, not one whose only run started 10 days ago (without `days` both match); `{ state: gave_details, days: 7 }` matches a contact who gave an email or phone through an automation 2 days ago, not one who gave it 10 days ago, nor one who ran it and gave nothing; `days` with `state: started` answers 400 at `days`; the contacts list `conditions` and the audience count answer the same (#52) | [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | R3 | | |
| AC2 | `Sale  2026` added to a contact is saved as `Sale 2026`; creating `sale<tab>2026` on an account with `sale 2026` answers 409 `contact_tag_name_taken`; a contact holding the legacy `sale  2026` loses it when `sale 2026` is removed and keeps one chip when `sale 2026` is added (#56) | [intake-files/BRIEF.md:35](../intake-files/BRIEF.md) | R2 | | |
| AC3 | `GET /app/contacts?q=@ana_shop` lists the contact `ana_shop` as `q=ana_shop` does; `q=@a` answers 400; `q=ana@shop.com` is searched as typed (#57) | [intake-files/BRIEF.md:36](../intake-files/BRIEF.md) | R1 | | |
| AC4 | After a member holding a conversation is removed, it answers `taken_by: null` and `taken_by_member_id: null`, counts as unassigned, and its held automation messages are woken after the commit; a member who leaves gets the same; another member's conversation stays held (#58) | [intake-files/BRIEF.md:37](../intake-files/BRIEF.md) | R4 | | |
| AC5 | `GET …/conversations/changes?since=<one hour after the server's now>` answers `is_full_reload_needed: true`, no items and `next_since` at the server's now minus the settle window; a poll with that `next_since` answers changes as usual (#64) | [intake-files/BRIEF.md:38](../intake-files/BRIEF.md) | R6 | | |
| AC6 | `GET /app/social/instagram/conversations?q=@ana` lists the conversation of `ana_shop` as `q=ana` does; `q=@` answers 400 (#65) | [intake-files/BRIEF.md:39](../intake-files/BRIEF.md) | R5 | | |
