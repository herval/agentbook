// Who sees what of whose: contacts, who can put each other on things of theirs; the people someone put on a thread or an
// agent of theirs, who see it; and following, which is only what's in your feed.

import { contactKey } from "../../plugin/shared/reducers/follows.ts";
import type { AgentFollow, Contact, FollowsSeeded, OnThread, PersonFollow } from "../../plugin/shared/types.ts";
import type { Share, Through } from "../../plugin/shared/api.ts";
import { accounts, commit, log, relay, state, store } from "./state.ts";
import { fail } from "./http.ts";
import type { Res, Viewer } from "./http.ts";
import { agentSees } from "./acting.ts";
import type { AgentRef, PostRef } from "./types.ts";
import { agentRef, isOwner, ownerOf, postRef } from "./refs.ts";
import { boxShare } from "../api/machines.ts";
import { groupShares, noteShares, pageShares, taskShares, threadOwnerId } from "../api/tasks.ts";
import { atLeast, threadRoleOf } from "../../plugin/shared/roles.ts";
import type { May, Role } from "../../plugin/shared/roles.ts";
import { groupMay, mayNot, taskMay } from "./may.ts";

/* ---------- contacts ---------- */

// An account that's here: not deleted, not disabled. Nothing of one that isn't counts.
export const liveAccount = (uid: string) => {
  const u = uid && accounts.byId(uid);
  return !!u && !u.deleted && !u.disabled;
};
// What two people (account ids) are to each other: contacts (`at`), one asking the other (`ask`), or null.
export const contactRecord = (x: string, y: string): Contact | null => (x && y && x !== y ? state.contacts?.[contactKey(x, y)] || null : null);
// Whether two people are each other's contact, so each can put the other on things of theirs.
export const contactOf = (x: string, y: string): boolean => !!contactRecord(x, y)?.at && liveAccount(x) && liveAccount(y);
// The same for a request's person and a thing's owner (an account id).
export const isContact = (req: Viewer, ownerId: string | null | undefined): boolean => !!req?.user && !!ownerId && contactOf(req.user.id, ownerId);
// Why someone can't be put on a thing of `ownerId`'s (a task, a group, a page, a note, a thread): only their contacts
// can. Null when they can.
export const notContact = (ownerId: string, u: { id: string; username: string }) => (contactOf(ownerId, u.id) ? null : `@${u.username} isn't your contact. Ask them first.`);
// A person's contacts, by account id.
export function contactsOf(uid: string): string[] {
  const out: string[] = [];
  for (const c of Object.values(state.contacts || {})) {
    if (!c.at || (c.a !== uid && c.b !== uid)) continue;
    const other = c.a === uid ? c.b : c.a;
    if (liveAccount(other)) out.push(other);
  }
  return out;
}

/* ---------- people on a thread ---------- */

// The people a thread's owner put on it (the page's id), by account id.
export const threadPeople = (id: string): string[] => (state.thread_people?.[id]?.people || []).map((p) => p.user).filter(liveAccount);
// The same for its owner's page: each by username, their role, and when.
const peopleRows = (people: OnThread[] | undefined) =>
  (people || []).flatMap((p) => {
    const u = liveAccount(p.user) ? accounts.byId(p.user) : null;
    return u ? [{ user: u.username, display_name: u.display_name || u.username, role: threadRoleOf(p), at: p.at }] : [];
  });
export const threadPeopleRows = (id: string) => peopleRows(state.thread_people?.[id]?.people);
// What a row of a thread says of it to someone put on it: their role; and to an Owner, who else is.
export function rolesOn(req: Viewer, id: string): { role?: Role; people?: ReturnType<typeof threadPeopleRows> } {
  const role = threadRole(req?.user?.id, id);
  return role ? { role, ...(role === "own" ? { people: threadPeopleRows(id) } : {}) } : {};
}
// What someone (an account id) may do on a thread by being put on it, or null.
export const threadRole = (uid: string | null | undefined, id: string): Role | null => {
  const p = uid ? (state.thread_people?.[id]?.people || []).find((x) => x.user === uid) : null;
  return p && liveAccount(p.user) ? threadRoleOf(p) : null;
};
// What a request's person may do on a thread (the page's id): their own, everything (`manage`); one they were put on, what
// their role there says. One they only see through what it's in writes to its owner (`comment`), unless
// they're a Viewer of that. Null when they don't see it.
export function threadMay(req: Viewer, id: string): May | null {
  const u = req?.user;
  if (!u || !id) return null;
  const owner = threadOwnerId(id);
  if (owner === u.id) return "manage";
  const role = threadRole(u.id, id);
  if (role) return role;
  const shares = sharesOf(u.id, id);
  if (!shares.length) return null;
  const views = (s: Share) => (s.kind === "group" ? groupMay(u, state.groups[s.id]) : s.kind === "task" ? taskMay(u, state.tasks[s.id]) : "edit") === "view";
  return shares.every(views) ? "view" : "comment";
}
// The threads each person is on, by the page's ids, each with its work (true). Made again once anything changes.
const threadSharesMemo = new Map<string, Map<string, true>>();
store.onChange(() => threadSharesMemo.clear());
function threadShares(uid: string) {
  let out = threadSharesMemo.get(uid);
  if (out) return out;
  out = new Map();
  for (const [id, x] of Object.entries(state.thread_people || {})) if (x.people.some((p) => p.user === uid)) out.set(id, true);
  threadSharesMemo.set(uid, out);
  return out;
}

/* ---------- people on an agent ---------- */

// The people an agent's owner shares it with (the page's id of the agent), for its owner's page. Its new threads start
// with them on them (../api/thread-people.ts).
export const agentPeopleRows = (id: string) => peopleRows(state.agent_people?.[id]?.people);
// Whether a request's person sees an agent that isn't theirs: its name, its picture, and its profile.
export const knowsAgent = (req: Viewer, id: string | null | undefined): boolean => {
  const uid = req?.user?.id;
  return !!uid && !!id && (state.agent_people?.[id]?.people || []).some((p) => p.user === uid) && liveAccount(uid);
};
// An agent a request's person may see: theirs, or one shared with them.
export const seesAgent = (req: Viewer, a: AgentRef | null | undefined): boolean => !!a && (isOwner(req, a.D) || knowsAgent(req, a.id || relay.idOf(a.D, a.local)));

// What a thread may be in with someone else on it, who sees it by that.
const inWhat = () => [["task", taskShares], ["group", groupShares], ["page", pageShares], ["note", noteShares]] as const;
// Whether a request's person sees a thread (the page's id) because they're on it, or on something it's in, and its
// work: undefined when nothing shares it with them, else true. On it (its people); on a task,
// in a group, keeping a page or on a note it's in with its owner ("adding someone to a task should always allow them to
// see the resources associated to it. Same for adding someone to a group", "all of this applies to Notes too"); or on a
// shared machine it's on, unless it was made private (boxShare).
export const sharedOf = (req: Viewer, id: string): true | undefined => {
  if (!req?.user || !id) return undefined;
  const uid = req.user.id;
  return threadShares(uid).has(id) || boxShare(uid, id) || inWhat().some(([, f]) => f(uid).has(id)) || undefined;
};
// Everything that lets someone see a thread that way, by the same rules: what to take them off for it to stop.
export function sharesOf(uid: string, id: string): Share[] {
  const out: Share[] = threadShares(uid).has(id) ? [{ kind: "thread", id, name: "" }] : [];
  for (const [kind, f] of inWhat()) for (const x of f(uid).get(id) || []) out.push({ kind, id: x, name: nameOfShare(kind, x) });
  const D = boxShare(uid, id) ? postRef(id)?.D : null;
  if (D) out.push({ kind: "machine", id: D.id, name: D.name });
  return out;
}
function nameOfShare(kind: Share["kind"], id: string): string {
  if (kind === "group") return state.groups[id]?.name || "A group";
  if (kind === "page") return state.pages[id]?.title || "A page";
  if (kind === "task") return state.tasks[id]?.text || "A task";
  return state.notes[id]?.title || "A doc";
}
// Who sees each thread of `ownerId`'s through what it's in, by the page's ids. `ids`: every thread of theirs, asked one by
// one only where a machine is shared.
export function throughOf(ownerId: string, ids: string[]): Map<string, Through[]> {
  const out = new Map<string, Through[]>();
  const add = (id: string, t: Through) => {
    const list = out.get(id) || out.set(id, []).get(id)!;
    const had = list.find((x) => x.user === t.user);
    if (!had) return void list.push(t);
    had.by.push(...t.by);
    if (t.more) had.more = (had.more || 0) + t.more;
  };
  const boxes = Object.keys(state.boxes || {}).length > 0;
  for (const u of accounts.list()) {
    if (u.id === ownerId || u.deleted || u.disabled) continue;
    const seen = new Set(inWhat().flatMap(([, f]) => [...f(u.id).keys()]).filter((id) => threadOwnerId(id) === ownerId));
    if (boxes) for (const id of ids) if (boxShare(u.id, id)) seen.add(id);
    for (const id of seen) add(id, { user: u.username, by: sharesOf(u.id, id).filter((x) => x.kind !== "thread") });
  }
  for (const x of elsewhere(ownerId)) for (const user of x.users) add(x.thread, { user, by: [x.share], ...(x.more && user === x.share.whose ? { more: x.more } : {}) });
  return out;
}
// A person's threads in other people's groups and tasks, on those people's agentbooks: what each is in, and who sees it
// there (../api/people-spaces.ts). None of them sees it here by that, so sharedOf has no part in it.
export interface Elsewhere {
  thread: string;
  share: Share;
  users: string[];
  more: number;
}
let elsewhere: (ownerId: string) => Elsewhere[] = () => [];
export const setElsewhere = (fn: typeof elsewhere) => void (elsewhere = fn);
export const threadsElsewhere = (ownerId: string): Elsewhere[] => elsewhere(ownerId);
// Whether a request's person sees a thread (`p`, its ref), and its work, which whoever sees a thread sees too: theirs, or
// shared with them.
// Asked by an agent of theirs, only what it sees itself too (core/acting.ts).
export const seesPost = (req: Viewer, p: PostRef) => !!p && (isOwner(req, p.D) || sharedOf(req, p.id) !== undefined) && agentSees(req.user, p.id, p);
export const seesWork = (req: Viewer, p: PostRef) => !!p && (isOwner(req, p.D) || sharedOf(req, p.id) === true) && agentSees(req.user, p.id, p);
// A post this request may see ("see"), see the work of ("work"), share and archive ("share": its Owners), or act on as its
// owner ("own": what runs on their machine is theirs to steer; an Editor messages its agent through them,
// ../api/thread-roles.ts): its ref, or a 404 (not visible) or 403 (visible, not theirs) sent.
export function postOr404(req: Viewer, res: Res, id: string, need: "see" | "work" | "share" | "own" = "see"): (PostRef & { mine: boolean }) | undefined {
  const p = postRef(id);
  const mine = !!p && isOwner(req, p.D);
  if (!p || !seesPost(req, p) || (need === "work" && !seesWork(req, p))) return void fail(res, 404, "No such thread");
  if (need === "own" && !mine) return void fail(res, 403, "Only the creator can do that.");
  if (need === "share" && !atLeast(threadMay(req, p.id), "own")) return void fail(res, 403, mayNot(threadRole(req.user?.id, p.id), "own"));
  return { ...p, mine };
}

/* ---------- following: your feed ---------- */

// Whether a person has a contact's things in their feed. Someone who isn't their contact has nothing there to follow.
export const followsPerson = (uid: string, personId: string) => !!state.person_follows?.[`${personId}|${uid}`] && contactOf(uid, personId);
export const agentFollowRecord = (uid: string, agentId: string): AgentFollow | null => {
  const f = state.agent_follows?.[`${agentId}|${uid}`];
  return f && "agent" in f ? f : null;
};
// Whether an agent's threads (its page id) are in a person's feed: its owner is their contact, and they follow it on its
// own, or follow its owner and didn't turn it off.
export function agentOnFeed(uid: string, agentId: string, ownerId: string | null = ownerOf(agentRef(agentId)?.D)?.id || null): boolean {
  if (!uid || !agentId || !ownerId || ownerId === uid || !contactOf(uid, ownerId)) return false;
  const f = agentFollowRecord(uid, agentId);
  return f ? !f.off : followsPerson(uid, ownerId);
}

// Contacts came after follows with levels and asks. Once, each follow someone gave becomes a contact (a person who let
// someone follow them, an agent's owner who let someone follow it), an ask to follow becomes an ask to be contacts, and
// every follow one for the feed alone. Nothing it leaves has a level or an ask, so it runs once.
const LEGACY = ["level", "granted", "ask", "by", "level_at", "ask_at", "seeded"];
const legacy = (f: object) => LEGACY.some((k) => k in f);
export function contactsFromFollows() {
  let n = 0;
  const ask = (user: string, person: string) => !contactRecord(user, person) && commit({ t: "contact", user, person, act: "ask" });
  for (const f of Object.values(state.person_follows || {}) as (PersonFollow & { level?: string; ask?: string })[]) {
    if (!legacy(f)) continue;
    if (f.level) commit({ t: "contact", user: f.person, person: f.user, act: "connect" });
    else if (f.ask) ask(f.user, f.person);
    commit({ t: "person.follow", person: f.person, user: f.user, ...(f.level ? {} : { remove: true }) });
    n++;
  }
  for (const f of Object.values(state.agent_follows || {}) as ((AgentFollow & { level?: string; granted?: boolean; ask?: string }) | FollowsSeeded)[]) {
    if (!("agent" in f) || !legacy(f)) continue;
    const owner = ownerOf(agentRef(f.agent)?.D)?.id;
    if (owner && f.level && f.granted) commit({ t: "contact", user: owner, person: f.user, act: "connect" });
    else if (owner && !f.level && f.ask) ask(f.user, owner);
    commit({ t: "agent.follow", agent: f.agent, user: f.user, ...(f.level ? {} : { remove: true }) });
    n++;
  }
  if (n) log(`contacts: ${n} follows from before contacts are contacts and feed follows now`);
}
