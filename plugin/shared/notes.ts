// Notes: documents a person writes in agentbook, a block at a time, kept as markdown; the
// comments on their words, and the edits agents suggest. A note is a person's, like a page, and lives in the
// server's store. Every change to its text is a version, with who made it: { user } by hand, or { agent, post }.
//
// A save says which version it started from, and one that started from an older one than the note has is put together with
// what changed since (notes-merge.ts; server/core/note-save.ts), so nobody's words are written over. Two of your machines
// that changed it apart put the two together the same way (notes-hubs.ts): `head` says what of each one's changes its
// text has.
//
// Comments and suggestions find their words by the words (a comment's `quote`, a suggestion's `find`), not by a
// place in the text, so they stay on them as the note changes around them: the words, and which of the places they are
// (`nth`). A comment is a short conversation: its
// messages, yours and agents', and the thread it talks to (`launch`, then `post`) once it names an agent. A
// suggestion is one of those messages: these words, replaced by those, until you accept or reject it.
//
// You can also @ an agent in the text itself, at a point in it: that's a comment on the line it's in, whose `spot` is
// that line of the markdown, which its agent is told to work at. And a thread can name a note, or read one, without a
// comment: `refs` keeps those, so the note can list every thread tied to it.
//
// A note is its owner's. They say who's on it (`people`, by account id), each to see it, to comment and suggest in it, or to work in it as its owner
// does (`role`, roles.ts). Someone on a note it's inside of is on it too, with the strongest role they have on the way up.
//
// The store applies the ops with applyNote(): note.create, note.write, note.file, note.archive, note.visibility, note.person,
// note.comment, note.reply, note.thread, note.resolve, note.suggest, note.settle and note.ref. The routes (main.ts)
// check and shape what goes in.

import type { By, Iso, Note, NoteAccepted, NoteComment, NoteFile, NoteHead, NoteLook, NoteMet, NoteSuggestion, NoteVersion, PublicCopy, State } from "./types.ts";
import { openIn, replyIn, resolveIn, startComment, threadOf } from "./comments.ts";
import type { Said, TalksTo } from "./comments.ts";
import { accept } from "./notes-md.ts";
import { movedNth } from "./notes-merge.ts";
import { madeBy, setAgentOn } from "./agents-on.ts";
import type { AgentSet } from "./agents-on.ts";
import { roleKept, roleOf } from "./roles.ts";
import type { Role } from "./roles.ts";
import { levelOf } from "./visibility.ts";
import { withState } from "./live-state.ts";
import { pictureField } from "./picture-field.ts";

// What applyNote changes of the store's state.
type NoteState = Pick<State, "notes" | "note_versions">;
// A text someone wrote that isn't the note's: kept as a version of its own, aside.
export interface NoteAside {
  by: By;
  hand?: boolean;
  text: string;
  title?: string;
  emoji?: string;
}
// The ops applyNote applies, each on the note `nid`. `hub`: the machine whose page it's done on (server/core/machines.ts
// stamps it), for what changes the text.
export type NoteOp =
  | { t: "note.create"; nid: string; machine?: string | null; title?: string; emoji?: string; parent?: string | null; owner?: string | null; by: By; made?: string | null; workspace?: string | null; page?: string | null; text?: string; visibility?: unknown; hand?: boolean; files?: Record<string, NoteFile>; from?: string | null; tab?: number | null; hub?: string | null }
  // Put together from two changes (`merged`): the blocks both changed (`met`; `left`, the version that has what was left
  // out of one, or true when that's `aside`). `back`: an older version put back, by its number, which is a version of its own.
  | { t: "note.write"; nid: string; by: By; hand?: boolean; text?: string; title?: string; emoji?: string; parent?: string | null; workspace?: string | null; page?: string | null; tab?: number | null; from?: string; look?: NoteLook; guide?: string; hub?: string | null; merged?: boolean; met?: { md: string; left?: boolean | string }[]; aside?: NoteAside; back?: number }
  // A block two changes met in, looked at.
  | { t: "note.met"; nid: string; md: string }
  // Files added to it, by name (one already there is put in its place).
  | { t: "note.file"; nid: string; files: Record<string, NoteFile> }
  // What a reader set in a figure of its (live-state.ts), by its file's name; null: nothing.
  | { t: "note.state"; nid: string; block: string; value: unknown; by?: string | null }
  | { t: "note.archive"; nid: string; archived?: boolean; by?: By }
  // Its picture, or none (null): its emoji again.
  | { t: "note.picture"; nid: string; picture?: unknown }
  // Its public copy (server/api/public-site.ts), or none (null).
  | { t: "note.site"; nid: string; site: PublicCopy | null }
  | { t: "note.visibility"; nid: string; visibility: unknown }
  // `by`: the username of who did it. `role`: what they may do in it (none: as it was, and to edit for someone new).
  | { t: "note.person"; nid: string; user: string; role?: Role; remove?: boolean; by?: string | null }
  // The agents on it: put on, given another role or taken off.
  | { t: "note.agents"; nid: string; set: AgentSet[] }
  | ({ t: "note.comment"; nid: string; cid: string; quote?: string; nth?: number; spot?: string; post?: string | null } & Said)
  | ({ t: "note.reply"; nid: string; cid: string } & Said)
  | ({ t: "note.thread"; nid: string; cid: string } & TalksTo)
  | { t: "note.resolve"; nid: string; cid: string; resolved?: boolean; by: By }
  | ({ t: "note.suggest"; nid: string; sid: string; cid: string; find: string; replace?: string; nth?: number; met?: boolean } & Said)
  | { t: "note.settle"; nid: string; sid: string; keep?: boolean; quote?: string; by: By; hub?: string | null }
  | { t: "note.ref"; nid: string; post?: string; launch?: string; how: "named" | "read" };

export const NOTE_MAX = 200 * 1024; // a note's markdown
export const COMMENT_MAX = 8000;
export const NOTE_FILES = 200; // a note's files: how many, and how big one is, and all of them
export const NOTE_FILE_MAX = 48 * 1024 * 1024;
export const NOTE_FILES_BYTES = 256 * 1024 * 1024;
export const GUIDE_MAX = 20000; // its instructions for agents
// How a doc is set, from what's given: only what it may be.
export const lookFrom = (v: unknown): NoteLook => {
  const { font, width } = (v && typeof v === "object" ? v : {}) as NoteLook;
  return { ...(font === "serif" || font === "mono" ? { font } : {}), ...(width === "wide" || width === "full" ? { width } : {}) };
};
// A file's name in a note, from the one it came with ("Screen Shot 1.png" is "screen-shot-1.png"), apart from those it
// has (`taken`).
export function noteFileName(name: unknown, taken: (n: string) => boolean = () => false): string {
  const [, stem, ext] = /^(.*?)(\.[a-z0-9]{1,8})?$/i.exec(String(name || "").split(/[\\/]/).pop() || "") || [];
  const base = (stem || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9_-]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 60) || "file";
  const end = (ext || "").toLowerCase();
  if (!taken(`${base}${end}`)) return `${base}${end}`;
  for (let n = 2; ; n++) if (!taken(`${base}-${n}${end}`)) return `${base}-${n}${end}`;
}
export const VERSIONS_KEPT = 300; // per note; older ones go
export const REFS_KEPT = 200; // the threads that named or read a note, the latest ones
const SITTING_MS = 5 * 60e3; // your edits this close together are one version

export const openComments = (n: Pick<Note, "comments">): NoteComment[] => openIn(n.comments);
export const openSuggestions = (n: Pick<Note, "suggestions">): NoteSuggestion[] => (n.suggestions || []).filter((s) => s.state === "open");

// Accepting a suggestion: its words, replaced. Null when they aren't there any more.
export const acceptIn = (text: string, s: Pick<NoteSuggestion, "find" | "replace" | "nth">): string | null => accept(text, s);

/* ---------- versions ---------- */

// A short name for what something says, the same on every machine (53 bits of it: cyrb53).
export function nameOf(v: unknown): string {
  const s = JSON.stringify(v);
  let h1 = 0xdeadbeef;
  let h2 = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 = Math.imul(h1 ^ c, 2654435761);
    h2 = Math.imul(h2 ^ c, 1597334677);
  }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (4294967296 * (2097151 & h2) + (h1 >>> 0)).toString(36);
}
// A version's id: its note's (as the machine it came from calls it), its number and what it says, so a version two of
// your machines each made is told from another of that number, and one they both made the same is one.
export const versionId = (n: Pick<Note, "id" | "alias">, v: number, says: unknown): string => `${n.alias || n.id}@${v}.${nameOf(says)}`;
// Whether its `head` is of the text it has: code from before there were heads writes a text without saying.
export const headKnown = (n: Note): boolean => !!n.head && n.head.at === n.last?.at;
// The version a note's text is.
export const headRow = (n: Note, versions: NoteVersion[]): NoteVersion | undefined =>
  (headKnown(n) && versions.find((v) => v.note === n.id && v.id === n.head!.id)) || versions.findLast((v) => v.note === n.id && !v.aside && v.v === n.version) || versions.findLast((v) => v.note === n.id && !v.aside);
export const headId = (n: Note, versions: NoteVersion[]): string => (headKnown(n) ? n.head!.id : headRow(n, versions)?.id || `${n.id}@${n.version}`);

/* ---------- applying the ops (the store calls this) ---------- */

// The note as it is now, as its next version. Your hand edits a sitting apart are one: the last you made by hand, less than
// five minutes before, is replaced by this one (with a new id, since a version, once written, is never written again),
// whoever else wrote by hand meanwhile. One another of your machines made isn't replaced: that one has it as it is, and
// may have gone on from it.
interface Made {
  at: Iso;
  by: By;
  hand?: boolean;
  accepted?: NoteAccepted | null;
  merged?: boolean;
  back?: number;
  hub?: string | null;
}
function addVersion(state: NoteState, n: Note, { at, by, hand = false, accepted = null, merged = false, back, hub = null }: Made): void {
  const mine = state.note_versions.filter((v) => v.note === n.id);
  const last = hand && !accepted && back === undefined ? mine.findLast((v) => v.hand && !v.aside && !!by?.user && v.by?.user === by.user) : undefined;
  const since = last ? mine.slice(mine.indexOf(last) + 1) : [];
  const sitting = !!last && last.v > 1 && !last.accepted && last.back === undefined && (last.hub || null) === hub && (!last.merged || !!last.hub) && Date.parse(at) - Date.parse(last.started || last.at) < SITTING_MS && since.every((v) => v.hand && !v.accepted && v.back === undefined && (!v.merged || !!v.hub));
  if (sitting) state.note_versions = state.note_versions.filter((v) => v !== last);
  if (!sitting || since.length) n.version = (n.version || 0) + 1;
  const clock = { ...(n.head?.clock || {}), ...(hub ? { [hub]: (n.head?.clock[hub] || 0) + 1 } : {}) };
  const id = versionId(n, n.version, [at, by, clock, n.title, n.emoji, n.text]);
  const v: NoteVersion = { id, note: n.id, v: n.version, at, started: sitting ? last.started || last.at : at, by, hand, ...(accepted ? { accepted } : {}), title: n.title, emoji: n.emoji, text: n.text, ...(hub ? { hub, clock } : {}), ...(merged || (sitting && last.merged) ? { merged: true } : {}), ...(back !== undefined ? { back } : {}) };
  state.note_versions.push(v);
  n.updated = at;
  n.last = { v: n.version, at, by, hand, ...(accepted ? { accepted } : {}), ...(v.merged ? { merged: true } : {}) };
  n.head = { id, at, clock };
  prune(state, n);
}
// Only the latest are kept.
function prune(state: NoteState, n: Note): void {
  const mine = state.note_versions.filter((v) => v.note === n.id);
  if (mine.length <= VERSIONS_KEPT) return;
  const old = new Set(mine.slice(0, mine.length - VERSIONS_KEPT));
  state.note_versions = state.note_versions.filter((v) => !old.has(v));
}
// A text that isn't the note's, kept as its next version all the same. -> its id.
function addAside(state: NoteState, n: Note, x: NoteAside, at: Iso, hub: string | null = null): string {
  n.version = (n.version || 0) + 1;
  const row: NoteVersion = { id: versionId(n, n.version, [at, x.by, "aside", x.text]), note: n.id, v: n.version, at, started: at, by: x.by, hand: !!x.hand, title: x.title ?? n.title, emoji: x.emoji ?? n.emoji, text: x.text, ...(hub ? { hub } : {}), aside: true };
  state.note_versions.push(row);
  return row.id;
}
// The text changed: each open suggestion stays on the words it was on, and a block two changes met in is one no more once
// it's changed again.
export function textMoved(n: Note, was: string): void {
  if (n.text === was) return;
  for (const s of n.suggestions) {
    if (s.state !== "open") continue;
    const nth = movedNth(was, n.text, s.find, s.nth);
    if (nth) s.nth = nth;
    else delete s.nth;
  }
  setMet(n, n.met);
}
export function setMet(n: Note, met: NoteMet[] | undefined): void {
  const still = (met || []).filter((m, i, all) => n.text.includes(m.md) && all.findIndex((x) => x.md === m.md) === i).slice(-50);
  if (still.length) n.met = still;
  else delete n.met;
}
// Its settings an op sets, and when.
const setAt = (n: Note, now: Iso, ...keys: string[]) => void (keys.length && (n.set = { ...n.set, ...Object.fromEntries(keys.map((k) => [k, now])) }));

export function applyNote(state: NoteState, op: NoteOp, now: Iso): void {
  const n = state.notes[op.nid];
  if (op.t !== "note.create" && !n) return;
  if (n) n.rev = (n.rev || 0) + 1; // anything that happens on it: the page reads it again
  switch (op.t) {
    case "note.create": {
      if (n) break;
      // `owner`: the person whose note it is; `made`: the agent that made it, which may write it straight away
      // (it keeps it). `parent`: the note it's inside of.
      // Its `last` is its first version's, set just below.
      const note = { id: op.nid, title: op.title || "Untitled", emoji: op.emoji || "📄", parent: op.parent || null, owner: op.owner || null, by: op.by, made: op.made || null, workspace: op.workspace || null, page: op.page || null, ...madeBy(op.made || op.by?.agent, now), text: op.text || "", visibility: levelOf(op.visibility), people: [], version: 0, created: now, updated: now, archived: null, comments: [], suggestions: [], rev: 1, ...(op.files ? { files: op.files } : {}), ...(op.from ? { from: op.from } : {}), ...(op.tab != null ? { tab: op.tab } : {}) } as Note;
      state.notes[op.nid] = note;
      addVersion(state, note, { at: now, by: op.by, hand: !!op.hand, hub: op.hub });
      break;
    }
    case "note.write": {
      const before = { text: n.text, title: n.title, emoji: n.emoji };
      for (const k of ["text", "title", "emoji"] as const) if (op[k] !== undefined) n[k] = op[k];
      for (const k of ["parent", "workspace", "page"] as const) if (op[k] !== undefined) n[k] = op[k] || null;
      if (op.tab !== undefined) n.tab = op.tab;
      if (op.from) n.from = op.from;
      if (op.look !== undefined) n.look = lookFrom(op.look);
      if (op.guide !== undefined) n.guide = op.guide;
      setAt(n, now, ...(["parent", "workspace", "page", "tab", "look", "guide"] as const).filter((k) => op[k] !== undefined));
      const left = op.aside ? addAside(state, n, op.aside, now, op.hub) : undefined;
      // A new text or title is a version; where it is and what it's linked to aren't.
      if (n.text !== before.text || n.title !== before.title || n.emoji !== before.emoji || left) addVersion(state, n, { at: now, by: op.by, hand: !!op.hand, merged: op.merged, back: op.back, hub: op.hub });
      else n.updated = now;
      textMoved(n, before.text);
      if (op.met?.length) {
        setMet(n, [...(n.met || []), ...op.met.map((m) => ({ md: m.md, ...(typeof m.left === "string" ? { left: m.left } : m.left && left ? { left } : {}) }))]);
        setAt(n, now, "met");
      }
      break;
    }
    case "note.met":
      setMet(n, (n.met || []).filter((m) => m.md !== op.md));
      setAt(n, now, "met");
      break;
    case "note.file":
      n.files = { ...(n.files || {}), ...op.files };
      n.updated = now;
      break;
    case "note.state":
      n.states = withState(n.states, op.block, op.value, now, op.by);
      break;
    case "note.picture":
      n.picture = pictureField(op.picture);
      setAt(n, now, "picture");
      n.updated = now;
      break;
    case "note.site":
      n.site = op.site;
      setAt(n, now, "site");
      break;
    case "note.archive":
      n.archived = op.archived === false ? null : now;
      setAt(n, now, "archived");
      break;
    case "note.visibility":
      n.visibility = levelOf(op.visibility, levelOf(n.visibility));
      setAt(n, now, "visibility");
      break;
    case "note.person": {
      // Someone on it (`user`, their account id), what they may do in it, or taken off it (`remove`).
      const on = (n.people || []).some((p) => p.user === op.user);
      if (op.remove) n.people = (n.people || []).filter((p) => p.user !== op.user);
      else if (!on) n.people = [...(n.people || []), { user: op.user, ...roleKept(roleOf(op)), at: now, by: op.by || null }];
      else if (op.role) n.people = n.people.map((p) => (p.user === op.user ? { user: p.user, ...roleKept(roleOf(op)), at: p.at, by: p.by } : p));
      setAt(n, now, "people");
      break;
    }
    case "note.agents":
      for (const s of op.set || []) setAgentOn(n, s, now);
      break;
    case "note.comment":
      if (startComment(n.comments, op, now)) n.updated = now;
      break;
    case "note.reply":
      if (replyIn(n.comments, op.cid, op, now)) n.updated = now;
      break;
    case "note.thread":
      threadOf(n.comments, op.cid, op);
      break;
    case "note.resolve":
      resolveIn(n.comments, op.cid, op.resolved !== false, op.by, now);
      break;
    case "note.suggest": {
      if (n.suggestions.some((s) => s.id === op.sid)) break;
      n.suggestions.push({ id: op.sid, at: now, by: op.by, comment: op.cid, find: op.find, replace: op.replace ?? "", ...(op.nth ? { nth: op.nth } : {}), ...(op.met ? { met: true } : {}), state: "open", settled: null });
      replyIn(n.comments, op.cid, op, now);
      n.updated = now;
      break;
    }
    case "note.settle": {
      // Accepting one is a version of the note by whoever accepted it, saying whose suggestion it was.
      const s = n.suggestions.find((x) => x.id === op.sid);
      if (!s || s.state !== "open") break;
      if (op.keep) {
        const text = acceptIn(n.text, s);
        if (text == null) break;
        const was = n.text;
        n.text = text;
        addVersion(state, n, { at: now, by: op.by, hand: true, accepted: { sid: s.id, by: s.by }, hub: op.hub });
        textMoved(n, was);
        // The comment it answers moves onto the words it put in, so it stays beside them. One made in the text says
        // so in `quote` (the route's: it's the page's words, not the markdown's), and has no line to work at any more.
        const c = n.comments.find((x) => x.id === s.comment);
        if (c?.spot && op.quote !== undefined) {
          if (op.quote) c.quote = op.quote;
          delete c.spot;
        } else if (c?.quote && c.quote.includes(s.find)) c.quote = c.quote.replace(s.find, s.replace);
        else if (c?.quote && s.find.includes(c.quote) && s.replace) c.quote = s.replace;
      }
      // One kept beside words that clashed, rejected: they've been looked at.
      if (s.met && !op.keep) setMet(n, n.met?.filter((m) => m.left || !m.md.includes(s.find)));
      s.state = op.keep ? "kept" : "undone";
      s.settled = { at: now, by: op.by };
      break;
    }
    case "note.ref": {
      // A thread that names it or reads it (`how`), by its `post`, or by its `launch` while it starts. Named is the
      // stronger of the two, and stays.
      const refs = (n.refs ||= []);
      const was = refs.find((r) => (op.post && r.post === op.post) || (op.launch && r.launch === op.launch));
      if (was) {
        if (op.how === "named") was.how = "named";
        was.at = now;
      } else refs.push({ ...(op.post ? { post: op.post } : { launch: op.launch }), how: op.how, at: now });
      if (refs.length > REFS_KEPT) n.refs = refs.slice(-REFS_KEPT);
      break;
    }
  }
}

// How a note starts (its first lines, one after another) and how many words it has. Read again only once its text
// changed: every push of the page lists every note, and one can be a book.
const wordsKept = new WeakMap<Note, { text: string; plain: (t: string) => string; start: string; words: number }>();
function wordsOf(n: Note, plain: (t: string) => string): { start: string; words: number } {
  const text = n.text || "";
  const had = wordsKept.get(n);
  if (had && had.text === text && had.plain === plain) return had;
  const lines = plain(text).split("\n").map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const words = lines.join(" ");
  const now = { text, plain, start: lines.join(" · ").slice(0, 160), words: words ? words.split(" ").length : 0 };
  wordsKept.set(n, now);
  return now;
}
// What the list, the tree and the left column read of a note: all of it but its text and its conversations, which
// its own page asks for. `plain`: its words without markdown (notes-md.js, on the server's side).
export function noteSummary(n: Note, plain: (t: string) => string = (t) => t) {
  const open = openComments(n);
  const { start, words } = wordsOf(n, plain);
  return {
    id: n.id, title: n.title, emoji: n.emoji, ...(n.picture ? { picture: n.picture } : {}), ...(n.site ? { site: n.site } : {}), parent: n.parent, owner: n.owner, by: n.by, made: n.made, workspace: n.workspace, page: n.page,
    visibility: levelOf(n.visibility), people: (n.people || []).map((p) => p.user),
    ...(n.from ? { from: n.from } : {}), ...(n.tab != null ? { tab: n.tab } : {}), ...(n.look && Object.keys(n.look).length ? { look: n.look } : {}),
    version: n.version, created: n.created, updated: n.updated, archived: n.archived, last: n.last, rev: n.rev || 0,
    start, words,
    comments: open.length, suggestions: openSuggestions(n).length,
    // the threads its comments talk to, so the page can say when one is working or waits on you
    threads: [...new Set(open.map((c) => c.post).filter(Boolean))],
  };
}
