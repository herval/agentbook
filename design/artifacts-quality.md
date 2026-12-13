# Artifacts as good as Claude's

Status: research, December 13, 2026. Items 1 to 3 below are built as phase 5 of design/artifacts.md (`ab_artifact_guide`, `ab_artifact_check`, the theme, links and search); the rest is not.

herval wants agents to make artifacts on agentbook as good as the ones Claude makes on claude.ai. This looks at how Claude's artifacts work today, where agentbook's differ, and what to build, in order of quality gained per day of work.

## The short answer

A Claude artifact is good because of four layers, and the runtime matters least:

1. **A brief.** Before writing a page, Claude reads its rules and a design guide, served by the artifacts server's `guide` tool (topics: pages, design, editorial, diagrams). It's specific: one picture from the subject filling 35 to 55% of the first screen, colours from the subject in flat fields, type sizes, a starter stylesheet, a list of tells to leave out, and house styles for subjects with no look of their own.
2. **A look.** Claude renders what it wrote once, fixes once, and publishes: "Write, look at most once, fix once, publish; no loops."
3. **Capabilities.** A page asks for what it needs with `claude.use(name)`: shared data, asking Claude, the viewer's connectors, downloads, speech. Each is declared for that page, and it resolves to `null` where it can't run, so the page is designed to work without it.
4. **Types.** Dashboards, slides, docs, sheets, whiteboards, design canvases and design systems are ready-made pages that Claude fills with content. Their look comes from the type, not from each write.

agentbook's artifacts have the runtime: a frame, files, CDN pieces taken in, versions, a bridge to a live routine. They have none of the brief, none of the look, little of the capabilities, and no types beyond pages of widgets and dashboards. **The brief and the look are the biggest gains and the cheapest:** about two days, with no change to the frame.

## How Claude's artifacts work (December 2026)

### The page

- One HTML document, doctype first, up to 16 MiB. A page published from files can load its own files by relative path. Claude Code publishes from a file on disk, so the agent writes it once and edits it after.
- A strict CSP. Scripts load from six CDNs (cdnjs preferred, jsDelivr `/npm/`, unpkg, cdn.tailwindcss.com, code.jquery.com, cdn.plot.ly), and fonts from Google Fonts. Everything else is blocked, with no error on the page: `fetch`, XHR, WebSocket, and remote images. Pictures are `data:` or `blob:` URIs. agentbook takes CDN pieces in at write time instead (phase 3), which works in more places.
- A sandboxed frame. alert, confirm, prompt, print, downloads the page starts, clipboard reads, camera, mic, location, service workers, WebRTC and other sites' iframes are refused. The brief says what to build instead: dialogs in the page, a Copy button in place of an export, submit handled in script.
- **The viewer's theme.** The viewer sets `data-theme="dark"`, `"light"` or nothing on the page's root. The page must read well in all three, and the starter CSS does it with `color-scheme: light dark` and `light-dark()`.
- **Deep links.** A plain `#name` passes between the artifact's URL and `location.hash`, so a page with several views routes on the hash, and each view has a link.
- **Hot reload.** A new version reaches open viewers "at their next quiet moment", keeping scroll and focus. A page with state to lose (a game, a long form) registers `claude.hot.snapshot(() => state)` and boots from `claude.hot.data`.
- **Search.** Every page carries `<meta name="claude:search">`: two to four sentences on what it is, what you do in it, how it looks, and its other names.
- A thumbnail can be set with `<link rel="artifact-thumbnail">`; otherwise a screenshot is used.

### The brief (the `guide` tool)

Claude reads it before it writes a page. In short:

- **Picture.** One, from the subject, filling 35 to 55% of the first screen. A working thing (a board, a form, a game) is itself the picture. Data gets its finding as the title, then the key figures and the chart that tells the story, "as in a great newspaper". A document opens with its conclusion. An explainer shows the mechanism working beside its controls.
- **Colour.** The subject's own colours, in flat fields that reach the screen's edges: one dominant, one support, one sharp accent. Commit to white, a deep tone or a real colour; not pale blue-grey.
- **Type.** From the subject's own lettering, as any Google Font. Titles are 32 to 52px with line-height 1.05; body is 16 to 17px, under 70 characters a line; nothing is below 13px.
- **Layout.** One balanced first screen with no holes, bands at full width, content up to 1240px. It must work at 400px and beside a chat at 700px, with no sideways scroll.
- **Leave out** the tells of a generated page: tracked capitals and monospace eyebrows, 01/02/03 numbering, a coloured word in the headline, accent bars on cards, cream with a serif and rust, navy or black with amber or neon, purple gradients, emoji icons, slogans.
- **House cards.** For subjects with no look of their own (technology, business, money, data), take a named style as written, e.g. "Central bank bulletin: Libre Caslon + Inter, white, ink, one deep teal; two-thirds chart, one-third ruled column of figures". This is how it avoids the same default every time.
- **Code.** Write little: flat CSS, data in arrays rendered with `map().join('')`, bars as HTML rows with a % width, SVG charts drawn at their `clientWidth` under a ResizeObserver. Put the script last and wrap it in `{ }` ("one script error blanks every graphic"). Controls have 44px targets and visible focus, and motion is off under reduced motion.
- **Content.** Cover what was asked at an expert's depth. Sample content is believable and marked once. Never invent testimonials or results. Values from data are text, never markup: use `textContent`, or DOMPurify for HTML that must keep its formatting.
- **Editorial topic,** for landing pages, games and apps: take one real aesthetic risk, review the plan against the subject before writing, and put the boldness in one place.
- **Diagrams topic:** draw the mechanism, not its name; label the arrows; inline SVG with `currentColor` so it themes; one figure, one claim, with a figcaption.
- **Stop thinking and write.** "Go with your first good idea and start writing. Don't weigh fonts or colours … in thinking."

Anthropic's public **frontend-design** skill (github.com/anthropics/skills, Apache-2.0) says the same at more length, and we can use it. It names the five looks AI design clusters around, so as to avoid them, and works in two passes: a short token plan (4 to 6 named colours, type roles, an ASCII wireframe), reviewed against the brief, then the code, then a screenshot critique.

### Capabilities (`claude.use`)

A page declares the ones it uses, and each viewer consents on its first call:

| Capability | What the page gets |
|---|---|
| `artifact` | `publish(html)`: the page saves its own state as the next version, and every open view reloads to it. For polls, checklists, boards. |
| `db` | Rows kept outside the page, with per-path rules (all read, each writes their own), live `onSnapshot`. Claude can read and write them too. |
| `sample` | Ask Claude: streaming text, JSON, images, and tools the page defines. Billed to the viewer. |
| `mcp` | The viewer's own claude.ai connectors, called as the viewer, so each person sees what their account can. |
| `downloads`, `dictation`, `tts`, `assets`, `files` | A file the page makes, speech to text, text to speech, uploads, a Claude Code project's files. |
| `room`, `user`, `comments`, `ui` | Who's here now, who's viewing, the page's own comment thread, and taking over the platform's toolbar. |

### Types

Dashboards ("Data"), Design canvas, Design System, Docs, Sheets, Slides and Whiteboard are ready-made pages. Claude creates one from a type and writes only its content files, or its database rows, following the type's own instructions. A deck from Claude looks good because the Slides type does the deck, and Claude only writes slides.

### The loop around it

- In Claude Code, the agent publishes a file it wrote, and asks before publishing a page that declares capabilities.
- A design system in the project (CLAUDE.md tokens, a theme file) outranks the brief's cards, and the person's words outrank both.
- People comment on the page, and a comment sent to Claude reaches the session, which can change the page and reply.

### Before this (2024 to 2025)

The first artifacts were React components (`application/vnd.ant.react`) compiled in the browser, with a fixed set of libraries: React, Tailwind's prebuilt classes, Recharts, lucide-react, shadcn/ui and a few more. Pages had `window.claude.complete(prompt)`, `window.storage` and `window.fs.readFile` for uploads. Models still write that shape fluently. Anthropic's **web-artifacts-builder** skill builds the same thing with React, Vite, Tailwind and shadcn/ui, and bundles it into one HTML file with Parcel. Today's artifacts moved to plain HTML, CDN libraries and `claude.use`.

## Where agentbook stands

| | Claude | agentbook now |
|---|---|---|
| Brief | Rules, a design guide, editorial and diagram topics, house cards | A paragraph on the frame's mechanics in `ab_artifact_write`. Nothing on design. |
| Look before done | Render once, fix once | None. The agent never sees its page. |
| Theme | `data-theme` from the viewer | The frame doesn't know agentbook is dark. |
| Libraries | CDN at view time | CDN taken in at write time (phase 3); module imports not, JSX not. |
| Live data | `mcp` as the viewer | A live routine on the owner's machine, OK'd once (phase 3). |
| Ask Claude | `sample`, an answer in the page | `agentbook.ask` fills the Ask box; no answer comes back to the page. |
| State | `artifact.publish`, `db` | None. A tick or a vote is lost on reload. |
| Deep links, hot reload, search meta | Yes | No |
| Types | Seven | Pages of widgets, dashboards and notes; nothing for slides, docs or whiteboards. |
| Feedback | Comments sent to Claude | The Ask box, and Source by hand (phase 3). |

## What to build

In order of quality per day:

1. **A brief: `ab_artifact_guide`** (about one day). A tool, or a file in the agentbook skill, that `ab_artifact_write` tells agents to read first. Topics would be page rules for agentbook's frame, design, editorial and diagrams. Write it in our own words from what Claude's guide does, and take what we want of frontend-design under its Apache-2.0 licence with credit. Add two or three house cards that look like agentbook, and the starter CSS. This is most of the difference.
2. **A look: `ab_artifact_check`** (about one day). The server opens the artifact in headless Chrome, using the CDP code test/artifact-ui.ts already has. It returns screenshots at 1280 and 400 px wide, in light and dark, plus script errors, pieces that failed to load, and any sideways overflow. The brief says to look once and fix once. This catches the blank page and the broken phone layout before herval does.
3. **The theme and links** (half a day). The bridge sets `data-theme` on the frame's root from agentbook's theme and keeps it in step. A `#name` in agentbook's URL reaches the frame and back. Pages get `<meta name="agentbook:search">`, which agentbook's search reads.
4. **State that lasts** (two to three days). `agentbook.save(state)` keeps a small JSON beside the artifact, per person or shared, as phase 4's contacts would need anyway. A checklist, a vote or a board then works without a new version per tick. `agentbook.hot` keeps a game's state across a new version.
5. **Ask for an answer** (one to two days). `await agentbook.ask(text, { answer: true })` runs a prompt on the owner's machine through a routine-like OK'd path, as live routines do, and returns text to the page.
6. **JSX at write time** (two days). esbuild compiles an `app.jsx` with React, Recharts and lucide-react, from copies vendored in agentbook, into a file the frame loads. Agents write that shape as fluently as HTML, and nothing loads from the web.
7. **Types** (later). A slide deck first: a page the agent fills with one file per slide.

Recommended for phase 5: 1, 2 and 3 together. They change no data, make every agent's next artifact better, and give a way to measure it: the check's screenshots.

## Sources

- Claude's artifacts server, `guide` (pages, design, editorial, diagrams) and `describe_capabilities`, read through its MCP tools on December 13, 2026, at runtime contract 0.2.110.
- Claude Code docs, "Share session output as artifacts": https://code.claude.com/docs/en/artifacts
- Anthropic skills: https://github.com/anthropics/skills (frontend-design, web-artifacts-builder; Apache-2.0)
- AI-powered artifacts and `window.claude.complete`: https://simonwillison.net/2025/Jun/25/ai-powered-apps-with-claude/ and https://claude.com/blog/build-artifacts
- The 2024 React-artifact prompt, as copied by users: https://gist.github.com/dedlim/6bf6d81f77c19e20cd40594aa09e3ecd
