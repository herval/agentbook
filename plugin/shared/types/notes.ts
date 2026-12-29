// Notes, comments, suggestions, references, and versions. Types only, which Node strips: nothing here runs.

import type { AgentOn } from "../agents-on.ts";
import type { By, Iso, Visibility } from "./common.ts";
import type { Picture } from "./agents.ts";
import type { PublicCopy } from "./pages.ts";
import type { LiveStates } from "../live-state.ts";
import type { Role } from "../roles.ts";

// A document a person writes in agentbook (notes.ts), with the comments on its words and the edits agents suggest.
export interface Note {
  // The machine it belongs to (design/hubs-and-spokes.md): its id on its person's agentbook account. A hub's page
  // keeps every machine's; a spoke's, its own only. Null: the page's own machine (or one not on an account).
  machine?: string | null;
  // When it last changed, on any page (design/hubs-and-spokes.md): pages send each other a record's changes, and the
  // later one wins. `alias`: its id on the page it came from, when that id was another record's here.
  changed?: string;
  alias?: string;
  id: string;
  title: string;
  emoji: string;
  // A picture it shows in place of its emoji (a page's, pages.ts).
  picture?: Picture | null;
  // Its public copy, as a page's (pages.ts).
  site?: PublicCopy | null;
  // The note it's inside of.
  parent: string | null;
  owner: string | null;
  by: By;
  // The agent that made it.
  made: string | null;
  workspace: string | null;
  page: string | null;
  text: string;
  visibility?: Visibility;
  people?: NotePerson[];
  // The agents on it (agents-on.ts).
  agents?: AgentOn[];
  version: number;
  created: Iso;
  updated: Iso;
  archived: Iso | null;
  comments: NoteComment[];
  suggestions: NoteSuggestion[];
  // Its own files (its pictures, its figures and the rows behind them), by name: files/<name> in its text. Added to,
  // never taken out: an older version of its text may name one.
  files?: Record<string, NoteFile>;
  // What readers set in its figures that can be used, by the figure's file (live-state.ts).
  states?: LiveStates;
  // How it's set: its font (a serif, or a monospaced one) and how wide its page is; neither, as docs are.
  look?: NoteLook;
  // How agents are to keep it, in the words of the people on it: read by each agent that works on it, and by a routine
  // that keeps it.
  guide?: string;
  // The claude.ai doc it's a copy of.
  from?: string | null;
  // One shown as a tab of the doc it's inside of, and where in the row.
  tab?: number | null;
  // Counts everything that happens on it.
  rev: number;
  last: NoteLast;
  // The version its text is (none on one last written before versions had ids of their own).
  head?: NoteHead;
  // When each of its settings was last set (who sees it, who's on it, where it is, its look…), so two of your machines
  // that each set one keep both (notes-hubs.ts).
  set?: Record<string, Iso>;
  // Its blocks in which two changes met, until one of them is looked at or changed again (notes-merge.ts).
  met?: NoteMet[];
  // The threads that named it or read it.
  refs?: NoteRef[];
}
// `clock`: how many changes of the text each of your machines made, of those that are in it. One whose counts are all at
// least another's has everything that one has.
export interface NoteHead {
  id: string;
  at: Iso;
  clock: Record<string, number>;
}
// A block (its markdown) two changes met in, and the version that has what was left out of it, if that isn't beside it as
// a suggestion.
export interface NoteMet {
  md: string;
  left?: string;
}
export interface NoteLook {
  font?: "serif" | "mono";
  width?: "wide" | "full";
}
export interface NoteFile {
  sha: string;
  size: number;
  type: string;
}
// Someone its owner put on it (an account id), and what they may do in it (roles.ts; none says change it).
export interface NotePerson {
  user: string;
  role?: Role;
  at: Iso;
  by: string | null;
}
export interface NoteLast {
  v: number;
  at: Iso;
  by: By;
  hand: boolean;
  accepted?: NoteAccepted;
  merged?: boolean;
}
// A suggestion accepted: which, and whose.
export interface NoteAccepted {
  sid: string;
  by: By;
}
// A comment on a note's words (`quote`, the `nth` place they are), a short conversation, and the thread it talks to.
// `spot`: the line of the markdown an agent was @'d in.
export interface NoteComment {
  id: string;
  at: Iso;
  by: By;
  quote: string;
  nth: number;
  spot?: string;
  // On a page (a dashboard, an app, a canvas): its widget, by id, or its screen, by file; none is all of it.
  place?: string;
  // What a package it came in said of it that has no place here (server/api/packages.ts).
  more?: Record<string, unknown>;
  msgs: NoteMessage[];
  launch: string | null;
  post: string | null;
  // The bot it talks to, which has no thread for it (shared/bots.ts): what's said in it waits for that one.
  agent?: string;
  resolved: { at: Iso; by: By } | null;
  // When it was last opened again: a copy of it resolved before that is older.
  reopened?: Iso;
}
// A message in a comment. `sugg`: the suggestion it is.
export interface NoteMessage {
  // Who said it where the doc was brought in from, by name (`by` is who brought it in).
  name?: string;
  id: string;
  at: Iso;
  by: By;
  text: string;
  sugg?: string;
  more?: Record<string, unknown>;
}
// An edit an agent suggests: these words (`find`) replaced by those, until it's kept or undone.
export interface NoteSuggestion {
  id: string;
  at: Iso;
  by: By;
  comment: string;
  find: string;
  replace: string;
  // Which of the places its words are (none: the first). It stays theirs as the text around them changes.
  nth?: number;
  // What someone wrote over words that had changed meanwhile: those stayed, and this was kept beside them.
  met?: boolean;
  state: "open" | "kept" | "undone";
  settled: { at: Iso; by: By } | null;
}
// A thread that names a note or reads it, by its thread, or by its launch while it starts.
export interface NoteRef {
  post?: string;
  launch?: string;
  how: "named" | "read";
  at: Iso;
}
// One version of a note. Hand edits a few minutes apart are one, `started` when the first was made.
export interface NoteVersion {
  id: string;
  note: string;
  v: number;
  at: Iso;
  started: Iso;
  by: By;
  hand: boolean;
  accepted?: NoteAccepted;
  title: string;
  emoji?: string;
  text: string;
  // The machine it was written on, and what its text has of each machine's changes (NoteHead).
  hub?: string;
  clock?: Record<string, number>;
  // Two changes put together; what someone wrote that was left out where they clashed, kept aside (it was never the
  // doc's text); an older version, put back.
  merged?: boolean;
  aside?: boolean;
  back?: number;
}
