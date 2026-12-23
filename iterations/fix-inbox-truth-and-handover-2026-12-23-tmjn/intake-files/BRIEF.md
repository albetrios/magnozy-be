# Brief — The inbox shows what really happened and a chat is never stuck: an owner's phone message, an unsent or edited message, a team photo and a button message all show right, a failed team reply leaves the automation running, and a member made Viewer keeps no chats

Source: iteration 1 of the "Magnozy QA · Round 5 · Inbox, Audience, Broadcasts" page (https://claude.ai/artifact/HXKE1GkxHABhcQavYEEa7r), bugs #1 to #6. Each was read again in the code of the latest `main` (magnozy-be `9bd38f8`, magnozy-fe `57580ae`) before planning: all six are still there.

## What changes

1. **The owner's message from the Instagram app is never thrown away (bug #1).** A copy Instagram sends back (an echo) counts as the team's reply only when it is that reply: the same message id, or, while the id is not known yet, the same words. Any other echo is stored as "Sent from the Instagram app". An echo that cannot be told yet (a reply of that chat is still being sent) is read again a few seconds later, when the reply's id is known.
2. **The chat list follows an unsend and an edit (bug #2).** When the newest message is taken back, the list says "Message removed"; when it is edited, the list shows the new words. Lines saved wrong before are corrected.
3. **A file the team sent shows in the chat (bug #3).** The team's own upload gets the same short-lived viewing link a customer's file gets, in the list of messages; the website reads the chat again right after a file was sent, so the picture shows at once. The answers of the send, the retry and the reaction carry no link, as today: they are kept for replays, and a signed link must not be.
4. **Only a reply Instagram took stops the customer's automation (bug #4).** A reply that failed or was refused changes nothing. A retry that goes through, or a late echo that proves a reply arrived, stops it then.
5. **A member who may no longer answer chats holds none (bug #5).** A role change (also by an ownership transfer) that takes away the right to answer releases the member's chats like a removal does, and a chat cannot be given to a member without that right.
6. **A message with link buttons keeps its words in the inbox (bug #6).** The text of a button message a broadcast or an automation sends is saved with it, so the chat and the list show it.

## Why

A team that cannot see what the customer was told gives wrong answers; a taken-back secret must not stay readable; and a customer must not wait for an answer because a reply failed or a teammate changed roles.

## Affected screens, entities and routes

- Screens: inbox (the chat list line; the chat after a file was sent). Every other change shows through the existing screens.
- Entities: instagram conversation, instagram conversation message, membership, automation run.
- Routes: none is added, removed or renamed. Changed answers: the conversation object (`last_message.is_unsent`, new), `GET …/conversations/{instagram_conversation_id}/messages` (file links), `POST …/messages` and `…/retry` (when the automation stops), `PATCH …/conversations/{instagram_conversation_id}` and `POST …/take` (who may hold a chat), `PATCH /tenancy/organization/memberships/{membership_id}` and the ownership transfer (chats released).

## Rules

- Reuse before create: the echo matching, the newest-message rule, the file links, the hand-over port, the membership leave port and the button text helper that exist today are corrected, not copied.
- A team reply is never shown twice; a photo with a text stays one message; a reply whose copy comes back before the send answer is still marked sent.
- An older message taken back or edited does not change the list line.
- Another team's file never gets a link; an unsent message shows no file.
- A failed reply can still be sent again only once; no double message to the customer.
- Editor to Admin and back keeps the chats; removal and leaving still release them; a suspended member's chats stay (as decided before).
- Row-level security, permissions, idempotency and the lock order stay as they are. Message text never reaches a log.

## Acceptance criteria

- [ ] A teammate sends a photo, then the owner writes from the Instagram app 20 seconds later: both show, the owner's once, as "Sent from the Instagram app" (bug #1).
- [ ] While Instagram is slow to take a team reply, the owner's message from the phone shows, and the team reply shows once, with no copy from the Instagram app (bug #1).
- [ ] The newest message is unsent: the list says "Message removed"; it is edited: the list shows the new words; without a reload, and after one (bug #2).
- [ ] An older message unsent or edited leaves the list line as it is (bug #2).
- [ ] A photo the team sent shows in the chat right after the send and after a reload; another team's file and an unsent message give no link (bug #3).
- [ ] A team reply that fails or is refused leaves the customer's automation running: her next tap gets the answer (bug #4).
- [ ] The failed reply re-sent and taken by Instagram stops the automation then and assigns the chat (bug #4).
- [ ] An Editor holding two chats is made Viewer: both are Unassigned at once and the waiting automation answers go out; made Admin: both stay (bug #5).
- [ ] A chat cannot be assigned to a Viewer (bug #5).
- [ ] A broadcast and an automation message with a text and a link button show the text in the chat and in the list (bug #6).

## Out of scope

- Every other bug of the page (its iterations 2 and 3).
- The words of button messages sent before this change: they were never saved.
- What a suspended member's chats do.
- The unread count after an unsend (the page leaves it out on purpose).
