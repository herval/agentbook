// ab_artifact_write (design/artifacts.md): an artifact is a page whose body is an HTML document of its own, with the
// files it loads, which agentbook shows in a frame with no network. Its files are read here, on the machine the agent
// works on (`disk`), and go up whole; a small change can be edits instead, which the server makes to the files it has.

import { tool, text, err } from "./tool.ts";
import type { Disk } from "./tool.ts";
import { pathOn } from "./disk.ts";
import { filesFromDisk } from "../artifact-files.ts";
import { ARTIFACT_BYTES, ARTIFACT_FILES, ARTIFACT_INDEX, mb } from "../../shared/artifacts.ts";
import { BOARD_JSON } from "../../shared/board.ts";
import { CANVAS_JSON, boardFiles, bringIn } from "../../shared/canvas.ts";
import { DOC_MD } from "../../shared/doc-package.ts";
import { GRID_JSON, isGrid } from "../../shared/grid-package.ts";
import { RELIC_JSON, relicSays } from "../../shared/relic.ts";
import { DECK_JSON } from "../../shared/deck.ts";
import { DESIGN_JSON } from "../../shared/design-system.ts";
import { MODEL_JSON, isModel } from "../../shared/model.ts";
import { SHEET_JSON } from "../../shared/sheet.ts";

// An artifact's files from where the agent names: an HTML file (its index.html), a .zip, or a folder, with an
// index.html in it, a canvas's canvas.json, a deck's deck.json, a whiteboard's board.json, a design system's
// design-system.json or a 3D model's model.json (agentbook adds the viewer), a PowerPoint file, an Excel file or a CSV, or a .glb; or an Open Relics package of any type (.relic). -> { files } or { error }.
export async function filesAt(disk: Disk, where: string): Promise<{ files: Record<string, Buffer>; skipped?: string[]; notes?: string[] } | { error: string }> {
  const r = await filesFromDisk(disk, where);
  if ("error" in r || r.files[ARTIFACT_INDEX] || r.files[CANVAS_JSON] || r.files[DECK_JSON] || r.files[SHEET_JSON] || r.files[BOARD_JSON] || r.files[DESIGN_JSON] || r.files[DOC_MD] || isModel(Object.keys(r.files)) || isGrid(r.files[GRID_JSON]?.toString("utf8"))) return r;
  // A whiteboard as Open Artifacts keeps one: a file for each element.
  if (boardFiles(Object.keys(r.files))) {
    const b = bringIn(r.files);
    return "error" in b ? b : { files: Object.fromEntries(Object.entries(b.files).map(([p, x]) => [p, Buffer.from(x)])) };
  }
  if (r.files[MODEL_JSON]) return { error: `${where} has a model.json, but none of its shapes: the .stl of each part, or the scene's .glb. Put them beside it.` };
  return { error: `${where} has no ${ARTIFACT_INDEX}: it's what opens. Give the folder it's in, or the HTML file itself.` };
}

// What came of a package that's a doc's or a grid of widgets' (server/api/packages.ts): the record it became, and what
// changes one.
export function recordSaid(r: { kind?: string; id?: string; url?: string; tabs?: number; comments?: number; notes?: string[] }, verb: string, more: string[] = []): string {
  const doc = r.kind === "doc";
  return [
    `${verb} the ${r.kind} "${r.id}"${doc && (r.tabs || 0) > 1 ? `, with its ${r.tabs} tabs` : ""}${r.comments ? ` and ${r.comments} comment${r.comments === 1 ? "" : "s"}` : ""}: ${r.url}`,
    `It's private until the person shares it: ${doc ? "ab_note_write" : "ab_dashboard_write"} changes it.`,
    ...(r.notes || []),
    ...more,
  ]
    .filter(Boolean)
    .join("\n");
}

// What a write answered of a design system: what's in the one it made or changed, and the copy of the one it follows.
type DesignSaid = { design?: string; follows?: { follows: { files: string; title: string; version: number }; left: string[] } };
export function designNote({ design: d, follows: f }: DesignSaid): string {
  return [
    d ? `\nIt's a design system: ${d}. Another artifact is drawn with it by naming its id as design.` : "",
    f ? `\nIt follows "${f.follows.title}" (v${f.follows.version}), whose files are its ${f.follows.files}/: read ${f.follows.files}/AGENTS.md and README.md there before you draw with it. A later version of it comes in when you write design again.` : "",
    f?.left.length ? `\nIts pictures were too many to come: ${f.left.join(", ")} stayed out. Copy the ones you need beside your own files.` : "",
  ].join("");
}

export default tool({
  name: "ab_artifact_write",
  description: `Make or change an artifact: a page that's an HTML document of your own (an interactive explainer, a small app, a visualization, a game), with the files it loads by a relative path (app.js, style.css, data.json, pictures). Read ab_artifact_guide first, once a session: the frame's rules and how to make it look designed rather than generated; once it's written, look at it once with ab_artifact_check and fix what that finds. agentbook shows it in a frame of its own, sandboxed and with no network: its scripts run, but it loads and fetches only its own files. A <script src>, stylesheet, font or picture it links on the web (a CDN, Google Fonts) is taken in when it's written: fetched once and kept as one of its files, which the answer names if it couldn't. A module's import from a URL isn't, so put those in its files. It's private until the person shares it, and every write is a version they can see and restore.
- In it, window.agentbook: agentbook.open(url) opens a web page in a new tab (a link to the web already does), agentbook.ask(text) fills the person's "Ask for a change" box, and agentbook.data, agentbook.on(fn) and await agentbook.query(params) are what its live routine returns: ab_routine_write with page (its id) and schedule "live 30s", code that returns { data }. That's how it shows live numbers without a network of its own.
- What people do in it can stay: await relic.use("db") keeps rows that everyone who has it open sees change, relic.use("user") says who's looking, and self, assets and downloads save its files, uploads and exports. ab_artifact_guide, topic data, says how; ab_artifact_data reads and fills its rows. A tracker, a vote, a form or a checklist needs it: without it, what they enter is gone when they leave.
- To make one: a title, and path (an HTML file, or the folder with its index.html and the files it loads; up to ${ARTIFACT_FILES} files and ${mb(ARTIFACT_BYTES)}) or html (one self-contained document).
- A canvas, several screens side by side to pan, zoom and open (a redesign, a flow, directions to choose from): a folder with a canvas.json and an HTML file for each screen, and no index.html, which is agentbook's viewer. ab_artifact_guide, topic canvas, says how.
- Slides, a deck to page through, present and change by hand: a folder with a deck.json, a deck.css and slides/<id>.html for each slide, and no index.html. ab_artifact_guide, topic slides, says how. A PowerPoint file (.pptx) as path becomes one.
- A Sheet, from an Excel file or a CSV (.xlsx, .csv, .tsv) as path, its formulas working. ab_sheet makes one of your own, and reads and changes any.
- A whiteboard, shapes joined by arrows that people move and add to: a folder with a board.json and a rows.json. ab_artifact_guide, topic whiteboard, says how; ab_artifact_data reads and changes one.
- A design system, what other artifacts are drawn with (colors, type, components, logos): a folder with a design-system.json, a design.tokens.json, a README.md and components/<Name>/. ab_artifact_guide, topic design-system, says how to make, change and follow one.
- A 3D model: parts to turn, pull apart, resize, test and print, a scene to look around in (a room, a product, a film made in Blender), or both: a folder with a model.json, an .stl for each part and one .glb for the scene. A .glb by itself as path becomes one. ab_artifact_guide, topic 3d, says how.
- To draw with a design system of the person's: design, its id (ab_page_list). Its files come in as ds/<id>/, which yours load from there (<link rel="stylesheet" href="ds/<id>/tokens.css">); read the topic first. When the person has one for what you're making, use it.
- A dashboard with a layout of its own: the folder also has a dashboard.json, which names where its numbers come from (queries on the person's connectors, saved widgets, files, rows) and its filters, and agentbook gives its page dash and d3 to draw them with. ab_artifact_guide, topic dashboard, says how; a plain grid of panels is ab_dashboard_write.
- Any of these from another tool, as an Open Relics package (.relic) or its folder: path. A doc.md there makes a doc, and a dashboard.json with panels a dashboard grid. Its relic.json names it, so title can be left out.
- To change one: artifact (its id), and path or html (all of its files: the ones you leave out are gone), or edits: [{ file?, find, replace }] (index.html unless file says; each find there exactly once), for a small change. title, emoji and about change on their own too.
- ab_page_read reads one: its files, and one file's text. Use ab_dashboard_write for a grid of saved widgets and connector queries.`,
  inputSchema: {
    type: "object",
    properties: {
      artifact: { type: "string", description: "The artifact's id, to change one. Leave it out with a title to make one." },
      title: { type: "string", description: "Its title. Required to make one." },
      emoji: { type: "string", description: "One emoji for it." },
      about: { type: "string", description: "A sentence on what it is." },
      path: { type: "string", description: "An HTML file, the folder with its index.html (or a canvas's canvas.json, a deck's deck.json, a whiteboard's board.json, a design system's design-system.json, a 3D model's model.json) and the files it loads, a .zip or .relic of one, a .pptx, an .xlsx, a .csv or a .glb, where you work." },
      html: { type: "string", description: "The whole document, for one that's a single file." },
      edits: { type: "array", items: { type: "object" }, description: "Changes to its files: [{ file?: 'app.js', find: 'exact text, once in it', replace: 'new text' }]." },
      design: { type: "string", description: "The id of the design system it follows from now on: a copy of it as it is now goes in ds/<id>/, in place of the one there. With artifact alone, takes its newest version. 'none' stops following." },
      from: { type: "string", description: "To make one copied from somewhere: its link there (a ChatGPT site's, https://….chatgpt.site), which it then shows." },
      summary: { type: "string", description: "What this version changed, past tense: 'Added a dark mode'." },
    },
  },
  brief: "ab_artifact_write: an HTML page of your own (an explainer, a small app, a visualization) kept on agentbook as a page, in a sandboxed frame with no network; private until shared, every write a version.",
  async run(args, { call, disk, where }) {
    const given = [args.path, args.html, args.edits].filter((x) => x != null && x !== "").length;
    if (given > 1) return err("Give its files one way: path, html, or edits.");
    const untitled = () => err("A new artifact needs a title (or artifact: its id, to change one).");
    if (!args.artifact && !args.title && !args.path) return untitled();
    if (args.design != null && !args.artifact && !given) return err("A new artifact that follows a design system still needs its own files: path or html.");
    if (!args.artifact && !given) return err("A new artifact needs its files: path (an HTML file, or the folder with its index.html) or html.");
    let files: Record<string, Buffer> | null = null;
    let skipped: string[] = [];
    let notes: string[] = [];
    if (args.path) {
      const r = await filesAt(disk, pathOn(disk, where, String(args.path)));
      if ("error" in r) return err(r.error);
      files = r.files;
      skipped = (r as { skipped?: string[] }).skipped || [];
      notes = r.notes || [];
      // A package's own title will do: its relic.json's, or its doc's, its grid's, its design system's or its model's.
      if (!args.artifact && !args.title && !relicSays(files[RELIC_JSON]?.toString("utf8")).title && !files[DOC_MD] && !files[DESIGN_JSON] && !isModel(Object.keys(files)) && !isGrid(files[GRID_JSON]?.toString("utf8"))) return untitled();
    } else if (typeof args.html === "string" && args.html) {
      if (Buffer.byteLength(args.html) > ARTIFACT_BYTES) return err(`That's over the ${mb(ARTIFACT_BYTES)} an artifact may hold.`);
      files = { [ARTIFACT_INDEX]: Buffer.from(args.html, "utf8") };
    }
    const body = {
      artifact: args.artifact,
      title: args.title,
      emoji: args.emoji,
      about: args.about,
      summary: args.summary,
      ...(args.from ? { from: args.from } : {}),
      ...(args.design != null && args.design !== "" ? { design: args.design } : {}),
      // A package was made elsewhere: what's wrong in one is said, and doesn't stop it.
      ...(/\.(zip|relic)$/i.test(String(args.path || "")) ? { brought: true } : {}),
      ...(args.edits != null ? { edits: args.edits } : {}),
      ...(files ? { files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, b.toString("base64")])) } : {}),
    };
    const r = await call("POST", "/artifacts", body, { timeout: 120000 });
    const lines = (r.lines || []).filter((l) => l.add || l.del).map((l) => `${l.path} +${l.add} −${l.del}`);
    const what = `${r.files} file${r.files === 1 ? "" : "s"}, ${mb(r.bytes || 0)}${lines.length ? `; ${lines.join(", ")}` : ""}`;
    const missed: { url: string; why: string }[] = r.web?.missed || [];
    const web = `${r.web?.taken ? `\nTook in ${r.web.taken} piece${r.web.taken === 1 ? "" : "s"} from the web, as its own files.` : ""}${missed.length ? `\nCouldn't take in ${missed.length === 1 ? "a piece" : `${missed.length} pieces`} from the web, so ${missed.length === 1 ? "it doesn't" : "they don't"} load in its frame: ${missed.slice(0, 6).map((m) => `${m.url} (${m.why})`).join("; ")}${missed.length > 6 ? `, and ${missed.length - 6} more` : ""}. Put ${missed.length === 1 ? "it" : "them"} in its files instead.` : ""}`;
    const left = skipped.length ? `\nLeft out (hidden, or a name an artifact can't have): ${skipped.slice(0, 10).join(", ")}${skipped.length > 10 ? `, and ${skipped.length - 10} more` : ""}.` : "";
    if (r.kind) return text(recordSaid(r, "Made", [left.trim(), ...notes]));
    const rows = `${r.started ? `\nPut its rows.json's ${r.started} row${r.started === 1 ? "" : "s"} in it.` : ""}${r.comments ? `\nAdded ${r.comments} comment${r.comments === 1 ? "" : "s"} from its comments.json.` : ""}`;
    const design = designNote(r);
    const more = `${rows}${design}${left}${web}${[...notes, ...(r.notes || [])].map((n) => `\n${n}`).join("")}`;
    if (r.created) return text(`Made the artifact "${r.id}" (v1, ${what}): ${r.url}\nIt's private until the person shares it. Change it with artifact: "${r.id}" (edits for a small change); look at it with ab_artifact_check.${more}`);
    return text(`${r.changed ? `Saved v${r.version} of "${r.id}" (${what})` : `Nothing changed on "${r.id}", so no new version (it's still v${r.version})`}: ${r.url}${more}`);
  },
});
