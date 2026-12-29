// Choices on one reply: when a reply puts more than one decision in front of you (drafts to approve, cards to pick, a
// time slot, picture options, another way for something it decided, what's next, or to-dos with answers), picking one
// puts what it says in the thread's box, a line each, to change before you send (option-lines.ts), instead of the first
// click sending at once and dropping the rest. What it decided and what's next are one card (NextCard,
// reply-shapes.tsx), last on the reply: there even a lone line is ticked, then sent. Two or more picked in it can go in
// parallel: a checkbox by Send, and a line under the message asking its agent to do them at once.
import type { Card, Compare, Draft, DraftKind, OpenItem, ShapeAct, Slots, TurnCall, TurnShape } from "../../../plugin/shared/types.ts";

export interface ChoiceTodo {
  id: string;
  text: string;
  done?: boolean;
  answers?: { label: string; says?: string }[];
}

// What you've picked so far on one reply, before you send it.
export interface ReplyPicks {
  // Draft indices toggled on.
  drafts: Record<number, boolean>;
  // Card index -> action index (at most one entry when cardsPick === "one").
  cards: Record<number, number>;
  // Picked start time for slots, if any.
  slot?: string;
  // Picked picture index for compare options, if any.
  compare?: number;
  // To-do id -> answer index.
  todos: Record<string, number>;
  // Another way picked for something it decided, and a way for something that's next, by index: which of its ways.
  calls?: Record<number, number>;
  open?: Record<number, number>;
}

export const EMPTY_PICKS: ReplyPicks = { drafts: {}, cards: {}, todos: {} };

// What goes under a message whose picks go in parallel: each its own worker, so they don't wait on each other or trip over each
// other's files, and one answer once they're all done.
export const PARALLEL_SAYS = "Do these in parallel: each in a subagent of its own (in a worktree of its own when it changes files), then bring what they did together.";

export const DRAFT_GO: Record<DraftKind, string> = {
  email: "Send",
  pull_request: "Open the pull request",
  invite: "Send the invite",
  message: "Send",
  handover: "Hand it over",
};

export const listOf = (v: string | string[] | null | undefined): string[] => (Array.isArray(v) ? v : v ? [v] : []);

export const draftName = (d: Draft): string =>
  d.kind === "email"
    ? `the email “${d.subject}”`
    : d.kind === "pull_request"
      ? `the pull request “${d.title}”`
      : d.kind === "invite"
        ? `the invite “${d.title}”`
        : d.kind === "handover"
          ? `the handover${d.title ? ` “${d.title}”` : ""}`
          : `the message to ${listOf(d.to).join(", ")}`;

export const DRAFT_SAY: Record<DraftKind, (d: Draft) => string> = {
  email: (d) => `Send the email “${d.subject}” as drafted.`,
  pull_request: (d) => `Open the pull request “${d.title}” as drafted.`,
  invite: (d) => `Send the invite “${d.title}” as drafted.`,
  message: (d) => `Send the message to ${listOf(d.to).join(", ")} as drafted.`,
  handover: (d) => `Hand ${d.title ? `“${d.title}”` : "it"} over as drafted.`,
};

export const draftSays = (d: Draft): string => (d.action ? `${d.action}: ${draftName(d)}, as drafted.` : DRAFT_SAY[d.kind](d));
export const cardSays = (c: Card, a: { label: string; says?: string }): string => a.says || `${a.label}: ${c.title}`;
export const compareSays = (p: Compare["pictures"][number], i: number): string => p.says || `Go with ${p.label || String.fromCharCode(65 + i)}`;
export const slotSays = (sl: Slots, at: string, fmt: (at: string) => string): string => `${sl.action || "Send the invite"} for ${fmt(at)}${sl.title ? ` (${sl.title})` : ""}.`;
export const todoSays = (t: Pick<ChoiceTodo, "text">, a: { label: string; says?: string }): string => {
  const q = t.text.trim();
  return `${q}${/[?!.:]$/.test(q) ? " " : ": "}${a.says || a.label}`;
};

/* ---------- what it decided, and what's next ---------- */

// What's next, a line each: what its verdict says, then the replies it suggests. Claude Desktop's next-step box and older
// plugins send those (`replies`), each something its agent does once you say.
export const nextOf = (sh: TurnShape | null | undefined): OpenItem[] => [...(sh?.verdict?.open || []), ...(sh?.replies || []).map((text): OpenItem => ({ text, whose: "me" }))];
// Whether a reply has that card.
export const hasNextCard = (sh: TurnShape | null | undefined): boolean => !!(sh?.verdict?.calls?.length || nextOf(sh).length);

// Whether a button's label says only what the line it's on does: "Push and update the laptop" beside "Push main to
// GitHub (4 commits), then update the laptop". Small words don't count.
const SMALL = new Set(["a", "an", "and", "at", "by", "for", "from", "in", "it", "now", "of", "on", "or", "the", "them", "then", "this", "to", "too", "with"]);
const wordsOf = (s: string): string[] => (s.toLowerCase().match(/[\p{L}\p{N}]+/gu) || []).filter((w) => !SMALL.has(w));
export function repeats(label: string, line: string): boolean {
  if (label === line) return true;
  const has = new Set(wordsOf(line));
  const said = wordsOf(label);
  return said.length > 0 && said.every((w) => has.has(w));
}

// The ways a line can go, but the one a call took: none for a call it can't take back, or for what's yours to do. What's
// next for its agent with no way of its own is done by saying it.
export const callWays = (c: TurnCall): ShapeAct[] => (c.other ? [c.other, ...(c.more || [])] : []);
export const openWays = (o: OpenItem): ShapeAct[] => (o.whose === "you" ? [] : o.do ? [o.do, ...(o.more || [])] : [{ label: o.text, says: o.text }]);
// What a way picked sends: what it says; one that's only its label ("Agents first"), after what it's about.
const waySays = (about: string, a: ShapeAct): string => (a.says !== a.label || repeats(a.label, about) ? a.says : todoSays({ text: about }, a));

export interface ReplyChoicePlan {
  // Decision units on this reply (independent of `gone`, so sending never flickers remaining buttons into instant-send).
  total: number;
  // Decision units not yet acted on.
  remaining: number;
  // Whether its buttons pick, into the box; else a lone one sends at once.
  batch: boolean;
  // What's picked, in display order: what each says, the keys it's done under once it went (relative to the message's
  // id), and `work`, one picked in its card: something for its agent to do.
  picked: { keys: string[]; line: string; hasSlot?: boolean; work?: boolean }[];
}

export function planReplyChoices(
  sh: TurnShape,
  todos: ChoiceTodo[],
  picks: ReplyPicks,
  { act, gone, fmtTime }: { act: boolean; gone: (key: string) => boolean; fmtTime: (at: string) => string },
): ReplyChoicePlan {
  const picked: ReplyChoicePlan["picked"] = [];

  // A handover isn't one: its button starts another agent, and sends this one nothing (reply-made.tsx).
  const drafts = sh.drafts || [];
  const draftUnits = drafts.filter((d) => d.kind !== "handover").length;
  let draftRem = 0;
  drafts.forEach((d, i) => {
    if (d.kind === "handover" || gone(`d${i}`)) return;
    draftRem++;
    if (picks.drafts[i]) picked.push({ keys: [`d${i}`], line: draftSays(d) });
  });

  const cards = sh.cards || [];
  const actCards = cards.map((c, i) => (c.actions?.length ? i : -1)).filter((i) => i >= 0);
  const cardsOne = sh.cardsPick === "one";
  let cardUnits = 0;
  let cardRem = 0;
  if (actCards.length > 0) {
    if (cardsOne) {
      cardUnits = 1;
      const cardsGone = gone("cards") || actCards.some((i) => gone(`c${i}`));
      if (!cardsGone) {
        cardRem = 1;
        const hit = actCards.find((i) => picks.cards[i] != null && !!cards[i].actions?.[picks.cards[i]]);
        if (hit != null) picked.push({ keys: ["cards", `c${hit}`], line: cardSays(cards[hit], cards[hit].actions[picks.cards[hit]]) });
      }
    } else {
      cardUnits = actCards.length;
      for (const i of actCards) {
        if (gone(`c${i}`)) continue;
        cardRem++;
        const k = picks.cards[i];
        if (k != null && cards[i].actions?.[k]) picked.push({ keys: [`c${i}`], line: cardSays(cards[i], cards[i].actions[k]) });
      }
    }
  }

  const slots = sh.slots;
  const slotUnits = slots?.times?.length ? 1 : 0;
  let slotRem = 0;
  if (slotUnits > 0) {
    if (!gone("slots")) {
      slotRem = 1;
      if (picks.slot && slots.times.some((t) => t.at === picks.slot)) picked.push({ keys: ["slots"], line: slotSays(slots, picks.slot, fmtTime), hasSlot: true });
    }
  }

  const cmp = sh.compare;
  const cmpPics = cmp?.kind === "options" && cmp.pictures?.length ? cmp.pictures : null;
  const compareUnits = cmpPics ? 1 : 0;
  let compareRem = 0;
  if (cmpPics) {
    const cmpGone = gone("cmp") || cmpPics.some((_, i) => gone(`o${i}`));
    if (!cmpGone) {
      compareRem = 1;
      if (picks.compare != null && cmpPics[picks.compare]) picked.push({ keys: ["cmp", `o${picks.compare}`], line: compareSays(cmpPics[picks.compare], picks.compare) });
    }
  }

  const openTodos = todos.filter((x) => !x.done && !!x.answers?.length);
  const todoUnits = openTodos.length;
  let todoRem = 0;
  for (const x of openTodos) {
    const key = `todo:${x.id}`;
    if (gone(key)) continue;
    todoRem++;
    const k = picks.todos[x.id];
    if (k != null && x.answers[k]) picked.push({ keys: [key], line: todoSays(x, x.answers[k]) });
  }

  // Its card, last: what it decided with another way to go, and what's next for it. Each line is one decision, any number
  // picked.
  let nextUnits = 0;
  let nextRem = 0;
  const line = (key: string, says: string | null | undefined) => {
    nextUnits++;
    if (gone(key)) return;
    nextRem++;
    if (says) picked.push({ keys: [key], line: says, work: true });
  };
  const way = (about: string, ways: ShapeAct[], k: number | undefined) => (k != null && ways[k] ? waySays(about, ways[k]) : null);
  (sh.verdict?.calls || []).forEach((c, i) => callWays(c).length && line(`call:${i}`, way(c.what, callWays(c), picks.calls?.[i])));
  nextOf(sh).forEach((o, i) => openWays(o).length && line(`open:${i}`, way(o.text, openWays(o), picks.open?.[i])));

  const total = draftUnits + cardUnits + slotUnits + compareUnits + todoUnits + nextUnits;
  const remaining = draftRem + cardRem + slotRem + compareRem + todoRem + nextRem;
  return { total, remaining, batch: act && (total > 1 || nextUnits > 0) && remaining > 0, picked };
}

/* ---------- the lines in the box ---------- */

// What's picked goes in the box as a line of a list, so one that starts with @ or / is never who a message is to, or a
// command. A pick may say several lines: they go in, and come out, together.
const asLine = (says: string): string => `- ${says.trim()}`;
// Where that line is in a box's text, as it was put there; -1 once you've changed it.
function lineAt(text: string, says: string): number {
  const line = asLine(says);
  for (let i = text.indexOf(line); i >= 0; i = text.indexOf(line, i + 1)) {
    const end = i + line.length;
    if ((!i || text[i - 1] === "\n") && (end === text.length || text[end] === "\n")) return i;
  }
  return -1;
}
export const hasLine = (text: string, says: string): boolean => lineAt(text, says) >= 0;
export function addLine(text: string, says: string): string {
  const had = text.trimEnd();
  return `${had}${had ? "\n" : ""}${asLine(says)}`;
}
export function dropLine(text: string, says: string): string {
  const i = lineAt(text, says);
  if (i < 0) return text;
  const end = i + asLine(says).length;
  return end < text.length ? text.slice(0, i) + text.slice(end + 1) : text.slice(0, i).replace(/\n$/, "");
}
const without = (list: string[], others: string[]): string[] => {
  const left = [...others];
  return list.filter((x) => {
    const i = left.indexOf(x);
    if (i >= 0) left.splice(i, 1);
    return i < 0;
  });
};
// A box's text once what's picked went from `was` to `now`: a new pick's line goes under what's there, and one let go
// comes out, unless you've changed it. One way for another takes its place.
export function relined(text: string, was: string[], now: string[]): string {
  const gone = without(was, now);
  const put = without(now, was);
  const at = gone.length === 1 && put.length === 1 ? lineAt(text, gone[0]) : -1;
  if (at >= 0) return text.slice(0, at) + asLine(put[0]) + text.slice(at + asLine(gone[0]).length);
  return put.reduce(addLine, gone.reduce(dropLine, text));
}
// A box's text as it's sent, `put` being the lines picks put in it. One alone goes as what it says, with no bullet.
export const saidOf = (text: string, put: string[]): string => (put.length === 1 && text.trim() === asLine(put[0]) ? put[0].trim() : text);
// What you wrote of it. A line you left as it was is your agent's words: what those name isn't something you put it on.
// Nor is what a line you changed named before you did.
const NAMED = /@[\w:./-]+|https?:\/\/\S+/g;
export function yoursOf(text: string, put: string[]): string {
  let out = text;
  const changed: string[] = [];
  for (const says of put) {
    if (hasLine(out, says)) out = dropLine(out, says);
    else changed.push(says);
  }
  for (const says of changed) for (const [name] of says.matchAll(NAMED)) out = out.replace(name, () => "");
  return out.trim();
}
