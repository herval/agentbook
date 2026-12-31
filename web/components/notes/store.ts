// The open note's page: the note as the server has it, its words as you have them, and what the page shows of it beside
// those: the comment that's open, the one you're starting, where each comment's words are, its title and icon as you
// type them, and the lines an agent was just @'d in. editor.tsx changes these; the head, the rail and the words
// (DocEdit.tsx) draw them.
import { create } from "zustand";
import { getJSON, post } from "../../lib/api.ts";
import { setDraft } from "../../lib/hooks.ts";
import { noteHref } from "../../lib/route.ts";
import { getApp, takeRows, threadRow } from "../../lib/store.ts";
import type { NoteCommentView, NoteRow, NoteView, Question } from "../../lib/types.ts";
import type { Role } from "../../../plugin/shared/roles.ts";
import type { NoteMet, NoteVersion } from "../../../plugin/shared/types.ts";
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

// An agent or a thread @'d in a line, while the cursor's in it: who it'd ask, by its token in the words.
export interface Ask {
  tok: string;
  name: string;
  agent: string;
  to: { agent: string } | { thread: string };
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
  // Where each open comment's words are in the note's words, and each suggestion's (-1: not in it any more).
  pos: Record<string, number>;
  // The note as its markdown (Markdown).
  md: boolean;
  // Its Share panel open (the note's id); the resolved comments shown; all its threads shown.
  look: boolean; // how it looks, open under its head
  versions: string | null; // its versions, open there too: the one that's open, or "" for none
  res: boolean;
  threadsAll: boolean;
  // The lines an agent was just @'d in, by the block's id in the editor.
  asks: Record<number, Ask>;
  // The emoji to pick from, for its icon: what it's beside, and the one the keys are at.
  emojis: { rect: { left: number; top: number; bottom: number }; at: number } | null;
  // The words that someone who can only comment suggests others for, and where those are.
  suggest: { find: string; rect: { left: number; top: number; width: number } } | null;
}
const FRESH = { note: null, title: "", emoji: "", active: null, draft: null, pos: {}, md: false, look: false, versions: null, res: false, threadsAll: false, asks: {}, emojis: null, suggest: null };
export const useNote = create<NoteState>(() => ({ ...FRESH }));
export const getNote = useNote.getState;
export const setNote = useNote.setState;
// Its words, as Markdown: the server's, with what's typed since. By themselves, so that what's around them isn't drawn again
// at each letter.
const useText = create<{ text: string }>(() => ({ text: "" }));
export const useDocText = () => useText((s) => s.text);
export const docText = () => useText.getState().text;
export const setDocText = (text: string) => useText.setState({ text });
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
