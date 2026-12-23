# Route changes — fix-automation-delivery-and-builder-2026-12-22-vjpa

No route is added, removed or renamed; no request or response shape changes.

| Change  | Route                                                                                                                                     | Before                                                                        | After                         | Decision            | Built |
| ------- | ----------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- | ----------------------------- | ------------------- | ----- |
| CHANGED | `POST /api/v1/app/automations`, `PATCH /api/v1/app/automations/{automation_id}`, `POST /api/v1/app/automations/{automation_id}/duplicate` | a post or story id the scope does not use is stored; a live one answers `422` | the id is stored empty; `200` | [D13](decisions.md) | ✅ as planned (`ff4d624`) |
| CHANGED | `POST /api/v1/app/automations/{automation_id}/go-live`                                                                                    | a draft with a leftover id answers `422`                                      | it goes live, the id cleared  | [D13](decisions.md) | ✅ as planned; list and detail also read a leftover id as `null` (`ff4d624`) |

NEW 0 · CHANGED 4 (value only) · REMOVED 0.
