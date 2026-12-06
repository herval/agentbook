// What you set on a thread or an agent on a page, kept so it travels to your other machines' pages (server/records.ts,
// server/api/marks.ts): a thread archived or hidden, an agent hidden or renamed. Each page keeps these on its own copy
// of the machine's store (session.flag, agent.hidden, agent.rename), which nothing sends anywhere; this record of
// them, one per thread or agent, goes page to page as the other records do.
//
// By the thread's or agent's machine and its id there (`local`), which is the same on every page, each mark with when
// it was set: two pages that set different marks keep both, and the later wins for the same one.
//
// The store applies the op with applyMark():
//   mark.set { id, machine, of, local, set }: these marks (`set`: each with its value and when), merged with the ones
//   it has by when each was set.

import type { Iso, State, ThreadMark } from "./types.ts";

export type MarkOp = { t: "mark.set"; id: string; machine: string; of: ThreadMark["of"]; local: string; set: ThreadMark["set"] };

// The marks a thread or an agent travels with, by what the page sets: a thread's on session.flag, an agent's on
// agent.hidden and agent.rename.
export const MARKS = { post: ["archived", "hidden"], agent: ["hidden", "name"] } as const;
// When a mark was set, for one set before marks traveled whose time nobody kept (an agent's): older than any
// that's known, so a known one wins.
export const LONG_AGO = "2000-01-01T00:00:00.000Z";

export const markId = (of: ThreadMark["of"], machine: string, local: string) => `${of}:${machine}:${local}`;

const fieldsOf = (of: unknown): readonly string[] => (of === "post" || of === "agent" ? MARKS[of] : []);
const valid = (of: unknown, f: string, x: unknown): x is { v: boolean | string; at: Iso } => {
  if (!fieldsOf(of).includes(f) || !x || typeof x !== "object") return false;
  const { v, at } = x as { v?: unknown; at?: unknown };
  return typeof at === "string" && !!at && (f === "name" ? typeof v === "string" && !!v.trim() : typeof v === "boolean");
};
// Which of two values of one mark set at the same time stays: either, but the same on every page.
const tie = (a: unknown, b: unknown) => (JSON.stringify(a) >= JSON.stringify(b) ? a : b);
// Whether a mark (`x`) replaces the one kept (`was`): there's none, or it was set later, or at the same time with the
// value that stays.
export const replaces = (was: { v: unknown; at: Iso } | null | undefined, x: { v: unknown; at: Iso }): boolean => !was || x.at > was.at || (x.at === was.at && tie(was.v, x.v) !== was.v);

// Two copies of one record merged, each mark from the copy that set it later; `changed`, the latest of them.
// -> the merged record, and the marks `got` changed here (what to apply to the store of its machine).
export function mergeMarks(here: ThreadMark | null | undefined, got: ThreadMark): { mark: ThreadMark; changed: string[] } {
  const set: ThreadMark["set"] = { ...(here?.set || {}) };
  const changed: string[] = [];
  for (const [f, x] of Object.entries(got.set || {})) {
    if (!valid(got.of, f, x)) continue;
    if (!replaces(set[f], x)) continue;
    set[f] = { v: x.v, at: x.at };
    changed.push(f);
  }
  const changedAt = Object.values(set).reduce((at, x) => (x.at > at ? x.at : at), "");
  const base: Omit<ThreadMark, "set" | "changed"> = here ? { id: here.id, machine: here.machine, of: here.of, local: here.local } : { id: got.id, machine: got.machine, of: got.of, local: got.local };
  return { mark: { ...base, set, changed: changedAt || here?.changed || got.changed || "" }, changed };
}

export function applyMark(state: State, op: MarkOp, now: Iso): void {
  if (!op.id || !op.machine || !op.local || !fieldsOf(op.of).length) return;
  const here = state.thread_marks[op.id];
  const { mark } = mergeMarks(here, { id: op.id, machine: op.machine, of: op.of, local: op.local, set: op.set || {}, changed: now });
  state.thread_marks[op.id] = mark;
}
