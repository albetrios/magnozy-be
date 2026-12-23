# Brief — Audience tags, notes and filters: QA round 5 bugs 7 to 15

## What changes

- **Bug 7 (tag rename, merge, delete).** Manage tags names every saved group that uses the tag before a rename, merge or delete is saved, and the done message of a rename or merge names them again. The groups themselves are not rewritten.
- **Bug 8 (private note).** A note save says which version of the note it started from. When someone else changed the note meanwhile, nothing is overwritten: the page says "This note was changed in another tab" and keeps the typed text.
- **Bug 9 (one tag, two hidden spellings).** A tag is written and compared in one standard Unicode form, so "café", "naïve" or "ज़रूरी" is one tag however it was typed, on the website, through an automation and in every filter.
- **Bug 10 ("Sent a message").** The filter reads the person's last direct message (DM, story reply, button tap), not a comment. "Any engagement" keeps reading everything, and a group saved from it reopens as "Any engagement".
- **Bug 11 ("Commented" on one post).** Every comment on the post counts, answered by an automation or not, with or without a live comment automation.
- **Bug 12 ("Source automation, Any automation").** The rule keeps only people who came in through some automation, and it can be saved as a group.
- **Bug 13 (two groups with the same rules).** The group picked stays picked: its name, check mark, Rename and Delete are its own.
- **Bug 14 ("|" in a tag, CSV export).** A tag that holds "|" stays one tag in the export file, tags saved before the fix included.
- **Bug 15 (emoji avatar).** A name that starts with an emoji shows the whole emoji in the round avatar, never a broken sign, wherever the app draws a letter avatar.

## Why

The owner's saved groups, broadcasts, notes and exports must hold what the screen says. Today a tag rename can send a broadcast to people the owner left out (bug 7) and a second tab can erase a teammate's note (bug 8).

## Affected screens, entities and routes

- Screens: Audience list, its filter, group menu and Manage tags; the contact page; letter avatars across the app (bug 15)
- Entities: none added; contact, contact tag, segment, Instagram comment are read
- Routes: the audience condition tree (contacts list, segments, broadcasts), the contact and contact-tag writes, the contact export; no route added or removed

## Rules

- Bug 7: rename, merge and delete of a tag nobody uses stay one click; automations that add the tag keep working; saved groups keep their own rules.
- Bug 8: one person typing alone still saves by itself; a tag, a property or an inbound message that moved the contact is not a note conflict; closing the drawer mid-typing still saves.
- Bug 9: different words stay different tags; case still folds; a tag stored before the fix in the other form is still found by the filter and reused, never doubled.
- Bug 10: "Any engagement", "Commented" and the other rules stay as they are; groups saved before the fix still open and hold the same people.
- Bug 11: "Commented, any post" stays the same; a deleted or hidden comment counts as today; the broadcast count equals the list.
- Bug 12: a picked automation works as before; other rules in the same filter are kept.
- Bug 13: a filter that matches a saved group still shows that group; broadcasts keep the group they chose.
- Bug 14: normal tags still come out joined with "|" in one cell; Hindi, Arabic and emoji tags as they are; formula-like values stay defused.
- Bug 15: normal, Hindi and Arabic names keep their first letter; a profile photo still covers the letter.
- Nothing outside these nine bugs changes.

## Acceptance criteria

- [ ] Bug 7: Manage tags names the group before a rename is saved and before a merge, the delete box names it, and the rename and merge done messages name it again.
- [ ] Bug 8: the second tab's save is refused with "This note was changed in another tab", its text stays in the box, and the first note is still stored.
- [ ] Bug 9: "café lover", "naïve fan" and "ज़रूरी" in both forms are one tag on the person, in Manage tags, in the filter (either form finds the same people), in the export and through an automation.
- [ ] Bug 10: with 3 DM senders and 1 commenter, "Sent a message, Today" holds the 3; story replies and button taps count; a saved group and a broadcast to it hold the same; "Any engagement" reopens as itself.
- [ ] Bug 11: "Commented" on a post lists a person whose words matched nothing, and one who commented with no comment automation live; the saved group's count matches.
- [ ] Bug 12: "Source, Any automation" drops the people with no source, saves as a group, reopens, and is kept beside a Tags rule.
- [ ] Bug 13: with two groups of the same rules, the picked one is on the button, holds the check mark, and is the one renamed or deleted.
- [ ] Bug 14: "red|blue" and an older "vip|gold" export as one tag each; the file's tags match the contact page.
- [ ] Bug 15: "🌷 Anaya", "🌸 Priya 🌸" and "🌼 Meera" show a whole sign in the list and on the page.

## Out of scope

Bugs of the other batches; rewriting saved groups on a tag rename; merging the two rows of a tag that was already stored in both forms (Manage tags merges them); the server's tag warning for scheduled broadcasts.
