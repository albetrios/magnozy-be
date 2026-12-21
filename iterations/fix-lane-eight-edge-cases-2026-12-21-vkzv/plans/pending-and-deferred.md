# Pending and deferred — fix-lane-eight-edge-cases-2026-12-21-vkzv

| # | Item | Why deferred | Where it goes |
| --- | --- | --- | --- |
| P1 | A notice's link keeps the team slug it was sent with; a team renamed later leaves older links on the website's "not found" for that slug | the website resolves teams by slug; a slug-change redirect is its own change | a follow-up `fix` (website: resolve an old slug; or server: a stable id in the link) |
| P2 | The bell lists other teams' notices (#31, INS-3) | another lane's bug | its lane |
| P3 | Notices stored before this change keep their bare paths ([D14](decisions.md)) | notices are a log; the website maps a bare path from the bell | none |
| P4 | The membership notices keep `/settings/members` ([D24](decisions.md)) | C1 names no page for them | a follow-up `fix` once the website names the members page |
| P5 | An automation's quick-reply tap in `links_tapped` ([D26](decisions.md)) | it needs its own run event type (`chk_automation_run_events_event_type`), so the day-count rebuild keeps it; this iteration changes no constraint | a follow-up `feat` with its migration, if the owner wants quick replies in "links tapped" |
