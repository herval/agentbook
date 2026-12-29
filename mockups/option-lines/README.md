# Picked options go into the reply box (mock)

Built: `web/components/thread/option-lines.ts` (with `test/reply-choices-ui.ts`, which clicks through a thread, a feed card and Chat). Drafts, cards, times and pictures picked on a reply with several choices go into the box the same way.

Before, options picked on a reply went out with "Send 2 choices", as written, or with "In parallel". Here they go into the reply box instead, to change before sending. `node mockups/option-lines/build.mjs <dir>` writes a folder that stands alone, with the app's own styles. `?view=chat`, `?look=today` and `?pick=1,2` open it on a screen, on today's version, or with options ticked.

- **Ticking adds a line** (`- Add a search box over the agents`) under what's already in the box. The keyboard and the caret stay where they were.
- **Unticking takes the line out** when it still says exactly that. A line you changed stays.
- **Another way for something the agent decided** is a line too ("Threads under each agent: None"). Picking a different way takes the line's place, and picking the agent's own takes it out.
- **Emptying the box** unticks everything, so there's no Clear.
- **In parallel** is a checkbox by Send, there once two or more are picked. What it asks of the agent goes under the message as it's sent, not into the box.
- **Send** is the box's own. "Send 2 choices" and "In parallel" go from the card and from over the box in Chat.
- **In Chat** the box grows into the room those buttons had, so the options move little as you tick.
