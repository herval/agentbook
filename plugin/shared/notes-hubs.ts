// A doc two of your machines both have, put together (server/records.ts's take): each may have changed it while they
// couldn't reach each other. Both do this on their own as the other's copy arrives, and come out with the same doc, so
// nothing here may depend on which of the two it runs on, or on the ids a machine gives threads and agents.
//
// - Its words: a version says how many changes of each machine's are in it (`clock`). One that has all of the other's
//   is the doc's; two that each have some the other doesn't are put together (notes-merge.ts) from the last version both
//   had, as a version of its own. Where both changed the same words, a person's stay over an agent's, else the later
//   ones, and the others are a suggestion beside them. With no version in common the later text stays; the other is in
//   its versions.
// - Its settings (who sees it, who's on it, where it is, how it looks…): each from whoever set it last (`set`).
// - The agents on it: each from whoever put it on or took it off last (agents-on.ts).
// - Comments and what's said in them, suggestions, files, what was set in its figures, and the threads that read it: all
//   of both. A comment resolved here and opened again there is as it was last; a suggestion settled on one is settled.
//
// A machine with agentbook from before this has no clocks and takes the later copy whole, as ever. What it wrote is put
// together here too, from the last version both had.
import type { Iso, Note, NoteComment, NoteRef, NoteSuggestion, NoteVersion } from "./types.ts";
import { mergeAgentsOn } from "./agents-on.ts";
import { asSuggestion, mergeText, movedNth, placesOf } from "./notes-merge.ts";
import { headKnown, headRow, nameOf, setMet, versionId } from "./notes.ts";
import { plainText } from "./notes-md.ts";
import { canonical } from "./signed.ts";

type Clock = Record<string, number>;
const covers = (a: Clock, b: Clock): boolean => Object.entries(b).every(([k, n]) => (a[k] || 0) >= n);
const join = (a: Clock, b: Clock): Clock => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map((k) => [k, Math.max(a[k] || 0, b[k] || 0)]));
const count = (c: Clock): number => Object.values(c).reduce((x, n) => x + n, 0);

interface Side {
  n: Note;
  words: [title: string, emoji: string, text: string];
  // What of each machine's is in its text; `floor`, without what an older agentbook wrote on top, which counts nothing.
  clock: Clock;
  floor: Clock;
  at: Iso;
  person: boolean;
}
function sideOf(n: Note): Side {
  const words: Side["words"] = [n.title, n.emoji, n.text];
  const floor = n.head?.clock || {};
  return { n, words, floor, clock: headKnown(n) ? floor : { ...floor, [`~${nameOf(words)}`]: 1 }, at: n.last?.at || n.updated, person: !!n.last?.by?.user };
}
const sameWords = (a: Side["words"], b: Side["words"]) => a.every((x, i) => x === b[i]);
// Which of two sides' words stay where they clash: a person's, else the later's, else either, but the same everywhere.
const stays = (a: Side, b: Side): Side => (a.person !== b.person ? (a.person ? a : b) : a.at !== b.at ? (a.at > b.at ? a : b) : nameOf(a.words) >= nameOf(b.words) ? a : b);

// The last version both started from: of those whose changes are in both, the one with the most. Versions from before
// they had clocks: the latest there's only one of by its number, as two machines that went on apart each made the next.
function common(a: Side, b: Side, rows: NoteVersion[]): NoteVersion | undefined {
  const mine = rows.filter((v) => !v.aside);
  const both = mine.filter((v) => v.clock && covers(a.floor, v.clock) && covers(b.floor, v.clock));
  const best = both.sort((x, y) => count(y.clock!) - count(x.clock!) || y.at.localeCompare(x.at) || y.id.localeCompare(x.id))[0];
  if (best) return best;
  const top = Math.min(a.n.version, b.n.version);
  for (const v of mine.filter((x) => !x.clock && x.v <= top).sort((x, y) => y.v - x.v || y.at.localeCompare(x.at))) if (mine.every((x) => x.v !== v.v || x.text === v.text)) return v;
  return undefined;
}

type Text = Pick<Note, "title" | "emoji" | "text" | "last" | "head">;
interface Put {
  text: Text;
  row?: NoteVersion;
  suggestions: NoteSuggestion[];
  comments: NoteComment[];
  met: NonNullable<Note["met"]>;
}
const asIs = (s: Side, clock: Clock): Put => {
  const { title, emoji, text, last, head } = s.n;
  // Unless both are from before clocks, and the same.
  const known = Object.keys(clock).some((k) => !k.startsWith("~")) || !!head;
  return { text: { title, emoji, text, last, ...(known ? { head: { id: headKnown(s.n) ? head!.id : `${s.n.alias || s.n.id}@${last?.v || s.n.version}`, at: s.at, clock } } : {}) }, suggestions: [], comments: [], met: [] };
};
function putWords(a: Side, b: Side, rows: NoteVersion[], v: number): Put {
  const [x, y] = [covers(a.clock, b.clock), covers(b.clock, a.clock)];
  const all = join(a.clock, b.clock);
  if (x && y) return asIs(nameOf([a.words, a.n.head?.id]) >= nameOf([b.words, b.n.head?.id]) ? a : b, all);
  if (x || y) return asIs(x ? a : b, all);
  const kept = stays(a, b);
  const other = kept === a ? b : a;
  if (sameWords(a.words, b.words)) return asIs(kept, all);
  const base = common(a, b, rows);
  if (!base) return asIs(a.at > b.at || (a.at === b.at && kept === a) ? a : b, all);
  const was: Side["words"] = [base.title, base.emoji ?? kept.words[1], base.text];
  // Only one of them changed it: that one's, and an older agentbook's that changed nothing isn't counted.
  if (sameWords(other.words, was)) return asIs(kept, headKnown(other.n) ? all : join(kept.clock, other.floor));
  if (sameWords(kept.words, was)) return asIs(other, headKnown(kept.n) ? all : join(other.clock, kept.floor));
  const one = (i: 0 | 1) => (kept.words[i] === was[i] ? other.words[i] : kept.words[i]);
  const m = other.n.text === was[2] || other.n.text === kept.n.text ? null : kept.n.text === was[2] ? { text: other.n.text, clashes: [], met: [] } : mergeText(was[2], other.n.text, kept.n.text);
  const words: Side["words"] = [one(0), one(1), m ? m.text : kept.n.text];
  if (sameWords(words, other.words)) return asIs(other, all);
  const at = new Date(Math.max(Date.parse(a.at), Date.parse(b.at)) + 1).toISOString();
  const [title, emoji, text] = words;
  const id = versionId(a.n, v, [all, words]);
  const { by } = kept.n.last;
  const hand = kept.n.last.hand && other.n.last.hand;
  // With nothing of the other's that isn't beside it, it's the version that stayed.
  const out: Put = sameWords(words, kept.words) ? asIs(kept, all) : { text: { title, emoji, text, last: { v, at, by, hand, merged: true }, head: { id, at, clock: all } }, row: { id, note: a.n.id, v, at, started: at, by, hand, title, emoji, text, clock: all, merged: true }, suggestions: [], comments: [], met: [] };
  const left = new Set<string>();
  for (const [i, c] of (m?.clashes || []).entries()) {
    const s = asSuggestion(c);
    if (!s) {
      left.add(c.kept);
      continue;
    }
    const k = nameOf([id, i, c.kept, c.other]);
    const said = other.n.last.by;
    const nth = Math.max(0, placesOf(text, s.find).indexOf(s.at));
    out.suggestions.push({ id: `s${k}`, at, by: said, comment: `c${k}`, find: s.find, replace: s.replace, ...(nth ? { nth } : {}), met: true, state: "open", settled: null });
    out.comments.push({ id: `c${k}`, at, by: said, quote: plainText(s.find).trim(), nth: 0, msgs: [{ id: `m${k}`, at, by: said, text: "", sugg: `s${k}` }], launch: null, post: null, resolved: null });
  }
  const marked = a.person && b.person ? (m?.met || []).filter((md) => left.has(md) || m!.clashes.some((c) => c.kept === md)) : m?.met || [];
  const there = left.size ? headRow(other.n, rows.filter((r) => !r.clock || covers(other.floor, r.clock)))?.id : undefined;
  out.met = marked.map((md) => ({ md, ...(left.has(md) && there ? { left: there } : {}) }));
  return out;
}

/* ---------- what's said on it, and its settings ---------- */

// Both lists by what names each thing; one in both as `two` puts it together, from the older copy and the newer.
function united<T extends { at: Iso }>(old: T[] | undefined, now: T[] | undefined, key: (x: T) => string, two: (o: T, n: T) => T): T[] {
  const had = new Map((old || []).map((x) => [key(x), x]));
  const out = [...(now || []).map((x) => (had.has(key(x)) ? two(had.get(key(x))!, x) : x))];
  const keys = new Set(out.map(key));
  out.push(...(old || []).filter((x) => !keys.has(key(x))));
  return out.sort((x, y) => x.at.localeCompare(y.at) || key(x).localeCompare(key(y)));
}
const later = (...all: (Iso | undefined)[]): Iso => all.reduce<string>((m, x) => (x && x > m ? x : m), "");
function comment(o: NoteComment, n: NoteComment): NoteComment {
  const opened = later(o.reopened, n.reopened);
  const done = [o.resolved, n.resolved].filter((r) => r && r.at > opened).sort((x, y) => x!.at.localeCompare(y!.at)).at(-1) || null;
  return { ...o, ...n, launch: n.launch ?? o.launch, post: n.post ?? o.post, msgs: united(o.msgs, n.msgs, (m) => m.id, (_, m) => m), resolved: done, ...(opened ? { reopened: opened } : {}) };
}
const SETTLED = ["open", "undone", "kept"];
const suggestion = (o: NoteSuggestion, n: NoteSuggestion): NoteSuggestion => (SETTLED.indexOf(o.state) > SETTLED.indexOf(n.state) ? o : n);
const ref = (o: NoteRef, n: NoteRef): NoteRef => ({ ...o, ...n, how: o.how === "named" ? "named" : n.how, at: later(o.at, n.at) });
// What applyNote (notes.ts) says it set, and when.
const SET = ["parent", "workspace", "page", "tab", "look", "guide", "picture", "site", "archived", "visibility", "people", "met"] as const;

export interface TwoNotes {
  note: Note;
  // The version its words are, when neither had it.
  row?: NoteVersion;
  // Which of the two it's the same as, when it is.
  is: "here" | "got" | null;
}
// `here`, this machine's copy, and `got`, another's, each with its versions.
export function mergeNote(here: Note, got: Note, rowsHere: NoteVersion[], rowsGot: NoteVersion[]): TwoNotes {
  got = { ...got, id: here.id, machine: here.machine, ...(here.alias ? { alias: here.alias } : {}) };
  // What was said on the copy that changed later stands where nothing says better; which that is, the same on both.
  const rank = (n: Note) => [n.changed || "", nameOf([n.title, n.text, n.head?.id, n.set, n.comments?.length, n.suggestions?.map((s) => [s.id, s.state])])].join(" ");
  const [old, now] = rank(got) >= rank(here) ? [here, got] : [got, here];
  const seen = new Set(rowsHere.map((r) => `${r.id} ${r.at}`));
  const rows = [...rowsHere, ...rowsGot.filter((r) => !seen.has(`${r.id} ${r.at}`)).map((r) => ({ ...r, note: here.id }))];
  const version = Math.max(here.version, got.version);
  const words = putWords(sideOf(old), sideOf(now), rows, version + 1);
  const set = join2(old.set, now.set);
  const note: Note = {
    ...old,
    ...now,
    ...words.text,
    version: words.row ? version + 1 : version,
    updated: later(old.updated, now.updated, words.row?.at),
    rev: Math.max(old.rev || 0, now.rev || 0),
    files: { ...old.files, ...now.files },
    states: Object.fromEntries([...new Set([...Object.keys(old.states || {}), ...Object.keys(now.states || {})])].map((k) => [k, (old.states?.[k]?.at || "") > (now.states?.[k]?.at || "") ? old.states![k] : now.states![k]])),
    refs: united(old.refs, now.refs, (r) => r.post || `launch ${r.launch}`, ref),
  };
  if (!words.text.head) delete note.head;
  const agents = mergeAgentsOn(old.agents, now.agents);
  if (agents) note.agents = agents;
  for (const k of ["files", "states", "refs"] as const) if (!old[k] && !now[k]) delete note[k];
  if (set) note.set = set;
  for (const k of SET) {
    const from = (old.set?.[k] || "") > (now.set?.[k] || "") ? old : now;
    if (from[k] === undefined) delete note[k];
    else (note as unknown as Record<string, unknown>)[k] = from[k];
  }
  // Each one's suggestions stay on the words they were on in its own text.
  const moved = (n: Note) => (n.suggestions || []).map((s) => {
    const nth = s.state === "open" ? movedNth(n.text, note.text, s.find, s.nth) : s.nth;
    const { nth: _, ...x } = s;
    return nth ? { ...x, nth } : x;
  });
  note.suggestions = [...united(moved(old), moved(now), (s) => s.id, suggestion), ...words.suggestions];
  note.comments = [...united(old.comments, now.comments, (c) => c.id, comment), ...words.comments];
  setMet(note, [...(note.set?.met ? note.met || [] : [...(old.met || []), ...(now.met || [])]), ...words.met]);
  const said = ({ rev: _, changed: __, alias: ___, machine: ____, ...n }: Note) => canonical(JSON.parse(JSON.stringify(n)));
  const all = said(note);
  const last = later(here.changed, got.changed);
  const [mine, theirs] = [all === said(here), all === said(got)];
  const first = String(here.changed || "").localeCompare(String(got.changed || ""));
  // The same as one of them, which a machine that has the other takes as it's the later; else it's a change of its own,
  // later than both.
  const is = mine && (first > 0 || (theirs && !first)) ? "here" : theirs && (first < 0 || mine) ? "got" : null;
  note.changed = is ? last : new Date(Date.parse(last || note.updated) + 1).toISOString();
  return { note, ...(words.row ? { row: words.row } : {}), is };
}
function join2(a: Note["set"], b: Note["set"]): Note["set"] {
  if (!a || !b) return a || b;
  return Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map((k) => [k, later(a[k], b[k])]));
}
// Whether a version was typed on from: a later one of the same sitting has taken its place (addVersion in notes.ts).
export const typedOn = (v: NoteVersion, all: NoteVersion[]): boolean => !!v.hub && !!v.clock && v.hand && !v.accepted && all.some((x) => x.hub === v.hub && x.started === v.started && x.at !== v.at && x.hand && !x.accepted && !!x.clock && x.by?.user === v.by?.user && (x.clock[v.hub!] || 0) > v.clock![v.hub!]);
// Those another has taken the place of, gone from here too, but what the note still names.
export function dropTypedOn(rows: NoteVersion[], n: Note | undefined): NoteVersion[] {
  const mine = rows.filter((v) => v.note === n?.id);
  const named = new Set([n?.head?.id, ...(n?.met || []).map((m) => m.left)]);
  const gone = new Set(mine.filter((v) => !named.has(v.id) && typedOn(v, mine)));
  return gone.size ? rows.filter((v) => !gone.has(v)) : rows;
}
// Another machine's copy, as this one takes it (record.put, server/records.ts): the two put together (none: this one's is
// all there is), the versions this one lacks, and whether it's a change of its own (`own`), which goes on to every
// machine, the one it came from too. `exact`: the doc is that machine's, so its versions' ids of who wrote them are
// right. Null: nothing new in it.
export function putNote(here: Note, got: Note, mine: NoteVersion[], rows: NoteVersion[], exact = false): { note: Note | null; row?: NoteVersion; rows: NoteVersion[]; own: boolean } | null {
  const { note, row, is } = mergeNote(here, got, mine, rows);
  const have = new Map(mine.map((v) => [v.id, v]));
  const all = [...mine, ...rows];
  const more = rows.filter((v) => {
    const h = have.get(v.id);
    if (h?.at === v.at) return exact && canonical({ ...v, note: here.id }) !== canonical(h);
    return !have.has(`${v.id}~${Date.parse(v.at) || 0}`) && !typedOn(v, all);
  });
  if (is === "here" && !more.length) return null;
  return { note: is === "here" ? null : note, ...(row ? { row } : {}), rows: [...more, ...(row ? [row] : [])], own: !is };
}
