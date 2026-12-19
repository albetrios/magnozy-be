# Worker changes — fix-lane-seven-edge-cases-2026-12-19-lsvq

No piece of background work is added or removed. These change:

| Background work | When | On failure | Who is told | Before → after | Source | Built |
| --- | --- | --- | --- | --- | --- | --- |
| Automation run: the comment gate | on each comment event, as today | as today | nobody, as today | any keyword comment cleared the opt-out → only one written after her STOP; an older one is passed over as `opted_out` | [BRIEF 1](../intake-files/BRIEF.md) · NA1 | `commentGate` compares `occurredAt` with `opted_out_at` ([AS-BUILT R2](../AS-BUILT.md)) |
| Instagram past-comment read (go-live read, "Answer missed comments") | on go-live and on the route, as today | as today | as today | re-checked only comments whose logs were all `nothing_matched` → also a comment with no log whose own event was `processed` | [BRIEF 2](../intake-files/BRIEF.md) · NA2 | `saveRecheckEvents` also hands in an unlogged comment whose event is `processed` ([AS-BUILT R3](../AS-BUILT.md)) |
| Instagram webhook intake | on each event, as today | as today | nobody, as today | a re-check event added one to `comment_count` → it adds nothing | [BRIEF 3](../intake-files/BRIEF.md) · NA3 | intake passes `isRecheck` from the key's marker; the contact skips the count ([AS-BUILT R4](../AS-BUILT.md)) |
| Automation run: the email answer | on her answer, as today | as today | nobody, as today | a malformed domain was saved → refused and asked again | [BRIEF 8](../intake-files/BRIEF.md) · CE1 | `normalizeContactEmail` in the run's email answer ([AS-BUILT R1](../AS-BUILT.md)) |
