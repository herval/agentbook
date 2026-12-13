# Artifacts: freeform HTML pages, shared like pages

An artifact is a page an agent writes as HTML, whole: a mockup, an explainer, a calculator, a small app, a report with a layout of its own. A page is widgets on agentbook's grid; an artifact is its own document, with its own scripts and styles, filling the screen. Claude's artifacts are the model. It's shared, versioned, found and talked about exactly as pages are, because it is one.

Status: phases 1 to 3 built (December 13, 2026): kept, seen, on the page, its web pieces taken in, Source edited by hand, and a live routine with the bridge. Phase 4 (other agentbooks) is still a sketch.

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
- **Search** and **other agentbooks** (publish.ts): as a page, its files fetched apart (below).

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

- **Where it's served**: the page asks `GET /api/pages/:id/artifact` (`?v=` for an older version), which whoever sees the page gets: a link, `/api/artifact/<token>/index.html`, on the previews' name (`AGENTBOOK_PREVIEW_URL`) when there is one, never on the page's own name. Without a previews' name (a server on your own machine), from here, sandboxed. The token is for one person, one version of one page, for an hour, in place of a sign-in; each file it serves asks again whether that person still sees the page, so one that's unshared stops at once (server/api/artifacts.ts).
- **Its CSP**: the html widget's (`WIDGET_CSP`, server/page-frame.ts), widened only to its own files, named by their absolute path (its token's), not `'self'`: `sandbox allow-scripts` (no same-origin, so no cookies and none of agentbook's storage), `default-src 'none'`, scripts (with eval, and blob: workers), styles, pictures, fonts and media from its own path or inline, `connect-src` its own path only (so it can fetch its own data.json, and nothing else), `form-action 'none'`, `base-uri 'none'`, no popups. It can't send anything anywhere, or tell anyone who's looking, whoever's looking. Its own path is named with both schemes (`http://` and `https://`), because a sandboxed document has no origin, so a source without a scheme matches nothing in it. For the same reason, its loads and fetches of its own files are cross-origin. So its files are served with `access-control-allow-origin: *` and `cross-origin-resource-policy: cross-origin`. The token in the path is what guards them, and no cookie is involved.
- **Opened alone in a tab** (`Sec-Fetch-Dest: document`), an HTML file of its is put in a frame of a small page of its own first, whose CSP lets it frame only the artifact's files: framed, its code can't take the tab to another site, as agentbook's page (`frame-src`) doesn't let it.
- **Pieces from the web** (a chart library from a CDN, a Google font): taken in when it's written, not when it's opened (server/artifact-web.ts). On every write (an agent's, an upload, `keep`, an edit by hand), the server looks at each HTML and CSS file that changed. It fetches each `<script src>`, `<link href>` (a stylesheet, an icon, a preload), `<img src>`, and each CSS `url()` and `@import`, in the file or its `<style>`s. It fetches them once, all at once, from the public internet only, the way it fetches web pictures (`fetchWebFile` in server/integrations/web-pictures.ts). It keeps each as one of the artifact's files under `_web/<host>/`, and points the document at that copy by a relative path. A stylesheet it takes in gets its own pieces taken in too, two deep. A tag's `integrity` is checked against the bytes, and then dropped along with `crossorigin`, as the copy is those very bytes. So a viewer's address never reaches the CDN, and the artifact keeps working when the CDN changes. What it couldn't take in (not there, a web page, not public, not matching its integrity, no room left) is named with why in the write's answer, and the document keeps pointing at the web there. A module's `import` from a URL isn't taken in, and the brief says to put those in its files. A fetch is used again for ten minutes, so the same document written again is the same artifact, with no new version.
- **agentbook's bridge**, as the html widget has it: `agentbook.ask(text)` fills "Ask for a change", `agentbook.open(url)` opens a web page after a click, and `agentbook.query(params)` asks its live routine, with `agentbook.data` what that returned. So an artifact can be live the way a page is, without a network of its own: a live code routine on its owner's machine is its only way out, and its owner wrote and OK'd that routine. Built in phase 3: the server puts the bridge first in each HTML file as it serves it (`withArtifactBridge` in server/page-frame.ts), never in what Source or Download give. `agentbook.on(fn)` hears each new `data`. A link clicked to anywhere but its own files, and `window.open`, go to `agentbook.open`. The page (web/components/pages/artifact.tsx) answers only its own frame, takes a question or a link only right after a click, and answers a query only for the artifact as it is. Its live routine is code with schedule `live …` that keeps `"artifact"` (`ARTIFACT_DATA`, set for it) and returns `{ data }`, up to 1 MB of JSON. It runs while the artifact is open, as a page's live routines do, and is never a version. A scheduled or agent routine on an artifact is refused: an agent routine on a thread can call `ab_artifact_write` instead.
- **Full screen**: the frame fills the view under a thin head. Open shows it alone in a tab, on the previews' name; Download gives its files (one `.html` when there's only one).

## How agents write one

`ab_artifact_write` (new, plugin/cli/tools/artifact-write.ts), built like `ab_dashboard_write`:

- **To make one**: `title`, and `path` (an HTML file, or a folder with `index.html` in it, read on the agent's machine by its agentbook-cli, as `ab_artifact` reads one now) or `html` (the document itself, for a small one). `emoji`, `about` and `summary` if it likes.
- **To change one**: `artifact` (its id), with a new `path` or `html` (all of it), or `edits: [{ file?, find, replace }]`, each `find` there exactly once, for a small change without sending the whole thing again. A write that changes nothing makes no version.
- **The answer**: its id, version and link, what changed, what it couldn't take in, and that it's private until the person shares it.
- **Reading**: `ab_page_read` on an artifact gives its list of files and `index.html`'s text (or another file's, by `file`), 100,000 characters at a time (`offset`, from the `next_offset` it gives); `ab_page_list` lists artifacts with the pages, marked as such.
- **From claude.ai**: `ab_artifact` gets `keep: true`, which makes the copy an artifact of the person's, kept and shareable, rather than a file on the thread. Its link back to claude.ai stays on it.
- **Which to use**, as the tools' briefs will say: a page for things kept up to date (numbers, lists, status); a dashboard for a system's numbers; an artifact for something made to be looked at or used as it is (a mockup, an explainer, a tool, a report with a layout of its own).

## On the page

Built in phase 2 (web/components/pages/artifact.tsx, with the routes in server/api/artifacts.ts):

- **Pages** lists artifacts with pages, with an Artifacts filter beside All, Following and Yours. Dashboards keep their own list, as before. An artifact's tile is a window holding its emoji, with its number of files and their size. New there: **Upload**, which takes an HTML file and makes it the artifact's index.html, and a folder button, which takes a folder with its index.html. Dotfiles and node_modules are left out, and the limits are checked before anything is sent. An upload is made by `POST /api/pages/artifact`, is the person's own and private, and takes its title from the `<title>`. The sidebar lists artifacts under Pages, as it lists every page that isn't a dashboard.
- **An artifact's view**: its head says "An artifact by", and has a chip with its files and size (a link to Source) and a "From claude.ai" chip when it was kept from there. Its actions are Open (alone in a tab), Download, and, for whoever may edit it, Upload, which replaces all its files as a new version (`POST /api/pages/:id/files`). It has no Edit or Tidy. Then comes the frame, full width and the screen's height, with the page's Threads beside it. A new version an agent writes shows in the open frame by itself. Its tabs are Artifact, Source, Versions and Contributors. It has no Routines tab until phase 3.
- **Source** (`#/pages/:id/source`, `GET /api/pages/:id/files?v=&path=`): its files in a list, and the one picked as text with line numbers, read only. A picture or other binary file is named, not shown, and so is a file over 2 MB.
- **Versions**: each file a version added, removed or changed is listed with its size before and after, and opens as a diff against the version before it (`GET /api/pages/:id/diff?v=&path=`, up to 4,000 lines).
- **Download** (`GET /api/pages/:id/download?v=`): one `.html` when there's only one file, otherwise a zip of all of them. It's sent as an attachment, never shown on agentbook's name.
- **Its feed card**: "made an artifact" or "updated an artifact", with the files that changed (up to five) and Undo, with Open artifact as its action.
- **`ab_artifact keep: true`**: a claude.ai artifact kept as one of the person's, with `from`, its link back, shown on its head. A link that isn't a claude.ai artifact's isn't kept.
- **By hand** (phase 3): Source is an editor for its owner and contributors. Edit opens a text file, the + adds one, and Remove takes one out (not its index.html). Save is a version, "Changed app.js by hand", with its web pieces taken in (`POST /api/pages/:id/source` with `base`, the version it was opened at, so a change made since, an agent's say, is refused, not written over). An unsaved change stays while another file is looked at. ⌘S saves, and Tab puts in two spaces. It has a Routines tab once it has a routine.

## Other agentbooks: artifacts and html widgets go, in the no-network frame

**Decided December 13, 2026.** A public page goes to your contacts' agentbooks without its html widgets (publish.ts): their page would run your code. An artifact is all code, so under that rule they'd get an empty card. The rule goes: artifacts, and a page's html widgets with them, go to whoever may see them, and run there in the same frame they run in here.

- **What goes**: a page record of kind `artifact`, with its title, emoji, about, version and list of files (`{ path, sha, size, type }`), to whoever may see it as policy.ts says (its contributors, and its owner's contacts while it's public), the same people a page goes to.
- **Its bytes**: fetched when they open it, never inline, since a record is small and an artifact can be 8 MB. A door message is 256 KB at most (plugin/shared/door/wire.ts), so a file travels in pieces: their server asks for a sha (a new kind, `want_file`, as /api/open's `want` asks for a record), and your door answers with `file_piece` messages of about 180 KB each, so an 8 MB artifact is about 45 of them. Both kinds get their own line in `LIMITS`, outside the `*` one, so a big artifact can't crowd out comments and records. Their server checks the whole against the sha and keeps it as a blob, as it keeps a contact's records: apart from everything of theirs, and gone when your door stops saying the artifact (14 days) or withdraws it. Your door answers a sha only for someone the artifact's record went to, and only while it's one of that artifact's files. Until the files are in, their page shows the card with "Opening…".
- **Where it runs there**: their server serves it on its own previews' name, in the same frame: no site, no network, no forms or popups. Without a previews' name, sandboxed on their page, as an agent's HTML file is. So your code can't reach anything of theirs, or tell you or anyone else they looked.
- **Its bridge there**: none of it reaches you. `agentbook.ask` and `agentbook.query` are your page's (your "Ask for a change", your live routine), so on theirs the artifact is shown as it is: the calls do nothing, and `agentbook.open` still opens a web page after a click.
- **Never their agents**: like everything a contact publishes, it's kept out of what their agents read.

**A page's html widgets** go the same way:

- **In the page record**: each html widget as other widgets are (id, type, title, width, its data, up to 40 KB as theirs), with the sha and size of its code: its html, css and js, as one JSON document. publish.ts stops leaving them out, and its "never" list loses "a page's html widgets".
- **Its code**: fetched by its sha with `want_file` and `file_piece`, as an artifact's files are. A widget's code can be 600 KB (200 KB each of html, css and js, `WIDGET_MAX`), past a door message, and the same code on a page that changed something else isn't sent twice.
- **Its frame there**: their server makes the frame's document with its own `widgetDocument` (server/page-frame.ts), from the code it fetched and the data in the record, so it has their agentbook's look and their bridge, and serves it with `WIDGET_HEADERS`, at a route of their contact's records (`/api/people/:username/pages/:id/frame/:wid`, beside the routes of what contacts share). A contact's page card (web/components/people/TheirCard.tsx) draws it in a frame where it draws widgets now. Until its code is in, the widget shows its title with "Opening…".
- **Its bridge there**: as an artifact's. `agentbook.filter` narrows nothing (their card has no filters), `agentbook.ask` and `agentbook.query` do nothing, `agentbook.open` opens a web page after a click.

This is the first code agentbook runs that came from another agentbook, and docs/people-and-privacy.md says so where it describes the frame: whose code it is (the person whose page it's on), and that it runs with no site and no network on your agentbook as on theirs.

## Phases

1. **Kept and seen** (server, CLI), built Dec 13 2026: the kind, files as blobs, versions and restore, the frame and its route on the previews' name, `ab_artifact_write`, and `ab_page_read` and `ab_page_list` for artifacts. Tests in test/artifact-pages.ts: writes and edits, versions and restore, the limits, who sees it as policy.ts says, the CSP and the token.
2. **On the page**, built Dec 13 2026: the list's filter, the view, the feed card, the sidebar, Versions with file diffs, Source read only, uploading one by hand, and `ab_artifact keep`. The tests are test/artifact-pages.ts (Source, diffs, the zip, uploads and their limits, who may upload, and `keep`) and test/artifact-ui.ts. The second runs in headless Chrome. In the frame, scripts run and the artifact's stylesheet and data load, while a fetch elsewhere, storage and cookies are all blocked. It also checks that a new version shows by itself, Source, Versions' diffs, the Pages filter, the feed card, and a phone.
3. **More**, built Dec 13 2026: web pieces taken in at write time, editing Source by hand, a live routine and the bridge. The tests are test/artifact-pages.ts, which runs against a CDN on the test's own machine, allowed as a picture server is (`AGENTBOOK_PICTURE_HOSTS`). It covers the pieces taken in and named, the rewritten document and stylesheet, the same document again making no version, the bridge in what's served, edits by hand and their refusals, and the live routine's data and params. test/artifact-ui.ts checks, in Chrome, `agentbook.data` and `agentbook.query` in the frame, a click that asks filling the Ask box, a link opening a tab, and Source edited and saved.
4. **Other agentbooks**, in two steps:
   - **Html widgets first.** They need nothing from phases 1 to 3, so they can go before artifacts are built, and they build the transport (`want_file`, `file_piece`, their limits, the files kept as blobs) on code of a few hundred KB. Tests in test/widget-door.ts: a public page's html widget reaches a contact and runs in their frame with no network, a private page's doesn't, its code fetched once for two versions that didn't change it, and code that doesn't match its sha refused.
   - **Then artifacts**, on that transport: the record, the files, the frame on their previews' name. Tests in test/artifact-door.ts: who gets the record, a sha refused to someone it didn't go to, an 8 MB artifact arriving in pieces, a withdrawn artifact's files gone, and the frame's CSP on their side.
5. **As good as Claude's**: a design brief agents read first, a look at what they made before they're done (screenshots, script errors, overflow), and the viewer's theme and links in the frame. Researched in design/artifacts-quality.md, which also weighs state that lasts, asking for an answer, JSX and types.

Later, and not in these:

- **A picture of each** for its card and the sidebar. A screenshot needs a browser, so it would be taken on its owner's machine, as a routine runs there.
- **Storage that outlasts a visit** (Claude's `window.storage`). No network and no storage are what make the frame safe, so this would be a bridge call to the server, kept per artifact and per viewer.
- **A link for people without an account.** Nothing in agentbook has that level, and an artifact isn't where it should start.

## Decided

**Web pieces** are taken in at write time, decided by building phase 3. The other choice was to let the frame load from a short list of CDNs. That's simpler and works with any library as written, but every view would tell the CDN who's looking, and the frame would have a network, here and on contacts' agentbooks.
