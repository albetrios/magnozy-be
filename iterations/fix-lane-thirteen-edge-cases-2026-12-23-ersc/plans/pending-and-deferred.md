# Pending and deferred — fix-lane-thirteen-edge-cases-2026-12-23-ersc

## Deferred work

None: every ROUTE row is built.

## Not in this lane

- **Bug 4 (AU-T4), High — "your next post" can lock onto a later post.** On the page's Lane 13, not on this session's
  list ([D6](decisions.md)); reported to the owner.

## Observations for a later iteration

- **A message removed while it is being sent, or a list near ten messages ([D23](decisions.md)).** Those people are read
  by position, as before this iteration. An id on every list message would remove both limits.
- **A text with a picture after a removed message ([D23](decisions.md)).** Whoever waited for the removed one gets the
  next text without its picture; everyone else gets both.
- **The owner's username in Instagram's answer ([D9](decisions.md)).** Read from Meta's documentation of the field, not
  yet seen on a real account; an answer that names no owner counts as the account's own.
- **A shared post Instagram sends without its id.** The older `share` attachment can carry only a link; whose post it is
  cannot be told, so it starts no "your post" automation (before, any share did). Worth one check on a real account.
- **An account renamed on Instagram and not refreshed here yet ([D9](decisions.md)).** Its first share of a post not
  stored is read as another account's until the profile refresh.

## Deploy steps

None: no migration, no environment variable. magnozy-be goes first; the website reads both new fields as optional.
