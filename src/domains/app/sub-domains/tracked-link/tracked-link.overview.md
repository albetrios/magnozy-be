`src/domains/app/sub-domains/tracked-link/`

# Tracked link

Parent: [App](../../app.overview.md)

## Purpose

The owner's links in a sent DM, counted (feat-notifications-links-tags-and-inbox routes-final § 1, TL1–TL11): each
owner-typed `http(s)` URL of an automation or broadcast message is sent as `<LINK_REDIRECT_BASE_URL>/l/<code>`, one
link per (outgoing message × slot), so per person. The public redirect answers 302 to the stored URL and records the
click; a person's first open is counted once. ROUTE row R1 built the tables and the resolver; R2 the redirect; R3 the
URL swap at send.

## Layout

- `tracked-link.schema.ts` / `.constants.ts` — `app.tracked_links` (kept forever): the 12-character `[a-z0-9]` code,
  the slot (`button_<n>`, `card_<n>`), the target URL, the source (automation run or broadcast), the first-click time
  and counted clicks; RLS with the retention arm
- `tracked-link.routes.ts` / `.controller.ts` / `.dto.ts` — `GET /l/:tracked_link_code` (root path, PUBLIC, 302 —
  a `METHOD_STATUS_POLICY_EXCEPTIONS` entry), `Cache-Control: no-store`, `Referrer-Policy: no-referrer`,
  `X-Robots-Tag: noindex`; 3,000 a minute per IP; registered by `appRootRoutesPlugin`, outside `/api/v1`
- `tracked-link.service.ts` — the open: a code that is not 12 of `[a-z0-9]` (`isPossibleTrackedLinkCode`) — any
  length or character, the path schema taking any string — answers the unknown code's 404 with no read, never a 400
  (fix-lane-three-and-five-edge-cases #28; past the router's `MAX_PATH_PARAMETER_LENGTH` the router's own 404); the
  organization through `app.resolve_organization_public_id_for_tracked_link` (SECURITY DEFINER), then one `VERIFIED`
  unit reads the link
  (a failure here is 503 `tracked_link_unavailable`); the record is fail-open (TL8) and skipped over 300 a minute per
  IP (TL7); `HEAD` and link-preview agents are stored as `crawler`, never counted (TL6). A person's counted click on a
  broadcast's link also stamps that recipient's `tapped_at` once and then adds 1 to the broadcast's `taps`, in the click's unit, through the
  `TrackedLinkBroadcastTapPort` the app container wires to the broadcast recipient service
  (feat-launch-ui-api-gaps § 11.B-D3, D20)
- `tracked-link.repository.ts` — the resolver call, the link read, the counted-first-click update and the click insert
- `tracked-link-click/` — `app.tracked_link_clicks`, split by month and kept 396 days by the app's partition upkeep;
  the per-IP record limiter (Redis, fail-open)
- `__tests__/` — the service and path-schema unit suites, the redirect's integration suite, the link factory
