`src/domains/app/sub-domains/instagram-account/instagram-media/`

# Instagram media (nested resource)

Parent: [Instagram account](../instagram-account.overview.md)

## Purpose

One Instagram account's posts, reels and stories (feat-instagram-dm-sending routes-final § 2.C, IA15,
IA17), in two halves:

- **The post picker, from the database** — route 13
  (`GET /api/v1/app/social/instagram/accounts/{channel_account_id}/media`, posts and reels for the
  automations' post picker) reads `app.instagram_media`: the posts Instagram's own list held when it was
  last read (`listed_at`). It asks Instagram only where the stored list does not reach yet: an account
  whose posts were never read (its newest 50, once, by itself), and a page past the oldest post read (the
  50 before it). `POST …/media/refresh` is the Refresh button: it reads the newest posts from Instagram
  now, stores new ones, updates stored ones and takes the ones Instagram no longer lists out of the list.
  `instagram_media_ids` on both names up to 50 posts: the list answers their stored copy in one read —
  the pictures of the posts a page already names — and the refresh reads from Instagram only the ones that
  are missing or whose picture links ended (`is_link_expired`). Each item carries `kind` (`post` · `reel` ·
  `ad_post`, from `media_product_type`), its collab partners (`collaborators`, at most 5 — asked as an
  expansion only when the connection holds `pages_read_engagement`; a refused expansion reads the page
  again without it, then one paced, fail-open `/collaborators` read per feed / reel post, at most 25
  (`INSTAGRAM_MEDIA_COLLABORATORS_FALLBACK_MAX_CALLS`), stopping after the first failed read — the posts
  not read keep their stored partners), a missing `media_url` falls back to `thumbnail_url`, then
  `permalink`, and a carousel shows its first child's picture
  (`iterations/feat-instagram-collabs-and-media-2026-12-11-cvzp/`, routes-final § 1).
- **The live lists** — route 14 (`…/stories`, the live stories for the story-reply picker, stored as it
  reads them) and the read-only `…/collaborative-media` list (other creators' collab posts,
  `is_automatable: false`, `not_automatable_reason: not_owner`). Both read Meta through sub-domain 1's
  client (`channel-connection-meta/`) with the account's connection token, page with Meta's own cursor and
  sit behind a 60 s cache (`instagram-media-picker.cache.ts`), read after the access check and keyed with
  the connection's list-cache generation. The same live reader serves route 181 (`…/tagged-media`, through
  the mention service), uncached. Every live read — the post picker's too — records the connection's Meta
  usage and waits on its pace (`iterations/change-instagram-ux-polish-2026-11-30-omdr/`, ROUTE row R5,
  MD1–MD4).
- **The stored posts** — `app.instagram_media`: a post, reel or Live an automation ran on, or a
  story the story picker listed, owned by one channel account (`channel_account_id`, P47). Written
  only through `InstagramMediaService`: the stored post (`upsertFromInstagram` — event processing and
  "next post" linking), the posts of each read of the account's post list (first read, older page,
  Refresh — one unit of work and four statements whatever the page holds, after the Meta calls; so a
  `specific` post the team picks passes go-live, fix-lane-two D35), the story picker's stories (`listStories` on a cache miss, after the Meta
  call, one unit of work, fail-open — product type `story`, so a story reply's `between` dates can
  read the story's publish time without Meta, fix-instagram-flow-tests S-TRIG-42; a story never
  listed stays unmatched, T-D33; a `newest` post message never picks a story), the missed-comment
  watch (`updateCommentWatch` — `comments_checked_at`, `comments_next_check_at`, empty = not watched,
  `last_comment_at`; D40), a Live's end (`recordLiveEnded` — `live_ended_at`), the collab partners
  (`collaborators`, written by every upsert) and the "post gone" fact (`unavailable_at` — set once by
  `markMediaUnavailable` on Meta's code 100 / subcode 33, cleared by `clearMediaUnavailable` or any upsert;
  read by the health evaluation's `post_unavailable`, feat-instagram-collabs-and-media IM8, IM9); erased per account
  by `deleteForAccount` on Meta's data deletion and the team delete. The repository also holds the
  missed-comment sweep's due-date reads (fix-dm-engine-hardening R14, IA1–IA2): `listCommentChecksDue`
  (retention scope, `app.instagram_accounts.next_comment_check_at` passed, accounts of live
  organizations with `isConnected` — a not-connected one is listed so the sweep moves it on,
  fix-automation-leftovers L-D9), `claimCommentChecks` (`FOR UPDATE SKIP LOCKED`, next check 30 minutes on),
  `listCommentCheckGaps` and `bringCommentChecksForward` (the webhook gap: the account and its watched
  posts due now).

Built by ROUTE row R5 of the launch iteration (`iterations/launch-2026-11-20-ujai/`); moved under the
named account and given the watch and Live columns by ROUTE row R8 of
`iterations/feat-instagram-dm-sending-2026-11-23-oxak/`.

## Layout

- `instagram-media.schema.ts` — `app.instagram_media`: its composite key to the channel account, the
  watch index, its checks and RLS policy (`migrations/20261121094404_app_instagram_media.sql`)
- `instagram-media.repository.ts` — the insert-or-refresh of one post, the watch's write, the Live end,
  the erase of an account's posts; a worker factory for event processing and "next post" linking
- `instagram-media-link.util.ts` — which post a link names (`readInstagramPostLink`, R4 #3) and
  when a short code's post was made (`readInstagramShortcodeCreatedAt`; `null` when implausible).
- `instagram-media-link.util.ts` also reads when a picture link ends (`isInstagramMediaLinkEnded`: the
  link's own `oe`, else a day after the post was read — Meta documents no lifetime).
- `instagram-media-unanswered.throttle.ts` — the posts Instagram answered nothing for, not asked about
  again for a day.
- `instagram-media.service.ts` — `listMedia` / `listMediaByIds` / `refreshMedia` / `listStories`
  (routes 13–14 and the refresh), `upsertFromInstagram`,
  `findStoredMediaByShortcode` (a post shared by its link only), `findStoredMedia` (with `isAvailablePostOnly`, a post read as gone or a stored story is not found —
  an automation's `specific` post check, fix-lane-two D16, #51), `updateCommentWatch`,
  `recordLiveEnded` (IA17, D40), `deleteForAccount` (IA20)
- `instagram-media.controller.ts` / `.routes.ts` / `.dto.ts` / `.validator.ts` — routes 13–14 and the
  refresh: the `{channel_account_id}` path (`cha_…`), the `instagram-account:read` gate, the strict query
  (`limit` 1–50, default 25; `after` 1–1000 characters; `instagram_media_ids` 1–50, alone) and the
  refresh's optional body
- `instagram-media.serializer.ts` — Meta's answer as the media item and the story (types lowered,
  `kind`, the picture fallback, `timestamp` → `published_at`, `children.data` → `children`, a story's
  `expires_at` = published + 24 h)
- `instagram-media.constants.ts` / `.types.ts` — the value lists (product types with `live`, kinds),
  the page size, the output objects, `InstagramMediaConnectionBreakPort`, `InstagramMediaUsagePort`
  (the channel connection's usage service: `readConnectionUsage`, `buildUsageRecorder`)
- `seed/` — bulk: three stored posts for every seeded connected account, after the accounts
- `__tests__/unit/` — the serializer, validator and pickers' error mapping (no database); the
  repository, service (watch, Live end) and seed database suites
- `__tests__/integration/` — routes 13–14 over HTTP with Meta mocked (nock)

## Key invariants

- **Never a Meta call inside a database context** (2.10): a picker reads the named account, its
  connection's status and token in one unit of work through
  `InstagramAccountService.findAccountReadAccess` (the team check, the account), closes it, calls
  Meta, and only on Meta's code 190 breaks the connection (MC11) through
  `InstagramMediaConnectionBreakPort` in a new unit of work.
- **Every live read records Meta's usage and respects the pace** (MD2, MD3): before each page's call
  the account's pace from the connection's usage — the account's Instagram user id and its business,
  the senders' one read; `wait` (≥ 95 %) answers `503 instagram_unavailable` with `Retry-After`
  (Meta's time, else the outage window) and makes no call; `slow` still reads, so DMs keep their
  pace rules. The call passes the connection's usage recorder. A failing usage read is logged and
  the read goes on (fail open).
- **The token stays ciphertext** — the service hands the connection's encrypted token to the Meta
  client, which decrypts it right before its call; no picker answer carries it.
- **A page of posts is a database read.** Instagram is asked by Refresh, once by itself for an account
  whose posts were never read, and for a page older than what was read. While Instagram fails, the stored
  posts are still listed; only a page with none answers the `503`.
- **How much of the list was read** lives on the account: `media_synced_at` (the newest posts; empty =
  never) and `media_synced_back_to` (how far back; empty = to the end). Picking the account again and
  erasing its posts empty both, so the next open reads again. Between the two times the stored list has no
  hole: Refresh reads on until it meets the last read (at most 4 pages of 50), or starts over from its own
  oldest post.
- **A page without a post is not the end of the list.** While Instagram names a next page, the read goes
  on at its cursor (at most 4 pages). A read that still found no post stores nothing, leaves the list and
  both times as they are and answers `503 instagram_unavailable`; so does a read of the newest posts that
  found none while the account has listed posts, whatever Instagram says about a next page. Only an
  account without a listed post gets an empty list. The price: when someone deletes every post on
  Instagram, the list stays as it was until single posts are asked for by id and reported gone.
- **One read of an account's posts at a time** (a Redis lock, fail-open). A second page waits and finds
  the posts stored; a Refresh within 10 seconds of the last read answers it without a call.
- **`listed_at` says "in Instagram's list", `unavailable_at` says "gone".** A post Refresh no longer sees
  leaves the list and stays stored, so automations keep naming it; `unavailable_at` stays the
  missed-comment check's to set (IM8). A post stored another way (a comment, "next post", the daily
  numbers) enters the list with the next Refresh.
- **The story picker stores its stories** (S-TRIG-42, which changes AC-4.3 for stories). A failed store
  is logged (`app.instagram_media.stories_store_failed`) and the page still answers.
- **Collaborators are never lost to a read that did not ask for them**: the stored ones stay.
- **Paging.** The post list has this API's own cursor (`published_at`, id). An `after` it did not make is
  Instagram's, held by a page opened before the posts came from the database: that page is read live
  (`listMediaAtInstagramCursor`), so it scrolls on. The live lists page with Meta's cursor: `limit` passed
  on, `after` passed back untouched, `next` only when Meta has a next page. There is no `estimated_total`.
- **One row per organization and Instagram media id** (`idx_instagram_media_organization_media`),
  owned by one channel account through the composite key `(organization_id, channel_account_id)` →
  `app.channel_accounts (organization_id, id)` `ON DELETE RESTRICT`. A media id already stored under
  another of the organization's accounts is left untouched (`upsertFromInstagram` answers `null`), so
  two accounts' posts never mix.
- **The watch**: `comments_next_check_at` empty = not watched; the due read uses the partial index
  `idx_instagram_media_comments_next_check` across organizations (the maintenance arm);
  `last_comment_at` never moves back; `live_ended_at` keeps the first end time.
- **Checks hold what Meta may send**: digit media ids, the three media types and five product types
  lowered (`feed` · `reels` · `story` · `ad` · `live`), non-negative counts (Meta's missing counts
  stored as 0), `graph_data` always a JSON object — the object as read.
- **RLS**: the organization policy in `USING` and `WITH CHECK`, plus the maintenance arm in `USING`
  only (listed in `EXPECTED_FORCE_RLS_TABLES`).
- **Kept until the organization is deleted** (D8) or Meta's data deletion erases the account's posts
  (IQ4); automations, runs and comment logs keep naming a post by its Instagram media id, without a
  key, so they outlive an erased post.

## Lifecycle

```mermaid
stateDiagram-v2
    [*] --> stored: upsertFromInstagram (a comment arrives, or a "next post" link)
    [*] --> stored: refreshMedia / listMedia's first read (Instagram lists it, D35)
    stored --> stored: upsertFromInstagram again (refreshed, synced_at moves)
    stored --> watched: updateCommentWatch (comments_next_check_at set)
    watched --> watched: updateCommentWatch (a check, a newer comment)
    watched --> stored: updateCommentWatch (comments_next_check_at null)
    stored --> stored: recordLiveEnded (a Live's end, once)
    stored --> [*]: deleteForAccount (Meta's data deletion, the team delete)
    watched --> [*]: deleteForAccount
```

## Failure modes

- **Refresh**: the same, but `422` on a personal organization and `409 instagram_not_connected` where the
  lists answer `404 instagram_reconnect_required`.
- **Route 13–14 errors (2.C.9)**: `404 team_organization_required` on a personal organization;
  `404 channel_account_not_found` for another organization's, a revoked or a non-Instagram account;
  `404 instagram_reconnect_required` when the account or its connection is `error` (no Meta call),
  or Meta refuses the token (code 190 — the connection and its accounts break, MC11) or a permission
  (no break); `503 instagram_unavailable` with `Retry-After` when Meta is down, failing, throttling or
  its circuit is open, its post list comes back without a post where there must be some, or the account's Meta pace says wait (no call); `503 instagram_not_configured` when the Meta app settings are unset.
- **A Meta object without an id or a readable `timestamp`** → `upsertFromInstagram` throws an
  `outage` `MetaGraphApiError` before any write (Meta misbehaving; the caller retries).
- **A post that names another organization's account** → the composite key refuses it (23503); a write
  under another organization's scope fails the policy's `WITH CHECK`.

## Testing

- `__tests__/unit/instagram-media.serializer.unit.test.ts`, `instagram-media.validator.unit.test.ts`,
  `instagram-media.service.unit.test.ts` — the objects (`kind`, the fallback), the query, every
  2.C.9 mapping, the pace and the recorder (fail open included) without a database (Meta mocked with
  nock, the account service, the break and the usage port mocked).
- `__tests__/unit/instagram-media.repository.db.unit.test.ts`, `instagram-media.service.db.unit.test.ts`,
  `instagram-media-seed.db.unit.test.ts` — the table through its repository and service (the watch,
  the Live end), and the seed.
- `__tests__/integration/instagram-media.integration.test.ts` — routes 13–14 and the refresh: the list
  from the database without a Meta call, the first read, older pages, lookup by id, Refresh (new, changed,
  deleted, double press, a gap, empty pages, ended links, an outage), an old Instagram cursor, paging, each error, a personal organization, the Editor and Viewer, another organization's or a revoked account
  refused without a Meta call, the break on 190; routes 14 and 181 and the refresh recording Meta's usage, a
  `wait` pace answering `503` with `Retry-After` and no call, a `slow` pace still reading.
