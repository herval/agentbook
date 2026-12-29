// What of a question fits in a compact row's box (views/feed/CompactThread.tsx), and how it's answered there. A box is a
// couple of lines and its buttons. A question they can't show (a long command, a list to pick several from) is in the box
// whole, as its thread has it, with its answers; folded, it has none, only the button that opens it again. A reply that
// asks opens first too: nothing is answered that you haven't seen whole.
// Pure, for the page and its tests (test/row-ask.ts).
import type { Question, TurnShape } from "../../plugin/shared/types.ts";
import { nextOf } from "../components/thread/reply-choices.ts";

// As long as something can be and still be a line or two of it; a button, and how many of them.
const LINE = 140;
const LABEL = 40;
const BUTTONS = 4;
const line = (t: string | null | undefined) => !t || (t.length <= LINE && !t.trim().includes("\n"));

// The start of a command that's folded, so the row says what it's about: its first line, as much of it as a line has.
export const startOf = (t: string) => `${t.trim().split("\n")[0].slice(0, 80).trimEnd()}…`;

export interface RowAsk {
  // Its answers, right on the box: its choices as buttons, a box to type in, a file to choose; "" when they're only in
  // the whole question, which the box starts with.
  how: "buttons" | "text" | "file" | "";
  // The button that opens it: "" when there's nothing more to see.
  open: string;
}
export function rowAsk(q: Pick<Question, "kind" | "detail" | "preview" | "mcp" | "fields"> & Partial<Pick<Question, "vault">>, choices: { label: string; detail?: string | null }[]): RowAsk {
  const whole = line(q.detail) && line(q.preview);
  // A call to an MCP server: what it would send is a line for each of its arguments, which the box starts with.
  if (q.mcp) return Object.keys(q.mcp.args).length ? { how: "", open: "Show all" } : { how: "buttons", open: "" };
  // A change to your Vault: which keys they are is what the box starts with.
  if (q.vault && q.kind === "approve") return { how: "", open: "Show all" };
  if (q.kind === "permission" || q.kind === "approve") return whole ? { how: "buttons", open: "" } : { how: "", open: "Show all" };
  if (q.kind === "multi") return { how: "", open: `Pick from ${choices.length}` };
  if (q.kind === "choice") {
    if (!whole) return { how: "", open: "Show all" };
    if (choices.length > BUTTONS || choices.some((c) => c.label.length > LABEL)) return { how: "", open: `Pick from ${choices.length}` };
    // What each means is a line of its own in the thread: the buttons are here, and that's a press away.
    return { how: "buttons", open: choices.some((c) => c.detail) ? "Compare" : "" };
  }
  // A form is in the box whole; folded, it says how much there is to fill in.
  if (q.fields) return { how: "", open: q.fields.length === 1 ? "Fill in" : `Fill in ${q.fields.length} fields` };
  if (q.kind === "secret") return { how: "", open: q.vault ? "Replace the key" : "Add the key" };
  if (!whole) return { how: "", open: "Answer" };
  return { how: q.kind === "file" ? "file" : "text", open: "" };
}

// A reply that ended its turn asking is answered in the reply itself: what the button that opens it says.
export function rowReply(sh: TurnShape | null | undefined): string {
  const cards = (sh?.cards || []).filter((c) => c.actions?.length).length;
  const pics = sh?.compare?.kind === "options" ? sh.compare.pictures?.length || 0 : 0;
  const steps = sh?.move?.steps?.length || 0;
  const next = nextOf(sh).filter((o) => o.whose === "me").length;
  const picks = [cards, pics, next].find((n) => n > 1);
  return steps > 1 ? `${steps} steps` : picks ? `Pick from ${picks}` : "Read reply";
}
