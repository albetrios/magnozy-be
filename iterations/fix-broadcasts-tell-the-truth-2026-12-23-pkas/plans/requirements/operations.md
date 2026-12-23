# Operations requirements — fix-broadcasts-tell-the-truth-2026-12-23-pkas

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `operations.edit-never-loses` | CHANGED | An edit replaces a scheduled broadcast in one step, or changes nothing | [edit-keeps-the-broadcast](../features/edit-keeps-the-broadcast/story.md) |
| `operations.started-is-not-replaced` | CHANGED | A broadcast that started cannot be stopped or replaced by an edit | [edit-keeps-the-broadcast](../features/edit-keeps-the-broadcast/story.md) |
| `operations.sent-one-rule` | CHANGED | A person whose message had no clear answer counts in sent, and as not confirmed | [true-report-numbers](../features/true-report-numbers/story.md) |
| `operations.taps-per-person` | CHANGED | Tapped counts each person once, tracked links included | [true-report-numbers](../features/true-report-numbers/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `operations.edit-never-loses` | the old one was cancelled first and could be lost | an edit replaces a scheduled broadcast in one step, or changes nothing | D8, D9 |
| `operations.started-is-not-replaced` | any edit stopped it | a broadcast that started cannot be stopped or replaced by an edit | D10, D11 |
| `operations.sent-one-rule` | counted in no number | a person whose message had no clear answer counts in sent, and as not confirmed | D14, D15 |
| `operations.taps-per-person` | every tap counted, link openings did not | tapped counts each person once, tracked links included | D15, D16 |
