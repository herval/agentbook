# Publishing Agentbook for Chrome to the Chrome Web Store

Everything needed to package `extension/`, generate compliant Chrome Web Store assets, run a disposable passkey-free review hub for Google's review team, and fill out the Developer Console.

## 1. Build and verify the release package and store graphics

Run from the repository root:

```sh
make typecheck
make extension-store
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
- **`dist/chrome-web-store/screenshot-1-tabs.png` … `screenshot-4-unattended.png`** — four `1280×800` 24-bit RGB screenshots (no alpha channel) covering multi-tab comparison and grouping, attended write approval, locally masked screenshot review, and bounded 10-minute / 40-action unattended runs.

> **Version bumps:** `scripts/release.mjs` updates the Claude Code plugin version in `plugin/.claude-plugin/plugin.json`. Before uploading an update to the Chrome Web Store, bump `"version"` in `extension/manifest.json` and re-run `make extension-zip`.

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
  Use Claude Code or OpenAI Codex in Chrome’s side panel, connected directly to your own self-hosted Agentbook hub.

  Every conversation is a private Agentbook thread that stays in sync across your desktop and phone while keeping browser control scoped to the Chrome window where you started the thread.

  WHAT YOU CAN DO
  • Read and compare open tabs: Ask your coding agent to summarize documentation, compare articles, or inspect visible errors across the web tabs in your current window.
  • Organize tab groups: Group, rename, and color-code tabs by task or topic. Closing a tab always asks for confirmation first.
  • Point to page & embedded frames: Click any heading, button, form field, or cross-origin iframe control so your agent inspects or drafts into the exact element you picked.
  • Review every page write: Filling text fields, clicking page controls, opening unknown URLs, and closing tabs display the target site, control, and replacement text for your approval before anything runs.
  • Share locally masked screenshots: Capture the visible tab only when you choose Attach or Share once. Detected form inputs, editable regions, and embedded frames are masked locally in Chrome before you inspect and send the preview.
  • Bounded unattended runs: Confirm a single-turn run capped at 10 minutes or 40 browser actions, restricted strictly to the tabs and origins listed at confirmation with a one-click Stop control.

  SELF-HOSTED & PRIVATE BY DESIGN
  • Pairs with your own local (`http://127.0.0.1:4310`) or private HTTPS Agentbook hub (such as Tailscale Serve), from a signed-in tab or by scanning a QR code with a paired iPhone.
  • Pairing alone shares no tabs. Chrome internal pages, the Chrome Web Store, incognito windows, and your Agentbook hub tab stay outside the agent’s reach.
  • Tab listings strip URL query strings and `#` fragments, and page reads exclude hidden elements, editable form values, cookies, and browser storage. No browsing data is ever sent to `useagentbook.com`.

  Requires a running Agentbook hub (free for personal and internal company use at https://github.com/herval/agentbook).
  ```

### Privacy practices tab

- **Single purpose description:**
  ```text
  Connect Chrome's side panel to the user's self-hosted Agentbook hub so their coding agents (Claude Code and Codex) can read, organize, and perform user-reviewed actions across open tabs in the active Chrome window.
  ```

- **Permission justifications:**
  - **`sidePanel`**:
    ```text
    Displays the persistent Agentbook thread selector, conversation view, screenshot preview, and action approval cards beside the user's open web tabs, and opens when clicking the toolbar action.
    ```
  - **`tabs`**:
    ```text
    Lists non-incognito HTTP/HTTPS tab titles and query-stripped paths in the active Chrome window for private browser threads, focuses or opens user-approved tabs, and checks active-tab state before visible-tab screenshot capture.
    ```
  - **`tabGroups`**:
    ```text
    Lets the user's coding agent organize open tabs in the current Chrome window into named, color-coded tab groups when asked.
    ```
  - **`scripting`**:
    ```text
    Runs isolated-world scripts on user-shared HTTP/HTTPS pages and frames to read visible text and control labels, highlight pointed elements, mask form fields and iframes before screenshot review, execute user-approved clicks or text fills, and inject `bridge.js` on the user's paired Agentbook hub tab during account pairing and passkey signing.
    ```
  - **`webNavigation`**:
    ```text
    Identifies loaded HTTP/HTTPS frame origins and `documentId` handles inside open tabs so pointed or read iframe targets cannot be swapped across navigations or reloads before an approved action executes.
    ```
  - **`activeTab`**:
    ```text
    Grants temporary visible-tab capture access when the user invokes the screenshot shortcut (`Alt+Shift+V`) or toolbar action so the user can preview and approve a locally masked JPEG screenshot.
    ```
  - **`storage`**:
    ```text
    Stores the paired Agentbook hub origin, random 256-bit profile pairing credential (restricted to `TRUSTED_CONTEXTS`), and local light/dark/system appearance preference in `chrome.storage.local`.
    ```
  - **`host_permissions` (`https://*/*`, `http://*/*`)**:
    ```text
    Agentbook hubs are self-hosted on user-chosen localhost ports or private HTTPS domains (such as Tailscale Serve), and the side panel's core purpose is comparing, grouping, and interacting with whichever documentation, dashboard, or local-dev HTTP/HTTPS tabs the user has open in the current window. Users can also restrict access to specific sites under Chrome's extension Site access settings, which the extension honors via runtime permission checks.
    ```

- **Remote code:** Select **No, I am not using remote code.** (All JS, CSS, fonts, and SVGs are bundled in `dist/agentbook-chrome.zip` under a `'self'` CSP.)

- **Data usage checkboxes:**
  - Check **Website content** *(rendered visible text, control labels, and user-approved masked screenshots transmitted solely to the user's paired Agentbook hub and coding agent)*.
  - Check **Web history** *(titles and query/fragment-stripped URLs of open tabs in the active window during an active browser thread, transmitted solely to the user's paired Agentbook hub)*.
  - Check **Authentication information** *(the extension's random 256-bit pairing credential used solely to authenticate Chrome with the user's paired Agentbook hub)*.
  - Check all three **Limited Use** certification boxes.
  - **Privacy policy URL:** `https://useagentbook.com/privacy` *(deploy `agentbook-site` so `https://useagentbook.com/privacy` is live before clicking Submit for review)*.

- **Reviewer testing instructions** *(fill in your live HTTPS tunnel URL and `REVIEW_TOKEN` from section 2)*:
  ```text
  Agentbook connects to a user's self-hosted Agentbook server. We have hosted a dedicated, passkey-free sandbox server with a stand-in agent so you can test pairing and tab features immediately:

  1. Open https://YOUR-REVIEW-HUB.example.com/review-signin?token=YOUR_REVIEW_TOKEN in Chrome. This signs your browser into the disposable @reviewer sandbox account and redirects to the Agentbook feed.
  2. Click the pinned "Agentbook" Slip icon on Chrome's toolbar to open the side panel. Confirm the hub URL is https://YOUR-REVIEW-HUB.example.com and click "Continue as @reviewer".
  3. Open one or two ordinary HTTPS pages (for example https://example.com and https://developer.chrome.com) in the same Chrome window.
  4. In the Agentbook side panel composer at the bottom, type "Group and summarize my open tabs" and click Start (the upward arrow button). The sandbox Claude agent will list the open tabs in that window, group them into a yellow "Agentbook Review" tab group, and post a summary of the active tab's visible text.
  ```
