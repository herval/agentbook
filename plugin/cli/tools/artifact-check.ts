// ab_artifact_check (design/artifacts-quality.md): a look at an artifact once it's written, as its person will see it.
// agentbook's server opens it in headless Chrome (server/artifact-look.ts) wide and on a phone, light and dark, and
// answers with what went wrong (script errors, files that didn't load or that its frame refused, a page wider than
// the screen, an empty first screen, a dark theme that stays light) and pictures of its first screen. Of a deck: each
// slide, and what's wrong in it. Of a whiteboard: the same of each of its pages. Of a design system: each component's
// preview.

import { tool, err } from "./tool.ts";
import type { Result } from "./tool.ts";

export default tool({
  name: "ab_artifact_check",
  description: "Look at an artifact as its person will see it, once you've written it: agentbook opens it in a headless browser, as its frame shows it, wide (1280 px) and on a phone (390 px), light and dark. The answer is what went wrong (script errors, files that didn't load, what the frame refused because it has no network, a page wider than the screen, an empty first screen, a dark theme that stays light), then pictures of its first screen (wide in light and on a phone in dark; all: true for all four). For slides it opens each one instead: words past its edge or out of their box, text too small to read, and a picture of them all. For a Sheet it reads the cells too: formulas that come to an error, text where the column has numbers, what a column is too narrow to show. For a whiteboard it says which elements overlap, whose words don't fit and which arrows go nowhere or through something, with a picture of each page. For a design system it opens every component's preview, light and dark: which draw nothing or are cut off, what its files name that isn't there, and pictures of its page. It runs on a copy of the page's rows, so nothing its page writes stays. Look once, fix what it found, and stop.",
  inputSchema: {
    type: "object",
    properties: {
      artifact: { type: "string", description: "The artifact's id." },
      version: { type: "number", description: "A version of it to look at; the one it's at, by default." },
      all: { type: "boolean", description: "Pictures of all four views, not two." },
    },
    required: ["artifact"],
  },
  brief: "ab_artifact_check: look at an artifact once it's written (errors, overflow, light and dark, pictures), then fix what it finds.",
  async run(args, { call }) {
    if (!args.artifact) return err("Which artifact? artifact: its id.");
    const r = await call("POST", "/artifacts/check", { artifact: String(args.artifact), version: args.version, all: !!args.all }, { timeout: 150000 });
    const out: Result = { content: [{ type: "text", text: String(r.text || "Looked at it.") }] };
    for (const p of r.pictures || []) {
      if (typeof p?.jpeg !== "string") continue;
      out.content.push({ type: "text", text: `${p.view}:` });
      out.content.push({ type: "image", data: p.jpeg, mimeType: "image/jpeg" });
    }
    return out;
  },
});
