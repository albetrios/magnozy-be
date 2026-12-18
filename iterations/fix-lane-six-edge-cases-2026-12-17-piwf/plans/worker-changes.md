# Worker changes — fix-lane-six-edge-cases-2026-12-17-piwf

No piece of background work is added or removed. One changes:

| Background work | When | On failure | Who is told | Before → after | Source |
| --- | --- | --- | --- | --- | --- |
| Automation run: the follow check after a tap on "I'm following" | on each tap, as today | as today | nobody, as today | every "not following" answer sent a new follow ask → past the first ask plus three asks again, no new ask; the run waits for the next tap | [BRIEF 5](../intake-files/BRIEF.md) · RUN1 |

The shared i18next options (I18N1) also apply in the worker process; every worker email path escapes its own HTML, as today.
