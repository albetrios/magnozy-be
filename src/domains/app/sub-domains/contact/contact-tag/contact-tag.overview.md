`src/domains/app/sub-domains/contact/contact-tag/`

# Contact tag

Parent: [Contact](../contact.overview.md)

## Purpose

The tag screen (feat-notifications-links-tags-and-inbox routes-final § 2, CG1–CG10): one row per account and tag name,
`app.contact_tags`, with its colour and public id, so a tag can be renamed, recoloured, merged and deleted. Contacts
still hold names (`app.contacts.tags`); a rename, merge or delete changes them through the contact sub-domain's bulk
job. ROUTE row R4 built the table and its backfill; R5 built routes 3–5 and the list's new fields. feat-launch-ui-api-gaps
§ 9 (ROUTE row R9) added the create (`POST /contact-tags`), made a name unique per account in any case, listed tags no
contact holds, and gave the contact sub-domain's tag adds the account's spelling of a name.

## Layout

- `contact-tag.schema.ts` — the table: the organization (`CASCADE`), the account (composite key, `CASCADE`); one row
  per account and exact name (`idx_contact_tags_account_name`); one name in any case (9-D2) is held by the code — the
  create's account lock and taken check, the on-demand insert's skip, the rename's clash check — until the contract
  migration swaps in a `lower(name)` index (the release before names this one as its `ON CONFLICT` target); the public-id, name (trimmed, no comma, 1–50, case kept — L-D42) and colour checks;
  RLS
- `contact-tag.constants.ts` — the ten colours (CG9), the default `gray`, the running-job window (10 minutes, L-D41),
  the merge cap (20), the audit resource; the create's cap is the list's `CONTACT_TAG_LIST_MAX_COUNT` (1,000, 9-D7)
- `contact-tag.routes.ts` / `.controller.ts` — the create and routes 3–5 (`/api/v1/app/contact-tags`): `POST /`
  (9-R1, `X-Idempotency-Key`), `PATCH /{contact_tag_id}`, `POST /merge` (`X-Idempotency-Key`), `DELETE
  /{contact_tag_id}` (`204`), all `contact:update`; the audit entries (`app.contact_tag.*`, public ids only — never a
  name)
- `contact-tag.service.ts` — the list's on-demand rows (`describeTagCounts` — any held name the stored-name check
  accepts, `isStorableContactTagName`, so an old name with inner double spaces still lists), create, rename / recolour, merge,
  delete, the account's spelling of a name under the add lock (`resolveTagSpellings`, the contact service's tag
  adds); the job port
  `ContactTagJobPort` the contact service implements
- `contact-tag.repository.ts` — the rows, locks, the add lock (`CONTACT_TAG` quota lock — the create's, and the
  contact tag adds' spelling read) and count, the running-job check, the counts, the spellings, the in-use reads
  over automations and segments and the joining of stored spellings (`mergeStoredSpellings`)
- `contact-tag.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` — the bodies and the `contact_tag` object;
  the name is the contact sub-domain's `contactTagNameSchema` (`contact.dto.ts`), the one rule every typed tag name
  goes through
- `__tests__/unit/` — the validator and the repository against the database;
  `__tests__/integration/` — the create and routes 2–5 with their jobs run

## Key invariants

- **One tag per name in any case, case kept** (9-D2, L-D42): "VIP" and "vip" are one tag, spelled as it was first
  given. The create refuses another case (`409 contact_tag_name_taken` on `name`); a rename into another tag's name in
  any case merges into it, a new case of its own name stays a rename (9-D6); the contact sub-domain's tag adds store
  the account's spelling ("vip" → "VIP", 9-D5), read under the create's add lock, so two saves at once of a new name
  in two cases store one spelling (fix-lane-three-and-five-edge-cases CT1, D11); a remove matches ignoring case
  (CT2, D12). The code holds the rule in this release; the contract migration that
  adds a `lower(name)` index stops first on any account holding clashing names (feat-launch-ui-api-gaps D45, DS-2).
- **One tag per name in either Unicode form** (fix-audience-tags-notes-and-filters TG1, D4, D5, bug 9): a typed name is
  saved composed (NFC), and the catalog's compares — the taken and clash checks, the spelling and
  held-spelling reads — go through one SQL fold (`foldedName`: composed, lower case), so a name stored earlier in the
  other form is reused, never doubled. The list's on-demand insert folds the case only; `used_by` and the
  in-use warnings compare composed too, case apart. A rename to the composed form of a tag's own name is a plain rename.
- **Pairs saved before that are joined, once, at the deploy** (Round 5 bug 9, migration
  `20261224120000_app_contact_tags_one_spelling.sql`, which replaces D5's "leave them"): per account, every spelling of
  one word (the same fold, `app.fn_contact_tag_key`) with a name that is not composed becomes one tag — the oldest
  row's id and colour, its name composed (kept as it is when composing takes it past 50 characters); each contact holds
  it once; the count is the live holders and the pending deltas of the word go; segments' and broadcasts' `tags`
  conditions name it. No tag event is written. Two composed names that differ only in case stay (DS-2), and so do names
  that differ in spaces; a tag a job is changing now waits for the next run. The release before can save another pair
  until its last pod is gone, so the every-minute tag-count fold runs the same function
  (`mergeStoredSpellings`) for each organization with a pending count change; until then both rows are listed.
- **A typed name is checked, never cut** (fix-lane-three-and-five-edge-cases CT3, CT4, D17, D18): the create, the
  rename and the contact sub-domain's tag adds take a name of 1–50 characters once a comma becomes a space, every run
  of white space one space (fix-lane-nine-edge-cases C4, fix-tag-inner-spaces TS1 — bug 56: `sale  2026` is `sale 2026`, so it answers `409
  contact_tag_name_taken` where that name is taken) and the ends are trimmed; a longer name, or one of only spaces and
  invisible characters (Lane 1's `isBlankText`, through `trimmedString`), answers `400` at the field with "Write a tag
  name of 1 to 50 characters" and nothing is saved. A look-alike her contacts hold from before the one-space rule still
  gets its row on demand (`isStorableContactTagName`, the `chk_contact_tags_name` rule — fix-tag-inner-spaces D5), so
  the owners see it and merge it (D13). Every rename, merge or delete reads its name as
  stored: the job is marked `isTagRoute` (its queued input and its row's `selection`, carried by the resume duty), so
  its filter matches `tags` as stored (`tagsAsStored`) and its removal compares the name itself, any case, never by
  its key — deleting `sale 2026` never strips a held `sale  2026` (no `removed` event for it), and a look-alike's
  rename, merge or delete never touches the holders of `sale 2026`. A job queued before the marker counts as one when
  its tag is a look-alike (`isContactTagLookAlike`).
- **Every tag is listed** (9-D4): the list reads the account's rows left-joined to the counts, so a tag no contact
  holds shows with 0 (last), and a created tag shows at once.
- **No `tag_added` from a rename or merge** (CG1): the `rename_tag` piece writes no tag events; a delete's `remove_tag`
  writes `removed` events as the bulk remove does.
- **One change per tag at a time** (CG7): a `running` job row on the name whose last piece is under 10 minutes old
  answers `409 contact_tag_change_running`. Tag jobs always write their row (L-D41).
- **A merge source's row** goes in the commit of its job's last piece; until then it lists with its falling count.
- **RLS:** the organization policy only.
