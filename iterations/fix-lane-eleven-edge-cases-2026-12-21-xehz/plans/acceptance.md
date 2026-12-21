# Acceptance — fix-lane-eleven-edge-cases-2026-12-21-xehz

Intake mode `brief`: each criterion traces to a line of [BRIEF.md](../intake-files/BRIEF.md). Evidence is filled at Close from the row's verification in `AS-BUILT.md`.

| # | Criterion | Brief line | Row | Evidence | Status |
| --- | --- | --- | --- | --- | --- |
| AC1 | The export of a person who is Owner of one team and Viewer of another has `role: "Owner"` and `role: "Viewer"`, and `status: "active"` beside each (#33) | [intake-files/BRIEF.md:31](../intake-files/BRIEF.md) | R1 | — | open |
| AC2 | The preview of an accepted invitation whose membership was left or removed answers `revoked`; one whose membership is still there answers `accepted` (#80) | [intake-files/BRIEF.md:32](../intake-files/BRIEF.md) | R2 | — | open |
| AC3 | `GET /auth/me/sessions` leaves out a session idle longer than the idle limit and one past `expires_at`; a session used within the limit is listed (#83) | [intake-files/BRIEF.md:33](../intake-files/BRIEF.md) | R3 | — | open |
| AC4 | Go-live with "Ask for their email" on a plan without it answers 409 with `features.email_ask`, `plan_lacks_feature`, "Ask for their email needs a higher plan." — no raw key in any feature's message (#39) | [intake-files/BRIEF.md:34](../intake-files/BRIEF.md) | R4 | — | open |
