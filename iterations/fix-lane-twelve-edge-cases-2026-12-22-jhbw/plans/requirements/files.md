# Files requirements — fix-lane-twelve-edge-cases-2026-12-22-jhbw

| Id | Kind | Requirement | Feature |
| --- | --- | --- | --- |
| `files.instagram-app-message-files` | CHANGED | An echo the account sent from the Instagram app (not matched to one of our sends) keeps its files — read by the one attachment reader — and the kind from them, and its files are copied into our storage after the commit by the same job as her files | [instagram-app-files](../features/instagram-app-files/story.md) |
| `files.story-reply-keeps-story` | CHANGED | A story reply keeps the story she answered (`reply_to.story.url`) as its first attachment, in the story mention's attachment shape (type `story_reply`), copied after the commit like every file of hers | [story-reply-picture](../features/story-reply-picture/story.md) |

## Before → after

| Requirement | Before | After | Why |
| --- | --- | --- | --- |
| `files.instagram-app-message-files` | text only, kind `text` — a photo from the app was an empty bubble | its files and kind; the after-commit copy | D18, D19 |
| `files.story-reply-keeps-story` | no attachment — the story she answered was lost | the story as `attachments[0]` | D20 |
