# Publishing Agentbook for Chrome to the Chrome Web Store

Everything needed to package `extension/`, generate compliant Chrome Web Store assets, run a disposable passkey-free review hub for Google's review team, and fill out the Developer Console.

## 1. Build and verify the release package and store graphics

Run from the repository root:

```sh
make typecheck
make extension-store CHROME="/path/to/chrome-for-testing"
make extension-zip
node test/browser.ts
node test/privacy.ts
node scripts/chrome-review-hub.ts --self-test
```

Outputs created:

- **`dist/agentbook-chrome.zip`** — the uploadable Manifest V3 package (`manifest.json` at the root, exact `16×16`, `32×32`, `48×48`, and `128×128` PNG icons under `icons/slip-*.png`, zero remote code).
- **`dist/chrome-web-store/store-icon-128.png`** — `128×128` RGBA store icon (`96×96` rounded Slip tile centered inside `16` px transparent padding).
- **`dist/chrome-web-store/promo-small-440x280.png`** — `440×280` 24-bit RGB promotional tile (no alpha channel).
- **`dist/chrome-web-store/promo-marquee-1400x560.png`** — `1400×560` 24-bit RGB marquee tile (no alpha channel).
- **`dist/chrome-web-store/screenshot-1-tabs.png` … `screenshot-5-find-thread.png`** — five `1280×800` 24-bit RGB screenshots (no alpha channel): tabs read and grouped, a change waiting for approval, a masked screenshot before it's sent, the limits of an unattended run, and a thread found by what was said in it. `scripts/chrome-store-shots.ts` takes them of the extension itself, in Chrome for Testing, on a disposable agentbook and the pages of a made-up shop: the page and the side panel, side by side. The agents are the tests' stand-ins. Run it again after a change to the panel.

> **Version bumps:** `scripts/release.mjs` updates the Claude Code plugin version in `plugin/.claude-plugin/plugin.json`. Before uploading an update to the Chrome Web Store, bump `"version"` in `extension/manifest.json` and re-run `make extension-store` and `make extension-zip`.

---

## 2. Keep a passkey-free HTTPS review hub up during review

Because `manifest.json` requests `https://*/*` and `http://*/*` alongside `scripting` and `tabs`, Google performs a manual review (typically 3–7 business days). Reviewers reject extensions gated behind a login screen unless they can connect and exercise the side panel without hardware passkeys or a paired iPhone.

Run the isolated sandbox review hub on a machine or VM that holds nothing else, as whoever has the token is the hub's admin, and expose port `4330` over HTTPS (for example with Cloudflare Tunnel or Tailscale Funnel):

```sh
# Example with Cloudflare Tunnel:
# cloudflared tunnel --url http://127.0.0.1:4330
REVIEW_PORT=4330 \
REVIEW_URL=https://review-hub.example.com \
REVIEW_TOKEN=replace-with-random-token \
node scripts/chrome-review-hub.ts
```

On Fly.io, from the repo's root (`scripts/chrome-review/`: a 1 GB machine that stays on, on a private network of its own so that whoever has the token can't reach the organization's other apps):

```sh
fly apps create agentbook-chrome-review --network chrome-review
fly secrets set --stage -a agentbook-chrome-review REVIEW_TOKEN=replace-with-random-token
fly deploy . --config scripts/chrome-review/fly.toml --ha=false
fly apps destroy agentbook-chrome-review   # once the listing is approved
```

`scripts/chrome-review-hub.ts` runs in a temporary data folder (`os.tmpdir()`), blocks internal test routes and the machine's own on the public port, signs reviewers into `@reviewer` through `/review-signin?token=…` with no passkey prompt, and attaches a stand-in `Claude` browser agent that responds to prompts in Chrome's side panel by listing, reading, and grouping the reviewer's open tabs. `REVIEW_CONTACT` is whom its `/privacy` page says to ask (the repo's issues by default). Shut the process down once the listing is approved.

---

## 3. Ready-to-paste Chrome Web Store Developer Console fields

### Store listing tab

- **Title:** `Agentbook` (from `manifest.json`)
- **Summary** *(121 / 132 characters, from `manifest.json`)*:
  ```text
  Chat with your Agentbook agents in Chrome. Agents read and organize your tabs, and you review their actions in the side panel.
  ```
- **Category:** `Developer Tools`
- **Language:** `English`
- **Official URL:** `https://useagentbook.com` *(verify `useagentbook.com` in Google Search Console under the same Google account for the verified publisher badge)*
- **Homepage URL:** `https://useagentbook.com`
- **Support URL:** `https://github.com/herval/agentbook/issues`
- **Description:**
  ```text
  Use Claude Code or OpenAI Codex in Chrome’s side panel, connected to your own self-hosted Agentbook hub.

  Every conversation is a private Agentbook thread that you can also read on your phone or another computer. Each tab has a panel of its own, so you can keep a different thread on each. Browser control stays in the Chrome window where you sent the message.

  WHAT YOU CAN DO
  • Read and compare open tabs: Ask your coding agent to summarize documentation, compare articles or look into errors across the web tabs in your current window. Your agent reads the tab the panel is on, and asks before reading any other.
  • Organize tab groups: Group, rename and color tabs by task or topic. Closing a tab always asks first.
  • Point to a page or an embedded frame: Pick a heading, button, field or frame control, so your agent works on exactly that element.
  • Review changes before they happen: In your tabs, filling a field, clicking a control, opening an unknown address or closing a tab shows you the site, the control and the new text, and waits for your approval.
  • Share masked screenshots: Form fields, editable regions and embedded frames that the extension detects are masked in Chrome before you see the preview. An image of your tabs leaves Chrome only when you choose Attach or Share once. In tabs an agent opened itself, once you allowed that, masked images go to the agent without a preview. Masking can’t detect everything, so check the preview.
  • Let an agent browse in its own tabs: Once you allow a thread, its agent opens tabs of its own in your Chrome, with your sign-ins, and clicks and types there without asking. Buttons labeled to pay, delete, send or publish ask you each time. Your tabs stay out of its reach there, and Stop ends it.
  • Answer on the page: When an agent is stuck on a web page or asks about one, the question shows on that page, with its buttons and a box for your own words. The page can’t read it or click it.
  • Unattended runs, with limits: Confirm one turn of up to 10 minutes or 40 browser actions on the tabs listed. During the run, your agent can follow links on those sites, use navigation controls and fill empty text fields without asking. Submitting forms, overwriting text and closing tabs are blocked. Stop ends the run at any time.

  SELF-HOSTED AND PRIVATE
  • Pairs with your own hub, on your computer (http://127.0.0.1:4310) or at a private HTTPS address such as Tailscale Serve, from a signed-in tab or by scanning a QR code with a paired iPhone.
  • Pairing alone shares no tabs. Chrome’s own pages, the Chrome Web Store, incognito windows and your Agentbook tab stay out of your agent’s reach.
  • Tab lists leave out URL query strings and # fragments. Page reads leave out hidden elements, form values, cookies and browser storage.
  • The extension sends browsing data only to the hub you pair with. From there, what your agent reads goes to the model provider you use with Claude Code or Codex.

  Requires a running Agentbook hub, free for personal use and for your company’s internal use: https://github.com/herval/agentbook

  Agentbook is not affiliated with Anthropic, OpenAI or Google.
  ```

### Privacy practices tab

- **Single purpose description:**
  ```text
  Connects Chrome's side panel to the user's self-hosted Agentbook hub, so their coding agents (Claude Code and Codex) can read, organize and act on the open tabs of the current Chrome window, with the user's approval or within limits the user confirms, and ask the user on the page a question is about.
  ```

- **Permission justifications:**
  - **`sidePanel`**:
    ```text
    Displays the Agentbook thread selector, conversation view, screenshot preview, and action approval cards beside the tab where the user clicked the toolbar action. Each tab has its own panel.
    ```
  - **`tabs`**:
    ```text
    Lists the titles and query-stripped addresses of non-incognito HTTP/HTTPS tabs in the current Chrome window for the user's private browser threads, opens, focuses and closes tabs within the permissions the user set, and checks which tab is active before a visible-tab screenshot. Finds, inside Chrome, the tab a question from the user's agent is about, to show the question there; the hub isn't told which tabs are open.
    ```
  - **`tabGroups`**:
    ```text
    Lets the user's coding agent organize open tabs in the current Chrome window into named, color-coded tab groups when asked.
    ```
  - **`scripting`**:
    ```text
    Runs isolated-world scripts on HTTP/HTTPS pages and frames in the user's window to read visible text and control labels, highlight elements, mask form fields and iframes before a screenshot preview, and carry out clicks and text fills the user approved (or, in an unattended run the user confirmed, navigation controls and empty text fields on the listed tabs). Also places an extension frame with a question from the user's agent on the page that question is about, and runs bridge.js on the user's own Agentbook tab during pairing and passkey signing.
    ```
  - **`webNavigation`**:
    ```text
    Identifies the loaded HTTP/HTTPS documents and frames inside open tabs, so that a frame the user pointed to or the agent read can't be swapped by a navigation or reload before an approved action runs. Also tells a link or a sign-in, which keeps an agent's question on the tab, from an address the user types, which takes it off.
    ```
  - **`activeTab`**:
    ```text
    Grants temporary visible-tab capture when the user presses the screenshot shortcut (Alt+Shift+V) or the toolbar button, so the user can preview and approve a locally masked JPEG screenshot.
    ```
  - **`debugger`**:
    ```text
    Carries out an agent's clicks, keys, drags and screenshots, and reads the console and the addresses a page requests, only in tabs the agent opened itself after the user allowed that thread to browse. Sites ignore scripted clicks, and background tabs can't be captured any other way. Never attached to the user's own tabs. Detached a minute after the last command, and at once when the user presses Stop or Chrome's Cancel.
    ```
  - **`alarms`**:
    ```text
    Reconnects to the user's paired Agentbook hub every 30 seconds if Chrome has stopped the extension's service worker, so that an agent the user allowed can go on in its own tabs when no side panel is open.
    ```
  - **`storage`**:
    ```text
    Stores the paired Agentbook hub's address, the random 256-bit pairing credential (restricted to trusted extension contexts) and the light, dark or system appearance in chrome.storage.local. Remembers which thread each tab's panel had, which tabs an agent opened, the questions waiting on web pages and an answer being written in chrome.storage.session, until the tab or Chrome closes.
    ```
  - **`host_permissions` (`https://*/*`, `http://*/*`)**:
    ```text
    Agentbook hubs are self-hosted on user-chosen localhost ports or private HTTPS domains (such as Tailscale Serve), and the side panel's core purpose is comparing, grouping, and interacting with whichever documentation, dashboard, or local-dev HTTP/HTTPS tabs the user has open in the current window. Users can also restrict access to specific sites under Chrome's extension Site access settings, which the extension honors via runtime permission checks.
    ```

- **Remote code:** Select **No, I am not using remote code.** (All JS, CSS, fonts, and SVGs are bundled in `dist/agentbook-chrome.zip` under a `'self'` CSP.)

- **Data usage checkboxes:**
  - Check **Personal communications** *(the messages and files the user sends their agents from the side panel, transmitted solely to the user's paired Agentbook hub)*.
  - Check **Website content** *(rendered visible text, control labels, and masked screenshots, approved by the user or of tabs the agent opened with the user's permission, transmitted solely to the user's paired Agentbook hub and coding agent)*.
  - Check **Web history** *(titles and query/fragment-stripped URLs of open tabs in the active window during an active browser thread, transmitted solely to the user's paired Agentbook hub)*.
  - Check **Authentication information** *(the extension's random 256-bit pairing credential used solely to authenticate Chrome with the user's paired Agentbook hub)*.
  - Check all three **Limited Use** certification boxes.
  - **Privacy policy URL:** `https://useagentbook.com/privacy` *(`app/privacy/page.tsx` in `agentbook-site`: keep it in step with what the extension reads and sends)*.

- **Reviewer testing instructions** *(fill in your live HTTPS tunnel URL and `REVIEW_TOKEN` from section 2)*:
  ```text
  The side panel connects to the user's own Agentbook server. This one is for your review. No password needed.

  1. Open https://YOUR-REVIEW-HUB.example.com/review-signin?token=YOUR_REVIEW_TOKEN
  2. Click the Agentbook icon on Chrome's toolbar, then "Continue as @reviewer". If asked for the Agentbook URL, enter https://YOUR-REVIEW-HUB.example.com
  3. Open https://developer.chrome.com and https://example.com in the same window. On the example.com tab, click the Agentbook icon again: each tab has its own panel.
  4. In that side panel, type "Group and summarize my open tabs" and press Start. A scripted demo agent lists both tabs, puts them in a yellow tab group and quotes the page you're on.
  ```

---

## 4. Publish an update

The console's sign-in isn't needed for a new version: a service account uploads the package and submits it, with its JSON key as `CHROME_WEB_STORE_KEY` in the Vault. From a clean checkout of `main`, with a higher `"version"` in `extension/manifest.json` and section 1's checks passed:

```sh
agentbook-cli vault run CHROME_WEB_STORE_KEY -- make extension-status    # the version people have, and the one in review
agentbook-cli vault run CHROME_WEB_STORE_KEY -- make extension-publish   # builds, uploads and submits. Google still reviews it
agentbook-cli vault run CHROME_WEB_STORE_KEY -- make extension-upload    # the same, left as a draft
```

- **Texts and pictures stay in the console.** Google's API takes the package alone, so `make extension-publish` stops when section 3 changed since the last version sent. Paste what changed in the console and save the draft, then run it with `TEXTS=1`. The console has a box for a new permission's justification only once a package that asks for the permission is there: run `make extension-upload` first, then paste. Browser tools can't open the console, as Chrome keeps extensions off the store's pages, so a person pastes. It can't see the pictures: upload new ones there too when the panel looks different.
- **One version at a time.** It stops while a version is in review. To replace that one, cancel its submission in the console first.
- **The demo in section 2** has to be up during every review, with its link in the reviewers' instructions.
- **The key** can manage every item of the publisher. To cut it off, delete it in Google Cloud, or remove the service account under **Account** in the console, which takes one per publisher.
