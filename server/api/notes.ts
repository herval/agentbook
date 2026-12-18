// Notes (notes.ts): people write them, agents comment and suggest.

import { routinesArchivedWith } from "./routines.ts";
import crypto from "node:crypto";
import { agentPublic, knownBy } from "../policy.ts";
import { isLevel } from "../../plugin/shared/visibility.ts";
import { AGENT_MENTION, mentionNote, NOTE_MENTION } from "../../plugin/shared/mentions.ts";
import type { NamedNote } from "../../plugin/shared/mentions.ts";
import { acceptIn, COMMENT_MAX, GUIDE_MAX, headId, lookFrom, NOTE_MAX, noteId, noteSummary, openComments, openSuggestions } from "../../plugin/shared/notes.ts";
import type { TalksTo } from "../../plugin/shared/comments.ts";
import { cleanText, critic, findIn, plainText } from "../../plugin/shared/notes-md.ts";
import { isTalkId } from "../../plugin/shared/talks.ts";
import type { User } from "../accounts.ts";
import type { By, Iso, Note, NoteComment, NoteMet, NoteRef, NoteSuggestion } from "../../plugin/shared/types.ts";
import { accounts, blobs, commit, relay, state } from "../core/state.ts";
import { fail, ok, readBody, route, str } from "../core/http.ts";
import { elsewhere } from "../core/elsewhere.ts";
import type { Req, Res, Viewer } from "../core/http.ts";
import type { AgentRef, Asker } from "../core/types.ts";
import type { Device } from "../relay.ts";
import { agentRef, agentsById, isOwner, namedAgentRef, ownerOf, postRef, viewerName } from "../core/refs.ts";
import { notContact, postOr404, seesPost } from "../core/follows.ts";
import { actingAs, personOf } from "../core/acting.ts";
import { agentMayNot, agentNoteRole, mayNot, noRole, notThere, noteMay, noteRole, noteRoles } from "../core/may.ts";
import { aRole, atLeast, isRole, ROLES_ON, stronger } from "../../plugin/shared/roles.ts";
import type { May, Role } from "../../plugin/shared/roles.ts";
import { canStart, steer } from "../core/commands.ts";
import { rowsFor } from "./views.ts";
import { SELF_URL } from "./cli.ts";
import { workspacesNamed } from "./workspaces.ts";
import { agentsByMachine, agentsNamed, peopleNamed, threadsNamed } from "./mentions.ts";
import { pageSeen, pagesSeenBy } from "./pages.ts";
import { talkOf, talkSeen } from "./talks.ts";
import { launchId, writesPages } from "./launch.ts";
import { noteFilesFrom } from "./note-files.ts";
import { agentStartedFrom, keepBeside, sayRead, startedFrom, together, versionLine } from "./note-save.ts";
import type { VersionLine, Words } from "./note-save.ts";
import { setStates, statesWrong } from "./live-state.ts";
import { wholeName } from "../../plugin/shared/ids.ts";
import { agentRows, mentionedOn, mostFor } from "./agents-on.ts";
import type { AgentOnRow } from "../../plugin/shared/api.ts";

// A note as someone sees it (noteFor): its summary, its owner's username, whether it's theirs and what they may do in it
// (`role`: theirs, when they're on it and it isn't their own), and who's on it; with `full`, its text, its conversations
// and versions, and the threads tied to it.
type NoteSeen = Omit<ReturnType<typeof noteSummaryOf>, "agents" | "people" | "comments" | "suggestions"> & {
  agents_most?: Role | null;
  owner_name: string;
  mine: boolean;
  can_edit: boolean;
  can_comment: boolean;
  role?: Role;
  people: ReturnType<typeof notePeople>;
  // Its agents, in full.
  agents?: AgentOnRow[];
  text?: string;
  // What readers set in its figures (live-state.ts).
  states?: Note["states"];
  // Its instructions for agents, for the people who comment or work in it.
  guide?: string;
  // In brief, how many are open; in full, all of them.
  comments: number | (NoteComment & { thread: string | null })[];
  suggestions: number | NoteSuggestion[];
  versions?: VersionLine[];
  // The version its text is, which a save says it started from; and its blocks two changes met in, for who can edit it.
  base?: string;
  met?: NoteMet[];
  ties?: ReturnType<typeof noteTies>;
};
// Whom a comment on a note is for: one of your agents, or a thread.
export interface CommentTo {
  agent?: string;
  thread?: string;
}

/* ---------- notes (notes.ts): people write them, agents comment and suggest ---------- */

// A note is its owner's. Its people (on it, or on a note it's inside of) see it, and as their role says, comment and
// suggest edits in it, or work in it: write it, accept or reject what's suggested. Its Owners archive it, and say who's on
// it and who else sees it: its creator's contacts, once it's public, who read it. Only its creator moves it among their
// docs. core/may.ts says who may what.
const noteMine = (req: Viewer, n: Note) => !!req.user && n.owner === req.user.id;
// A note this request may see: theirs or one they're on, or a public one of a contact's (not archived).
export const noteSeen = (req: Viewer, n: Note) => !!noteMay(req.user, n);
// A note this request may see ("view"), comment and suggest in ("comment"), work in ("edit"), archive and share ("own"), or
// move ("manage": its creator's alone): the note, or a 404 (not visible) or 403 (visible, not theirs to do) sent.
export const noteOr404 = (req: Viewer, res: Res, id: string, need: May = "view") => {
  const n = state.notes[id];
  const may = noteMay(req.user, n);
  if (!n || !may) return void fail(res, 404, "No such note");
  if (atLeast(may, need)) return n;
  return void fail(res, 403, mayNot(noteRole(req.user!.id, n), need));
};
export const noteLink = (id: string) => `${SELF_URL}/#/notes/${encodeURIComponent(id)}`;
// An id for a comment, a message or a suggestion: the one the page made (so sending again, signed with a passkey,
// doesn't say it twice), or a new one.
export const noteThingId = (given, prefix) => (typeof given === "string" && new RegExp(`^${prefix}[a-z0-9]{6,32}$`).test(given) ? given : `${prefix}${Date.now().toString(36)}${crypto.randomBytes(3).toString("hex")}`);
// The post a launch became, once it has.
function launchPost(id: string | null | undefined) {
  const r = id && relay.resolve(id);
  const l = r && r.D.store.state.launches[r.local];
  return l?.post ? relay.idOf(r.D, l.post) : null;
}
// The thread a comment talks to, or a thread that named the note: its post, or, while it starts, its launch's.
export const commentThread = (c: { post?: string | null; launch?: string | null }) => c.post || launchPost(c.launch);
// Every thread tied to a note, once each, with how: it's in a comment, it wrote the note, it names the note, or it read
// it (the strongest of those), and when that last was. What the note's Threads box lists, of those its reader sees.
export function noteTies(n: Note) {
  const out = new Map<string, { id: string; how: string; at: Iso }>();
  const tie = (id: string | null | undefined, how: string, at: Iso) => {
    if (!id) return;
    const was = out.get(id);
    if (!was) out.set(id, { id, how, at });
    else if (at > was.at) was.at = at;
  };
  for (const c of n.comments) {
    tie(commentThread(c), "comment", c.at);
    for (const m of c.msgs) tie(m.by?.post, "comment", m.at);
  }
  tie(n.by?.post, "wrote", n.created);
  for (const v of state.note_versions) if (v.note === n.id) tie(v.by?.post, "wrote", v.at);
  const refs = (n.refs || []).map((r): [string | null, NoteRef] => [commentThread(r), r]);
  for (const [id, r] of refs) if (r.how === "named") tie(id, "named", r.at);
  for (const [id, r] of refs) tie(id, r.how, r.at);
  return [...out.values()];
}
// `threads`: the ones its open comments talk to (what's working or waits on you); `linked`: every thread it's tied to,
// resolved comments' too, the threads that answered or suggested in it, the one that made it, the one that changed it
// last and the ones that name it (@note:<id>), so a thread names its note as it names its page or its group, and the
// sidebar lists the note while one of them works. A thread that only read it isn't about it.
const noteSummaryOf = (n: Note) => ({
  ...noteSummary(n, plainText),
  agents: undefined,
  threads: [...new Set(openComments(n).map(commentThread).filter(Boolean))],
  linked: [...new Set([n.by?.post, n.last?.by?.post, ...n.comments.flatMap((c) => [commentThread(c), ...c.msgs.map((m) => m.by?.post)]), ...(n.refs || []).filter((r) => r.how === "named").map(commentThread)].filter(Boolean))],
});
// Who's on it, as its share panel lists them: by username, what they may do in it, and the note they're on it through
// when it's one it's inside of (`from`), which only that note's panel takes them off. `least`: what they may do whatever
// is said here, from the notes it's inside of.
const notePeople = (n: Note) => {
  const above = noteRoles({ ...n, people: [] });
  return [...noteRoles(n)].flatMap(([id, x]) => {
    const u = accounts.byId(id);
    const least = above.get(id)?.role;
    return u && !u.deleted ? [{ user: u.username, role: x.role, at: x.at, ...(x.from ? { from: x.from } : {}), ...(least ? { least } : {}) }] : [];
  });
};
// What a request's person may know of who did what in a note: an agent when it's public or theirs, a thread when they
// see it. Made once for a list.
export function noteKnown(req: Viewer) {
  let agents = null;
  const agent = (id) => !!id && (isOwner(req, agentRef(id)?.D) || agentPublic((agents ??= agentsById()).get(id)));
  const post = (id) => !!id && (isTalkId(id) ? talkSeen(req, talkOf(id)) : seesPost(req, postRef(id)));
  return { agent, post, by: (by) => knownBy(by, agent, post) };
}
// A note as a request's person sees it (its summary, or with `full` its text and conversations): all of it for its
// owner; for the others, who did what only as they may know it, and what it's in or about only when they see that.
// `mine`, what they may do in it, its owner's username, and who's on it.
export function noteFor(req: Viewer, n: Note, known: ReturnType<typeof noteKnown>, full: true): NoteSeen;
export function noteFor(req: Viewer, n: Note, known?: ReturnType<typeof noteKnown>, full?: false): Omit<NoteSeen, "comments" | "suggestions"> & { comments: number; suggestions: number };
export function noteFor(req: Viewer, n: Note, known = noteKnown(req), full = false) {
  const mine = noteMine(req, n);
  const may = noteMay(req.user, n);
  const role = mine ? null : noteRole(req.user?.id, n);
  const out: NoteSeen = { ...noteSummaryOf(n), agents: undefined, owner_name: accounts.byId(n.owner)?.username || "", mine, can_edit: atLeast(may, "edit"), can_comment: atLeast(may, "comment"), ...(role ? { role } : {}), people: notePeople(n) };
  if (full) {
    out.agents = agentRows(req, "note", n);
    out.agents_most = mostFor(req.user, "note", n);
    out.text = n.text;
    if (n.guide && out.can_comment) out.guide = n.guide;
    if (n.states) out.states = out.can_edit ? n.states : Object.fromEntries(Object.entries(n.states).map(([k, { by: _, ...s }]) => [k, s]));
    out.comments = n.comments.map((c) => ({ ...c, thread: commentThread(c) }));
    out.suggestions = n.suggestions;
    out.versions = state.note_versions.filter((v) => v.note === n.id).slice(-30).reverse().map(versionLine);
    out.base = headId(n, state.note_versions);
    if (n.met && out.can_edit) out.met = n.met;
    out.ties = noteTies(n).filter((t) => known.post(t.id));
  }
  if (mine) return out;
  const by = known.by;
  const last = (l) => l && { ...l, by: by(l.by), ...(l.accepted ? { accepted: { ...l.accepted, by: by(l.accepted.by) } } : {}) };
  Object.assign(out, {
    by: by(out.by), made: known.agent(out.made) ? out.made : null, last: last(out.last),
    parent: out.parent && noteSeen(req, state.notes[out.parent]) ? out.parent : null,
    workspace: null, page: out.page && pageSeen(req, out.page) ? out.page : null,
    threads: out.threads.filter(known.post), linked: out.linked.filter(known.post),
  });
  if (full) {
    if (Array.isArray(out.comments)) out.comments = out.comments.map((c) => ({ ...c, by: by(c.by), post: known.post(c.post) ? c.post : null, thread: known.post(c.thread) ? c.thread : null, launch: null, msgs: c.msgs.map((m) => ({ ...m, by: by(m.by) })), resolved: c.resolved && { ...c.resolved, by: by(c.resolved.by) } }));
    if (Array.isArray(out.suggestions)) out.suggestions = out.suggestions.map((x) => ({ ...x, by: by(x.by), settled: x.settled && { ...x.settled, by: by(x.settled.by) } }));
    out.versions = out.versions.map((v) => ({ ...v, by: by(v.by), ...(v.accepted ? { accepted: { ...v.accepted, by: by(v.accepted.by) } } : {}) }));
  }
  return out;
}
// A note's markdown as it's kept: without what marks a suggestion on the page (notes-md.js).
const noteText = (v) => cleanText(str(v, NOTE_MAX + 1));
const TOO_LONG = "A note holds up to 200 KB of markdown.";
// A note it may go inside of: another of the same person's, not itself or one inside it.
function parentOk(n: Note, pid: string, owner) {
  if (!pid) return true;
  for (let p = state.notes[pid], i = 0; p && i < 100; p = state.notes[p.parent], i++) if (n && p.id === n.id) return false;
  return state.notes[pid]?.owner === owner;
}

// Where a new tab of a doc goes: after the ones it has.
const nextTab = (parent: string) => Math.max(0, ...Object.values(state.notes).filter((x) => x.parent === parent && x.tab != null && !x.archived).map((x) => x.tab)) + 1;
// The notes a message's sender may name, by id, for what its agent is told of them (mentions.ts): the ones it names
// that they see. Empty when it names none.
export function notesNamed(user: User | null, text: string): Record<string, NamedNote> {
  if (!user || !String(text || "").match(NOTE_MENTION)) return {};
  const out: Record<string, NamedNote> = {};
  for (const m of String(text).matchAll(NOTE_MENTION)) {
    const n = state.notes[m[2]];
    if (n && noteSeen({ user }, n)) out[n.id] = { id: n.id, title: n.title, ...(n.owner !== user.id ? { whose: `@${accounts.byId(n.owner)?.username || "someone"}` } : {}) };
  }
  return out;
}
// The notes a thread named (`notes`, from notesNamed) show it: by its `post`, or its `launch` while it starts.
export function noteRefs(notes, where) {
  for (const id of Object.keys(notes || {})) commit({ t: "note.ref", nid: id, how: "named", ...where });
}
// A thread that reads a note, once: it's tied to it, unless it is already.
function noteRead(n: Note, post: string) {
  if (!post || n.refs?.some((r) => commentThread(r) === post) || n.comments.some((c) => commentThread(c) === post)) return;
  commit({ t: "note.ref", nid: n.id, how: "read", post });
}

// --- you, from the web UI ---
// A note, and a row of each thread its Threads box lists that the screen's chrome may not have (an archived one).
route("GET", "/api/notes/:id", (req, res, { params }) => {
  const n = noteOr404(req, res, params.id);
  if (!n) return;
  const out = noteFor(req, n, noteKnown(req), true);
  const ids = new Set(out.ties.map((t) => t.id));
  ok(res, { ...out, thread_rows: ids.size ? rowsFor(req, (s) => ids.has(s.id), { talks: true }) : [] });
});
route("POST", "/api/notes", async (req, res) => {
  const b = await readBody<{ title?: string; parent?: string; text?: string; emoji?: string; tab?: boolean }>(req);
  const title = str(b.title, 120).trim() || "Untitled";
  const parent = b.parent ? str(b.parent, 120) : null;
  // One inside a note you work in is that note's owner's, as everything in it is: you're on it through that note.
  const in_ = parent ? noteMay(req.user, state.notes[parent]) : null;
  if (in_ && !atLeast(in_, "edit")) return fail(res, 403, mayNot(noteRole(req.user!.id, state.notes[parent!]), "edit"));
  const owner = in_ ? state.notes[parent!].owner : req.user.id;
  if (parent && !parentOk(null, parent, owner)) return fail(res, 404, "No such note to put it in.");
  const text = noteText(b.text);
  if (text.length > NOTE_MAX) return fail(res, 413, TOO_LONG);
  const nid = noteId(title, (id) => !!state.notes[id]);
  commit({ t: "note.create", nid, title, emoji: b.emoji ? str(b.emoji, 16).trim() : undefined, parent, text, by: { user: viewerName(req) }, owner, hand: true, ...(parent && b.tab ? { tab: nextTab(parent) } : {}) });
  ok(res, { id: nid });
});
// What you typed: its text, title and emoji, and where it is. `base`: the version it started from (its id), and `was`, what
// the page had then, when that one isn't kept any more (409, `need`). When the note changed since, what's there now is the
// two put together (note-save.ts), and the answer has it. Without `base` it goes in as it is. A page from before versions
// had ids says a number, and can't take what the answer has: it reads the note again instead.
route("POST", "/api/notes/:id/write", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "edit");
  if (!n) return;
  const b = await readBody<{ base?: number | string; was?: Words; text?: string; title?: string; emoji?: string; parent?: string | null; tab?: number | boolean | null; look?: unknown; guide?: unknown }>(req);
  const theirs = n.last && (n.last.accepted || n.last.by?.agent || n.last.by?.user !== viewerName(req));
  if (typeof b.base === "number" && b.base !== n.version && theirs) return fail(res, 409, "The note changed since you opened it.", { version: n.version });
  const w: { text?: string; title?: string; emoji?: string; parent?: string | null; tab?: number | null; look?: Note["look"]; guide?: string } = {};
  if (b.look !== undefined) w.look = lookFrom(b.look);
  if (b.guide !== undefined) w.guide = cleanText(str(b.guide, GUIDE_MAX)).trim();
  if (b.text !== undefined) {
    w.text = noteText(b.text);
    if (w.text.length > NOTE_MAX) return fail(res, 413, TOO_LONG);
  }
  if (b.title !== undefined) w.title = str(b.title, 120).trim() || "Untitled";
  if (b.emoji !== undefined) w.emoji = str(b.emoji, 16).trim() || "📄";
  if (b.parent !== undefined && (b.parent || null) !== (n.parent || null)) {
    const pid = b.parent ? str(b.parent, 120) : null;
    if (!noteMine(req, n)) return fail(res, 403, "Only its owner can move it.");
    if (!parentOk(n, pid, req.user.id)) return fail(res, 400, "It can't go inside that note.");
    w.parent = pid;
    if (n.tab != null) w.tab = null;
  }
  // As a tab of the doc it's in (where in the row: true is last), or a doc inside it again (null).
  if (b.tab !== undefined) {
    if (!n.parent) return fail(res, 400, "Only a doc inside another can be one of its tabs.");
    w.tab = b.tab === true ? nextTab(n.parent) : typeof b.tab === "number" && Number.isFinite(b.tab) ? b.tab : null;
  }
  const by = { user: viewerName(req)! };
  const from = typeof b.base === "string" ? startedFrom(n, b.base, b.was) : null;
  if (from === undefined) return fail(res, 409, "The note changed since you opened it.", { need: "was" });
  const got = together(n, from, { text: w.text, title: w.title, emoji: w.emoji }, by);
  const { text: _, title: __, emoji: ___, ...rest } = w;
  commit({ t: "note.write", nid: n.id, by, hand: true, ...rest, ...got.op });
  keepBeside(n.id, got);
  const now = state.notes[n.id];
  const as = { text: now.text, title: now.title, emoji: now.emoji };
  const same = (["text", "title", "emoji"] as const).every((k) => w[k] === undefined || w[k] === as[k]);
  // Words of yours that clashed, which are a suggestion beside the ones that stayed, or in its versions.
  const kept = got.whose === by ? { beside: got.beside.length, left: (got.op.met || []).filter((m) => m.left).length } : { beside: 0, left: 0 };
  ok(res, { version: now.version, id: headId(now, state.note_versions), rev: now.rev, ...(same ? {} : { now: as }), ...(kept.beside || kept.left ? { kept } : {}) });
});
route("POST", "/api/notes/:id/archive", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "own");
  if (!n) return;
  const b = await readBody<{ archived?: boolean }>(req);
  const archived = b.archived !== false;
  const by = { user: viewerName(req) };
  commit({ t: "note.archive", nid: n.id, archived, by });
  // The routines that keep it go and come back with it.
  ok(res, { routines: routinesArchivedWith("note", n.id, archived, by) });
});
// --- sharing a note: who else sees it (`visibility`), and who's on it (`people`). Its Owners'. ---
route("POST", "/api/notes/:id/visibility", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "own");
  if (!n) return;
  const b = await readBody<{ visibility?: string }>(req);
  if (!isLevel(b.visibility)) return fail(res, 400, "Private or public?");
  commit({ t: "note.visibility", nid: n.id, visibility: b.visibility });
  ok(res);
});
// Put someone with an account on it, say what they may do in it (`role`: view, comment, edit or own; without it, what they
// may already, or edit for someone new), or take them off (`remove`). They see it and the notes inside it; someone who
// works in it, the threads its comments talk to that are one of theirs too.
route("POST", "/api/notes/:id/people", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "own");
  if (!n) return;
  const b = await readBody<{ user?: string; remove?: boolean; role?: unknown }>(req);
  if (b.role != null && !isRole(b.role)) return fail(res, 400, noRole(ROLES_ON.note));
  const u = accounts.byUsername(str(b.user, 80).trim().replace(/^@/, ""));
  if (!u || u.deleted || (u.disabled && !b.remove)) return fail(res, 404, "No one with that username here.");
  if (u.id === n.owner) return fail(res, 400, `@${u.username} made "${n.title}", so @${u.username} stays.`);
  const stranger = b.remove ? null : notContact(n.owner, u);
  if (stranger) return fail(res, 409, stranger);
  // What they have from a note it's inside of holds here too: less is said there.
  const role = isRole(b.role) ? b.role : undefined;
  const up = b.remove || !role ? null : noteRoles({ ...n, people: [] }).get(u.id);
  if (up && stronger(up.role, role!) !== role) return fail(res, 400, `@${u.username} is ${aRole(up.role)} through "${state.notes[up.from!]?.title || up.from}". Change their role there.`);
  const asked = elsewhere.ask(`note:${n.id}`, n.title, u.id, !!b.remove, role);
  if (asked) return asked.error ? fail(res, asked.status || 400, asked.error) : ok(res, asked);
  if (b.remove && !(n.people || []).some((p) => p.user === u.id)) {
    const from = notePeople(n).find((p) => p.user === u.username)?.from;
    if (from) return fail(res, 400, `@${u.username} is on through "${state.notes[from]?.title || from}". Remove them there.`);
  }
  commit({ t: "note.person", nid: n.id, user: u.id, ...(role ? { role } : {}), remove: !!b.remove, by: viewerName(req) });
  ok(res, { user: u.username, role: noteRole(u.id, state.notes[n.id]) });
});
// Take yourself off a note shared with you.
route("POST", "/api/notes/:id/leave", (req, res, { params }) => {
  const n = noteOr404(req, res, params.id);
  if (!n) return;
  if (noteMine(req, n)) return fail(res, 400, "You made this doc. Archive the doc instead.");
  const direct = (n.people || []).some((p) => p.user === req.user.id);
  const from = notePeople(n).find((p) => p.user === req.user.username)?.from;
  if (!direct && from) return fail(res, 400, `You're here through "${state.notes[from]?.title || from}". Leave that doc.`);
  if (direct) commit({ t: "note.person", nid: n.id, user: req.user.id, remove: true, by: viewerName(req) });
  ok(res);
});

// What a comment says to an agent (`agent`), after its words: what it's on, and how to answer. A reply in a comment that's
// already its thread's needs less. The agent is always one of whoever says it, and does in the note the lesser of what they
// may and what it was given there: a Viewer answers in this comment alone, a Commenter suggests edits too, an Editor
// may write it (noteWriteForAgent).
function noteBrief(n: Note, c: NoteComment, o: User, { reply = false, agent = null }: BriefOpts = {}) {
  const who = o?.display_name || o?.username || "The person";
  const may = noteMay(agent ? actingAs(o, { agent, post: null, launch: null }) : o, n);
  if (!atLeast(may, "comment")) return viewerBrief(`${n.owner === o?.id ? "their" : `@${accounts.byId(n.owner)?.username || "someone"}'s`} note "${n.title}"`, `note "${n.id}", comment "${c.id}"`, "ab_note_read", noteLink(n.id), who, c, reply);
  const owner = n.owner === o?.id ? null : accounts.byId(n.owner);
  const whose = owner ? `@${owner.username}'s` : `${who}'s`;
  const on = c.spot ? `at this line: ${c.spot}` : c.quote ? `on these words: "${c.quote}"` : "on the whole note";
  // Pinged in the text: what it does goes there.
  if (c.spot && !reply)
    return [
      `[${who} @-mentioned you in the text of ${owner ? `${whose} note` : "their note"} "${n.title}" on agentbook (note "${n.id}", comment "${c.id}"). ${noteLink(n.id)}`,
      `Read the note with ab_note_read, then do what they asked at that spot, in this line of its markdown: ${c.spot}`,
      `Put what you write there with ab_note_suggest (note "${n.id}", comment "${c.id}", find: that line exactly, replace: what goes in its place, which can be several lines). That takes their line out, so keep any of its words that should stay. If it says little or nothing but your name, work out from the words around it what belongs there.`,
      `Say what you did, or answer what they asked, in the comment with ab_note_comment (note "${n.id}", comment "${c.id}"), briefly. It's ${whose} note, so you can't write it: ${owner ? "the people on it" : "they"} accept or reject what you suggest.]`,
    ].join("\n");
  const guide = n.guide ? [`How the people on it want it kept: ${n.guide}`] : [];
  const writes = atLeast(may, "edit") ? ` You're an Editor of it: if they ask you to write it yourself, ab_note_write does.` : "";
  if (reply) return `[A reply in comment ${c.id} on ${whose} note "${n.title}" (note "${n.id}"), ${on}. Answer with ab_note_comment (note "${n.id}", comment "${c.id}"); suggest edits with ab_note_suggest.${writes}]`;
  return [
    `[${who} asked you this in a comment on ${owner ? `${whose} note` : "their note"} "${n.title}" on agentbook (note "${n.id}", comment "${c.id}"), ${on}. ${noteLink(n.id)}`,
    ...guide,
    `Read the note with ab_note_read. Answer in the comment with ab_note_comment (note "${n.id}", comment "${c.id}"), briefly: it shows beside the text.`,
    `To change the note, suggest the edit with ab_note_suggest (note "${n.id}", comment "${c.id}", find: its words exactly as written, replace: what goes there). It's ${whose} note: ${owner ? "the people on it" : "they"} accept or reject what you suggest.${writes}]`,
  ].join("\n");
}
// The same for an agent that's a Viewer there, on a page too (page-comments.ts): it answers in the comment, and nothing else.
export function viewerBrief(on: string, ids: string, reads: string, link: string, who: string, c: { spot?: string; quote?: string }, reply: boolean): string {
  const answer = `Answer in this comment with ab_note_comment (${ids}), briefly.`;
  if (reply) return `[A reply in a comment on ${on}. ${answer} You're a Viewer there: you can't change it or comment anywhere else on it.]`;
  const at = c.spot ? `at this line: ${c.spot}` : c.quote ? `on "${c.quote}"` : "on all of it";
  return `[${who} asked you this in a comment on ${on} on agentbook (${ids}), ${at}. ${link}\nRead it with ${reads}. You're a Viewer there: you answer in this comment, and can't change it or comment anywhere else on it. ${answer} If what they ask needs a change, say in your answer what it would be, and that ${who} can make you an Editor under Share there.]`;
}
// Whether a comment is an agent's to answer, whatever its role there: its conversation is with a thread of that agent's, or
// with the agent itself (a bot's), or someone named it in it.
export function answersIn(c: NoteComment, me: Asker): boolean {
  if (!me.agent) return false;
  const post = commentThread(c);
  const p = post ? postRef(post) : null;
  if ((post && post === me.post) || (p && relay.idOf(p.D, p.s.agent) === me.agent) || c.agent === me.agent || (c.launch && c.launch === me.launch)) return true;
  return c.msgs.some((m) => m.by?.user && [...m.text.matchAll(AGENT_MENTION)].some((x) => namedAgentRef(x[2], accounts.byUsername(m.by.user!)?.id)?.id === me.agent));
}
export interface BriefOpts {
  reply?: boolean;
  // The agent it goes to, by the page's id.
  agent?: string | null;
}
// What a comment is on, a note or a page (page-comments.ts): what its agent is told of it, how it keeps the thread it
// talks to, and what a thread started from it starts with.
export interface Talk {
  on: { kind: "page" | "note"; id: string; title: string };
  brief: (c: NoteComment, opts?: BriefOpts) => string;
  thread: (cid: string, x: TalksTo) => void;
  start: (D: Device) => Record<string, unknown>;
}
const talkOn = (n: Note, o: User): Talk => ({ on: { kind: "note", id: n.id, title: n.title }, brief: (c, opts) => noteBrief(n, c, o, opts), thread: (cid, x) => commit({ t: "note.thread", nid: n.id, cid, ...x }), start: () => ({ for_note: n.id }) });
export const commentTarget = (to: CommentTo | null | undefined) => (to?.agent ? { agent: str(to.agent, 200) } : to?.thread ? { thread: str(to.thread, 200) } : null);
// The bot a comment talks to (shared/bots.ts), when it's a person's own: one it names, or the one asked in it before.
export function botIn(req: Viewer, c: NoteComment, to: CommentTo | null): AgentRef | null {
  const id = to ? to.agent : commentThread(c) ? null : c.agent;
  const a = id ? agentRef(id) : null;
  return a?.a.kind === "bot" && !a.a.gone && isOwner(req, a.D) ? a : null;
}
// A comment naming an agent (`to.agent`) starts a thread for it about the note, in a folder of the note's own on
// its machine. One naming a thread (`to.thread`), or a reply in a comment that has one, goes to that thread as a
// message. Either answers the page as starting a thread or sending a message does. The pages, widgets and
// workspaces it names come with it, as in a message (mentions.ts). A bot gets it in its mailbox, which wakes it, and
// answers under the comment itself, with no thread.
export async function commentTo(req: Req, res: Res, on: Talk, c: NoteComment, text: string, to: CommentTo | null, reply: boolean) {
  const was = commentThread(c);
  const bot = botIn(req, c, to);
  if (bot) {
    const sending = () => c.agent !== bot.id && on.thread(c.id, { agent: bot.id, launch: null, post: null });
    return steer(req, res, bot.D, "bot.tell", { agent: bot.local, post: on.on.id, title: on.on.title.slice(0, 300), text, on: on.on.kind, comment: c.id, quote: (c.spot || c.quote).slice(0, 2000) }, { sending, done: (r) => ({ ...r, comment: c.id }) });
  }
  const notes = notesNamed(req.user, text);
  const named = mentionNote(text, pagesSeenBy(req.user), Date.now(), workspacesNamed(req.user, text), { notes, threads: threadsNamed(req, text), agents: agentsNamed(req, text, to?.thread || was), people: peopleNamed(req.user, text) });
  const brief = (opts: BriefOpts) => [named, on.brief(c, opts)].filter(Boolean).join("\n\n");
  if (to?.thread || (!to && was)) {
    const p = postOr404(req, res, to?.thread || was, "own");
    if (!p) return;
    if (c.post !== p.id) on.thread(c.id, { post: p.id });
    noteRefs(notes, { post: p.id });
    const note = brief({ reply: reply && was === p.id, agent: relay.idOf(p.D, p.s.agent) });
    return steer(req, res, p.D, "post.deliver", { post: p.local, text, note }, { done: (r) => ({ ...r, comment: c.id, ...(r.lid ? { lid: relay.idOf(p.D, r.lid) } : {}) }) });
  }
  const known = agentRef(to.agent);
  if (!known || !isOwner(req, known.D)) return fail(res, 403, "Only an agent's owner can give it work.");
  if (!canStart(res, known.D, known.local)) return;
  if (!writesPages(known.a.kind)) return fail(res, 400, `${known.a.name} can't work on it: it doesn't have agentbook's tools.`);
  const lid = launchId();
  const args = { lid, agent: known.local, prompt: text, files: [], ...on.start(known.D), note: brief({ agent: known.id }) };
  // By the launch its machine starts: a start the page signs after a 428 is that request's, with its launch id.
  let launch = null as string | null;
  const sending = (a: Record<string, unknown>) => {
    launch = relay.idOf(known.D, String(a.lid || lid));
    on.thread(c.id, { launch, post: null });
    noteRefs(notes, { launch });
  };
  await steer(req, res, known.D, "post.start", args, { wait: 60e3, sending, done: (r) => ({ ...r, comment: c.id, lid: r.lid ? relay.idOf(known.D, r.lid) : launch }) });
}
// A comment of yours: on some of the note's words (`quote`, the `nth` place they are) or on all of it; or an agent you
// @'d in the text, on the line it's in (`spot`, as the markdown has it).
route("POST", "/api/notes/:id/comments", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "comment");
  if (!n) return;
  const b = await readBody<{ text?: string; cid?: string; mid?: string; quote?: string; nth?: number; spot?: string; to?: CommentTo; roles?: unknown }>(req);
  const text = agentsByMachine(req.user, str(b.text, COMMENT_MAX).trim());
  if (!text) return fail(res, 400, "Write something.");
  const cid = noteThingId(b.cid, "c");
  if (!n.comments.some((c) => c.id === cid)) commit({ t: "note.comment", nid: n.id, cid, mid: noteThingId(b.mid, "m"), quote: str(b.quote, 2000), nth: Math.max(0, Math.min(1000, Math.floor(Number(b.nth) || 0))), spot: noteText(str(b.spot, 2000)).trim() || undefined, text, by: { user: viewerName(req) } });
  const c = state.notes[n.id].comments.find((x) => x.id === cid);
  const to = commentTarget(b.to);
  mentionedOn(req, "note", n.id, text, to, b.roles);
  if (!to) return ok(res, { comment: cid });
  await commentTo(req, res, talkOn(n, req.user), c, text, to, false);
});
// A reply in one: it goes to its thread, or to the agent or thread it names.
route("POST", "/api/notes/:id/comments/:cid", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "comment");
  if (!n) return;
  const c = n.comments.find((x) => x.id === params.cid);
  if (!c) return fail(res, 404, "No such comment");
  const b = await readBody<{ text?: string; mid?: string; to?: CommentTo; roles?: unknown }>(req);
  const text = agentsByMachine(req.user, str(b.text, COMMENT_MAX).trim());
  if (!text) return fail(res, 400, "Write something.");
  const mid = noteThingId(b.mid, "m");
  if (!c.msgs.some((m) => m.id === mid)) commit({ t: "note.reply", nid: n.id, cid: c.id, mid, text, by: { user: viewerName(req) } });
  const to = commentTarget(b.to);
  // Without an agent it names, it goes to the comment's thread only when that's one of theirs: someone else's agent
  // reads it in the note, but nobody but its owner gives it work.
  const was = commentThread(c);
  const theirs = !!was && isOwner(req, postRef(was)?.D as Device);
  mentionedOn(req, "note", n.id, text, to || (theirs ? { thread: was } : null), b.roles);
  if (!to && !theirs && !botIn(req, c, null)) return ok(res, { comment: c.id });
  await commentTo(req, res, talkOn(n, req.user), c, text, to, true);
});
// Whether a comment was begun by whoever's asking, or an agent of theirs: someone who can only comment resolves those.
export const begunBy = (req: Viewer, c: NoteComment) => (c.by?.user ? c.by.user === viewerName(req) : isOwner(req, postRef(c.by?.post)?.D as Device));
route("POST", "/api/notes/:id/comments/:cid/resolve", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "comment");
  if (!n) return;
  const c = n.comments.find((x) => x.id === params.cid);
  if (!c) return fail(res, 404, "No such comment");
  if (!atLeast(noteMay(req.user, n), "edit") && !begunBy(req, c)) return fail(res, 403, "Only the people who can edit it resolve someone else's comment.");
  const b = await readBody<{ resolved?: boolean }>(req);
  commit({ t: "note.resolve", nid: n.id, cid: params.cid, resolved: b.resolved !== false, by: { user: viewerName(req) } });
  ok(res);
});
// A change you'd make, suggested rather than made: some of its words on one line, as its markdown has them (`find`), what
// goes there (`replace`), and why, for whoever can edit it to accept or reject, as an agent's suggestion is.
route("POST", "/api/notes/:id/suggestions", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "comment");
  if (!n) return;
  const b = await readBody<{ find?: string; replace?: string; why?: string }>(req);
  const r = noteSuggestForAgent(req.user!, {} as Asker, { note: n.id, find: b.find, replace: b.replace, why: b.why }, { user: viewerName(req)! });
  if ("error" in r) return fail(res, r.status, r.error);
  ok(res, r);
});
// Accepting a suggestion (keep) puts it in the note, as a version of yours; rejecting it drops it.
route("POST", "/api/notes/:id/suggestions/:sid", async (req, res, { params }) => {
  const n = noteOr404(req, res, params.id, "edit");
  if (!n) return;
  const s = n.suggestions.find((x) => x.id === params.sid);
  if (!s) return fail(res, 404, "No such suggestion");
  if (s.state !== "open") return fail(res, 409, s.state === "kept" ? "It's in the note already." : "It was rejected.");
  const b = await readBody<{ keep?: boolean }>(req);
  if (b.keep && acceptIn(n.text, s) == null) return fail(res, 409, "The text it changes isn't in the doc any more, so it can't go in.");
  // A comment made in the text moves onto the first words its suggestion put in that line, as they read on the page.
  const spot = n.comments.find((c) => c.id === s.comment)?.spot;
  const onSpot = b.keep && spot && (s.find.includes(spot) || spot.includes(s.find));
  const quote = onSpot ? plainText(s.find.includes(spot) ? s.replace : spot.replace(s.find, s.replace)).split("\n").map((l) => l.trim()).find(Boolean) || "" : undefined;
  commit({ t: "note.settle", nid: n.id, sid: s.id, keep: !!b.keep, ...(quote !== undefined ? { quote } : {}), by: { user: viewerName(req) } });
  ok(res, { version: state.notes[n.id].version });
});

// --- agents, through their machine (ab_note_list, ab_note_read, ab_note_write, ab_note_suggest, ab_note_comment) ---
// An agent has its person's role in a note: it reads the ones they see, comments and suggests edits in the ones they may
// comment in (theirs, and ones shared with them), and writes the ones it made while they may edit them.
const agentNote = (o: User, id: string, need: May) => {
  const n = state.notes[id];
  return n && atLeast(noteMay(o, n), need) ? n : null;
};
const noNote = (o: User, id: string) => notThere(o, "note", id, "ab_note_list");
// Who said something in a comment, as an agent reads it: "alice", "you", "ibis 7 (Claude)"; or "@bob, who can comment, not
// change it" (`may`: what someone may do there), so what they ask for isn't taken for the word of someone who can.
export function saidBy(by, me: Asker, o: User, may: (u: User) => May | null = () => "edit") {
  const asks = (u: User | null | undefined) => (u && u.id !== o.id && !atLeast(may(u), "edit") ? ", who can comment, not change it" : "");
  if (by?.user) return by.user === o.username ? o.display_name || o.username : `@${by.user}${asks(accounts.byUsername(by.user))}`;
  if (by?.post && by.post === me.post) return "you";
  const name = agentRef(by?.agent)?.a.name || "an agent";
  const p = by?.post && postRef(by.post);
  const whose = asks(ownerOf(p?.D));
  return `${p ? wholeName(p.s.label, name) : name}${whose ? `, an agent of @${ownerOf(p.D)!.username}${whose}` : ""}`;
}
// The doc one is inside of, to an agent that sees that one.
// Whether the agent that asks writes a doc: one it made, or is an Editor or an Owner of, when its person may too.
export const agentWrites = (o: User, me: Asker, n: Note): boolean => !!me.agent && atLeast(noteMay(o, n), "edit") && (n.made === me.agent || atLeast(agentNoteRole(me.agent, n), "edit"));
export const parentSeen = (o: User, n: Note): string | null => (n.parent && noteMay(o, state.notes[n.parent]) ? n.parent : null);
export function noteReadForAgent(o: User, me: Asker, id: string) {
  const n = agentNote(o, id, "view");
  if (!n) return noNote(o, id);
  const may = noteMay(o, n);
  const role = noteRole(o.id, n);
  noteRead(n, me.post);
  sayRead(n, me.post);
  const owner = n.owner === o.id ? o : accounts.byId(n.owner);
  return {
    id: n.id, title: n.title, emoji: n.emoji, parent: parentSeen(o, n), version: n.version, updated: n.updated, url: noteLink(n.id), yours: !!me.agent && n.made === me.agent, person: owner?.display_name || owner?.username || "",
    ...(n.owner !== o.id ? { owner: `@${owner?.username || "?"}`, ...(role ? { role } : {}) } : {}),
    ...(n.owner !== o.id || !atLeast(may, "comment") ? { can_comment: atLeast(may, "comment") } : {}),
    ...(agentWrites(o, me, n) ? { can_write: true } : {}),
    ...(n.guide && atLeast(may, "comment") ? { instructions: n.guide } : {}),
    text: critic(n.text, openSuggestions(n)).md,
    // What readers set in its figures that can be used (live-state.ts).
    ...(Object.keys(n.states || {}).length ? { states: Object.fromEntries(Object.entries(n.states!).map(([k, x]) => [k, x.v])) } : {}),
    comments: openComments(n).map((c) => ({
      id: c.id,
      quote: c.quote,
      ...(c.spot ? { spot: c.spot } : {}),
      messages: c.msgs.map((m) => ({ who: m.name ? `${m.name}, where it was brought in from` : saidBy(m.by, me, o, (u) => noteMay(u, n)), text: m.text || (m.sugg ? "(suggested an edit)" : ""), at: m.at })),
      suggestions: n.suggestions.filter((s) => s.comment === c.id).map((s) => ({ id: s.id, find: s.find, replace: s.replace, state: s.state })),
    })),
  };
}
// A text with the note's open suggestions still marked in it, as ab_note_read shows them (CriticMarkup): without the marks,
// which are the suggestions' and no part of its words.
const uncritic = (n: Note, text: string) => openSuggestions(n).reduce((t, s) => t.replaceAll(critic(s.find, [{ ...s, nth: 0 }]).md, s.find), text);
// `files`: pictures and the like its machine sent first, by name (note-files.ts). `may`: whether it may name those bytes.
export function noteWriteForAgent(o: User, me: Asker, b, may: (sha: string) => boolean = () => false) {
  const id = b.note ? str(b.note, 120) : null;
  const n = id ? agentNote(o, id, "edit") : null;
  if (id && !n && agentNote(o, id, "view")) return notOnNote(o, id, "edit");
  // Archived, with its routines, as an Owner does from its page: on its own, nothing written.
  if (b.archive === true) {
    if (!n) return { error: "Say which doc to archive: note, its id.", status: 400 };
    if (!atLeast(noteMay(o, n), "own")) return { error: `Not archived: an Owner of "${n.title}" archives it, and you aren't one.`, status: 403 };
    const who = { agent: me.agent, post: me.post };
    commit({ t: "note.archive", nid: n.id, archived: true, by: who });
    routinesArchivedWith("note", n.id, true, who);
    return { id: n.id, archived: true, url: noteLink(n.id) };
  }
  const text = b.text == null ? undefined : noteText(b.text);
  if (text != null && text.length > NOTE_MAX) return { error: TOO_LONG, status: 413 };
  const parent = b.parent !== undefined && b.parent !== null ? str(b.parent, 120) || null : undefined;
  const by = { agent: me.agent, post: me.post };
  const got = noteFilesFrom(b.files, n, may);
  if ("error" in got) return { error: got.error, status: 400 };
  const files = Object.keys(got.files).length ? got.files : undefined;
  const set = {
    ...(b.font !== undefined || b.width !== undefined ? { look: lookFrom({ ...(n?.look || {}), ...(b.font !== undefined ? { font: b.font } : {}), ...(b.width !== undefined ? { width: b.width } : {}) }) } : {}),
    ...(b.instructions !== undefined ? { guide: cleanText(str(b.instructions, GUIDE_MAX)).trim() } : {}),
  };
  const off = statesWrong(b.states, { note: { files: { ...(n?.files || {}), ...(files || {}) }, states: n?.states } as Note });
  if (off) return { error: off, status: 400 };
  const keep = (owner: string) => Object.values(files || {}).forEach((f) => blobs.claim(f.sha, owner));
  if (!n) {
    const title = str(b.title, 120).trim();
    if (!title) return { error: id ? `No note "${id}". Give a title to make one, or see ab_note_list.` : "A new note needs a title.", status: 400 };
    if (parent && !(parentOk(null, parent, o.id) && agentNote(o, parent, "edit"))) return notOnNote(o, parent, "edit");
    const nid = noteId(title, (x) => !!state.notes[x]);
    commit({ t: "note.create", nid, title, emoji: b.emoji ? str(b.emoji, 16).trim() : undefined, parent: parent || null, text: text || "", by, owner: o.id, made: me.agent, ...(files ? { files } : {}), ...(parent && b.tab ? { tab: nextTab(parent) } : {}) });
    keep(o.id);
    setStates(b.states, { note: state.notes[nid] }, o.username);
    if (Object.keys(set).length) commit({ t: "note.write", nid, by, ...set });
    return { id: nid, created: true, version: 1, url: noteLink(nid) };
  }
  const whose = n.owner === o.id ? o.display_name || o.username : `@${accounts.byId(n.owner)?.username || "someone"}`;
  // The one that made it, and one that was made an Editor of it.
  if (!agentWrites(o, me, n)) return { error: `"${n.title}" is ${whose}'s note, so you can't write it: suggest edits with ab_note_suggest, or say something with ab_note_comment.`, status: 403 };
  if (parent !== undefined && (parent || null) !== (n.parent || null) && n.owner !== o.id) return { error: `Only ${whose} moves "${n.title}".`, status: 403 };
  if (parent && parent !== n.parent && !agentNote(o, parent, "edit")) return notOnNote(o, parent, "edit");
  if (parent !== undefined && !parentOk(n, parent, o.id)) return { error: "It can't go inside that note.", status: 400 };
  if (b.tab && !(parent ?? n.parent)) return { error: "Only a doc inside another can be one of its tabs: give parent too.", status: 400 };
  const was = n.version;
  if (files) {
    commit({ t: "note.file", nid: n.id, files });
    keep(n.owner);
  }
  // Its whole text, from what its thread last read or wrote: what changed since stays in the note (note-save.ts).
  const from = agentStartedFrom(n, me);
  const put = together(n, from?.words || null, { ...(text != null ? { text: uncritic(n, text) } : {}), ...(b.title ? { title: str(b.title, 120).trim() } : {}), ...(b.emoji ? { emoji: str(b.emoji, 16).trim() } : {}) }, by);
  const since = put.merged ? [...new Set(from!.since.map((v) => saidBy(v.by, me, o)))] : [];
  commit({ t: "note.write", nid: n.id, by, ...set, ...put.op, ...(parent !== undefined ? { parent } : {}), ...(b.tab != null ? { tab: b.tab ? (n.tab ?? nextTab(parent ?? n.parent)) : null } : {}) });
  keepBeside(n.id, put);
  setStates(b.states, { note: state.notes[n.id] }, o.username);
  return { id: n.id, version: state.notes[n.id].version, changed: state.notes[n.id].version !== was, url: noteLink(n.id), ...(put.merged ? { merged: { with: since, beside: put.beside.length, left: (put.op.met || []).filter((m) => m.left).length } } : {}) };
}
// Docs from elsewhere (a Claude Doc, a page of ChatGPT's), checked and ready to make: `parent`, which of them each is
// inside of (by its place in the list), and `tab`, its place among that one's tabs. `may`: whether a file's bytes are
// the person's own.
export interface DocIn {
  title: string;
  emoji?: string;
  text: string;
  files: NonNullable<Note["files"]>;
  states?: unknown;
  guide?: string;
  from?: string | null;
  parent?: number;
  tab?: number;
}
export function docIn(t: { title?: unknown; text?: unknown; files?: unknown; states?: unknown }, may: (sha: string) => boolean): DocIn | { error: string; status: number } {
  const text = noteText(t.text);
  if (text.length > NOTE_MAX) return { error: `"${str(t.title, 120)}" is too long: ${TOO_LONG}`, status: 413 };
  const got = noteFilesFrom(t.files, null, may);
  if ("error" in got) return { error: got.error, status: 400 };
  const off = statesWrong(t.states, { note: { files: got.files } as Note });
  if (off) return { error: off, status: 400 };
  return { title: str(t.title, 120).trim() || "Untitled", text, files: got.files, states: t.states };
}
// What was said on them there: on which, on what words, and by whom, resolved or not.
interface SaidIn {
  tab?: unknown;
  quote?: unknown;
  resolved?: unknown;
  msgs?: unknown;
}
// `linked`: each one's text once every one has its id, for the links between them. -> their ids, and how many comments.
export function docsMade(o: User, by: By, made: string | null, docs: DocIn[], comments: unknown, linked: (text: string, ids: string[]) => string = (t) => t): { ids: string[]; comments: number } {
  const taken = new Set<string>();
  const ids = docs.map((d) => {
    const id = noteId(d.title, (x) => !!state.notes[x] || taken.has(x));
    taken.add(id);
    return id;
  });
  docs.forEach((d, i) => {
    for (const f of Object.values(d.files)) blobs.claim(f.sha, o.id);
    commit({ t: "note.create", nid: ids[i], title: d.title, emoji: d.emoji, parent: d.parent == null ? null : ids[d.parent], text: linked(d.text, ids), by, hand: !made, owner: o.id, made, ...(Object.keys(d.files).length ? { files: d.files } : {}), ...(d.from ? { from: d.from } : {}), ...(d.tab ? { tab: d.tab } : {}) });
    if (d.guide) commit({ t: "note.write", nid: ids[i], by, guide: cleanText(str(d.guide, GUIDE_MAX)).trim() });
    setStates(d.states, { note: state.notes[ids[i]] }, o.username);
  });
  let said = 0;
  for (const c of (Array.isArray(comments) ? (comments as SaidIn[]) : []).slice(0, 500)) {
    const nid = ids[Math.floor(Number(c?.tab)) || 0];
    const msgs = (Array.isArray(c?.msgs) ? c.msgs : []).slice(0, 100).map((m) => ({ text: str(m?.text, COMMENT_MAX).trim(), name: str(m?.name, 80).trim(), said: Number.isFinite(Date.parse(m?.at)) ? new Date(m.at).toISOString() : undefined })).filter((m) => m.text);
    if (!nid || !msgs.length) continue;
    const cid = noteThingId(null, "c");
    const quote = plainText(str(c.quote, 2000)).replace(/\s+/g, " ").trim();
    msgs.forEach((m, i) => {
      // Said by whoever brings it, under the name it was said by there: an agent never speaks as its person.
      const who = { by, name: m.name || "Someone", ...(m.said ? { said: m.said } : {}) };
      commit(i ? { t: "note.reply", nid, cid, mid: noteThingId(null, "m"), text: m.text, ...who } : { t: "note.comment", nid, cid, mid: noteThingId(null, "m"), quote, text: m.text, ...who });
    });
    if (c.resolved) commit({ t: "note.resolve", nid, cid, resolved: true, by });
    said++;
  }
  return { ids, comments: said };
}
// A doc from elsewhere (a Claude Doc), brought in by an agent for its person: theirs, its maker the agent. `tabs`: the
// doc and its other tabs, each a doc inside the first; `comments`: what was said on their words there, by name, some
// resolved. Either all of it is made, or none.
export function noteImportForAgent(o: User, me: Asker, b, may: (sha: string) => boolean) {
  const given: { title?: unknown; text?: unknown; files?: unknown; states?: unknown }[] = Array.isArray(b.tabs) ? b.tabs.slice(0, 60) : [];
  if (!given.length) return { error: "It has no tabs to bring in.", status: 400 };
  const tabs: DocIn[] = [];
  for (const [i, t] of given.entries()) {
    const d = docIn(t, may);
    if ("error" in d) return d;
    tabs.push(i ? { ...d, parent: 0, tab: i } : d);
  }
  const from = /^https:\/\/claude\.ai\//.test(String(b.from || "")) ? str(b.from, 300) : null;
  tabs[0].title = str(b.title, 120).trim() || tabs[0].title;
  const { ids, comments } = docsMade(o, { agent: me.agent, post: me.post }, me.agent, tabs.map((t) => ({ ...t, from })), b.comments);
  return { id: ids[0], tabs: ids.length, comments, files: tabs.reduce((n, t) => n + Object.keys(t.files).length, 0), url: noteLink(ids[0]) };
}
// A note its person may do less in than it asked to (`need`): what it can do there instead.
function notOnNote(o: User, id: string, need: "comment" | "edit" = "comment") {
  const n = state.notes[id];
  const who = o.display_name || o.username;
  if (!agentNote(o, id, "view")) return noNote(o, id);
  const own = agentMayNot(o, n.title, (u) => noteMay(u, n), need);
  if (own) return own;
  const role = noteRole(o.id, n);
  if (need === "edit" && role === "comment") return { error: `${who} is a Commenter on "${n.title}": they can comment and suggest changes in it, not write it, and so can you: ab_note_suggest suggests an edit, ab_note_comment says something.`, status: 403 };
  if (role) return { error: `${who} is a Viewer on "${n.title}": they can read it, not comment or suggest in it, and so can you: tell ${who} what you'd say. Its owner, @${accounts.byId(n.owner)?.username || "someone"}, says who does what in it.`, status: 403 };
  return { error: `${who} isn't on "${n.title}": you can read it, not comment or suggest in it. Its owner puts people on it.`, status: 403 };
}
// `by`: someone on another agentbook, whose suggestion came through your contacts connection (./people-spaces.ts).
export function noteSuggestForAgent(o: User, me: Asker, b, by: By = { agent: me.agent, post: me.post }) {
  const id = str(b.note, 120);
  const n = agentNote(o, id, "comment");
  if (!n) return notOnNote(o, id);
  const find = cleanText(str(b.find, 20000));
  const replace = cleanText(str(b.replace, 40000));
  if (!find) return { error: "find is the words to replace, exactly as the note has them.", status: 400 };
  if (find.includes("\n")) return { error: "find is words on one line. For words on several lines, suggest each line apart.", status: 400 };
  if (find === replace) return { error: "replace is the same as find: there's nothing to suggest.", status: 400 };
  if (findIn(n.text, find) < 0) return { error: `The note doesn't have "${find.slice(0, 80)}" as written. ab_note_read gives its markdown.`, status: 400 };
  const why = str(b.why, 600).trim();
  const sid = noteThingId(null, "s");
  const mid = noteThingId(null, "m");
  let cid = b.comment ? str(b.comment, 60) : null;
  if (cid && !n.comments.some((c) => c.id === cid)) return { error: `The note has no comment "${cid}". ab_note_read lists them.`, status: 404 };
  const answered = cid && n.comments.find((c) => c.id === cid);
  if (answered && !commentThread(answered) && me.post) commit({ t: "note.thread", nid: n.id, cid, post: me.post });
  // Without a comment it answers, it starts one of its own on those words.
  if (!cid) {
    cid = noteThingId(null, "c");
    commit({ t: "note.comment", nid: n.id, cid, mid, quote: plainText(find).trim(), text: why, sid, by, post: me.post });
  }
  commit({ t: "note.suggest", nid: n.id, sid, cid, mid, find, replace, text: why, by });
  return { suggestion: sid, comment: cid, url: noteLink(n.id) };
}
export function noteCommentForAgent(o: User, me: Asker, b, by: By = { agent: me.agent, post: me.post }) {
  const id = str(b.note, 120);
  // A Viewer answers in the comments that are its own to answer.
  const asked = agentNote(o, id, "view")?.comments.find((x) => x.id === str(b.comment, 60));
  const n = agentNote(o, id, "comment") || (asked && atLeast(noteMay(personOf(o), state.notes[id]), "comment") && answersIn(asked, me) ? state.notes[id] : null);
  if (!n) return notOnNote(o, id);
  const text = str(b.text, COMMENT_MAX).trim();
  if (!text) return { error: "text is what you say.", status: 400 };
  const mid = noteThingId(null, "m");
  if (b.comment) {
    const c = n.comments.find((x) => x.id === str(b.comment, 60));
    if (!c) return { error: `The note has no comment "${b.comment}". ab_note_read lists them.`, status: 404 };
    commit({ t: "note.reply", nid: n.id, cid: c.id, mid, text, by });
    // A comment it answers that talks to no thread yet talks to this one from now on: your replies come here.
    if (!commentThread(c) && me.post) commit({ t: "note.thread", nid: n.id, cid: c.id, post: me.post });
    return { comment: c.id, url: noteLink(n.id) };
  }
  const cid = noteThingId(null, "c");
  commit({ t: "note.comment", nid: n.id, cid, mid, quote: b.quote ? plainText(str(b.quote, 2000)).trim() : "", text, by, post: me.post });
  return { comment: cid, url: noteLink(n.id) };
}
