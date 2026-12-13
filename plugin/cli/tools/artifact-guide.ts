// ab_artifact_guide: what an agent reads before it writes an artifact (design/artifacts-quality.md): the rules of
// agentbook's frame, how to design a page that looks made by a good studio rather than generated, and how to draw a
// diagram. Plain text, the same for every agent, answered here without asking the server.
//
// In agentbook's own words. What it says about design draws on what makes Claude's artifacts good, and on Anthropic's
// frontend-design skill (github.com/anthropics/skills, Apache-2.0).

import { ARTIFACT_BYTES, ARTIFACT_FILES, mb } from "../../shared/artifacts.ts";
import { tool, text } from "./tool.ts";

const FRAME = `# agentbook's frame

An artifact is index.html and the files it loads by a relative path (app.js, style.css, data.json, pictures): up to ${ARTIFACT_FILES} files and ${mb(ARTIFACT_BYTES)}. Write it in a folder where you work and hand ab_artifact_write the folder; fix it later with edits.

It runs in a frame with no site and no network:
- It loads and fetches only its own files. A <script src>, stylesheet, Google Font or picture you link on the web is fetched once as you write it and kept as one of its files; the answer names any it couldn't. A module's import from a URL isn't, so put that file in the folder. Load a library as a UMD build pinned to an exact version, before the script that uses it, and only when it does real work.
- No cookies, localStorage or IndexedDB (they throw: wrap them in try, and work without them). No alert, confirm or prompt: build a dialog into the page. A form never submits: handle submit in script and call preventDefault. No downloads, clipboard or popups: show the text to select instead of a Copy button.
- A link to the web (<a href>) opens in a new tab, as does window.open; agentbook.open(url) does too, from a click.
- window.agentbook: agentbook.ask(text) puts a question in the page's "Ask for a change" box, from a click, for the person to send (put what the page shows in it). agentbook.data is what its live routine returned, agentbook.on(fn) hears each new one, and await agentbook.query(params) asks again (ab_routine_write with its page, schedule "live 30s", code returning { data }). It never has a network of its own.
- agentbook sets data-theme="light" or "dark" on <html>, and keeps it in step with its own theme: the page must read well in both, and with neither (then prefers-color-scheme decides).
- It fills the screen under a thin head, about 700px wide beside its threads, or a phone's 390px: no sideways scroll at either.
- Give it a <title> (two to four words, the person's own name for it if they gave one), a viewport meta, and right after the title <meta name="agentbook:search" content="...">: two or three plain sentences on what it is, what you do in it and how it looks, which agentbook's search reads.
- Everything to be read is there at load, without waiting for a scroll. Values from data are text, never markup: set them with textContent, or escape & < > " ' before they go in an HTML string.
- When it's written, look once with ab_artifact_check, fix what it finds, and stop.`;

const DESIGN = `# Design

The page is judged in its first second, as work from a good studio would be. A forgettable page is a heading, a paragraph, bordered tiles and a small chart on a pale ground. A designed one isn't longer: its look comes from colour, type and one strong picture, not from more code. The person's words on style come first, then their project's design system, then this.

What the first screen holds:
- One picture, taken from the subject, filling a third to half of the first screen. When they asked for a working thing (a board, a calculator, a planner, a game), that thing is the picture, under a modest title, open mid-use with believable data. Numbers get their finding as the title, then the few figures that matter and the one chart that tells the story, the way a good newspaper sets them. A document opens with its conclusion and what the reader must do. An explainer shows the mechanism working, beside its controls.
- Colour from the subject's own world: one dominant field, one support, one sharp accent, in flat areas that reach the screen's edges and carry down to the last section. Commit to white, a deep tone or a real colour. Text is plainly dark on light or light on dark. The dark theme is the same idea at night, not an inversion.
- Type from the subject's own lettering, any Google Font, with a fallback. Titles 32 to 52px, tight line-height, one colour. Body 16 to 17px, under 70 characters a line; nothing under 13px; labels in sentence case.
- Layout: one balanced first screen with no holes; bands at full width, content up to about 1200px with 16px or more at the sides; columns that end together. Lower sections as finished as the first.

Leave out what marks a page as generated: an all-caps tracked label over every heading, a monospace eyebrow, 01/02/03 on things that aren't steps, one coloured or italic word in a headline, accent bars on cards, identical rounded cards with the same soft shadow, gradient washes, purple gradients, cream with a serif and a terracotta accent, near-black with one acid green or amber, emoji as icons, slogans, " · " strings of metadata, an arrow after every link.

When the subject has no look of its own (software, money, operations, data), take one of these as written:
- Instrument panel. IBM Plex Sans 600 + IBM Plex Sans. White, ink #111418, one signal blue #0a5bd8 for what moved, a pale steel #eef1f5 band behind the figures; night #0b0e12. The headline figure large on the left, its chart across two thirds, the rest in one ruled row.
- Field notebook. Fraunces 600 + Source Sans 3. Paper #fbfaf6, ink #1d1b16, one moss #3f6b35 for the finding, rules in #d9d4c5; night #15140f. Title and finding at the top left, one large drawing or chart, notes in a narrow column beside it.
- Transit map. Manrope 800 + Manrope. White, ink #10131a, three line colours (#e2231a, #0098d4, #00a650) used only for what they stand for; night #0c0f14. One big diagram full width, labels on the lines, a key-free legend in place.

Cover everything asked at an expert's depth, each fact once. A tool gets the controls a regular user expects (edit, undo, search, presets) and opens mid-use. Show a comparison or a sequence as simple bars or steps, not prose and a table both. Sample content is believable and marked once in a small line; never invent testimonials, credentials or results; public figures carry their source.

Code: write little. Flat CSS on element selectors, short class names, repeated things from an array with map().join(''). Bars and timelines as HTML rows with a % width; an SVG chart drawn at its own width (a ResizeObserver that redraws). One script error blanks every graphic: script last in <body>, wrapped in { }, declare before use. Controls styled, 44px targets, 16px inputs, visible focus; motion off under prefers-reduced-motion. Start from:

:root{color-scheme:light dark;--bg:light-dark(#fff,#0d0f12);--ink:light-dark(#14161a,#e9ebee)}
:root[data-theme=light]{color-scheme:light}:root[data-theme=dark]{color-scheme:dark}
*{box-sizing:border-box;min-width:0}
body{margin:0;background:var(--bg);color:var(--ink);font:16px/1.55 system-ui,sans-serif;overflow-x:clip}
img,svg,canvas{max-width:100%}pre,.scroll{overflow-x:auto}

Go with your first good idea and write it: don't weigh fonts and colours at length first.`;

const EDITORIAL = `# Editorial (a landing page, a game, an app or tool they'll keep or share)

Read the design topic first; this adds to it. Here the person wants a point of view: make opinionated choices and take one real aesthetic risk where it serves the work.

- Before you write, plan in a few lines: 4 to 6 named colours, the faces and their roles, the layout in a sentence. Then ask of each part whether it's what you'd make for any similar page; change the parts that are, and only then write.
- The first screen states the thesis: the most characteristic thing in the subject's world (a live demo, an image, a headline set as an object).
- Type sets the personality: pair a display face and a body face deliberately, not the families you'd use anywhere, and make the type treatment itself memorable.
- Motion: one orchestrated moment (a load sequence, a reveal) beats effects scattered everywhere. Motion that answers what someone did (opening, confirming) is welcome. Fade-and-rise on every section reads as generated.
- Put the boldness in one place and keep everything around it quiet. Match the effort to the direction: maximal needs elaborate execution, minimal needs precise spacing and detail.
- A game or a long form keeps its state across a new version only if you keep it in the page (there's no storage): say so when it matters.`;

const DIAGRAMS = `# Diagrams

Draw the mechanism, not its name: the path a request takes, which parts talk, what changes between two options. A box labelled "cache" says less than the arrow that disappears without it. If a sentence says it faster, write the sentence.

- Comparing options: draw the difference, side by side, so the reader can point at what they're choosing between.
- As much as the decision turns on: three boxes for a one-hop question; the queue, the writer, the reader and the ordering arrow for a migration.
- Label the arrows ("writes", "polls every 30s"); a legend only when one encoding repeats.
- Inline <svg> with a viewBox sized to the content, scaled by CSS (max-width:100%; height:auto). Strokes and text in currentColor, so it themes; one literal colour for the one element that carries the point. Arrowheads as a <marker>. Text 11 to 13px, a word or three; sentences go in the <figcaption>. Align to a grid. role="img" and an aria-label with the same claim as the caption. No script or style inside the SVG.`;

const CHECK = `# Checking it

ab_artifact_check opens it in a headless browser on this machine, as agentbook's frame shows it: wide and on a phone, light and dark. It answers with what went wrong (script errors, files that didn't load, a page wider than the screen, an empty first screen) and pictures of the first screen. Look once, fix what it found and anything that looks plainly off in the pictures, and stop: no loops.`;

const TOPICS: Record<string, string> = { frame: FRAME, design: DESIGN, editorial: EDITORIAL, diagrams: DIAGRAMS, check: CHECK };

export default tool({
  name: "ab_artifact_guide",
  description: "Read before you write an artifact (ab_artifact_write), once a session: the rules of agentbook's frame (no network, the bridge, the theme), and how to design a page that looks made by a good studio rather than generated. topic: frame and design (the default, together), editorial (a landing page, game, app or tool they'll keep), diagrams, check.",
  inputSchema: {
    type: "object",
    properties: {
      topic: { type: "string", enum: ["frame", "design", "editorial", "diagrams", "check"], description: "One topic. Leave it out for frame and design together." },
    },
  },
  brief: "ab_artifact_guide: read before writing an artifact: the frame's rules and how to design it well.",
  async run(args) {
    const t = typeof args.topic === "string" ? TOPICS[args.topic] : null;
    return text(t || `${FRAME}\n\n${DESIGN}\n\nMore: topic editorial (a landing page, game, app or tool), diagrams, check.`);
  },
});
