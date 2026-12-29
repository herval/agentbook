// What you pick of a reply (reply-made.tsx, reply-shapes.tsx, views/feed/ChatShape.tsx) goes in its thread's box, a line
// each, to change before you send: under what you've written, and out again as you unpick it, unless you changed it by
// then. Every screen that has the reply has that box under it, on the same draft (`c:<thread>`), so a pick made on one
// shows on all. Nothing puts the cursor in the box: a tick isn't typing.
//
// Kept beside the draft, by its key: which reply's picks are in it, the lines they put there, and whether they're to go
// in parallel. As the draft is, it's gone when you reload.
import { create } from "zustand";
import { getDraft, setDraft } from "../../lib/hooks.ts";
import { clearReplyTo, useReplyTo } from "./guest-rows.ts";
import { PARALLEL_SAYS, hasLine, relined, saidOf, yoursOf } from "./reply-choices.ts";
import type { ReplyChoicePlan } from "./reply-choices.ts";
import { clearReplyPicks, markActed } from "./reply-state.ts";

interface Picked {
  // The reply, and what of it is picked now: the keys that go ahead as it's sent, how many are work for its agent, and
  // whether a time is among them.
  mid: string;
  keys: string[];
  work: number;
  slot: boolean;
  // The lines put in the box and not taken out: its agent's words, changed since or not.
  put: string[];
  parallel: boolean;
}
const usePicked = create<Record<string, Picked | undefined>>(() => ({}));
const keep = (key: string, p: Picked | undefined) => usePicked.setState({ [key]: p });

export const boxOf = (id: string) => `c:${id}`;

// A pick made (`change`) on reply `mid` of thread `id`, and its line put in the box, or taken out. `plan`: what's picked
// of it at the time it's called. A lone draft or picture has a button that sends, and nothing goes in the box.
export function pickInto(id: string, mid: string, plan: () => ReplyChoicePlan, change: () => void) {
  const was = plan().picked.map((p) => p.line);
  change();
  const { batch, picked } = plan();
  if (!batch) return;
  const now = picked.map((p) => p.line);
  const key = boxOf(id);
  // Lines of an older reply's stay, as words: it can't be unpicked there any more.
  const had = usePicked.getState()[key];
  if (had && had.mid !== mid) clearReplyPicks(had.mid);
  if (!was.length && now.length) {
    // It's an answer to that reply's agent, so it goes there, whoever you last wrote to.
    const { to, fresh } = useReplyTo.getState();
    if (to[id] && to[id] !== id && !fresh[id]) clearReplyTo(id);
  }
  const text = getDraft(key);
  const next = relined(text, was, now);
  const put = [...(had?.put || [])];
  for (const says of was) if (!now.includes(says) && hasLine(text, says) && put.includes(says)) put.splice(put.indexOf(says), 1);
  for (const says of now) if (!was.includes(says)) put.push(says);
  const work = picked.filter((p) => p.work).length;
  keep(key, now.length || put.length ? { mid, keys: picked.flatMap((p) => p.keys), work, slot: picked.some((p) => p.hasSlot), put, parallel: work > 1 && had?.mid === mid && had.parallel } : undefined);
  setDraft(key, next);
}

// Whether what's in a box can go in parallel (two or more pieces of work picked), and whether it's to.
export const useParallel = (key: string): boolean | null => usePicked((st) => (st[key]?.work > 1 ? st[key].parallel : null));
export function setParallel(key: string, on: boolean) {
  const p = usePicked.getState()[key];
  if (p) keep(key, { ...p, parallel: on });
}

// The box emptied by hand, or what was in it sent: nothing of the reply is picked any more. `went`: to that reply's agent,
// so its lines say so.
export function unpickBox(key: string, went = false) {
  const p = usePicked.getState()[key];
  if (!p) return;
  clearReplyPicks(p.mid, { keepSlot: went && p.slot });
  keep(key, undefined);
}

// What a box's `text` goes as: `said`, with what In parallel asks of the agent under it, and `own`, what you wrote of it,
// when that isn't all. `going` marks what's picked as gone ahead while it's sent (`false`: it didn't go).
export function asSent(key: string, text: string): { said: string; own?: string; going: (on: boolean) => void } {
  const p = usePicked.getState()[key];
  if (!p) return { said: text, going: () => {} };
  const own = yoursOf(text, p.put);
  const said = saidOf(text, p.put);
  const parallel = p.parallel && p.work > 1;
  return { said: parallel ? `${said}\n\n${PARALLEL_SAYS}` : said, ...(parallel || own !== text ? { own } : {}), going: (on) => markActed(p.keys.map((k) => `${p.mid}:${k}`), on) };
}
