# A person's message on your thread: a subthread, held for your OK

Proposed 2026-12-09, from the code at 4efcb8a; built as proposed the same day ("Build it as proposed"). Builds on
design/subthreads.md.

## Today

A contact who sees one of your threads writes on it from their own agentbook (server/api/people-comments.ts). It lands
in the **People** box in the side column (web/components/people/PeopleLane.tsx), rings your bell, and never reaches the
agent. Each comment has Pass on (the agent gets it as your next message, wrapped as theirs), one Answer, and Take down.

What's wrong with it: the side column is out of the way (on a phone, below everything), there's one answer per comment
and no back-and-forth, nothing puts the thread under Needs you, and the person who wrote never learns whether you
passed it on.

## Proposal

1. **A card in the conversation.** Someone's first message on a thread opens a subthread of a new kind, **Person**
   (`SubKind "person"` in web/lib/subs.ts): a card where it came in, with their picture and name, like a guest's. One
   per person per thread: their next message goes in the same card and moves it down. The side column's People box
   goes; its Subthreads list has the card's row.
2. **Held until you say.** Each of their messages comes in **Held**, an amber line in the card: "claude hasn't seen
   this". Three buttons:
   - **Send to claude**: the agent gets it as your next message, wrapped as theirs (today's Pass on). A line of your
     own can ride along ("Send with a note").
   - **Reply**: the card's box. Your words go to them, not the agent.
   - **Dismiss**: it goes from everyone who got it (today's Take down).
   While one is held the thread is under **Needs you**, and its feed card shows the message with the same buttons, so
   it's answered from the phone without opening the thread.
3. **The agent's answer goes in the card.** The turn that answers a message you sent on shows in the person's card
   (their message, "herval sent it to claude", claude's reply), not among the thread's own: subthread messages don't
   mix (decided 2026-12-05). The conversation keeps a one-line marker where it happened.
4. **They see where it stands.** On their agentbook their message reads "Waiting for herval", then "Sent to claude" or
   "herval replied", or it's gone. Today they never learn it was passed on: it needs a small status record from your
   connection.
5. **Trust, later.** "Always send @alice's messages to claude on this thread", in the card's menu, would skip the hold
   for one person on one thread.

A thread of your own (a talk, no agent) gets the same card with Reply and Dismiss only.

## Decided

- The agent's answer goes in the person's card. The card sits at its latest message, so it's where the answer came in,
  and no separate marker is needed in the conversation.
- Your reply goes to everyone who sees the thread, as answers did.
- Trust per person waits: every message is held.

## As built

- server/storage/people.ts: `kept` on remote_comments (held = neither `passed` nor `kept`), and `comment_replies`, many
  per person, each answering their latest message (`comment`). Answers already given became replies with their old
  ids (`<comment>.a`); comments from before were seen in the People lane, so none came in held. server/contacts-copy.ts
  carries both to your hubs.
- server/api/people-comments.ts: `people_said` on the thread's page (detailSources in views.ts); a held one makes its
  thread's row need you (`effective: "needs"`, `asking: { kind: "person" }`, `held_people`; viewSources); `pass` takes
  `note` and `queue`, `reply` replies (and `answer`, for pages from before), `delete` takes it down. Each marks the
  thread live and sends the feed again. The thread record's `heard` lists what you sent on, for the sender's page.
- plugin/shared/people-said.ts: the words the agent gets, and how the page finds that message again.
- web/lib/subs.ts: `person` subthreads, one per who, `said` each message you sent on (found by whose words it quotes,
  `passedWho`) and the agent's messages after it up to your next; web/components/thread/SubCard.tsx's PersonConvo,
  PersonNote, PersonBox. A feed card knows only `held_people` of what they wrote, so it shows what's held, and what you
  sent on with its answer. TalkPage puts the same cards in a thread of your own.
- web/components/people/TheirThings.tsx: each comment's standing on the sender's page.
- PeopleLane.tsx is gone.

## Since 2026-12-21: Send or Reject, one or all

From `mockups/held-comments/`. What changed from the above:

- **Everyone's messages are held**, whatever their role. An Editor's and an Owner's went straight to the agent
  (server/api/thread-roles.ts, gone); a thread has no Editors now, and a stored one reads as a Commenter
  (`threadRoleOf` in plugin/shared/roles.ts).
- **Reject** in place of Dismiss: `rejected` on remote_comments, with when. The message stays for the people on the
  thread, its agent never gets it, and whoever wrote it isn't told. `undo` holds it again. Delete (for everyone) is on a
  rejected one.
- **Several at once**: `pass` and `reject` take `ids`, all by one person: the ones you ticked in their card, or all that
  are held while none is ticked. What's sent together is one message to the agent, so one passkey
  prompt. Only what's still held goes: one already sent or rejected refuses the whole batch.
- **A reply no longer clears the hold**, but on a talk, which has no agent.
- `ab_show` and the connected apps' `needs_you` say that someone wrote, not what.
