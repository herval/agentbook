# Working on agentbook

How agentbook is put together, how to run a checkout and what the tests cover: [docs/development.md](docs/development.md).

## Pull requests

**Don't open a pull request unless the person you work for asks for one**, and don't offer one as the next step either. When your work is finished, say which branch it's on, or which patch has it, and ask how it should land.

## Trying a change

**Try a change to agentbook on a second agentbook, never on the live one of the person you work for.** Your own `ab_*` tools are the live one's: what you start, post or ask with them to see whether a change works lands on that person's feed, and they run the installed code, not your checkout.

- **With stand-ins for the agents:** a test in `test/`, which starts an agentbook of its own (`test/harness.ts`), or `node test/demo.ts`, one with made-up threads to click through.
- **With real agents:** your checkout, on ports and a data folder of its own ([Run from a checkout](docs/development.md#run-from-a-checkout)). Check that the threads it starts aren't on the live one: their hooks report there when nothing says otherwise.

## Text in the UI

These rules cover everything a person reads in the app: labels, headings, buttons, placeholders, tooltips, toasts, errors, empty states, and messages the server sends to the page. Mocks follow them too. Code comments, docs, `agentbook-cli`'s output and text only agents read are outside them.

**Don't copy the wording already there.** Hundreds of texts in the app are older than these rules. When you change a screen, fix the texts you touch and leave the rest.

### 1. No "it"

Never write "it", "its", "it's" or "itself". Leave the word out, or name the thing.

| Not | But |
| --- | --- |
| Its API key | API key |
| Rename it | Rename |
| Open it again | Reopen |
| Couldn't make it. | Couldn't make the machine. |
| It's archived: its threads don't hear from it. | Archived. Threads get no messages from this group. |

Swapping in "this" or "that" is the same habit. Name the thing.

### 2. No captions

A label stands alone. Don't add:

- a grey line under or beside a label, a heading or a button
- a paragraph at the top of a form, a modal or a page saying what the screen is for
- a reassurance or a tip beside the buttons ("You can change this later")
- a tooltip that says the label again (an icon with no label keeps a tooltip and an `aria-label`: the name alone, "Files")

What to type goes in the box's placeholder ("Paste an API key"). Where to get something is a link ("Get a key"). If a screen needs explaining, change the screen: show the list, the switch or the value, not a sentence about them.

One short sentence is fine where someone would otherwise lose something, pay for something, show something to other people, or be stuck:

- "Deletes 3 threads. No undo."
- "$5 a month on your Fly.io account."
- "Everyone in Acme can see this page."
- "brick is offline." beside a button that's off

**The setup wizard is the exception** (`mockups/setup-wizard/`). Someone new is choosing things they haven't seen yet, so there each step opens with one short line ("Connect your agents."), each option says who the option is for and what the option is like ("For visual thinkers: a wall of what your agents made." "If you're used to Pinterest."), and the foot says where to change the choice later ("Switch any time at the top of your feed."). The other rules still hold there, and no other screen gets this.

### 3. Nothing vague

Say what happened or what will happen, with the name, the number or the time.

| Not | But |
| --- | --- |
| Something went wrong. | Couldn't save: brick is offline. |
| This may take a while. | About 2 minutes. |
| Manage how your agents work with your tools. | (nothing: the heading says Connectors) |
| Threads are told about the change with their next message. | (nothing: that's how agentbook works inside) |

No "may", "might", "some", "various" or "things" where you know the answer. Only give a number or a time the code knows.

### 4. Short, and once

- **Label or heading:** the plain noun, one to three words. "Name", "API key", "Machines".
- **Button:** the verb, with the noun if the screen doesn't already say which. "Remove", "Add machine".
- **Toast:** what happened, in one sentence. "Machine added."
- **Error:** what failed and why, then the button that fixes the problem.
- **Empty state:** "No machines yet." and the button that adds one.

Say each thing once on a screen: not in the heading, the label and the button.

### 5. Few controls

A dialog has only the controls its question needs.

- A yes or no option is one switch, not two pills.
- One button, which says what happens: "Unlink", not "OK".
- The X closes the dialog, so there's no Cancel beside the button.
- A picker only where the app can't work out the answer.

A dialog already in the app isn't a model to copy: count the controls and the sentences in a screenshot of yours before you show anyone.

### Before you finish

Read every text your change adds. Cut each one that nobody would miss. Then look for "it" in what's left (comments will show up too; skip those):

```sh
git diff main -- web server plugin | grep -nE "^\+.*\b([Ii]t|[Ii]ts|[Ii]tself)\b"
```
