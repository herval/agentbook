// What of a question fits in a compact row's box (views/feed/CompactThread.tsx), and how it's answered there. A box is a
// couple of lines and its buttons; what they can't show (a long command, a draft, a list to pick several from) opens in
// the box first, as its thread has it, and its answers are there: nothing is answered that you haven't seen whole.
// Pure, for the page and its tests (test/row-ask.ts).
import type { Question, TurnShape } from "../../plugin/shared/types.ts";

// As long as something can be and still be a line or two of it; a button, and how many of them.
const LINE = 140;
const LABEL = 40;
const BUTTONS = 4;
const line = (t: string | null | undefined) => !t || (t.length <= LINE && !t.trim().includes("\n"));

// The start of a command that opens first, so the row says what it's about: its first line, as much of it as a line has.
export const startOf = (t: string) => `${t.trim().split("\n")[0].slice(0, 80).trimEnd()}…`;

export interface RowAsk {
  // Its answers, right on the box: its choices as buttons, a box to type in, a file to choose; "" when it opens first.
  how: "buttons" | "text" | "file" | "";
  // The button that opens it: "" when there's nothing more to see.
  open: string;
}
export function rowAsk(q: Pick<Question, "kind" | "detail" | "preview">, choices: { label: string; detail?: string | null }[]): RowAsk {
  const whole = line(q.detail) && line(q.preview);
  if (q.kind === "permission" || q.kind === "approve") return whole ? { how: "buttons", open: "" } : { how: "", open: "See it all" };
  if (q.kind === "multi") return { how: "", open: `Pick from ${choices.length}` };
  if (q.kind === "choice") {
    if (!whole) return { how: "", open: "See it all" };
    if (choices.length > BUTTONS || choices.some((c) => c.label.length > LABEL)) return { how: "", open: `Pick from ${choices.length}` };
    // What each means is a line of its own in the thread: the buttons are here, and that's a press away.
    return { how: "buttons", open: choices.some((c) => c.detail) ? "Compare" : "" };
  }
  if (q.kind === "secret") return { how: "", open: "Add the key" };
  if (!whole) return { how: "", open: "Answer" };
  return { how: q.kind === "file" ? "file" : "text", open: "" };
}

// A reply that ended its turn asking: what the button that opens it says, and whether it's answered in the reply itself
// (a draft's Send, steps to do, cards, times or pictures to pick from, lines to tick), not with the replies it suggests.
export function rowReply(sh: TurnShape | null | undefined): { open: string; inside: boolean } {
  const cards = (sh?.cards || []).filter((c) => c.actions?.length).length;
  const pics = sh?.compare?.kind === "options" ? sh.compare.pictures?.length || 0 : 0;
  const steps = sh?.move?.steps?.length || 0;
  const inside = !!(steps || cards || pics || sh?.drafts?.length || sh?.slots?.times?.length || sh?.verdict?.calls?.length || sh?.verdict?.open?.length);
  const open = steps > 1 ? `${steps} steps` : cards > 1 ? `Pick from ${cards}` : pics > 1 ? `Pick from ${pics}` : "Read it";
  return { open, inside };
}
