# Step previews (mock)

herval, 2026-12-02: "can we have previews of those urls when they show up on steps?", on a card's open steps full of `Read /Users/herval/.claude/jobs/9bc108d0/tmp/shots/term-1.png`.

`index.html` is that card built on the repo's own `web/agentbook.css`, with the steps from the screenshot plus a page it read, a file it read and a page it opened. It shows three columns: Today, A and B. `index.html?only=a` shows one column, `&peek` shows A's hover, and `phone.html?v=today,a,b` shows each at 390px. The pictures in `img/` are three of that thread's real screenshots of the demo, scaled down.

Screenshots: `desktop.png`, `phones.png`, `a-hover.png`.

## What changes on a step

| Step | Today | A and B |
| --- | --- | --- |
| Read or Edit a file | `Read web/components/thread/Live.tsx`, wrapping on a phone | **Live.tsx** with `web/components/thread` after it, quieter. A tap opens it in the viewer (`openPeek`). On a phone the folder is hidden. |
| A picture it read, a screenshot | `Read /Users/…/term-1.png`, and on the card nothing to see | **term-1.png**, and the picture: A puts it at the row's end (64×40, bigger on hover on a desktop); B puts it under the row (208 wide). A tap opens the viewer, whose arrows go through the thread's other pictures. |
| A page it read (WebFetch) | `Read xtermjs.org` | The page's favicon and title, its host after it. A tap opens the page. |
| A page it opened in a browser | `Use claude-in-chrome navigate` | **Open** with the page's favicon and title, its host after it (`localhost:5181`: the port is what you want to know). |
| The live line | `Read /U…` | `Read term-1.png`, and in A on a desktop the picture, small. |

## My pick: A

It keeps the list as dense as it is today, and every picture still shows. B makes four screenshots take a phone's whole screen.

## Built: A

herval, 2026-12-02: "Go with A. Picture on the row". How it differs from the mock:

- **A globe, not a favicon.** The picture proxy (`web-pictures.ts`) serves only png, jpeg, gif and webp, and most favicons are .ico or .svg.
- **Page titles come from two places.** A browser's result names its page (Claude in Chrome's tab list, Playwright's "Page Title"), even when that comes in a later result from the same tab; `transcript.ts` keeps it on the step as `page`. For a page on the public internet that its result didn't name (a WebFetch), the server's unfurl reads its title once, as it already does for link cards. A page on the agent's own machine or network is never fetched: it shows its host and path.
- **No bigger picture on hover.** A click opens the viewer instead.
- **The steps carry what they name:** `path` (absolute), or `url` and `page`. Other runtimes' tools get them through `runtimes/kit/steps.ts` `toolLink`.

Screenshots from the demo (finch's steps): `built-card-desktop.png`, `built-card-phone.png`, `built-page-steps.png`.

## What building it took (the plan, before)

- **Pictures:** the steps on a thread's page already carry `images`, and `/api/sessions/<id>/images/<step>/<i>` serves them. The page draws them only as the small `step-pics` chip (`Sections.tsx`), and the card's `StepLi` (`Live.tsx`) doesn't draw them at all. This part is web only (if the card's `/steps` read carries `images` too: check that first).
- **Names and folders:** a step needs what it named, not only its title. Add something like `link: { path } | { url }` to the step in `plugin/cli/transcript.ts` (Read, Edit, Write, NotebookEdit, WebFetch, and a browser's navigate), and send it with the step.
- **Page titles and favicons:** from the tool's result when it says them (a browser's navigate usually does). Otherwise the host and path, without a favicon. Nothing fetches the page again just to preview it.
- **The browser's navigate title** ("Use claude-in-chrome navigate") should become `Open <host>` in `describeTool` anyway, even without the rest of this.
