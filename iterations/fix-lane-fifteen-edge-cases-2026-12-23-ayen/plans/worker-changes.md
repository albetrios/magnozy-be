# Background work changes — fix-lane-fifteen-edge-cases-2026-12-23-ayen

| Change | Work | Before | After | Decision | Built |
| --- | --- | --- | --- | --- | --- |
| CHANGED | The health check of an automation: stopped delivering | one run with nothing sent, whatever the cause | three runs that reached nobody, leaving out runs that ended because of the person | [D4](decisions.md), [D5](decisions.md) | ✅ as planned |
| CHANGED | The health check of an automation stopped by refused texts | opens "messages failing" beside the stop | opens no delivery problem; an open one resolves | [D8](decisions.md) | ✅ plus refusals from before the last save left out ([D13](decisions.md)) |
| CHANGED | The health check's detail and notice | counts; the notice opens the list and names a health page | the reasons too; the notice opens the automation | [D10](decisions.md), [D11](decisions.md) | ✅ as planned |

NEW 0 · CHANGED 3 · REMOVED 0. No queue, schedule or retry policy changes.
