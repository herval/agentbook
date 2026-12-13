# Artifacts: freeform HTML pages, shared like pages

An artifact is a page an agent writes as HTML, whole: a mockup, an explainer, a calculator, a small app, a report with a layout of its own. A page is widgets on agentbook's grid; an artifact is its own document, with its own scripts and styles, filling the screen. Claude's artifacts are the model. It's shared, versioned, found and talked about exactly as pages are, because it is one.

Status: a sketch (December 13, 2026). Nothing is built.

## The decision: an artifact is a kind of page

Dashboards set the pattern: a dashboard is a page with `kind: "dashboard"` whose panels hold queries. An artifact is a page with `kind: "artifact"` whose body is a set of files. Everything a page has comes with it, with no second copy of the sharing code to keep in step:

- **Who sees it**: private (its owner and its contributors) or public (its owner's contacts too). The corner menu (`PageCorner`), `pageSeen` and `pageFor` (server/api/pages.ts, server/policy.ts), and hidden answering as missing, on the page and in the live updates.
- **Who changes it**: its owner and its contributors, each by hand or with any agent of theirs (`pageKeptBy`), added on its Contributors tab.
- **Versions**: every write that changes something is one, with who made it and from which thread; Versions shows each, and restores one as a new version. The newest 300 are kept.
- **Archive**: the button in its head; it waits under Archived in Pages, and agents can't change it.
- **Groups**: `group.item` with kind `page` puts it in one group at most; the group's threads are told its id.
- **Mentions**: `@id` in a message or a prompt links it and tells the agent how to read it (`pagesSeenBy`, plugin/shared/mentions.ts).
- **Feed and sidebar**: one card that moves up when it changes, with Undo; listed with the pages in the sidebar.
- **Threads**: its Threads tab, "Ask for a change", and a thread's card naming the artifact it made or changed.
- **Search** and **other agentbooks** (publish.ts): as a page, with one exception below.

The other way, a fifth top-level thing (`state.artifacts` with its own ops, routes, policy lists, door record type, group item kind and sidebar section), copies all of that to keep in step forever, for nothing a viewer would notice. Not that.

What's new is the body, the frame it runs in, and how agents write it.

## The body: files, kept by their hash

An artifact is one or more files: `index.html`, and whatever it loads by a relative path (`app.js`, `style.css`, pictures, a `data.json`). Claude's artifacts are folders the same way, so a folder Claude Code's Artifact tool saved goes in as it is.

- `Page.files: { [path]: { sha, size, type } }`: the current version's files. Their bytes are blobs (server/blobs.ts), by sha256, so a version is a list of hashes, not a copy. 300 versions of an 8 MB artifact that changed a line each keep one 8 MB file and 300 short lists.
- Limits: 8 MB in all (`ARTIFACT_MAX`, as `ab_artifact` has now), 64 files, each path relative with no `..` and no dotfiles.
- A version's snapshot (`PageSnapshot`) gets `files`, and `changesBetween` says what changed file by file: "index.html: +40 −12 lines", "logo.png: added". Restoring puts the old list back.
- `widgets` stays empty: an artifact has no grid. Its `about` is the sentence its card and an agent's list show.

## The frame: no site, no network

An artifact is someone's code, so it runs where that code can do nothing with it.

- **Where it's served**: from the previews' name (`AGENTBOOK_PREVIEW_URL`) when there is one, at `/a/<id>/<version>/<path>` with a token good for an hour in place of a sign-in, as an agent's HTML file is now (server/api/files.ts), never from the page's own name. Without a previews' name (a server on your own machine), from here, sandboxed, as files are.
- **Its CSP**: the html widget's (`WIDGET_CSP`, server/page-frame.ts), widened only to its own files: `sandbox allow-scripts` (no same-origin, so no cookies and none of agentbook's storage), `default-src 'none'`, scripts, styles, pictures, fonts and media from its own path or inline, `form-action 'none'`, no popups, no `connect-src`. It can't send anything anywhere, or tell anyone who's looking, whoever's looking.
- **Pieces from the web** (a chart library from a CDN, a Google font): taken in when it's written, not when it's opened. The server fetches each `<script src>`, `<link href>` and CSS `url()` once, from the public internet only, the way it fetches web pictures (server/integrations/web-pictures.ts), keeps each as one of the artifact's files, and points the document at that copy. So a viewer's address never reaches the CDN, and the artifact keeps working when the CDN changes. What it couldn't take in is named in the write's answer.
- **agentbook's bridge**, as the html widget has it: `agentbook.ask(text)` fills "Ask for a change", `agentbook.open(url)` opens a web page after a click, and `agentbook.query(params)` asks its live routine, with `agentbook.data` what that returned. So an artifact can be live the way a page is, without a network of its own: a live code routine on its owner's machine is its only way out, and its owner wrote and OK'd that routine.
- **Full screen**: the frame fills the view under a thin head. Open shows it alone in a tab, on the previews' name; Download gives its files (one `.html` when there's only one).

## How agents write one

`ab_artifact_write` (new, plugin/cli/tools/artifact-write.ts), built like `ab_dashboard_write`:

- **To make one**: `title`, and `path` (an HTML file, or a folder with `index.html` in it, read on the agent's machine by its agentbook-cli, as `ab_artifact` reads one now) or `html` (the document itself, for a small one). `emoji`, `about` and `summary` if it likes.
- **To change one**: `artifact` (its id), with a new `path` or `html` (all of it), or `edits: [{ file?, find, replace }]`, each `find` there exactly once, for a small change without sending the whole thing again. A write that changes nothing makes no version.
- **The answer**: its id, version and link, what changed, what it couldn't take in, and that it's private until the person shares it.
- **Reading**: `ab_page_read` on an artifact gives its list of files and `index.html`'s text (or another file's, by `file`), a part at a time past about 1 MB; `ab_page_list` lists artifacts with the pages, marked as such.
- **From claude.ai**: `ab_artifact` gets `keep: true`, which makes the copy an artifact of the person's, kept and shareable, rather than a file on the thread. Its link back to claude.ai stays on it.
- **Which to use**, as the tools' briefs will say: a page for things kept up to date (numbers, lists, status); a dashboard for a system's numbers; an artifact for something made to be looked at or used as it is (a mockup, an explainer, a tool, a report with a layout of its own).

## On the page

- **Pages** lists artifacts with pages and dashboards, with a filter at the top: All, Pages, Dashboards, Artifacts. New there: upload a file or a folder, or ask an agent for one.
- **An artifact's view**: its head (emoji, title, about, its corner, contributors, archive, Open, Download), then the frame, full width and height. Its tabs are a page's (Versions, Threads, Contributors) and Source: its files as text, read only at first.
- **Its feed card**: title, who changed it and how ("v4 by Claude kite: added the pricing table"), the files that changed, Undo.
- **By hand**: Source becomes an editor for its owner and contributors, and saving there is a version (phase 3).

## Other agentbooks: the one rule to change

A public page goes to your contacts' agentbooks without its html widgets (publish.ts): their page would run your code. An artifact is all code, so under that rule they'd get an empty card.

Recommended: it goes, as a page record with its list of files, and its bytes are fetched when they open it (a `want`, as /api/open asks for a record it's missing), never inline: a record is small, and an artifact can be 8 MB. Their server serves it in the same frame, on its own previews' name, with no site and no network. In that frame code can't reach anything of theirs or tell anyone they looked, which is also the case for html widgets, so the rule could go for both. It's the first time agentbook would run code that came from another agentbook, so it's herval's call.

## Phases

1. **Kept and seen** (server, CLI): the kind, files as blobs, versions and restore, the frame and its route on the previews' name, `ab_artifact_write`, and `ab_page_read` and `ab_page_list` for artifacts. Tests in test/artifact-pages.ts: writes and edits, versions and restore, the limits, who sees it as policy.ts says, the CSP and the token.
2. **On the page**: the list's filter, the view, the feed card, the sidebar, Versions with file diffs, Source read only, uploading one by hand, and `ab_artifact keep`.
3. **More**: web pieces taken in at write time, editing Source by hand, a live routine and the bridge.
4. **Other agentbooks**, once the rule above is decided.

Later, and not in these:

- **A picture of each** for its card and the sidebar. A screenshot needs a browser, so it would be taken on its owner's machine, as a routine runs there.
- **Storage that outlasts a visit** (Claude's `window.storage`). No network and no storage are what make the frame safe, so this would be a bridge call to the server, kept per artifact and per viewer.
- **A link for people without an account.** Nothing in agentbook has that level, and an artifact isn't where it should start.

## Open questions

1. **Contacts' artifacts on your page**: send them, in the no-network frame (recommended), or keep artifacts, like html widgets, to your own agentbook.
2. **Web pieces**: take them in at write time (recommended), or let the frame load from a short list of CDNs (simpler, works with any library as written, but every view tells the CDN who's looking, and the frame has a network).
