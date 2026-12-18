// What a contact sees of yours, and why: every thread, artifact, group, task and agent, under what lets them see it, so you
// can take it back there.
//
// The list is the one their agentbook is fed from (../publish.ts's recordsFor, as ./people-things.ts sends it), with the
// threads of yours in other people's groups and tasks (./people-spaces.ts sends those), never one worked out again here:
// what's on it is what goes to them. Why each is on it comes from the same shares the rules ask
// (../core/follows.ts's sharesOf).
//
// And what's new on it: each thing they see is kept (contact_sees, ../storage/people.ts) as it goes to them, so one that
// wasn't there before is a line on your Needs you and your phone, whatever put it there: you, an agent of yours that
// added a thread to a page, a doc made inside one they're on. The line is off it once you open or dismiss it, or they
// no longer see the thing.

import type { User } from "../accounts.ts";
import type { Note, Page } from "../../plugin/shared/types.ts";
import type { Sees, SeenThread, SeesCounts, Share } from "../../plugin/shared/api.ts";
import { addedKey } from "../../plugin/shared/api.ts";
import type { Op } from "../../plugin/shared/ops.ts";
import { contactKey } from "../../plugin/shared/reducers/follows.ts";
import { plural } from "../../plugin/shared/text.ts";
import { talkTitle } from "../../plugin/shared/talks.ts";
import { sha256 } from "../../plugin/shared/hash.ts";
import { pageRole } from "../../plugin/shared/pages.ts";
import { isTalkId } from "../../plugin/shared/talks.ts";
import { levelOf } from "../../plugin/shared/visibility.ts";
import { accounts, log, state, store } from "../core/state.ts";
import { bellSources, type BellExtra } from "../core/bell.ts";
import { phonePush, pushLive } from "../core/services.ts";
import { fail, ok, route } from "../core/http.ts";
import { contactOf, contactsOf, sharesOf, threadRole, threadsElsewhere } from "../core/follows.ts";
import { noteChain, noteRole, taskRole } from "../core/may.ts";
import { groupRole } from "../../plugin/shared/groups.ts";
import { agentOfPost, postRef, threadNameOf } from "../core/refs.ts";
import { agentPublic, postPublic } from "../policy.ts";
import { recordsFor, type Rec } from "../publish.ts";
import type { ContactSeesRow } from "../storage/people.ts";
import { titleOf } from "./cli.ts";
import { connection } from "./contacts-connection.ts";
import { groupOwner, uidInGroup } from "./groups.ts";
import { pageOwner } from "./pages.ts";
import { yourThread } from "./people-spaces.ts";
import { named, onFed } from "./people-things.ts";
import { talkOf } from "./talks.ts";
import { onTask } from "./tasks.ts";

type On = Sees["on"][number];
const text = (v: unknown): string | null => (typeof v === "string" && v ? v : null);

const unsaid = new Set<string>();
// `work`: how many changed files of each thread they read too, which reads its diffs. `recs`: what they get, when it's
// been worked out already.
export function seesOf(viewer: User, me: User, { work = true, recs = recordsFor(viewer, me, connection.status().handle || me.username, named, { work }) }: { work?: boolean; recs?: Rec[] } = {}): Sees {
  const contact = contactOf(viewer.id, me.id);
  const on = new Map<string, On>();
  const threads: SeenThread[] = [];
  const shown: Sees["public"] = [];

  // What they're on, with threads in it or not. An archived one shows nothing of itself, but the threads in it still do.
  const add = (kind: On["kind"], id: string, theirs?: Share): On => {
    const key = `${kind}:${id}:${theirs?.whose || ""}`;
    const had = on.get(key);
    if (had) return had;
    const made = theirs ? { kind, id, name: theirs.name, whose: theirs.whose, on: false, threads: [] } : describe(kind, id, me, viewer);
    on.set(key, made);
    return made;
  };
  for (const g of Object.values(state.groups)) if (!g.archived && groupOwner(g) === me.id && uidInGroup(g, viewer.id)) add("group", g.id);
  for (const p of Object.values(state.pages)) if (!p.archived && pageOwner(p) === me.id && pageRole(p, viewer.username)) add("page", p.id);
  for (const t of Object.values(state.tasks)) if (!t.removed && !t.scope && t.owner === me.id && onTask(t, viewer.id)) add("task", t.id);
  // A doc, and the docs inside it, which whoever is on it is on too.
  for (const n of Object.values(state.notes) as Note[]) {
    if (n.archived || n.owner !== me.id || !noteRole(viewer.id, n)) continue;
    const top = noteChain(n).filter((x) => x.owner === me.id && (x.people || []).some((p) => p.user === viewer.id)).at(-1);
    if (!top) continue;
    const it = add("note", top.id);
    if (top.id !== n.id) (it.docs ||= []).push({ id: n.id, title: n.title || "", emoji: n.emoji || null });
  }

  const files = new Map<string, Set<string>>();
  for (const r of recs) {
    if (r.type !== "work") continue;
    const id = String(r.body.thread);
    const had = files.get(id) || new Set<string>();
    for (const f of (r.body.files || []) as { path: string }[]) had.add(f.path);
    files.set(id, had);
  }
  for (const r of recs) {
    if (r.space) continue;
    if (r.type === "thread") {
      const p = isTalkId(r.id) ? null : postRef(r.id);
      const t: SeenThread = { id: r.id, title: text(r.body.title) || "", agent: agentOfPost(p)?.id || null, label: p ? threadNameOf(p) : null, updated: text(r.body.updated), files: files.get(r.id)?.size || 0 };
      const open = contact && (p ? postPublic(p.s, p.agent) : levelOf(talkOf(r.id)?.visibility) === "public");
      const ways = sharesOf(viewer.id, r.id);
      for (const w of ways) w.kind === "thread" ? threads.push({ ...t, role: threadRole(viewer.id, r.id) }) : add(w.kind, w.id).threads.push(t);
      if (open) shown.push({ kind: "thread", id: r.id, title: t.title, updated: t.updated, talk: !p, as: agentPublic(p?.agent) ? "public" : "private" });
      // Sent, and nothing above says why: the rules have a way this doesn't know. It's listed all the same.
      if (!open && !ways.length) {
        if (!unsaid.has(`${viewer.id} ${r.id}`)) log(`sees: nothing says why @${viewer.username} gets thread ${r.id}`);
        unsaid.add(`${viewer.id} ${r.id}`);
        threads.push(t);
      }
    } else if (r.type === "agent") shown.push({ kind: "agent", id: r.id, title: text(r.body.name) || "", updated: null });
    else if (r.type === "page" && levelOf(state.pages[r.id]?.visibility) === "public") shown.push({ kind: "page", id: r.id, title: text(r.body.title) || "", emoji: text(r.body.emoji), page_kind: state.pages[r.id]?.kind || null, updated: text(r.body.updated) });
    else if (r.type === "group" && levelOf(state.groups[r.id]?.visibility) === "public") shown.push({ kind: "group", id: r.id, title: text(r.body.name) || "", emoji: text(r.body.emoji), updated: text(r.body.updated) });
    else if (r.type === "task" && levelOf(state.tasks[r.id]?.visibility) === "public") shown.push({ kind: "task", id: r.id, title: text(r.body.title) || "", updated: text(r.body.updated) });
  }

  // Threads of yours in a group or a task of someone else's, on another agentbook: theirs to see there, its conversation
  // only. Those go there on their own (people-spaces.ts's feedPuts), so they aren't among the records above.
  const away = new Set<string>();
  for (const x of threadsElsewhere(me.id)) {
    const r = x.users.includes(viewer.username) && x.share.kind !== "thread" ? yourThread(me, x.thread) : null;
    if (!r) continue;
    const p = postRef(x.thread);
    away.add(x.thread);
    add(x.share.kind as On["kind"], x.share.id, x.share).threads.push({ id: x.thread, title: text(r.body.title) || "", agent: p ? agentOfPost(p)?.id || null : null, label: p ? threadNameOf(p) : null, updated: text(r.body.updated), files: 0 });
  }

  const newest = (a: { updated?: string | null }, b: { updated?: string | null }) => String(b.updated || "").localeCompare(String(a.updated || ""));
  for (const x of on.values()) x.threads.sort(newest);
  const list = [...on.values()].sort((a, b) => b.threads.length - a.threads.length || a.name.localeCompare(b.name));
  const distinct = (kind: string) => new Set([...list.filter((x) => x.kind === kind && !x.archived && !x.whose).map((x) => x.id), ...shown.filter((x) => x.kind === kind).map((x) => x.id)]).size;
  const docs = list.reduce((n, x) => n + (x.docs?.length || 0), 0);
  const all: SeesCounts = { threads: new Set([...recs.filter((r) => r.type === "thread" && !r.space).map((r) => r.id), ...away]).size, artifacts: distinct("page") + distinct("note") + docs, groups: distinct("group"), tasks: distinct("task"), agents: distinct("agent") };
  return { counts: Object.fromEntries(Object.entries(all).filter(([, n]) => n)), on: list, threads: threads.sort(newest), public: shown.sort(newest) };
}

// One of the things they're on, as it stands.
function describe(kind: Exclude<Share["kind"], "thread">, id: string, me: User, viewer: User): On {
  const base = { kind, id, threads: [] as SeenThread[] };
  if (kind === "group") {
    const g = state.groups[id];
    return { ...base, name: g?.name || "A group", emoji: g?.emoji || null, role: groupRole(g, viewer.username), on: !!g && groupOwner(g) === me.id, archived: !!g?.archived };
  }
  if (kind === "page") {
    const p: Page | undefined = state.pages[id];
    return { ...base, name: p?.title || "A page", emoji: p?.emoji || null, page_kind: p?.kind || null, role: p ? pageRole(p, viewer.username) : null, on: !!p && pageOwner(p) === me.id && !!pageRole(p, viewer.username), archived: !!p?.archived };
  }
  if (kind === "task") return { ...base, name: state.tasks[id]?.text || "A task", role: taskRole(viewer.id, state.tasks[id]), on: state.tasks[id]?.owner === me.id };
  if (kind === "note") {
    const n: Note | undefined = state.notes[id];
    return { ...base, name: n?.title || "A doc", emoji: n?.emoji || null, role: noteRole(viewer.id, n), on: n?.owner === me.id && (n.people || []).some((p) => p.user === viewer.id), archived: !!n?.archived };
  }
  return { ...base, name: accounts.deviceById(id)?.name || "A machine", on: false };
}

// ---------- what's new to them ----------
// What shows something to someone: what they're on (`whose`: someone else's, on another agentbook), the thread itself,
// the public agent whose thread it is, or its being public.
type Way = Omit<Share, "kind"> & { kind: Share["kind"] | "agent" | "public" };
type Seen = { kind: string; id: string; ways: Way[] };
const wayKey = (w: Pick<Way, "kind" | "id" | "whose">) => `${w.whose || ""}/${w.kind}:${w.id}`;

// Everything on the list, each thing once, with all that shows it.
function thingsOf(s: Sees): Map<string, Seen> {
  const out = new Map<string, Seen>();
  const add = (kind: string, id: string, way: Way) => {
    const key = `${kind}:${id}`;
    const had = out.get(key);
    if (had) had.ways.push(way);
    else out.set(key, { kind, id, ways: [way] });
  };
  for (const x of s.on) {
    const way: Way = { kind: x.kind, id: x.id, name: x.name, ...(x.whose ? { whose: x.whose } : {}) };
    if (!x.whose && !x.archived && x.kind !== "machine") add(x.kind, x.id, way);
    for (const d of x.docs || []) add("note", d.id, way);
    for (const t of x.threads) add("thread", t.id, way);
  }
  for (const t of s.threads) add("thread", t.id, { kind: "thread", id: t.id, name: t.title });
  for (const x of s.public) {
    const p = x.kind === "thread" && !x.talk ? postRef(x.id) : null;
    const a = p && agentPublic(p.agent) ? agentOfPost(p) : null;
    add(x.kind, x.id, x.kind === "agent" ? { kind: "agent", id: x.id, name: x.title } : a ? { kind: "agent", id: a.id, name: a.a?.name || "An agent" } : { kind: "public", id: `${x.kind}:${x.id}`, name: x.title });
  }
  return out;
}

// A row of theirs that says what they see is kept, whatever they see.
const KEPT = { kind: "person", id: "me" };
const DAY = 86400e3;
// Someone here since less than a day: your contact, or asked into something of yours.
const isRecent = (uid: string, me: string) => {
  const at = [state.contacts?.[contactKey(uid, me)]?.at, ...connection.people.spacePeople().filter((x) => x.user_id === uid).map((x) => x.at)].filter(Boolean).map((x) => Date.parse(x!));
  return at.length > 0 && Math.min(...at) > Date.now() - DAY;
};
// What went to them, against what they saw last. The first time for someone who had things before this was kept, that's
// where it starts from, with nothing said; for someone new, all of it is new.
export function heardFed(viewer: User, me: User, recs: Rec[] | null, before: boolean): void {
  const people = connection.people;
  const rows = people.contactSees(viewer.id);
  if (!recs) {
    if (rows.length) people.dropContactSeesOf(viewer.id);
    if (rows.some((r) => r.at && !r.done)) told();
    return;
  }
  const had = new Map(rows.map((r) => [`${r.kind}:${r.id}`, r]));
  const now = thingsOf(seesOf(viewer, me, { recs }));
  const first = !had.has(`${KEPT.kind}:${KEPT.id}`);
  const at = first && (before || !isRecent(viewer.id, me.id)) ? null : new Date().toISOString();
  let changed = false;
  for (const [key, x] of now) {
    const r = had.get(key);
    const was: Way | null = r?.way ? JSON.parse(r.way) : null;
    // Still by the way it was told by, while that holds.
    const way = (was && x.ways.find((w) => wayKey(w) === wayKey(was))) || x.ways[0];
    if (r && JSON.stringify(way) === r.way) continue;
    people.putContactSees({ user_id: viewer.id, kind: x.kind, id: x.id, at: r ? r.at : at, way: JSON.stringify(way), done: r ? r.done : at ? 0 : 1 });
    if (r ? r.at && !r.done : at) changed = true;
  }
  for (const [key, r] of had) {
    if (now.has(key) || r.kind === KEPT.kind) continue;
    people.dropContactSees(r);
    if (r.at && !r.done) changed = true;
  }
  if (first) people.putContactSees({ user_id: viewer.id, ...KEPT, at: null, way: null, done: 1 });
  if (changed) told();
}
const told = () => {
  pushLive();
  phonePush?.pokeAll();
};
onFed.push(heardFed);

// What a thing is called now, or null once it's gone.
function titleNow(kind: string, id: string, or: string): string | null {
  if (kind === "thread") {
    const t = talkOf(id);
    const p = t ? null : postRef(id);
    return t ? talkTitle(t) : p ? titleOf(p.s) : null;
  }
  if (kind === "page") return state.pages[id]?.title || null;
  if (kind === "group") return state.groups[id]?.name || null;
  if (kind === "task") return state.tasks[id]?.text || null;
  if (kind === "note") return state.notes[id] ? state.notes[id].title || "A doc" : null;
  return or;
}
const enc = encodeURIComponent;
// Where who sees it is changed, for more than one of them (one of them has a list of what they see).
const PLACE: Record<string, (id: string) => string> = { group: (id) => `#/groups/${enc(id)}/members`, page: (id) => `#/pages/${enc(id)}/contributors`, task: (id) => `#/tasks/${enc(id)}`, note: (id) => `#/notes/${enc(id)}`, agent: (id) => `#/agents/${enc(id)}`, thread: (id) => `#/threads/${enc(id)}` };
function placeOf(w: Way): string {
  if (w.whose) return `#/people/${enc(w.whose)}/things/${enc(w.id)}`;
  const [kind, id] = w.kind === "public" ? [w.id.slice(0, w.id.indexOf(":")), w.id.slice(w.id.indexOf(":") + 1)] : [w.kind, w.id];
  return PLACE[kind]?.(id) || "#/people";
}
const listed = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
function whoWords(who: User[], contacts: number): string {
  if (who.length > 1 && who.length === contacts) return "your contacts";
  return listed(who.length > 3 ? [...who.slice(0, 2).map((u) => `@${u.username}`), `${who.length - 2} others`] : who.map((u) => `@${u.username}`));
}

// The lines, a line for what shows the things and who sees them since: three threads an agent put on a page two
// contacts are on are one. `rows`: the ones each line is about.
const ITEMS = 5;
function linesOf(me: User): (BellExtra & { rows: ContactSeesRow[] })[] {
  const things = new Map<string, { kind: string; id: string; way: Way; title: string; at: string; who: User[]; rows: ContactSeesRow[] }>();
  for (const r of connection.people.contactSeesNew()) {
    const u = accounts.byId(r.user_id);
    if (!u || u.deleted || !r.way) continue;
    const way: Way = JSON.parse(r.way);
    const key = `${wayKey(way)} ${r.kind}:${r.id}`;
    const had = things.get(key);
    const title = had ? had.title : titleNow(r.kind, r.id, way.name);
    if (title === null) continue;
    if (!had) things.set(key, { kind: r.kind, id: r.id, way, title, at: r.at!, who: [u], rows: [r] });
    else {
      had.who.push(u);
      had.rows.push(r);
      if (r.at! > had.at) had.at = r.at!;
    }
  }
  const lines = new Map<string, (typeof things extends Map<string, infer T> ? T : never)[]>();
  for (const x of things.values()) {
    x.who.sort((a, b) => a.username.localeCompare(b.username));
    const id = `${wayKey(x.way)} ${sha256(x.who.map((u) => u.id).join()).slice(0, 12)}`;
    lines.set(id, [...(lines.get(id) || []), x]);
  }
  const contacts = contactsOf(me.id).length;
  return [...lines].map(([id, xs]) => {
    xs.sort((a, b) => b.at.localeCompare(a.at));
    const { way, who } = xs[0];
    const self = xs.find((x) => wayKey({ kind: x.kind as Way["kind"], id: x.id }) === wayKey(way) || way.kind === "public");
    const rest = xs.filter((x) => x !== self);
    const n = (kind: string) => rest.filter((x) => x.kind === kind).length;
    const some = [n("thread") ? plural(n("thread"), "thread") : "", n("note") ? plural(n("note"), "doc") : ""].filter(Boolean);
    const through = self ? "" : ` through ${(!way.whose && titleNow(way.kind, way.id, way.name)) || way.name}`;
    return {
      kind: "sees",
      id,
      title: self ? listed([self.title, ...some]) : rest.length === 1 ? rest[0].title : listed(some),
      emoji: null,
      by: who.length === 1 ? who[0].username : null,
      at: xs[0].at,
      text: `Now visible to ${whoWords(who, contacts)}${through}`,
      link: who.length === 1 ? `#/people/${enc(who[0].username)}/sees` : placeOf(way),
      needs: true,
      items: xs.length > 1 ? rest.slice(0, ITEMS).map(({ kind, id, title }) => ({ kind, id, title })) : [],
      count: rest.length,
      rows: xs.flatMap((x) => x.rows),
    };
  });
}
const isMe = (uid: string) => accounts.machineOwner()?.id === uid;
bellSources.push((u, _since, cleared) => (isMe(u.id) ? linesOf(u).filter((x) => Date.parse(x.at) > cleared).map(({ rows: _, ...x }) => x) : []));
// Dismissed, or opened: those are dealt with, on every machine of yours this is kept on. Something more by the same way is
// a new line, of what came since.
store.onChange((op: Op) => {
  if (op.t !== "bell.dismiss" || !op.key?.startsWith("new:sees:") || !isMe(op.user)) return;
  const x = linesOf(accounts.byId(op.user)!).find((l) => addedKey(l) === op.key);
  for (const r of x?.rows || []) if (r.at! <= (op.failed || "")) connection.people.putContactSees({ ...r, done: 1 });
});

// On their list, what they see since less than a week, first.
const NEW_MS = 7 * DAY;
function markNew(viewer: User, s: Sees): Sees {
  const fresh = new Set(connection.people.contactSees(viewer.id).filter((r) => r.at && Date.parse(r.at) > Date.now() - NEW_MS).map((r) => `${r.kind}:${r.id}`));
  if (!fresh.size) return s;
  const mark = <T extends { id: string; new?: boolean }>(kind: (x: T) => string, xs: T[]): T[] => {
    for (const x of xs) if (fresh.has(`${kind(x)}:${x.id}`)) x.new = true;
    return xs.sort((a, b) => Number(!!b.new) - Number(!!a.new));
  };
  for (const x of s.on) {
    if (!x.whose && fresh.has(`${x.kind}:${x.id}`)) x.new = true;
    mark(() => "thread", x.threads);
    mark(() => "note", x.docs || []);
  }
  mark(() => "thread", s.threads);
  mark((x) => x.kind, s.public);
  return s;
}

route("GET", "/api/people/:username/sees", (req, res, { params }) => {
  if (!req.user) return fail(res, 403, "A person has contacts, not a machine.");
  const u = accounts.byUsername(params.username);
  if (!u || u.deleted || u.id === req.user.id) return fail(res, 404, "No one by that name here.");
  ok(res, markNew(u, seesOf(u, req.user)));
});
// How much each of your contacts sees, by username, for the Contacts box.
route("GET", "/api/contacts/sees", (req, res) => {
  if (!req.user) return fail(res, 403, "A person has contacts, not a machine.");
  const of = contactsOf(req.user.id).map((id) => accounts.byId(id)).filter(Boolean) as User[];
  ok(res, { people: Object.fromEntries(of.map((u) => [u.username, seesOf(u, req.user, { work: false }).counts])) });
});
