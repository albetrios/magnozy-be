# R6b — B15 (Meta ads login + ads access give-back) taken out; B1 kept

User decision 2026-12-13: "Not need right now that meta ad account login". Every R6 hunk that built B15 is removed;
the pieces that already existed at HEAD (ad picker, `has_ads_access`, `channel-connection-ads.cache.ts`, `ads_read` as
an optional scope, `readAdAccess`, instagram-account/instagram-sending ad code) are untouched. Other rows' hunks in the
shared files are kept.

## AS-BUILT row (replaces R6's B15 half)

| R6 | B1 + B15 | B1 only: Meta return page `<FRONTEND_URL>/callback/meta` (`META_LOGIN_RETURN_PATH`, `buildMetaLoginRedirectUri()`) for the login URL and the code exchange; `META_REDIRECT_URI` retired; "configured" = app id + secret + `META_CONFIG_ID` | B15 dropped: no `with_ads`, no `META_ADS_CONFIG_ID`, no `is_ads_login_offered`, no `DELETE …/{channel_connection_id}/ad-access` | User decision 2026-12-13 (ads login not needed now) | D5 (D13 withdrawn) | — | — |

## Files restored to exactly HEAD (`git show HEAD:<file>`; every hunk in them was B15)

- `src/domains/app/sub-domains/channel-connection/channel-connection.dto.ts` (`with_ads`, both-flags refine)
- `src/domains/app/sub-domains/channel-connection/channel-connection.validator.ts` (`{ withPage, withAds }` → `{ withPage }`)
- `src/domains/app/sub-domains/channel-connection/channel-connection-error.util.ts` (`instagramAdsLoginNotConfiguredError`, `isMetaPermissionRevokeRefused`, `toChannelConnectionAdAccessRevokeError`)
- `src/domains/app/sub-domains/channel-connection/channel-connection.types.ts` (`is_ads_login_offered`, port `removePermissionFromAccountsOfConnection`)
- `src/domains/app/sub-domains/channel-connection/channel-connection.repository.ts` (`removeScope`)
- `src/domains/app/sub-domains/channel-connection/channel-connection.controller.ts` (`withAds`, `removeChannelConnectionAdAccess` + audit `app.channel_connection.ads_access_remove`)
- `src/domains/app/sub-domains/channel-connection/__tests__/unit/channel-connection.validator.unit.test.ts`
- `src/domains/app/sub-domains/channel-connection/__tests__/unit/channel-connection.service.unit.test.ts`
- `src/domains/app/sub-domains/channel-account/channel-account.repository.ts` (shared) — `removePermissionFromConnectionAccounts` gone; no other row's hunk was in it
- `src/domains/app/sub-domains/channel-account/channel-account.service.ts` (shared) — `removePermissionFromAccountsOfConnection` gone; no other row's hunk was in it

## Files edited (B15 hunks out, B1 hunks kept)

- `channel-connection/channel-connection.service.ts` — restored from HEAD, then only B1's two doc notes put back (startLogin's return page; connect-options' three settings). Gone: `withAds` in `startLogin`/`startReconnect`/`mintLogin`, `is_ads_login_offered`, `removeAdAccess`, `revokeAdsPermissionAtMeta`, `ChannelConnectionAdAccessMetaOutcome`, `ChannelConnectionAdAccessRemoveResult`, the `META_ADS_CONFIG_ID` drift note
- `channel-connection/channel-connection.routes.ts` — restored from HEAD; B1 wording put back on start (`returns to … <FRONTEND_URL>/callback/meta`, 503 = app id/secret/login configuration) and connect-options (`is_configured` = those three). DELETE ad-access route gone; reconnect description back to HEAD
- `channel-connection/channel-connection.overview.md` — ad-access table row, `removeAdAccess` in the generation list, the "ads login configuration" and "ads access give-back" bullets removed; "The return page" bullet kept
- `channel-connection-meta/meta-graph.client.ts` — `readMetaAdsConfigId`, `revokeMetaPermission` removed; `META_LOGIN_RETURN_PATH`, `buildMetaLoginRedirectUri`, three-setting `isMetaConfigured`/`readMetaAppSettings` kept
- `channel-connection-meta/meta-login.ts` — `configId` doc back to HEAD (no `META_ADS_CONFIG_ID`); the `redirect_uri` = `<FRONTEND_URL>/callback/meta` notes kept
- `channel-connection-meta/channel-connection-meta.overview.md` — `revokeMetaPermission` and `readMetaAdsConfigId` sentences removed
- `channel-connection-meta/__tests__/unit/meta-graph.client.unit.test.ts` — ads-config test and `revokeMetaPermission` describe removed; three-settings tests kept
- `channel-connection/__tests__/integration/channel-connection.integration.test.ts` — `is_ads_login_offered` block, BOLA ad-access attempt (+ `ads_read` grant, scope assertion, title), gates-matrix ad-access write and the constants import removed; redirect_uri (A-1) and `META_CONFIG_ID`-unset assertions kept
- `src/shared/config/env-schema.ts` (shared) — `META_ADS_CONFIG_ID` removed; META block comment now "login configuration ids (default, Page)"
- `.env.example` (shared) — `META_ADS_CONFIG_ID` block removed; return-page comment kept
- `src/tests/unit/config/env-schema.unit.test.ts` (shared) — `META_ADS_CONFIG_ID` lines and the blank-value case removed
- `src/tests/contract/meta-graph.contract.test.ts` (shared) — `revokeMetaPermission` import, fixture import and the give-back contract case removed; `buildMetaLoginRedirectUri` exchange kept
- `src/tests/global/authz-runtime-coverage.global.test.ts` (shared) — ad-access entry removed (R8/R11/R12 entries kept)
- `tooling/openapi/response-map/routes/app.ts`, `tooling/openapi/response-map/schemas/app.ts` (shared) — DELETE ad-access entry and `is_ads_login_offered` (schema + example) removed; the `/callback/meta` login example kept
- `tooling/openapi/route-catalog/route-success-statuses.json`, `route-organization-scope.json`, `route-authorization-model.json` (shared) — ad-access entries removed
- `src/shared/locales/en/errors.json`, `src/shared/locales/es/errors.json` (shared) — `validation.instagramAdsLoginNotConfigured`, `validation.channelConnectAdsAndPageBoth` removed (R9's `contactTagNameTaken` etc. kept)
- `docs/integrations/credentials-and-env.md` (shared) — `META_ADS_CONFIG_ID` table row, step-3 "third configuration", github:sync mention and the ads_read/ad-access note removed; B1 text (four settings, return-page table, Locally paragraph, quick checklist) kept
- `docs/reference/api/response-codes.md` (shared) — `instagram_ads_login_not_configured` removed; `instagram_not_configured` three settings kept
- `docs/reference/security/audit-logs.md` (shared) — `app.channel_connection.ads_access_remove` row removed
- `src/FLOWS.md` (shared) — `is_ads_login_offered` and the "Ads access" bullet removed; return-page text kept
- `docs/reference/env-catalog.md` (shared) — regenerated with `pnpm env:catalog` (now 32 / 269; only `META_REDIRECT_URI` row gone vs HEAD)

## Moved to `/home/user/magnozy-be/_to_delete/` (not deleted)

- `_to_delete/channel-connection-ad-access.integration.test.ts` (was `src/domains/app/sub-domains/channel-connection/__tests__/integration/`)
- `_to_delete/permission-revoke.success.response.json` (was `src/tests/contract/fixtures/meta-graph/`)

`_to_delete/` is outside tsconfig/biome/vitest includes; it is untracked — delete or gitignore it before commit.

## What remains of R6 (B1, D5)

- `META_LOGIN_RETURN_PATH = '/callback/meta'`, `buildMetaLoginRedirectUri()` (`FRONTEND_URL ?? DEFAULT_FRONTEND_URL`, trailing slashes dropped), used by `readMetaAppSettings().redirectUri` → login URL and code exchange
- `META_REDIRECT_URI` retired everywhere (env schema, `.env.example`, harness-provider-env, k6 `run-sweep-load.sh`, SETUP.md, external-credentials comment + test, docs); left only in the env-schema test asserting it is gone and in two "is gone" notes
- "Configured" = `META_APP_ID` + `META_APP_SECRET` + `META_CONFIG_ID`
- B1 tests: `meta-login.unit.test.ts` (return page, fallback, login+exchange same page), meta-graph client three-settings tests, integration start `redirect_uri` assertion + connect-options unconfigured case via `META_CONFIG_ID`, contract exchange, env-schema test
- B1 docs: credentials return-page table, response-codes three settings, FLOWS return page, overviews

## For R14

- Drop from R6's list: the DELETE ad-access OpenAPI copy, its `docs/routes.txt` line, its Postman request, and the `with_ads` body on start/reconnect.
- Still needed (B1): start and connect-options description changes (return page `<FRONTEND_URL>/callback/meta`; 503 / `is_configured` = app id, secret, login configuration) carried into the translations; reconnect description is unchanged from HEAD.
- `docs/openapi/*.json` regeneration (old `redirect_uri=…%2Fconnect%2Fmeta` example; and any R6 ads text already generated there).

## Static checks

- `flock … pnpm typecheck` (whole tree): 0 errors.
- `pnpm exec biome check --write` on the 27 changed TS/JSON files: no fixes needed, no diagnostics (only the pre-existing biome.json schema-version info).
- `pnpm tsdoc:check`: MISSING_DESCRIPTION=0, MISSING_REMARKS=0 — passes (R6's `ChannelConnectionAdAccessMetaOutcome` failure is gone with the type).
- `pnpm exec markdownlint-cli2` on the 7 changed md files: 0 issues.
- `pnpm tool:sync-env-example`: in sync. `pnpm env:catalog`: regenerated.
- `grep -rn "META_ADS_CONFIG_ID\|with_ads\|is_ads_login_offered\|ad-access\|instagramAdsLoginNotConfigured\|channelConnectAdsAndPageBoth\|removeAdAccess" src docs tooling .env.example agent-os` outside `docs/openapi/*.json`: nothing. Same for `ads_access_remove`, `revokeMetaPermission`, `instagram_ads_login_not_configured`, `permission-revoke`, `removePermissionFrom*`, `readMetaAdsConfigId`.
- No tests were run.
