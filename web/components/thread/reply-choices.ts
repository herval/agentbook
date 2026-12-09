// Batched choices on one reply: when a reply puts more than one decision in front of you (drafts to approve, cards to
// pick, a time slot, picture options, or to-dos with answers), clicking a button only picks it and one confirmation
// bar sends every pick together in one message, instead of the first click sending immediately and dropping the rest.
import type { Card, Compare, Draft, DraftKind, Slots, TurnShape } from "../../../plugin/shared/types.ts";

export interface ChoiceTodo {
  id: string;
  text: string;
  done?: boolean;
  answers?: { label: string; says?: string }[];
}

// What you've picked so far on one reply, before confirming.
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
}

export const EMPTY_PICKS: ReplyPicks = { drafts: {}, cards: {}, todos: {} };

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

// Which choice block sits last on the reply, so the confirmation bar renders right beneath it.
export type ChoiceAnchor = "drafts" | "cards" | "slots" | "compare" | "todos";
export type ChoiceKind = "cards" | "todos" | "mixed";

export interface ReplyChoicePlan {
  // Decision units on this reply (independent of `gone`, so sending never flickers remaining buttons into instant-send).
  total: number;
  // Decision units not yet acted on.
  remaining: number;
  // True when buttons select locally and one confirmation bar sends everything together.
  batch: boolean;
  // Where the confirmation bar anchors, or null when not in batch mode.
  anchor: ChoiceAnchor | null;
  // Drives copy: pure cards ("Continue with N"), pure to-dos ("Send N answers"), or mixed ("Send N choices").
  kind: ChoiceKind;
  // Selected items in display order.
  picked: { keys: string[]; line: string; hasSlot?: boolean }[];
  // Acted keys to mark on send (relative to message id).
  keys: string[];
  // Formatted message sent when confirmed.
  text: string;
  // Whether a slot pick is included in the send.
  pickedSlot: boolean;
}

export function planReplyChoices(
  sh: TurnShape,
  todos: ChoiceTodo[],
  picks: ReplyPicks,
  { act, gone, fmtTime }: { act: boolean; gone: (key: string) => boolean; fmtTime: (at: string) => string },
): ReplyChoicePlan {
  const picked: { keys: string[]; line: string; hasSlot?: boolean }[] = [];
  let anchor: ChoiceAnchor | null = null;

  // A handover isn't one: its button starts another agent, and sends this one nothing (reply-made.tsx).
  const drafts = sh.drafts || [];
  const draftUnits = drafts.filter((d) => d.kind !== "handover").length;
  let draftRem = 0;
  if (draftUnits > 0) anchor = "drafts";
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
    anchor = "cards";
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
    anchor = "slots";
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
    anchor = "compare";
    const cmpGone = gone("cmp") || cmpPics.some((_, i) => gone(`o${i}`));
    if (!cmpGone) {
      compareRem = 1;
      if (picks.compare != null && cmpPics[picks.compare]) picked.push({ keys: ["cmp", `o${picks.compare}`], line: compareSays(cmpPics[picks.compare], picks.compare) });
    }
  }

  const openTodos = todos.filter((x) => !x.done && !!x.answers?.length);
  const todoUnits = openTodos.length;
  let todoRem = 0;
  if (todoUnits > 0) anchor = "todos";
  for (const x of openTodos) {
    const key = `todo:${x.id}`;
    if (gone(key)) continue;
    todoRem++;
    const k = picks.todos[x.id];
    if (k != null && x.answers[k]) picked.push({ keys: [key], line: todoSays(x, x.answers[k]) });
  }

  const total = draftUnits + cardUnits + slotUnits + compareUnits + todoUnits;
  const remaining = draftRem + cardRem + slotRem + compareRem + todoRem;
  const batch = act && total > 1 && remaining > 0;
  const kind: ChoiceKind =
    cardUnits > 0 && !cardsOne && !draftUnits && !slotUnits && !compareUnits && !todoUnits
      ? "cards"
      : todoUnits > 0 && !draftUnits && !cardUnits && !slotUnits && !compareUnits
        ? "todos"
        : "mixed";
  const keys = picked.flatMap((p) => p.keys);
  const text = picked.length > 1 ? picked.map((p) => `- ${p.line}`).join("\n") : picked[0]?.line || "";
  return { total, remaining, batch, anchor: batch ? anchor : null, kind, picked, keys, text, pickedSlot: picked.some((p) => p.hasSlot) };
}
