// Saving a doc's words. A save says which version it started from. When the doc has changed since, the two are put
// together (plugin/shared/notes-merge.ts), so a person, another window of theirs and an agent never write over each other:
// both changes are in it, and words both changed stay as one of them has them, with the other's as a suggestion beside
// them. A person's words stay over an agent's; else the ones that were there do. And its versions: to read, and to put one
// back (the people who can edit it).

import { asSuggestion, mergeText, placesOf } from "../../plugin/shared/notes-merge.ts";
import { headId, headRow, openSuggestions } from "../../plugin/shared/notes.ts";
import { plainText } from "../../plugin/shared/notes-md.ts";
import type { By, Note, NoteVersion } from "../../plugin/shared/types.ts";
import type { Asker } from "../core/types.ts";
import { commit, log, state } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { viewerName } from "../core/refs.ts";
import { noteKnown, noteOr404, noteThingId } from "./notes.ts";

// A doc's words: its text, its title and its icon. What a save started from, or what it writes of them.
export interface Words {
  text?: string;
  title?: string;
  emoji?: string;
}
type WriteOp = Extract<Parameters<typeof commit>[0], { t: "note.write" }>;
interface Beside {
  find: string;
  replace: string;
  nth: number;
}
export interface Together {
  // What goes in the note.write op.
  op: Pick<WriteOp, "text" | "title" | "emoji" | "merged" | "met" | "aside">;
  // Both had changed it: what's kept beside the words that stayed, and whose that is.
  merged: boolean;
  beside: Beside[];
  whose: By;
}

// What `by` wrote (`w`), started from `base`, as the doc has it now. `base` null: it goes in as it is.
export function together(n: Note, base: Words | null, w: Words, by: By): Together {
  const plain = { op: w, merged: false, beside: [], whose: by };
  if (!base) return plain;
  const person = !!by.user;
  const theirs = n.last?.by || {};
  // Its title and icon: whoever changed them, and a person over an agent.
  const pick = (k: "title" | "emoji") => (w[k] === undefined ? undefined : base[k] === undefined || w[k] === n[k] ? w[k] : w[k] === base[k] || (n[k] !== base[k] && !person && theirs.user) ? n[k] : w[k]);
  const title = pick("title");
  const emoji = pick("emoji");
  const names = { ...(title !== undefined ? { title } : {}), ...(emoji !== undefined ? { emoji } : {}) };
  if (w.text === undefined || base.text === undefined || w.text === n.text || n.text === base.text) return { ...plain, op: { ...w, ...names } };
  // Nothing new in its words: they stay as they are now.
  if (w.text === base.text) return { ...plain, op: { ...names } };
  const stays = person && !theirs.user;
  const m = stays ? mergeText(base.text, n.text, w.text) : mergeText(base.text, w.text, n.text);
  const whose = stays ? theirs : by;
  const beside: Beside[] = [];
  const left = new Set<string>();
  for (const c of m.clashes) {
    const s = asSuggestion(c);
    if (s) beside.push({ find: s.find, replace: s.replace, nth: Math.max(0, placesOf(m.text, s.find).indexOf(s.at)) });
    else left.add(c.kept);
  }
  // Two people typing see each other's words come in. What an agent wrote meanwhile, or words that clashed, are marked,
  // until someone looks at them.
  const marked = person && theirs.user ? m.met.filter((md) => left.has(md) || m.clashes.some((c) => c.kept === md)) : m.met;
  const met = marked.map((md) => ({ md, ...(left.has(md) ? { left: stays ? headId(n, state.note_versions) : true } : {}) }));
  // What it wrote, as it wrote it, is a version too when some of it can only be read there, and always for an agent, whose
  // next write starts from it.
  const aside = !stays && (left.size || !person) ? { aside: { by, hand: person, text: w.text, ...names } } : {};
  log(`notes: ${n.id}: ${person ? "a person's save" : "an agent's write"} put together with ${theirs.user ? "a person's" : "an agent's"}: ${m.met.length} block${m.met.length === 1 ? "" : "s"} both changed, ${m.clashes.length} kept beside`);
  return { op: { ...names, text: m.text, merged: true, met, ...aside }, merged: true, beside, whose };
}
// What was left out where they clashed, as suggestions on the words that stayed (after the write is in). One of the same
// agent's or person's, on the same words, takes the place of the last.
export function keepBeside(nid: string, { beside, whose }: Together): void {
  const by: By = whose.agent ? { agent: whose.agent, post: whose.post } : whose;
  for (const b of beside) {
    const was = openSuggestions(state.notes[nid]).find((s) => s.met && s.find === b.find && (s.nth || 0) === b.nth && (s.by?.agent || s.by?.user) === (by.agent || by.user));
    if (was?.replace === b.replace) continue;
    if (was) {
      commit({ t: "note.settle", nid, sid: was.id, keep: false, by });
      commit({ t: "note.resolve", nid, cid: was.comment, by });
    }
    const [cid, mid, sid] = [noteThingId(null, "c"), noteThingId(null, "m"), noteThingId(null, "s")];
    commit({ t: "note.comment", nid, cid, mid, quote: plainText(b.find).trim(), text: "", sid, by, ...(by.post ? { post: by.post } : {}) });
    commit({ t: "note.suggest", nid, sid, cid, mid, find: b.find, replace: b.replace, ...(b.nth ? { nth: b.nth } : {}), met: true, text: "", by });
  }
}

/* ---------- what a save started from ---------- */

const versionsOf = (n: Note): NoteVersion[] => state.note_versions.filter((v) => v.note === n.id);
const wordsOf = (v: NoteVersion): Words => ({ text: v.text, title: v.title, ...(v.emoji ? { emoji: v.emoji } : {}) });
// The version a page says it had, by its id: null when it's the one there now; undefined when it isn't kept any more, and
// the page has to say what it had (`was`).
export function startedFrom(n: Note, base: string, was?: Words | null): Words | null | undefined {
  if (base === headId(n, state.note_versions)) return null;
  const v = versionsOf(n).find((x) => x.id === base);
  if (v) return wordsOf(v);
  return was && typeof was.text === "string" ? { text: was.text, ...(typeof was.title === "string" ? { title: was.title } : {}), ...(typeof was.emoji === "string" ? { emoji: was.emoji } : {}) } : undefined;
}
// What each thread last read of a doc (ab_note_read), so what it writes next starts from there: the latest reads.
const READS_KEPT = 200;
const reads = new Map<string, Words & { at: string }>();
export function sayRead(n: Note, post: string | null | undefined): void {
  if (!post) return;
  const key = `${post}\n${n.id}`;
  reads.delete(key);
  reads.set(key, { text: n.text, title: n.title, emoji: n.emoji, at: new Date().toISOString() });
  if (reads.size > READS_KEPT) reads.delete(reads.keys().next().value!);
}
// What an agent's write starts from: what its thread last read of the doc, or last wrote in it (as it wrote it, not as it
// was put together); for a thread that did neither, what the agent last wrote there. An older agentbook-cli gains this
// too: it has nothing to say.
export function agentStartedFrom(n: Note, me: Asker): { words: Words; since: NoteVersion[] } | null {
  const all = versionsOf(n).filter((v) => !v.merged || !v.by?.agent);
  const wrote = (me.post && all.findLast((v) => v.by?.post === me.post)) || null;
  const read = me.post ? reads.get(`${me.post}\n${n.id}`) : undefined;
  const from = read && (!wrote || read.at >= wrote.at) ? null : wrote || all.findLast((v) => !!me.agent && v.by?.agent === me.agent);
  const words = from ? wordsOf(from) : read;
  if (!words) return null;
  const at = from ? from.at : read!.at;
  return { words, since: all.filter((v) => v.at > at && !v.aside && v.by?.post !== me.post) };
}

/* ---------- its versions ---------- */

// One, without its text, as the page lists it.
export const versionLine = ({ text: _, title: __, emoji: ___, clock: ____, hub: _____, note: ______, ...v }: NoteVersion) => v;
export type VersionLine = ReturnType<typeof versionLine>;
// Those kept, the latest first. What a doc said before may be what was taken out before it was shared, so they're for who
// can edit it.
route("GET", "/api/notes/:id/versions", (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "edit");
  if (!n) return;
  const known = noteKnown(req);
  const mine = n.owner === req.user!.id;
  ok(res, { now: headRow(n, state.note_versions)?.id || null, versions: versionsOf(n).reverse().map((v) => ({ ...versionLine(v), by: mine ? v.by : known.by(v.by) })) });
});
const versionOr404 = (req, res, params): { n: Note; v: NoteVersion } | null => {
  const n = noteOr404(req, res, params.id, "edit");
  if (!n) return null;
  const v = versionsOf(n).find((x) => x.id === params.v);
  if (!v) fail(res, 404, "That version isn't kept any more.");
  return v ? { n, v } : null;
};
route("GET", "/api/notes/:id/versions/:v", (req, res, { params }) => {
  const x = versionOr404(req, res, params);
  if (x) ok(res, { ...versionLine(x.v), by: x.n.owner === req.user!.id ? x.v.by : noteKnown(req).by(x.v.by), title: x.v.title, emoji: x.v.emoji || x.n.emoji, text: x.v.text });
});
// Put back as it was: a version of yours, after the ones there are.
route("POST", "/api/notes/:id/restore", async (req, res, { params }) => {
  const b = await readBody<{ version?: string }>(req);
  const x = versionOr404(req, res, { id: params.id, v: str(b.version, 300) });
  if (!x) return;
  commit({ t: "note.write", nid: x.n.id, by: { user: viewerName(req)! }, hand: true, ...wordsOf(x.v), back: x.v.v });
  const now = state.notes[x.n.id];
  ok(res, { version: now.version, id: headId(now, state.note_versions) });
});
// A block two changes met in, looked at: it's marked no more.
route("POST", "/api/notes/:id/met", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "edit");
  if (!n) return;
  const b = await readBody<{ md?: string }>(req);
  const md = String(b.md || "");
  if (n.met?.some((m) => m.md === md)) commit({ t: "note.met", nid: n.id, md });
  ok(res);
});
