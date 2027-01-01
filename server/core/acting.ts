// An agent asking as its person (design/agents-on-things.md): it does the lesser of what they may and what it was given
// itself. What it was given is on the thing (`agents`: plugin/shared/agents-on.ts), and this says what that comes to;
// may.ts and follows.ts put the two together, wherever they're asked with the person an agent acts for (actingAs): every
// list, search and read of an agent's goes by them, so a thing it isn't on isn't there for it.
//
// It's held to that once every hub of yours keeps those lists: a hub with older code would leave out what it put an agent
// on. Until then, and while AGENTBOOK_AGENT_RULE is "log", it does what its person may, as before, and what it would be
// refused is only logged (api/cli.ts).

import { typedIn } from "../../plugin/shared/forms.ts";
import { agentsOn, agentRole } from "../../plugin/shared/agents-on.ts";
import type { HasAgents } from "../../plugin/shared/agents-on.ts";
import { atLeast, roleOf } from "../../plugin/shared/roles.ts";
import type { Role } from "../../plugin/shared/roles.ts";
import type { Group, Routine, Task } from "../../plugin/shared/types.ts";
import type { FeedPost } from "../../plugin/shared/feed-posts.ts";
import type { Acting, User } from "../accounts.ts";
import { commentThread } from "../api/notes.ts";
import { guestPost } from "../api/guests.ts";
import { threadPages } from "../api/pages.ts";
import { putIn } from "../api/task-ship.ts";
import { agentHere } from "./machines.ts";
import { agentNoteRole, agentPageRole } from "./may.ts";
import { agentRef, allPosts, ownerOf, postRef } from "./refs.ts";
import { namesIn, namesNear } from "../names.ts";
import type { Named, NameRef } from "../names.ts";
import { THREAD_MENTION } from "../../plugin/shared/mentions.ts";
import { versionOf } from "../../plugin/shared/routines.ts";
import { conversationOf, outOfMemory } from "../../plugin/shared/store.ts";
import { isTalkId } from "../../plugin/shared/talks.ts";
import { threadsLinked } from "./links.ts";
import { roleByGoal, runsThread, startedThread, underGoal } from "./reach.ts";
import { log, relay, state, store } from "./state.ts";
import type { PostRef } from "./types.ts";

/* ---------- who asks ---------- */

// A person as an agent of theirs asks, and the person alone again.
export const actingAs = (u: User, as: Acting): User => ({ ...u, as });
export const personOf = (u: User): User => {
  const { as: _, ...p } = u;
  return p;
};

/* ---------- whether it's held to what it's on ---------- */

const MODE = process.env.AGENTBOOK_AGENT_RULE === "log" ? "log" : "on";
const META = "agents_held";
// Whether every hub of yours keeps the lists (api/mesh.ts says).
let kept: () => boolean = () => true;
export const sayAgentsKept = (f: typeof kept) => void (kept = f);
let on: boolean | null = null;
let asked = 0;
let forced = 0;
export function agentsHeld(): boolean {
  if (forced) return true;
  if (MODE !== "on") return false;
  on ??= store.tables.meta(META) === "on";
  if (on || Date.now() - asked < 1000) return on;
  asked = Date.now();
  if (!kept()) return false;
  // For good: a hub linked later with older code changes nothing on the lists here.
  store.tables.setMeta(META, "on");
  log("agents: each sees only what it's on from now on");
  return (on = true);
}
// `f` as if they were, for what the log says one would be refused. Nothing in it waits.
export function asHeld<T>(f: () => T): T {
  forced++;
  try {
    return f();
  } finally {
    forced--;
  }
}
// The agent a request is held to: undefined for a person's own (and while nobody is held yet), null for an agent nobody
// knows, which sees nothing.
export const heldAgent = (u: { as?: Acting } | null | undefined): string | null | undefined => (u?.as && agentsHeld() ? u.as.agent : undefined);

/* ---------- what it's on ---------- */

// What agent `id` was given on a thing itself, or null. One kept by its machine (core/machines.ts) counts once this page
// knows it.
export function agentOn(x: HasAgents | null | undefined, id: string | null | undefined): Role | null {
  const role = givenTo(x, id);
  return role && id ? asMuch(id, role) : null;
}
// As much of a role as an agent can use: a bot comments at most, as it has nothing to change a page or a doc with
// (plugin/botserver/tools.ts).
export const asMuch = (id: string, role: Role): Role => (atLeast(role, "edit") && agentRef(id)?.a.kind === "bot" ? "comment" : role);
function givenTo(x: HasAgents | null | undefined, id: string | null | undefined): Role | null {
  if (!x?.agents?.length || !id) return null;
  const own = agentRole(x, id);
  if (own) return own;
  const away = agentsOn(x).find((a) => a.agent.startsWith("?") && agentHere(a.agent) === id);
  return away && !x.agents.some((a) => a.agent === id && a.off && a.at > away.at) ? roleOf(away) : null;
}
export const agentInGroup = (g: Group | null | undefined, id: string | null | undefined): boolean => !!agentOn(g, id);
// The group a page or a doc is in: one at most.
let itemsIn: Map<string, Group> | null = null;
store.onChange(() => (itemsIn = null));
export function groupWith(kind: "page" | "note", id: string): Group | null {
  if (!itemsIn) {
    itemsIn = new Map();
    for (const g of Object.values(state.groups || {})) {
      for (const x of g.pages || []) itemsIn.set(`page ${x.id}`, g);
      for (const x of g.docs || []) itemsIn.set(`note ${x.id}`, g);
    }
  }
  return itemsIn.get(`${kind} ${id}`) || null;
}

/* ---------- threads and tasks ---------- */

// Which agent a thread is, by the page's id, and the agent a launch is of.
const agentOfThread = (id: string | null | undefined): string | null => {
  const p = id ? postRef(id) : null;
  return p ? relay.idOf(p.D, p.s.agent) : null;
};
// The agents that work on a task without being put on it: it was given to them, they made it, or have a thread of their
// own on it. Not for a thread that one with a goal brought in (TaskSent.brought), which sees the task by the goal, nor for
// the agent such a thread booked it for (Task.lead).
export function workOn(t: Task): Set<string> {
  const brought = new Set((t.sent || []).flatMap((e) => (e.brought && e.post ? [e.post] : [])));
  return new Set([t.lead ? null : t.agent, agentOfThread(t.from), ...(t.sent || []).map((e) => (e.brought ? null : e.agent)), ...[...putIn(t)].map((post) => (brought.has(post) ? null : agentOfThread(post)))].filter((id): id is string => !!id));
}
export const agentWorksOn = (t: Task, id: string | null | undefined): boolean => !!id && workOn(t).has(id);
// Whether a person took it off one, which what it did there doesn't undo.
export const offTask = (t: Task, id: string | null | undefined): boolean => !!id && !!t.agents?.some((a) => a.agent === id && a.off);
// The agents on a task: put on it, working on it, or in the group it's in.
export function agentOnTask(t: Task, id: string | null): boolean {
  if (!id) return false;
  return !!agentOn(t, id) || (agentWorksOn(t, id) && !offTask(t, id)) || (!!t.group && agentInGroup(state.groups[t.group], id));
}
export const agentSeesTask = (u: { as?: Acting } | null | undefined, t: Task): boolean => {
  const id = heldAgent(u);
  return id === undefined || agentOnTask(t, id) || !!roleByGoal(u!.as, "task", t.id);
};
// Posts on a feed, its polls too: its own, and what's posted to a group it's in.
export const agentSeesPosted = (u: { as?: Acting } | null | undefined, p: FeedPost | undefined): boolean => {
  const id = heldAgent(u);
  return id === undefined || (!!p && !!id && (p.by.agent === id || (!!p.group && agentInGroup(state.groups[p.group], id))));
};
// Its routines: the ones it runs, made or wrote the code of, those that go into a thread of its own, and those that keep
// a page or a doc it's on.
export function agentSeesRoutine(u: { as?: Acting } | null | undefined, r: Routine | undefined): boolean {
  const id = heldAgent(u);
  if (id === undefined) return true;
  if (!r || !id) return false;
  const on = (kind: string, x: string) => (kind === "page" ? !!agentPageRole(id, state.pages[x]) : kind === "note" ? !!agentNoteRole(id, state.notes[x]) : kind === "agent" ? x === id : kind === "thread" && agentOfThread(x) === id);
  return r.agent === id || r.by?.agent === id || agentOfThread(r.by?.post) === id || (!!r.page && on("page", r.page)) || (!!r.thread && on("thread", r.thread)) || (r.links || []).some((l) => on(l.kind, l.id)) || state.routine_code.some((c) => c.routine === r.id && (c.by?.agent === id || c.agent === id));
}
// The threads an agent sees that aren't its own, nor in a group of its own: on a page or a doc it can change,
// on a task it works on, and those of a conversation one of its own is in. Made again once anything changed, here or on a
// machine.
const seen = new Map<string, Set<string>>();
let seenAt = "";
function threadsOf(id: string): Set<string> {
  const key = `${state.seq} ${relay.idsVersion()} ${[...relay.devices.values()].map((D) => `${D.id}:${D.store.state.seq}`).join(" ")}`;
  if (key !== seenAt) {
    seen.clear();
    seenAt = key;
  }
  let out = seen.get(id);
  if (out) return out;
  out = new Set();
  const changes = new Map<string, boolean>();
  for (const [post, pid] of Object.entries(threadPages())) {
    if (!changes.has(pid)) changes.set(pid, atLeast(agentPageRole(id, state.pages[pid]), "edit"));
    if (changes.get(pid)) out.add(post);
  }
  for (const n of Object.values(state.notes)) {
    if (!n.comments.length || !atLeast(agentNoteRole(id, n), "edit")) continue;
    for (const c of n.comments) {
      const post = commentThread(c);
      if (post) out.add(post);
    }
  }
  for (const t of Object.values(state.tasks)) if (!t.removed && agentOnTask(t, id)) for (const post of putIn(t)) out.add(post);
  // Who's in a conversation together hears the rest of it.
  const talks = new Map<string, string[]>();
  for (const g of Object.values(state.thread_guests || {})) {
    const post = g.removed ? null : guestPost(g);
    if (post) talks.set(g.host, [...(talks.get(g.host) || [g.host]), post]);
  }
  for (const all of talks.values()) if (all.some((post) => agentOfThread(post) === id)) for (const post of all) out.add(post);
  seen.set(id, out);
  return out;
}
// The threads its person named to a thread of an agent's, in its prompt or a message of theirs (never a ping, a poll or a
// routine’s generated text): with @thread:<id> or a link to it (`at`), or by their names in their words, as the page links those
// (`names`: ../names.ts); and the one it was started from, which it goes on with. It reads those, whoever's they are of
// its person's.
const told = new Map<string, { seq: string; ids: string; at: Set<string>; all: Set<string> }>();
// The prompt of a routine of agentbook's, when its person wrote it: an agent's that they OK'd is the agent's.
export function ownPrompt(rid: string): string {
  const c = state.routines[rid] && versionOf(state, rid, state.routines[rid].live_v || 0);
  if (!c?.prompt) return "";
  const first = state.routine_code.filter((x) => x.routine === rid && x.prompt === c.prompt).reduce((a, x) => (x.v < a.v ? x : a), c);
  return first.by?.agent || first.by?.post ? "" : c.prompt;
}
// What its person said in a thread: what they wrote there, a terminal's too, what they typed as an answer, and its first
// prompt. Not what reaches it as theirs that an agent wrote or someone else said: a ping, a poll, a hook of its own that
// woke it, a routine's prompt that an agent wrote, a button's words (`own`).
const saidIn = (p: PostRef): string[] => saidAt(p).map((x) => x.text);
// The same, each with when they said it.
export function saidAt(p: PostRef): { text: string; at: string }[] {
  const st = p.D.store.state;
  const l = p.s.launch ? st.launches[p.s.launch] : null;
  // A run started from a box adds the owner's separately signed words.
  // The saved prompt keeps its original authorship. Never infer access
  // from the whole rendered prompt, a passage or a scheduled message.
  const fromRun = (id: string, own?: string) => [ownPrompt(id), own].filter(Boolean).join("\n\n");
  const out: { text: string | null | undefined; at: string }[] = [{ text: l?.routine ? fromRun(l.routine.id, l.own) : l ? (l.own ?? l.prompt) : p.s.launch ? "" : p.s.prompt, at: l?.at || p.s.started || "" }];
  for (const m of [...outOfMemory(st, "messages", new Set([p.local])), ...conversationOf(st, p.local)]) {
    if (m.from !== "human" || m.user || m.ping || m.poll || m.hook || m.goal) continue;
    out.push({ text: m.routine ? fromRun(m.routine.id, m.own) : (m.own ?? m.text), at: m.at });
  }
  for (const q of st.questions) if (q.post === p.local && q.answered && q.by === "human" && !q.options.some((o) => o.label === q.value)) for (const text of q.fields ? typedIn(q.fields, q.answers) : [q.value]) out.push({ text, at: q.answered });
  return out.flatMap(({ text, at }) => (text ? [{ text, at }] : []));
}
// The threads of its person's around a thread, by their names, as the page links those in its words.
export function namesAround(p: PostRef): Map<string, NameRef> {
  const owner = ownerOf(p.D)?.id;
  const rows: Named[] = [...allPosts()].filter((x) => ownerOf(x.D)?.id === owner).map((x) => ({ id: x.id, label: x.s.label, root: x.s.root, archived: !!x.s.archived, state: x.s.state, started: x.s.started, updated: x.s.updated, ended: x.s.ended }));
  const self = rows.find((x) => x.id === p.id);
  if (self && p.s.pins) self.pins = Object.fromEntries(Object.entries(p.s.pins).map(([name, to]) => [name, p.D.map.get(to) || to]));
  return namesNear(rows, self);
}
export function namedThreads(post: string | null | undefined): { at: Set<string>; all: Set<string> } {
  const p = post ? postRef(post) : null;
  if (!p) return { at: new Set(), all: new Set() };
  const st = p.D.store.state;
  const had = told.get(p.id);
  const seq = `${st.seq} ${state.seq}`;
  if (had && had.seq === seq && had.ids === relay.idsVersion().toString()) return had;
  const words = saidIn(p);
  const at = new Set<string>();
  const put = (id: string) => at.add(isTalkId(id) ? id : postRef(id)?.id || id);
  for (const t of words) {
    if (t.includes("@thread:")) for (const m of t.matchAll(THREAD_MENTION)) put(m[2]);
    for (const l of threadsLinked(t)) put(l.id);
  }
  const all = new Set(at);
  for (const ref of Object.values(namesIn(namesAround(p), words))) all.add(ref.id);
  if (p.s.started_from) all.add(p.D.map.get(p.s.started_from) || p.s.started_from);
  if (told.size > 200) told.clear();
  const out = { seq, ids: relay.idsVersion().toString(), at, all };
  told.set(p.id, out);
  return out;
}
// Whether the agent a request is held to sees a thread (`id`, the page's) its person does: `p`, its ref, when a machine
// has it (a person's own thread has none).
// One on Admin sees every thread it runs, one with a goal those that's about, and any thread those it started, whatever
// agent they're of (./reach.ts).
export function agentSees(u: { as?: Acting } | null | undefined, id: string, p: PostRef | null = postRef(id)): boolean {
  const agent = heldAgent(u);
  if (agent === undefined) return true;
  // The thread that asks is its own, whoever it says it is.
  if (u!.as!.post === id) return true;
  const by = p && postRef(u!.as!.post);
  if (by && (runsThread(by, p) || underGoal(by, p) || startedThread(by, p))) return true;
  if (!agent) return false;
  if (p && relay.idOf(p.D, p.s.agent) === agent) return true;
  const gid = state.group_posts[id]?.group;
  return (!!gid && (agentInGroup(state.groups[gid], agent) || !!roleByGoal(u!.as, "group", gid))) || threadsOf(agent).has(id) || namedThreads(u!.as!.post).all.has(id);
}
