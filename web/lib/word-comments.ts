// Comments on words you selected, in a file in the viewer or in an agent's reply, that you haven't sent: by the
// conversation they go to (`of`: a thread's id, or a pipeline's run, as its box has it), numbered over everything you
// comment on there. They wait over its box, and along the viewer's foot, until they go in one message.
// components/thread/WordComments.tsx draws them; said.ts has the words they go in.
import { create } from "zustand";
import { removeFlow, selectionOf } from "./flow-drafts.ts";
import { findQuoted, findWords, wordsIn } from "./select-words.ts";
import type { Picked } from "./select-words.ts";
import { hhmm } from "./format.ts";
import { wordsText } from "./said.ts";
import type { WordsOn } from "./said.ts";
import type { ViewerFile } from "./viewer.ts";
import { uuidv7 } from "../../plugin/shared/ids.ts";

// What a comment is on: a thread's file, a file an agent named (`path`), either one read as its `source`, or a reply
// (when, and whose: `id` its writer's thread).
export interface CommentOn {
  key: string;
  file?: ViewerFile;
  path?: { at: string; title: string };
  source?: boolean;
  reply?: { at: string; id: string; name: string };
}
export interface WordComment {
  id: string;
  on: CommentOn;
  quote: string;
  nth: number;
  where: string;
  text: string;
}
interface State {
  of: Record<string, WordComment[]>;
  // The one whose box is open, and whether that's a new one, not added yet.
  open: { of: string; id: string; fresh: boolean } | null;
  // The words of a message's quote you pressed, lit for a moment.
  lit: { key: string; quote: string; where: string } | null;
  sending: Record<string, boolean>;
  // Counts each time where they are was looked for (places).
  placed: number;
}
export const useWordComments = create<State>(() => ({ of: {}, open: null, lit: null, sending: {}, placed: 0 }));
const S = useWordComments.getState;
const set = useWordComments.setState;
const NONE: WordComment[] = [];
export const commentsOf = (of: string) => S().of[of] || NONE;
const keep = (of: string, list: WordComment[]) => set((s) => ({ of: { ...s.of, [of]: list } }));
// A flow picked on a quote owns that one comment. Keep the draft when the
// popup closes, but never include the words in an ordinary reply.
export const wordDraft = (id: string) => "word-comment:" + id;
export const wordFlow = (c: WordComment) => selectionOf(wordDraft(c.id))?.row;
const written = (c: WordComment) => !!c.text.trim() || !!wordFlow(c);
// Those that would go now, with what's in the open box.
export const waitingOn = (of: string) => commentsOf(of).filter((c) => c.text.trim() && !wordFlow(c));
export const anyComments = () => Object.values(S().of).some((l) => l.some(written));
export const setComment = (of: string, id: string, text: string) => keep(of, commentsOf(of).map((c) => (c.id === id ? { ...c, text } : c)));

/* ---------- where they are ---------- */
// What can be commented on, as it's on screen: a file's or a reply's words.
export interface Root {
  of: string;
  on: CommentOn;
}
export const roots = new Map<HTMLElement, Root>();
export interface Placed {
  root: HTMLElement;
  range: Range;
}
const places = new Map<string, Placed[]>();
// Where a comment's words are: in the root it was made in, or the first of those that show the same.
export const placeOf = (id: string, root?: HTMLElement | null): Placed | null => {
  const all = (places.get(id) || []).filter((p) => p.root.isConnected);
  return all.find((p) => p.root === root) || all[0] || null;
};
export let litAt: Placed | null = null;

const watched = new Set<HTMLElement>();
const ours = (n: Node) => !!(n instanceof Element ? n : n.parentElement)?.closest("[data-word-pins]");
// Looked for again when what they're in is drawn again, and measured again when it changes size.
const redrawn = (m: MutationRecord) => !ours(m.target) && (m.type === "characterData" || [...m.addedNodes, ...m.removedNodes].some((n) => !(n instanceof Element && n.matches("[data-word-pins]"))));
const changed = typeof MutationObserver === "undefined" ? null : new MutationObserver((list) => void (list.some(redrawn) && placeSoon()));
const sized = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => set((s) => ({ placed: s.placed + 1 })));
function watch(now: Set<HTMLElement>) {
  if (now.size === watched.size && [...now].every((r) => watched.has(r))) return;
  changed?.disconnect();
  for (const r of watched) if (!now.has(r)) sized?.unobserve(r);
  for (const r of now) {
    changed?.observe(r, { childList: true, characterData: true, subtree: true });
    if (!watched.has(r)) sized?.observe(r);
  }
  watched.clear();
  for (const r of now) watched.add(r);
}
const light = (name: string, ranges: Range[]) => {
  if (typeof CSS === "undefined" || !CSS.highlights) return;
  if (ranges.length) CSS.highlights.set(name, new Highlight(...ranges));
  else CSS.highlights.delete(name);
};
export function placeNow() {
  due = 0;
  const { open, lit } = S();
  const had = places.size > 0 || !!litAt;
  places.clear();
  litAt = null;
  const all: Range[] = [];
  const on: Range[] = [];
  const now = new Set<HTMLElement>();
  for (const [root, r] of roots) {
    const list = commentsOf(r.of).filter((c) => c.on.key === r.on.key);
    const look = lit?.key === r.on.key && !litAt;
    if (!list.length && !look) continue;
    now.add(root);
    const w = wordsIn(root);
    for (const c of list) {
      const range = findWords(w, c.quote, c.nth);
      if (!range) continue;
      places.set(c.id, [...(places.get(c.id) || []), { root, range }]);
      (open?.id === c.id ? on : all).push(range);
    }
    const range = look ? findQuoted(w, lit.quote, lit.where) : null;
    if (range) {
      litAt = { root, range };
      on.push(range);
    }
  }
  light("comment", all);
  light("comment-on", on);
  watch(now);
  if (had || now.size) set((s) => ({ placed: s.placed + 1 }));
}
let due = 0;
export function placeSoon() {
  due ||= requestAnimationFrame(placeNow);
}

/* ---------- writing them ---------- */
// The open box closes. A comment with nothing written goes.
export function closeComment() {
  const { open } = S();
  if (!open) return;
  set({ open: null });
  keep(open.of, commentsOf(open.of).filter(written));
  placeNow();
}
export function newComment(of: string, on: CommentOn, p: Picked): string {
  closeComment();
  const c = { id: uuidv7(), on, quote: p.quote, nth: p.nth, where: p.where, text: "" };
  keep(of, [...commentsOf(of), c]);
  set({ open: { of, id: c.id, fresh: true } });
  placeNow();
  return c.id;
}
export function openComment(of: string, id: string) {
  closeComment();
  set({ open: { of, id, fresh: false } });
  placeNow();
}
export function dropComment(of: string, id: string) {
  if (selectionOf(wordDraft(id))?.busy) return;
  removeFlow(wordDraft(id));
  if (S().open?.id === id) set({ open: null });
  keep(of, commentsOf(of).filter((c) => c.id !== id));
  placeNow();
}
export function clearComments(of: string) {
  // The receipt still belongs to a running comment, even with its popup closed.
  if (commentsOf(of).some((c) => selectionOf(wordDraft(c.id))?.busy)) return;
  for (const c of commentsOf(of)) removeFlow(wordDraft(c.id));
  if (S().open?.of === of) set({ open: null });
  keep(of, []);
  placeNow();
}
// Off the box as they go; putBackComments puts them back when they didn't.
export function takeComments(of: string): WordComment[] {
  const list = waitingOn(of);
  if (S().open?.of === of) set({ open: null });
  keep(of, commentsOf(of).filter((c) => !!wordFlow(c)));
  placeNow();
  return list;
}
export function putBackComments(of: string, list: WordComment[]) {
  if (!list.length) return;
  keep(of, [...list, ...commentsOf(of)]);
  placeNow();
}
export const commentsSending = (of: string, on: boolean) => set((s) => ({ sending: { ...s.sending, [of]: on } }));

// A quote's words in a message, lit where they are for a moment.
let litOff: ReturnType<typeof setTimeout> | undefined;
export function lightWords(key: string, quote: string, where = "") {
  set({ lit: { key, quote, where } });
  placeNow();
  // Words that aren't there any more stop being looked for.
  litSeen(10_000);
}
export function litSeen(ms = 1800) {
  clearTimeout(litOff);
  litOff = setTimeout(() => {
    set({ lit: null });
    placeNow();
  }, ms);
}

/* ---------- what they go as ---------- */
const ROOM = 12000; // A message's length at most (server/api/threads.ts)
export const replyTime = (iso: string) => {
  const d = new Date(iso);
  return new Date().toDateString() === d.toDateString() ? hhmm(iso) : `${d.toLocaleDateString(undefined, { month: "short", day: "numeric" })}, ${hhmm(iso)}`;
};
export const titleOf = (on: CommentOn) => on.file?.title || on.path?.title || "";
// `to`: whose thread gets them, whose own reply is “your reply”. `rest`: what goes after them, which has to fit too.
export function commentsText(list: WordComment[], to: string | null, rest = ""): string {
  const by = new Map<string, WordsOn>();
  for (const { on, quote, where, text } of list) {
    if (!by.has(on.key))
      by.set(on.key, {
        ...(on.reply ? { reply: { at: replyTime(on.reply.at), ...(on.reply.id === to ? {} : { by: on.reply.name }) } } : { file: { title: titleOf(on), at: on.path ? on.path.at : on.file.name === on.file.title ? undefined : on.file.name } }),
        items: [],
      });
    by.get(on.key).items.push({ quote, where, text });
  }
  const all = [...by.values()];
  const said = [1500, 500, 150].map((max) => () => wordsText(all, max));
  const text = said.map((f) => f()).find((t) => t.length + rest.length + 2 <= ROOM) ?? said.at(-1)();
  return [text, rest].filter(Boolean).join("\n\n");
}
