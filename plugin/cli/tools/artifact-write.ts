// ab_artifact_write (design/artifacts.md): an artifact is a page whose body is an HTML document of its own, with the
// files it loads, which agentbook shows in a frame with no network. Its files are read here, on the machine the agent
// works on (`disk`), and go up whole; a small change can be edits instead, which the server makes to the files it has.

import path from "node:path";
import { tool, text, err } from "./tool.ts";
import type { Disk } from "./tool.ts";
import { pathOn } from "./disk.ts";
import { secretFileRefusal } from "../redact.ts";
import { ARTIFACT_BYTES, ARTIFACT_FILES, ARTIFACT_INDEX, artifactPath, mb } from "../../shared/artifacts.ts";

// Folders a page's files never come from.
const SKIP_DIRS = new Set(["node_modules", ".git"]);

// An artifact's files from where the agent names: an HTML file (its index.html), or a folder with an index.html,
// and every file under it. -> { files: { [path]: bytes } } or { error }.
export async function filesAt(disk: Disk, where: string): Promise<{ files: Record<string, Buffer> } | { error: string }> {
  const secret = secretFileRefusal(where);
  if (secret) return { error: secret };
  const st = await disk.stat(where);
  if (st) {
    if (!/\.html?$/i.test(where)) return { error: `${where} isn't an HTML file. Give the HTML file itself, or the folder its index.html is in.` };
    if (st.size > ARTIFACT_BYTES) return { error: `${where} is ${mb(st.size)}, over the ${mb(ARTIFACT_BYTES)} an artifact may hold.` };
    return { files: { [ARTIFACT_INDEX]: await disk.read(where) } };
  }
  if (!disk.list) return { error: `The files where you work can't be listed from here: give the HTML file's path, or its html.` };
  const top = await disk.list(where);
  if (!top) return { error: `Nothing at ${where}.` };
  const files: Record<string, Buffer> = {};
  const skipped: string[] = [];
  let bytes = 0;
  const walk = async (dir: string, rel: string, entries: { name: string; dir: boolean }[]): Promise<string | null> => {
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const p = rel ? `${rel}/${e.name}` : e.name;
      const full = path.join(dir, e.name);
      if (e.name.startsWith(".") || SKIP_DIRS.has(e.name)) {
        skipped.push(p);
        continue;
      }
      if (e.dir) {
        const inner = await disk.list!(full);
        const why = inner ? await walk(full, p, inner) : null;
        if (why) return why;
        continue;
      }
      if (!artifactPath(p) || secretFileRefusal(full)) {
        skipped.push(p);
        continue;
      }
      if (Object.keys(files).length >= ARTIFACT_FILES) return `${where} has more than the ${ARTIFACT_FILES} files an artifact may hold.`;
      const size = (await disk.stat(full))?.size ?? 0;
      bytes += size;
      if (bytes > ARTIFACT_BYTES) return `${where}'s files are over the ${mb(ARTIFACT_BYTES)} an artifact may hold.`;
      files[p] = await disk.read(full);
    }
    return null;
  };
  const why = await walk(where, "", top);
  if (why) return { error: why };
  if (!files[ARTIFACT_INDEX]) return { error: `${where} has no ${ARTIFACT_INDEX}: it's what opens. Give the folder it's in, or the HTML file itself.` };
  return { files, ...(skipped.length ? { skipped } : {}) };
}

export default tool({
  name: "ab_artifact_write",
  description: `Make or change an artifact: a page that's an HTML document of your own (an interactive explainer, a small app, a visualization, a game), with the files it loads by a relative path (app.js, style.css, data.json, pictures). Read ab_artifact_guide first, once a session: the frame's rules and how to make it look designed rather than generated; once it's written, look at it once with ab_artifact_check and fix what that finds. agentbook shows it in a frame of its own, sandboxed and with no network: its scripts run, but it loads and fetches only its own files. A <script src>, stylesheet, font or picture it links on the web (a CDN, Google Fonts) is taken in when it's written: fetched once and kept as one of its files, which the answer names if it couldn't. A module's import from a URL isn't, so put those in its files. Like any page, it's private until the person shares it, and every write is a version they can see and restore.
- In it, window.agentbook: agentbook.open(url) opens a web page in a new tab (a link to the web already does), agentbook.ask(text) fills the person's "Ask for a change" box, and agentbook.data, agentbook.on(fn) and await agentbook.query(params) are what its live routine returns: ab_routine_write with page (its id) and schedule "live 30s", code that returns { data }. That's how it shows live numbers without a network of its own.
- To make one: a title, and path (an HTML file, or the folder with its index.html and the files it loads; up to ${ARTIFACT_FILES} files and ${mb(ARTIFACT_BYTES)}) or html (one self-contained document).
- To change one: artifact (its id), and path or html (all of its files: the ones you leave out are gone), or edits: [{ file?, find, replace }] (index.html unless file says; each find there exactly once), for a small change. title, emoji and about change on their own too.
- ab_page_read reads one: its files, and one file's text. A page of widgets is ab_page_write; numbers from a system, ab_dashboard_write.`,
  inputSchema: {
    type: "object",
    properties: {
      artifact: { type: "string", description: "The artifact's id, to change one. Leave it out with a title to make one." },
      title: { type: "string", description: "Its title. Required to make one." },
      emoji: { type: "string", description: "One emoji for it." },
      about: { type: "string", description: "A sentence on what it is." },
      path: { type: "string", description: "An HTML file, or the folder with its index.html and the files it loads, where you work." },
      html: { type: "string", description: "The whole document, for one that's a single file." },
      edits: { type: "array", items: { type: "object" }, description: "Changes to its files: [{ file?: 'app.js', find: 'exact text, once in it', replace: 'new text' }]." },
      summary: { type: "string", description: "What this version changed, past tense: 'Added a dark mode'." },
    },
  },
  brief: "ab_artifact_write: an HTML page of your own (an explainer, a small app, a visualization) kept on agentbook as a page, in a sandboxed frame with no network; private until shared, every write a version.",
  async run(args, { call, disk, where }) {
    const given = [args.path, args.html, args.edits].filter((x) => x != null && x !== "").length;
    if (given > 1) return err("Give its files one way: path, html, or edits.");
    if (!args.artifact && !args.title) return err("A new artifact needs a title (or artifact: its id, to change one).");
    if (!args.artifact && !given) return err("A new artifact needs its files: path (an HTML file, or the folder with its index.html) or html.");
    let files: Record<string, Buffer> | null = null;
    let skipped: string[] = [];
    if (args.path) {
      const r = await filesAt(disk, pathOn(disk, where, String(args.path)));
      if ("error" in r) return err(r.error);
      files = r.files;
      skipped = (r as { skipped?: string[] }).skipped || [];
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
      ...(args.edits != null ? { edits: args.edits } : {}),
      ...(files ? { files: Object.fromEntries(Object.entries(files).map(([p, b]) => [p, b.toString("base64")])) } : {}),
    };
    const r = await call("POST", "/artifacts", body, { timeout: 120000 });
    const lines = (r.lines || []).filter((l) => l.add || l.del).map((l) => `${l.path} +${l.add} −${l.del}`);
    const what = `${r.files} file${r.files === 1 ? "" : "s"}, ${mb(r.bytes || 0)}${lines.length ? `; ${lines.join(", ")}` : ""}`;
    const missed: { url: string; why: string }[] = r.web?.missed || [];
    const web = `${r.web?.taken ? `\nTook in ${r.web.taken} piece${r.web.taken === 1 ? "" : "s"} from the web, as its own files.` : ""}${missed.length ? `\nCouldn't take in ${missed.length === 1 ? "a piece" : `${missed.length} pieces`} from the web, so ${missed.length === 1 ? "it doesn't" : "they don't"} load in its frame: ${missed.slice(0, 6).map((m) => `${m.url} (${m.why})`).join("; ")}${missed.length > 6 ? `, and ${missed.length - 6} more` : ""}. Put ${missed.length === 1 ? "it" : "them"} in its files instead.` : ""}`;
    const left = skipped.length ? `\nLeft out (hidden, or a name an artifact can't have): ${skipped.slice(0, 10).join(", ")}${skipped.length > 10 ? `, and ${skipped.length - 10} more` : ""}.` : "";
    if (r.created) return text(`Made the artifact "${r.id}" (v1, ${what}): ${r.url}\nIt's private until the person shares it. Change it with artifact: "${r.id}" (edits for a small change); look at it with ab_artifact_check.${left}${web}`);
    return text(`${r.changed ? `Saved v${r.version} of "${r.id}" (${what})` : `Nothing changed on "${r.id}", so no new version (it's still v${r.version})`}: ${r.url}${left}${web}`);
  },
});
