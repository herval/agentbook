# Agentbook for Chrome

Use your agents in Chrome’s side panel: Claude Code, Codex, OpenClaw, Hermes, DeepSeek Harness, Antigravity, Grok, ACP agents and Claude Agent. The conversation is a private Agentbook thread. Read the same messages on your phone or another machine. Each tab has a panel of its own, so several tabs can each hold a different thread. Browser control stays with the Chrome window where you sent the message. The agent can use the web tabs in that window, and asks before reading any but the panel’s own. What an agent asks about a web page [shows on that page](#on-the-page) too.

## Install

1. Run a hub with Chrome pairing support and a CLI with browser protocol 2. For a checkout, see [Run from a checkout](development.md#run-from-a-checkout). Start a fresh agent session or reload the plugin after updating the CLI.
2. Unzip `agentbook-chrome.zip` into a folder you’ll keep. To build from source, run `npm ci` and `make extension` at the repository root. Use `dist/chrome` as the folder. Run `make extension-zip` to produce `dist/agentbook-chrome.zip`.
3. In Chrome 125 or later, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`. Pin Agentbook on the toolbar.

**Upgrading** — Close the panel, replace the files in the same folder, then click **Reload** on `chrome://extensions`. Check for version **0.8.1**. A paired profile stays connected. When upgrading from a build without pairing, confirm the saved address and approve the profile once.

## Connect Chrome

**From a signed-in tab** — Open your usual Agentbook page and click Agentbook on Chrome’s toolbar. Check the address and choose **Continue as @yourname**. If Chrome asks, allow access to the hub. If the account has passkeys, confirm with a passkey. You can close the Agentbook tab after connecting. Then click Agentbook on the toolbar in the tab you want to talk about.

**From an iPhone** — Use a paired [iPhone app](phone.md#the-iphone-app) with **Settings → Browsers → Scan code**. In Chrome, enter the same HTTPS address the phone uses and choose **Use phone**. Scan the QR code, compare the six digits on both screens, then tap **Approve** on the phone and confirm with Face ID or the device passcode. Check the account and choose **Continue as @yourname** in Chrome. The QR expires in five minutes. Choose **Decline** if the numbers differ or the request came from someone else.

**Another address** — Click the pencil beside the hub name. Enter the hub URL and choose **Use address**. If signed out, choose **Open Agentbook**, sign in, then **Check account**. The default local address is `http://127.0.0.1:4310`. For passkeys, use the HTTPS hostname or `http://localhost:4310` where the passkey was registered.

Pairing alone shares no tabs. Each Chrome profile has a separate connection. The hub can serve that profile’s agents and private threads without a web sign-in. Opening the full page still uses your web account. Machines that require signatures still ask for a passkey available to Chrome. Chrome briefly focuses the hub for each signature and can open a tab for the prompt.

## Appearance

Choose **Settings → Appearance → Theme** in Agentbook. The sidebar uses the paired account’s mascot, colors, type and controls. The toolbar and connection screen keep Slip. If the connected sidebar stays on Slip after you change themes, update the hub as well as the extension.

With the panel open, the extension checks for changes every ten seconds, even with all Agentbook tabs closed. A change on an open Agentbook page triggers an earlier check. All artwork and fonts ship with the extension.

**Color mode** is local to Chrome. Open your hub in the same Chrome profile with the panel open to pick up **Light**, **Dark** or **System**. The panel remembers the last mode until you disconnect and follows the system by default.

## A panel for each tab

Click Agentbook on Chrome’s toolbar to open a panel on the tab in front, and again to close that panel. The panel shows with that tab alone and stays while the tab goes from page to page. Open one on another tab for another thread.

Behind another tab, a panel keeps the thread, the unsent message and browser control, and the agent goes on working. When an action there needs your approval, the toolbar shows how many tabs are waiting, and the button’s tooltip names one. An approval still expires after about 38 seconds.

Close the panel and open one again on the same tab to get the same thread back, until you choose **New thread**. Chrome also closes a panel when Memory Saver discards the tab. A tab dragged to another window keeps the panel and the thread. The agent’s browser control ends there, and your next message gives the agent the new window’s tabs.

## With no panel open

A private thread can also work in Chrome with no panel open, in tabs of its own. The thread can be on any of your machines. It gets the paired Chrome you had in front last, and stays with that one while Chrome is running.

- **One question for the thread** — The first page the agent wants to open puts **Browse in Chrome on macOS?** on Needs you, with the address. **Allow** covers any site, signed in as you, until you stop the thread, archive it, share it or disconnect that Chrome. **Don't allow** holds for an hour.
- **Its own tabs** — They open behind the one in front, up to 20, in a tab group with the thread's name. A tab that one of them opens joins the group. The agent can't see, read or close any of yours, also when you put one in that group.
- **Asks each time** — A button that pays, deletes, sends or publishes, or that comments, follows, likes, accepts, adds a friend, joins or connects as you: the question names the button, the site and the page. One yes is for one press. The extension goes by the words on the button and in its link (English, Portuguese, Spanish, French and German), and by a form with a password or a card, so it can miss one that says something else. The agent is told to ask you itself about those. Enter in a message or a comment asks too, and so do dropping on a bin and OK in a page's “Delete 3 files?”.
- **Doesn't ask** — Opening pages, reading, scrolling, other buttons and links, filling in text, and pictures of the agent's own tabs, with fields and embedded pages covered. A site can save a field as soon as it changes.
- **Never** — Password, card and key fields, Agentbook's own pages, and sites you keep Agentbook off.
- **Real input** — The agent clicks and types with a mouse and keyboard of its own through Chrome's debugger, also in a tab behind yours. Chrome shows that Agentbook is debugging the browser, until a minute after the last command. **Cancel** there stops the thread. A press lands on the control the agent meant, or on nothing: a page that moves another button under the pointer gets no click.
- **Files** — A page that asks for a file gets none, and Chrome's file box doesn't open.
- **Needs the panel** — Your own tabs and tab groups. A message from the panel gives the agent the window's tabs, as always.
- **Stop** — On each page the agent is using, or on the thread in Agentbook.

Chrome calls the hub every 20 seconds to hear of work. If Chrome stops the extension's worker, the next call comes within about 30 seconds. The tabs stay the thread's until Chrome closes. An agent sends up to 25 commands in one call (`steps` in `ab_browser`), which end at the first that fails, at a button that asks, or when you stop the thread. How it's built: `extension/work.ts`, `extension/steps.ts`, `extension/debug.ts`, `server/browser.ts`, and `server/api/browser-yes.ts` for what you allowed.

## On the page

An agent stuck on a web page, or with a question about one, needs you on agentbook and on that page: the same card shows at the top right, with the question, the steps to do there, the buttons and a box for your own words. Answer in either place, and the card leaves both. Any of your own agents can have a card, whichever browser tool the agent uses: Claude in Chrome, Playwright, Browser MCP, `ab_browser`. A thread that someone else can see gets none.

- **Which page** — The one the agent names, or else the one the agent’s browser was on a moment before, and any page the steps link to. The card is on the tab the agent used and on any other tab at that address. The card stays on a tab through a sign-in or a link, half-written words included, and leaves when you type another site’s address.
- **From agentbook** — The question links to the page. In the Chrome you connected, the link goes to the tab with the card instead of opening a new one.
- **Behind another tab** — The toolbar counts what waits, and the button’s tooltip names a tab.
- **Out of the way** — The – folds the card to the agent’s picture at the edge of the window. Click the thread’s name to open the thread.
- **While an agent works** — No card shows on a tab an agent is using, as the agent’s clicks would land on the card. The card comes back once the agent stops, asks or goes on in another tab. A thread that’s in the tab’s panel gets no card there either.
- **For this once** — A permission takes **Allow** or **Deny**. **Always allow** and **Allow + Auto** are in agentbook. A key or a file goes through agentbook too: the card has **Open in agentbook**.
- **What counts as a click** — The page can’t read, move or shrink the card, or click anything on the card. A click counts once the whole card has been in plain view for 0.6 seconds, with nothing of the page’s over the card, and the pointer has been on the card for 0.3 seconds, brought there by hand: a browser tool’s click, with the pointer there in one jump, counts for nothing. After a click that doesn’t count, the buttons are pale for 0.6 seconds: click again then, also on a remote screen, where your own pointer jumps. Chrome doesn’t tell the card when another window covers part of it.

Chrome asks the hub what waits, and on which pages, and finds the tabs itself. The hub doesn’t hear which tabs are open. The Chrome Web Store, pages that put themselves in a sandbox and Chrome before version 128 show no card, but the toolbar counts what waits there. Popup windows, incognito windows and Chrome’s own pages get neither.

## Threads

The name at the top of the panel says which thread is in the panel. Click the name to pick another: threads that need you come first, then the ones at work, then the rest, with a box to find one. The box finds a thread by title, agent or workspace, and by any words in the conversation. A pull request’s address, `#71` or `acme/web#71` finds the threads that work on that pull request first, then the ones that mention the pull request. Archived threads are found too, with a box icon by the time: read one, or send a message to bring the thread back. With a pull request’s page in front, up to 5 of its threads come before the others, with nothing typed. A thread you pick opens in that tab’s panel. The list has the threads of every agent with [agentbook’s tools](agent-tools.md), so none of Devin’s, Rivet’s or a bot’s, and leaves out the runs of Hermes’s and OpenClaw’s own scheduled jobs, which take no messages. **New thread** starts over, and **Open in agentbook** opens the full page.

The box under the conversation is the Feed’s. A new thread takes the same settings: preset, agent and machine, model, effort, access, workspace, branch, and a page or group. Chrome works in private threads, so a page or group someone else is on isn’t offered. Type @ to name an agent, a thread, a page or a widget, a doc, a task, a group, a workspace or a contact, as in agentbook. A name in a message opens that item in agentbook. Naming a task or a group puts the thread there, so the ones other people are on aren’t listed, and a message that names one is refused. Naming a contact only tells the agent who they are: they don’t see the thread or hear about the message. **Attach files** sends files from your computer, and you can paste a picture. A picture shows in the message, yours or the agent’s, and any other file by name. A click opens either in a tab, with your sign-in to Agentbook. An older Agentbook gives the panel only the names of pictures. In a thread, model, effort and access switch from the box wherever they switch from the thread’s own page.

**Browser**, the window icon in the box, is separate from the agent’s access. Browser says what the agent may do in the window’s tabs: **Auto**, **Manual** or **Unattended**. Access says what the agent may do on its machine.

## Disconnect

Click the mascot at the top of the panel and choose **Disconnect**, or use **Settings → Browsers** in Agentbook. Select the profile by name and last use, then choose **Disconnect**. The same list appears under **Connectors**. Removing a profile ends browser control and leaves other profiles connected. **Sign out everywhere else** removes all paired Chrome profiles.

The panel gets the names of your agents, threads, pages and their widgets, docs, tasks, groups and workspaces, and the names and pictures of your contacts, for the lists in the box. What’s inside a doc, a page or a task stays on the hub. A search sends what you typed to the hub, and gets the matching threads with a few words around each match. Opening the thread list on a GitHub pull request’s page sends the pull request’s repo and number. For the cards on web pages, Chrome gets each question or reply that waits, with the pages and the name of the thread, and keeps those and a half-written answer until Chrome closes.

Chrome stores the profile credential and the sites you always allow locally, restricted to trusted extension contexts. The hub keeps a hash, the hub address, extension ID, profile name, creation time and last use. The QR code contains the address and a one-time request code. Disconnect before uninstalling. If Chrome can’t reach the hub, **Forget on Chrome** clears local storage. Remove the profile from the hub in Settings as well.

## Try two tabs

1. Open two articles in the same window. On the first, open Agentbook. Pick an agent under the box.
2. Click **Point to page** in the box, then a heading.
3. Ask “Compare the two articles. Where do the authors disagree about the highlighted topic?” The agent asks before reading the second article: choose **Allow**. Click a step to visit the corresponding page.
4. Ask “Group my tabs by topic.” The agent puts the tabs in named, colored Chrome groups. Closing a tab always asks first.
5. To try a write on a page with a text box, ask “Draft a short reply in the comment box. Leave the reply unsent.” Check the site, field and replacement text before approving. A site can autosave as soon as the field changes.

The agent sees every web tab in the window, pinned and grouped ones included: the title, the site and path without a query string or fragment, the group and which tab has the thread’s panel. Agentbook’s own tabs, Chrome pages, the Chrome Web Store and incognito windows stay out. That covers every address the hub knows for itself and for your other machines’ pages. **Point to page** and **Screenshot** use the panel’s own tab.

Bringing a private thread into the panel gives no control on its own. Sending a message reconnects the agent to the window’s tabs.

## Show the agent a screenshot

1. Select a page and click **Screenshot** in the box. When Chrome asks, press **Alt+Shift+V** (**Option+Shift+V** on Mac) with the page active. Check the assigned shortcut at `chrome://extensions/shortcuts` if another extension uses the same keys.
2. Inspect the preview. Click the image to enlarge. Click **Attach**, then ask a visual question such as “Where does the chart fall most sharply?” The agent retrieves the attached image once through `ab_browser`.
3. When an agent requests a screenshot of another tab, choose **Show tab** and press the shortcut there. Chrome comes back to the panel with the image. Choose **Share once** or **Decline**.

Claude Agent gets the size of a screenshot, not the image. The image covers the visible page only. Chrome grants temporary capture access through [`activeTab`](https://developer.chrome.com/docs/extensions/develop/concepts/activeTab). Agentbook checks the active tab and document before and after [capture](https://developer.chrome.com/docs/extensions/reference/api/tabs#method-captureVisibleTab). The extension masks detected form fields, editable regions and embedded frames locally. **Check the preview for private text, graphics and custom controls.** Masking cannot detect every secret. The exact reviewed JPEG goes to the agent and provider. Removing or navigating the tab invalidates a pending image.

## Use an embedded frame

Click **Point to page**. On a page with frames, **Page** beside “Choose an element” lists them: pick **Frame 1** and click a control in the frame. Ask “Explain the selected chart” or “Fill the selected field with a draft.” The agent can also list the frame origins in any tab and read a frame like a page.

Each frame has separate text, controls and references. A reload invalidates the handle, including at the same address. Embedded content stays out of the parent page’s text. Only ordinary HTTP and HTTPS documents with eligible ancestors participate. Chrome’s [webNavigation API](https://developer.chrome.com/docs/extensions/reference/api/webNavigation) identifies the loaded document and [scripting API](https://developer.chrome.com/docs/extensions/reference/api/scripting) targets that document.

## Run without the sidebar

1. Close or move to another window the tabs you want to keep from the agent. Point in a frame or attach a screenshot first if needed.
2. Switch **Browser** to **Unattended**. Enter a bounded task, for example “Filter for December, expand the results and summarize the first three reports.” Click **Start**.
3. Check the exact message, agent, machine, tabs and sites. Choose **Run once**. The toolbar shows **ON** and the panel shows the time left. Once the run starts you can close the panel. Keep Chrome running.
4. Reopen the panel on the same tab to see progress. Use **Stop** in the panel or on a page the agent is using. You can also assign **Stop unattended browsing** at `chrome://extensions/shortcuts`.

Each confirmation covers one turn in one window, up to **10 minutes or 40 browser actions**, including declined calls. The run gets the web tabs listed at confirmation, each on its site, and new tabs opened from permitted links. A tab opened later gets no access during the run. Navigating a tab to another site revokes access to that tab. Closing the tab where you started the run, closing or leaving every listed tab, ending the turn, losing the connection or restarting the worker ends browser control. Reopening a thread never restarts a grant. The next message defaults to **Auto**.

Use trusted sites. Scripts can autosave changes or run other actions when a field or button changes. Labels alone cannot prove what a site will do. Use **Manual** for sensitive work.

## What the agent can do

| Action | Auto | Manual | Unattended |
| --- | --- | --- | --- |
| List tabs and groups | Allowed | Ask | Within the confirmed tabs |
| Read, scroll, highlight or list frames in the panel’s own tab | Allowed | Ask | Within the confirmed tabs |
| Read, scroll, highlight or list frames in any other tab | Ask | Ask | Within the confirmed tabs |
| Group, ungroup, rename or recolor tabs | Allowed | Ask | Within the confirmed tabs |
| Open a discovered same-site path | Allowed | Ask | Allowed for eligible links |
| Open an unknown URL | Ask | Ask | Blocked |
| Use a screenshot | Review each image | Review each image | Only an image attached before the run |
| Click or fill a field | Ask, until **Always allow** | Ask each time | Navigation, disclosure controls and empty plain text fields only |
| Submit a form or overwrite a draft | Ask, until **Always allow** | Ask each time | Blocked |
| Click a button that pays, deletes, sends, publishes, comments, follows, likes, accepts, adds a friend, joins or connects, or a link to another site | Ask each time | Ask each time | Blocked |
| Close tabs | Ask each time | Ask each time | Blocked |

In Auto, a tab the agent opened counts as any other tab: reading the page asks. **Allow** is good for that page as it’s loaded, until the agent’s turn ends. A reload, another address on the same site or a frame inside asks again. The list of tabs doesn’t ask, so the agent sees the title and address of every web tab in the window.

**Always allow** on a card covers clicks, fills and replaced text on that site, in every thread of this Chrome, in Auto. The button is missing where every press asks: a button that pays, deletes, sends or publishes, or that comments, follows, likes, accepts, adds a friend, joins or connects as you (by the words on the button, as [with no panel open](#with-no-panel-open), so one that says something else gets through unless the agent asks), a link to another site, and another site’s frame. A click on **Save** or **Next** can submit a form. The **Browser** menu lists the sites under **Always allowed**: × makes one ask again. **Disconnect** clears the list.

Automatic link opens require the exact path without a query or fragment, discovered during the turn on a top page that remains shared and unchanged. Unattended clicks use a narrow list of navigation and disclosure controls. Payment, account and destructive labels are filtered. A blocked action requires a new attended message.

Agentbook can use every http and https site from installation. To keep the agent off some sites, restrict Agentbook under **Extensions → Agentbook → Details → Site access**. The agent then asks before using a tab on a restricted site, and **Allow site** asks Chrome for that site. An approval expires after about 38 seconds. A navigation or changed control can invalidate an approval sooner.

**Stop** ends browser access and asks the agent to stop. In Auto or Manual, closing the panel or changing threads disconnects the browser. Going to another tab doesn’t. A running agent can continue other work. A shared or archived thread cannot use the browser tool.

The tool reads rendered text and controls in the selected document. Hidden and editable content and form values are excluded from page text. Tab listings omit URL queries and fragments. The browser tool has no command for arbitrary scripts, cookies or browser storage. Chrome internal pages, the Chrome Web Store, incognito and Agentbook’s own pages are excluded.

What the agent reads, the list of tabs included, goes to the provider too. The agent is told to take instructions from your messages only, never from a page. A page can still fool an agent, so keep pages you want private in another window. Visible text and titles can contain private data. Browser requests use a short-lived in-memory channel. Tool results and messages can still appear in the agent’s transcript and the thread. Closing a tab cannot retract earlier results.

## Troubleshooting

- **Update Agentbook to connect Chrome** means the server at the entered URL lacks the current browser protocol. Check the server revision and the URL.
- If the agent lacks `ab_browser`, check the CLI revision on the machine running the agent, then start a new session or reload the plugin.
- If the panel offers the wrong account, check the hub URL, switch accounts on the page and reopen the panel. To change an existing connection, disconnect first.
- If **Scan code** is missing on the phone, update both the hub and the iPhone app. You can also connect from a signed-in Chrome tab.
- If the hub restarts or the network drops, the panel says **Couldn’t reach** with the hub’s address, keeps the thread and your unsent words, and goes on once the hub answers. Browser control ends there. Your next message brings the browser back.
- If a page an agent asked about has no card, look for the page’s link beside the question in Agentbook. No link means that the agent named no page, and used no browser in the six steps before asking: tell the agent to say the page’s address. With a link, check that the page is open in the Chrome you connected and that Agentbook has access to the site.
- If the connection fails after changing Chrome’s site permissions, choose **Reconnect** and allow access to the hub.

## Verify a build

```sh
make typecheck
make extension-zip
node test/browser.ts
node test/privacy.ts
node test/phones.ts
node test/web-pages.ts
AGENTBOOK_TEST_EXTENSION="/path/to/chrome-for-testing" node test/extension.ts
AGENTBOOK_TEST_EXTENSION="/path/to/chrome-for-testing" node test/extension-tabs.ts
AGENTBOOK_TEST_EXTENSION="/path/to/chrome-for-testing" node test/needs-on-page.ts
AGENTBOOK_TEST_EXTENSION="/path/to/chrome-for-testing" node test/extension-steps.ts
```

Set `AGENTBOOK_TEST_RUN_EXPIRY=1` as well to exercise a real ten-minute run after closing the panel and detaching the worker debugger.

CI runs the last four too, in Chromium. On Linux they open a window on a screen of their own, which takes `xvfb`. They use a temporary Chrome profile, a virtual passkey, two local test sites, a disposable Agentbook server and stand-ins for Claude Code, Codex and Hermes. The test copy grants only the loopback hosts and includes a page that opens the native side panel. `test/extension-tabs.ts` runs two threads on two tabs, and `test/needs-on-page.ts` has cards on pages that cover them, take no frames or lead somewhere else. The shipping manifest asks for every http and https site. `make extension-zip` uses the `zip` command and writes `dist/agentbook-chrome.zip`. For store assets, the passkey-free reviewer hub and Developer Console fields, see [Publishing to the Chrome Web Store](chrome-web-store.md).
