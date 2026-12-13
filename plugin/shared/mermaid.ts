// A Mermaid diagram as an agent sends it (ab_diagram's mermaid, a diagram widget's): its source, checked as far as
// agentbook can without Mermaid itself, which only the page loads (web/components/visual/Mermaid.tsx). Here: that it
// names a kind of diagram Mermaid draws on its first line, and isn't too long. A source Mermaid can't parse still
// shows, as its text with Mermaid's error under it.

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
