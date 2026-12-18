# Route changes — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

No route is added, removed or renamed, and no success status changes. These routes change what they answer:

| Route | Before | After | Source |
| --- | --- | --- | --- |
| Every route, on a router error (too-long path parameter, malformed URL) | Fastify's raw body, 414 / 400, no request id | standard body with request id; 404 for a too-long parameter, 400 for a bad URL; CORS headers for an allowed origin ([D33](decisions.md)) | [BRIEF 1](../intake-files/BRIEF.md) · FE1–FE2 |
| `POST /api/v1/app/automations/:automation_id/go-live` | a card button over 20 characters, a card button without a link and an invisible public reply went live | `409 automation_not_ready` listing each problem (field + reason), like every other content problem ([D29](decisions.md)); saving a live or paused automation answers `400 validation_error` | [BRIEF 2, 13](../intake-files/BRIEF.md) · AU1, AU5 |
| `POST /api/v1/app/automations/:automation_id/keyword-test`, `POST /api/v1/app/automations/keyword-test` | emoji-only exact keywords and é typed two ways did not match | they match | [BRIEF 3–4](../intake-files/BRIEF.md) · AU2–AU3 |
| `POST /api/v1/app/automations/:automation_id/pause` | description: "its waiting messages go on" | "waiting messages wait until the automation is live again" | [BRIEF 9](../intake-files/BRIEF.md) · AU4 |
| `POST /api/v1/app/social/instagram/conversations/:instagram_conversation_id/messages` | an empty reply got the byte-limit message; an invisible reply was sent | own "write a message first" 400; invisible is blank | [BRIEF 5, 12](../intake-files/BRIEF.md) · IM1–IM2 |
| `POST /api/v1/app/saved-replies`, `PATCH /api/v1/app/saved-replies/:saved_reply_id` | — (Lane 1 already refuses invisible text) | pinned by a test | [BRIEF 12](../intake-files/BRIEF.md) · IM2 |
| `PATCH /api/v1/app/contacts/:contact_id`, `POST /api/v1/app/contacts/bulk-actions` | "Sale" / "SALE" became two tags; remove needed the exact spelling; long names were cut | one tag; remove ignores capitals; 400 over 50 | [BRIEF 6, 11, 12](../intake-files/BRIEF.md) · CT1–CT4 |
| `POST /api/v1/app/contact-tags`, `PATCH /api/v1/app/contact-tags/:contact_tag_id` | long names cut; invisible names accepted | 400 | [BRIEF 11, 12](../intake-files/BRIEF.md) · CT3–CT4 |
| `POST /api/v1/auth/me/mfa/enroll/confirm`, `DELETE /api/v1/auth/me/mfa/:mfa_method_id`, `POST /api/v1/auth/me/email-change/confirm` | 401 for a wrong code or a gone method | 400 / 404 | [BRIEF 7](../intake-files/BRIEF.md) · AM1–AM2 |
| `DELETE /api/v1/uploads/:upload_id` | a logo's or profile photo's file was deleted | 409 `upload_in_use` | [BRIEF 8](../intake-files/BRIEF.md) · UP1 |
| `GET /l/:tracked_link_code` (and `HEAD`) | 400 for a 65+ letter code, 414 raw past the router limit | 404 "link not found" up to 100 letters; past the router's limit (101+) the router's 404 `not_found` "Route not found" (FE2, [D16](decisions.md), [D34](decisions.md)) | [BRIEF 10](../intake-files/BRIEF.md) · TL1 |
