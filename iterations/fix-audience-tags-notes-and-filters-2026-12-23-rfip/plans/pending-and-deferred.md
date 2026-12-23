# Pending and deferred — fix-audience-tags-notes-and-filters

## Deferred work

None: every ROUTE row is done.

## Observations for a later iteration (not fixed here)

- **A tag already stored in both forms as two rows** stays two until Manage tags merges them ([D5](decisions.md)).
- **A tag that writes the same letter in two forms inside one name**, stored before this fix, is found only by the same mixed text.
- **Comments on a boosted post's ad** are kept under the ad's own post id, so "Commented" on the post does not hold them ([D14](decisions.md)); it needs the original post stored with the comment.
- **The tag warning of a rename or merge** does not name a scheduled broadcast that holds the tag in its own audience.
- **No timing on a large account** for "Commented" on one post: each contact takes two index reads (EXPLAIN checked on the test database).

## Deploy steps

The server first, then the website: the website sends the two new conditions (C1, C2), which an older server refuses with 400.
