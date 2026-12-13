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
  per account and name in any case (`idx_contact_tags_account_name_lower`, 9-D2 — the older exact-name index stays
  until its contract migration); the public-id, name (trimmed, no comma, 1–50, case kept — L-D42) and colour checks;
  RLS
- `contact-tag.constants.ts` — the ten colours (CG9), the default `gray`, the running-job window (10 minutes, L-D41),
  the merge cap (20), the audit resource; the create's cap is the list's `CONTACT_TAG_LIST_MAX_COUNT` (1,000, 9-D7)
- `contact-tag.routes.ts` / `.controller.ts` — the create and routes 3–5 (`/api/v1/app/contact-tags`): `POST /`
  (9-R1, `X-Idempotency-Key`), `PATCH /{contact_tag_id}`, `POST /merge` (`X-Idempotency-Key`), `DELETE
  /{contact_tag_id}` (`204`), all `contact:update`; the audit entries (`app.contact_tag.*`, public ids only — never a
  name)
- `contact-tag.service.ts` — the list's on-demand rows (`describeTagCounts`), create, rename / recolour, merge,
  delete, the account's spelling of a name (`resolveTagSpellings`, the contact service's tag adds); the job port
  `ContactTagJobPort` the contact service implements
- `contact-tag.repository.ts` — the rows, locks, the create's add lock (`CONTACT_TAG` quota lock) and count, the
  running-job check, the counts, the spellings and the in-use reads over automations and segments
- `contact-tag.dto.ts` / `.validator.ts` / `.serializer.ts` / `.types.ts` — the bodies and the `contact_tag` object
- `__tests__/unit/` — the validator, the repository and the migration's clash check against the database;
  `__tests__/integration/` — the create and routes 2–5 with their jobs run

## Key invariants

- **One tag per name in any case, case kept** (9-D2, L-D42): "VIP" and "vip" are one tag, spelled as it was first
  given. The create refuses another case (`409 contact_tag_name_taken` on `name`); a rename into another tag's name in
  any case merges into it, a new case of its own name stays a rename (9-D6); the contact sub-domain's tag adds store
  the account's spelling ("vip" → "VIP", 9-D5). The migration `20261213100900` stopped on accounts that held clashing
  names.
- **Every tag is listed** (9-D4): the list reads the account's rows left-joined to the counts, so a tag no contact
  holds shows with 0 (last), and a created tag shows at once.
- **No `tag_added` from a rename or merge** (CG1): the `rename_tag` piece writes no tag events; a delete's `remove_tag`
  writes `removed` events as the bulk remove does.
- **One change per tag at a time** (CG7): a `running` job row on the name whose last piece is under 10 minutes old
  answers `409 contact_tag_change_running`. Tag jobs always write their row (L-D41).
- **A merge source's row** goes in the commit of its job's last piece; until then it lists with its falling count.
- **RLS:** the organization policy only.
