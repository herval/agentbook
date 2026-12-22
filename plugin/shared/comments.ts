// The comments on an artifact, whatever its type: a doc's (notes.ts), on its words, and a page's, a dashboard's, an
// app's or a canvas's (pages.ts), on one of its widgets or screens (`place`) or on all of it. A comment is a short
// conversation, with the thread it talks to once an agent is asked in it. These are the parts both stores apply.

import type { By, Iso, NoteComment } from "./types.ts";

// A message said in a comment: `mid` its id, `sid` the suggestion it is. Brought in with a doc from elsewhere: `name`,
// who said it there, and `said`, when.
export interface Said {
  mid: string;
  by: By;
  text?: string;
  sid?: string;
  name?: string;
  said?: Iso;
  // What a package it came in said of it that has no place here (server/api/packages.ts), to go back out with it.
  more?: Record<string, unknown>;
}
export interface SaidNew extends Said {
  cid: string;
  // The words it's on, as they read (none: all of it), and which of the places they are.
  quote?: string;
  nth?: number;
  // In a doc: the line of its markdown an agent was @'d in.
  spot?: string;
  // On a page: the widget (its id) or the screen (its file) it's on.
  place?: string;
  post?: string | null;
}
export const messageOf = (op: Said, now: Iso) => ({ id: op.mid, at: op.said || now, by: op.by, ...(op.name ? { name: op.name } : {}), text: op.text || "", ...(op.sid ? { sugg: op.sid } : {}), ...(op.more ? { more: op.more } : {}) });
// Each says whether it changed anything.
export function startComment(list: NoteComment[], op: SaidNew, now: Iso): boolean {
  if (list.some((c) => c.id === op.cid)) return false;
  list.push({ id: op.cid, at: op.said || now, by: op.by, quote: op.quote || "", nth: op.nth || 0, ...(op.spot ? { spot: op.spot } : {}), ...(op.place ? { place: op.place } : {}), ...(op.more ? { more: op.more } : {}), msgs: [messageOf({ ...op, more: undefined }, now)], launch: null, post: op.post || null, resolved: null });
  return true;
}
// Something said in it opens it again.
export function replyIn(list: NoteComment[], cid: string, op: Said, now: Iso): boolean {
  const c = list.find((x) => x.id === cid);
  if (!c || c.msgs.some((m) => m.id === op.mid)) return false;
  c.msgs.push(messageOf(op, now));
  if (c.resolved) c.reopened = now;
  c.resolved = null;
  return true;
}
// The thread it talks to: the launch that starts it, then its post once it has one. Or a bot (`agent`), until a thread is
// asked in it.
export interface TalksTo {
  launch?: string | null;
  post?: string | null;
  agent?: string;
}
export function threadOf(list: NoteComment[], cid: string, { launch, post, agent }: TalksTo): void {
  const c = list.find((x) => x.id === cid);
  if (!c) return;
  if (launch !== undefined) c.launch = launch || null;
  if (post !== undefined) c.post = post || null;
  if (agent) c.agent = agent;
  else if (launch || post) delete c.agent;
}
export function resolveIn(list: NoteComment[], cid: string, resolved: boolean, by: By, now: Iso): void {
  const c = list.find((x) => x.id === cid);
  if (!c) return;
  if (c.resolved && !resolved) c.reopened = now;
  c.resolved = resolved ? { at: now, by } : null;
}
export const openIn = (list: NoteComment[] | undefined): NoteComment[] => (list || []).filter((c) => !c.resolved);
