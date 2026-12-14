// A Mermaid diagram as an agent sends it (ab_diagram's mermaid, a diagram widget's), or writes it (a ```mermaid
// block in a Markdown file, a note, an update): its source, checked here as far as agentbook can without Mermaid
// itself: that it names a kind of diagram Mermaid draws on its first line, and isn't too long. Whether Mermaid can
// parse it is Mermaid's to say (lib/mermaid-check.ts), before a tool takes it (cli/mcp.ts) and after an agent writes a
// file (hooks/hook.ts): one it can't shows on GitHub and on agentbook as its text with Mermaid's error, not a diagram.

// The words a diagram starts with, by their first part ("graph TD", "stateDiagram-v2" and "xychart-beta" start with one).
export const MERMAID_KINDS = [
  "flowchart", "graph", "sequenceDiagram", "stateDiagram", "classDiagram", "erDiagram", "gantt", "timeline", "mindmap",
  "journey", "gitGraph", "pie", "quadrantChart", "xychart", "sankey", "block", "packet", "kanban", "architecture",
  "requirementDiagram", "C4Context", "C4Container", "C4Component", "C4Dynamic", "C4Deployment", "radar", "treemap",
  "venn", "ishikawa", "usecase", "treeView", "swimlane", "wardley", "railroad", "cynefin", "eventmodeling",
] as const;
export const MERMAID_MAX = 10000;

// Its first line that says something: past a --- front matter ---, %% comments and %%{init}%% directives.
function firstLine(src: string): string {
  const lines = src.split("\n");
  let i = 0;
  if (lines[0]?.trim() === "---") {
    const end = lines.findIndex((l, k) => k > 0 && l.trim() === "---");
    i = end < 0 ? lines.length : end + 1;
  }
  for (; i < lines.length; i++) {
    const l = lines[i].trim();
    if (l && !l.startsWith("%%")) return l;
  }
  return "";
}

// The source as it's kept (a ```mermaid fence around it taken off), and the kind it names, or what's wrong.
export function mermaidOf(v: unknown): { src?: string; kind?: string; error?: string } {
  if (typeof v !== "string" || !v.trim()) return { error: "mermaid should be a Mermaid diagram's source, as text." };
  let src = v.replace(/\r\n?/g, "\n").trim();
  const fenced = src.match(/^```\s*mermaid[^\n]*\n([\s\S]*?)\n?```$/i);
  if (fenced) src = fenced[1].trim();
  if (src.length > MERMAID_MAX) return { error: `mermaid is ${src.length} characters; keep it under ${MERMAID_MAX}, or split it in two.` };
  const first = firstLine(src);
  const word = first.split(/[\s:;{]/)[0];
  const kind = MERMAID_KINDS.find((k) => word === k || word.startsWith(`${k}-`) || (k === "requirementDiagram" && word === "requirement"));
  if (!kind) return { error: `mermaid should start with the kind of diagram (flowchart LR, sequenceDiagram, stateDiagram-v2, classDiagram, erDiagram, gantt, timeline, mindmap, journey, gitGraph, pie, quadrantChart, xychart-beta, sankey-beta, block-beta, kanban…), not ${JSON.stringify(first.slice(0, 40))}.` };
  return { src, kind };
}

// A diagram found in a text: its source, the line of the text it starts on (a block's fence), and how many lines of
// the text come before its source, to say where in the text a line of the diagram is.
export interface FoundDiagram {
  src: string;
  line: number;
  offset: number;
}

// The diagrams in a Markdown text: each ```mermaid (or ~~~mermaid) block, as GitHub and agentbook draw them. Another
// block is passed over whole, so a ```mermaid shown inside a ````markdown one isn't a diagram. One left open runs to
// the end, as Markdown has it.
export function mermaidBlocks(text: string): FoundDiagram[] {
  const lines = text.replace(/\r\n?/g, "\n").split("\n");
  const found: FoundDiagram[] = [];
  for (let i = 0; i < lines.length; i++) {
    const open = lines[i].match(/^(\s*)(`{3,}|~{3,})(.*)$/);
    if (!open) continue;
    const [, indent, fence, info] = open;
    if (fence[0] === "`" && info.includes("`")) continue; // code in a line, not a block
    const close = new RegExp(`^\\s*${fence[0] === "`" ? "`" : "~"}{${fence.length},}\\s*$`);
    let end = i + 1;
    while (end < lines.length && !close.test(lines[end])) end++;
    if (/^\s*mermaid(?![\w-])/i.test(info)) {
      const src = lines.slice(i + 1, end).map((l) => (l.startsWith(indent) ? l.slice(indent.length) : l.trimStart())).join("\n");
      if (src.trim()) found.push({ src, line: i + 1, offset: i + 1 });
    }
    i = end;
  }
  return found;
}

// The diagrams in a file an agent wrote: a Markdown file's blocks, or a .mmd file whole.
export function mermaidInFile(file: string, text: string): FoundDiagram[] {
  if (/\.(mmd|mermaid)$/i.test(file)) return text.trim() ? [{ src: text, line: 1, offset: 0 }] : [];
  if (/\.(md|mdx|markdown)$/i.test(file)) return mermaidBlocks(text);
  return [];
}

// The diagrams in what an agent sends a tool, with where each is in it: every `mermaid` it gives (ab_diagram's, a
// diagram widget's or attachment's), and every ```mermaid block in its text (an update, a note, a markdown widget).
// Twenty at most.
export function mermaidInArgs(args: unknown): (FoundDiagram & { at: string })[] {
  const found: (FoundDiagram & { at: string })[] = [];
  const walk = (v: unknown, at: string, depth: number) => {
    if (found.length >= 20 || depth > 8) return;
    if (typeof v === "string") {
      if (/mermaid/i.test(v)) for (const d of mermaidBlocks(v)) found.push({ ...d, at });
    } else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${at}[${i}]`, depth + 1));
    else if (v && typeof v === "object")
      for (const [k, x] of Object.entries(v)) {
        const here = at ? `${at}.${k}` : k;
        const m = k === "mermaid" && typeof x === "string" ? mermaidOf(x) : null;
        if (m?.src) found.push({ src: m.src, line: 1, offset: 0, at: here });
        else if (!m) walk(x, here, depth + 1);
      }
  };
  walk(args, "", 0);
  return found.slice(0, 20);
}

// What Mermaid's parser calls what it found, said as what it is.
const TOKENS: Record<string, string> = {
  NEWLINE: "the end of a statement (a line break, or a ;)",
  SEMI: "a ;",
  EOF: "the diagram's end",
  PS: "a (",
  PE: "a )",
  SQS: "a [",
  SQE: "a ]",
  DIAMOND_START: "a {",
  DIAMOND_STOP: "a }",
  STR: "a quoted text",
};

// Mermaid's error, in a line: where (with `offset`, the line in what holds the diagram too), what it was reading there,
// and what it found instead of what it expected, which for a ; or a line break is the end of a statement.
export function mermaidWhy(message: string, offset = 0, of = "the file"): string {
  const lines = message.split("\n").map((l) => l.trim()).filter(Boolean);
  let head = (lines[0] || "Mermaid can't parse it").replace(/:$/, "");
  if (offset) head = head.replace(/\bon line (\d+)/, (m, n) => `${m} (line ${Number(n) + offset} of ${of})`);
  const near = lines.slice(1).find((l) => !/^-*\^$/.test(l) && !/^Expecting\b/.test(l));
  const got = message.match(/\bgot '([^']+)'/)?.[1];
  const found = got ? TOKENS[got] || `'${got}'` : "";
  return `${head}${near ? `, at "${near}"` : ""}${found ? `: it found ${found} there` : ""}`.slice(0, 400);
}

// What most often breaks an agent's diagram.
export const MERMAID_TIPS = `In a sequence diagram, a ; ends a message or a note: reword it, or write #59; for a semicolon. In a flowchart, put a label that holds ( ) [ ] { } or ; in "double quotes".`;
