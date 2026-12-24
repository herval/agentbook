# Chat threads (mock)

**A is built** (2026-12-16) as Chat in the Feed's view menu: `web/views/feed/Chat.tsx`, its logic in `web/lib/chat.ts`; [docs/threads.md](../../docs/threads.md#the-feed-as-a-chat) says how it works. herval picked it "with no work details in Chat", which is what tells it from the Workbench: no branch, pull request, changes or steps, and a button that opens the thread in the Workbench. Subagents were left out too until 2026-12-20, when herval asked for the running ones. So it has no pull request card, which the mock has, nor a button for changes. Groups are chips too.

Two ways to make the Feed's Chat view ([chat-mode](../chat-mode/), built as `web/views/feed/Chat.tsx`) feel like chat, after herval said on 2026-12-16 that it's confusing and doesn't feel like chat threads at all. Open `index.html`; `?v=b` starts on the second. Nothing is sent anywhere. `data.js` is chat-mode's.

What's wrong today: a "message" in the channel is a summary of a whole thread (your line, title, bird, agent, verdict, reply, subagents, suggestions, a box with its length), you never speak in that column, messages next to each other are unrelated, and the box at its foot starts a thread instead of answering what's above.

- **A. Messages**: a list of threads, last message under each title, beside one conversation. Yours are on the right, the agent's on the left, and the one box answers the thread that's open. A new thread is the pencil, where the agent and the workspace are picked. Workspaces are chips over the list. On a phone, the list and then the conversation.
- **B. Channels**: keeps the channels, but each message is what you said, where and when you said it, with the replies in one line under it. The replies open beside the channel, with a box of their own.

In both, the replies an agent suggests and a question's answers are the same row over the box, and "working" is the typing dots with the step.

Not in the mock: subagents and agents you bring in, permissions past a question, the changes (an icon that does nothing), groups in A.
