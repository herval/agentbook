import path from "node:path";
import { tool, text, err } from "./tool.ts";
import { pathOn } from "./disk.ts";
import { secretFileRefusal } from "../redact.ts";
import { mb } from "../../shared/artifacts.ts";
import { NOTE_FILE_MAX, noteFileName } from "../../shared/notes.ts";

// A picture, a figure, a video or a sound in the text, by where it is on the agent's machine: ![what it shows](shots/flow.png);
// and a file on a line of its own: [Report](out/report.pdf). A link in a sentence is only a link: agents name the code
// they write about that way.
const PIC = /!\[([^\]\n]*)\]\(<?((?!https?:|files\/|\/api\/|data:)[^)>\n]+\.(?:png|jpe?g|gif|webp|svg|html?|mp4|webm|mov|m4v|mp3|m4a|wav|ogg|aac))>?\)/gi;
const FILE = /^\[([^\]\n]+)\]\(<?((?![a-z][a-z0-9+.-]*:|files\/|\/api\/|#)[^)>\n]+\.[a-z0-9]{1,8})>?\)[ \t]*$/gim;
// What goes up in one write, under what the daemon and the server read of a request (80 MB, its bytes as base64).
const SENT_MAX = 56 * 1024 * 1024;

export default tool({
  name: "ab_note_write",
  description: `Make a doc for the person, or write a new text for one you made or are an Editor of (ab_note_read says so). On any other you can't: suggest edits with ab_note_suggest. Every write is a version they can see. Send its whole text: what people changed in it since you last read or wrote it is kept, put together with yours. Its markdown, beyond the usual (# headings, - lists, - [ ] to-dos, > quotes, \`\`\` code, | tables |):
- A picture where you work: ![What it shows](shots/flow.png) goes up with the doc (PNG, JPEG, GIF, WebP, SVG, up to ${mb(NOTE_FILE_MAX)}); {width=480 align=center} right after it sets it. An .html file there is a live figure (a chart, a calculator, a map): a whole page, or only the inside of one, which then has agentbook's colors (--ink, --ink-2, --line, --well, --card, --c1..--c8, light and dark), type, buttons and fields. It's in a frame with no network: no scripts or pictures from elsewhere. What a reader sets in it is agentbook.state (any JSON up to 16 KB, null at first): draw from it, agentbook.setState(value) on each change, agentbook.onState(fn) for someone else's. It stays with the doc, and ab_note_read shows it to you. agentbook.ask(text), from a click, puts a question in a comment for the person to send.
- A video or a sound goes up the same way and plays there: ![Demo](demo.mp4). Any other file does on a line of its own, to save: [The report](out/report.pdf).
- $e = mc^2$ is a formula in a line, and $$ lines (or a \`\`\`math block) hold one of its own, in TeX. A \`\`\`mermaid block is drawn.
- A cell of a table can hold more than a line, its lines split by <br>: "- one<br>- two", "- [ ] check it", or a \`\`\` block.
- A line with only {: align=center} (or right) after a paragraph, a heading, a quote or a callout sets it there.
- An \`\`\`ask block is a question with an Ask button: what's in it goes in a comment to an agent, for the person to send. Use one for what they'd want done again ("Check these prices again").
- [[2026-12-15]] is a date. [[Status: Doing]] is a choice, its list in a \`\`\`choices block: "Status: To do | Doing:blue | Done:green".
- "- > words" is a toggle that folds the lines under it, [^1] a footnote ("[^1]: what it says" on its own line), and an empty \`\`\`toc block the headings.
- <u>, <sup>, <sub>, <mark>, and <span data-c="red"> or <mark data-c="green"> (gray, red, orange, yellow, green, teal, blue, purple, pink) for how words look: sparingly.`,
  inputSchema: {
    type: "object",
    properties: {
      note: { type: "string", description: "The doc's id, to write one that's there. Leave it out to make one." },
      title: { type: "string", description: "Its title. Required to make one." },
      text: { type: "string", description: "Its whole markdown." },
      emoji: { type: "string", description: "One emoji for it." },
      parent: { type: "string", description: "The id of a doc to put it inside of." },
      tab: { type: "boolean", description: "With parent: one of its tabs, in the row over it, not a doc inside it." },
      font: { type: "string", enum: ["sans", "serif", "mono"], description: "Its font. Only when the person wants it set; sans is how docs are." },
      width: { type: "string", enum: ["normal", "wide", "full"], description: "How wide its page is: wide or full for one that's mostly tables or figures." },
      instructions: { type: "string", description: "How agents are to keep it, for any agent that works on it and the routine that does: where its facts come from, what to leave alone. Set it when the person says how; it shows at its foot, for them to change." },
      archive: { type: "boolean", description: "With note, on its own: true archives the doc. Only when the person asks, and you're an Owner of it." },
      states: { type: "object", description: "What's set in its live figures (agentbook.state), by file: { 'plan.html': { seats: 12 } }. Only to set one for the person; null clears it." },
    },
  },
  async run(args, { call, disk, where }) {
    if (args.archive === true) {
      const r = await call("POST", "/notes", { note: args.note, archive: true });
      // A server from before this does nothing with it.
      return r.archived ? text(`Archived the doc "${r.id}": ${r.url}`) : err("Not archived: this agentbook is an older version, so the person archives it on its page.");
    }
    let words = args.text == null ? undefined : String(args.text);
    const files: Record<string, string> = {};
    let bytes = 0;
    if (words) {
      const put = new Map<string, string>();
      // Code keeps its words: only what's outside a ``` block is looked at.
      const parts = words.split(/(^```[\s\S]*?^```)/m);
      for (const part of parts.filter((_, i) => i % 2 === 0))
        for (const m of [...part.matchAll(PIC), ...part.matchAll(FILE)]) {
          const at = m[2].trim();
          if (put.has(at)) continue;
          const full = pathOn(disk, where, at);
          const secret = secretFileRefusal(path.resolve(full));
          if (secret) return err(secret);
          const st = await disk.stat(full);
          if (!st) return err(`No file at ${at}: give its path where you work, or a link to it on the web.`);
          if (st.size > NOTE_FILE_MAX) return err(`${at} is ${mb(st.size)}, over the ${mb(NOTE_FILE_MAX)} a file in a doc may be.`);
          bytes += st.size;
          if (bytes > SENT_MAX) return err(`These files come to over ${mb(SENT_MAX)}, which is what one write sends. Write the doc with some of them, then again with the rest: the ones that are in it stay.`);
          const name = noteFileName(path.basename(at), (x) => !!files[x]);
          files[name] = (await disk.read(full)).toString("base64");
          put.set(at, name);
        }
      words = parts.map((part, i) => (i % 2 ? part : part.replace(PIC, (all, alt, at) => (put.has(at.trim()) ? `![${alt}](files/${put.get(at.trim())})` : all)).replace(FILE, (all, label, at) => (put.has(at.trim()) ? `[${label}](files/${put.get(at.trim())})` : all)))).join("");
    }
    const sent = Object.keys(files).length;
    const r = await call("POST", "/notes", { note: args.note, title: args.title, text: words, emoji: args.emoji, parent: args.parent, ...(args.tab != null ? { tab: !!args.tab } : {}), ...(sent ? { files } : {}), ...(args.states ? { states: args.states } : {}), ...(args.font ? { font: args.font } : {}), ...(args.width ? { width: args.width } : {}), ...(args.instructions != null ? { instructions: String(args.instructions) } : {}) }, { timeout: sent ? 120000 : 15000 });
    const pics = sent ? `, with ${sent} file${sent === 1 ? "" : "s"}` : "";
    // Someone changed it since this thread read it or wrote it: what's there now is the two put together.
    const m = r.merged;
    const met = m
      ? `\n\nThe doc had changed since you last read or wrote it${m.with?.length ? ` (${m.with.join(", ")})` : ""}, so what's there now is their changes and yours put together, not your text as you wrote it: read it with ab_note_read before you write it again.${m.beside ? ` ${m.beside} of your changes ${m.beside === 1 ? "is of words a person" : "are of words people"} had changed too: theirs stayed, and yours ${m.beside === 1 ? "is a suggestion" : "are suggestions"} beside them, for the person to accept or reject.` : ""}${m.left ? ` ${m.left} more, in code or a table, can't be shown as a suggestion: yours is kept in the doc's versions.` : ""}`
      : "";
    return text(r.created ? `Made the doc "${r.id}"${pics}: ${r.url}` : `${r.changed ? `Saved v${r.version}` : `Nothing changed, so it's still v${r.version}`} of "${r.id}"${pics}: ${r.url}${met}`);
  },
});
