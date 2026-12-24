// The open note's page: the note as the server has it, and what the page shows of it beside its
// words: the comment that's open, the one you're starting, where each comment's words are, its title and icon as you
// type them, the menus (/ and @, a block's, an emoji) and the selection's toolbar. The editor (editor.tsx) changes these;
// the head, the rail and the menus (React) draw them.
import type { ReactNode } from "react";
import { create } from "zustand";
import { getJSON, post } from "../../lib/api.ts";
import { setDraft } from "../../lib/hooks.ts";
import { noteHref } from "../../lib/route.ts";
import { getApp, takeRows, threadRow } from "../../lib/store.ts";
import type { AgentRow, NoteCommentView, NoteRow, NoteView, Question, Thread } from "../../lib/types.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import type { NoteMet, NoteVersion } from "../../../plugin/shared/types.ts";
import type { Named } from "./html.ts";
import type { AgentOnRow } from "../../../plugin/shared/api.ts";

// A note on its own page: what /api/notes/:id says beyond its summary: the threads tied to it (`ties`), its versions,
// whether you may write or comment in it, your `role` when its owner put you on it, its owner's username and who's on it
// (one through a note it's inside of, `from`; `least`: what they may do by those, whatever's said here).
export type NoteFull = Omit<NoteView, "people" | "agents"> & {
  agents?: AgentOnRow[];
  // The most an agent of yours may do in it.
  agents_most?: Role | null;
  ties?: { id: string; how: string; at: string }[];
  versions?: NoteVersionRow[];
  // The version its text is, and its blocks two changes met in (`left`: the version that has what was left out).
  base?: string;
  met?: NoteMet[];
  can_edit?: boolean;
  can_comment?: boolean;
  role?: Role | null;
  owner_name?: string;
  people?: { user: string; at: string; role?: Role; from?: string; least?: Role }[];
};
// One of its versions, without its text. `merged`: two changes put together; `aside`: what someone wrote that was left
// out of one, never the doc's text; `back`: an older one, put back.
export type NoteVersionRow = Pick<NoteVersion, "id" | "v" | "at" | "by" | "hand" | "accepted" | "merged" | "aside" | "back">;
// A comment you're starting: its words, and which of the places they are in the note.
export type NoteComment = NoteCommentView;

// A row of a menu: a block kind (/), an agent (`a`) or a thread (`s`) to ask, a page, widget, note or workspace to name,
// an emoji (`e`), or an action of a block's menu; or a line between (`sep`).
export interface PopItem extends Named {
  a?: AgentRow;
  s?: Thread;
  e?: string;
  t?: string;
  l?: string;
  g?: string;
  k?: ReactNode;
  red?: boolean;
  sep?: boolean;
  run?: () => void;
}
// What a menu is opened for: the block (`i`) or the table's cell (`el`) typed in, where its / or @ is (`start`), or what
// picking does (`pick`, an emoji; `items`, a block's menu).
export interface PopCtx {
  el?: HTMLElement;
  i?: number | null;
  typed?: boolean;
  start?: number;
  pick?: (e: string) => void;
  items?: PopItem[];
}
export interface Pop {
  kind: "slash" | "at" | "emoji" | "menu";
  ctx: PopCtx;
  sel: number;
  q: string;
  items: PopItem[];
  rect: { left: number; top: number; bottom: number };
}
// The selection's toolbar: where the selection is, whether it reaches across blocks, and a link being written; or, for
// someone who can only comment, the words they're suggesting others for (`suggest`).
export interface Tb {
  rect: { left: number; top: number; width: number };
  cross: boolean;
  link: { range: Range; i: number } | null;
  suggest?: string | null;
}

export interface NoteState {
  // The note, as /api/notes/:id says (`missing`: no note here, or not yours to see).
  note: NoteFull | null;
  // Its title and icon as you have them (the editor saves them).
  title: string;
  emoji: string;
  // The comment open (its card's box ready), and the one you're starting.
  active: string | null;
  draft: (NoteComment & { note: string }) | null;
  // Where each open comment's words are in the note's words (-1: not in it any more).
  pos: Record<string, number>;
  // The note as its markdown (Markdown).
  md: boolean;
  // Its Share panel open (the note's id); the resolved comments shown; all its threads shown.
  look: boolean; // how it looks, open under its head
  versions: string | null; // its versions, open there too: the one that's open, or "" for none
  res: boolean;
  threadsAll: boolean;
  pop: Pop | null;
  tb: Tb | null;
}
const FRESH = { note: null, title: "", emoji: "", active: null, draft: null, pos: {}, md: false, look: false, versions: null, res: false, threadsAll: false, pop: null, tb: null };
export const useNote = create<NoteState>(() => ({ ...FRESH }));
export const getNote = useNote.getState;
export const setNote = useNote.setState;
// Where what's written in a comment's box is kept (lib/hooks.ts), by the comment's id, or the page's for a new one on it.
export const noteBox = (id: string) => `cc:${id}`;
export const resetNote = () => {
  // A comment you hadn't sent goes, and what you wrote in it.
  const { draft } = getNote();
  if (draft) setDraft(noteBox(draft.id), "");
  setNote({ ...FRESH });
};

// Which of Notes' pills is picked, while you go between screens.
// A new doc, by its title (and the one it's inside of): it opens.
// `tab`: as a tab of the doc it's in.
export async function noteMake(title: string, parent: string | null = null, tab = false) {
  const r = await post("/api/notes", { title: title || "Untitled", ...(parent ? { parent } : {}), ...(tab ? { tab } : {}) });
  if (r.ok) location.hash = noteHref(r.data.id);
}

// Notes Notes lists, as the left column's chrome has them.
export const noteById = (id: string | null | undefined): NoteRow | undefined => (getApp().data?.notes || []).find((n) => n.id === id);
// Someone who can't change it (they can comment on it, or only see it) reads it: no typing, nothing to accept. And
// whether they may say something in it, and suggest changes.
export const noteRo = (n: NoteFull | null | undefined) => !!n && n.can_edit === false;
export const noteSays = (n: NoteFull | null | undefined) => !!n && (n.can_edit !== false || !!n.can_comment);
// Whether you began a comment, or an agent of yours did: someone who can only comment resolves those.
export const begunByMe = (c: NoteComment) => {
  const s = c.by?.post ? threadRow(c.by.post) : null;
  return c.by?.user ? c.by.user === getApp().me?.username : !!s && s.mine !== false;
};
export const noteNames = (n: NoteFull) => (n.people || []).map((p) => p.user);
export const openSugg = (n: NoteFull | null | undefined) => (n?.suggestions || []).filter((x) => x.state === "open");
// What's drawn over its words: what's suggested, and where two changes met.
export const overKey = (n: NoteFull | null | undefined) => JSON.stringify([openSugg(n).map((x) => [x.id, x.nth]), n?.met]);
export const noteOpen = (n: NoteFull | null | undefined, draft = getNote().draft): NoteComment[] => [...(draft && draft.note === n?.id ? [draft] : []), ...(n?.comments || []).filter((c) => !c.resolved)];
// A question its thread asked you since the comment began, which is likely about it (an older one isn't).
export const noteQuestion = (c: NoteComment, questions: Question[] = getApp().data?.questions || []) => (c.thread ? questions.find((q) => q.post === c.thread && !q.answered && !(q.asked && c.at && q.asked < c.at)) || null : null);
// The agent a comment talks to: the first that said something in it, its thread's, its launch's, or the one asked.
export const noteCommentAgent = (c: NoteComment): string | null => {
  const s = getApp();
  return c.msgs.find((m) => m.by?.agent)?.by.agent || (c.thread ? (s.rows[c.thread] || s.more[c.thread])?.agent : null) || (c.launch ? s.data?.launches?.find((l) => l.id === c.launch)?.agent : null) || c.agent || c.asked || null;
};

// The note as the server has it. What the editor does with it is noteTake's (editor.tsx), handed in here so this file
// doesn't import the editor.
let take: ((n: NoteFull) => void) | null = null;
export const onTake = (fn: (n: NoteFull) => void) => void (take = fn);
let asking: Promise<void> | null = null;
let again = false;
export async function loadNote(): Promise<void> {
  if (asking) return void (again = true);
  asking = (async () => {
    const r = getApp().route;
    if (r.name !== "note") return;
    const id = r.id;
    const n = await getJSON<NoteFull>(`/api/notes/${encodeURIComponent(id)}`);
    const now = getApp().route;
    if (now.name !== "note" || now.id !== id) return;
    takeRows(n?.thread_rows);
    if (!n) return void setNote({ note: { id, missing: true } });
    take?.(n);
    setNote({ note: n });
  })().finally(() => {
    asking = null;
    if (again) {
      again = false;
      loadNote();
    }
  });
  return asking;
}
