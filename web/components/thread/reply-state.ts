// What a reply's card keeps while you're on the page (the old S.acted, S.quickSent, S.cardPick, S.slotPick,
// S.msgOpen, S.open, S.baAt): which of its buttons went ahead, whether a suggested reply went, the choices you picked
// before confirming (drafts, cards, time slot, compare option, lines of its card, to-do answers), what's open, and where a
// before-and-after's handle is. Gone when you reload, as before.
import { create } from "zustand";
import { EMPTY_PICKS } from "./reply-choices.ts";
import type { ReplyPicks } from "./reply-choices.ts";

export interface ReplyState {
  // "<message>:<key>" of each button that went ahead (a draft's, a card's, a time's, a compare option's, a to-do's).
  acted: Set<string>;
  // The messages a suggested reply of went.
  quickSent: Set<string>;
  // Unsent choices picked on each reply, by message id.
  picks: Record<string, ReplyPicks>;
  // The long messages shown whole.
  msgOpen: Set<string>;
  // A reply's parts that are open (a draft read in full, its unchecked rows).
  open: Set<string>;
  // A before and after's handle, by message, 0–100.
  baAt: Record<string, number>;
}
export const useReply = create<ReplyState>(() => ({ acted: new Set(), quickSent: new Set(), picks: {}, msgOpen: new Set(), open: new Set(), baAt: {} }));
const R = useReply.getState;
const setR = useReply.setState;

// A set with `k` in or out.
const flip = (set: Set<string>, k: string): Set<string> => {
  const next = new Set(set);
  if (next.has(k)) next.delete(k);
  else next.add(k);
  return next;
};

export const useMsgOpen = (id: string) => useReply((s) => s.msgOpen.has(id));
export const toggleMsgOpen = (id: string) => setR({ msgOpen: flip(R().msgOpen, id) });
export const useOpenKey = (k: string) => useReply((s) => s.open.has(k));
export const toggleOpenKey = (k: string) => setR({ open: flip(R().open, k) });

// Whether a button went ahead; marking some as gone ahead, or not after all (its message didn't go).
export const useActed = (key: string) => useReply((s) => s.acted.has(key));
export const actedNow = (keys: string[]) => keys.some((k) => R().acted.has(k));
export function markActed(keys: string[], on: boolean) {
  const next = new Set(R().acted);
  for (const k of keys) {
    if (on) next.add(k);
    else next.delete(k);
  }
  setR({ acted: next });
}

// Whether a suggested reply of a message went; marking it gone, or not after all.
export const useQuickSent = (mid: string) => useReply((s) => s.quickSent.has(mid));
export const quickSentNow = (mid: string) => R().quickSent.has(mid);
export function markQuickSent(mid: string, on: boolean) {
  const next = new Set(R().quickSent);
  if (on) next.add(mid);
  else next.delete(mid);
  setR({ quickSent: next });
}

// Unsent choices picked on a reply, updated per message id.
export const useReplyPicks = (mid: string) => useReply((s) => s.picks[mid] || EMPTY_PICKS);
function updatePicks(mid: string, fn: (cur: ReplyPicks) => ReplyPicks) {
  const cur = R().picks[mid] || EMPTY_PICKS;
  setR({ picks: { ...R().picks, [mid]: fn(cur) } });
}
export function toggleDraftPick(mid: string, i: number) {
  updatePicks(mid, (cur) => {
    const drafts = { ...cur.drafts };
    if (drafts[i]) delete drafts[i];
    else drafts[i] = true;
    return { ...cur, drafts };
  });
}
export function pickCard(mid: string, i: number, k: number, one = false) {
  updatePicks(mid, (cur) => {
    if (one) return { ...cur, cards: cur.cards[i] === k ? {} : { [i]: k } };
    const cards = { ...cur.cards };
    if (cards[i] === k) delete cards[i];
    else cards[i] = k;
    return { ...cur, cards };
  });
}
export function pickSlot(mid: string, at: string) {
  updatePicks(mid, (cur) => ({ ...cur, slot: cur.slot === at ? undefined : at }));
}
export function pickCompare(mid: string, i: number) {
  updatePicks(mid, (cur) => ({ ...cur, compare: cur.compare === i ? undefined : i }));
}
export function pickTodo(mid: string, id: string, k: number) {
  updatePicks(mid, (cur) => {
    const todos = { ...cur.todos };
    if (todos[id] === k) delete todos[id];
    else todos[id] = k;
    return { ...cur, todos };
  });
}
// A way for a line of its card (something it decided, something that's next): one a line, any number of lines; null for
// none, which for something it decided is what it chose.
export function pickWay(mid: string, kind: "calls" | "open", i: number, k: number | null) {
  updatePicks(mid, (cur) => {
    const on = { ...(cur[kind] || {}) };
    if (k == null) delete on[i];
    else on[i] = k;
    return { ...cur, [kind]: on };
  });
}
// A suggested reply ticked in its card, or not.
export function toggleReplyPick(mid: string, i: number) {
  updatePicks(mid, (cur) => {
    const on = { ...(cur.replies || {}) };
    if (on[i]) delete on[i];
    else on[i] = true;
    return { ...cur, replies: on };
  });
}
export function clearReplyPicks(mid: string, { keepSlot = false }: { keepSlot?: boolean } = {}) {
  const cur = R().picks[mid];
  if (!cur) return;
  if (keepSlot && cur.slot) setR({ picks: { ...R().picks, [mid]: { ...EMPTY_PICKS, slot: cur.slot } } });
  else {
    const { [mid]: _gone, ...rest } = R().picks;
    setR({ picks: rest });
  }
}

// Where a before and after's handle is (50, the middle, until it's moved), and moving it.
export const useBaAt = (mid: string) => useReply((s) => s.baAt[mid] ?? 50);
export const setBaAt = (mid: string, x: number) => setR({ baAt: { ...R().baAt, [mid]: x } });
