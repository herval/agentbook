# Imports from ChatGPT

Status: pages and sites are built (December 15, 2026), and slides through their PowerPoint file; dashboards, sheets and whiteboards aren't. What follows "As built" is the research it was built from. It follows design/unified-artifacts.md, which brought in claude.ai's.

## As built

| | Where | Tests |
|---|---|---|
| Reading ChatGPT through Codex | plugin/cli/chatgpt.ts; chatgpt.list, chatgpt.page and chatgpt.site in plugin/shared/protocol.ts | test/chatgpt.ts, with test/fake-codex-cli.ts |
| A page as a doc | plugin/cli/chatgpt-page.ts | test/chatgpt-page.ts |
| Making what's picked theirs | server/api/chatgpt.ts, `docsMade` in server/api/notes.ts, `appMade` in server/api/artifacts.ts | test/chatgpt.ts |
| The list to pick from | web/components/artifacts/FromChatGPT.tsx | test/chatgpt-ui.ts |
| Slides, by their PowerPoint file | plugin/shared/pptx.ts; their rows in the list | test/slides.ts, test/chatgpt-ui.ts |
| A build's addresses made relative | plugin/shared/artifact-roots.ts, on every app's write | test/chatgpt.ts |
| How an agent brings a site with a server | topic site of ab_artifact_guide | Followed by hand on one real site |

How the two open decisions went, and where it differs from the plan:

- **Through Codex's sign-in, when its person picks.** It's an app server of its own over stdio, not the daemon agentbook's threads run in, so nothing about theirs changes. It asks nothing experimental: `mcpServer/tool/call` answers without that being turned on. The first list takes four to seven seconds, and the next two.
- **Never with a site's write key.** A site comes when its code is on the machine: the folder of the Codex thread that last changed it, the folders agentbook's threads work in, and those inside and beside them. One that only has files (`static.directory` in its .openai/hosting.json) needs no agent.
- **No fallback to a Codex thread** when the app server fails: the row says why, and Try again asks again.
- **Signed, like what can run something** (plugin/shared/signed.ts): a machine whose server is elsewhere reads ChatGPT for it only with its owner's passkey, since that reaches far more than the folders its threads work in.
- **Agents can't start it.** A page in someone's ChatGPT is read only because they picked it.
- **The pages inside a page** come as docs inside it, up to 60, with the links between them pointing here.
- **A prompt** is a question with an Ask button, and **what a page tells its agent** is the doc's instructions. Both had no place here when this was planned.
- **A figure's libraries** from a CDN are put in the figure's own file, since a doc's figure loads nothing. Code it imports as it runs isn't, and the row says so.
- **Slides come as a PowerPoint file, picked by hand.** The list names each deck, but both tools that read one (`inspect_artifact`, `execute_artifact_code`) answered "The artifact service could not prepare this" for a deck made to try it, from the app server and from a Codex thread alike. ChatGPT exports a deck as .pptx on the web, which holds its text, pictures, charts and notes, and the same reader takes a deck made in PowerPoint, Keynote or Google Slides. A reader of the deck itself waits until one can be opened to check it against.
- **Not brought**: a picture's crop (it comes whole), reactions on comments, which headings were folded, and wide or full-width blocks.

ChatGPT keeps what it makes in two places: **Space** (pages, slides, and soon sheets) and **Sites** (websites). Both can be read through Codex's app server, with no agent and no model. agentbook already has a connection to that server on any machine with Codex, so an import can be a pick from a list, done in seconds. claude.ai has no such way in.

## What maps to what

| In ChatGPT | Here | Can it come | How it was checked |
|---|---|---|---|
| **Page** | Doc | Yes, whole | Two real pages read and put through our parser |
| Page inside a page | A tab, or a doc inside it | Yes | From the tools' definitions |
| A page's live figure (`visualize:`) | A doc's figure file | Yes | Three read: whole HTML pages of 10 KB that load nothing else |
| **Site**, front end only | App | Yes, once built | One real Site built, opened and played here |
| **Site** with a server or a database | App | Only in part | From the tools' definitions |
| **Dashboard** (a kind of page) | Dashboard | Not yet | Codex's guide names `read_dashboard`; this account's connector has no such tool |
| **Slides** | Slides | Yes, as a .pptx | `inspect_artifact` is for them and failed on the one tried; they export to .pptx and PDF |
| Sheets, whiteboards | none | Later | OpenAI says sheets are "coming soon" |
| Canvas, the old one | Doc or App | By file | Reported gone from the current models since May 2026; OpenAI's help page for it is now a 404 |

This was tried on OpenAI's starter pages and on private Sites without a database.

## The way in

Codex's app server takes `mcpServer/tool/call`: a server (`codex_apps`), a tool and its arguments. It needs a thread, which can be an `ephemeral` one that leaves nothing in Codex's history. No turn runs, so no model is asked. The connectors answer as whoever is signed in to ChatGPT on that machine.

| Need | Tool |
|---|---|
| List pages and Sites | `chatgpt_space.list_pages`, `sites.list_sites` |
| A page's blocks, title and icon | `chatgpt_space.read_page` (in `structuredContent`, the text part is empty) |
| Its figures, pictures and files | `chatgpt_space.read_page_reference` |
| Its comments | `chatgpt_space.list_page_comments` |
| What changed since last time | `chatgpt_space.read_page_changes` |
| A Site's tables and rows | `sites.read_database_overview`, `sites.read_database_table_rows` (25 rows a call) |

Rules for using it:

- **Reads only.** The same connector can edit, share and delete. agentbook calls a fixed list of tools, and checks that each still says `readOnlyHint`.
- **Only when the person asks**, from Import, and only with their own machine's sign-in.
- The app server calls this part experimental, so a change there can break it. Then Import falls back to a Codex thread that reads the page and hands it over, as the Claude importers do. A first call can also fail and work on the next try: retry once.

Links to recognise: `chatgpt.com/space/page_…`, `<name>.<person>.chatgpt.site`. Pages have no public links, so someone else's page comes only if it's shared with the person.

## Page to Doc

A page is a list of markdown blocks, so most of it needs nothing. What does:

| ChatGPT has | We have | To do |
|---|---|---|
| `> [!CALLOUT] 💡` | Callouts with an emoji | Translate. Today it comes out as a quote. |
| `![Title](visualize:<file>)` | Figures | Fetch the HTML, keep it as the doc's file |
| A figure with saved state, shared between readers (`window.openai.widgetState`) | Figures keep nothing | Give it the state it was saved with. Keeping new state is an app's `db`, a later step. |
| Figures written as fragments, with ChatGPT's own classes and colours | Our own look for figures | A stylesheet of ours for those names, as for Claude's charts |
| Pictures (`library-file:`, `project-file:`) | Doc files | Fetch. Crop and alignment are in the block's metadata. |
| Other attachments | none in a doc | A PDF or Office file gives its text only, a video or an archive nothing: link back to the page |
| Lists, checkboxes and code inside a table's cell | Cells hold inline text | Extend cells, or they show as tags |
| Math block | Code | Keeps its TeX, as from Claude |
| H4 to H6 | Three levels | Come as H3 |
| `codex-prompt` (a button that starts a chat) | none | A button that starts a thread with those words, or code |
| A mention of a person | Mentions of people here | Their name as plain text |
| Instructions to the agent that keeps the page | none on docs | Keep as a note at its end; runs nothing |

## Site to App

A Site is a project with its source in git, built for Cloudflare: plain files, or files and a small server.

What was tried: one Site (a Next-style project, whose source was already on this machine) was built in a folder of its own. The page its server sends was saved, and it and the built files were written as an app in a test agentbook. Its picture was right at once, but its buttons did nothing until two things changed:

1. **Addresses from the root** (`/assets/…`) made relative, with `./` so that `import()` takes them.
2. **`localStorage`**, which threw in our frame then (server/frame-store.ts gives it one now). It needed a stand-in that lasts as long as the page is open. This isn't only ChatGPT's: an app from Claude that reads `localStorage` without a guard stops in the same way today.

What doesn't come, and Import should say before it starts:

- Anything its server does: API routes, sign-in, calls to other services. Our frames have no network.
- Its database as a live thing. Rows can be read and kept as an app's rows, but the Site's code asks its own server for them, so an agent has to change it to `claude.use("db")`.
- Secrets. They're redacted, and should be.

**Getting the source is the open question.** The one tool for it, `create_source_repository_write_credential`, gives a short-lived key that can also write. There's no read-only one, and it wasn't called in this research. Building also runs the Site's code and its packages on the machine. So this import is an agent's work in a thread, where the person sees it, not a background call.

## Order

1. **`localStorage` in app frames.** Small, and it fixes Claude's imports too.
2. **Pages.** The list in Import, the reader, the translations above, then comments. No agent.
3. **Sites**, by an agent: source, build, the two fixes, and a check that says what won't work without its server.
4. **Dashboards**, once the connector in this account can read one.

Later, with Claude's: sheets, whiteboards. Slides are built.

## To decide

1. **Whether agentbook may read ChatGPT through Codex's sign-in.** It's the quick way in. The other is a Codex thread for each import, which uses the person's plan and takes longer.
2. **Whether an import may take a Site's write key** to read its source. The other way is to import only Sites whose source is already on one of the person's machines.

## Sources

Read on December 15, 2026: Codex's own plugins as installed here (`pages` 0.1.47, `sites` 1.1.7, `visualize` 1.0.131), the definitions of the tools in this account, and OpenAI's help pages on [Sites](https://help.openai.com/en/articles/20001339-creating-and-using-chatgpt-sites), [Space](https://help.openai.com/en/articles/20001549-getting-started-with-space-in-chatgpt), [sharing in Space](https://help.openai.com/en/articles/20001544-chatgpt-space-sharing-data-and-controls) and [Slides](https://help.openai.com/en/articles/20001605-creating-and-collaborating-on-slides-in-chatgpt). That canvas left the current models comes from [a third party](https://spacesheep.dev/artifacts/artifacts-for-chatgpt), not from OpenAI.
