// How far a thread on Admin reaches (plugin/shared/admin.ts): turned on inside a group, a task, a page or a doc, that
// one's threads; on the feed, all of its person's. Either way only those on its own machine (its callers say so), and
// always the ones it started.
//
// And one that leads by a goal its person set (plugin/shared/goals.ts), whatever its access: the threads of what it's
// inside, and the ones it started; on the feed, only those. On Admin it runs them (runsThread); below, its person says
// what it may do to one it didn't start (leadsThread, ../api/lead-asks.ts). While they hold the goal it leads none, and
// goes on seeing them (underGoal), as do the threads it started there.
//
// What it's inside is what its person made so: they put it there, or it was started there. What an agent can do itself
// (link its thread to a task, answer a comment, write a page) moves nothing here, so none widens its own reach. And one
// turned on inside something is off once it's in nothing (offOutside), never on over the feed.

import { plural } from "../../plugin/shared/text.ts";
import type { AdminPlace } from "../../plugin/shared/admin.ts";
import { goalGiven, leads } from "../../plugin/shared/goals.ts";
import type { Launch, Task } from "../../plugin/shared/types.ts";
import { atLeast } from "../../plugin/shared/roles.ts";
import type { Role } from "../../plugin/shared/roles.ts";
import type { Acting } from "../accounts.ts";
import { agentStarted, startedBy } from "../../plugin/shared/subthreads.ts";
import { mayNow, targetOf } from "../api/lead-asks.ts";
import { commentThread, noteTies } from "../api/notes.ts";
import { together } from "../api/guests.ts";
import { threadPages } from "../api/pages.ts";
import { putIn } from "../api/task-ship.ts";
import { groupWith } from "./acting.ts";
import { groupMay, noteChain } from "./may.ts";
import { ownerOf, postRef } from "./refs.ts";
import { signedOnly } from "./commands.ts";
import { log, relay, state, store } from "./state.ts";
import { CHECK_ROWS, checkKept } from "../../plugin/shared/touched.ts";
import type { Device } from "../relay.ts";
import type { PostRef } from "./types.ts";

// Made again only once something changed: what each thread is inside, once something did here, or a start on a machine did,
// which is a change to every thread there (touched.ts), as threadPages is; what one on Admin reaches, once anything did
// anywhere, as its own thread says whether it is.
const stamp = (of: "all" | "now") => `${state.seq} ${state.touched[of]} ${holds} ${relay.idsVersion()} ${[...relay.devices.values()].map((D) => `${D.id}:${D.store.state.touched[of]}`).join(" ")}`;
// The tasks a start on Admin is for, by its launch, while it's on its way: they have it once its machine took it
// (task.send), and its agent can be at work before that.
const starting = new Map<string, string[]>();
let holds = 0;
export function holdStart(launch: string, tasks: Task[]): () => void {
  starting.set(launch, tasks.map((t) => t.id));
  holds++;
  return () => {
    if (starting.delete(launch)) holds++;
  };
}
// Goes up as one is put on or taken off, for what's kept of who's inside what (api/views.ts).
export const startsHeld = () => holds;
let inside: { at: string; of: Map<string, AdminPlace[]> } | null = null;
function insideNow(): Map<string, AdminPlace[]> {
  const at = stamp("all");
  if (inside?.at !== at) inside = { at, of: insideAll() };
  else if (CHECK_ROWS) checkKept("what each thread is inside", [...inside.of], [...insideAll()]);
  return inside.of;
}
// What a thread on Admin or with a goal reaches, and what one brought its threads into.
let kept: { at: string; reached: Map<string, Reach | null>; brought: Map<string, AdminPlace[]> } | null = null;
function keptNow() {
  const at = stamp("now");
  if (kept?.at !== at) kept = { at, reached: new Map(), brought: new Map() };
  return kept;
}

/* ---------- what a thread is inside ---------- */

const postOfLaunch = (id: string | null | undefined): string | null => {
  const r = id ? relay.resolve(id) : null;
  const post = r?.D.store.state.launches[r.local]?.post;
  return post ? relay.idOf(r!.D, post) : null;
};
function insideAll(): Map<string, AdminPlace[]> {
  const out = new Map<string, AdminPlace[]>();
  const put = (post: string | null | undefined, x: AdminPlace) => {
    if (!post) return;
    const has = out.get(post) || [];
    if (!has.some((y) => y.kind === x.kind && y.id === x.id)) out.set(post, [...has, x]);
  };
  for (const [post, m] of Object.entries(state.group_posts || {})) {
    const g = state.groups[m.group];
    if (g) put(post, { kind: "group", id: g.id, name: g.name });
  }
  // Sent to it, or linked by a person: not by the agent (ab_tasks), nor a to-do its thread keeps (ab_todo).
  for (const t of Object.values(state.tasks)) {
    if (t.removed || t.scope) continue;
    for (const e of t.posts || []) if (e.by !== "agent") put(e.post, { kind: "task", id: t.id, name: t.text });
    // One it was just sent to, which no page has linked to the thread it became yet (task.linked).
    for (const e of t.sent) if (!e.post) put(postOfLaunch(e.launch), { kind: "task", id: t.id, name: t.text });
  }
  for (const [launch, ids] of starting) for (const t of ids.map((id) => state.tasks[id])) if (t && !t.removed && !t.scope) put(postOfLaunch(launch), { kind: "task", id: t.id, name: t.text });
  // The page its person put it on by hand (none, once they took it off), else the one it was started from, or for.
  const byHand = state.page_posts || {};
  const page = (post: string, id: string | null | undefined) => {
    const p = id ? state.pages[id] : null;
    if (p) put(post, { kind: "page", id: p.id, name: p.title });
  };
  for (const [post, m] of Object.entries(byHand)) page(post, m.page);
  for (const D of relay.devices.values())
    for (const l of Object.values(D.store.state.launches)) {
      // Of the thousands a machine made, the few for a page or a group.
      if (!l.post || !(l.page || (l.admin && l.group))) continue;
      const post = relay.idOf(D, l.post);
      // The group one was started on Admin in, until the group has it (groupsHear). It's held to it from its first turn.
      const g = l.admin && l.group ? state.groups[l.group] : null;
      if (g && !g.archived && !state.group_posts?.[post] && !state.group_launched?.[relay.idOf(D, l.id)] && atLeast(groupMay(ownerOf(D), g), "edit")) put(post, { kind: "group", id: g.id, name: g.name });
      if (!l.page) continue;
      if (!byHand[post]) page(post, l.page === "new" ? state.page_versions.find((v) => v.v === 1 && v.by?.post === post)?.page : l.page);
    }
  // A comment on a doc that started it. One it answered, or was named in, doesn't count.
  for (const n of Object.values(state.notes)) for (const c of n.comments) if (c.launch) put(postOfLaunch(c.launch), { kind: "note", id: n.id, name: n.title });
  return out;
}
export function placesOf(p: PostRef): AdminPlace[] {
  return insideNow().get(p.id) || [];
}

// What one that's starting is inside: the group, the page and the tasks it starts on. (A page it's to make is none yet.)
export function startsIn({ group, page, tasks = [] }: { group?: string | null; page?: string | null; tasks?: Task[] }): AdminPlace[] {
  const g = group ? state.groups[group] : null;
  const p = page && page !== "new" ? state.pages[page] : null;
  return [
    ...(g ? [{ kind: "group" as const, id: g.id, name: g.name }] : []),
    ...(p ? [{ kind: "page" as const, id: p.id, name: p.title }] : []),
    ...tasks.filter((t) => !t.removed && !t.scope).map((t) => ({ kind: "task" as const, id: t.id, name: t.text })),
  ];
}
// What a start on Admin (Launch.admin) runs, in words (null: all its person's threads), or false when what it was for is
// gone: what its agent is told before its session is there.
export function startWords(D: Device, l: Launch): { where: string | null } | false {
  if (!l.admin_in) return { where: null };
  const where = startWhere(D, l);
  return !!where && { where };
}
// The same for one that starts as a goal: what it leads, or null for only what it starts.
export function startWhere(D: Device, l: Launch): string | null {
  const lid = relay.idOf(D, l.id);
  const on = starting.get(lid);
  return placeWords(startsIn({ group: l.group, page: l.page, tasks: Object.values(state.tasks).filter((t) => on?.includes(t.id) || t.sent.some((e) => e.launch === lid)) })) || null;
}

/* ---------- on Admin, and over what ---------- */

// What it runs the threads of, on Admin, or would if its person turned that on now; none: all of theirs.
// One turned on over the feed isn't held to a task or a page it's given afterwards, but is to a group it's put in.
export const heldTo = (p: PostRef): AdminPlace[] => heldIn(placesOf(goalsOwn(p)), p.s);
type OnAdmin = { admin?: boolean; admin_in?: boolean; admin_own?: boolean };
// On Admin over the feed: all its person's threads, and not those of what it's in alone.
const wide = (s: OnAdmin): boolean => !!s.admin && !s.admin_in && !s.admin_own;
const heldIn = (all: AdminPlace[], s: OnAdmin): AdminPlace[] => (wide(s) ? all.filter((x) => x.kind === "group") : all);
// The same on a person's rows of their own threads (`admin_places`), for the page to say; and off, on one that's out of
// what it was on for.
export function sayPlaces(rows: (OnAdmin & { id: string; admin_places?: AdminPlace[] })[]): void {
  const all = insideNow();
  for (const s of rows) {
    const held = heldIn(all.get(s.id) || [], s);
    if (held.length) s.admin_places = held.map((x) => ({ ...x, name: short(x.name) }));
    else if (s.admin_in) delete s.admin;
  }
}
// Whether a thread runs others of its person's, as its machine has it.
export const onAdmin = (p: PostRef | null | undefined): boolean => !!p?.s.admin && !p.s.cloud && !p.s.off && (!p.s.admin_in || placesOf(p).length > 0);
// Whether its person gave it a goal that isn't over, the same; and whether it leads by that, which it doesn't while they
// hold it.
export const hasGoal = (p: PostRef | null | undefined): boolean => !!p && goalGiven(p.s) && !p.s.cloud && !p.s.off;
export const isLead = (p: PostRef | null | undefined): boolean => hasGoal(p) && leads(p!.s);
// The thread whose goal it is: the one it stands in for, for a fallback that goes on with that one's (cli/fallbacks.ts).
export function goalsOwn(p: PostRef): PostRef {
  const host = p.s.goal ? postRef(together(p.id)[0]) : null;
  return host && host.D === p.D && host.s.goal?.at === p.s.goal!.at ? host : p;
}

interface Reach {
  places: AdminPlace[];
  posts: Set<string>;
}
// The threads in one: put there, started there, or working there.
function threadsIn(x: AdminPlace): string[] {
  if (x.kind === "group") return Object.keys(state.group_posts).filter((post) => state.group_posts[post].group === x.id);
  if (x.kind === "task") {
    const t = state.tasks[x.id];
    return t ? [...putIn(t), ...t.sent.flatMap((e) => (!e.post && postOfLaunch(e.launch)) || [])] : [];
  }
  if (x.kind === "page") {
    const on = threadPages();
    return [...Object.keys(on).filter((post) => on[post] === x.id), ...(state.pages[x.id]?.comments || []).flatMap((c) => commentThread(c) || [])];
  }
  const n = state.notes[x.id];
  return n ? noteTies(n).filter((e) => e.how === "comment" || e.how === "wrote").map((e) => e.id) : [];
}
// What a thread on Admin, or a lead, is held to, and the threads in that; null when it's all of its person's. With no
// places, only those it started.
export function reachOf(by: PostRef): Reach | null {
  const { reached } = keptNow();
  const had = reached.get(by.id);
  if (had !== undefined) return had;
  const places = heldTo(by);
  const r = places.length || !wide(by.s) ? { places, posts: new Set(places.flatMap(threadsIn)) } : null;
  reached.set(by.id, r);
  return r;
}
// Whether one is in it: itself, or through the thread it's a guest in, or one that started it.
function within(posts: Set<string>, p: PostRef): boolean {
  const seen = new Set<string>();
  for (let x: PostRef | null = p; x && !seen.has(x.id); ) {
    if (posts.has(x.id) || posts.has(together(x.id)[0])) return true;
    seen.add(x.id);
    x = agentStarted(x.s) ? postRef(relay.idOf(x.D, x.s.started_from)) : null;
  }
  return false;
}
// Whether thread `by` is on Admin and `p` is one it runs. (On another machine, it only reads it.)
export function runsThread(by: PostRef | null | undefined, p: PostRef | null | undefined): boolean {
  if (!by || !p || !onAdmin(by) || ownerOf(p.D)?.id !== ownerOf(by.D)?.id) return false;
  return inReach(by, p);
}
const inReach = (by: PostRef, p: PostRef): boolean => {
  const r = reachOf(by);
  return !r || within(r.posts, p) || startedThread(by, p);
};
// Whether `p` is one of the threads `by`'s goal is about, which it sees; and whether it leads that one, on Admin or not.
export const underGoal = (by: PostRef | null | undefined, p: PostRef | null | undefined): boolean => !!by && !!p && p.id !== by.id && hasGoal(by) && ownerOf(p.D)?.id === ownerOf(by.D)?.id && inReach(by, p);
export const leadsThread = (by: PostRef | null | undefined, p: PostRef | null | undefined): boolean => isLead(by) && underGoal(by, p);
// Whether `p` is a subthread `by` started, on its machine: what any thread may stop and message, on Admin or not. One
// that stands in for another has that one's.
export function startedThread(by: PostRef | null | undefined, p: PostRef | null | undefined): boolean {
  if (!by || !p || p.D !== by.D || p.local === by.local) return false;
  const own = goalsOwn(by);
  return startedBy(p.D.store.state, p.local, by.local) || (own.id !== by.id && own.id !== p.id && startedBy(p.D.store.state, p.local, own.local));
}

/* ---------- and what else is there ---------- */

export type Thing = AdminPlace["kind"];
// Whether something is one of those places, or in one: in the group, inside the doc, on the artifact's list.
function isIn(places: AdminPlace[], kind: Thing, id: string): boolean {
  const n = kind === "note" ? state.notes[id] : null;
  const t = kind === "task" ? state.tasks[id] : null;
  const ids = n ? noteChain(n).filter((x) => x.owner === n.owner).map((x) => x.id) : [id];
  return places.some((x) => {
    if (x.kind === kind) return ids.includes(x.id);
    if (t) return x.kind === "group" ? t.group === x.id : x.kind === "page" && (t.pages || []).some((e) => e.page === x.id);
    return x.kind === "group" && (kind === "page" || kind === "note") && ids.some((y) => groupWith(kind, y)?.id === x.id);
  });
}
export const leadsThing = (p: PostRef, kind: Thing, id: string): boolean => isLead(p) && isIn(heldTo(p), kind, id);
// The thread with a goal that started a thread, or started what did, while that goal isn't over.
export function startedByLead(p: PostRef | null): PostRef | null {
  const seen = new Set<string>();
  for (let x = p; x && agentStarted(x.s) && !seen.has(x.id); ) {
    seen.add(x.id);
    x = postRef(relay.idOf(x.D, x.s.started_from));
    if (hasGoal(x)) return x;
  }
  return null;
}
// What a lead brought one of its threads into: what it leads, of what that thread is in, or starts in.
function broughtInto(as: Acting): AdminPlace[] {
  const p = as.post ? postRef(as.post) : null;
  const r = as.launch ? relay.resolve(as.launch) : p?.s.launch ? { D: p.D, local: p.s.launch } : null;
  const l = r ? r.D.store.state.launches[r.local] : null;
  const starts = p || !r || !l?.started_from ? null : postRef(relay.idOf(r.D, l.started_from));
  const by = p ? startedByLead(p) : hasGoal(starts) ? starts : startedByLead(starts);
  if (!by) return [];
  const put = !!l && !!state.group_launched?.[relay.idOf(r!.D, l.id)];
  const all = [...(p ? placesOf(p) : []), ...(l ? startsIn({ group: put ? null : l.group, page: l.page }) : [])];
  return all.filter((x) => heldTo(by).some((y) => y.kind === x.kind && y.id === x.id));
}
// What a thread does with something for a goal's sake, whatever its agent was given itself (core/may.ts). One with a goal
// sees what's where that has it lead, and changes it on Admin, or once its person lets it (../api/lead-asks.ts), but not
// while they hold the goal. One it started there sees that too, though its agent isn't on it, until the goal is over.
export function roleByGoal(as: Acting | undefined, kind: Thing, id: string): Role | null {
  if (!as) return null;
  const p = as.post ? postRef(as.post) : null;
  if (p && hasGoal(p)) return !isIn(heldTo(p), kind, id) ? null : kind !== "group" && mayNow(p, kind === "task" ? "tick" : "change", targetOf(kind, id)) ? "edit" : "view";
  const { brought } = keptNow();
  const key = `${as.post || ""} ${as.launch || ""}`;
  if (!brought.has(key)) brought.set(key, broughtInto(as));
  return isIn(brought.get(key)!, kind, id) ? "view" : null;
}

/* ---------- in words, for agents ---------- */

const KIND = { group: "group", task: "task", page: "artifact", note: "doc" };
const short = (s: string) => {
  const t = String(s || "").replace(/\s+/g, " ").trim();
  return t.length > 80 ? `${t.slice(0, 79)}…` : t;
};
// 'in the group "Launch" and on the task "Fix login"'.
export const placeWords = (places: AdminPlace[]): string => {
  const said = places.slice(0, 4).map((x) => `${x.kind === "group" ? "in" : "on"} the ${KIND[x.kind]} "${short(x.name)}"`);
  return [...said, ...(places.length > 4 ? [plural(places.length - 4, "other thing")] : [])].join(" and ");
};
// Why a thread on Admin, or a lead, doesn't reach another of its person's.
export function outOfReach(by: PostRef, name: string, person: string): string {
  const where = placeWords(reachOf(by)?.places || []);
  if (!where) return `${name} isn't a thread this one started, and those are the only ones it leads. Only ${person} can put ${name} and this thread in one group, where it leads both.`;
  if (!onAdmin(by)) return `${name} isn't ${where}, and this thread leads only the threads there and the ones it started. Only ${person} can put ${name} there.`;
  return `${name} isn't ${where}, and ${person} put this thread on Admin for the threads there. Only ${person} can put ${name} there, or turn Admin on over all their threads, from one that's in no group, task or page.`;
}

/* ---------- off, once it's out of what it was on for ---------- */

// Ops that can take a thread out of something, or take the thing away (a group, a page or a doc is only ever archived,
// and still holds its threads).
const LEAVES = new Set(["group.post", "task.link", "task.remove", "task.scope", "page.post", "record.put", "record.machine"]);
let due = false;
function offOutside(): void {
  due = false;
  for (const D of relay.devices.values()) {
    if (signedOnly(D)) continue;
    for (const s of Object.values(D.store.state.sessions)) {
      if (!s.admin || !s.admin_in) continue;
      const p = postRef(relay.idOf(D, s.id));
      if (!p || p.D !== D || placesOf(p).length) continue;
      // onAdmin says no already: this has its machine, and the thread, know.
      relay.command(D, "post.mode", { post: s.id, mode: null }, { by: ownerOf(D)?.username || null, wait: 0 }).catch((e) => log(`admin: ${s.id} is out of what it was on for, and ${D.name} wasn't told: ${(e as Error).message}`));
    }
  }
}
function offSoon(): void {
  if (due) return;
  due = true;
  setImmediate(offOutside);
}
store.onChange((op) => {
  if (LEAVES.has(op.t)) offSoon();
});
// And one that starts on Admin when what it was for is gone meanwhile (its machine was off).
export function reachHears(D: Device, op: { t?: string; lid?: string; proc?: string }): void {
  if (op?.t !== "session.hello" && op?.t !== "launch.started") return;
  const st = D.store.state;
  const l = op.t === "launch.started" ? st.launches[op.lid!] : st.launches[st.sessions[st.procs[op.proc!]]?.launch || ""];
  if (l?.admin_in) offSoon();
}
