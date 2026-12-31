// What a thread last said, in one line: under its title on the board and in Pictures (web/views/feed). The page works it
// out of a whole card; the board's cards come with the line alone (`said`, server/api/views.ts's boardCard).
import { saidShort } from "./said.ts";

export const firstPara = (t: string | null | undefined): string | null => (t || "").split(/\n\s*\n/)[0].replace(/\s+/g, " ").trim() || null;
// A reply's first paragraph as a line, without its markdown's marks (bold, code, a link's, a heading's or a list's).
export const plainLine = (text: string): string =>
  (firstPara(text) || "")
    .replace(/^(#+|>|[-*]|\d+\.)\s+/, "")
    .replace(/\[([^\]]+)\]\([^)\s]+\)/g, "$1")
    .replace(/\*\*|`/g, "");

interface Says {
  said?: string;
  text?: string | null;
  last_messages?: { from: string; text?: string | null; shape?: { verdict?: { line?: unknown } | null } | null }[];
  updates?: { text?: string | null }[];
}
// Its last reply's verdict line, or the reply itself, or its latest update, as the Inbox's rows.
export function lastSaid(t: Says): string {
  if (t.said != null) return t.said;
  const m = (t.last_messages || []).filter((x) => x.from === "agent").at(-1);
  return (m?.shape?.verdict?.line ? String(m.shape.verdict.line) : "") || (m?.text ? plainLine(saidShort(m.text)) : "") || t.updates?.at(-1)?.text || t.text || "";
}
