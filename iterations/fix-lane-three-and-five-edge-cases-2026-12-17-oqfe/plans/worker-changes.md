# Worker changes — fix-lane-three-and-five-edge-cases-2026-12-17-oqfe

No piece of background work is added or removed. One changes:

| Background work | When | On failure | Who is told | Before → after | Source | Built |
| --- | --- | --- | --- | --- | --- | --- |
| Automation run matching (comment / message keyword triggers) | on every incoming comment and message, as today | as today | nobody, as today | emoji-only exact keywords never fired and é typed two ways did not match → both match (NFC, symbols kept) | [BRIEF 3–4](../intake-files/BRIEF.md) · AU2–AU3 | as planned (`foldForMatch`, the exact-match trims, D28; U+FE0F folded, D35) — R2 `64954e3`, `191a7cb` |
