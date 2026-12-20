# Agentbook for Chrome

Use Claude Code or Codex in Chrome’s side panel. The conversation is a private Agentbook thread. Read the same messages on your phone or another machine. Browser control stays with the Chrome window where you sent the message.

## Install

1. Run the Agentbook server and the machine’s CLI from the same revision as the extension. The server needs `/api/browser` and the CLI needs `ab_browser`. For a local checkout, see [Run from a checkout](development.md#run-from-a-checkout). Start a new agent session or reload the plugin after updating the CLI.
2. Unzip `agentbook-chrome.zip` into a folder you’ll keep. To build from source instead, run `npm ci` and `make extension` at the repository root. Use `dist/chrome` as the folder.
3. In Chrome 120 or later, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked** and select the folder containing `manifest.json`. Pin Agentbook on the toolbar.
4. Sign in to your usual Agentbook page in the same Chrome profile. Open a web page, click Agentbook on the toolbar, enter your Agentbook URL and choose **Connect**. Grant access to your Agentbook site. Keep the signed-in tab open.

The default address is `http://127.0.0.1:4310`. For a machine that requires passkeys, connect at the HTTPS hostname or `http://localhost:4310` where you registered the passkey. Chrome briefly focuses the Agentbook tab for each required signature.

## Try two tabs

1. Open two articles in ungrouped tabs in the same window. On the first, open Agentbook. Pick an agent at the bottom of the panel.
2. Choose **+ → Point to page** and click a heading. Choose **+ → Tabs** to add the second article. You can also drag a tab into the yellow Agentbook group.
3. Ask “Compare the two articles. Where do the authors disagree about the highlighted topic?” Watch the agent read each tab. Click a step to visit the corresponding page.
4. To try a write on a page with a text box, ask “Draft a short reply in the comment box. Leave the reply unsent.” Check the site, field and replacement text before approving. A site can autosave as soon as the field changes.

For a pinned tab or a tab in another group, **Share copy** opens the same URL in a new tab. Unsaved edits and browsing history stay in the original tab.

The active ungrouped web tab appears in the composer before the first message. Remove the chip to leave the page out. Adding a tab, pointing or sending with the chip creates a native Chrome group. Moving between tabs keeps the same thread. Drag a tab out to revoke access. After the last tab leaves the group, use **+ → Tabs** to share again.

Use **Threads** to reopen a private thread. Sending a message reconnects the agent to the group while the group still exists in the same Chrome session and window. Choosing a different agent starts a new conversation.

## What the agent can do

| Action | Auto | Manual |
| --- | --- | --- |
| List the group | Allowed | Ask |
| Read, scroll or highlight on an approved page | Allowed | Ask |
| Open a same-site link read during the turn | Allowed for exact paths without a query or fragment while the source tab remains shared and on the same page | Ask |
| Open another URL, use a new site or read a tab dragged into the group | Ask | Ask |
| Click or replace text | Ask each time | Ask each time |

Chrome remembers site grants. The active thread still needs a shared tab. Manage grants under **Extensions → Agentbook → Details → Site access**. An approval expires after about 38 seconds. A navigation, unshare or changed control can invalidate an approval sooner.

**Stop** ends browser access and asks the agent to stop. Closing the panel or changing threads disconnects the browser. A running agent can continue other work. Opening a thread from history alone grants no control. A shared or archived thread cannot use the browser tool.

The tool reads rendered text and controls in the main document. Hidden and editable content, form values and embedded frames are excluded from page text. Tab listings omit URL queries and fragments. The browser tool has no command for arbitrary scripts, cookies or browser storage. Chrome internal pages, the Chrome Web Store, incognito and the connected Agentbook site are excluded.

Only share pages you want the agent and provider to see. Visible text and titles can contain private data. Browser requests use a short-lived in-memory channel. Tool results and messages can still appear in the agent’s transcript and the thread. Moving a tab out cannot retract earlier results.

## Troubleshooting

- **Update Agentbook to connect Chrome** means the server at the entered URL lacks the panel routes. Check the server revision and the URL.
- If the agent lacks `ab_browser`, check the CLI revision on the machine running the agent, then start a new session or reload the plugin.
- After reloading the signed-in tab or switching accounts, reconnect and choose the thread again.
- Use **+ → Account → Disconnect** to forget the saved URL. Remove the extension on `chrome://extensions` to uninstall.

## Verify a build

```sh
make typecheck
make extension-zip
node test/browser.ts
node test/privacy.ts
AGENTBOOK_TEST_EXTENSION=1 CHROME="/path/to/chrome-for-testing" node test/extension.ts
```

The last command uses a temporary Chrome profile, a virtual passkey, a local test site, a disposable Agentbook server and stand-ins for Claude Code and Codex. The test copy grants only the loopback hosts up front and includes a launcher for the native side panel. The shipping manifest has no required host permissions. `make extension-zip` uses the `zip` command and writes `dist/agentbook-chrome.zip`.
