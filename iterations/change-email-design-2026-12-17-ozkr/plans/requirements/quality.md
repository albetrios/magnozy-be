# Quality

- `quality.translated-copy` — every new copy line is a `mail:` key in `en` and `es`.
- `quality.escaping` — every untrusted value stays HTML-escaped; a non-`http(s)` action URL is dropped.
- `quality.email-client-safe` — table layout, inline styles, 600 px width with a mobile breakpoint, hidden preheader, `color-scheme` meta, no required external request.
- `quality.email-snapshots` — a snapshot test covers each of E1–E10.
- `quality.email-screenshots` — a desktop and a mobile screenshot of each of E1–E10 is kept with the iteration.

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `quality.email-snapshots` | snapshots for the sign-in code and invitation only | snapshots for E1–E10 | BRIEF › Acceptance |
